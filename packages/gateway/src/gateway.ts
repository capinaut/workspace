// The gateway core: serves the protocol tools to one harness, routes each call
// to the upstream that owns its ids or fans out to all of them, merges results,
// records every call in the provenance log, and dispatches workspace tools
// (calc). Transport-agnostic: server.ts binds it to stdio or HTTP.
import { Ajv2020 } from "ajv/dist/2020.js";
import addFormatsModule from "ajv-formats";
import type { ValidateFunction } from "ajv";
import type { GatewayConfig } from "./config.ts";
import { decodeFanoutCursor, encodeFanoutCursor, namespace, namespaceIds, parseNamespaced } from "./ids.ts";
import { collectSources, sha256, type ProvenanceSink, type SourceEntry } from "./provenance.ts";
import {
  ERROR_META,
  GATEWAY_META,
  PROTOCOL_TOOLS,
  PROTOCOL_VERSION,
  capabilityOf,
  errorResult,
  okResult,
  protocolError,
  type Json,
  type ProtocolError,
  type ToolDef,
  type ToolResult,
} from "./protocol.ts";
import type { Redactor } from "./secrets.ts";
import type { CallOptions, Upstream, UpstreamResult } from "./upstream.ts";

export const GATEWAY_PROVIDER_ID = "capinaut-gateway";
/** Capabilities the gateway can serve tools for (screening and statements have no tools yet). */
const SERVABLE_CAPABILITIES = ["prices", "estimates", "events"];

/** A workspace tool the gateway offers next to the protocol tools (calc, plugin tools). */
export type WorkspaceTool = {
  def: ToolDef;
  /** `written`: what the call changed on disk (e.g. calc ids), named if it then cannot be recorded. */
  handle(args: Json): Promise<{ result: ToolResult; extra?: Json; written?: string[] }>;
};

export type GatewayError = { provider: string; error: ProtocolError["error"] };

type Discovery = {
  at: number;
  complete: boolean;
  byProvider: Map<string, UpstreamResult>;
  /** Gateway region id -> owning provider and its own region id. */
  regions: Map<string, { provider: string; region: string }>;
  /** Provider's declared id (source.provider) -> gateway provider id. */
  declared: Map<string, string>;
};

type Routed = { provider: string; args: Json; cursor?: "namespaced" };
type Part = { provider: string; data: Json };
/** Merges a fan-out's answers; `failed` are the routes whose provider failed this time. */
type Merge = (parts: Part[], args: Json, failed: Routed[]) => Json;
/** The next providers to query when every provider queried so far failed (none left: []). */
type More = () => Routed[];
type Plan =
  | { kind: "route"; route: Routed }
  | { kind: "fanout"; routes: Routed[]; merge: Merge; more?: More }
  | { kind: "error"; error: ProtocolError };

/**
 * Discovery's describe_provider calls give up sooner than ordinary calls. A
 * provider's first discovery attempt gets a longer budget: harnesses read
 * tools/list once per session, so a provider still starting (a heavy import)
 * would otherwise lose its capability tools until the harness restarts. It
 * stays under Codex's default 10 s MCP startup timeout, which covers the
 * first tools/list.
 */
const DISCOVERY_TIMEOUT_MS = 5000;
const FIRST_DISCOVERY_TIMEOUT_MS = 8000;
const DEFAULT_TIMEOUT_MS = 60_000;

const addFormats = addFormatsModule as unknown as (ajv: Ajv2020) => void;

export class Gateway {
  readonly config: GatewayConfig;
  #upstreams: Map<string, Upstream>;
  #order: string[];
  #provenance: ProvenanceSink;
  #redactor: Redactor;
  #workspace: Map<string, WorkspaceTool>;
  #discovery: Discovery | null = null;
  #discovering: Promise<Discovery> | null = null;
  /** Providers discovery has already tried once, whatever the outcome. */
  #attempted = new Set<string>();
  #validators = new Map<string, ValidateFunction>();
  /** Protocol output schemas: upstream answers are checked before anything reads them. */
  #outputValidators = new Map<string, ValidateFunction>();

