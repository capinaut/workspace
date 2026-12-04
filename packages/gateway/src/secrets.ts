// Every secret the gateway holds is registered here, and everything that leaves
// the gateway (tool results, errors, log lines, child stderr) passes through
// `redact`. Keys are never put into results on purpose; this is the backstop
// for upstreams or libraries that echo them back. Plain configuration values
// (a local provider's `env`) are redacted from log lines only (`redactLog`):
// in results they would mangle ordinary words such as "production".

export const REDACTED = "[redacted]";

/** Adds a value's forms to a list, longest first. */
function register(list: string[], value: string): void {
  // The URL-encoded form too: keys can travel in query strings and URLs; and
  // the JSON-escaped form, for a key with a quote or backslash inside JSON text.
  for (const s of [value, encodeURIComponent(value), JSON.stringify(value).slice(1, -1)]) {
    if (s && !list.includes(s)) list.push(s);
  }
  // Longest first, so a key containing another key is fully replaced.
  list.sort((a, b) => b.length - a.length);
}

function replaceAll(text: string, values: string[]): string {
  let out = text;
  for (const s of values) if (out.includes(s)) out = out.split(s).join(REDACTED);
  return out;
}

export class Redactor {
  #secrets: string[] = [];
  /** Secrets and log-only values together, for log lines. */
  #logged: string[] = [];

  add(secret: string): void {
    register(this.#secrets, secret);
    register(this.#logged, secret);
  }

  /** A plain value that is kept out of log lines (stderr) but never out of results. */
  addLogOnly(value: string): void {
    register(this.#logged, value);
  }

  get size(): number {
    return this.#secrets.length;
  }

  redact(text: string): string {
    return replaceAll(text, this.#secrets);
  }

  /** For log lines (child stderr, the gateway's own stderr): secrets and log-only values. */
  redactLog(text: string): string {
    return replaceAll(text, this.#logged);
  }

  /** Redacts every string (keys included) inside a JSON-like value. */
  redactDeep<T>(value: T): T {
    if (this.#secrets.length === 0) return value;
    return this.#walk(value) as T;
  }

  #walk(value: unknown): unknown {
    if (typeof value === "string") return this.redact(value);
    if (Array.isArray(value)) return value.map((v) => this.#walk(v));
    if (value && typeof value === "object") {
      const out: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(value)) out[this.redact(k)] = this.#walk(v);
      return out;
    }
    return value;
  }
}
