import { parseFields } from "@capinaut/gateway";
import type { DocumentText } from "./data-providers.ts";

// Checking a note's citations against their Data Providers (docs/ui/
// notes-and-citations.md#citation-health). Citation syntax v0 has no quoted
// passage, so the passage checked is the figure next to the mark: it must be
// at the cited locator, in any number format. A source block may carry a
// quote (`x_quote`, or `quote`), which is matched instead. Calcs are checked
// through the inputs they rest on.

export type CheckState = "verified" | "toCheck" | "broken" | "couldntCheck";

/**
 * Where the check found a figure or quote that isn't at the cited locator: a
 * page when the document has pages, else a character range counted from the
 * start of the whole document (the passage around it).
 */
export interface FoundSpot {
  readonly page?: number;
  readonly charStart?: number;
  readonly charEnd?: number;
}

/** For "doesn't match its calc": the figure next to the mark and the result of the calc it cites. */
export interface CalcMismatch {
  readonly figure: string;
  readonly result: string;
  readonly unit?: string;
}

export interface CheckResult {
  readonly state: CheckState;
  readonly detail: string;
  /** For "not at this locator": where the figure is. */
  readonly found?: FoundSpot;
  /** "Doesn't match its calc" (broken). */
  readonly mismatch?: CalcMismatch;
  /**
   * For a calc: the calc file's footnote the state comes from (an input's
   * source), which a fix changes and `found` belongs to.
   */
  readonly source?: { readonly path: string; readonly citationId: string };
  readonly checkedAt: string;
}

export type ReadResult =
  | ({ readonly ok: true } & Omit<DocumentText, "nextCursor">)
  | { readonly ok: false; readonly reason: "not-found" | "unreachable"; readonly message: string };

export interface DocumentReader {
  /** The text at `locator`, or the whole document when there's none. */
  readonly read: (
    provider: string,
    doc: string,
    locator?: Record<string, string | number>,
    /** `urgent`: someone is waiting to see it (the viewer); it goes ahead of queued checks. */
    options?: { readonly urgent?: boolean },
  ) => Promise<ReadResult>;
}

export interface CheckOptions {
  readonly reader: DocumentReader;
  /** A calc file's text, by its path in the Dossier's folder (`calcs/x.md`). */
  readonly calcFile: (path: string) => string | undefined;
  readonly now: () => Date;
}

// ---- Footnotes ---------------------------------------------------------------

const definition = /^\[\^([A-Za-z0-9][A-Za-z0-9_-]*)\]:\s?(.*)$/;
const marker = /\[\^([A-Za-z0-9][A-Za-z0-9_-]*)\]/g;

/** Footnote definitions by label, with continuation lines (four spaces) joined (format v0 §4.2). */
export const footnotes = (text: string): Map<string, Map<string, string>> => {
  const out = new Map<string, Map<string, string>>();
  const lines = text.split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    const def = definition.exec(lines[i]!);
    if (!def) continue;
    let body = def[2]!;
    while (i + 1 < lines.length && /^ {4}\S/.test(lines[i + 1]!)) body += ` ${lines[++i]!.trim()}`;
    out.set(def[1]!, sourceFields(body));
  }
  return out;
};

/** `key=value; key="quoted; value"` fields; a body the grammar can't read falls back to splitting on `; `. */
export const sourceFields = (body: string): Map<string, string> => {
  const parsed = parseFields(body.trim().replace(/;\s*$/, ""));
  if (parsed.error === undefined && parsed.fields.length > 0) return new Map(parsed.fields);
  const fields = new Map<string, string>();
  for (const part of body.split(/;\s+/)) {
    const eq = part.indexOf("=");
    if (eq > 0) fields.set(part.slice(0, eq).trim(), part.slice(eq + 1).trim());
  }
  return fields;
};

// ---- Figures -------------------------------------------------------------------

