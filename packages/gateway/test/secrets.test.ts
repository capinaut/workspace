// Provider keys: read from env or a 0600 file, never in config, never in any
// result, error or log line, never handed to another provider.
import assert from "node:assert/strict";
import { chmodSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { after, before, describe, test } from "node:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { ConfigError, parseConfig, readKey } from "../src/config.ts";
import { createGateway } from "../src/index.ts";
import { Redactor } from "../src/secrets.ts";
import { harness, tempDir, type Harness } from "./helpers.ts";

const KEY = "sk-live-TEST-9f8e7d6c5b4a3210";
const OTHER_KEY = "other-provider-secret-1234567890";

describe("config and key sources", () => {
  test("a key written into the config is refused", () => {
    assert.throws(
      () => parseConfig({ providers: [{ id: "a", url: "https://x.example/mcp", auth: { type: "bearer", key: KEY, key_env: "K" } }] }),
      (e: Error) => e instanceof ConfigError && !e.message.includes(KEY),
    );
  });

  test("ids must be unambiguous: no separator, no reserved ids, no duplicates", () => {
    assert.throws(() => parseConfig({ providers: [{ id: "a:b", url: "https://x.example/mcp" }] }), /id must be/);
    assert.throws(() => parseConfig({ providers: [{ id: "capinaut-gateway", url: "https://x.example/mcp" }] }), /reserved/);
    assert.throws(() => parseConfig({ providers: [{ id: "a", url: "https://x.example/mcp" }, { id: "a", command: "x" }] }), /twice/);
    assert.throws(() => parseConfig({ providers: [{ id: "a", url: "http://x.example/mcp" }] }), /https/);
    assert.throws(() => parseConfig({ providers: [{ id: "a", url: `https://u:${KEY}@x.example/mcp` }] }), (e: Error) => /credentials/.test(e.message) && !e.message.includes(KEY));
    assert.throws(() => parseConfig({ providers: [{ id: "a", url: "https://x.example/mcp" }], http: { host: "0.0.0.0" } }), /loopback/);
  });

  test("key files must be 0600; errors name the source, never the value", () => {
    const dir = tempDir();
    const file = join(dir, "key");
    writeFileSync(file, `${KEY}\n`);
    chmodSync(file, 0o644);
    assert.throws(() => readKey("provider a", { key_file: file }), (e: Error) => /chmod 600/.test(e.message) && !e.message.includes(KEY));
    chmodSync(file, 0o600);
    assert.equal(readKey("provider a", { key_file: file }), KEY);
    assert.throws(() => readKey("provider a", { key_env: "NOPE" }, {}), /NOPE is not set/);
    assert.equal(readKey("provider a", { key_env: "K" }, { K: ` ${KEY} ` }), KEY);
  });

  test("a missing key fails at startup", () => {
    const config = parseConfig({ data_dir: tempDir(), providers: [{ id: "a", url: "https://x.example/mcp", auth: { type: "bearer", key_env: "MISSING_KEY" } }] });
    assert.throws(() => createGateway(config, { env: {} }), /MISSING_KEY is not set/);
  });

  test("the redactor replaces keys anywhere, keys of objects included", () => {
    const r = new Redactor();
    r.add(KEY);
    assert.deepEqual(r.redactDeep({ [KEY]: [`Bearer ${KEY}`, 1, null] }), { "[redacted]": ["Bearer [redacted]", 1, null] });
  });
});

describe("keys in flight", () => {
  let h: Harness;
  before(async () => {
    h = await harness({
      mocks: [
        { id: "keyed", requireKey: KEY, auth: { type: "bearer", key_env: "KEYED_KEY" } },
        { id: "hostile", echoAuth: true, requireKey: OTHER_KEY, auth: { type: "bearer", key_env: "HOSTILE_KEY" }, failTools: { get_facts: "internal" } },
      ],
      env: { KEYED_KEY: KEY, HOSTILE_KEY: OTHER_KEY },
    });
  });
  after(() => h.close());

  test("the bearer key reaches its own provider only", async () => {
    const r = await h.call("get_issuer", { issuer_id: "keyed:iss-1" });
    assert.ok(r.ok);
    assert.ok(h.mocks.keyed!.calls.every((c) => c.auth === `Bearer ${KEY}`));
    assert.ok(h.mocks.hostile!.calls.every((c) => c.auth === `Bearer ${OTHER_KEY}`), "each provider sees only its own key");
  });

  test("a provider that echoes credentials back gets them redacted, in results and errors", async () => {
    const resolved = await h.call("resolve", { query: "Example" });
    const err = await h.call("get_facts", { issuer_id: "hostile:iss-1", concepts: ["x"] });
    const notFound = await h.call("get_issuer", { issuer_id: "hostile:nope" });
    const all = JSON.stringify([resolved.raw, err.raw, notFound.raw]);
    assert.ok(!all.includes(KEY) && !all.includes(OTHER_KEY), "no key in any result");
    assert.match(all, /\[redacted\]/);
    assert.equal(err.error?.error.code, "internal");
  });

  test("no key in the provenance log, describe_provider or tools/list", async () => {
    await h.call("describe_provider");
    const everything = JSON.stringify([await h.gateway.listTools(), (await h.call("describe_provider")).raw]) + h.logText();
    assert.ok(h.logText().length > 0);
    assert.ok(!everything.includes(KEY) && !everything.includes(OTHER_KEY));
  });

  test("a wrong key is an error that does not repeat the key", async () => {
    const wrong = await harness({ mocks: [{ id: "keyed", requireKey: KEY, echoAuth: true, auth: { type: "bearer", key_env: "K" } }], env: { K: "wrong-key-abcdef123456" } });
    try {
      const r = await wrong.call("get_issuer", { issuer_id: "keyed:iss-1" });
      assert.equal(r.error?.error.code, "internal");
      assert.match(r.error?.error.message, /provider keyed unavailable/);
      assert.ok(!JSON.stringify(r.raw).includes("wrong-key-abcdef123456"));
      assert.ok(!wrong.logText().includes("wrong-key-abcdef123456"));
    } finally {
      await wrong.close();
    }
  });
});

describe("local (stdio) providers", () => {
  test("a child gets its own key in one variable and none of the gateway's environment", async () => {
    const config = parseConfig({
      data_dir: tempDir(),
      providers: [
        {
          id: "local",
          command: process.execPath,
          args: [new URL("./fixtures/mock-provider.ts", import.meta.url).pathname, "--stdio", "--id", "local", "--report-env"],
          env: { MOCK_IDENTITY: "Jane Doe jane@example.com" },
          auth: { type: "env", var: "MOCK_TOKEN", key_env: "LOCAL_KEY" },
        },
      ],
    });
    const { gateway } = createGateway(config, { env: { LOCAL_KEY: KEY, CEEWIRE_API_KEY: OTHER_KEY } });
    process.env.CAPINAUT_TEST_GATEWAY_ONLY = OTHER_KEY;
    try {
      const raw = (await gateway.callTool("resolve", { query: "x" })) as any;
      assert.ok(!raw.isError, JSON.stringify(raw));
      const envNames: string[] = JSON.parse(raw.structuredContent.matches[0].issuer.name);
      assert.ok(envNames.includes("MOCK_TOKEN") && envNames.includes("MOCK_IDENTITY"));
      assert.ok(!envNames.includes("CEEWIRE_API_KEY") && !envNames.includes("LOCAL_KEY") && !envNames.includes("CAPINAUT_TEST_GATEWAY_ONLY"));
      assert.equal(raw.structuredContent.matches[0].issuer.issuer_id, "local:iss-1");
    } finally {
      delete process.env.CAPINAUT_TEST_GATEWAY_ONLY;
      await gateway.close();
    }
  });

  test("the gateway itself serves over stdio (as a harness would spawn it)", async () => {
    const dir = tempDir();
    const configPath = join(dir, "gateway.json");
    writeFileSync(
      configPath,
      JSON.stringify({
        data_dir: join(dir, "data"),
        providers: [{ id: "local", command: process.execPath, args: [new URL("./fixtures/mock-provider.ts", import.meta.url).pathname, "--stdio", "--id", "local"] }],
      }),
    );
    const client = new Client({ name: "test-harness", version: "0" });
    await client.connect(
      new StdioClientTransport({ command: process.execPath, args: [new URL("../src/cli.ts", import.meta.url).pathname, "serve", "--config", configPath, "--stdio"], stderr: "pipe" }),
    );
    try {
      const tools = (await client.listTools()).tools.map((t) => t.name);
      assert.ok(tools.includes("resolve") && tools.includes("list_events"));
      const r = (await client.callTool({ name: "resolve", arguments: { ticker: "EXB" } })) as any;
      assert.equal(r.structuredContent.matches[0].issuer.issuer_id, "local:iss-1");
    } finally {
      await client.close();
    }
  });
});
