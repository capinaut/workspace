// Gateway configuration: a JSON file listing the upstream providers and where
// their keys live. Keys themselves never appear in the file; they are read from
// an environment variable or a 0600 key file when the gateway starts.
import { readFileSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, isAbsolute, resolve } from "node:path";

export type KeySource = { key_env: string; key_file?: undefined } | { key_file: string; key_env?: undefined };

/** Remote provider: Streamable HTTP, optional bearer key. */
export type RemoteProviderConfig = {
  id: string;
  url: string;
  auth?: ({ type: "bearer" } & KeySource) | { type: "none" };
  timeout_ms?: number;
};

/** Local provider: a command speaking MCP over stdio. */
export type LocalProviderConfig = {
  id: string;
  command: string;
  args?: string[];
  cwd?: string;
  /** Plain, non-secret environment for the child (e.g. an SEC User-Agent identity). */
  env?: Record<string, string>;
  /** A secret handed to the child in one environment variable. */
  auth?: ({ type: "env"; var: string } & KeySource) | { type: "none" };
  timeout_ms?: number;
};

export type ProviderConfig = RemoteProviderConfig | LocalProviderConfig;

export type GatewayLimits = {
  /** Default and upper bound for `read_document` `max_chars`. */
  max_read_chars?: number;
  /** Default and upper bound for paginated list/fact/search tools (`limit`). */
  max_page_size?: number;
  /** Omit `document.sections` on located or paginated `read_document` responses. */
  trim_document_sections?: boolean;
};

/** Bounded defaults applied by `capinaut-gateway serve` for agent sessions. */
export const DEFAULT_AGENT_LIMITS: Required<GatewayLimits> = {
  max_read_chars: 12_000,
  max_page_size: 25,
  trim_document_sections: true,
};

export type GatewayConfig = {
  /** Where the provenance log lives. Default ~/.capinaut/gateway. */
  data_dir: string;
  /** Research folder (FORMAT.md) for the calc ledger; calc tools are offered only when set. */
  research_folder?: string;
  providers: ProviderConfig[];
  routing: {
    /** Provider that answers get_fx (default: the first provider declaring `prices`). */
    fx?: string;
  };
  http: {
    host: string;
    port: number;
    /** Optional bearer token required from local HTTP clients. */
    token_env?: string;
  };
  /** Optional response-size bounds enforced on requests and responses. */
  limits?: GatewayLimits;
  /** How long upstream describe_provider answers are reused, in seconds. */
  discovery_ttl_seconds: number;
};

export const PROVIDER_ID = /^[a-z0-9](?:[a-z0-9._-]{0,62}[a-z0-9])?$/;
/** Ids the gateway uses itself (composite cursors, its own describe_provider). */
export const RESERVED_IDS = new Set(["capinaut-gateway", "gateway"]);

export class ConfigError extends Error {}

/** A path from the configuration or the command line: `~/` is the home folder; a relative one resolves against `base`. */
export function expand(path: string, base: string): string {
  const p = path.startsWith("~/") ? resolve(homedir(), path.slice(2)) : path;
  return isAbsolute(p) ? p : resolve(base, p);
}

const KEY_IN_CONFIG = "keys must not be written into the config; use key_env or key_file";

function keySource(where: string, auth: Record<string, unknown>, base: string): KeySource {
  if ("key" in auth) throw new ConfigError(`${where}: ${KEY_IN_CONFIG}`);
  const hasEnv = typeof auth.key_env === "string" && auth.key_env !== "";
  const hasFile = typeof auth.key_file === "string" && auth.key_file !== "";
  if (hasEnv === hasFile) throw new ConfigError(`${where}: auth needs exactly one of key_env or key_file`);
  return hasEnv ? { key_env: auth.key_env as string } : { key_file: expand(auth.key_file as string, base) };
}