  constructor(opts: { config: GatewayConfig; upstreams: Upstream[]; provenance: ProvenanceSink; redactor: Redactor; workspaceTools?: WorkspaceTool[] }) {
    this.config = opts.config;
    this.#upstreams = new Map(opts.upstreams.map((u) => [u.id, u]));
    this.#order = opts.upstreams.map((u) => u.id);
    this.#provenance = opts.provenance;
    this.#redactor = opts.redactor;
    this.#workspace = new Map((opts.workspaceTools ?? []).map((t) => [t.def.name, t]));
    const ajv = new Ajv2020({ allErrors: true, strict: false });
    addFormats(ajv);
    for (const t of [...PROTOCOL_TOOLS, ...[...this.#workspace.values()].map((w) => w.def)]) {
      this.#validators.set(t.name, ajv.compile(t.inputSchema));
    }
    for (const t of PROTOCOL_TOOLS) if (t.outputSchema) this.#outputValidators.set(t.name, ajv.compile(t.outputSchema));
  }

  /**
   * Calls one upstream. An answer that does not match the protocol's output
   * schema, or an upstream that throws, is that provider's failure like any other.
   * The answer is checked as the provider sent it, then redacted.
   */
  async #callUpstream(provider: string, tool: string, args: Json, opts?: CallOptions): Promise<UpstreamResult> {
    let r: UpstreamResult;
    try {
      r = await this.#upstreams.get(provider)!.call(tool, args, opts);
    } catch (e) {
      return { ok: false, error: protocolError("internal", `provider ${provider} failed: ${(e as Error)?.message ?? String(e)}`) };
    }
    if (!r.ok) return r;
    const validate = this.#outputValidators.get(tool);
    if (validate && !validate(r.data)) {
      const detail = (validate.errors ?? []).slice(0, 3).map((e) => `${e.instancePath || "/"} ${e.message}`).join("; ");
      return { ok: false, error: protocolError("internal", `provider ${provider} returned data that doesn't match the protocol schema for ${tool}: ${detail}`) };
    }
    return { ok: true, data: this.#redactor.redactDeep(r.data) };
  }

  // --- discovery -------------------------------------------------------------

  /** Upstream describe_provider answers, cached for discovery_ttl_seconds (15 s after a failure). */
  async discover(force = false): Promise<Discovery> {
    const d = this.#discovery;
    const ttl = (d?.complete ? this.config.discovery_ttl_seconds : Math.min(15, this.config.discovery_ttl_seconds)) * 1000;
    if (!force && d && Date.now() - d.at < ttl) return d;
    this.#discovering ??= (async () => {
      const results = await Promise.all(
        this.#order.map(async (id) => {
          // Only the first attempt gets the longer budget, so a dead provider
          // doesn't slow every later refresh.
          const cap = this.#attempted.has(id) ? DISCOVERY_TIMEOUT_MS : FIRST_DISCOVERY_TIMEOUT_MS;
          this.#attempted.add(id);
          const timeout = Math.min(cap, this.config.providers.find((p) => p.id === id)?.timeout_ms ?? DEFAULT_TIMEOUT_MS);
          return [id, await this.#callUpstream(id, "describe_provider", {}, { timeout_ms: timeout })] as const;
        }),
      );
      const byProvider = new Map(results);
      const count = new Map<string, number>();
      const declared = new Map<string, string>();
      for (const [id, r] of byProvider) {
        if (!r.ok) continue;
        for (const region of r.data.regions ?? []) count.set(region.id, (count.get(region.id) ?? 0) + 1);
        const own = r.data.provider?.id;
        if (typeof own === "string" && !declared.has(own)) declared.set(own, id);
      }
      const regions = new Map<string, { provider: string; region: string }>();
      for (const [id, r] of byProvider) {
        if (!r.ok) continue;
        for (const region of r.data.regions ?? []) {
          const gid = (count.get(region.id) ?? 0) > 1 ? namespace(id, region.id) : region.id;
          regions.set(gid, { provider: id, region: region.id });
        }
      }
      const disc: Discovery = { at: Date.now(), complete: results.every(([, r]) => r.ok), byProvider, regions, declared };
      this.#discovery = disc;
      return disc;
    })().finally(() => {
      this.#discovering = null;
    });
    return this.#discovering;
  }

  /** Capabilities declared by at least one reachable upstream and servable by the gateway. */
  #capabilities(d: Discovery): string[] {
    const caps = new Set<string>();
    for (const r of d.byProvider.values()) if (r.ok) for (const c of r.data.capabilities ?? []) caps.add(c);
    return SERVABLE_CAPABILITIES.filter((c) => caps.has(c));
  }

  #providersWith(d: Discovery, capability: string): string[] {
    return this.#order.filter((id) => {
      const r = d.byProvider.get(id);
      return r?.ok && (r.data.capabilities ?? []).includes(capability);
    });
  }

  /** The gateway provider id for a provider's own declared id (as in `source.provider`). */
  async providerForDeclared(declared: string): Promise<string | undefined> {
    const d = await this.discover();
    return d.declared.get(declared) ?? (this.#upstreams.has(declared) ? declared : undefined);
  }

  // --- tools/list --------------------------------------------------------------

  async listTools(): Promise<ToolDef[]> {
    const d = await this.discover();
    const caps = this.#capabilities(d);
    const protocol = PROTOCOL_TOOLS.filter((t) => {
      const cap = capabilityOf(t.name);
      return !cap || caps.includes(cap);
    });
    return [...protocol, ...[...this.#workspace.values()].map((w) => w.def)].map(({ name, description, annotations, inputSchema, outputSchema, _meta }) => ({
      name,
      description,
      annotations,
      inputSchema,
      ...(outputSchema ? { outputSchema } : {}),
      ...(_meta ? { _meta } : {}),
    }));
  }

  // --- tools/call --------------------------------------------------------------

  async callTool(name: string, rawArgs: Json | undefined): Promise<ToolResult> {
    const args = rawArgs ?? {};
    const result = await this.#call(name, args);
    // Backstop: nothing leaves the gateway carrying a key. The text is rebuilt
    // from the redacted object: a key JSON-escaped inside the text (one with a
    // quote or backslash) would not match the key itself.
    const out = this.#redactor.redactDeep(result);
    const shown = out.isError ? out._meta?.[ERROR_META] : out.structuredContent;
    if (shown !== undefined) out.content = [{ type: "text", text: JSON.stringify(shown) }];
    return out;
  }

  async #call(name: string, args: Json): Promise<ToolResult> {
    const validate = this.#validators.get(name);
    if (!validate) {
      const err = protocolError("invalid_argument", `unknown tool ${name}`);
      await this.#log(name, args, [], {}, "error", err, [], [{ error: err }]);
      return errorResult(err);
    }
    if (!validate(args)) {
      const detail = (validate.errors ?? []).slice(0, 3).map((e) => `${e.instancePath || "/"} ${e.message}`).join("; ");
      const err = protocolError("invalid_argument", `invalid arguments for ${name}: ${detail}`);
      await this.#log(name, args, [], {}, "error", err, [], [{ error: err }]);
      return errorResult(err);
    }

    const workspace = this.#workspace.get(name);
    if (workspace) {
      let out: { result: ToolResult; extra?: Json; written?: string[] };
      try {
        out = await workspace.handle(args);
      } catch (e) {
        out = { result: errorResult(protocolError("internal", `${name} failed: ${(e as Error).message}`)) };
      }
      const payload = out.result.isError ? out.result._meta?.[ERROR_META] : out.result.structuredContent;
      try {
        await this.#log(name, args, [], {}, out.result.isError ? "error" : "ok", payload, [], out.result.isError ? [{ error: payload }] : [], out.extra);
      } catch (e) {
        // The tool already wrote: say so, or the agent retries and writes twice.
        if (out.result.isError || !out.written?.length) throw e;
        const what = out.written.join(", ");
        return errorResult(
          protocolError("internal", `${name} wrote ${what}, but recording it failed (${(e as Error).message}); the change is in the research folder, do not retry ${name}`, {
            details: { written: out.written },
          }),
        );
      }
      return out.result;
    }

    if (name === "describe_provider") return this.#describe(args);

    // Only capability checks, list_events (Regions) and get_fx (providers
    // declaring prices) need discovery; calls routed by an id prefix and
    // unscoped fan-outs (the configured providers) never wait for it.
    const cap = capabilityOf(name);
    const d = cap || name === "list_events" || name === "get_fx" ? await this.discover() : null;
    if (cap && !this.#capabilities(d!).includes(cap)) {
      const err = protocolError("unsupported_capability", `no configured provider offers the ${cap} capability`, { capability: cap });
      await this.#log(name, args, [], {}, "error", err, [], [{ error: err }]);
      return errorResult(err);
    }

    const plan = this.#plan(name, args, d);
    if (plan.kind === "error") {
      await this.#log(name, args, [], {}, "error", plan.error, [], [{ error: plan.error }]);
      return errorResult(plan.error);
    }
    if (plan.kind === "route") return this.#routed(name, args, plan.route);
    return this.#fanout(name, args, plan.routes, plan.merge, plan.more);
  }

  async #routed(name: string, args: Json, route: Routed): Promise<ToolResult> {
    const r = await this.#callUpstream(route.provider, name, route.args);
    const upstreamArgs = { [route.provider]: route.args };
    if (!r.ok) {
      await this.#log(name, args, [route.provider], upstreamArgs, "error", r.error, [], [{ provider: route.provider, error: r.error }]);
      return errorResult(r.error, { [GATEWAY_META]: { provider: route.provider } });
    }
    const data = namespaceIds(r.data, route.provider);
    if (typeof data.next_cursor === "string") data.next_cursor = namespace(route.provider, data.next_cursor);
    if (
      name === "read_document" &&
      this.config.limits?.trim_document_sections === true &&
      (args.locator !== undefined || args.cursor !== undefined) &&
      data.document &&
      typeof data.document === "object" &&
      "sections" in data.document
    ) {
      delete data.document.sections;
    }
    data.gateway_provider = route.provider;
    await this.#log(name, args, [route.provider], upstreamArgs, "ok", data, collectSources(r.data, route.provider));
    return okResult(data);
  }

  async #fanout(name: string, args: Json, first: Routed[], merge: Merge, more?: More): Promise<ToolResult> {
    // When every provider queried fails, the next ones (`more`) are queried in
    // the same call, until one answers or none are left.
    const routes: Routed[] = [];
    const results: { route: Routed; r: UpstreamResult }[] = [];
    for (let batch = first; batch.length; batch = more?.() ?? []) {
      routes.push(...batch);
      const got = await Promise.all(batch.map(async (route) => ({ route, r: await this.#callUpstream(route.provider, name, route.args) })));
      results.push(...got);
      if (got.some(({ r }) => r.ok)) break;
    }
    const upstreamArgs = Object.fromEntries(routes.map((r) => [r.provider, r.args]));
    const providers = routes.map((r) => r.provider);
    const errors: GatewayError[] = [];
    const parts: Part[] = [];
    const failed: Routed[] = [];
    for (const { route, r } of results) {
      if (r.ok) {
        parts.push({ provider: route.provider, data: r.data });
      } else {
        errors.push({ provider: route.provider, error: r.error.error });
        failed.push(route);
      }
    }
    if (parts.length === 0) {
      const err = combineErrors(errors);
      await this.#log(name, args, providers, upstreamArgs, "error", err, [], errors);
      return errorResult(err, { [GATEWAY_META]: { providers } });
    }
    let data: Json;
    try {
      data = merge(parts, args, failed);
    } catch (e) {
      const err = protocolError("internal", `merging the providers' ${name} results failed: ${(e as Error)?.message ?? String(e)}`, errors.length ? { details: { gateway_errors: errors } } : {});
      await this.#log(name, args, providers, upstreamArgs, "error", err, [], [...errors, { error: err }]);
      return errorResult(err, { [GATEWAY_META]: { providers } });
    }
    if (errors.length) data.gateway_errors = errors;
    // Sources from what the harness gets (after `limit` cut it), not every answer.
    await this.#log(name, args, providers, upstreamArgs, errors.length ? "partial" : "ok", data, mergedSources(data), errors);
    return okResult(data);
  }

  async #describe(args: Json): Promise<ToolResult> {
    const d = await this.discover();
    const upstream: Json[] = [];
    const errors: GatewayError[] = [];
    const regions: Json[] = [];
    const sizes: number[] = [];
    const readChars: number[] = [];
    for (const id of this.#order) {
      const r = d.byProvider.get(id)!;
      if (!r.ok) {
        upstream.push({ id, status: "error", error: r.error.error });
        errors.push({ provider: id, error: r.error.error });
        continue;
      }
      upstream.push({
        id,
        status: "ok",
        declared_id: r.data.provider?.id,
        name: r.data.provider?.name,
        protocol_version: r.data.protocol_version,
        capabilities: r.data.capabilities ?? [],
        authentication: r.data.authentication?.type,
      });
      const max = r.data.limits?.max_page_size;
      if (Number.isInteger(max)) sizes.push(max);
      const maxRead = r.data.limits?.max_read_chars;
      if (Number.isInteger(maxRead)) readChars.push(maxRead);
    }
    for (const [gid, { provider, region }] of d.regions) {
      const r = d.byProvider.get(provider)!;
      if (!r.ok) continue;
      const own = (r.data.regions as Json[]).find((x) => x.id === region)!;
      regions.push({ ...own, id: gid, gateway_provider: provider });
    }
    const providers = [...this.#order];
    if (regions.length === 0) {
      const err = errors.length ? combineErrors(errors) : protocolError("internal", "no upstream provider declared a Region");
      await this.#log("describe_provider", args, providers, {}, "error", err, [], errors);
      return errorResult(err);
    }
    const okCount = upstream.filter((u) => u.status === "ok").length;
    const cfgPage = this.config.limits?.max_page_size;
    const cfgRead = this.config.limits?.max_read_chars;
    const advertisedPage =
      cfgPage !== undefined
        ? Math.min(cfgPage, ...sizes)
        : sizes.length === okCount && sizes.length
          ? Math.min(...sizes)
          : undefined;
    const advertisedRead =
      cfgRead !== undefined
        ? Math.min(cfgRead, ...readChars)
        : readChars.length === okCount && readChars.length
          ? Math.min(...readChars)
          : undefined;
    const advertisedLimits =
      advertisedPage !== undefined || advertisedRead !== undefined
        ? {
            ...(advertisedPage !== undefined ? { max_page_size: advertisedPage } : {}),
            ...(advertisedRead !== undefined ? { max_read_chars: advertisedRead } : {}),
          }
        : undefined;
    const data: Json = {
      protocol_version: PROTOCOL_VERSION,
      provider: { id: GATEWAY_PROVIDER_ID, name: "Capinaut gateway" },
      regions,
      capabilities: this.#capabilities(d),
      authentication: { type: "none" },
      licence: { summary: "The gateway serves data from the upstream providers listed in `upstream`; each element keeps its own source block and licence." },
      privacy: {
        baseline_accepted: true,
        logging: "Every call and result hash is recorded in a provenance log on this machine only. Upstream providers apply their own declared privacy terms.",
      },
      ...(advertisedLimits ? { limits: advertisedLimits } : {}),
      upstream,
      ...(errors.length ? { gateway_errors: errors } : {}),
    };
    await this.#log("describe_provider", args, providers, {}, errors.length ? "partial" : "ok", data, [], errors);
    return okResult(data);
  }

  // --- routing -----------------------------------------------------------------

  #unwrap(value: string, what: string): { provider: string; id: string } | ProtocolError {
    const p = parseNamespaced(value);
    if (!p) return protocolError("not_found", `${what} "${value}" is not a gateway id; ids from the gateway look like <provider>:<id>`);
    if (!this.#upstreams.has(p.provider)) return protocolError("not_found", `${what} "${value}" names provider "${p.provider}", which is not configured`);
    return p;
  }

  /** Un-namespaces a routed call's cursor; it must belong to the same provider. */
  #cursorFor(provider: string, cursor: unknown): string | undefined | ProtocolError {
    if (cursor === undefined) return undefined;
    const p = parseNamespaced(cursor);
    if (!p || p.provider !== provider) return protocolError("invalid_argument", `cursor does not belong to provider ${provider}; pass next_cursor back unchanged`);
    return p.id;
  }

  /**
   * Applies configured response-size bounds (`limit` or `max_chars`) to routed upstream args.
   * `get_prices` and `resolve` are intentionally excluded from `max_page_size`: multi-year price
   * series should not fragment into 25-day pages, and `resolve` returns compact candidate matches.
   */
  #boundedArgs(name: string, args: Json): Json {
    const limits = this.config.limits;
    if (!limits) return args;
    if (name === "read_document" && limits.max_read_chars !== undefined) {
      const max_chars = typeof args.max_chars === "number" ? Math.min(args.max_chars, limits.max_read_chars) : limits.max_read_chars;
      return { ...args, max_chars };
    }
    if (
      limits.max_page_size !== undefined &&
      (name === "list_filings" || name === "list_concepts" || name === "get_facts" || name === "get_estimates" || name === "list_events")
    ) {
      const limit = typeof args.limit === "number" ? Math.min(args.limit, limits.max_page_size) : limits.max_page_size;
      return { ...args, limit };
    }
    return args;
  }

  /** `d` is set for the tools that need discovery (see #call). */
  #plan(name: string, args: Json, d: Discovery | null): Plan {
    const byId = (key: "issuer_id" | "listing_id" | "document_id"): Plan => {
      const p = this.#unwrap(args[key], key);
      if ("error" in p) return { kind: "error", error: p };
      const cursor = this.#cursorFor(p.provider, args.cursor);
      if (typeof cursor === "object") return { kind: "error", error: cursor };
      const routed = this.#boundedArgs(name, { ...args, [key]: p.id, ...(cursor !== undefined ? { cursor } : {}) });
      return { kind: "route", route: { provider: p.provider, args: routed } };
    };

    switch (name) {
      case "get_issuer":
      case "list_filings":
      case "list_concepts":
      case "get_facts":
      case "get_estimates":
        return byId("issuer_id");
      case "get_prices":
        return byId("listing_id");
      case "read_document":
        return byId("document_id");
      case "get_fx": {
        const provider = this.config.routing.fx ?? this.#providersWith(d!, "prices")[0];
        if (!provider) return { kind: "error", error: protocolError("unsupported_capability", "no configured provider offers get_fx", { capability: "prices" }) };
        return { kind: "route", route: { provider, args } };
      }
      case "list_events": {
        const target = d!.regions.get(args.region);
        if (!target) {
          const known = [...d!.regions.keys()].join(", ") || "none";
          return { kind: "error", error: protocolError("not_found", `unknown region "${args.region}" (known: ${known})`) };
        }
        const cursor = this.#cursorFor(target.provider, args.cursor);
        if (typeof cursor === "object") return { kind: "error", error: cursor };
        const routed = this.#boundedArgs(name, { ...args, region: target.region, ...(cursor !== undefined ? { cursor } : {}) });
        return { kind: "route", route: { provider: target.provider, args: routed } };
      }
      case "resolve":
        return { kind: "fanout", routes: this.#order.map((provider) => ({ provider, args })), merge: mergeResolve };
      case "search_documents":
        return this.#planSearch(args);
      default:
        return { kind: "error", error: protocolError("invalid_argument", `the gateway does not route ${name}`) };
    }
  }

  #planSearch(args: Json): Plan {
    const { cursor, ...rest } = args;
    // Which providers, with which provider-scoped ids.
    let targets: Map<string, Json>;
    let issuerProvider: string | undefined;
    if (rest.issuer_id !== undefined) {
      const p = this.#unwrap(rest.issuer_id, "issuer_id");
      if ("error" in p) return { kind: "error", error: p };
      issuerProvider = p.provider;
      targets = new Map([[p.provider, { ...rest, issuer_id: p.id }]]);
    } else targets = new Map(this.#order.map((id) => [id, { ...rest }]));
    if (Array.isArray(rest.document_ids) && rest.document_ids.length) {
      const grouped = new Map<string, string[]>();
      const foreign: string[] = [];
      for (const value of rest.document_ids as string[]) {
        const p = this.#unwrap(value, "document_id");
        if ("error" in p) return { kind: "error", error: p };
        if (issuerProvider !== undefined && p.provider !== issuerProvider) foreign.push(value);
        (grouped.get(p.provider) ?? grouped.set(p.provider, []).get(p.provider)!).push(p.id);
      }
      if (foreign.length) {
        return { kind: "error", error: protocolError("invalid_argument", `document_ids ${foreign.join(", ")} belong to a different provider than issuer_id ${rest.issuer_id}`) };
      }
      for (const id of [...targets.keys()]) {
        const ids = grouped.get(id);
        if (!ids) targets.delete(id);
        else targets.get(id)!.document_ids = ids;
      }
    }
    // Paging: a composite cursor names the providers that still have pages,
    // with their next cursor, or null when they have not been queried yet.
    const state = new Map<string, string | null>([...targets.keys()].map((id) => [id, null]));
    if (cursor !== undefined) {
      const cursors = decodeFanoutCursor(cursor);
      if (!cursors) return { kind: "error", error: protocolError("invalid_argument", "cursor is not a gateway search cursor; pass next_cursor back unchanged") };
      for (const id of [...targets.keys()]) {
        if (!Object.hasOwn(cursors, id)) {
          targets.delete(id);
          state.delete(id);
        } else state.set(id, cursors[id]!);
      }
      if (targets.size === 0) return { kind: "error", error: protocolError("invalid_argument", "cursor does not match this search") };
    }
    // `limit` is split across the providers queried (never more than `limit`
    // passages in all); with fewer passages than providers, the rest wait in
    // the cursor for a later page. If every provider queried fails, the next
    // batch of waiting providers is queried in the same call (`more`).
    // Providers not queried yet go first (config order within each group), so
    // with limit below the number of providers every provider gets a turn.
    const cap = this.config.limits?.max_page_size;
    const requested = typeof rest.limit === "number" ? rest.limit : undefined;
    const limit = cap !== undefined ? (requested !== undefined ? Math.min(requested, cap) : cap) : requested;
    const keys = [...targets.keys()];
    const ids = [...keys.filter((id) => state.get(id) === null), ...keys.filter((id) => state.get(id) !== null)];
    const size = limit === undefined ? ids.length : limit;
    let queriedUpTo = 0;
    const batch = (): Routed[] => {
      const queried = ids.slice(queriedUpTo, queriedUpTo + size);
      queriedUpTo += queried.length;
      return queried.map((provider, i) => {
        const a: Json = { ...targets.get(provider)! };
        const own = state.get(provider);
        if (own !== null && own !== undefined) a.cursor = own;
        if (limit !== undefined) a.limit = Math.floor(limit / queried.length) + (i < limit % queried.length ? 1 : 0);
        return { provider, args: a };
      });
    };
    const merge: Merge = (parts, _args, failed) => {
      // A provider that failed keeps the cursor it was given, so it is retried on the next page.
      const carry: Record<string, string | null> = {};
      for (const id of ids.slice(queriedUpTo)) carry[id] = state.get(id)!;
      for (const route of failed) carry[route.provider] = state.get(route.provider) ?? null;
      return mergeSearch(parts, carry);
    };
    return { kind: "fanout", routes: batch(), merge, more: batch };
  }

  // --- provenance --------------------------------------------------------------

  async #log(
    tool: string,
    args: Json,
    providers: string[],
    upstreamArgs: Record<string, Json>,
    outcome: "ok" | "partial" | "error",
    returned: unknown,
    sources: SourceEntry[],
    errors: { provider?: string; error: unknown }[] = [],
    extra?: Json,
  ): Promise<void> {
    try {
      await this.#provenance.record({
        tool,
        providers,
        arguments: args,
        ...(Object.keys(upstreamArgs).length ? { upstream_arguments: upstreamArgs } : {}),
        outcome,
        result_sha256: sha256(this.#redactor.redactDeep(returned)),
        sources,
        errors: errors.map((e) => ({ ...(e.provider ? { provider: e.provider } : {}), error: (e.error as Json)?.error ?? (e.error as Json) })),
        ...(extra ? { extra } : {}),
      });
    } catch (e) {
      // A result that cannot be recorded is not served: provenance is mandatory.
      throw new Error(`provenance log write failed: ${(e as Error).message}`);
    }
  }

  async close(): Promise<void> {
    await Promise.all([...this.#upstreams.values()].map((u) => u.close()));
  }
}

// --- merging -------------------------------------------------------------------

/** resolve: every provider's matches, tagged, by score (ties keep provider order). */
function mergeResolve(parts: Part[], args: Json): Json {
  const all = parts.flatMap(({ provider, data }) =>
    (data.matches ?? []).map((m: Json, i: number) => ({ m: { ...namespaceIds(m, provider), gateway_provider: provider }, score: typeof m.score === "number" ? m.score : -1, i })),
  );
  const ranked = all.map((x, order) => ({ ...x, order })).sort((a, b) => b.score - a.score || a.order - b.order);
  const matches = ranked.map((x) => x.m).slice(0, args.limit ?? ranked.length);
  return { matches };
}

/**
 * search_documents: passages interleaved round-robin in provider order (scores
 * from different providers are not comparable), tagged; one composite cursor
 * that also carries the providers still waiting (`carry`).
 */
function mergeSearch(parts: Part[], carry: Record<string, string | null>): Json {
  const queues = parts.map(({ provider, data }) => (data.passages ?? []).map((p: Json) => ({ ...namespaceIds(p, provider), gateway_provider: provider })));
  const passages: Json[] = [];
  for (let i = 0; queues.some((q) => i < q.length); i++) for (const q of queues) if (i < q.length) passages.push(q[i]);
  const cursors: Record<string, string | null> = { ...carry };
  for (const { provider, data } of parts) if (typeof data.next_cursor === "string") cursors[provider] = data.next_cursor;
  return { passages, next_cursor: Object.keys(cursors).length ? encodeFanoutCursor(cursors) : null };
}

/** The source blocks of a merged fan-out result, each credited to the provider its element is tagged with. */
function mergedSources(data: Json): SourceEntry[] {
  const out: SourceEntry[] = [];
  for (const [key, list] of Object.entries(data)) {
    if (!Array.isArray(list)) continue;
    list.forEach((el: Json, i) => {
      if (typeof el?.gateway_provider === "string") out.push(...collectSources(el, el.gateway_provider, `/${key}/${i}`));
    });
  }
  return out;
}

/** All providers in a fan-out failed: keep the code when they agree. */
function combineErrors(errors: GatewayError[]): ProtocolError {
  if (errors.length === 1) return { error: errors[0]!.error };
  const first = errors[0]!.error;
  if (errors.every((e) => e.error.code === first.code)) {
    return { error: { ...first, message: `all providers failed: ${errors.map((e) => `${e.provider}: ${e.error.message}`).join("; ")}`, details: { ...((first.details as Json) ?? {}), gateway_errors: errors } } };
  }
  return protocolError("internal", `all providers failed: ${errors.map((e) => `${e.provider}: ${e.error.code}`).join("; ")}`, { details: { gateway_errors: errors } });
}
