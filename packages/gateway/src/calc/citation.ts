// Citation syntax v0 (Harness Pack FORMAT.md §4): footnote bodies of
// `key=value` fields in a fixed order. This module writes a provider source
// block as a footnote body and reads/validates bodies, following the grammar
// and key orders of FORMAT.md §4.2–4.3 (the same rules `capinaut check` uses).
import type { Json } from "../protocol.ts";

const LOCATOR = ["page", "page_end", "section", "table", "row", "column", "cell", "char_start", "char_end", "chunk_id"];
export const KEY_ORDER: Record<string, string[]> = {
  provider: ["provider", "doc", "url", "dataset", "title", "issuer", ...LOCATOR, "filed", "period", "period_end", "concept", "as_of", "licence", "redistribution", "origin", "method", "inputs", "from_lang", "to_lang", "tool"],
  note: ["note", "title", "section", "updated", "origin"],
  analyst: ["analyst", "title", "as_of"],
  calc: ["calc", "title"],
};
const ORIGINS = ["as_filed", "extracted", "computed", "translated"];
/** A note is quoted, read by a model, or computed from (FORMAT.md §4.3). */
const NOTE_ORIGINS = ["as_filed", "extracted", "computed"];
const REDISTRIBUTION = ["allowed", "restricted", "not_licensed", "unknown"];

export type CitationKind = "provider" | "note" | "analyst" | "calc";

