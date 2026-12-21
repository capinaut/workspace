import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { describe, test } from "node:test";
import { fileURLToPath } from "node:url";
import { ConfigError, DEFAULT_AGENT_LIMITS, parseConfig } from "../src/config.ts";
import { createGateway, type Upstream } from "../src/index.ts";
import type { Json } from "../src/protocol.ts";
import { harness, tempDir } from "./helpers.ts";

const cli = fileURLToPath(new URL("../src/cli.ts", import.meta.url));

function recordingUpstream(id: string, handlers: Record<string, (args: Json) => Json>): { upstream: Upstream; seen: Array<{ tool: string; args: Json }> } {
  const seen: Array<{ tool: string; args: Json }> = [];
  const upstream: Upstream = {
    id,
    async call(tool, args) {
      seen.push({ tool, args });
      const fn = handlers[tool];
      if (!fn) return { ok: false, error: { error: { code: "not_found", message: `no handler for ${tool}`, retryable: false } } };
      return { ok: true, data: fn(args) };
    },
    async close() {},
  };
  return { upstream, seen };
}

const baseSource = {
  provider: "alpha",
  document_id: "doc-1",
  url: "https://example.com/alpha/doc-1.htm",
  title: "10-K Annual Report",
  issuer_id: "iss-1",
  filed_at: "2026-02-20",
  as_of: "2026-12-21T00:00:00Z",
  licence: { name: "Public", redistribution: "allowed" },
  origin: { kind: "as_filed" },
};

