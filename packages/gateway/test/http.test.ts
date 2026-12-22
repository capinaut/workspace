// The gateway over stateless Streamable HTTP: an MCP client works end to end,
// browsers and foreign Host headers are refused, an optional token is enforced,
// and the protocol's own conformance suite passes against the gateway.
import assert from "node:assert/strict";
import { existsSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { after, before, describe, test } from "node:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { createGateway } from "../src/index.ts";
import { parseConfig } from "../src/config.ts";
import { serveHttp } from "../src/server.ts";
import { FIXTURES, startConformanceGateway } from "../scripts/conformance-server.ts";
import { startMock } from "./fixtures/mock-provider.ts";
import { tempDir, type Mock } from "./helpers.ts";

const INIT = { jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "t", version: "0" } } };
const HEADERS = { "content-type": "application/json", accept: "application/json, text/event-stream" };

describe("HTTP transport", () => {
  let mock: Mock;
  let url: string;
  let close: () => Promise<void>;
  before(async () => {
    mock = await startMock({ id: "alpha" });
    const { gateway } = createGateway(parseConfig({ data_dir: tempDir(), providers: [{ id: "alpha", url: mock.url }] }));
    const s = await serveHttp(gateway, { host: "127.0.0.1", port: 0, token: "local-token-123" });
    url = s.url;
    close = async () => {
      s.server.closeAllConnections();
      await new Promise<void>((r) => s.server.close(() => r()));
      await gateway.close();
      await mock.close();
    };
  });
  after(() => close());

  test("an MCP client lists tools and calls them with the token", async () => {
    const client = new Client({ name: "t", version: "0" });
    await client.connect(new StreamableHTTPClientTransport(new URL(url), { requestInit: { headers: { Authorization: "Bearer local-token-123" } } }));
    const tools = (await client.listTools()).tools;
    assert.ok(tools.some((t) => t.name === "get_facts"));
    const r = (await client.callTool({ name: "get_issuer", arguments: { issuer_id: "alpha:iss-1" } })) as any;
    assert.equal(r.structuredContent.issuer.issuer_id, "alpha:iss-1");
    await client.close();
  });

  test("refuses missing tokens, browser origins and foreign Host headers", async () => {
    const noToken = await fetch(url, { method: "POST", headers: HEADERS, body: JSON.stringify(INIT) });
    assert.equal(noToken.status, 401);
    const auth = { ...HEADERS, authorization: "Bearer local-token-123" };
    const browser = await fetch(url, { method: "POST", headers: { ...auth, origin: "https://evil.example" }, body: JSON.stringify(INIT) });
    assert.equal(browser.status, 403);
    const port = new URL(url).port;
    const rebinding = await new Promise<number>((resolve, reject) => {
      // fetch() won't let us set Host, so use node:http directly.
      import("node:http").then(({ request }) => {
        const req = request({ host: "127.0.0.1", port, path: "/mcp", method: "POST", headers: { ...auth, host: `evil.example:${port}` } }, (res) => resolve(res.statusCode!));
        req.on("error", reject);
        req.end(JSON.stringify(INIT));
      });
    });
    assert.equal(rebinding, 403);
    const upperHost = await new Promise<number>((resolve, reject) => {
      import("node:http").then(({ request }) => {
        const req = request({ host: "127.0.0.1", port, path: "/mcp", method: "POST", headers: { ...auth, host: `LOCALHOST:${port}` } }, (res) => resolve(res.statusCode!));
        req.on("error", reject);
        req.end(JSON.stringify(INIT));
      });
    });
    assert.equal(upperHost, 200, "Host is compared case-insensitively");
    const ok = await fetch(url, { method: "POST", headers: auth, body: JSON.stringify(INIT) });
    assert.equal(ok.status, 200);
    const get = await fetch(url, { headers: auth });
    assert.equal(get.status, 405);
    const health = await fetch(url.replace("/mcp", "/healthz"));
    assert.equal(health.status, 200);
  });
});

describe("command line", () => {
  test("--port must be an integer from 0 to 65535", async () => {
    const { spawnSync } = await import("node:child_process");
    for (const port of ["99999", "80.5", "abc", "-1"]) {
      const r = spawnSync(process.execPath, [new URL("../src/cli.ts", import.meta.url).pathname, "serve", "--config", "unused.json", "--http", `--port=${port}`], { encoding: "utf8" });
      assert.equal(r.status, 2, port);
      assert.match(r.stderr, /--port must be an integer from 0 to 65535/, port);
    }
  });
});

describe("protocol conformance suite against the gateway", () => {
  const protocolDir = process.env.CAPINAUT_PROTOCOL_DIR ?? new URL("../../../../capinaut-protocol/", import.meta.url).pathname;
  const cli = join(protocolDir, "conformance", "src", "cli.ts");
  const available = existsSync(cli) && existsSync(join(protocolDir, "conformance", "node_modules"));

  test("passes with the gateway fronting two providers", { skip: available ? false : `set CAPINAUT_PROTOCOL_DIR to a capinaut/protocol checkout with conformance/node_modules (looked in ${protocolDir})` }, async () => {
    const gw = await startConformanceGateway(0, tempDir("capinaut-gw-conformance-"));
    try {
      const config = join(tempDir(), "suite.json");
      writeFileSync(config, JSON.stringify({ url: gw.url, fixtures: FIXTURES }));
      // Async spawn so this process keeps serving the gateway while the suite runs.
      const out = await new Promise<{ code: number | null; stdout: string; stderr: string }>((resolve) => {
        import("node:child_process").then(({ spawn }) => {
          const child = spawn(process.execPath, [cli, config], { cwd: join(protocolDir, "conformance") });
          let stdout = "";
          let stderr = "";
          child.stdout.on("data", (d) => (stdout += d));
          child.stderr.on("data", (d) => (stderr += d));
          child.on("close", (code) => resolve({ code, stdout, stderr }));
        });
      });
      if (process.env.CAPINAUT_SHOW_CONFORMANCE) console.log(out.stdout);
      assert.equal(out.code, 0, `${out.stdout}\n${out.stderr}`);
      assert.match(out.stdout, /PASS {2}get_facts/);
      assert.match(out.stdout, /PASS {2}list_events \(resume\)/);
      assert.match(out.stdout, / 0 failed/);
    } finally {
      await gw.close();
    }
  });
});

