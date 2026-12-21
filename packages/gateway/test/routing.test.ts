// Routing, id namespacing round-trips, fan-out merging and partial failure,
// against two mock providers ("alpha" and "beta") on random ports.
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { after, before, describe, test } from "node:test";
import { parseConfig } from "../src/config.ts";
import type { Gateway, WorkspaceTool } from "../src/gateway.ts";
import { createGateway } from "../src/index.ts";
import { okResult, type Json } from "../src/protocol.ts";
import type { CallOptions, Upstream } from "../src/upstream.ts";
import { handle, type MockOptions } from "./fixtures/mock-provider.ts";
import { harness, tempDir, type Harness } from "./helpers.ts";
import { decodeFanoutCursor, encodeFanoutCursor, gatewayDocumentId, namespace, namespaceIds, parseNamespaced } from "../src/ids.ts";

describe("ids", () => {
  test("namespace and parse round-trip; split at the first separator", () => {
    assert.equal(namespace("ceewire", "iss_01:X"), "ceewire:iss_01:X");
    assert.deepEqual(parseNamespaced("ceewire:iss_01:X"), { provider: "ceewire", id: "iss_01:X" });
    for (const bad of ["iss-1", ":x", "x:", "Bad Provider:x", 42, null]) assert.equal(parseNamespaced(bad), null);
  });

  test("namespaceIds rewrites ids but never inside source blocks", () => {
    const out = namespaceIds(
      { issuer: { issuer_id: "i" }, listings: [{ listing_id: "l", issuer_id: "i" }], source: { provider: "p", document_id: "d", issuer_id: "i" }, translation: { source: { document_id: "d" } } },
      "p",
    );
    assert.deepEqual(out, {
      issuer: { issuer_id: "p:i" },
      listings: [{ listing_id: "p:l", issuer_id: "p:i" }],
      source: { provider: "p", document_id: "d", issuer_id: "i" },
      translation: { source: { document_id: "d" } },
    });
  });

  test("fan-out cursors round-trip and reject junk", () => {
    const c = encodeFanoutCursor({ alpha: "1", beta: "x:y" });
    assert.deepEqual(decodeFanoutCursor(c), { alpha: "1", beta: "x:y" });
    assert.equal(decodeFanoutCursor("alpha:1"), null);
    assert.equal(decodeFanoutCursor("capinaut-gateway:!!!"), null);
  });

  test("a citation's provider + doc maps to the gateway document id", () => {
    assert.equal(gatewayDocumentId({ provider: "ceewire", document_id: "doc_1" }), "ceewire:doc_1");
    assert.equal(gatewayDocumentId({ provider: "x", document_id: "d" }, () => undefined), null);
  });
});

