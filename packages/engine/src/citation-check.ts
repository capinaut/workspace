import { createHash } from "node:crypto";
import { type CalcMismatch, calcRows, codeAt, describeLocator, type FootnoteRef, type FoundSpot, locatorOf, quoteOf } from "@capinaut/contracts";
import { parseFields } from "@capinaut/gateway";
import type { DocumentText } from "./data-providers.ts";

// Checking a note's citations against their Data Providers (docs/ui/
// notes-and-citations.md#citation-health). Citation syntax v0 has no quoted
// passage, so the passage checked is the figure next to the mark: it must be
// at the cited locator, in any number format. A source block may carry a
// quote (`x_quote`, or `quote`), which is matched instead. Calcs are checked
// through the inputs they rest on.

export type CheckState = "verified" | "toCheck" | "broken" | "couldntCheck";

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
  readonly source?: FootnoteRef;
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

/** The reader of a Host with no Data Providers set up: every document is out of reach. */
export const noProviders: DocumentReader = {
  read: async () => ({ ok: false, reason: "unreachable", message: "No Data Providers are set up on this Host." }),
};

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

const isYear = (token: string) => /^\d{4}$/.test(token) && Number(token) >= 1900 && Number(token) <= 2099;
const isFigure = (token: string) => digits(token).length >= 3 && !isYear(token);

/** A text with its dates blanked out, so their numbers aren't read, keeping offsets. */
const withoutDates = (text: string) => text.replace(DATE, (date) => " ".repeat(date.length));

/** The figures in a text with where each starts. */
const figureTokens = (text: string): Array<{ token: string; index: number }> =>
  [...withoutDates(text).matchAll(NUMBER)]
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
  /**
   * Its identity across edits elsewhere in the text: `<footnote>#<hash of
   * its passage>`, and `.n` for the n-th repeat of that passage. Its check
   * result and the review mark name it by this.
   */
  readonly key: string;
  readonly figures: ReadonlyArray<string>;
  /**
   * What a calc's result is compared with. In a table cell, every number in
   * the mark's own stretch of the cell (since the previous mark), small ones
   * too, but not dates or years; never the row's. In running text, only when
   * a number or range (`a–b`) is attached to the mark, and not said loosely:
   * then every number in the attached one's clause (since the last `;` or
   * sentence end), the attached one last; in the whole stretch when another
   * mark is stacked right after it, as the marks share it.
   */
  readonly values: ReadonlyArray<string>;
  /**
   * What it vouches for, as plain text with marks taken out: in running text
   * its stretch since the previous mark (or the line start), shared by marks
   * stacked together; in a table, its row. It names the marker across edits elsewhere in the note.
   */
  readonly passage: string;
}

/** What may stand between a number and the mark it's attached to: a unit or scale, `%`, closing marks, "(computed)". */
const TAIL = /(?:\s+|[%*_)\]"'”’.,;:]+|\((?:computed|reported|estimated?|est\.?)\)|(?<=\d\s?)(?:k|m|bn|mn|x)\b)+$/iu;
/** A number said loosely ("more than 50%") isn't a claim of equality. */
const QUALIFIED =
  /(?:\b(?:more than|less than|over|above|below|under|at least|at most|about|around|nearly|almost|roughly|approximately|up to|some|c\.)|~|>|<)\s*(?:[A-Z]{3}\s*|[$€£]\s*)?$/i;
/**
 * Where a clause ends in running text: `;`, or a sentence's end (`.`, `!`, `?`
 * before a capital or a parenthesis), but not an abbreviation's dot ("vs.", "c.").
 */
