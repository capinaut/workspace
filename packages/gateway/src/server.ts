// Binds a Gateway to MCP: stdio for harnesses that spawn it, and stateless
// Streamable HTTP on a loopback address for harnesses that connect by URL.
import { timingSafeEqual } from "node:crypto";
import { createServer, type IncomingMessage, type Server as HttpServer, type ServerResponse } from "node:http";
import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { CallToolRequestSchema, ListToolsRequestSchema } from "@modelcontextprotocol/sdk/types.js";
import type { Gateway } from "./gateway.ts";
import type { Redactor } from "./secrets.ts";

const VERSION = "0.1.0";
const MAX_BODY_BYTES = 1 << 20;

export function mcpServer(gateway: Gateway): Server {
  const server = new Server({ name: "capinaut-gateway", version: VERSION }, { capabilities: { tools: {} } });
  server.setRequestHandler(ListToolsRequestSchema, async () => ({ tools: (await gateway.listTools()) as any }));
  server.setRequestHandler(CallToolRequestSchema, async (request) => (await gateway.callTool(request.params.name, request.params.arguments)) as any);
  return server;
}

export async function serveStdio(gateway: Gateway): Promise<Server> {
  const server = mcpServer(gateway);
  await server.connect(new StdioServerTransport());
  return server;
}

export type HttpOptions = { host: string; port: number; token?: string; /** Errors written to stderr pass through it. */ redactor?: Redactor };

function deny(res: ServerResponse, status: number, message: string): void {
  res.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify({ jsonrpc: "2.0", error: { code: -32000, message }, id: null }));
}

function tokenMatches(header: string | undefined, token: string): boolean {
  const given = Buffer.from(header?.startsWith("Bearer ") ? header.slice(7) : "");
  const want = Buffer.from(token);
  return given.length === want.length && timingSafeEqual(given, want);
}

/**
 * Stateless Streamable HTTP at `http://<host>:<port>/mcp` (plus `/healthz`).
 * Requests must name a loopback Host and carry no browser Origin, which blocks
 * DNS-rebinding pages from reaching the user's providers through the gateway.
 */
export function serveHttp(gateway: Gateway, opts: HttpOptions): Promise<{ server: HttpServer; url: string }> {
  // Set once the server is listening; requests only arrive after that.
  let allowedHosts = new Set<string>();
  const http = createServer(async (req: IncomingMessage, res: ServerResponse) => {
    try {
      if (!req.headers.host || !allowedHosts.has(req.headers.host.toLowerCase())) return deny(res, 403, "forbidden host");
      if (req.headers.origin) return deny(res, 403, "browser origins are not allowed");
      const path = new URL(req.url ?? "/", "http://localhost").pathname;
      if (path === "/healthz" && req.method === "GET") return void res.writeHead(200, { "content-type": "text/plain" }).end("ok\n");
      if (path !== "/mcp") return deny(res, 404, "not found");
      if (opts.token && !tokenMatches(req.headers.authorization, opts.token)) return deny(res, 401, "unauthorized");
      if (req.method !== "POST") return deny(res, 405, "method not allowed: this server is stateless; POST JSON-RPC to /mcp");

      let size = 0;
      const chunks: Buffer[] = [];
      for await (const chunk of req) {
        size += (chunk as Buffer).length;
        if (size > MAX_BODY_BYTES) return deny(res, 413, "request too large");
        chunks.push(chunk as Buffer);
      }
      let body: unknown;
      try {
        body = chunks.length ? JSON.parse(Buffer.concat(chunks).toString("utf8")) : undefined;
      } catch {
        return deny(res, 400, "invalid JSON");
      }
      const server = mcpServer(gateway);
      const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
      res.on("close", () => {
        transport.close().catch(() => {});
        server.close().catch(() => {});
      });
      await server.connect(transport);
      await transport.handleRequest(req, res, body);
    } catch (e) {
      if (!res.headersSent) deny(res, 500, "internal error");
      const message = `capinaut-gateway: HTTP request failed: ${(e as Error).message}`;
      process.stderr.write(`${opts.redactor ? opts.redactor.redactLog(message) : message}\n`);
    }
  });
  return new Promise((resolve, reject) => {
    http.once("error", reject);
    http.listen(opts.port, opts.host, () => {
      const { port } = http.address() as { port: number };
      allowedHosts = new Set([`127.0.0.1:${port}`, `localhost:${port}`, `[::1]:${port}`]);
      if (!opts.token) {
        process.stderr.write(
          "capinaut-gateway: warning: HTTP is served without a token (set http.token_env); any local process can use your provider keys through it\n",
        );
      }
      const host = opts.host === "::1" ? "[::1]" : opts.host;
      resolve({ server: http, url: `http://${host}:${port}/mcp` });
    });
  });
}