describe("routing through two providers", () => {
  let h: Harness;
  before(async () => {
    h = await harness({ mocks: [{ id: "alpha", passages: 2 }, { id: "beta", passages: 2 }] });
  });
  after(() => h.close());

  test("tools/list: the core tools plus the capabilities upstreams declare", async () => {
    const names = (await h.gateway.listTools()).map((t) => t.name);
    for (const t of ["describe_provider", "resolve", "get_issuer", "list_filings", "search_documents", "read_document", "list_concepts", "get_facts"]) assert.ok(names.includes(t), t);
    assert.ok(names.includes("get_prices") && names.includes("get_fx") && names.includes("list_events"));
    assert.ok(!names.includes("get_estimates"), "no upstream declares estimates");
    assert.ok(!names.includes("calc"), "calc needs a research folder");
    assert.ok(!names.includes("calc_batch"), "calc_batch needs a research folder");
  });

  test("describe_provider aggregates and namespaces a Region two providers share", async () => {
    const { ok, data } = await h.call("describe_provider");
    assert.ok(ok);
    assert.equal(data.provider.id, "capinaut-gateway");
    assert.deepEqual(data.regions.map((r: any) => r.id).sort(), ["alpha:test", "beta:test"]);
    assert.deepEqual(data.capabilities, ["prices", "events"]);
    assert.deepEqual(data.upstream.map((u: any) => [u.id, u.status, u.declared_id]), [["alpha", "ok", "alpha"], ["beta", "ok", "beta"]]);
    assert.equal(data.gateway_errors, undefined);
  });

  test("resolve fans out, namespaces ids, keeps source blocks untouched, ranks by score", async () => {
    const { ok, data } = await h.call("resolve", { ticker: "EXB", mic: "XBUL" });
    assert.ok(ok);
    assert.equal(data.matches.length, 2);
    const [first, second] = data.matches;
    assert.equal(first.gateway_provider, "beta", "beta scores 1, alpha 0.5");
    assert.equal(first.issuer.issuer_id, "beta:iss-1");
    assert.equal(first.listings[0].listing_id, "beta:lst-1");
    assert.equal(first.listings[0].issuer_id, "beta:iss-1");
    assert.equal(second.issuer.issuer_id, "alpha:iss-1");
    assert.deepEqual(first.source, { provider: "beta", dataset: "reference", as_of: "2026-12-03T00:00:00Z", licence: { name: "Fixture data", redistribution: "allowed" }, origin: { kind: "as_filed" } });
    assert.equal(second.source.provider, "alpha");
    const limited = await h.call("resolve", { ticker: "EXB", limit: 1 });
    assert.equal(limited.data.matches.length, 1);
  });

  test("a namespaced id routes to its provider, un-namespaced", async () => {
    const before = h.mocks.beta!.calls.length;
    const { ok, data } = await h.call("get_issuer", { issuer_id: "alpha:iss-1" });
    assert.ok(ok);
    assert.equal(data.issuer.issuer_id, "alpha:iss-1");
    assert.equal(data.gateway_provider, "alpha");
    assert.deepEqual(h.mocks.alpha!.calls.at(-1), { tool: "get_issuer", args: { issuer_id: "iss-1" } });
    assert.equal(h.mocks.beta!.calls.length, before, "beta not called");
  });

  test("routed paging: cursors are namespaced and must come back to the same provider", async () => {
    const p1 = await h.call("list_filings", { issuer_id: "beta:iss-1", limit: 1 });
    assert.equal(p1.data.filings[0].document_id, "beta:doc-1");
    assert.equal(p1.data.filings[0].source.document_id, "doc-1", "source untouched");
    assert.equal(p1.data.next_cursor, "beta:1");
    const p2 = await h.call("list_filings", { issuer_id: "beta:iss-1", limit: 1, cursor: p1.data.next_cursor });
    assert.equal(p2.data.filings[0].document_id, "beta:doc-2");
    assert.equal(p2.data.next_cursor, null);
    assert.deepEqual(h.mocks.beta!.calls.at(-1)!.args, { issuer_id: "iss-1", limit: 1, cursor: "1" });
    const wrong = await h.call("list_filings", { issuer_id: "beta:iss-1", cursor: "alpha:1" });
    assert.equal(wrong.error?.error.code, "invalid_argument");
  });

  test("search without an issuer fans out, interleaves, and pages with one composite cursor", async () => {
    const p1 = await h.call("search_documents", { query: "net interest income" });
    assert.deepEqual(p1.data.passages.map((p: any) => p.document_id), ["alpha:doc-1", "beta:doc-1"]);
    assert.deepEqual(p1.data.passages.map((p: any) => p.source.provider), ["alpha", "beta"]);
    assert.ok(p1.data.next_cursor.startsWith("capinaut-gateway:"));
    const p2 = await h.call("search_documents", { query: "net interest income", cursor: p1.data.next_cursor });
    assert.deepEqual(p2.data.passages.map((p: any) => p.document_id), ["alpha:doc-2", "beta:doc-2"]);
    assert.equal(p2.data.next_cursor, null);
    const bad = await h.call("search_documents", { query: "x", cursor: "alpha:1" });
    assert.equal(bad.error?.error.code, "invalid_argument");
  });

  test("search with an issuer routes; with document_ids it groups them per provider", async () => {
    const routed = await h.call("search_documents", { query: "q", issuer_id: "alpha:iss-1" });
    assert.ok(routed.data.passages.every((p: any) => p.gateway_provider === "alpha"));
    const grouped = await h.call("search_documents", { query: "q", document_ids: ["alpha:doc-2", "beta:doc-1"] });
    assert.deepEqual(grouped.data.passages.map((p: any) => p.document_id).sort(), ["alpha:doc-2", "beta:doc-1"]);
    assert.deepEqual(h.mocks.alpha!.calls.at(-1)!.args.document_ids, ["doc-2"]);
    assert.deepEqual(h.mocks.beta!.calls.at(-1)!.args.document_ids, ["doc-1"]);
  });

  test("a passage's id and locator open the cited spot; so does the citation's provider + doc", async () => {
    const s = await h.call("search_documents", { query: "q", issuer_id: "beta:iss-1" });
    const passage = s.data.passages[0];
    const spot = await h.call("read_document", { document_id: passage.document_id, locator: passage.source.locator });
    assert.ok(spot.ok);
    assert.deepEqual(spot.data.source.locator, passage.source.locator);
    const fromCitation = gatewayDocumentId(passage.source);
    assert.equal(fromCitation, passage.document_id);
  });

  test("ids that are not gateway ids, or name an unknown provider, are not_found", async () => {
    for (const issuer_id of ["iss-1", "gamma:iss-1"]) {
      const r = await h.call("get_issuer", { issuer_id });
      assert.equal(r.ok, false);
      assert.equal(r.error?.error.code, "not_found");
      assert.equal(r.data, null, "no structuredContent on errors");
    }
  });

  test("list_events routes by (namespaced) Region and namespaces its cursor and ids", async () => {
    const e = await h.call("list_events", { region: "beta:test" });
    assert.ok(e.ok);
    assert.equal(e.data.next_cursor, "beta:7");
    assert.equal(e.data.events[0].issuer_id, "beta:iss-1");
    assert.deepEqual(h.mocks.beta!.calls.at(-1)!.args, { region: "test" });
    const resumed = await h.call("list_events", { region: "beta:test", cursor: e.data.next_cursor });
    assert.ok(resumed.ok);
    assert.equal(h.mocks.beta!.calls.at(-1)!.args.cursor, "7");
    const unknown = await h.call("list_events", { region: "test" });
    assert.equal(unknown.error?.error.code, "not_found");
  });

  test("get_fx goes to the first provider declaring prices", async () => {
    const fx = await h.call("get_fx", { base: "EUR", quote: "USD" });
    assert.equal(fx.data.gateway_provider, "alpha");
    assert.equal(fx.data.rates[0].source.provider, "alpha");
  });

  test("inputs are validated before any upstream is called", async () => {
    const r = await h.call("get_issuer", { issuer_id: "alpha:iss-1", extra: true });
    assert.equal(r.error?.error.code, "invalid_argument");
    const unknown = await h.call("no_such_tool", {});
    assert.equal(unknown.error?.error.code, "invalid_argument");
  });
});