const DATE = /\b\d{1,2}[./]\d{1,2}[./]\d{2,4}\b|\b\d{4}-\d{2}-\d{2}(?:T[\d:.]+Z?)?\b/g;
const NUMBER =
  /(?<![\p{L}\d.,])(?:\d{1,3}(?:[,.   '’]\d{3})+(?:[.,]\d+)?|\d+(?:[.,]\d+)?)(?!\d)/gu;

const digits = (token: string) => token.replace(/\D/g, "");

const isFigure = (token: string) => {
  const d = digits(token);
  if (d.length < 3) return false;
  return !(/^\d{4}$/.test(token) && Number(token) >= 1900 && Number(token) <= 2099);
};

/** The figures in a text with where each starts. Dates are blanked out, keeping offsets. */
const figureTokens = (text: string): Array<{ token: string; index: number }> =>
  [...text.replace(DATE, (date) => " ".repeat(date.length)).matchAll(NUMBER)]
    .filter((m) => isFigure(m[0]))
    .map((m) => ({ token: m[0], index: m.index }));

/** Figures in a piece of text: three digits or more, not a date or a year. */
export const numbersIn = (text: string): Array<string> => figureTokens(text).map((t) => t.token);

const unique = <A>(values: ReadonlyArray<A>) => [...new Set(values)];
const withoutMarkers = (text: string) => text.replace(marker, " ");

/** A marker `[^id]` in a note's text and the figures it vouches for. */
export interface Marker {
  /** Where `[^id]` starts in the text (UTF-16 offset). */
  readonly at: number;
  readonly figures: ReadonlyArray<string>;
  /**
   * What a calc's result is compared with. In a table cell, every number in
   * the mark's own stretch of the cell (since the previous mark), small ones
   * too, but not dates or years; never the row's. In running text, only when
   * a number or range (`a–b`) is attached to the mark, and not said loosely:
   * then every number in its stretch, the attached one last.
   */
  readonly values: ReadonlyArray<string>;
}

const isYear = (token: string) => /^\d{4}$/.test(token) && Number(token) >= 1900 && Number(token) <= 2099;

/** What may stand between a number and the mark it's attached to: a unit or scale, `%`, closing marks, "(computed)". */
const TAIL = /(?:\s+|[%*_)\]"'”’.,;:]+|\((?:computed|reported|estimated?|est\.?)\)|(?<=\d\s?)(?:k|m|bn|mn|x)\b)+$/iu;
/** A number said loosely ("more than 50%") isn't a claim of equality. */
const QUALIFIED = /(?:more than|less than|over|above|below|under|at least|at most|about|around|nearly|almost|roughly|approximately|up to|some|c\.|~|>|<)\s*(?:[A-Z]{3}\s*|[$€£]\s*)?$/i;
const ATTACHED_RANGE = new RegExp(`(${NUMBER.source})\\s*%?\\s*(?:–|-|to)\\s*(${NUMBER.source})$`, "u");
const ATTACHED = new RegExp(`(${NUMBER.source})$`, "u");

/**
 * The number a mark in running text is attached to ("EUR 119.18m.[^c5]",
 * "9.1% (computed)[^c3]"), or a range ("37.0–38.1%", "2.01% to 2.20%")
 * written `a–b`. None when the mark ends prose about something else, or the
 * number is said loosely.
 */
const attachedValues = (own: string): Array<string> => {
  const head = own.replace(DATE, (date) => " ".repeat(date.length)).replace(TAIL, "");
  const range = ATTACHED_RANGE.exec(head);
  const single = ATTACHED.exec(head);
  const isRange = range !== null && !isYear(range[1]!) && !isYear(range[2]!);
  const found = isRange ? range : single;
  if (found === null || (!isRange && isYear(found[1]!)) || QUALIFIED.test(head.slice(0, found.index))) return [];
  return [isRange ? `${range![1]}–${range![2]}` : found[1]!];
};

/** Every number in a text, however short, but not a date or a year. */
const valuesIn = (text: string): Array<string> =>
  [...text.replace(DATE, (date) => " ".repeat(date.length)).matchAll(NUMBER)]
    .map((m) => m[0])
    .filter((token) => !isYear(token));

/**
 * Each marker of a footnote, in the order they appear, with the figures it
 * vouches for: in running text, those between the previous mark (or the line
 * start) and this one; in a table, those in its cell, or when the cell has
 * none (a "reported[^s1]" column) those in the row's cells that carry no mark
 * of their own. Definition lines aren't searched.
 */
export const markersIn = (text: string, id: string): Array<Marker> => {
  const found: Array<Marker> = [];
  const needle = `[^${id}]`;
  let lineStart = 0;
  for (const line of text.split(/\n/)) {
    const start = lineStart;
    lineStart += line.length + 1;
    if (definition.test(line.replace(/\r$/, ""))) continue;
    let at = line.indexOf(needle);
    while (at >= 0) {
      const before = line.slice(0, at);
      let figures: Array<string>;
      let own: string;
      let values: Array<string>;
      if (/^\s*\|/.test(line)) {
        const from = line.lastIndexOf("|", at);
        const end = line.indexOf("|", at);
        const cell = numbersIn(withoutMarkers(line.slice(from + 1, end < 0 ? undefined : end)));
        // A "reported[^s1]" column: the row's figures, but not those another mark vouches for.
        figures = cell.length > 0 ? cell : numbersIn(line.split("|").filter((c) => !c.includes("[^")).join("|"));
        own = before.slice(Math.max(from, before.lastIndexOf("]")) + 1);
        values = valuesIn(own);
      } else {
        own = before.slice(Math.max(before.lastIndexOf("]"), -1) + 1);
        figures = numbersIn(withoutMarkers(own));
        // Compared only when a number is attached to the mark; then any number in its stretch may be the result.
        const attached = attachedValues(own);
        values = attached.length === 0 ? [] : [...valuesIn(own).filter((v) => !attached.includes(v)), ...attached];
      }
      found.push({ at: start + at, figures: unique(figures), values: unique(values) });
      at = line.indexOf(needle, at + needle.length);
    }
  }
  return found;
};

/** The figures every marker of a footnote vouches for. */
export const figuresIn = (body: string, id: string): Array<string> => unique(markersIn(body, id).flatMap((m) => m.figures));

// ---- Matching in a document -----------------------------------------------------

/** A number as written, read one or two ways: its value and how many decimals it shows. */
interface Reading {
  readonly value: number;
  readonly decimals: number;
}

/**
 * The values a written number may stand for. Spaces and apostrophes group
 * thousands; with both `,` and `.` the last one is the decimal mark; a lone
 * separator before exactly three digits could be either, so both are kept.
 */
const readingsOf = (token: string): Array<Reading> => {
  const plain = token.replace(/[   '’]/g, "");
  const read = (thousands: string, decimal: string | undefined): Reading => {
    const [whole = "", fraction = ""] = (decimal ? plain.split(decimal) : [plain]) as Array<string>;
    return {
      value: Number(`${whole.split(thousands).join("")}.${fraction || "0"}`),
      decimals: fraction.length,
    };
  };
  const commas = (plain.match(/,/g) ?? []).length;
  const dots = (plain.match(/\./g) ?? []).length;
  if (commas > 0 && dots > 0) return [plain.lastIndexOf(",") > plain.lastIndexOf(".") ? read(".", ",") : read(",", ".")];
  const separator = commas > 0 ? "," : dots > 0 ? "." : undefined;
  if (separator === undefined) return [read(",", undefined)];
  if (commas + dots > 1) return [read(separator, undefined)];
  const other = separator === "," ? "." : ",";
  const asDecimal = read(other, separator);
  return /[.,]\d{3}$/.test(plain) ? [read(separator, undefined), asDecimal] : [asDecimal];
};

/** Significant digits, so a coarse page number can't vouch for a precise figure. */
const significant = (token: string) => digits(token).replace(/^0+/, "").replace(/0+$/, "").length;

// A note may state a figure in units where the document reports thousands or millions.
const SCALES = [1, 1e3, 1e6, 1e9, 1e-3, 1e-6, 1e-9];

/**
 * Whether a figure from the note is among a text's numbers: the same value,
 * in any of the usual reporting scales, within the rounding either side shows.
 */
const hasFigure = (figure: string, numbers: ReadonlyArray<string>): boolean => {
  const needleDigits = significant(figure);
  return numbers.some((token) => significant(token) >= Math.min(4, needleDigits) && sameValue(figure, token));
};

/** Whether a text, such as a calc's result, shows a figure: one of its numbers is that value (any length). */
export const showsFigure = (figure: string, text: string): boolean => hasFigure(figure, [...text.matchAll(NUMBER)].map((m) => m[0]));

/** Whether two written numbers are the same value, in any of the usual reporting scales, within the rounding either side shows. */
const sameValue = (figure: string, token: string): boolean => {
  const needles = readingsOf(figure);
  return readingsOf(token).some((page) =>
    needles.some((needle) =>
      SCALES.some((scale) => {
        const scaled = page.value * scale;
        const slack = Math.max(0.5 * 10 ** -needle.decimals, 0.5 * 10 ** -page.decimals * scale) * (1 + 1e-9);
        return Math.abs(Math.abs(scaled) - Math.abs(needle.value)) <= slack;
      }),
    ),
  );
};
const loose = (text: string) => text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();

/**
 * The strings in a text a viewer should mark for a citation: the numbers that
 * match its figures, or the quoted passage as the text writes it.
 */
/** A quote as a pattern that finds it in a text however it's spaced and punctuated. */
const quotePattern = (quote: string): RegExp | undefined => {
  const words = quote.split(/[^\p{L}\p{N}]+/u).filter(Boolean).map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
  return words.length === 0 ? undefined : new RegExp(words.join("[^\\p{L}\\p{N}]+"), "iu");
};

export const highlightsIn = (text: string, figures: ReadonlyArray<string>, quote?: string): Array<string> => {
  if (quote !== undefined) {
    const found = quotePattern(quote)?.exec(text);
    return found ? [found[0]] : [];
  }
  return unique(numbersIn(text).filter((token) => figures.some((figure) => hasFigure(figure, [token]))));
};

/** The document split at CEEWire-style `<!-- PAGE:n -->` markers; one unnumbered page when there are none. */
export const pagesOf = (text: string): Array<{ page?: number; text: string; start: number }> => {
  const pages: Array<{ page?: number; text: string; start: number }> = [];
  const marks = [...text.matchAll(/<!--\s*PAGE:(\d+)\s*-->/g)];
  if (marks.length === 0) return [{ text, start: 0 }];
  const before = text.slice(0, marks[0]!.index);
  if (before.trim() !== "") pages.push({ text: before, start: 0 });
  marks.forEach((mark, i) => {
    const start = mark.index + mark[0].length;
    pages.push({ page: Number(mark[1]), text: text.slice(start, marks[i + 1]?.index ?? text.length), start });
  });
  return pages;
};

/** About how long a found passage is at most, when its paragraph is longer. */
const MAX_PASSAGE = 1_000;

/**
 * The passage around `from`–`to`: its paragraph (between blank lines), or
 * when that's long, the whole lines within about MAX_PASSAGE characters.
 */
export const passageAround = (text: string, from: number, to: number): { start: number; end: number } => {
  let start = 0;
  let end = text.length;
  for (const blank of text.matchAll(/\n[ \t\r]*\n/g)) {
    if (blank.index + blank[0].length <= from) start = blank.index + blank[0].length;
    else if (blank.index >= to) {
      end = blank.index;
      break;
    }
  }
  if (end - start > MAX_PASSAGE) {
    const half = Math.max(0, (MAX_PASSAGE - (to - from)) / 2);
    const windowStart = Math.max(start, Math.floor(from - half));
    const windowEnd = Math.min(end, Math.ceil(to + half));
    if (windowStart > start) {
      const lineStart = text.indexOf("\n", windowStart - 1) + 1;
      start = lineStart > 0 && lineStart <= from ? lineStart : windowStart;
    }
    if (windowEnd < end) {
      const lineEnd = text.lastIndexOf("\n", windowEnd);
      end = lineEnd >= to ? lineEnd : windowEnd;
    }
  }
  while (start < from && /\s/.test(text[start]!)) start++;
  while (end > to && /\s/.test(text[end - 1]!)) end--;
  return { start, end };
};

const LOCATOR_KEYS = ["page", "page_end", "section", "table", "row", "column", "cell", "char_start", "char_end", "chunk_id"];
const NUMERIC = new Set(["page", "page_end", "char_start", "char_end"]);

export const locatorOf = (fields: Map<string, string>): Record<string, string | number> | undefined => {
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

// ---- Calc files -----------------------------------------------------------------

/**
 * A row of a calc file (harness pack FORMAT.md §5). Inputs are
 * `| id | input | value | unit | period | source |`; calculations
 * `| id | what | formula | result | unit | exact |`.
 */
export interface CalcRow {
  readonly kind: "input" | "calc";
  readonly cells: ReadonlyArray<string>;
}

export const calcRowsOf = (file: string): Map<string, CalcRow> => {
  const rows = new Map<string, CalcRow>();
  let section: "input" | "calc" | undefined;
  for (const line of file.split(/\r?\n/)) {
    if (/^##\s+inputs/i.test(line)) section = "input";
    else if (/^##\s+calculations/i.test(line)) section = "calc";
    else if (/^##\s/.test(line)) section = undefined;
    if (section === undefined || !/^\s*\|/.test(line)) continue;
    const cells = line.trim().replace(/^\||\|$/g, "").split("|").map((c) => c.trim());
    if (/^[ic]\d+[a-z]?$/.test(cells[0] ?? "")) rows.set(cells[0]!, { kind: section, cells });
  }
  return rows;
};

/** The labels a cell cites, e.g. `[^s1] [^s2]` → `s1`, `s2`. */
export const marksIn = (cell: string) => [...cell.matchAll(marker)].map((m) => m[1]!);

// ---- Checking --------------------------------------------------------------------

const DATASET_TOOLS = /^get_(prices|fx|estimates|events)$/;

/**
 * A source with no document to read: no `doc`, or one that describes a
 * dataset or tool call ("get_prices (listing …)"), as some harnesses write.
 */
export const isDataset = (fields: Map<string, string>) => {
  const doc = fields.get("doc");
  return doc === undefined || /\s/.test(doc.trim()) || /^get_/.test(doc) || DATASET_TOOLS.test(fields.get("tool") ?? "");
};

const ORDER: Record<CheckState, number> = { verified: 0, couldntCheck: 1, toCheck: 2, broken: 3 };

export interface Checker {
  /** A provider citation's source block, with the figures it vouches for. */
  readonly checkSource: (fields: Map<string, string>, figures: ReadonlyArray<string>) => Promise<CheckResult>;
  /** A calc row, `calcs/x.md#c1`: the worst of what it rests on; undefined when only assumptions. */
  readonly checkCalc: (ref: string) => Promise<CheckResult | undefined>;
  /**
   * The numbers next to a mark (`Marker.values`) against the calc row it
   * cites (a calc's result, an input's value): "doesn't match its calc" when
   * none of them is that value, within rounding. Undefined when one is, or
   * there's nothing to compare.
   */
  readonly compareWithCalc: (ref: string, values: ReadonlyArray<string>) => CheckResult | undefined;
}

/** Checks that share reads: one read per document spot, however many citations point at it. */
export const makeChecker = (options: CheckOptions): Checker => {
  const { reader, calcFile, now } = options;
  const at = () => now().toISOString();
  const result = (state: CheckState, detail: string, found?: FoundSpot): CheckResult => ({
    state,
    detail,
    ...(found !== undefined ? { found } : {}),
    checkedAt: at(),
  });

  // One read per document spot, however many citations point at it.
  const reads = new Map<string, Promise<ReadResult>>();
  const read = (provider: string, doc: string, locator?: Record<string, string | number>) => {
    const key = `${provider}\u0000${doc}\u0000${JSON.stringify(locator ?? null)}`;
    let pending = reads.get(key);
    if (pending === undefined) {
      pending = reader.read(provider, doc, locator).catch((error: unknown) => ({
        ok: false as const,
        reason: "unreachable" as const,
        message: String(error),
      }));
      reads.set(key, pending);
    }
    return pending;
  };

  const failed = (provider: string, read: Extract<ReadResult, { ok: false }>) =>
    read.reason === "not-found"
      ? result("broken", `${provider} doesn’t know this document.`)
      : result("couldntCheck", `Couldn’t reach ${provider}: ${read.message}`);

  const checkSource = async (fields: Map<string, string>, figures: ReadonlyArray<string>): Promise<CheckResult> => {
    const provider = fields.get("provider")!;
    const doc = fields.get("doc");
    if (provider === "web") return result("couldntCheck", "A web page: the Host doesn’t fetch the web to check it.");
    if (doc === undefined || isDataset(fields)) return result("couldntCheck", "No document to read: the source is a dataset.");
    const locator = locatorOf(fields);
    const where = describeLocator(locator);
    const there = await read(provider, doc, locator);
    if (!there.ok) return failed(provider, there);
    const quote = fields.get("x_quote") ?? fields.get("quote");

    if (quote === undefined && figures.length === 0) {
      return there.text.trim() === ""
        ? result("broken", `Nothing at ${where} in this document.`)
        : result("verified", `The cited ${where === "the document" ? "document" : where} exists; no figure to match.`);
    }
    /** Where in `text` the quote, or one of the figures, is; -1 when it's there but can't be placed. */
    const find = (text: string): { from: number; to: number } | undefined => {
      if (quote !== undefined) {
        if (!loose(text).includes(loose(quote))) return undefined;
        const placed = quotePattern(quote)?.exec(text);
        return placed ? { from: placed.index, to: placed.index + placed[0].length } : { from: -1, to: -1 };
      }
      const token = figureTokens(text).find((t) => figures.some((f) => hasFigure(f, [t.token])));
      return token === undefined ? undefined : { from: token.index, to: token.index + token.token.length };
    };
    const what = (text: string) =>
      quote !== undefined ? "The quoted passage" : figures.find((f) => hasFigure(f, numbersIn(text)));
    const shown =
      quote !== undefined
        ? "The quoted passage"
        : figures.length > 3
          ? `${figures.slice(0, 3).join(", ")} and ${figures.length - 3} more`
          : figures.join(", ");
    // A structured fact (XBRL) needn't appear in the document's text as written.
    const missing = () =>
      fields.has("concept")
        ? result("couldntCheck", `${shown} is a structured fact (${fields.get("concept")}); facts aren’t checked against the document’s text yet.`)
        : result("broken", `${shown} not found in the document.`);
    if (find(there.text) !== undefined) return result("verified", `${what(there.text)} found on ${where}.`);
    if (locator === undefined) return missing();

    const whole = await read(provider, doc, undefined);
    if (!whole.ok) return failed(provider, whole);
    const cited = new Set<number>();
    if (typeof locator["page"] === "number") {
      for (let p = locator["page"]; p <= Number(locator["page_end"] ?? locator["page"]); p++) cited.add(p);
    }
    for (const page of pagesOf(whole.text)) {
      if (page.page !== undefined && cited.has(page.page)) continue;
      const spot = find(page.text);
      if (spot === undefined) continue;
      if (page.page !== undefined) return result("toCheck", `${shown} isn’t on ${where}; found on p. ${page.page}.`, { page: page.page });
      if (spot.from < 0) return result("toCheck", `${shown} isn’t at ${where}; it’s elsewhere in the document.`);
      const passage = passageAround(whole.text, page.start + spot.from, page.start + spot.to);
      return result("toCheck", `${shown} isn’t at ${where}; found at characters ${passage.start}–${passage.end}.`, {
        charStart: passage.start,
        charEnd: passage.end,
      });
    }
    return missing();
  };

  // Calcs: a calc row rests on the rows its formula names; an input on its source.
  const calcRows = new Map<string, Map<string, CalcRow> | undefined>();
  const rowsOf = (path: string) => {
    if (!calcRows.has(path)) {
      const file = calcFile(path);
      calcRows.set(path, file === undefined ? undefined : calcRowsOf(file));
    }
    return calcRows.get(path);
  };

  const checkCalc = async (ref: string, visiting: Set<string>): Promise<CheckResult | undefined> => {
    const [path = "", id = ""] = ref.split("#");
    const rows = rowsOf(path);
    if (rows === undefined) return result("broken", `${path} isn’t in the Dossier.`);
    const row = rows.get(id);
    if (row === undefined) return result("broken", `No row ${id} in ${path}.`);
    if (visiting.has(ref)) return undefined;
    const next = new Set(visiting).add(ref);

    if (row.kind === "input") {
      const source = row.cells[5] ?? "";
      if (/^assumption\b/i.test(source)) return undefined;
      const labels = [...source.matchAll(marker)].map((m) => m[1]!);
      if (labels.length === 0) return result("broken", `Input ${id} has no source.`);
      const notes = footnotes(calcFile(path) ?? "");
      const checks = await Promise.all(
        labels.map(async (label) => {
          const fields = notes.get(label);
          if (fields === undefined) return result("broken", `[^${label}] has no definition in ${path}.`);
          const calc = fields.get("calc");
          if (calc !== undefined) return checkCalc(calc, next);
          if (fields.get("provider") === undefined) return undefined; // the analyst's note or statement
          const checked = await checkSource(fields, numbersIn(row.cells[2] ?? "").length > 0 ? [row.cells[2]!] : []);
          return { ...checked, source: { path, citationId: label } };
        }),
      );
      return worst(checks, id);
    }
    const formula = row.cells[2] ?? "";
    const inputs = unique([...formula.matchAll(/\b([ic]\d+[a-z]?)\b/g)].map((m) => m[1]!));
    const checks = await Promise.all(inputs.map(async (input) => ({ input, check: await checkCalc(`${path}#${input}`, next) })));
    const counted = checks.filter((c): c is { input: string; check: CheckResult } => c.check !== undefined);
    if (counted.length === 0) return result("verified", "Rests only on stated assumptions; nothing to check.");
    const bad = counted.reduce((a, b) => (ORDER[b.check.state] > ORDER[a.check.state] ? b : a));
    if (bad.check.state === "verified") return result("verified", `Every input checked: ${counted.map((c) => c.input).join(", ")}.`);
    return { ...bad.check, detail: `${bad.input}: ${bad.check.detail}` };
  };

  const worst = (checks: ReadonlyArray<CheckResult | undefined>, id: string): CheckResult | undefined => {
    const counted = checks.filter((c): c is CheckResult => c !== undefined);
    if (counted.length === 0) return undefined;
    const bad = counted.reduce((a, b) => (ORDER[b.state] > ORDER[a.state] ? b : a));
    return bad;
  };

  const compareWithCalc = (ref: string, figures: ReadonlyArray<string>): CheckResult | undefined => {
    if (figures.length === 0) return undefined;
    const [path = "", id = ""] = ref.split("#");
    const row = rowsOf(path)?.get(id);
    if (row === undefined) return undefined;
    // A calc row: | id | what | formula | result | unit | exact |; an input: | id | input | value | unit | … |.
    const [written = "", unit = "", exact = ""] = row.kind === "calc" ? [row.cells[3], row.cells[4], row.cells[5]] : [row.cells[2], row.cells[3]];
    // Each cell on its own: a space between them would read as a thousands separator.
    const values = [written, exact].flatMap((cell) => [...cell.matchAll(NUMBER)].map((m) => m[0]));
    if (values.length === 0) return undefined;
    const matches = (figure: string, value: string) => {
      const [low, high] = figure.split("–");
      if (high === undefined) return sameValue(figure, value);
      // A range: the result is within it, or at one end within rounding.
      const [a, b, v] = [low!, high, value].map((t) => readingsOf(t)[0]!.value);
      return sameValue(low!, value) || sameValue(high, value) || (Math.min(a!, b!) <= Math.abs(v!) && Math.abs(v!) <= Math.max(a!, b!));
    };
    if (figures.some((figure) => values.some((value) => matches(figure, value)))) return undefined;
    const figure = figures.at(-1)!;
    const mismatch: CalcMismatch = { figure, result: written, ...(unit ? { unit } : {}) };
    return {
      ...result("broken", `Doesn’t match its calc: the note says ${figure}; ${id} is ${written}${unit ? ` ${unit}` : ""}.`),
      mismatch,
    };
  };

  return { checkSource, checkCalc: (ref) => checkCalc(ref, new Set()), compareWithCalc };
};

/** A footnote's check: the worst of its markers, and each marker in the order they appear. */
export interface FootnoteCheck extends CheckResult {
  /** Empty when nothing in the text references it: then the footnote is checked with no figure. */
  readonly markers: ReadonlyArray<CheckResult>;
}

const worstOf = (results: ReadonlyArray<CheckResult>): CheckResult =>
  results.reduce((a, b) => (ORDER[b.state] > ORDER[a.state] ? b : a));

export const checkNote = async (text: string, options: CheckOptions): Promise<Map<string, FootnoteCheck>> => {
  const checker = makeChecker(options);
  const assumptionsOnly = (): CheckResult => ({
    state: "verified",
    detail: "Rests only on stated assumptions; nothing to check.",
    checkedAt: options.now().toISOString(),
  });
  const out = new Map<string, FootnoteCheck>();
  const entries = [...footnotes(text).entries()];
  const checked = await Promise.all(
    entries.map(async ([id, fields]): Promise<readonly [string, FootnoteCheck] | undefined> => {
      const calc = fields.get("calc");
      if (calc === undefined && fields.get("provider") === undefined) return undefined; // Analyst notes and statements cite judgement: not checked.
      // Markers with the same figures share a check.
      const byFigures = new Map<string, Promise<CheckResult>>();
      const judge = (figures: ReadonlyArray<string>, values: ReadonlyArray<string>) => {
        const key = `${figures.join("\u0000")}\u0001${calc === undefined ? "" : values.join("\u0000")}`;
        let pending = byFigures.get(key);
        if (pending === undefined) {
          // A figure that differs from its calc is the mark's own problem, whatever the calc's inputs say.
          const mismatch = calc === undefined ? undefined : checker.compareWithCalc(calc, values);
          pending =
            mismatch !== undefined
              ? Promise.resolve(mismatch)
              : calc !== undefined
                ? checker.checkCalc(calc).then((r) => r ?? assumptionsOnly())
                : checker.checkSource(fields, figures);
          byFigures.set(key, pending);
        }
        return pending;
      };
      const marks = markersIn(text, id);
      const markers = await Promise.all(marks.map((m) => judge(m.figures, m.values)));
      const whole = markers.length > 0 ? worstOf(markers) : await judge([], []);
      return [id, { ...whole, markers }] as const;
    }),
  );
  for (const entry of checked) if (entry !== undefined) out.set(entry[0], entry[1]);
  return out;
};
