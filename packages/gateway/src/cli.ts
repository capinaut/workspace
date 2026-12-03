#!/usr/bin/env node
// capinaut-gateway serve --config <file> (--stdio | --http [--port N])
import { parseArgs } from "node:util";
import { ConfigError, loadConfig, readKey } from "./config.ts";
import { createGateway } from "./index.ts";
import { serveHttp, serveStdio } from "./server.ts";

const USAGE = `usage:
  capinaut-gateway serve --config <gateway.json> --stdio
  capinaut-gateway serve --config <gateway.json> --http [--port 8765]

Config: see packages/gateway/README.md. Provider keys come from the environment
variables or 0600 key files the config names; they are never printed.`;

async function main(): Promise<number> {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      config: { type: "string", short: "c" },
      stdio: { type: "boolean" },
      http: { type: "boolean" },
      port: { type: "string" },
      help: { type: "boolean", short: "h" },
    },
  });
  if (values.help || positionals[0] !== "serve" || !values.config || values.stdio === values.http) {
    console.error(USAGE);
    return values.help ? 0 : 2;
  }
  const config = loadConfig(values.config);
  if (values.port !== undefined) config.http.port = Number(values.port);
  const { gateway, redactor } = createGateway(config);
  const shutdown = async () => {
    await gateway.close();
    process.exit(0);
  };
  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);
  if (values.stdio) {
    await serveStdio(gateway);
    process.stdin.on("end", shutdown);
    return -1;
  }
  let token: string | undefined;
  if (config.http.token_env) {
    token = readKey("http", { key_env: config.http.token_env });
    redactor.add(token);
  }
  const { url } = await serveHttp(gateway, { host: config.http.host, port: config.http.port, ...(token ? { token } : {}) });
  console.error(`capinaut-gateway: serving ${config.providers.length} provider(s) at ${url}`);
  return -1;
}

main().then(
  (code) => {
    if (code >= 0) process.exit(code);
  },
  (e) => {
    console.error(`capinaut-gateway: ${e instanceof ConfigError ? e.message : (e as Error).stack ?? e}`);
    process.exit(e instanceof ConfigError ? 2 : 1);
  },
);
