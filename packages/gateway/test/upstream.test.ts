// The upstream client's lifecycle: a slow answer keeps the connection, and
// close() also closes a connection that was still being made.
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { describe, test } from "node:test";
import { Redactor } from "../src/secrets.ts";
import { McpUpstream } from "../src/upstream.ts";
import { startMock } from "./fixtures/mock-provider.ts";

describe("upstream client lifecycle", () => {
  test("a request that times out does not tear the connection down", async () => {
    const mock = await startMock({ id: "alpha", delayTools: { list_concepts: 1500 } });
    const up = new McpUpstream({ id: "alpha", url: mock.url, timeout_ms: 300 }, new Redactor());
    try {
      assert.ok((await up.call("get_issuer", { issuer_id: "iss-1" })).ok);
      assert.equal(mock.initializations(), 1);
      const slow = await up.call("list_concepts", { issuer_id: "iss-1" });
      assert.equal(slow.ok, false);
      assert.ok((await up.call("get_issuer", { issuer_id: "iss-1" })).ok);
      assert.equal(mock.initializations(), 1, "the same connection serves the next call");
    } finally {
      await up.close();
      await mock.close();
    }
  });

  test("close() while connecting closes the new client and later calls fail", async () => {
    const mock = await startMock({ id: "alpha" });
    const up = new McpUpstream({ id: "alpha", url: mock.url, timeout_ms: 5000 }, new Redactor());
    try {
      const pending = up.call("get_issuer", { issuer_id: "iss-1" });
      await up.close();
      const r = await pending;
      assert.equal(r.ok, false);
      assert.match(!r.ok ? r.error.error.message : "", /shutting down/);
      const later = await up.call("get_issuer", { issuer_id: "iss-1" });
      assert.equal(later.ok, false);
      assert.equal(mock.calls.length, 0, "no tool call reached the provider");
    } finally {
      await mock.close();
    }
  });

  test("a short call timeout stops waiting but leaves the shared connect to calls with a longer budget", async () => {
    // Connecting takes 600 ms: longer than discovery's budget, well within the provider's.
    const mock = await startMock({ id: "alpha", delayInitialize: 600 });
    const up = new McpUpstream({ id: "alpha", url: mock.url, timeout_ms: 20_000 }, new Redactor());
    try {
      const [discovery, routed] = await Promise.all([
        up.call("describe_provider", {}, { timeout_ms: 300 }),
        up.call("get_issuer", { issuer_id: "iss-1" }),
      ]);
      assert.equal(discovery.ok, false);
      assert.match(!discovery.ok ? discovery.error.error.message : "", /connecting timed out after 300 ms/);
      assert.ok(routed.ok, "the routed call got the connect discovery gave up on");
      assert.ok((await up.call("describe_provider", {}, { timeout_ms: 300 })).ok, "the next discovery sees it up");
      assert.equal(mock.initializations(), 1);
    } finally {
      await up.close();
      await mock.close();
    }
  });

  test("connecting and the request share one deadline", async () => {
    // Each step alone fits the 500 ms budget; together they don't.
    const mock = await startMock({ id: "alpha", delayInitialize: 400, delayTools: { describe_provider: 400 } });
    const up = new McpUpstream({ id: "alpha", url: mock.url, timeout_ms: 20_000 }, new Redactor());
    try {
      const started = Date.now();
      const r = await up.call("describe_provider", {}, { timeout_ms: 500 });
      const took = Date.now() - started;
      assert.equal(r.ok, false);
      assert.ok(took < 680, `took ${took} ms`); // the old per-step budgets took ~800 ms
    } finally {
      await up.close();
      await mock.close();
    }
  });

  test("close() during a hung connect returns at once, not after the connect timeout", async () => {
    // A provider that accepts the connection and never answers.
    const hung = createServer(() => {});
    await new Promise<void>((r) => hung.listen(0, "127.0.0.1", () => r()));
    const { port } = hung.address() as { port: number };
    const up = new McpUpstream({ id: "alpha", url: `http://127.0.0.1:${port}/mcp`, timeout_ms: 20_000 }, new Redactor());
    try {
      const pending = up.call("get_issuer", { issuer_id: "iss-1" });
      await new Promise((r) => setTimeout(r, 100));
      const started = Date.now();
      await up.close();
      assert.ok(Date.now() - started < 2000, `close() took ${Date.now() - started} ms`);
      const r = await pending;
      assert.equal(r.ok, false);
    } finally {
      hung.closeAllConnections();
      await new Promise((r) => hung.close(r));
    }
  });
});
