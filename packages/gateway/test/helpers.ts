import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { createGateway } from "../src/index.ts";
import { parseConfig } from "../src/config.ts";
import type { Gateway } from "../src/gateway.ts";
import type { Json } from "../src/protocol.ts";
import { startMock, type MockOptions } from "./fixtures/mock-provider.ts";
import { tempDir } from "./temp-dir.ts";

export { tempDir };

export type Mock = Awaited<ReturnType<typeof startMock>>;

export type Harness = {
  gateway: Gateway;
  mocks: Record<string, Mock>;
  dataDir: string;
  config: Json;
  call(name: string, args?: Json): Promise<{ ok: boolean; data: Json; error: Json | null; raw: Json }>;
  log(): Json[];
  logText(): string;
  close(): Promise<void>;
};

/** A gateway (in-process) in front of mock providers on random ports. */
export async function harness(opts: {
  mocks: (MockOptions & { id: string; auth?: Json })[];
  extra?: Json;
  env?: NodeJS.ProcessEnv;
  now?: () => Date;
}): Promise<Harness> {
  const mocks: Record<string, Mock> = {};
  for (const m of opts.mocks) mocks[m.id] = await startMock(m);
  const dataDir = tempDir();
  const config: Json = {
    data_dir: dataDir,
    providers: opts.mocks.map((m) => ({ id: m.id, url: mocks[m.id]!.url, ...(m.auth ? { auth: m.auth } : {}), timeout_ms: 5000 })),
    ...(opts.extra ?? {}),
  };
  const { gateway } = createGateway(parseConfig(config), { env: opts.env ?? {}, ...(opts.now ? { now: opts.now } : {}) });
  const files = () => {
    try {
      return readdirSync(join(dataDir, "provenance")).sort().map((f) => join(dataDir, "provenance", f));
    } catch {
      return [];
    }
  };
  return {
    gateway,
    mocks,
    dataDir,
    config,
    async call(name, args = {}) {
      const raw = (await gateway.callTool(name, args)) as Json;
      return { ok: !raw.isError, data: raw.structuredContent ?? null, error: raw._meta?.["dev.capinaut/error"] ?? null, raw };
    },
    logText: () => files().map((f) => readFileSync(f, "utf8")).join(""),
    log: () => files().flatMap((f) => readFileSync(f, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l))),
    async close() {
      await gateway.close();
      await Promise.all(Object.values(mocks).map((m) => m.close()));
    },
  };
}

/**
 * The gateway's own CLI serving over stdio, as a harness would spawn it, in front of one local mock provider `local`,
 * with `extra` added to its configuration and `flags` to its command line.
 */
export async function stdioGateway(opts: { extra?: Json; flags?: string[] } = {}): Promise<Client> {
  const dir = tempDir();
  const configPath = join(dir, "gateway.json");
  writeFileSync(
    configPath,
    JSON.stringify({
      data_dir: join(dir, "data"),
      providers: [{ id: "local", command: process.execPath, args: [new URL("./fixtures/mock-provider.ts", import.meta.url).pathname, "--stdio", "--id", "local"] }],
      ...(opts.extra ?? {}),
    }),
  );
  const client = new Client({ name: "test-harness", version: "0" });
  await client.connect(
    new StdioClientTransport({
      command: process.execPath,
      args: [new URL("../src/cli.ts", import.meta.url).pathname, "serve", "--config", configPath, "--stdio", ...(opts.flags ?? [])],
      stderr: "pipe",
    }),
  );
  return client;
}