describe("routing options and capabilities", () => {
  test("routing.fx overrides; a non-colliding Region keeps its id", async () => {
    const h = await harness({ mocks: [{ id: "alpha", region: "us" }, { id: "beta", region: "cee-tr" }], extra: { routing: { fx: "beta" } } });
    try {
      const fx = await h.call("get_fx", { base: "EUR", quote: "USD" });
      assert.equal(fx.data.gateway_provider, "beta");
      const d = await h.call("describe_provider");
      assert.deepEqual(d.data.regions.map((r: any) => r.id).sort(), ["cee-tr", "us"]);
      const e = await h.call("list_events", { region: "cee-tr" });
      assert.equal(e.data.gateway_provider, "beta");
    } finally {
      await h.close();
    }
  });

  test("capability tools are absent, and refused, when no upstream declares them", async () => {
    const h = await harness({ mocks: [{ id: "alpha", capabilities: [] }] });
    try {
      const names = (await h.gateway.listTools()).map((t) => t.name);
      assert.ok(!names.includes("get_prices"));
      const r = await h.call("get_prices", { listing_id: "alpha:lst-1" });
      assert.equal(r.error?.error.code, "unsupported_capability");
      assert.equal(r.error?.error.capability, "prices");
    } finally {
      await h.close();
    }
  });
});

