// Starts two mock providers ("alpha", "beta", sharing the Region "test") and
// the gateway in front of them on stateless HTTP, for the protocol's
// conformance suite:
//   node scripts/conformance-server.ts [--port 8765] [--suite-config out.json]
// then: node <protocol>/conformance/src/cli.ts out.json
import { writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { createGateway } from "../src/index.ts";
import { parseConfig } from "../src/config.ts";
import { serveHttp } from "../src/server.ts";
import { startMock } from "../test/fixtures/mock-provider.ts";

export const FIXTURES = { resolve: { ticker: "EXB", mic: "XBUL" }, search_query: "net interest income" };

export async function startConformanceGateway(port = 0, dataDir = join(tmpdir(), `capinaut-gw-conformance-${process.pid}`)) {
  const alpha = await startMock({ id: "alpha" });
  const beta = await startMock({ id: "beta" });
  const config = parseConfig({
    data_dir: dataDir,
    providers: [
      { id: "alpha", url: alpha.url },
      { id: "beta", url: beta.url },
    ],
  });
  const { gateway } = createGateway(config);
  const { server, url } = await serveHttp(gateway, { host: "127.0.0.1", port });
  return {
    url,
    async close() {
      server.closeAllConnections();
      await new Promise<void>((r) => server.close(() => r()));
      await gateway.close();
      await alpha.close();
      await beta.close();
    },
  };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const { values } = parseArgs({ options: { port: { type: "string" }, "suite-config": { type: "string" } } });
  const { url } = await startConformanceGateway(Number(values.port ?? 8765));
  if (values["suite-config"]) writeFileSync(values["suite-config"], JSON.stringify({ url, fixtures: FIXTURES }, null, 2) + "\n");
  console.log(`gateway (alpha + beta mocks) at ${url}`);
}