describe("gateway payload limits", () => {
  test("parseConfig validates optional limits fields", () => {
    const ok = parseConfig({
      providers: [{ id: "alpha", url: "https://example.com/mcp" }],
      limits: { max_read_chars: 10000, max_page_size: 20, trim_document_sections: true },
    });
    assert.deepEqual(ok.limits, { max_read_chars: 10000, max_page_size: 20, trim_document_sections: true });
    assert.throws(() => parseConfig({ providers: [{ id: "alpha", url: "https://example.com/mcp" }], limits: { max_read_chars: 0 } }), ConfigError);
    assert.throws(() => parseConfig({ providers: [{ id: "alpha", url: "https://example.com/mcp" }], limits: { max_page_size: -5 } }), ConfigError);
    assert.throws(() => parseConfig({ providers: [{ id: "alpha", url: "https://example.com/mcp" }], limits: { trim_document_sections: "yes" } }), ConfigError);
  });

  test("clamps read_document max_chars, trims document.sections on located/paged reads, and keeps sections on initial read", async () => {
    const rec = recordingUpstream("alpha", {
      read_document: (args) => ({
        document: {
          document_id: args.document_id,
          title: "10-K Annual Report",
          issuer_id: "iss-1",
          language: "en",
          sections: [
            { title: "Item 1. Business", char_start: 0, char_end: 50000 },
            { title: "Item 8. Financial Statements", char_start: 50000, char_end: 200000 },
          ],
        },
        text: "excerpt",
        source: baseSource,
        next_cursor: args.cursor ? null : "page2",
      }),
    });
    const config = parseConfig({
      data_dir: tempDir("capinaut-limits-"),
      providers: [{ id: "alpha", url: "https://example.com/mcp" }],
      limits: { max_read_chars: 12_000, max_page_size: 25, trim_document_sections: true },
    });
    const { gateway } = createGateway(config, { upstreams: [rec.upstream] });

    // Initial unlocated read: clamps missing max_chars to 12_000 and keeps sections.
    const initial = await gateway.callTool("read_document", { document_id: "alpha:doc-1" });
    assert.equal(initial.isError, undefined);
    assert.equal(rec.seen.at(-1)!.args.max_chars, 12_000);
    assert.equal((initial.structuredContent as Json).document.sections.length, 2);

    // Located read requesting 45_000 chars: clamped to 12_000 and sections stripped.
    const located = await gateway.callTool("read_document", {
      document_id: "alpha:doc-1",
      locator: { char_start: 1000, char_end: 46000 },
      max_chars: 45_000,
    });
    assert.equal(located.isError, undefined);
    assert.equal(rec.seen.at(-1)!.args.max_chars, 12_000);
    assert.equal((located.structuredContent as Json).document.sections, undefined);

    // Smaller caller max_chars is respected; cursor read also strips sections.
    const paged = await gateway.callTool("read_document", {
      document_id: "alpha:doc-1",
      cursor: (initial.structuredContent as Json).next_cursor,
      max_chars: 4_000,
    });
    assert.equal(paged.isError, undefined);
    assert.equal(rec.seen.at(-1)!.args.max_chars, 4_000);
    assert.equal((paged.structuredContent as Json).document.sections, undefined);
  });

  test("clamps limit on list_filings, list_concepts, get_facts, and search_documents and advertises limits in describe_provider", async () => {
    const rec = recordingUpstream("alpha", {
      describe_provider: () => ({
        protocol_version: "0.1.0",
        provider: { id: "alpha", name: "Alpha" },
        regions: [{ id: "us", name: "US", exchanges: ["XNYS"], entitled: true }],
        capabilities: ["estimates"],
        authentication: { type: "none" },
        licence: { summary: "Public" },
        privacy: { baseline_accepted: true },
        limits: { max_page_size: 100, max_read_chars: 50_000 },
      }),
      list_filings: () => ({ filings: [], next_cursor: null }),
      list_concepts: () => ({ concepts: [], next_cursor: null }),
      get_facts: () => ({ facts: [], next_cursor: null }),
      get_estimates: () => ({ estimates: [], next_cursor: null }),
      list_events: () => ({ events: [], next_cursor: null }),
      search_documents: () => ({ passages: [], next_cursor: null }),
    });
    const config = parseConfig({
      data_dir: tempDir("capinaut-limits-"),
      providers: [{ id: "alpha", url: "https://example.com/mcp" }],
      limits: DEFAULT_AGENT_LIMITS,
    });
    const { gateway } = createGateway(config, { upstreams: [rec.upstream] });

    const desc = (await gateway.callTool("describe_provider", {})).structuredContent as Json;
    assert.deepEqual(desc.limits, { max_page_size: 25, max_read_chars: 12_000 });

    assert.equal((await gateway.callTool("list_filings", { issuer_id: "alpha:iss-1", limit: 60 })).isError, undefined);
    assert.equal(rec.seen.at(-1)!.args.limit, 25);

    assert.equal((await gateway.callTool("list_concepts", { issuer_id: "alpha:iss-1", limit: 400 })).isError, undefined);
    assert.equal(rec.seen.at(-1)!.args.limit, 25);

    assert.equal((await gateway.callTool("get_facts", { issuer_id: "alpha:iss-1", concepts: ["us-gaap:Revenues"] })).isError, undefined);
    assert.equal(rec.seen.at(-1)!.args.limit, 25);

    assert.equal((await gateway.callTool("get_facts", { issuer_id: "alpha:iss-1", concepts: ["us-gaap:Revenues"], limit: 10 })).isError, undefined);
    assert.equal(rec.seen.at(-1)!.args.limit, 10);

    assert.equal((await gateway.callTool("get_estimates", { issuer_id: "alpha:iss-1", limit: 50 })).isError, undefined);
    assert.equal(rec.seen.at(-1)!.args.limit, 25);

    assert.equal((await gateway.callTool("search_documents", { query: "revenue", limit: 80 })).isError, undefined);
    assert.equal(rec.seen.at(-1)!.args.limit, 25);

    assert.equal((await gateway.callTool("search_documents", { query: "revenue" })).isError, undefined);
    assert.equal(rec.seen.at(-1)!.args.limit, 25);

    // ignoreLimits leaves the gateway unclamped even when config.limits is set (used by in-process Host citation checks).
    const { gateway: unbounded } = createGateway(config, { upstreams: [rec.upstream], ignoreLimits: true });
    const unboundedDesc = (await unbounded.callTool("describe_provider", {})).structuredContent as Json;
    assert.deepEqual(unboundedDesc.limits, { max_page_size: 100, max_read_chars: 50_000 });
    assert.equal((await unbounded.callTool("list_filings", { issuer_id: "alpha:iss-1", limit: 60 })).isError, undefined);
    assert.equal(rec.seen.at(-1)!.args.limit, 60);
  });

  test("in-process gateway without configured limits does not clamp caller max_chars", async () => {
    const h = await harness({ mocks: [{ id: "alpha" }] });
    try {
      const desc = await h.call("describe_provider");
      assert.equal(desc.data.limits.max_page_size, 100);
      assert.equal(desc.data.limits.max_read_chars, undefined);
    } finally {
      await h.close();
    }
  });

  test("CLI rejects invalid or unsafe --max-read-chars and --max-page-size", () => {
    for (const flag of ["--max-read-chars", "--max-page-size"]) {
      for (const bad of ["0", "999999999999999999999"]) {
        assert.throws(
          () => execFileSync(process.execPath, [cli, "serve", "--config", "/nonexistent.json", "--stdio", flag, bad], { encoding: "utf8", stdio: "pipe" }),
          (err: { status: number; stderr: string }) => err.status === 2 && err.stderr.includes(`${flag} must be a positive integer`),
        );
      }
    }
  });
});