describe("errors and partial failure", () => {
  test("a routed upstream error passes through as the same typed error", async () => {
    const h = await harness({ mocks: [{ id: "alpha", failTools: { get_facts: "not_entitled" } }] });
    try {
      const r = await h.call("get_facts", { issuer_id: "alpha:iss-1", concepts: ["x"] });
      assert.equal(r.ok, false);
      assert.deepEqual(r.error, { error: { code: "not_entitled", message: "alpha refuses get_facts", region: "test" } });
      assert.equal(r.raw._meta["dev.capinaut/gateway"].provider, "alpha");
      assert.deepEqual(JSON.parse(r.raw.content[0].text), r.error);
    } finally {
      await h.close();
    }
  });

  test("fan-out: one provider fails, the others' results come back with gateway_errors", async () => {
    const h = await harness({ mocks: [{ id: "alpha" }, { id: "beta", failTools: { resolve: "rate_limited", search_documents: "internal" } }] });
    try {
      const r = await h.call("resolve", { query: "Example" });
      assert.ok(r.ok);
      assert.deepEqual(r.data.matches.map((m: any) => m.gateway_provider), ["alpha"]);
      assert.deepEqual(r.data.gateway_errors, [{ provider: "beta", error: { code: "rate_limited", message: "beta refuses resolve", retry_after_seconds: 30 } }]);
      const s = await h.call("search_documents", { query: "q" });
      assert.equal(s.data.gateway_errors[0].provider, "beta");
      assert.equal(s.data.gateway_errors[0].error.code, "internal");
    } finally {
      await h.close();
    }
  });

  test("fan-out: an unreachable provider is reported, not hidden", async () => {
    const h = await harness({ mocks: [{ id: "alpha" }, { id: "beta" }] });
    try {
      await h.mocks.beta!.close();
      const r = await h.call("resolve", { query: "Example" });
      assert.ok(r.ok);
      assert.equal(r.data.matches.length, 1);
      assert.equal(r.data.gateway_errors[0].provider, "beta");
      assert.equal(r.data.gateway_errors[0].error.code, "internal");
      assert.match(r.data.gateway_errors[0].error.message, /provider beta unavailable/);
      const d = await h.call("describe_provider");
      assert.ok(d.ok, "describe still answers with the reachable provider");
      assert.equal(d.data.upstream.find((u: any) => u.id === "beta").status, "error");
    } finally {
      await h.close();
    }
  });

  test("fan-out: when every provider fails, the typed error survives", async () => {
    const one = await harness({ mocks: [{ id: "alpha", failTools: { resolve: "rate_limited" } }] });
    try {
      const r = await one.call("resolve", { query: "x" });
      assert.deepEqual(r.error, { error: { code: "rate_limited", message: "alpha refuses resolve", retry_after_seconds: 30 } });
    } finally {
      await one.close();
    }
    const two = await harness({ mocks: [{ id: "alpha", failTools: { resolve: "rate_limited" } }, { id: "beta", failTools: { resolve: "not_entitled" } }] });
    try {
      const r = await two.call("resolve", { query: "x" });
      assert.equal(r.error?.error.code, "internal");
      assert.equal(r.error?.error.details.gateway_errors.length, 2);
    } finally {
      await two.close();
    }
  });
});

/** An in-process upstream over the mock's fixture data, with hooks to fail or hang. */
function fakeUpstream(
  id: string,
  o: MockOptions,
  hooks: { fail?: (tool: string, args: Json) => boolean; hang?: (tool: string) => boolean } = {},
): Upstream & { calls: { tool: string; args: Json; opts?: CallOptions }[] } {
  const calls: { tool: string; args: Json; opts?: CallOptions }[] = [];
  return {
    id,
    calls,
    async call(tool, args, opts) {
      calls.push({ tool, args, ...(opts ? { opts } : {}) });
      if (hooks.hang?.(tool)) return new Promise<never>(() => {});
      if (hooks.fail?.(tool, args)) return { ok: false, error: { error: { code: "internal", message: `${id} is down for a moment` } } };
      const out = handle(tool, args, { id, ...o });
      return out.error ? { ok: false, error: out as any } : { ok: true, data: out };
    },
    async close() {},
  };
}

