/**
 * How a provider source block's fields read (citation syntax v0), the same
 * on the Host (the check, the viewer) and on every Client (the margin label).
 */

type Fields = { readonly get: (key: string) => string | undefined };

/** The quote to match: `x_quote`, or a legacy `quote`. */
export const quoteOf = (fields: Fields): string | undefined => fields.get("x_quote") ?? fields.get("quote");

const LOCATOR_KEYS = ["page", "page_end", "section", "table", "row", "column", "cell", "char_start", "char_end", "chunk_id"];
const NUMERIC = new Set(["page", "page_end", "char_start", "char_end"]);

/** The v0 locator keys, read leniently: `n/a` and empty are skipped, a page takes its leading integer. */
export const locatorOf = (fields: Fields): Record<string, string | number> | undefined => {
  const locator: Record<string, string | number> = {};
  for (const key of LOCATOR_KEYS) {
    const value = fields.get(key);
    if (value === undefined || value === "" || value === "n/a") continue;
    if (NUMERIC.has(key)) {
      // `page=4-5 (consolidated statement…)` → page 4, page_end 5.
      const range = /^(\d+)(?:\s*[-–]\s*(\d+))?/.exec(value);
      if (!range) continue;
      locator[key] = Number(range[1]);
      if (key === "page" && range[2] !== undefined && locator["page_end"] === undefined) locator["page_end"] = Number(range[2]);
    } else {
      locator[key] = value;
    }
  }
  // Harnesses write the chunk into the page field: `page=n/a (chunk 1b96…)`.
  if (locator["page"] === undefined && locator["chunk_id"] === undefined) {
    const chunk = /\bchunk[\s:=]+([0-9a-f][0-9a-f-]{7,})/i.exec(fields.get("page") ?? "");
    if (chunk) locator["chunk_id"] = chunk[1]!;
  }
  return Object.keys(locator).length === 0 ? undefined : locator;
};

/** `p. 4`, `pp. 4–5`, `table “…”`, `section “…”`, or `the cited spot`. */
export const describeLocator = (locator: Record<string, string | number> | undefined) => {
  if (locator === undefined) return "the document";
  if (locator["page"] !== undefined) {
    return locator["page_end"] !== undefined && locator["page_end"] !== locator["page"]
      ? `pp. ${locator["page"]}–${locator["page_end"]}`
      : `p. ${locator["page"]}`;
  }
  if (locator["table"] !== undefined) return `table “${locator["table"]}”`;
  if (locator["section"] !== undefined) return `section “${locator["section"]}”`;
  return "the cited spot";
};