/** Parses and validates a config object. `base` resolves relative paths. */
export function parseConfig(raw: unknown, base = process.cwd()): GatewayConfig {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw new ConfigError("config must be a JSON object");
  const r = raw as Record<string, any>;
  if (!Array.isArray(r.providers) || r.providers.length === 0) throw new ConfigError("config.providers must list at least one provider");
  const seen = new Set<string>();
  const providers: ProviderConfig[] = r.providers.map((p: Record<string, any>, i: number) => {
    const where = `providers[${i}]`;
    if (!p || typeof p !== "object") throw new ConfigError(`${where} must be an object`);
    if (typeof p.id !== "string" || !PROVIDER_ID.test(p.id)) {
      throw new ConfigError(`${where}.id must be lower-case letters, digits, ".", "_" or "-" (no ":"), at most 64 characters`);
    }
    if (RESERVED_IDS.has(p.id)) throw new ConfigError(`${where}.id "${p.id}" is reserved`);
    if (seen.has(p.id)) throw new ConfigError(`${where}.id "${p.id}" is used twice`);
    seen.add(p.id);
    if (p.auth && typeof p.auth === "object" && "key" in p.auth) throw new ConfigError(`${where}: ${KEY_IN_CONFIG}`);
    const timeout = p.timeout_ms === undefined ? undefined : Number(p.timeout_ms);
    if (timeout !== undefined && !(Number.isInteger(timeout) && timeout > 0)) throw new ConfigError(`${where}.timeout_ms must be a positive integer`);
    const hasUrl = typeof p.url === "string";
    const hasCommand = typeof p.command === "string";
    if (hasUrl === hasCommand) throw new ConfigError(`${where} needs exactly one of url or command`);
    if (hasUrl) {
      let url: URL;
      try {
        url = new URL(p.url);
      } catch {
        throw new ConfigError(`${where}.url is not a valid URL`);
      }
      if (url.username || url.password) throw new ConfigError(`${where}.url must not carry credentials; use auth`);
      for (const name of url.searchParams.keys()) {
        if (/key|token|secret|password|auth/i.test(name)) {
          throw new ConfigError(`${where}.url must not carry credentials (query parameter "${name}"); use auth, with the key in key_env or key_file`);
        }
      }
      const local = url.hostname === "127.0.0.1" || url.hostname === "localhost" || url.hostname === "[::1]";
      if (url.protocol !== "https:" && !(url.protocol === "http:" && local)) {
        throw new ConfigError(`${where}.url must be https (plain http only for 127.0.0.1/localhost)`);
      }
      let auth: RemoteProviderConfig["auth"];
      if (p.auth === undefined || p.auth?.type === "none") auth = { type: "none" };
      else if (p.auth?.type === "bearer") auth = { type: "bearer", ...keySource(where, p.auth, base) };
      else throw new ConfigError(`${where}.auth.type must be "bearer" or "none" for a remote provider`);
      return { id: p.id, url: url.toString(), auth, ...(timeout ? { timeout_ms: timeout } : {}) };
    }
    if (p.args !== undefined && !(Array.isArray(p.args) && p.args.every((a: unknown) => typeof a === "string"))) {
      throw new ConfigError(`${where}.args must be an array of strings`);
    }
    if (p.env !== undefined && !(p.env && typeof p.env === "object" && Object.values(p.env).every((v) => typeof v === "string"))) {
      throw new ConfigError(`${where}.env must map names to strings`);
    }
    let auth: LocalProviderConfig["auth"];
    if (p.auth === undefined || p.auth?.type === "none") auth = { type: "none" };
    else if (p.auth?.type === "env" && typeof p.auth.var === "string" && /^[A-Za-z_][A-Za-z0-9_]*$/.test(p.auth.var)) {
      auth = { type: "env", var: p.auth.var, ...keySource(where, p.auth, base) };
    } else throw new ConfigError(`${where}.auth.type must be "env" (with var) or "none" for a local provider`);
    return {
      id: p.id,
      command: p.command,
      args: p.args ?? [],
      ...(p.cwd ? { cwd: expand(p.cwd, base) } : {}),
      env: p.env ?? {},
      auth,
      ...(timeout ? { timeout_ms: timeout } : {}),
    };
  });
  const routing = { ...(r.routing ?? {}) };
  if (routing.fx !== undefined && !seen.has(routing.fx)) throw new ConfigError(`routing.fx names unknown provider "${routing.fx}"`);
  if (r.http && typeof r.http === "object" && "token" in r.http) throw new ConfigError("http: keys must not be written into the config; use token_env");
  const http = { host: "127.0.0.1", port: 8765, ...(r.http ?? {}) };
  if (http.host !== "127.0.0.1" && http.host !== "localhost" && http.host !== "::1") {
    throw new ConfigError("http.host must be a loopback address: the gateway is local only");
  }
  if (!Number.isInteger(http.port) || http.port < 0 || http.port > 65535) throw new ConfigError("http.port must be a port number");
  const ttl = r.discovery_ttl_seconds ?? 300;
  if (!(Number.isInteger(ttl) && ttl >= 0)) throw new ConfigError("discovery_ttl_seconds must be a non-negative integer");
  let limits: GatewayLimits | undefined;
  if (r.limits !== undefined) {
    if (!r.limits || typeof r.limits !== "object" || Array.isArray(r.limits)) throw new ConfigError("limits must be an object");
    const l = r.limits as Record<string, unknown>;
    const parsed: GatewayLimits = {};
    if (l.max_read_chars !== undefined) {
      if (!(typeof l.max_read_chars === "number" && Number.isSafeInteger(l.max_read_chars) && l.max_read_chars >= 1)) {
        throw new ConfigError("limits.max_read_chars must be a positive integer");
      }
      parsed.max_read_chars = l.max_read_chars;
    }
    if (l.max_page_size !== undefined) {
      if (!(typeof l.max_page_size === "number" && Number.isSafeInteger(l.max_page_size) && l.max_page_size >= 1)) {
        throw new ConfigError("limits.max_page_size must be a positive integer");
      }
      parsed.max_page_size = l.max_page_size;
    }
    if (l.trim_document_sections !== undefined) {
      if (typeof l.trim_document_sections !== "boolean") {
        throw new ConfigError("limits.trim_document_sections must be a boolean");
      }
      parsed.trim_document_sections = l.trim_document_sections;
    }
    limits = parsed;
  }
  return {
    data_dir: expand(r.data_dir ?? "~/.capinaut/gateway", base),
    ...(r.research_folder ? { research_folder: expand(r.research_folder, base) } : {}),
    providers,
    routing,
    http,
    ...(limits !== undefined ? { limits } : {}),
    discovery_ttl_seconds: ttl,
  };
}