function fakeGateway(upstreams: Upstream[], providers: Json[] = upstreams.map((u) => ({ id: u.id, url: `https://${u.id}.example/mcp` }))) {
  return createGateway(parseConfig({ data_dir: tempDir(), providers }), { upstreams }).gateway;
}

async function search(gateway: Gateway, args: Json): Promise<Json> {
  const raw = (await gateway.callTool("search_documents", args)) as Json;
  assert.ok(!raw.isError, JSON.stringify(raw));
  return raw.structuredContent;
}

/** Pages a search to the end; returns every page's passages. */
async function allPages(gateway: Gateway, args: Json): Promise<string[][]> {
  const pages: string[][] = [];
  let cursor: string | undefined;
  do {
    const data = await search(gateway, { ...args, ...(cursor ? { cursor } : {}) });
    pages.push(data.passages.map((p: any) => p.document_id));
    cursor = data.next_cursor ?? undefined;
    assert.ok(pages.length < 50, "paging ends");
  } while (cursor);
  return pages;
}

describe("fan-out provenance", () => {
  test("resolve records the sources of the matches the harness got, after limit cut them", async () => {
    const dataDir = tempDir();
    const upstreams = [fakeUpstream("alpha", {}), fakeUpstream("beta", {})];
    const { gateway } = createGateway(parseConfig({ data_dir: dataDir, providers: upstreams.map((u) => ({ id: u.id, url: `https://${u.id}.example/mcp` })) }), { upstreams });
    const raw = (await gateway.callTool("resolve", { query: "x", limit: 1 })) as Json;
    assert.deepEqual(raw.structuredContent.matches.map((m: any) => m.gateway_provider), ["beta"]);
    const dir = join(dataDir, "provenance");
    const line = JSON.parse(readFileSync(join(dir, readdirSync(dir)[0]!), "utf8").trim().split("\n").at(-1)!);
    assert.deepEqual(line.providers, ["alpha", "beta"]);
    assert.deepEqual(line.sources, [{ provider: "beta", path: "/matches/0/source", source: raw.structuredContent.matches[0].source }]);
  });
});

