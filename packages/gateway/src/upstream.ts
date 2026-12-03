// Upstream providers: one MCP client per configured provider, remote
// (Streamable HTTP + bearer key) or local (stdio command). Every outcome comes
// back as data or a typed protocol error; nothing throws past this module.
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import type { Transport } from "@modelcontextprotocol/sdk/shared/transport.js";
import { CallToolResultSchema, ErrorCode, McpError } from "@modelcontextprotocol/sdk/types.js";
import { readKey, type LocalProviderConfig, type ProviderConfig, type RemoteProviderConfig } from "./config.ts";
import { ERROR_META, isProtocolError, protocolError, type Json, type ProtocolError } from "./protocol.ts";
import type { Redactor } from "./secrets.ts";

export type UpstreamResult = { ok: true; data: Json } | { ok: false; error: ProtocolError };

export interface Upstream {
  readonly id: string;
  call(tool: string, args: Json): Promise<UpstreamResult>;
  close(): Promise<void>;
}

const VERSION = "0.1.0";
const DEFAULT_TIMEOUT_MS = 60_000;

function brief(text: string, max = 300): string {
  const one = text.replace(/\s+/g, " ").trim();
  return one.length > max ? `${one.slice(0, max)}…` : one;
}

/** Reads the typed error out of an upstream error result. */
export function upstreamError(provider: string, res: Json, redactor: Redactor): ProtocolError {
  const meta = res._meta?.[ERROR_META];
  if (isProtocolError(meta)) return redactor.redactDeep(meta);
  const text = (res.content ?? []).find((c: Json) => c?.type === "text")?.text;
  if (typeof text === "string") {
    try {
      const parsed = JSON.parse(text);
      if (isProtocolError(parsed)) return redactor.redactDeep(parsed);
    } catch {
      /* not JSON */
    }
    return protocolError("internal", `provider ${provider} returned an untyped error: ${brief(redactor.redact(text))}`);
  }
  return protocolError("internal", `provider ${provider} returned an error without a typed error`);
}

export class McpUpstream implements Upstream {
  readonly id: string;
  #config: ProviderConfig;
  #redactor: Redactor;
  #headers: Record<string, string> = {};
  #childEnv: Record<string, string> = {};
  #client: Client | null = null;
  #connecting: Promise<Client> | null = null;

  /** Reads the provider's key now, so a missing key fails at startup. */
  constructor(config: ProviderConfig, redactor: Redactor, env: NodeJS.ProcessEnv = process.env) {
    this.id = config.id;
    this.#config = config;
    this.#redactor = redactor;
    const where = `provider ${config.id}`;
    if ("url" in config) {
      const auth = (config as RemoteProviderConfig).auth;
      if (auth?.type === "bearer") {
        const key = readKey(where, auth, env);
        redactor.add(key);
        this.#headers.Authorization = `Bearer ${key}`;
      }
    } else {
      const local = config as LocalProviderConfig;
      this.#childEnv = { ...(local.env ?? {}) };
      if (local.auth?.type === "env") {
        const key = readKey(where, local.auth, env);
        redactor.add(key);
        this.#childEnv[local.auth.var] = key;
      }
    }
  }

  #transport(): Transport {
    if ("url" in this.#config) {
      return new StreamableHTTPClientTransport(new URL(this.#config.url), { requestInit: { headers: this.#headers } });
    }
    const local = this.#config as LocalProviderConfig;
    // The SDK passes only a minimal safe environment (HOME, PATH, …) plus ours,
    // so a local provider never sees the gateway's other keys.
    const transport = new StdioClientTransport({
      command: local.command,
      args: local.args ?? [],
      env: this.#childEnv,
      ...(local.cwd ? { cwd: local.cwd } : {}),
      stderr: "pipe",
    });
    transport.stderr?.on("data", (chunk: Buffer) => {
      for (const line of chunk.toString("utf8").split(/\r?\n/)) {
        if (line) process.stderr.write(`[${this.id}] ${this.#redactor.redact(line)}\n`);
      }
    });
    return transport;
  }

  async #connect(): Promise<Client> {
    if (this.#client) return this.#client;
    this.#connecting ??= (async () => {
      const client = new Client({ name: "capinaut-gateway", version: VERSION });
      client.onclose = () => {
        if (this.#client === client) this.#client = null;
      };
      try {
        await client.connect(this.#transport(), { timeout: this.#config.timeout_ms ?? DEFAULT_TIMEOUT_MS });
      } catch (e) {
        await client.close().catch(() => {});
        throw e;
      }
      this.#client = client;
      return client;
    })().finally(() => {
      this.#connecting = null;
    });
    return this.#connecting;
  }

  async #drop(): Promise<void> {
    const c = this.#client;
    this.#client = null;
    await c?.close().catch(() => {});
  }

  async call(tool: string, args: Json): Promise<UpstreamResult> {
    // Every protocol tool is read-only and idempotent, so one retry on a fresh
    // connection is safe when the transport fails.
    for (let attempt = 0; ; attempt++) {
      let client: Client;
      try {
        client = await this.#connect();
      } catch (e) {
        return { ok: false, error: this.#unavailable(e) };
      }
      try {
        const res = (await client.request({ method: "tools/call", params: { name: tool, arguments: args } }, CallToolResultSchema, {
          timeout: this.#config.timeout_ms ?? DEFAULT_TIMEOUT_MS,
        })) as Json;
        if (res.isError) return { ok: false, error: upstreamError(this.id, res, this.#redactor) };
        const data = res.structuredContent;
        if (!data || typeof data !== "object" || Array.isArray(data)) {
          return { ok: false, error: protocolError("internal", `provider ${this.id} returned no structuredContent for ${tool}`) };
        }
        return { ok: true, data: this.#redactor.redactDeep(data as Json) };
      } catch (e) {
        if (e instanceof McpError && e.code === ErrorCode.InvalidParams) {
          // A JSON-RPC level rejection of the arguments: the connection is fine.
          return { ok: false, error: protocolError("invalid_argument", `provider ${this.id}: ${brief(this.#redactor.redact(e.message))}`) };
        }
        const timeout = e instanceof McpError && e.code === ErrorCode.RequestTimeout;
        await this.#drop();
        if (attempt === 0 && !timeout) continue;
        return { ok: false, error: this.#unavailable(e) };
      }
    }
  }

  #unavailable(e: unknown): ProtocolError {
    const message = brief(this.#redactor.redact(String((e as Error)?.message ?? e)));
    return protocolError("internal", `provider ${this.id} unavailable: ${message}`, { details: { provider: this.id } });
  }

  async close(): Promise<void> {
    await this.#drop();
  }
}
