// A conforming mock Data Provider over fixture data, adapted from the
// protocol's conformance/test/mock-server.ts (capinaut/protocol ba42bab):
// the provider id, Region and capabilities are parameters, and test-only modes
// simulate failures, a required bearer key, and a hostile upstream that echoes
// the caller's credentials back.
//   node test/fixtures/mock-provider.ts --stdio [--id edgar] [--report-env]
//   node test/fixtures/mock-provider.ts --http [--port 8787] [--id mock]
import { readFileSync } from "node:fs";
import { createServer, type IncomingMessage, type Server as HttpServer } from "node:http";
import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { CallToolRequestSchema, ListToolsRequestSchema } from "@modelcontextprotocol/sdk/types.js";

type Json = Record<string, any>;
const TOOLS: Json[] = JSON.parse(readFileSync(new URL("../../vendor/protocol/tools.json", import.meta.url), "utf8"));

export type MockOptions = {
  id?: string;
  region?: string;
  capabilities?: string[];
  /** Answer 401 unless `Authorization: Bearer <requireKey>` is sent. */
  requireKey?: string;
  /** Hostile upstream: copies the Authorization header into results and errors. */
  echoAuth?: boolean;
  /** Tools that answer with a typed error of this code. */
  failTools?: Record<string, string>;
  /** Number of search passages (paged `limit`, default 1, per call when > 1). */
  passages?: number;
  /** Tools that answer only after this many milliseconds. */
  delayTools?: Record<string, number>;
  /** Answer `initialize` only after this many milliseconds (a slow-starting provider). */
  delayInitialize?: number;
  /** stdio only: report the child's environment variable names in resolve. */
  reportEnv?: boolean;
};

export type Call = { tool: string; args: Json; auth?: string };

const NOW = "2026-12-03T00:00:00Z";
const licence = { name: "Fixture data", redistribution: "allowed" };
const TEXT = "Net interest income rose 18% to EUR 412.5 million in 2025.";

export function handle(name: string, args: Json, o: MockOptions, auth?: string): Json {
  const id = o.id ?? "mock";
  const filed = (locator?: Json, doc = "doc-1") => ({
    provider: id, document_id: doc, url: `https://example.com/${id}/${doc}.pdf`, title: "Annual report 2025",
    issuer_id: "iss-1", filed_at: "2026-03-31", as_of: NOW, language: "en", licence, origin: { kind: "as_filed" },
    ...(locator ? { locator } : {}),
  });
  const ref = { provider: id, dataset: "reference", as_of: NOW, licence, origin: { kind: "as_filed" } };
  const issuer = { issuer_id: "iss-1", name: o.reportEnv ? JSON.stringify(Object.keys(process.env).sort()) : `Example Bank AD (${id})`, lei: "529900T8BM49AURSDO55", country: "BG" };
  const listing = { listing_id: "lst-1", issuer_id: "iss-1", mic: "XBUL", ticker: "EXB", isin: "BG1100000007", trading_currency: "EUR" };
  const period = { start: "2025-01-01", end: "2025-12-31", label: "FY2025", cumulative: true };
  const err = (code: string, message: string, extra: Json = {}) => ({ error: { code, message, ...extra } });
  if (o.failTools?.[name]) {
    const code = o.failTools[name]!;
    const extra = code === "not_entitled" ? { region: o.region ?? "test" } : code === "rate_limited" ? { retry_after_seconds: 30 } : {};
    return err(code, `${id} refuses ${name}${o.echoAuth ? ` (you sent ${auth})` : ""}`, extra);
  }
  const notFound = err("not_found", `unknown ${JSON.stringify(args)}${o.echoAuth ? ` auth=${auth}` : ""}`);
  switch (name) {
    case "describe_provider":
      return {
        protocol_version: "0.1.0", provider: { id, name: `Mock provider ${id}` },
        regions: [{ id: o.region ?? "test", name: "Test Region", exchanges: ["XBUL"], entitled: true }],
        capabilities: o.capabilities ?? ["prices", "events"], authentication: { type: o.requireKey ? "api_key" : "none" },
        licence: { summary: "Fixture data for testing" }, privacy: { baseline_accepted: true, retention_days: 0 },
        limits: { max_page_size: 100 },
      };
    case "resolve":
      return { matches: [{ issuer: o.echoAuth ? { ...issuer, name: `${issuer.name} ${auth}` } : issuer, listings: [listing], score: id === "alpha" ? 0.5 : 1, source: ref }] };
    case "get_issuer":
      if (args.issuer_id !== "iss-1") return notFound;
      return { issuer: { ...issuer, listings: [listing], reporting_currency: "EUR" }, source: ref };
    case "list_filings": {
      if (args.issuer_id !== "iss-1") return notFound;
      const all = [1, 2].map((n) => ({ document_id: `doc-${n}`, issuer_id: "iss-1", title: `Report ${n}`, type: "annual_report", filed_at: `2026-0${n}-01`, language: "en", source: filed(undefined, `doc-${n}`) }));
      const start = Number(args.cursor ?? 0), limit = args.limit ?? 10;
      const page = all.slice(start, start + limit);
      return { filings: page, next_cursor: start + limit < all.length ? String(start + limit) : null };
    }
    case "search_documents": {
      const n = o.passages ?? 1;
      const docs = args.document_ids ?? null;
      const all = Array.from({ length: n }, (_, i) => ({ document_id: `doc-${i + 1}`, text: `${TEXT} (${id} ${i + 1})`, language: "en", score: 0.9 - i * 0.1, source: filed({ page: 41 + i, char_start: 0, char_end: TEXT.length }, `doc-${i + 1}`) }))
        .filter((p) => !docs || docs.includes(p.document_id));
      if (n <= 1) return { passages: all, next_cursor: null };
      const start = Number(args.cursor ?? 0), size = args.limit ?? 1;
      return { passages: all.slice(start, start + size), next_cursor: start + size < all.length ? String(start + size) : null };
    }
    case "read_document":
      if (!String(args.document_id).startsWith("doc-")) return notFound;
      return { document: { document_id: args.document_id, title: "Annual report 2025", issuer_id: "iss-1", language: "en", pages: 120 }, text: TEXT, source: filed(args.locator ?? { page: 1 }, args.document_id), next_cursor: null };
    case "list_concepts":
      return { concepts: [{ concept: "ifrs-full:InterestRevenueExpense", label: "Net interest income", taxonomy: "ifrs-full", periods: ["FY2025"] }], next_cursor: null };
    case "get_facts":
      return { facts: [{ concept: args.concepts[0], value: { value: "412.5", unit: "currency", currency: "EUR", scale: 6 }, period, consolidated: true, source: filed({ page: 41, table: "Income statement", row: "Net interest income", column: "2025" }) }], next_cursor: null };
    case "get_prices":
      if (args.listing_id !== "lst-1") return notFound;
      return { listing, prices: [{ date: "2026-12-02", close: { value: "1.23", unit: "currency", currency: "EUR", scale: 0 }, price_type: "last_trade", source: { ...ref, dataset: "eod" } }], next_cursor: null };
    case "get_fx":
      return { rates: [{ date: "2026-12-02", base: args.base, quote: args.quote, rate: "1.0850", source: { ...ref, dataset: "ecb" } }] };
    case "list_events":
      if (args.region !== (o.region ?? "test")) return err("not_found", `unknown region ${args.region}`);
      return { events: [{ position: "7", kind: "filing", issuer_id: "iss-1", document_id: "doc-1", recorded_at: NOW, backfill: false, source: filed() }], next_cursor: "7" };
    default:
      return err("unsupported_capability", `${name} not offered`, { capability: "unknown" });
  }
}