describe("fan-out search paging", () => {
  test("limit is split across providers: never more than limit passages, none dropped", async () => {
    const gateway = fakeGateway([fakeUpstream("alpha", { passages: 3 }), fakeUpstream("beta", { passages: 3 })]);
    const pages = await allPages(gateway, { query: "q", limit: 3 });
    assert.ok(pages.every((p) => p.length <= 3), JSON.stringify(pages));
    assert.deepEqual(pages[0], ["alpha:doc-1", "beta:doc-1", "alpha:doc-2"], "alpha gets 2, beta 1");
    assert.deepEqual(pages.flat().sort(), ["alpha:doc-1", "alpha:doc-2", "alpha:doc-3", "beta:doc-1", "beta:doc-2", "beta:doc-3"]);
  });

  test("limit below the number of providers: the others wait in the cursor for a later page", async () => {
    const alpha = fakeUpstream("alpha", { passages: 2 });
    const beta = fakeUpstream("beta", { passages: 2 });
    const gamma = fakeUpstream("gamma", { passages: 1 });
    const gateway = fakeGateway([alpha, beta, gamma]);
    const first = await search(gateway, { query: "q", limit: 1 });
    assert.deepEqual(first.passages.map((p: any) => p.document_id), ["alpha:doc-1"]);
    assert.equal(beta.calls.length + gamma.calls.length, 0, "beta and gamma not queried yet");
    assert.deepEqual(decodeFanoutCursor(first.next_cursor), { beta: null, gamma: null, alpha: "1" });
    const pages = [first.passages.map((p: any) => p.document_id), ...(await allPages(gateway, { query: "q", limit: 1, cursor: first.next_cursor }))];
    assert.deepEqual(pages, [["alpha:doc-1"], ["beta:doc-1"], ["gamma:doc-1"], ["alpha:doc-2"], ["beta:doc-2"]], "providers not queried yet go first");
    assert.ok(alpha.calls.every((c) => c.args.limit === 1));
  });

  test("a provider that fails on a page keeps its place in the cursor", async () => {
    // alpha fails on its first page (page 1), beta on its second (page 2).
    const down = new Set(["1:alpha:start", "2:beta:1"]);
    let page = 0;
    const flaky = (id: string) => fakeUpstream(id, { passages: 2 }, { fail: (tool, args) => tool === "search_documents" && down.has(`${page}:${id}:${args.cursor ?? "start"}`) });
    const gateway = fakeGateway([flaky("alpha"), flaky("beta")]);
    const seen: string[] = [];
    let cursor: string | undefined;
    for (page = 1; page < 10; page++) {
      const data = await search(gateway, { query: "q", limit: 2, ...(cursor ? { cursor } : {}) });
      seen.push(...data.passages.map((p: any) => p.document_id));
      if (page === 1) {
        assert.equal(data.gateway_errors[0].provider, "alpha");
        assert.equal(decodeFanoutCursor(data.next_cursor)!.alpha, null, "alpha starts again from its first page");
      }
      if (page === 2) assert.equal(decodeFanoutCursor(data.next_cursor)!.beta, "1", "beta retries the page it was given");
      cursor = data.next_cursor ?? undefined;
      if (!cursor) break;
    }
    assert.deepEqual(seen.sort(), ["alpha:doc-1", "alpha:doc-2", "beta:doc-1", "beta:doc-2"]);
  });

  test("limit below the number of providers: when every provider queried fails, the next ones are queried in the same call", async () => {
    const down = (tool: string) => tool === "search_documents";
    const alpha = fakeUpstream("alpha", { passages: 2 }, { fail: down });
    const beta = fakeUpstream("beta", { passages: 2 });
    const one = await search(fakeGateway([alpha, beta]), { query: "q", limit: 1 });
    assert.deepEqual(one.passages.map((p: any) => p.document_id), ["beta:doc-1"]);
    assert.deepEqual(one.gateway_errors.map((e: any) => e.provider), ["alpha"]);
    assert.deepEqual(decodeFanoutCursor(one.next_cursor), { alpha: null, beta: "1" }, "alpha keeps its place");
    assert.equal(beta.calls[0]!.args.limit, 1);

    const gamma = fakeUpstream("gamma", { passages: 1 });
    const two = await search(fakeGateway([fakeUpstream("alpha", {}, { fail: down }), fakeUpstream("beta", {}, { fail: down }), gamma]), { query: "q", limit: 1 });
    assert.deepEqual(two.passages.map((p: any) => p.document_id), ["gamma:doc-1"]);
    assert.deepEqual(two.gateway_errors.map((e: any) => e.provider), ["alpha", "beta"]);
    assert.deepEqual(decodeFanoutCursor(two.next_cursor), { alpha: null, beta: null });

    const all = (await fakeGateway([fakeUpstream("alpha", {}, { fail: down }), fakeUpstream("beta", {}, { fail: down })]).callTool("search_documents", { query: "q", limit: 1 })) as Json;
    assert.ok(all.isError, "the combined error only when every provider failed");
    assert.equal(all._meta["dev.capinaut/error"].error.details.gateway_errors.length, 2);
  });

  test("document_ids from another provider than issuer_id are refused by name; empty document_ids are fine", async () => {
    const gateway = fakeGateway([fakeUpstream("alpha", {}), fakeUpstream("beta", {})]);
    const raw = (await gateway.callTool("search_documents", { query: "q", issuer_id: "alpha:iss-1", document_ids: ["alpha:doc-1", "beta:doc-1", "beta:doc-2"] })) as Json;
    assert.ok(raw.isError);
    const err = raw._meta["dev.capinaut/error"].error;
    assert.equal(err.code, "invalid_argument");
    assert.match(err.message, /beta:doc-1, beta:doc-2 belong to a different provider than issuer_id alpha:iss-1/);
    assert.doesNotMatch(err.message, /alpha:doc-1/);
    const empty = await search(gateway, { query: "q", issuer_id: "alpha:iss-1", document_ids: [] });
    assert.ok(Array.isArray(empty.passages));
    const unscoped = await search(gateway, { query: "q", document_ids: [] });
    assert.ok(Array.isArray(unscoped.passages));
  });
});

