import { mkdtempSync, readdirSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createGateway } from "../src/index.ts";
import { parseConfig } from "../src/config.ts";
import type { Gateway } from "../src/gateway.ts";
import type { Json } from "../src/protocol.ts";
import { startMock, type MockOptions } from "./fixtures/mock-provider.ts";

export type Mock = Awaited<ReturnType<typeof startMock>>;

export function tempDir(prefix = "capinaut-gw-"): string {
  return mkdtempSync(join(tmpdir(), prefix));
}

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
