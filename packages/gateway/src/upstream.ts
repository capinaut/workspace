// Upstream providers: one MCP client per configured provider, remote
// (Streamable HTTP + bearer key) or local (stdio command). Every outcome comes
// back as data or a typed protocol error; nothing throws past this module.
import type { Readable } from "node:stream";
import { StringDecoder } from "node:string_decoder";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import type { Transport } from "@modelcontextprotocol/sdk/shared/transport.js";
import { CallToolResultSchema, ErrorCode, McpError } from "@modelcontextprotocol/sdk/types.js";
import { readKey, type LocalProviderConfig, type ProviderConfig, type RemoteProviderConfig } from "./config.ts";
import { ERROR_META, isProtocolError, protocolError, type Json, type ProtocolError } from "./protocol.ts";
import type { Redactor } from "./secrets.ts";

export type UpstreamResult = { ok: true; data: Json } | { ok: false; error: ProtocolError };

/** Per-call options: `timeout_ms` overrides the provider's own timeout for this call. */
export type CallOptions = { timeout_ms?: number };

export interface Upstream {
  readonly id: string;
  call(tool: string, args: Json, opts?: CallOptions): Promise<UpstreamResult>;
  close(): Promise<void>;
}

const VERSION = "0.1.0";
const DEFAULT_TIMEOUT_MS = 60_000;

/**
 * Calls `onLine` with each complete line of a byte stream, across chunk
 * boundaries (and multi-byte characters), and with the unterminated rest at
 * the end; so a secret split over two chunks is still redacted as one.
 */
export function eachLine(stream: Readable, onLine: (line: string) => void): void {
  const decoder = new StringDecoder("utf8");
  let pending = "";
  const emit = (text: string, final: boolean) => {
    pending += text;
    const lines = pending.split(/\r?\n/);
    pending = final ? "" : lines.pop()!;
    for (const line of lines) if (line) onLine(line);
  };
  stream.on("data", (chunk: Buffer | string) => emit(typeof chunk === "string" ? chunk : decoder.write(chunk), false));
  stream.on("end", () => emit(decoder.end(), true));
}

/** Rejects with `message` when `promise` takes longer than `ms`. */
function within<T>(promise: Promise<T>, ms: number, message: string): Promise<T> {
  let timer: NodeJS.Timeout;
  return Promise.race([
    promise,
    new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error(message)), ms);
    }),
  ]).finally(() => clearTimeout(timer));
}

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
  /** The client being connected, so close() can end a hung connect at once. */
  #pending: Client | null = null;
  #closed = false;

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
      // Plain env values can still be identities: keep them out of log lines
      // (not results, where "production" or "Europe/Sofia" are ordinary words).
      for (const value of Object.values(this.#childEnv)) if (value.length >= 8) redactor.addLogOnly(value);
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
    const stderr = transport.stderr as Readable | null;
    if (stderr) eachLine(stderr, (line) => process.stderr.write(`[${this.id}] ${this.#redactor.redactLog(line)}\n`));
    return transport;
  }

  /** The shared connect in flight (or a new one); its identity lets a call abandon it. */
  #connect(): Promise<Client> {
    if (this.#closed) return Promise.reject(new Error("the gateway is shutting down"));
    if (this.#client) return Promise.resolve(this.#client);
    if (this.#connecting) return this.#connecting;
    const connecting: Promise<Client> = (async () => {
      const client = new Client({ name: "capinaut-gateway", version: VERSION });
      client.onclose = () => {
        if (this.#client === client) this.#client = null;
      };
      this.#pending = client;
      try {
        await client.connect(this.#transport(), { timeout: this.#config.timeout_ms ?? DEFAULT_TIMEOUT_MS });
      } catch (e) {
        if (this.#pending === client) this.#pending = null;
        await client.close().catch(() => {});
        throw this.#closed ? new Error("the gateway is shutting down") : e;
      }
      const abandoned = this.#pending !== client;
      if (!abandoned) this.#pending = null;
      // close() ran, or a call gave up on this connect: this client must not outlive it.
      if (this.#closed || abandoned) {
        await client.close().catch(() => {});
        throw new Error(this.#closed ? "the gateway is shutting down" : "the connect was abandoned");
      }
      this.#client = client;
      return client;
    })().finally(() => {
      if (this.#connecting === connecting) this.#connecting = null;
    });
    this.#connecting = connecting;
    return connecting;
  }

  /**
   * A call's own timeout expired while the connect was still running: close
   * the pending client and forget the connect, so the next call starts afresh
   * instead of waiting for it until the provider's full timeout.
   */
  #abandon(connecting: Promise<Client>): void {
    if (this.#connecting !== connecting) return;
    this.#connecting = null;
    const pending = this.#pending;
    this.#pending = null;
    void pending?.close().catch(() => {});
  }

  /** Closes a client that failed; clears it only if it is still the current one. */
  async #drop(expected: Client): Promise<void> {
    if (this.#client === expected) this.#client = null;
    await expected.close().catch(() => {});
  }

  async call(tool: string, args: Json, opts: CallOptions = {}): Promise<UpstreamResult> {
    const timeout = opts.timeout_ms ?? this.#config.timeout_ms ?? DEFAULT_TIMEOUT_MS;
    // Every protocol tool is read-only and idempotent, so one retry on a fresh
    // connection is safe when the transport fails.
    for (let attempt = 0; ; attempt++) {
      let client: Client;
      const connecting = this.#connect();
      try {
        client = await within(connecting, timeout, `connecting timed out after ${timeout} ms`);
      } catch (e) {
        this.#abandon(connecting);
        return { ok: false, error: this.#unavailable(e) };
      }
      try {
        const res = (await client.request({ method: "tools/call", params: { name: tool, arguments: args } }, CallToolResultSchema, { timeout })) as Json;
        if (res.isError) return { ok: false, error: upstreamError(this.id, res, this.#redactor) };
        const data = res.structuredContent;
        if (!data || typeof data !== "object" || Array.isArray(data)) {
          return { ok: false, error: protocolError("internal", `provider ${this.id} returned no structuredContent for ${tool}`) };
        }
        // Not redacted here: the gateway checks the answer against the protocol
        // schema first, then redacts it.
        return { ok: true, data: data as Json };
      } catch (e) {
        if (e instanceof McpError && e.code === ErrorCode.InvalidParams) {
          // A JSON-RPC level rejection of the arguments: the connection is fine.
          return { ok: false, error: protocolError("invalid_argument", `provider ${this.id}: ${brief(this.#redactor.redact(e.message))}`) };
        }
        // A slow answer or a JSON-RPC error leaves the connection usable; only
        // transport and connection failures tear it down (and retry once).
        const connection = !(e instanceof McpError) || e.code === ErrorCode.ConnectionClosed;
        if (!connection) return { ok: false, error: this.#unavailable(e) };
        await this.#drop(client);
        if (attempt === 0) continue;
        return { ok: false, error: this.#unavailable(e) };
      }
    }
  }

  #unavailable(e: unknown): ProtocolError {
    const message = brief(this.#redactor.redact(String((e as Error)?.message ?? e)));
    return protocolError("internal", `provider ${this.id} unavailable: ${message}`, { details: { provider: this.id } });
  }

  async close(): Promise<void> {
    this.#closed = true;
    // A connect in flight is closed now (not after its timeout), and closes
    // its own client once it sees #closed.
    await this.#pending?.close().catch(() => {});
    await this.#connecting?.catch(() => {});
    const c = this.#client;
    this.#client = null;
    await c?.close().catch(() => {});
  }
}