/** Writes one field value: bare when safe, otherwise quoted (or backticked JSON). */
function fieldValue(value: string, json = false): string {
  const v = value.replace(/[\r\n]+/g, " ");
  if (json && !v.includes("`")) return `\`${v}\``;
  if (/^[^;"`\s]+$/.test(v)) return v;
  return `"${v.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;
}

export function formatFields(fields: [string, string, boolean?][]): string {
  return fields.map(([k, v, json]) => `${k}=${fieldValue(v, json)}`).join("; ");
}

/**
 * A protocol `source` block as a provider footnote body. `concept` and `tool`
 * come from the call, not the block. Unknown fields are omitted, never invented.
 */
export function footnoteFromSource(source: Json, extra: { concept?: string; tool?: string } = {}): string {
  const f: [string, string, boolean?][] = [];
  const put = (k: string, v: unknown, json = false) => {
    if (v === undefined || v === null || v === "") return;
    f.push([k, json ? JSON.stringify(v) : String(v), json]);
  };
  put("provider", source.provider);
  put("doc", source.document_id);
  put("url", source.url);
  put("dataset", source.dataset);
  put("title", source.title);
  put("issuer", source.issuer_id);
  for (const k of LOCATOR) put(k, source.locator?.[k]);
  put("filed", source.filed_at);
  put("period", source.period?.label);
  put("period_end", source.period?.end);
  put("concept", extra.concept);
  put("as_of", source.as_of);
  put("licence", source.licence?.name);
  put("redistribution", source.licence?.redistribution);
  put("origin", source.origin?.kind);
  put("method", source.origin?.method);
  if (Array.isArray(source.origin?.inputs)) put("inputs", source.origin.inputs, true);
  put("from_lang", source.origin?.from_language);
  put("to_lang", source.origin?.to_language);
  put("tool", extra.tool);
  return formatFields(f);
}

/** Splits a footnote body into fields (FORMAT.md §4.2 grammar). */
export function parseFields(body: string): { fields: [string, string][]; error?: string } {
  const fields: [string, string][] = [];
  let i = 0;
  const n = body.length;
  const skip = () => {
    while (i < n && body[i] === " ") i++;
  };
  skip();
  while (i < n) {
    const km = /^[a-z][a-z0-9_]*/.exec(body.slice(i));
    if (!km) return { fields, error: `expected a key at "${body.slice(i, i + 12)}"` };
    const key = km[0];
    i += key.length;
    if (body[i] !== "=") return { fields, error: `expected "=" after "${key}"` };
    i++;
    let value = "";
    if (body[i] === '"') {
      i++;
      while (i < n && body[i] !== '"') {
        if (body[i] === "\\" && (body[i + 1] === '"' || body[i + 1] === "\\")) i++;
        value += body[i++];
      }
      if (body[i] !== '"') return { fields, error: `unterminated quoted value of "${key}"` };
      i++;
    } else if (body[i] === "`") {
      const end = body.indexOf("`", i + 1);
      if (end < 0) return { fields, error: `unterminated backticked value of "${key}"` };
      value = body.slice(i + 1, end);
      i = end + 1;
    } else {
      const end = body.indexOf(";", i);
      const raw = end < 0 ? body.slice(i) : body.slice(i, end);
      if (/["`]/.test(raw)) return { fields, error: `unquoted value of "${key}" contains a quote or backtick` };
      value = raw.trim();
      i += raw.length;
      if (!value) return { fields, error: `empty value for "${key}"` };
    }
    fields.push([key, value]);
    skip();
    if (i >= n) break;
    if (body[i] !== ";") return { fields, error: `expected ";" after the value of "${key}"` };
    i++;
    skip();
  }
  return { fields };
}

export type Citation = { kind: CitationKind; fields: Map<string, string> };

/** Validates a footnote body; returns the citation or the problems found. */
export function validateCitation(body: string): { citation?: Citation; problems: string[] } {
  // A footnote body is one line: a line break would end it in the calc file.
  if (/[\r\n]/.test(body)) return { problems: ["a citation must be one line: it contains a line break"] };
  const { fields, error } = parseFields(body);
  if (error) return { problems: [error] };
  if (!fields.length) return { problems: ["empty source block"] };
  const kind = fields[0]![0] as CitationKind;
  const order = KEY_ORDER[kind];
  if (!order) return { problems: [`first key must be provider, note, analyst or calc (got "${fields[0]![0]}")`] };
  const problems: string[] = [];
  const map = new Map<string, string>();
  let last = -1;
  let inExtensions = false;
  for (const [key, value] of fields) {
    if (map.has(key)) problems.push(`key "${key}" repeats`);
    map.set(key, value);
    if (key.startsWith("x_")) {
      inExtensions = true;
      continue;
    }
    const pos = order.indexOf(key);
    if (pos < 0) {
      problems.push(`unknown key "${key}" for a ${kind} source`);
      continue;
    }
    if (inExtensions) problems.push(`key "${key}" after an x_ extension key`);
    if (pos < last) problems.push(`key "${key}" is out of order`);
    last = Math.max(last, pos);
  }
  const need = (key: string, why = "") => {
    if (!map.get(key)) problems.push(`missing "${key}"${why}`);
  };
  if (kind === "provider") {
    if (!map.has("doc") && !map.has("url") && !map.has("dataset")) problems.push("needs one of doc, url, dataset");
    if (map.get("provider") === "web") need("url", " (required for provider=web)");
    need("as_of");
    need("redistribution");
    need("origin");
    const origin = map.get("origin");
    if (origin && !ORIGINS.includes(origin)) problems.push(`origin must be one of ${ORIGINS.join(", ")}`);
    const red = map.get("redistribution");
    if (red && !REDISTRIBUTION.includes(red)) problems.push(`redistribution must be one of ${REDISTRIBUTION.join(", ")}`);
    if (origin === "extracted" || origin === "computed" || origin === "translated") need("method", ` (required for origin=${origin})`);
    if (origin === "computed") need("inputs", " (required for origin=computed)");
    if (origin === "translated") {
      need("from_lang");
      need("to_lang");
    }
  } else if (kind === "note") {
    need("origin");
    const origin = map.get("origin");
    if (origin && !NOTE_ORIGINS.includes(origin)) problems.push(`origin must be one of ${NOTE_ORIGINS.join(", ")}`);
  } else if (kind === "analyst") {
    need("as_of");
  } else if (!/^calcs\/[^#\s]+\.md#[ic]\d+[a-z]?$/.test(map.get("calc") ?? "")) {
    problems.push("calc must look like calcs/<file>.md#c3 (or #i3)");
  }
  return { citation: { kind, fields: map }, problems };
}