describe("discovery", () => {
  test("calls routed by id, and unscoped fan-outs, do not wait for a slow describe_provider", async () => {
    const slow = fakeUpstream("alpha", {}, { hang: (tool) => tool === "describe_provider" });
    const gateway = fakeGateway([slow, fakeUpstream("beta", {})]);
    const timeout = new Promise<never>((_, reject) => setTimeout(() => reject(new Error("waited for discovery")), 2000));
    const calls: [string, Json][] = [
      ["get_issuer", { issuer_id: "alpha:iss-1" }],
      ["list_filings", { issuer_id: "alpha:iss-1" }],
      ["read_document", { document_id: "alpha:doc-1" }],
      ["list_concepts", { issuer_id: "alpha:iss-1" }],
      ["get_facts", { issuer_id: "alpha:iss-1", concepts: ["x"] }],
      ["search_documents", { query: "q", issuer_id: "alpha:iss-1" }],
      ["search_documents", { query: "q" }],
      ["resolve", { query: "x" }],
    ];
    for (const [name, args] of calls) {
      const raw = (await Promise.race([gateway.callTool(name, args), timeout])) as Json;
      assert.ok(!raw.isError, `${name}: ${JSON.stringify(raw)}`);
    }
    assert.ok(!slow.calls.some((c) => c.tool === "describe_provider"), "nothing asked for discovery");
  });

  test("describe_provider for discovery has its own timeout (longer the first time); partial answers log their errors", async () => {
    const alpha = fakeUpstream("alpha", {});
    const beta = fakeUpstream("beta", {}, { fail: (tool) => tool === "describe_provider" });
    const dataDir = tempDir();
    const gateway = createGateway(
      parseConfig({ data_dir: dataDir, providers: [{ id: "alpha", url: "https://alpha.example/mcp" }, { id: "beta", url: "https://beta.example/mcp", timeout_ms: 1200 }] }),
      { upstreams: [alpha, beta] },
    ).gateway;
    const raw = (await gateway.callTool("describe_provider", {})) as Json;
    assert.ok(!raw.isError);
    // A provider's first discovery attempt gets a longer budget; refreshes use 5 s.
    assert.deepEqual(alpha.calls.find((c) => c.tool === "describe_provider")!.opts, { timeout_ms: 8000 });
    assert.deepEqual(beta.calls.find((c) => c.tool === "describe_provider")!.opts, { timeout_ms: 1200 });
    await gateway.discover(true);
    assert.deepEqual(alpha.calls.filter((c) => c.tool === "describe_provider").at(-1)!.opts, { timeout_ms: 5000 });
    const dir = join(dataDir, "provenance");
    const line = JSON.parse(readFileSync(join(dir, readdirSync(dir)[0]!), "utf8").trim().split("\n").at(-1)!);
    assert.equal(line.outcome, "partial");
    assert.deepEqual(line.errors, [{ provider: "beta", error: { code: "internal", message: "beta is down for a moment" } }]);
  });
});

describe("first discovery budget", () => {
  test("a provider that never answers gets the longer budget only once", async () => {
    const dead = fakeUpstream("dead", {}, { fail: (tool) => tool === "describe_provider" });
    const gateway = createGateway(parseConfig({ data_dir: tempDir(), providers: [{ id: "dead", url: "https://dead.example/mcp" }] }), {
      upstreams: [dead],
    }).gateway;
    await gateway.discover(true);
    await gateway.discover(true);
    const budgets = dead.calls.filter((c) => c.tool === "describe_provider").map((c) => c.opts);
    assert.deepEqual(budgets, [{ timeout_ms: 8000 }, { timeout_ms: 5000 }]);
  });
});