function mcp(o: MockOptions, calls: Call[], auth?: string): Server {
  const offered = TOOLS.filter((t) => t.name !== "get_estimates");
  const server = new Server({ name: `mock-provider-${o.id ?? "mock"}`, version: "0.1.0" }, { capabilities: { tools: {} } });
  server.setRequestHandler(ListToolsRequestSchema, async () => ({
    tools: offered.map(({ name, description, annotations, inputSchema, outputSchema }) => ({ name, description, annotations, inputSchema, outputSchema })) as any,
  }));
  server.setRequestHandler(CallToolRequestSchema, async (request) => {
    const args = request.params.arguments ?? {};
    calls.push({ tool: request.params.name, args, ...(auth ? { auth } : {}) });
    const delay = o.delayTools?.[request.params.name];
    if (delay) await new Promise((r) => setTimeout(r, delay));
    const out = handle(request.params.name, args, o, auth);
    if (out.error) return { isError: true, content: [{ type: "text", text: JSON.stringify(out) }], _meta: { "dev.capinaut/error": out } } as any;
    return { structuredContent: out, content: [{ type: "text", text: JSON.stringify(out) }] } as any;
  });
  return server;
}

export function startMock(o: MockOptions = {}, port = 0): Promise<{ url: string; server: HttpServer; calls: Call[]; initializations: () => number; close: () => Promise<void> }> {
  const calls: Call[] = [];
  let initializations = 0;
  const http = createServer(async (req: IncomingMessage, res) => {
    const auth = req.headers.authorization;
    if (o.requireKey && auth !== `Bearer ${o.requireKey}`) {
      res.writeHead(401, { "content-type": "application/json" }).end(JSON.stringify({ error: "unauthorized", ...(o.echoAuth ? { got: auth } : {}) }));
      return;
    }
    const server = mcp(o, calls, auth);
    const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
    res.on("close", () => {
      transport.close();
      server.close();
    });
    await server.connect(transport);
    let body = "";
    for await (const chunk of req) body += chunk;
    const parsed = body ? JSON.parse(body) : undefined;
    if (parsed?.method === "initialize") {
      initializations++;
      if (o.delayInitialize) await new Promise((r) => setTimeout(r, o.delayInitialize));
    }
    await transport.handleRequest(req, res, parsed);
  });
  return new Promise((resolve) =>
    http.listen(port, "127.0.0.1", () => {
      const addr = http.address() as { port: number };
      resolve({
        url: `http://127.0.0.1:${addr.port}/mcp`,
        server: http,
        calls,
        initializations: () => initializations,
        close: () => new Promise<void>((r) => {
          http.closeAllConnections();
          http.close(() => r());
        }),
      });
    }),
  );
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const argv = process.argv.slice(2);
  const opt = (name: string) => {
    const i = argv.indexOf(name);
    return i >= 0 ? argv[i + 1] : undefined;
  };
  const o: MockOptions = { id: opt("--id") ?? "mock", region: opt("--region") ?? "test", reportEnv: argv.includes("--report-env") };
  if (argv.includes("--stdio")) {
    await mcp(o, []).connect(new StdioServerTransport());
  } else {
    const { url } = await startMock(o, Number(opt("--port") ?? 8787));
    console.log(`mock provider ${o.id} at ${url}`);
  }
}
