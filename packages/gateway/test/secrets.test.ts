// Provider keys: read from env or a 0600 file, never in config, never in any
// result, error or log line, never handed to another provider.
import assert from "node:assert/strict";
import { chmodSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { PassThrough } from "node:stream";
import { after, before, describe, test } from "node:test";
import { ConfigError, parseConfig, readKey } from "../src/config.ts";
import { createGateway } from "../src/index.ts";
import { JsonlProvenanceLog } from "../src/provenance.ts";
import { Redactor } from "../src/secrets.ts";
import { McpUpstream, eachLine, type Upstream } from "../src/upstream.ts";
import { handle } from "./fixtures/mock-provider.ts";
import { harness, stdioGateway, tempDir, type Harness } from "./helpers.ts";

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

  test("a URL whose query names a credential is refused; other query strings are fine", () => {
    for (const name of ["api_key", "apiKey", "token", "access_token", "client_secret", "password", "auth"]) {
      assert.throws(
        () => parseConfig({ providers: [{ id: "a", url: `https://x.example/mcp?region=bg&${name}=${KEY}` }] }),
        (e: Error) => e instanceof ConfigError && /must not carry credentials/.test(e.message) && e.message.includes(name) && !e.message.includes(KEY),
        name,
      );
    }
    const ok = parseConfig({ providers: [{ id: "a", url: "https://x.example/mcp?region=bg&format=json" }] });
    assert.equal((ok.providers[0] as { url: string }).url, "https://x.example/mcp?region=bg&format=json");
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
    const client = await stdioGateway();
    try {
      const tools = (await client.listTools()).tools.map((t) => t.name);
      assert.ok(tools.includes("resolve") && tools.includes("list_events"));
      const r = (await client.callTool({ name: "resolve", arguments: { ticker: "EXB" } })) as any;
      assert.equal(r.structuredContent.matches[0].issuer.issuer_id, "local:iss-1");
    } finally {
      await client.close();
    }
  });

  test("serve --research-folder wins over the configuration's research_folder: calc writes under the folder given", async () => {
    const configured = tempDir("capinaut-research-");
    const given = tempDir("capinaut-research-");
    const client = await stdioGateway({ extra: { research_folder: configured }, flags: ["--research-folder", given] });
    try {
      const r = (await client.callTool({
        name: "calc",
        arguments: { dossier: "EXB", file: "2026-11-21-margins", what: "Two", formula: "x * 2", inputs: { x: { value: "1", source: { assumption: "for the test" } } } },
      })) as any;
      assert.ok(!r.isError, JSON.stringify(r));
      assert.equal(existsSync(join(given, "dossiers", "EXB", "calcs", "2026-11-21-margins.md")), true);
      assert.equal(existsSync(join(configured, "dossiers")), false);
    } finally {
      await client.close();
    }
  });
});