const CLAUSE_END = /;\s|(?<!\b(?:vs|cf|ca|approx|incl|excl|e\.g|i\.e|no|pp?|c|est))[.!?]["”’')\]]*\s+(?=[A-Z(])/g;
const ATTACHED_RANGE = new RegExp(`(${NUMBER.source})\\s*%?\\s*(?:–|-|to)\\s*(${NUMBER.source})$`, "u");
const ATTACHED = new RegExp(`(${NUMBER.source})$`, "u");

/** A stretch up to the number attached to its mark: dates blanked, its tail (unit, `%`, closing marks) taken off. */
const headOf = (stretch: string) => withoutDates(stretch).replace(TAIL, "");

/**
 * The number a mark in running text is attached to ("EUR 119.18m.[^c5]",
 * "9.1% (computed)[^c3]"), or a range ("37.0–38.1%", "2.01% to 2.20%")
 * written `a–b`. None when the mark ends prose about something else, or the
 * number is said loosely.
 */
const attachedValues = (stretch: string): Array<string> => {
  const head = headOf(stretch);
  const range = ATTACHED_RANGE.exec(head);
  const single = ATTACHED.exec(head);
  const isRange = range !== null && !isYear(range[1]!) && !isYear(range[2]!);
  const found = isRange ? range : single;
  if (found === null || (!isRange && isYear(found[1]!)) || QUALIFIED.test(head.slice(0, found.index))) return [];
  return [isRange ? `${range![1]}–${range![2]}` : found[1]!];
};

/** The clause of a stretch the number attached to its mark is in: from the last clause end before that number. */
const clauseOf = (stretch: string): string => {
  const ends = [...headOf(stretch).matchAll(CLAUSE_END)];
  const last = ends.at(-1);
  return last === undefined ? stretch : stretch.slice(last.index + last[0].length);
};

/** Every number in a text, however short, but not a date or a year. */
const valuesIn = (text: string): Array<string> =>
  [...withoutDates(text).matchAll(NUMBER)]
    .map((m) => m[0])
    .filter((token) => !isYear(token));

/**
 * Each marker of a footnote, in the order they appear, with the figures it
 * vouches for: in running text, those between the previous mark (or the line
 * start) and this one, for the first of a stack of marks (the others share its
 * values and passage, but have no figures of their own); in a table, those in its cell, or when the cell has
 * none (a "reported[^s1]" column) those in the row's cells that carry no mark
 * of their own. Definition lines, and marks in code, aren't searched.
 */
export const markersIn = (text: string, id: string): Array<Marker> => {
  const found: Array<Marker> = [];
  const inCode = codeAt(text);
  const repeats = new Map<string, number>();
  const needle = `[^${id}]`;
  let lineStart = 0;
  for (const line of text.split(/\n/)) {
    const start = lineStart;
    lineStart += line.length + 1;
    if (definition.test(line.replace(/\r$/, ""))) continue;
    let at = line.indexOf(needle);
    for (; at >= 0; at = line.indexOf(needle, at + needle.length)) {
      // A mark in code isn't a reference, as the note's renderer has it.
      if (inCode(start + at)) continue;
      // A mark stacked right after others (`[^a][^b]`, `[^a] [^b]`) shares the stack leader's stretch.
      const before = line.slice(0, at).replace(STACK_BEFORE, "");
      const follower = before.length < at;
      const stacked = follower || STACK_AFTER.test(line.slice(at + needle.length));
      let figures: Array<string>;
      /** The mark's stretch: since the previous stack of marks, or the line (in a table, the cell) start. */
      let stretch: string;
      let values: Array<string>;
      if (/^\s*\|/.test(line)) {
        const from = line.lastIndexOf("|", at);
        const end = line.indexOf("|", at);
        const cell = numbersIn(withoutMarkers(line.slice(from + 1, end < 0 ? undefined : end)));
        // A "reported[^s1]" column: the row's figures, but not those another mark vouches for.
        figures = cell.length > 0 ? cell : numbersIn(line.split("|").filter((c) => !c.includes("[^")).join("|"));
        stretch = before.slice(Math.max(from, before.lastIndexOf("]")) + 1);
        values = valuesIn(stretch);
      } else {
        stretch = before.slice(Math.max(before.lastIndexOf("]"), -1) + 1);
        // Which of the stretch's figures a stacked source vouches for can't be told: the leader is checked
        // against them all, as before; a follower's own figures would flag those vouching for another part.
        figures = follower ? [] : numbersIn(withoutMarkers(stretch));
        // Compared only when a number is attached to the mark; then any number in its clause may be the result
        // ("MDL 880.7m vs MDL 816.2m, +7.9%"), or in its whole stretch when marks stacked after it share that.
        const attached = attachedValues(stretch);
        const covered = stacked ? stretch : clauseOf(stretch);
        values = attached.length === 0 ? [] : [...valuesIn(covered).filter((v) => !attached.includes(v)), ...attached];
      }
      const passage = withoutMarkers(/^\s*\|/.test(line) ? line : stretch).replace(/\s+/g, " ").trim();
      const hash = createHash("sha256").update(passage).digest("hex").slice(0, 16);
      // Identical passages of one footnote are numbered in order (`.n`), so another inserted above shifts them.
      // That's accepted: the same passage citing the same footnote is the same claim, and with no ids in the
      // Markdown, order is all that tells exact duplicates apart.
      const repeat = repeats.get(hash) ?? 0;
      repeats.set(hash, repeat + 1);
      const key = `${id}#${hash}${repeat > 0 ? `.${repeat}` : ""}`;
      found.push({ at: start + at, key, figures: unique(figures), values: unique(values), passage });
    }
  }
  return found;
};

/** The marks a mark is stacked right after, at the end of the text before it. */
const STACK_BEFORE = /(?:\[\^[A-Za-z0-9][A-Za-z0-9_-]*\][ \t]*)+$/;
/** A mark stacked right after this one, at the start of the text after it. */
const STACK_AFTER = /^[ \t]*\[\^[A-Za-z0-9][A-Za-z0-9_-]*\]/;

/** The figures every marker of a footnote vouches for. */
export const figuresIn = (body: string, id: string): Array<string> => unique(markersIn(body, id).flatMap((m) => m.figures));

// ---- Matching in a document -----------------------------------------------------

/** A number as written, read one or two ways: its value and how many decimals it shows. */
interface Reading {
  readonly value: number;
  readonly decimals: number;
  /** How it read `,` or `.`, when the number has one: grouping thousands, or the decimal mark. */
  readonly group?: string;
  readonly decimal?: string;
}

/**
 * The values a written number may stand for. Spaces and apostrophes group
 * thousands; with both `,` and `.` the last one is the decimal mark; a lone
 * separator before exactly three digits could be either, so both are kept.
 */
const readingsOf = (token: string): Array<Reading> => {
  const plain = token.replace(/[   '’]/g, "");
  const read = (thousands: string, decimal: string | undefined): Reading => {
    const [integer = "", fraction = ""] = (decimal ? plain.split(decimal) : [plain]) as Array<string>;
    return {
      value: Number(`${integer.split(thousands).join("")}.${fraction || "0"}`),
      decimals: fraction.length,
      ...(plain.includes(thousands) ? { group: thousands } : {}),
      ...(decimal ? { decimal } : {}),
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
      // A zero is only a zero: no scale makes it another number, or another number round to it.
      needle.value === 0 || page.value === 0
        ? needle.value === page.value
        : SCALES.some((scale) => {
            const scaled = page.value * scale;
            const slack = Math.max(0.5 * 10 ** -needle.decimals, 0.5 * 10 ** -page.decimals * scale) * (1 + 1e-9);
            return Math.abs(Math.abs(scaled) - Math.abs(needle.value)) <= slack;
          }),
    ),
  );
};

/** Whether two numbers of one range are read the same way: no mark is the decimal mark in one and groups thousands in the other. */
const readAlike = (a: Reading, b: Reading) =>
  (a.decimal === undefined || a.decimal !== b.group) && (b.decimal === undefined || b.decimal !== a.group);

/**
 * Whether a written number is within a range `low–high`, its ends read the same way, in any
 * of the usual reporting scales; scaled down to round to zero at the range's decimals, it isn't.
 * A reading whose low end is above its high end isn't the range: in `900–1,200`, `1,200` isn't 1.2.
 */
const withinRange = (low: string, high: string, token: string): boolean =>
  readingsOf(token).some((v) =>
    readingsOf(low).some((a) =>
      readingsOf(high).some((b) => {
        if (!readAlike(a, b) || a.value > b.value) return false;
        const [min, max] = [a.value, b.value];
        if (v.value === 0) return min <= 0 && 0 <= max;
        const zero = 0.5 * 10 ** -Math.max(a.decimals, b.decimals);
        return SCALES.some((scale) => {
          const scaled = Math.abs(v.value) * scale;
          return scaled >= zero && min <= scaled && scaled <= max;
        });
      }),
    ),
  );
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

/** Where a quote is in a text, matched loosely (case, spacing and punctuation ignored). */
export const placeQuote = (text: string, quote: string): { from: number; to: number } | undefined => {
  const needle = looseWithOffsets(quote).loose;
  if (needle === "") return undefined;
  const haystack = looseWithOffsets(text);
  const at = haystack.loose.indexOf(needle);
  if (at < 0) return undefined;
  const last = haystack.from[at + needle.length - 1]!;
  let to = last + String.fromCodePoint(text.codePointAt(last)!).length;
  // The marks on its last letter are part of it.
  while (to < text.length && /\p{M}/u.test(String.fromCodePoint(text.codePointAt(to)!))) to += String.fromCodePoint(text.codePointAt(to)!).length;
  return { from: haystack.from[at]!, to };
};

/**
 * The strings in a text a viewer should mark for a citation: the numbers that
 * match its figures, or the quoted passage as the text writes it.
 */
export const highlightsIn = (text: string, figures: ReadonlyArray<string>, quote?: string): Array<string> => {
  if (quote !== undefined) {
    const placed = placeQuote(text, quote);
    return placed ? [text.slice(placed.from, placed.to)] : [];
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

/** What a calc row stands for, with its unit: a calculation's result (and its exact value), or an input's value. */
export const rowValue = (row: CalcRow): { readonly value: string; readonly unit: string; readonly exact: string } =>
  row.kind === "calc"
    ? { value: row.cells[3] ?? "", unit: row.cells[4] ?? "", exact: row.cells[5] ?? "" }
    : { value: row.cells[2] ?? "", unit: row.cells[3] ?? "", exact: "" };

export const calcRowsOf = (file: string): Map<string, CalcRow> =>
  new Map(calcRows(file).map((row) => [row.id, { kind: row.kind, cells: row.cells }] as const));

/** The labels a cell cites, e.g. `[^s1] [^s2]` → `s1`, `s2`. */
export const marksIn = (cell: string) => [...cell.matchAll(marker)].map((m) => m[1]!);

/** A calc file's inputs whose source cell cites `label`, with the figure each is checked for (none when its value has no number). */
export const inputsCiting = (calcText: string, label: string): Array<{ readonly id: string; readonly figures: ReadonlyArray<string> }> =>
  [...calcRowsOf(calcText)]
    .filter(([, row]) => row.kind === "input" && marksIn(row.cells[5] ?? "").includes(label))
    .map(([id, row]) => {
      const value = row.cells[2] ?? "";
      return { id, figures: numbersIn(value).length > 0 ? [value] : [] };
    });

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

const worstOf = <R extends CheckResult>(results: ReadonlyArray<R>): R =>
  results.reduce((a, b) => (ORDER[b.state] > ORDER[a.state] ? b : a));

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
    const atLocator = await read(provider, doc, locator);
    if (!atLocator.ok) return failed(provider, atLocator);
    const quote = quoteOf(fields);

    if (quote === undefined && figures.length === 0) {
      return atLocator.text.trim() === ""
        ? result("broken", `Nothing at ${where} in this document.`)
        : result("verified", `The cited ${where === "the document" ? "document" : where} exists; no figure to match.`);
    }
    /** Where in `text` the quote, or one of the figures, is. */
    const find = (text: string): { from: number; to: number } | undefined => {
      if (quote !== undefined) return placeQuote(text, quote);
      const token = figureTokens(text).find((t) => figures.some((f) => hasFigure(f, [t.token])));
      return token === undefined ? undefined : { from: token.index, to: token.index + token.token.length };
    };
    /** What was found in `text`: the quote, or the first figure it shows. */
    const foundThere = (text: string) =>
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
    if (find(atLocator.text) !== undefined) return result("verified", `${foundThere(atLocator.text)} found on ${where}.`);
    if (locator === undefined) return missing();

    const wholeDocument = await read(provider, doc, undefined);
    if (!wholeDocument.ok) return failed(provider, wholeDocument);
    const cited = new Set<number>();
    if (typeof locator["page"] === "number") {
      for (let p = locator["page"]; p <= Number(locator["page_end"] ?? locator["page"]); p++) cited.add(p);
    }
    for (const page of pagesOf(wholeDocument.text)) {
      if (page.page !== undefined && cited.has(page.page)) continue;
      const spot = find(page.text);
      if (spot === undefined) continue;
      if (page.page !== undefined) return result("toCheck", `${shown} isn’t on ${where}; found on p. ${page.page}.`, { page: page.page });
      const passage = passageAround(wholeDocument.text, page.start + spot.from, page.start + spot.to);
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
      return worst(checks);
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

  const worst = (checks: ReadonlyArray<CheckResult | undefined>): CheckResult | undefined => {
    const counted = checks.filter((c): c is CheckResult => c !== undefined);
    return counted.length === 0 ? undefined : worstOf(counted);
  };

  const compareWithCalc = (ref: string, values: ReadonlyArray<string>): CheckResult | undefined => {
    if (values.length === 0) return undefined;
    const [path = "", id = ""] = ref.split("#");
    const row = rowsOf(path)?.get(id);
    if (row === undefined) return undefined;
    const { value: written, unit, exact } = rowValue(row);
    // Each cell on its own: a space between them would read as a thousands separator.
    const calcNumbers = [written, exact].flatMap((cell) => [...cell.matchAll(NUMBER)].map((m) => m[0]));
    if (calcNumbers.length === 0) return undefined;
    const matches = (noted: string, calcNumber: string) => {
      const [low, high] = noted.split("–");
      if (high === undefined) return sameValue(noted, calcNumber);
      // A range: the result is within it, or at one end within rounding.
      return sameValue(low!, calcNumber) || sameValue(high, calcNumber) || withinRange(low!, high, calcNumber);
    };
    if (values.some((noted) => calcNumbers.some((calcNumber) => matches(noted, calcNumber)))) return undefined;
    const figure = values.at(-1)!;
    const mismatch: CalcMismatch = { figure, result: written, ...(unit ? { unit } : {}) };
    return {
      ...result("broken", `Doesn’t match its calc: the note says ${figure}; ${id} is ${written}${unit ? ` ${unit}` : ""}.`),
      mismatch,
    };
  };

  return { checkSource, checkCalc: (ref) => checkCalc(ref, new Set()), compareWithCalc };
};

/** A marker's check, with the marker it's for (`Marker.key`). */
export interface MarkerCheck extends CheckResult {
  readonly key: string;
}

/** A footnote's check: the worst of its markers, and each marker's own. */
export interface FootnoteCheck extends CheckResult {
  /** Each marker's result, in the order they appear; empty when nothing in the text references it (then checked with no figure). */
  readonly markers: ReadonlyArray<MarkerCheck>;
}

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
      const markers = await Promise.all(marks.map(async (m) => ({ ...(await judge(m.figures, m.values)), key: m.key })));
      const { key: _key, ...footnote } = markers.length > 0 ? worstOf(markers) : { ...(await judge([], [])), key: "" };
      return [id, { ...footnote, markers }] as const;
    }),
  );
  for (const entry of checked) if (entry !== undefined) out.set(entry[0], entry[1]);
  return out;
};
