// Routing, id namespacing round-trips, fan-out merging and partial failure,
// against two mock providers ("alpha" and "beta") on random ports.
import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";
import { harness, type Harness } from "./helpers.ts";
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
