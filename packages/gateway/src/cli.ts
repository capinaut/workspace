#!/usr/bin/env node
// capinaut-gateway serve --config <file> (--stdio | --http [--port N]) [--research-folder DIR] [--max-read-chars N] [--max-page-size N]
import type { Server as HttpServer } from "node:http";
import { parseArgs } from "node:util";
import { ConfigError, DEFAULT_AGENT_LIMITS, expand, loadConfig, readKey } from "./config.ts";
import { createGateway } from "./index.ts";
import type { Redactor } from "./secrets.ts";
import { serveHttp, serveStdio } from "./server.ts";

const USAGE = `usage:
  capinaut-gateway serve --config <gateway.json> --stdio [--research-folder DIR] [--max-read-chars N] [--max-page-size N]
  capinaut-gateway serve --config <gateway.json> --http [--port N] [--research-folder DIR] [--max-read-chars N] [--max-page-size N]

--research-folder overrides the config's "research_folder" (where calc writes).

Default agent-session limits: max_read_chars=${DEFAULT_AGENT_LIMITS.max_read_chars}, max_page_size=${DEFAULT_AGENT_LIMITS.max_page_size}, trim_document_sections=${DEFAULT_AGENT_LIMITS.trim_document_sections} (override in gateway.json "limits" or via flags).
Config: see packages/gateway/README.md. Provider keys come from the environment
variables or 0600 key files the config names; they are never printed.`;

/** Set once the gateway exists; every error printed passes through it. */
let redactor: Redactor | undefined;
const redact = (text: string) => (redactor ? redactor.redactLog(text) : text);

async function main(): Promise<number> {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      config: { type: "string", short: "c" },
      stdio: { type: "boolean" },
      http: { type: "boolean" },
      port: { type: "string" },
      "research-folder": { type: "string" },
      "max-read-chars": { type: "string" },
      "max-page-size": { type: "string" },
      help: { type: "boolean", short: "h" },
    },
  });
  if (values.help || positionals[0] !== "serve" || !values.config || values.stdio === values.http) {
    console.error(USAGE);
    return values.help ? 0 : 2;
  }
  if (values.port !== undefined && !(/^\d+$/.test(values.port) && Number(values.port) <= 65535)) {
    console.error(`capinaut-gateway: --port must be an integer from 0 to 65535`);
    return 2;
  }
  for (const flag of ["max-read-chars", "max-page-size"] as const) {
    const raw = values[flag];
    if (raw !== undefined && !(/^\d+$/.test(raw) && Number.isSafeInteger(Number(raw)) && Number(raw) >= 1)) {
      console.error(`capinaut-gateway: --${flag} must be a positive integer`);
      return 2;
    }
  }
  const config = loadConfig(values.config);
  if (values.port !== undefined) config.http.port = Number(values.port);
  if (values["research-folder"] !== undefined) config.research_folder = expand(values["research-folder"], process.cwd());
  config.limits = {
    max_read_chars: values["max-read-chars"] !== undefined ? Number(values["max-read-chars"]) : (config.limits?.max_read_chars ?? DEFAULT_AGENT_LIMITS.max_read_chars),
    max_page_size: values["max-page-size"] !== undefined ? Number(values["max-page-size"]) : (config.limits?.max_page_size ?? DEFAULT_AGENT_LIMITS.max_page_size),
    trim_document_sections: config.limits?.trim_document_sections ?? DEFAULT_AGENT_LIMITS.trim_document_sections,
  };
  const created = createGateway(config);
  const gateway = created.gateway;
  redactor = created.redactor;
  // Once serving, start the providers, so the harness's first tools/list finds
  // them warm. Not before: a startup failure then has no providers to tear down.
  const warm = () => void gateway.discover().catch(() => {});
  let httpServer: HttpServer | undefined;
  const shutdown = async () => {
    if (httpServer) {
      httpServer.closeAllConnections();
      await new Promise<void>((r) => httpServer!.close(() => r()));
    }
    await gateway.close();
    process.exit(0);
  };
  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);
  if (values.stdio) {
    await serveStdio(gateway);
    warm();
    process.stdin.on("end", shutdown);
    return -1;
  }
  let token: string | undefined;
  if (config.http.token_env) {
    token = readKey("http", { key_env: config.http.token_env });
    created.redactor.add(token);
  }
  const { url, server } = await serveHttp(gateway, { host: config.http.host, port: config.http.port, redactor: created.redactor, ...(token ? { token } : {}) });
  httpServer = server;
  warm();
  console.error(`capinaut-gateway: serving ${config.providers.length} provider(s) at ${url}`);
  return -1;
}

main().then(
  (code) => {
    if (code >= 0) process.exit(code);
  },
  (e) => {
    console.error(redact(`capinaut-gateway: ${e instanceof ConfigError ? e.message : (e as Error).stack ?? e}`));
    process.exit(e instanceof ConfigError ? 2 : 1);
  },
);
