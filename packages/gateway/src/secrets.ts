// Every secret the gateway holds is registered here, and everything that leaves
// the gateway (tool results, errors, log lines, child stderr) passes through
// `redact`. Keys are never put into results on purpose; this is the backstop
// for upstreams or libraries that echo them back.

export const REDACTED = "[redacted]";

export class Redactor {
  #secrets: string[] = [];

  add(secret: string): void {
    // The URL-encoded form too: keys can travel in query strings and URLs; and
    // the JSON-escaped form, for a key with a quote or backslash inside JSON text.
    for (const s of [secret, encodeURIComponent(secret), JSON.stringify(secret).slice(1, -1)]) {
      if (s && !this.#secrets.includes(s)) this.#secrets.push(s);
    }
    // Longest first, so a key containing another key is fully replaced.
    this.#secrets.sort((a, b) => b.length - a.length);
  }

  get size(): number {
    return this.#secrets.length;
  }

  redact(text: string): string {
    let out = text;
    for (const s of this.#secrets) if (out.includes(s)) out = out.split(s).join(REDACTED);
    return out;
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
