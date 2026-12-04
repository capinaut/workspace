// Id namespacing (ADR 0008). Provider-scoped ids leave the gateway as
// `<providerId>:<id>` and come back in the same form, so the gateway knows which
// upstream owns them. Source blocks are never rewritten: inside a `source`, ids
// stay exactly as the provider issued them, and `source.provider` names it.
import { PROVIDER_ID } from "./config.ts";
import type { Json } from "./protocol.ts";

export const SEPARATOR = ":";
/** Prefix of composite cursors that carry one cursor per upstream (fan-out paging). */
export const FANOUT_CURSOR_PREFIX = "capinaut-gateway:";

/** The keys holding provider-scoped ids in protocol results. */
export const ID_KEYS = new Set(["issuer_id", "listing_id", "document_id"]);

export function namespace(provider: string, id: string): string {
  return `${provider}${SEPARATOR}${id}`;
}

/** Splits `<providerId>:<id>` at the first separator. Null when it isn't one. */
export function parseNamespaced(value: unknown): { provider: string; id: string } | null {
  if (typeof value !== "string") return null;
  const at = value.indexOf(SEPARATOR);
  if (at <= 0 || at === value.length - 1) return null;
  const provider = value.slice(0, at);
  if (!PROVIDER_ID.test(provider)) return null;
  return { provider, id: value.slice(at + 1) };
}

/**
 * Returns a copy of `value` with every provider-scoped id namespaced, except
 * inside `source` blocks (and any other key in `skip`), which stay untouched.
 */
export function namespaceIds<T>(value: T, provider: string, skip: ReadonlySet<string> = new Set(["source"])): T {
  const walk = (v: unknown): unknown => {
    if (Array.isArray(v)) return v.map(walk);
    if (v && typeof v === "object") {
      const out: Json = {};
      for (const [k, x] of Object.entries(v)) {
        if (skip.has(k)) out[k] = x;
        else if (ID_KEYS.has(k) && typeof x === "string") out[k] = namespace(provider, x);
        else out[k] = walk(x);
      }
      return out;
    }
    return v;
  };
  return walk(value) as T;
}

/**
 * A composite cursor: per upstream that still has pages, its next cursor, or
 * null when it has not been queried yet (it was left out of an earlier page).
 */
export function encodeFanoutCursor(cursors: Record<string, string | null>): string {
  return FANOUT_CURSOR_PREFIX + Buffer.from(JSON.stringify({ v: 1, c: cursors })).toString("base64url");
}

export function decodeFanoutCursor(cursor: string): Record<string, string | null> | null {
  if (!cursor.startsWith(FANOUT_CURSOR_PREFIX)) return null;
  try {
    const parsed = JSON.parse(Buffer.from(cursor.slice(FANOUT_CURSOR_PREFIX.length), "base64url").toString("utf8"));
    if (parsed?.v !== 1 || !parsed.c || typeof parsed.c !== "object") return null;
    const out: Record<string, string | null> = {};
    for (const [k, v] of Object.entries(parsed.c)) {
      if (!PROVIDER_ID.test(k) || (typeof v !== "string" && v !== null)) return null;
      out[k] = v;
    }
    return out;
  } catch {
    return null;
  }
}

/**
 * The gateway id for a source block's document, so a citation copied from a
 * result (`provider=…; doc=…`) can be opened with read_document through the
 * gateway. `providerFor` maps the provider's own declared id to the gateway's
 * configured id (they are normally equal).
 */
export function gatewayDocumentId(source: { provider: string; document_id?: string }, providerFor: (declared: string) => string | undefined = (d) => d): string | null {
  if (!source.document_id) return null;
  const configured = providerFor(source.provider);
  return configured ? namespace(configured, source.document_id) : null;
}
