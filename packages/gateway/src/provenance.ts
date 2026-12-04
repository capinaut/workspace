// The provenance log: one JSON line per tool call, append-only, under
// `<data_dir>/provenance/<YYYY-MM-DD>.jsonl` (UTC day). It records what the
// harness asked, which providers answered, a hash of exactly what the harness
// got back, and every source block in it. This is the seed of the calculation
// trail: a calc input's source block can be traced to the call that served it.
import { createHash, randomUUID } from "node:crypto";
import { appendFile, chmod, mkdir } from "node:fs/promises";
import { join } from "node:path";
import type { Json } from "./protocol.ts";
import type { Redactor } from "./secrets.ts";

export type SourceEntry = {
  /** Gateway provider id (config id) that served the element. */
  provider: string;
  /** JSON Pointer of the source block inside the result the harness received. */
  path: string;
  source: Json;
};

export type ProvenanceRecord = {
  v: 1;
  ts: string;
  call_id: string;
  tool: string;
  /** Providers the call went to (empty for workspace tools such as calc). */
  providers: string[];
  /** Arguments as the harness sent them (namespaced ids). */
  arguments: Json;
  /** Arguments as each provider received them (provider-scoped ids). */
  upstream_arguments?: Record<string, Json>;
  outcome: "ok" | "partial" | "error";
  /** sha256 of the canonical JSON of what the harness received (structuredContent, or the typed error). */
  result_sha256: string;
  sources: SourceEntry[];
  errors?: { provider?: string; error: Json }[];
  /** Workspace tools add their own facts here (e.g. the calc id and ledger file). */
  extra?: Json;
};

export interface ProvenanceSink {
  record(entry: Omit<ProvenanceRecord, "v" | "ts" | "call_id"> & { ts?: string; call_id?: string }): Promise<ProvenanceRecord>;
}

/** JSON with object keys sorted, so equal values always hash the same. */
export function canonicalJson(value: unknown): string {
  if (value === undefined) return "null";
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
  const keys = Object.keys(value).filter((k) => (value as Json)[k] !== undefined).sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${canonicalJson((value as Json)[k])}`).join(",")}}`;
}

export function sha256(value: unknown): string {
  return createHash("sha256").update(canonicalJson(value)).digest("hex");
}

const escapePointer = (s: string) => s.replace(/~/g, "~0").replace(/\//g, "~1");

/** Every `source` block in a result, with its JSON Pointer. */
export function collectSources(value: unknown, provider: string, base = ""): SourceEntry[] {
  const out: SourceEntry[] = [];
  const walk = (v: unknown, path: string) => {
    if (Array.isArray(v)) v.forEach((x, i) => walk(x, `${path}/${i}`));
    else if (v && typeof v === "object") {
      for (const [k, x] of Object.entries(v)) {
        const p = `${path}/${escapePointer(k)}`;
        if (k === "source" && x && typeof x === "object" && !Array.isArray(x)) out.push({ provider, path: p, source: x as Json });
        else walk(x, p);
      }
    }
  };
  walk(value, base);
  return out;
}

export class JsonlProvenanceLog implements ProvenanceSink {
  readonly dir: string;
  #redactor: Redactor;
  #queue: Promise<unknown> = Promise.resolve();
  #ready: Promise<void> | null = null;

  constructor(dataDir: string, redactor: Redactor) {
    this.dir = join(dataDir, "provenance");
    this.#redactor = redactor;
  }

  /** Makes the directory once; a failure is not remembered, so the next record tries again. */
  async #ensureDir(): Promise<void> {
    this.#ready ??= mkdir(this.dir, { recursive: true, mode: 0o700 }).then(() => undefined);
    try {
      await this.#ready;
    } catch (e) {
      this.#ready = null;
      throw e;
    }
  }

  fileFor(ts: string): string {
    return join(this.dir, `${ts.slice(0, 10)}.jsonl`);
  }

  async record(entry: Omit<ProvenanceRecord, "v" | "ts" | "call_id"> & { ts?: string; call_id?: string }): Promise<ProvenanceRecord> {
    const full: ProvenanceRecord = {
      v: 1,
      ts: entry.ts ?? new Date().toISOString(),
      call_id: entry.call_id ?? randomUUID(),
      tool: entry.tool,
      providers: entry.providers,
      arguments: entry.arguments,
      ...(entry.upstream_arguments ? { upstream_arguments: entry.upstream_arguments } : {}),
      outcome: entry.outcome,
      result_sha256: entry.result_sha256,
      sources: entry.sources,
      ...(entry.errors?.length ? { errors: entry.errors } : {}),
      ...(entry.extra ? { extra: entry.extra } : {}),
    };
    // Redact the values before JSON escapes them (a key with a quote or a
    // backslash would no longer match), and the line again as a backstop.
    const line = this.#redactor.redact(JSON.stringify(this.#redactor.redactDeep(full))) + "\n";
    const file = this.fileFor(full.ts);
    // Appends are serialised so concurrent calls never interleave lines.
    const write = this.#queue.then(async () => {
      await this.#ensureDir();
      try {
        await appendFile(file, line, { mode: 0o600 });
      } catch (e) {
        // The directory was removed while running: make it again, once.
        if ((e as NodeJS.ErrnoException).code !== "ENOENT") throw e;
        this.#ready = null;
        await this.#ensureDir();
        await appendFile(file, line, { mode: 0o600 });
      }
      await chmod(file, 0o600).catch(() => {});
    });
    this.#queue = write.catch(() => {});
    await write;
    return full;
  }
}
