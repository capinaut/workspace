// The provenance log: one JSON line per tool call, with a hash of exactly what
// the harness received and every source block in it.
import assert from "node:assert/strict";
import { readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { after, before, describe, test } from "node:test";
import { JsonlProvenanceLog, canonicalJson, collectSources, sha256 } from "../src/provenance.ts";
import { Redactor } from "../src/secrets.ts";
import { harness, tempDir, type Harness } from "./helpers.ts";

describe("provenance helpers", () => {
  test("canonical JSON sorts keys so equal values hash equally", () => {
    assert.equal(canonicalJson({ b: 1, a: [{ d: 2, c: null }] }), '{"a":[{"c":null,"d":2}],"b":1}');
    assert.equal(sha256({ a: 1, b: 2 }), sha256({ b: 2, a: 1 }));
  });

  test("collectSources finds every source block with its JSON Pointer", () => {
    const found = collectSources({ passages: [{ source: { provider: "p" }, translation: { source: { provider: "p", x: 1 } } }] }, "p");
    assert.deepEqual(found.map((s) => s.path), ["/passages/0/source", "/passages/0/translation/source"]);
  });
});

describe("the log", () => {
  let h: Harness;
  before(async () => {
    h = await harness({ mocks: [{ id: "alpha" }, { id: "beta", failTools: { resolve: "internal" } }] });
  });
  after(() => h.close());

  test("one line per call: ids as asked and as sent, hash of the result, the source blocks", async () => {
    const r = await h.call("get_facts", { issuer_id: "alpha:iss-1", concepts: ["ifrs-full:InterestRevenueExpense"] });
    const line = h.log().at(-1)!;
    assert.equal(line.v, 1);
    assert.equal(line.tool, "get_facts");
    assert.deepEqual(line.providers, ["alpha"]);
    assert.deepEqual(line.arguments, { issuer_id: "alpha:iss-1", concepts: ["ifrs-full:InterestRevenueExpense"] });
    assert.deepEqual(line.upstream_arguments, { alpha: { issuer_id: "iss-1", concepts: ["ifrs-full:InterestRevenueExpense"] } });
    assert.equal(line.outcome, "ok");
    assert.equal(line.result_sha256, sha256(r.data));
    assert.equal(line.sources.length, 1);
    assert.deepEqual(line.sources[0], { provider: "alpha", path: "/facts/0/source", source: r.data.facts[0].source });
    assert.match(line.ts, /^\d{4}-\d{2}-\d{2}T/);
    assert.match(line.call_id, /^[0-9a-f-]{36}$/);
  });

  test("fan-outs record every provider, partial outcomes and their errors", async () => {
    const r = await h.call("resolve", { query: "Example" });
    const line = h.log().at(-1)!;
    assert.equal(line.tool, "resolve");
    assert.deepEqual(line.providers, ["alpha", "beta"]);
    assert.equal(line.outcome, "partial");
    assert.equal(line.result_sha256, sha256(r.data));
    assert.deepEqual(line.errors, [{ provider: "beta", error: { code: "internal", message: "beta refuses resolve" } }]);
    assert.equal(line.sources[0].provider, "alpha");
  });

  test("errors are logged too, hashed as the typed error the harness saw", async () => {
    const r = await h.call("get_issuer", { issuer_id: "nope" });
    const line = h.log().at(-1)!;
    assert.equal(line.outcome, "error");
    assert.equal(line.result_sha256, sha256(r.error));
    assert.deepEqual(line.sources, []);
  });

  test("append-only JSONL per UTC day, readable only by the user", async () => {
    const lines = h.logText().trim().split("\n");
    assert.ok(lines.length >= 3);
    for (const l of lines) JSON.parse(l);
    const day = String(h.log().at(-1)!.ts).slice(0, 10);
    const file = join(h.dataDir, "provenance", `${day}.jsonl`);
    assert.equal(statSync(file).mode & 0o777, 0o600);
    assert.equal(statSync(join(h.dataDir, "provenance")).mode & 0o777, 0o700);
  });

  test("concurrent calls never interleave lines", async () => {
    const before = h.log().length;
    await Promise.all(Array.from({ length: 20 }, () => h.call("read_document", { document_id: "alpha:doc-1" })));
    const after = h.log();
    assert.equal(after.length, before + 20);
  });
});

describe("the log directory", () => {
  const entry = { tool: "t", providers: [], arguments: {}, outcome: "ok" as const, result_sha256: "x", sources: [] };

  test("a failed mkdir is retried on the next record", async () => {
    const dataDir = tempDir();
    writeFileSync(join(dataDir, "provenance"), "in the way");
    const log = new JsonlProvenanceLog(dataDir, new Redactor());
    await assert.rejects(log.record(entry));
    rmSync(join(dataDir, "provenance"));
    const rec = await log.record(entry);
    assert.equal(readFileSync(log.fileFor(rec.ts), "utf8").trim().split("\n").length, 1);
  });

  test("a directory deleted while running is made again", async () => {
    const log = new JsonlProvenanceLog(tempDir(), new Redactor());
    await log.record(entry);
    rmSync(log.dir, { recursive: true });
    const rec = await log.record(entry);
    assert.equal(readFileSync(log.fileFor(rec.ts), "utf8").trim().split("\n").length, 1);
  });
});