describe("redaction backstops", () => {
  test("child stderr is redacted by whole lines, across chunks and at the end", async () => {
    const r = new Redactor();
    r.add(KEY);
    const stream = new PassThrough();
    const lines: string[] = [];
    eachLine(stream, (line) => lines.push(r.redact(line)));
    const done = new Promise((resolve) => stream.on("end", resolve));
    stream.write(Buffer.from(`token ${KEY.slice(0, 7)}`));
    stream.write(Buffer.from(`${KEY.slice(7)} rejected\nnext caf`));
    const e = Buffer.from("é ");
    stream.write(e.subarray(0, 1));
    stream.write(Buffer.concat([e.subarray(1), Buffer.from(`${KEY.slice(0, 3)}`)]));
    stream.end(Buffer.from(KEY.slice(3)));
    await done;
    assert.deepEqual(lines, ["token [redacted] rejected", "next café [redacted]"]);
  });

  test("a local provider's stderr and plain env values are redacted", async () => {
    const identity = "Jane Doe jane@example.com";
    const script = `const k = process.env.MOCK_TOKEN; process.stderr.write("key " + k.slice(0, 6)); setTimeout(() => { process.stderr.write(k.slice(6) + "\\nwho " + process.env.MOCK_IDENTITY); process.exit(1); }, 100);`;
    const redactor = new Redactor();
    const up = new McpUpstream(
      { id: "local", command: process.execPath, args: ["-e", script], env: { MOCK_IDENTITY: identity, SHORT: "abc" }, auth: { type: "env", var: "MOCK_TOKEN", key_env: "K" }, timeout_ms: 3000 },
      redactor,
      { K: KEY },
    );
    assert.equal(redactor.redactLog(`${identity} abc`), "[redacted] abc", "env values of 8+ characters are kept out of log lines");
    assert.equal(redactor.redact(identity), identity, "but not out of results");
    const written: string[] = [];
    const write = process.stderr.write;
    process.stderr.write = ((chunk: string) => {
      written.push(String(chunk));
      return true;
    }) as typeof process.stderr.write;
    try {
      const r = await up.call("resolve", { query: "x" });
      assert.equal(r.ok, false);
      for (let i = 0; i < 40 && !written.join("").includes("who"); i++) await new Promise((res) => setTimeout(res, 50));
    } finally {
      process.stderr.write = write;
      await up.close();
    }
    const out = written.filter((w) => w.startsWith("[local]")).join("");
    assert.equal(out, "[local] key [redacted]\n[local] who [redacted]\n");
  });

  test("plain env values stay in results; the provider's key does not", async () => {
    const text = `Brent crude and oil production rose; token ${KEY}`;
    const echo: Upstream = {
      id: "local",
      async call(tool, args) {
        const data = handle(tool, args, { id: "local", passages: 1 });
        if (tool === "search_documents") data.passages[0].text = text;
        return { ok: true, data };
      },
      async close() {},
    };
    const config = parseConfig({ data_dir: tempDir(), providers: [{ id: "local", command: "unused" }] });
    const { gateway, redactor } = createGateway(config, { upstreams: [echo] });
    // Registers the env value and the key, as the real local upstream does.
    new McpUpstream(
      { id: "local", command: "unused", env: { NODE_ENV: "production", TZ: "Europe/Sofia" }, auth: { type: "env", var: "MOCK_TOKEN", key_env: "K" } },
      redactor,
      { K: KEY },
    );
    const raw = (await gateway.callTool("search_documents", { query: "oil" })) as any;
    assert.ok(!raw.isError, JSON.stringify(raw));
    assert.equal(raw.structuredContent.passages[0].text, "Brent crude and oil production rose; token [redacted]");
    assert.ok(raw.content[0].text.includes("oil production") && !raw.content[0].text.includes(KEY));
    assert.equal(redactor.redactLog("NODE_ENV=production TZ=Europe/Sofia"), "NODE_ENV=[redacted] TZ=[redacted]", "log lines still hide them");
  });

  test("URL-encoded keys are redacted too", () => {
    const r = new Redactor();
    r.add("a b/c+d=secret-1234");
    assert.equal(r.redact("https://x.example/?key=a%20b%2Fc%2Bd%3Dsecret-1234"), "https://x.example/?key=[redacted]");
  });

  test("the provenance log redacts values before JSON escapes them", async () => {
    const secret = 'quote"back\\slash-secret-123';
    const r = new Redactor();
    r.add(secret);
    const log = new JsonlProvenanceLog(tempDir(), r);
    const rec = await log.record({ tool: "t", providers: [], arguments: { echoed: `got ${secret}` }, outcome: "ok", result_sha256: "x", sources: [] });
    const text = readFileSync(log.fileFor(rec.ts), "utf8");
    assert.ok(!text.includes(secret) && !text.includes(JSON.stringify(secret).slice(1, -1)), text);
    assert.equal(JSON.parse(text).arguments.echoed, "got [redacted]");
  });

  test("a key with a quote and a backslash is redacted where JSON escapes it: results and a 401 body", async () => {
    const secret = 'sk-"quoted"\\back-1234567890';
    const escaped = JSON.stringify(secret).slice(1, -1);
    const r = new Redactor();
    r.add(secret);
    assert.equal(r.redact(`{"got":"Bearer ${escaped}"}`), '{"got":"Bearer [redacted]"}');

    // A provider echoes the key in a result.
    const echo: Upstream = {
      id: "echo",
      async call(tool, args) {
        const data = handle(tool, args, { id: "echo" });
        if (tool === "resolve") data.matches[0].issuer.name = `echo ${secret}`;
        return { ok: true, data };
      },
      async close() {},
    };
    const { gateway, redactor } = createGateway(parseConfig({ data_dir: tempDir(), providers: [{ id: "echo", url: "https://echo.example/mcp" }] }), { upstreams: [echo] });
    redactor.add(secret);
    const raw = (await gateway.callTool("resolve", { query: "x" })) as any;
    const all = JSON.stringify(raw);
    assert.ok(!all.includes(secret) && !all.includes(escaped), all);
    assert.equal(raw.structuredContent.matches[0].issuer.name, "echo [redacted]");
    assert.deepEqual(JSON.parse(raw.content[0].text), raw.structuredContent, "the text is the redacted object");

    // A provider refuses the key with a 401 whose JSON body echoes it.
    const wrong = await harness({ mocks: [{ id: "keyed", requireKey: KEY, echoAuth: true, auth: { type: "bearer", key_env: "K" } }], env: { K: secret } });
    try {
      const res = await wrong.call("get_issuer", { issuer_id: "keyed:iss-1" });
      assert.equal(res.error?.error.code, "internal");
      const text = JSON.stringify(res.raw) + wrong.logText();
      assert.ok(!text.includes(secret) && !text.includes(escaped), text);
    } finally {
      await wrong.close();
    }
  });

  test("a key field on any auth object, or an http token, is refused before anything else", () => {
    const refused = (raw: unknown) =>
      assert.throws(() => parseConfig(raw), (e: Error) => e instanceof ConfigError && /keys must not be written into the config/.test(e.message) && !e.message.includes(KEY));
    refused({ providers: [{ id: "a", url: "https://x.example/mcp", auth: { type: "bearer", key: KEY } }] });
    refused({ providers: [{ id: "a", url: "https://x.example/mcp", auth: { type: "none", key: KEY } }] });
    refused({ providers: [{ id: "a", command: "x", auth: { type: "env", var: "T", key: KEY } }] });
    refused({ providers: [{ id: "a", url: "https://x.example/mcp" }], http: { token: KEY } });
  });
});
