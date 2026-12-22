// In-process providers in front of the real gateway, answering with the
// gateway's own conforming fixture data.
import { createGateway, parseConfig } from "@capinaut/gateway";
import { handle, type MockOptions } from "../../gateway/test/fixtures/mock-provider.ts";
import { gatewayDataProviders } from "../src/data-providers.ts";
import { tempDir } from "../../gateway/test/temp-dir.ts";

export const fakeGateway = (providers: Array<MockOptions & { id: string }>) => {
  const config = parseConfig({
    data_dir: tempDir("capinaut-gw-"),
    providers: providers.map((p) => ({ id: p.id, url: `https://${p.id}.example.com/mcp` })),
  });
  const calls: Array<{ provider: string; tool: string; args: Record<string, unknown> }> = [];
  const upstreams = providers.map((p) => ({
    id: p.id,
    call: async (tool: string, args: Record<string, any>) => {
      calls.push({ provider: p.id, tool, args });
      const data = handle(tool, args, { capabilities: ["prices"], ...p });
      return data.error ? { ok: false as const, error: data as any } : { ok: true as const, data };
    },
    close: async () => {},
  }));
  const { gateway } = createGateway(config, { upstreams });
  return { gateway, calls, dataProviders: gatewayDataProviders(gateway, () => new Date("2026-12-08T12:00:00Z")) };
};
