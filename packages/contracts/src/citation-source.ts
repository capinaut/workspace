/**
 * How a provider source block's fields read (citation syntax v0), the same
 * on the Host (the check, the viewer) and on every Client (the margin label).
 */

type Fields = { readonly get: (key: string) => string | undefined };

/** The quote to match: `x_quote`, or a legacy `quote`. */
export const quoteOf = (fields: Fields): string | undefined => fields.get("x_quote") ?? fields.get("quote");

/** The v0 locator keys: where in its document a source points. */
export const LOCATOR_KEYS = ["page", "page_end", "section", "table", "row", "column", "cell", "char_start", "char_end", "chunk_id"];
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

/** The keys naming a table's cell: data (an XBRL fact), or a label for the reader, not a place in the text. */
const CELL_KEYS = new Set(["table", "row", "column", "cell"]);

/**
 * The part of a locator that's a place in the document's text, which is what a provider is asked for: its
 * character range alone when it has one, the finest there is; else its page, chunk and section. Undefined when
 * it names only a table's cell: a provider can refuse a whole locator for one key it can't follow.
 */
export const textPlaceOf = (locator: Record<string, string | number> | undefined): Record<string, string | number> | undefined => {
  if (locator === undefined) return undefined;
  const { char_start, char_end } = locator;
  if (char_start !== undefined && char_end !== undefined) return { char_start, char_end };
  const place = Object.fromEntries(Object.entries(locator).filter(([key]) => !CELL_KEYS.has(key)));
  return Object.keys(place).length === 0 ? undefined : place;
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

/**
 * A text read loosely (lower case; combining marks dropped; spacing and
 * punctuation one space), with where each of its UTF-16 units came from in the text.
 */
const looseWithOffsets = (text: string): { readonly loose: string; readonly from: ReadonlyArray<number> } => {
  let loose = "";
  const from: Array<number> = [];
  let offset = 0;
  for (const char of text) {
    const lower = char.toLowerCase();
    // Lower-casing can add a mark (İ → i̇): each of its characters is read on its own, and marks are dropped.
    for (const part of lower) {
      if (/\p{M}/u.test(part)) continue;
      if (/[\p{L}\p{N}]/u.test(part)) {
        loose += part;
        // A character outside the BMP is two UTF-16 units: one entry each.
        for (let unit = 0; unit < part.length; unit++) from.push(offset);
      } else if (loose !== "" && !loose.endsWith(" ")) {
        loose += " ";
        from.push(offset);
      }
    }
    offset += char.length;
  }
  if (loose.endsWith(" ")) {
    loose = loose.slice(0, -1);
    from.pop();
  }
  return { loose, from };
};

/**
 * Where a quote is in a text, each time, matched loosely (case, marks,
 * spacing and punctuation ignored), first to last; none overlap. The Host
 * finds a quote with it, and the viewer counts the ones before a selection.
 */
export const quotePlaces = (text: string, quote: string): Array<{ from: number; to: number }> => {
  const needle = looseWithOffsets(quote).loose;
  if (needle === "") return [];
  const haystack = looseWithOffsets(text);
  const places: Array<{ from: number; to: number }> = [];
  for (let at = haystack.loose.indexOf(needle); at >= 0; at = haystack.loose.indexOf(needle, at + needle.length)) {
    const last = haystack.from[at + needle.length - 1]!;
    let to = last + String.fromCodePoint(text.codePointAt(last)!).length;
    // The marks on its last letter are part of it.
    while (to < text.length && /\p{M}/u.test(String.fromCodePoint(text.codePointAt(to)!))) to += String.fromCodePoint(text.codePointAt(to)!).length;
    places.push({ from: haystack.from[at]!, to });
  }
  return places;
};
