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
  /** For "not at this locator": the page the figure is on. */
  readonly suggestedPage?: number;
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

/** Figures in a piece of text: three digits or more, not a date or a year. */
export const numbersIn = (text: string): Array<string> =>
  [...text.replace(DATE, " ").matchAll(NUMBER)]
    .map((m) => m[0])
    .filter((token) => {
      const d = digits(token);
      if (d.length < 3) return false;
      return !(/^\d{4}$/.test(token) && Number(token) >= 1900 && Number(token) <= 2099);
    });

const unique = <A>(values: ReadonlyArray<A>) => [...new Set(values)];
const withoutMarkers = (text: string) => text.replace(marker, " ");

/**
 * The figures a mark vouches for: in running text, those between the previous
 * mark (or the line start) and this one; in a table, those in its cell, or in
 * its row when the cell has none (a "reported[^s1]" column).
 */
export const figuresIn = (body: string, id: string): Array<string> => {
  const found: Array<string> = [];
  const needle = `[^${id}]`;
  for (const line of body.split(/\r?\n/)) {
    if (definition.test(line)) continue;
    let at = line.indexOf(needle);
    while (at >= 0) {
      if (/^\s*\|/.test(line)) {
        const start = line.lastIndexOf("|", at);
        const end = line.indexOf("|", at);
        const cell = numbersIn(withoutMarkers(line.slice(start + 1, end < 0 ? undefined : end)));
        found.push(...(cell.length > 0 ? cell : numbersIn(withoutMarkers(line))));
      } else {
        const before = line.slice(0, at);
        const previous = Math.max(before.lastIndexOf("]"), -1);
        found.push(...numbersIn(withoutMarkers(before.slice(previous + 1))));
      }
      at = line.indexOf(needle, at + needle.length);
    }
  }
  return unique(found);
};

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
  const needles = readingsOf(figure);
  const needleDigits = significant(figure);
  return numbers.some((token) => {
    if (significant(token) < Math.min(4, needleDigits)) return false;
    return readingsOf(token).some((page) =>
      needles.some((needle) =>
        SCALES.some((scale) => {
          const scaled = page.value * scale;
          const slack = Math.max(0.5 * 10 ** -needle.decimals, 0.5 * 10 ** -page.decimals * scale) * (1 + 1e-9);
          return Math.abs(Math.abs(scaled) - Math.abs(needle.value)) <= slack;
        }),
      ),
    );
  });
};
const loose = (text: string) => text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();

/**
 * The strings in a text a viewer should mark for a citation: the numbers that
 * match its figures, or the quoted passage as the text writes it.
 */
export const highlightsIn = (text: string, figures: ReadonlyArray<string>, quote?: string): Array<string> => {
  if (quote !== undefined) {
    const words = quote.split(/[^\p{L}\p{N}]+/u).filter(Boolean).map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
    if (words.length === 0) return [];
    const found = new RegExp(words.join("[^\\p{L}\\p{N}]+"), "iu").exec(text);
    return found ? [found[0]] : [];
  }
  return unique(numbersIn(text).filter((token) => figures.some((figure) => hasFigure(figure, [token]))));
};

/** The document split at CEEWire-style `<!-- PAGE:n -->` markers; one unnumbered page when there are none. */
export const pagesOf = (text: string): Array<{ page?: number; text: string }> => {
  const parts = text.split(/<!--\s*PAGE:(\d+)\s*-->/);
  if (parts.length === 1) return [{ text }];
  const pages: Array<{ page?: number; text: string }> = [];
  if (parts[0]!.trim() !== "") pages.push({ text: parts[0]! });
  for (let i = 1; i < parts.length; i += 2) pages.push({ page: Number(parts[i]), text: parts[i + 1] ?? "" });
  return pages;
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
}

/** Checks that share reads: one read per document spot, however many citations point at it. */
export const makeChecker = (options: CheckOptions): Checker => {
  const { reader, calcFile, now } = options;
  const at = () => now().toISOString();
  const result = (state: CheckState, detail: string, suggestedPage?: number): CheckResult => ({
    state,
    detail,
    ...(suggestedPage !== undefined ? { suggestedPage } : {}),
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
    const found = (text: string) => {
      if (quote !== undefined) return loose(text).includes(loose(quote)) ? "The quoted passage" : undefined;
      const numbers = numbersIn(text);
      return figures.find((f) => hasFigure(f, numbers));
    };
    const isAt = (text: string) => found(text) !== undefined;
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
    const what = found(there.text);
    if (what !== undefined) return result("verified", `${what} found on ${where}.`);
    if (locator === undefined) return missing();

    const whole = await read(provider, doc, undefined);
    if (!whole.ok) return failed(provider, whole);
    const cited = new Set<number>();
    if (typeof locator["page"] === "number") {
      for (let p = locator["page"]; p <= Number(locator["page_end"] ?? locator["page"]); p++) cited.add(p);
    }
    const elsewhere = pagesOf(whole.text).find((page) => (page.page === undefined || !cited.has(page.page)) && isAt(page.text));
    if (elsewhere === undefined) return missing();
    return elsewhere.page === undefined
      ? result("toCheck", `${shown} isn’t at ${where}; it’s elsewhere in the document.`)
      : result("toCheck", `${shown} isn’t on ${where}; found on p. ${elsewhere.page}.`, elsewhere.page);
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
          return checkSource(fields, numbersIn(row.cells[2] ?? "").length > 0 ? [row.cells[2]!] : []);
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

  return { checkSource, checkCalc: (ref) => checkCalc(ref, new Set()) };
};

export const checkNote = async (text: string, options: CheckOptions): Promise<Map<string, CheckResult>> => {
  const checker = makeChecker(options);
  const assumptionsOnly = (): CheckResult => ({
    state: "verified",
    detail: "Rests only on stated assumptions; nothing to check.",
    checkedAt: options.now().toISOString(),
  });
  const out = new Map<string, CheckResult>();
  const entries = [...footnotes(text).entries()];
  const checked = await Promise.all(
    entries.map(async ([id, fields]) => {
      const calc = fields.get("calc");
      if (calc !== undefined) return [id, (await checker.checkCalc(calc)) ?? assumptionsOnly()] as const;
      if (fields.get("provider") !== undefined) return [id, await checker.checkSource(fields, figuresIn(text, id))] as const;
      return undefined; // Analyst notes and statements cite judgement: not checked.
    }),
  );
  for (const entry of checked) if (entry !== undefined) out.set(entry[0], entry[1]);
  return out;
};