export function loadConfig(path: string): GatewayConfig {
  let raw: unknown;
  try {
    raw = JSON.parse(readFileSync(path, "utf8"));
  } catch (e) {
    throw new ConfigError(`cannot read config ${path}: ${(e as Error).message}`);
  }
  return parseConfig(raw, dirname(resolve(path)));
}

/**
 * Reads a key from its environment variable or file. A key file must not be
 * readable by group or others (0600 or stricter). Error messages name the
 * source, never the value.
 */
export function readKey(where: string, src: KeySource, env: NodeJS.ProcessEnv = process.env): string {
  let key: string | undefined;
  if (src.key_env) {
    key = env[src.key_env];
    if (!key) throw new ConfigError(`${where}: environment variable ${src.key_env} is not set`);
  } else {
    const file = src.key_file!;
    let mode: number;
    try {
      mode = statSync(file).mode;
    } catch {
      throw new ConfigError(`${where}: key file ${file} cannot be read`);
    }
    if (process.platform !== "win32" && (mode & 0o077) !== 0) {
      throw new ConfigError(`${where}: key file ${file} is readable by group or others; chmod 600 it`);
    }
    key = readFileSync(file, "utf8");
  }
  key = key.trim();
  if (!key) throw new ConfigError(`${where}: key is empty`);
  if (/[\r\n]/.test(key)) throw new ConfigError(`${where}: key spans several lines`);
  return key;
}