describe("malformed upstream data", () => {
  test("is that provider's failure, recorded in provenance, never a raw error; discovery recovers", async () => {
    const base = fakeUpstream("alpha", {});
    const malformed: Record<string, Json> = {
      resolve: { matches: {} },
      search_documents: { passages: "x", next_cursor: null },
      describe_provider: { ...handle("describe_provider", {}, { id: "alpha" }), regions: {} },
    };
    const alpha: Upstream = {
      id: "alpha",
      async call(tool, args, opts) {
        return malformed[tool] ? { ok: true, data: malformed[tool] } : base.call(tool, args, opts);
      },
      async close() {},
    };
    const dataDir = tempDir();
    const gateway = createGateway(parseConfig({ data_dir: dataDir, providers: [{ id: "alpha", url: "https://alpha.example/mcp" }, { id: "beta", url: "https://beta.example/mcp" }] }), {
      upstreams: [alpha, fakeUpstream("beta", {})],
    }).gateway;
    for (const [tool, args, key] of [["resolve", { query: "x" }, "matches"], ["search_documents", { query: "q" }, "passages"]] as const) {
      const raw = (await gateway.callTool(tool, args)) as Json;
      assert.ok(!raw.isError, JSON.stringify(raw));
      assert.ok(raw.structuredContent[key].every((x: any) => x.gateway_provider === "beta"));
      assert.equal(raw.structuredContent.gateway_errors[0].provider, "alpha");
      assert.equal(raw.structuredContent.gateway_errors[0].error.code, "internal");
      assert.match(raw.structuredContent.gateway_errors[0].error.message, /provider alpha returned data that doesn't match the protocol schema/);
    }
    for (let i = 0; i < 2; i++) {
      const d = (await gateway.callTool("describe_provider", {})) as Json;
      assert.ok(!d.isError, JSON.stringify(d));
      assert.equal(d.structuredContent.upstream.find((u: any) => u.id === "alpha").status, "error");
      assert.deepEqual(d.structuredContent.regions.map((r: any) => r.id), ["test"], "beta's Region, not namespaced");
    }
    const events = (await gateway.callTool("list_events", { region: "test" })) as Json;
    assert.equal(events.structuredContent.gateway_provider, "beta");
    const dir = join(dataDir, "provenance");
    const lines = readdirSync(dir).flatMap((f) => readFileSync(join(dir, f), "utf8").trim().split("\n").map((l) => JSON.parse(l)));
    assert.deepEqual(lines.map((l) => [l.tool, l.outcome]), [["resolve", "partial"], ["search_documents", "partial"], ["describe_provider", "partial"], ["describe_provider", "partial"], ["list_events", "ok"]]);
    assert.ok(lines.slice(0, 4).every((l) => l.errors[0].provider === "alpha"));
  });
});

describe("workspace tools", () => {
  test("a tool that wrote but cannot be recorded says what it wrote and not to retry", async () => {
    const tool: WorkspaceTool = {
      def: { name: "touch", description: "writes a file", annotations: {}, inputSchema: { type: "object" } },
      async handle() {
        return { result: okResult({ id: "c1" }), written: ["calcs/2026-11-21-x.md#c1"] };
      },
    };
    const gateway = createGateway(parseConfig({ data_dir: tempDir(), providers: [{ id: "alpha", url: "https://alpha.example/mcp" }] }), {
      upstreams: [fakeUpstream("alpha", {})],
      provenance: { record: async () => { throw new Error("disk full"); } },
      workspaceTools: [tool],
    }).gateway;
    const raw = (await gateway.callTool("touch", {})) as Json;
    assert.ok(raw.isError);
    const err = raw._meta["dev.capinaut/error"].error;
    assert.equal(err.code, "internal");
    assert.match(err.message, /touch wrote calcs\/2026-11-21-x\.md#c1, but recording it failed \(provenance log write failed: disk full\).*do not retry touch/);
    assert.deepEqual(err.details.written, ["calcs/2026-11-21-x.md#c1"]);
  });
});

describe("cold start", () => {
  test("a provider slower to start than the discovery refresh budget keeps its capability tools", async () => {
    const { startMock } = await import("./fixtures/mock-provider.ts");
    // Connecting takes 5.5 s: over the 5 s refresh budget, within the first-discovery budget.
    const mock = await startMock({ id: "alpha", capabilities: ["prices"], delayInitialize: 5500 });
    const config = parseConfig({ data_dir: tempDir(), providers: [{ id: "alpha", url: mock.url, timeout_ms: 30_000 }] });
    const { gateway } = createGateway(config, { env: {} });
    try {
      const names = (await gateway.listTools()).map((t) => t.name);
      assert.ok(names.includes("get_prices"), "get_prices is listed on the first tools/list");
    } finally {
      await gateway.close();
      await mock.close();
    }
  });
});
