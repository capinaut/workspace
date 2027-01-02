import { createHash } from "node:crypto";
import { type CalcMismatch, calcRefOf, calcRows, codeAt, describeLocator, type FootnoteRef, type FoundSpot, locatorOf, placeOf, quoteOf, quotePlaces, researchPathOf, type TextRange, textPlaceOf } from "@capinaut/contracts";
import { parseFields } from "@capinaut/gateway";
import type { DocumentText } from "./data-providers.ts";
import { frontMatterEnd } from "./front-matter.ts";
import { type CitedField, readThesis } from "./thesis-file.ts";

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
  /** The provider of it, or of something it rests on, couldn't be reached: worth checking again though nothing changed. */
  readonly unreachable?: true;
  readonly checkedAt: string;
}

export type ReadResult =
  | ({ readonly ok: true } & Omit<DocumentText, "nextCursor">)
  /** `refused`: the provider answered, and won't read this document, or not at this locator. */
  | { readonly ok: false; readonly reason: "not-found" | "unreachable" | "refused"; readonly message: string };

export interface DocumentReader {
  /** The text at `locator`, or the whole document when there's none. */
  readonly read: (
    provider: string,
    doc: string,
    locator?: Record<string, string | number>,
    /** `urgent`: someone is waiting for it (the viewer, or a Thesis to be signed); it goes ahead of the notes' checks. */
    options?: { readonly urgent?: boolean },
  ) => Promise<ReadResult>;
}

/**
 * Reads a source's document at its place in the text (`textPlaceOf`), else whole: when the locator names
 * none, or the provider won't open it (`refusal`, in its words). `place` is where the text was read.
 */
export const readSource = async (
  read: DocumentReader["read"],
  provider: string,
  doc: string,
  locator: Record<string, string | number> | undefined,
): Promise<{ readonly text: ReadResult; readonly place: Record<string, string | number> | undefined; readonly refusal?: string }> => {
  const place = textPlaceOf(locator);
  const text = await read(provider, doc, place);
  if (place === undefined || text.ok || text.reason !== "refused") return { text, place };
  return { text: await read(provider, doc), place: undefined, refusal: text.message };
};

/** Why a source's document can't be shown or checked, as the check and the viewer say it. */
export const wontOpen = (provider: string, message: string) => `${provider} won’t open this document: ${message}`;

/** The reader of a Host with no Data Providers set up: every document is out of reach. */
export const noProviders: DocumentReader = {
  read: async () => ({ ok: false, reason: "unreachable", message: "No Data Providers are set up on this Host." }),
};

export interface CheckOptions {
  readonly reader: DocumentReader;
  /** A calc file's text, by its path in the Dossier's folder (`calcs/x.md`), or from the research folder for an Analyst note (`dossiers/<id>/calcs/x.md`). */
  readonly calcFile: (path: string) => string | undefined;
  readonly now: () => Date;
  /** Earlier results to answer from instead of reading a document again. None: every source is read. */
  readonly kept?: KeptChecks;
}

/** Results of sources whose document was opened, by what was checked: the source block and the figures it vouches for. */
export interface KeptChecks {
  readonly get: (key: string) => CheckResult | undefined;
  /** Called with every such result a check uses, a kept one too. */
  readonly set: (key: string, result: CheckResult) => void;
}

// ---- Footnotes ---------------------------------------------------------------

const definition = /^\[\^([A-Za-z0-9][A-Za-z0-9_-]*)\]:\s?(.*)$/;
const marker = /\[\^([A-Za-z0-9][A-Za-z0-9_-]*)\]/g;

/** Keeps the answers for the last `size` texts: one check asks the same of a page's numbers and a file's footnotes for every citation. */
const remembered = <A>(size: number, of: (text: string) => A): ((text: string) => A) => {
  const known = new Map<string, A>();
  return (text) => {
    const before = known.get(text);
    if (before !== undefined) return before;
    const answer = of(text);
    if (known.size >= size) known.delete(known.keys().next().value!);
    known.set(text, answer);
    return answer;
  };
};

/** Footnote definitions by label, with continuation lines (four spaces) joined (format v0 §4.2). */
export const footnotes: (text: string) => ReadonlyMap<string, ReadonlyMap<string, string>> = remembered(
  16, (text) => new Map([...footnoteBodies(text)].map(([label, body]) => [label, sourceFields(body)])),
);

/** Each footnote definition's text as written, by its label: continuation lines (four spaces) joined. */
export const footnoteBodies = (text: string): Map<string, string> => {
  const out = new Map<string, string>();
  const lines = text.split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    const def = definition.exec(lines[i]!);
    if (!def) continue;
    let body = def[2]!;
    while (i + 1 < lines.length && /^ {4}\S/.test(lines[i + 1]!)) body += ` ${lines[++i]!.trim()}`;
    out.set(def[1]!, body);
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

/**
 * What a footnote cites: a provider's document (`source`), a calc row (`calc`), both checked, or the
 * analyst's judgement (an Analyst note or statement, or a mark with no footnote), which isn't.
 */
type Cited = { readonly kind: "source" } | { readonly kind: "calc"; readonly ref: string } | { readonly kind: "judgement" };

const citedBy = (fields: ReadonlyMap<string, string> | undefined): Cited => {
  const ref = fields === undefined ? undefined : calcRefOf((key) => fields.get(key));
  if (ref !== undefined) return { kind: "calc", ref };
  return fields?.has("provider") === true ? { kind: "source" } : { kind: "judgement" };
};

// ---- Figures -------------------------------------------------------------------

const DATE = /\b\d{1,2}[./]\d{1,2}[./]\d{2,4}\b|\b\d{4}-\d{2}-\d{2}(?:T[\d:.]+Z?)?\b/g;
const NUMBER =
  /(?<![\p{L}\d.,])(?:\d{1,3}(?:[,.   '’]\d{3})+(?:[.,]\d+)?|\d+(?:[.,]\d+)?)(?!\d)/gu;

const NUMBERS_KEPT = 20_000;

const digits = (token: string) => token.replace(/\D/g, "");
/** A written number's digits from its first non-zero one (`001` → `1`). */
const unpadded = remembered(NUMBERS_KEPT, (token) => digits(token).replace(/^0+/, ""));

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
  /**
   * Where the text it vouches for is in the note (UTF-16 offsets, `to` exclusive): in running text, from
   * the start of its stretch (shared by marks stacked together) to the end of its own `[^id]`; in a table,
   * its row. What a selection in the note touches (docs/ui/notes-and-citations.md#navigate-to-source).
   */
  readonly stretch: TextRange;
}

/**
 * One piece of what may stand between a number and the mark it's attached to: a space, a unit or scale, `%`,
 * a closing mark, "(computed)". At most one starts at any point of a text.
 */
const TAIL_PART = /\s|[%*_)\]"'”’.,;:]|\((?:computed|reported|estimated?|est\.?)\)|(?<=\d\s?)(?:k|m|bn|mn|x)\b/iuy;
/**
 * Where a text's tail starts: the first point from which the rest is all tail pieces (the text's length when
 * there's none). Found from the end in one pass, as one regex for the whole tail backtracks exponentially on a
 * run of spaces (blanked dates) followed by more text.
 */
const tailStart = (text: string): number => {
  const reachesEnd = new Array<boolean>(text.length + 1).fill(false);
  reachesEnd[text.length] = true;
  let start = text.length;
  for (let at = text.length - 1; at >= 0; at--) {
    TAIL_PART.lastIndex = at;
    const part = TAIL_PART.exec(text);
    if (part !== null && reachesEnd[at + part[0].length]) {
      reachesEnd[at] = true;
      start = at;
    }
  }
  return start;
};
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
/** What follows a number tagged as computed: its unit or scale, or a word ("12,294,000,000 shares"), then "(computed)". */
const COMPUTED = /^[%*_]?(?:\s?(?:k|m|bn|mn|x)\b)?(?:\s+\p{L}+)?\s*\(computed\)/iu;

/** A stretch up to the number attached to its mark: dates blanked, its tail (unit, `%`, closing marks) taken off. */
const headOf = (stretch: string) => {
  const blanked = withoutDates(stretch);
  return blanked.slice(0, tailStart(blanked));
};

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
 * Each marker of a footnote, in the order they appear, with the figures it vouches for.
 *
 * In running text, they are the figures between the previous mark (or the line start) and this one. Marks
 * stacked together (`[^a][^b]`) share that stretch, its values and passage, and only the stack's first mark
 * gets its figures. A source after marks that aren't checked (an Analyst note or statement) gets them all, as
 * if it led. A source after a calc gets those of the calc's clause that aren't computed: not tagged
 * "(computed)", and, given the calc files (`calcFile`), not the calc's result alone. A source after another
 * source gets none.
 *
 * In a table, they are the figures in the mark's cell, or when the cell has none (a "reported[^s1]" column)
 * those in the row's cells that carry no mark of their own.
 *
 * Definition lines, the front matter, and marks in code, aren't searched.
 *
 * In a Thesis, the labels in its fields' `cites` come first, in the order the page shows the fields
 * (`fieldMarkersIn`).
 */
export const markersIn = (text: string, id: string, calcFile?: CheckOptions["calcFile"]): Array<Marker> => [
  ...fieldMarkersIn(text, id, calcFile),
  ...proseMarkersIn(text, id, calcFile),
];

/**
 * The markers of a footnote in a Thesis's fields: each label `id` in a `cites` list, judged as a mark stacked
 * with the list's others right after the field's text. Its key has the field's name too, so the same words in
 * the prose are another marker.
 */
const fieldMarkersIn = (text: string, id: string, calcFile: CheckOptions["calcFile"] | undefined): Array<Marker> => {
  const citing = readThesis(text)?.cited.filter((field) => field.cites.some((c) => c.label === id)) ?? [];
  if (citing.length === 0) return [];
  const defined = footnotes(text);
  const own = citedBy(defined.get(id));
  // Two items can have the same id, or none, and the same text.
  const keyOf = keysOf(id);
  return citing.flatMap((field) => {
    // A mark written in the field's own text isn't one of its citations (`readThesis` says so).
    const claim = withoutMarkers(field.claim);
    const passage = claim.replace(/\s+/g, " ").trim();
    const cited = field.cites.map((c) => citedBy(defined.get(c.label)));
    const stated = statedIn(field, claim, cited, calcFile);
    return field.cites.flatMap(({ label, at }, i): Array<Marker> => {
      if (label !== id) return [];
      const { figures, values } = vouchedFor(stated, { isSource: own.kind === "source", ahead: cited.slice(0, i), stacked: cited.length > 1 }, calcFile);
      const compared = field.fairValue === undefined || givesAmount(own, field.fairValue, calcFile);
      return [{ at, key: keyOf(`${field.name}\n${passage}`), figures: unique(figures), values: compared ? unique(values) : [], passage, stretch: field.range }];
    });
  });
};

/**
 * The part of a field's text whose figures its citations are checked for; with none, they're judged by their
 * spots. Not a Kill criterion's threshold, only today's figure after it. Not a fair value whose ends its calcs
 * already give: the rest it cites is what those rest on. Nor the numbers of a method with no fair value.
 */
const statedIn = (field: CitedField, claim: string, cited: ReadonlyArray<ReturnType<typeof citedBy>>, calcFile: CheckOptions["calcFile"] | undefined): string => {
  if (field.threshold) return SAYS_TODAYS.exec(claim)?.[0] ?? "";
  const { fairValue } = field;
  if (fairValue === undefined) return claim;
  const results = calcFile === undefined ? [] : cited.flatMap((mark) => (mark.kind === "calc" && givesAmount(mark, fairValue, calcFile) ? calcResultsOf(mark.ref, calcFile) : []));
  return fairValue.ends.every((end) => results.some((result) => sameValue(end, result, { rescaled: false }))) ? "" : claim;
};

/** Today's figure, in parentheses at the end of a condition: "falls below 8.5% (13.8%)", "(now 13.8%)". */
const SAYS_TODAYS = /\(\s*(?:(?:[Nn]ow|[Cc]urrently|[Tt]oday):?\s+)?[~≈]?\s*(?:[A-Z]{3}\s*|[$€£]\s*)?[-+−]?\d[^()]*\)[\s.]*$/u;

/**
 * Whether a cited calc row gives an amount of what the fair value is of: a unit in its currency, and per what
 * it's per ("EUR per share") or nothing else ("EUR"). Not "EUR m", the whole company's. True when it can't be told.
 */
const givesAmount = (cited: ReturnType<typeof citedBy>, { currency, per }: NonNullable<CitedField["fairValue"]>, calcFile: CheckOptions["calcFile"] | undefined): boolean => {
  if (cited.kind !== "calc" || currency === undefined) return true;
  const [path = "", row = ""] = cited.ref.split("#");
  const file = calcFile?.(path);
  const found = file === undefined ? undefined : calcRowsOf(file).get(row);
  if (found === undefined) return true;
  // Without the ledger's notes: "EUR (estimate)".
  const unit = rowValue(found).unit.replace(/(?:\s*\([^()]*\))+\s*$/, "").trim();
  return unit.includes(currency) && (per === undefined || unit === currency || unit.toLowerCase().includes(per.toLowerCase()));
};

/** A footnote's marker keys, by what each marks; the same again is numbered (`.n`). */
const keysOf = (id: string) => {
  const repeats = new Map<string, number>();
  return (marked: string): string => {
    const hash = createHash("sha256").update(marked).digest("hex").slice(0, 16);
    const repeat = repeats.get(hash) ?? 0;
    repeats.set(hash, repeat + 1);
    return `${id}#${hash}${repeat > 0 ? `.${repeat}` : ""}`;
  };
};

/**
 * What a mark vouches for in its stretch of text. `ahead`: what the marks it's stacked after cite; `stacked`:
 * there are marks right before or after it.
 *
 * Which of the stretch's figures a stacked source vouches for can't be told: the leader is checked
 * against them all; a later source's own figures would flag those another source vouches for.
 * A source after an Analyst note or statement (`[^n1][^s1]`) leads in its place. After a calc, it's
 * checked against the figures of the calc's clause the calc didn't compute (`3,372 (reported), a
 * shortfall of 272 (computed).[^c51][^s8]`); with none left, it vouches for an input: judged by its spot.
 */
const vouchedFor = (
  stretch: string,
  { isSource, ahead, stacked }: { readonly isSource: boolean; readonly ahead: ReadonlyArray<ReturnType<typeof citedBy>>; readonly stacked: boolean },
  calcFile: CheckOptions["calcFile"] | undefined,
): { readonly figures: Array<string>; readonly values: Array<string> } => {
  const calcs = ahead.flatMap((mark) => (mark.kind === "calc" ? [mark.ref] : []));
  const figures =
    ahead.length === 0 ? numbersIn(withoutMarkers(stretch))
    : !isSource || ahead.some((mark) => mark.kind === "source") ? []
    : calcs.length === 0 ? numbersIn(withoutMarkers(stretch))
    : notComputed(stretch, calcs, calcFile);
  // Compared only when a number is attached to the mark; then any number in its clause may be the result
  // ("MDL 880.7m vs MDL 816.2m, +7.9%"), or in its whole stretch when marks stacked after it share that.
  const attached = attachedValues(stretch);
  const covered = stacked ? stretch : clauseOf(stretch);
  return { figures, values: attached.length === 0 ? [] : [...valuesIn(covered).filter((v) => !attached.includes(v)), ...attached] };
};

const proseMarkersIn = (text: string, id: string, calcFile?: CheckOptions["calcFile"]): Array<Marker> => {
  const found: Array<Marker> = [];
  const inCode = codeAt(text);
  // Identical passages of one footnote are numbered in order, so another inserted above shifts them.
  // That's accepted: the same passage citing the same footnote is the same claim, and with no ids in the
  // Markdown, order is all that tells exact duplicates apart.
  const keyOf = keysOf(id);
  const needle = `[^${id}]`;
  const defined = footnotes(text);
  const isSource = citedBy(defined.get(id)).kind === "source";
  const bodyStart = frontMatterEnd(text);
  let lineStart = 0;
  for (const line of text.split(/\n/)) {
    const start = lineStart;
    lineStart += line.length + 1;
    if (start < bodyStart) continue;
    if (definition.test(line.replace(/\r$/, ""))) continue;
    let at = line.indexOf(needle);
    for (; at >= 0; at = line.indexOf(needle, at + needle.length)) {
      // A mark in code isn't a reference, as the note's renderer has it.
      if (inCode(start + at)) continue;
      // A mark stacked right after others (`[^a][^b]`, `[^a] [^b]`) shares the stack leader's stretch.
      const before = line.slice(0, at).replace(STACK_BEFORE, "");
      const follower = before.length < at;
      /** What the marks it's stacked after cite. */
      const ahead = [...line.slice(before.length, at).matchAll(marker)].map((m) => citedBy(defined.get(m[1]!)));
      const stacked = follower || STACK_AFTER.test(line.slice(at + needle.length));
      let figures: Array<string>;
      /** The mark's stretch: since the previous stack of marks, or the line (in a table, the cell) start. */
      let stretch: string;
      let values: Array<string>;
      let stretchFrom: number;
      if (/^\s*\|/.test(line)) {
        const from = line.lastIndexOf("|", at);
        const end = line.indexOf("|", at);
        const cell = numbersIn(withoutMarkers(line.slice(from + 1, end < 0 ? undefined : end)));
        // A "reported[^s1]" column: the row's figures, but not those another mark vouches for.
        figures = cell.length > 0 ? cell : numbersIn(line.split("|").filter((c) => !c.includes("[^")).join("|"));
        stretch = before.slice(Math.max(from, before.lastIndexOf("]")) + 1);
        values = valuesIn(stretch);
        stretchFrom = start;
      } else {
        stretchFrom = start + Math.max(before.lastIndexOf("]"), -1) + 1;
        stretch = before.slice(stretchFrom - start);
        ({ figures, values } = vouchedFor(stretch, { isSource, ahead, stacked }, calcFile));
      }
      const passage = withoutMarkers(/^\s*\|/.test(line) ? line : stretch).replace(/\s+/g, " ").trim();
      const stretchTo = /^\s*\|/.test(line) ? start + line.length : start + at + needle.length;
      found.push({ at: start + at, key: keyOf(passage), figures: unique(figures), values: unique(values), passage, stretch: { from: stretchFrom, to: stretchTo } });
    }
  }
  return found;
};

/**
 * What a source stacked after calcs (`refs`) is checked against: the figures of the calcs' clause not
 * tagged "(computed)". None when, given the calc files, they are only the calcs' results: the source
 * vouches for an input. Alongside another figure, a result is checked too, as a source may report both.
 */
const notComputed = (stretch: string, refs: ReadonlyArray<string>, calcFile: CheckOptions["calcFile"] | undefined): Array<string> => {
  const clause = clauseOf(stretch);
  const figures = figureTokens(clause)
    .filter(({ token, index }) => !COMPUTED.test(clause.slice(index + token.length)))
    .map((t) => t.token);
  const results = calcFile === undefined ? [] : refs.flatMap((ref) => calcResultsOf(ref, calcFile));
  return figures.every((figure) => results.some((result) => sameValue(figure, result))) ? [] : figures;
};

/** The numbers a calc row's result is written with (its result and exact cells); none for an input or a row that isn't there. */
const calcResultsOf = (ref: string, calcFile: CheckOptions["calcFile"]): Array<string> => {
  const [path = "", id = ""] = ref.split("#");
  const file = calcFile(path);
  const row = file === undefined ? undefined : calcRowsOf(file).get(id);
  if (row?.kind !== "calc") return [];
  const { value, exact } = rowValue(row);
  return [value, exact].flatMap((cell) => [...cell.matchAll(NUMBER)].map((m) => m[0]));
};

/** The marks a mark is stacked right after, at the end of the text before it. */
const STACK_BEFORE = /(?:\[\^[A-Za-z0-9][A-Za-z0-9_-]*\][ \t]*)+$/;
/** A mark stacked right after this one, at the start of the text after it. */
const STACK_AFTER = /^[ \t]*\[\^[A-Za-z0-9][A-Za-z0-9_-]*\]/;

/** The figures every marker of a footnote vouches for (`markersIn`). */
export const figuresIn = (body: string, id: string, calcFile?: CheckOptions["calcFile"]): Array<string> =>
  unique(markersIn(body, id, calcFile).flatMap((m) => m.figures));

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
const readingsOf = remembered(NUMBERS_KEPT, (token): ReadonlyArray<Reading> => {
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
});

/** Significant digits, so a coarse page number can't vouch for a precise figure. */
const significant = remembered(NUMBERS_KEPT, (token) => unpadded(token).replace(/0+$/, "").length);

// A note may state a figure in units where the document reports thousands or millions.
const SCALES = [1, 1e3, 1e6, 1e9, 1e-3, 1e-6, 1e-9];

/**
 * Whether a figure from the note is among some numbers: the same value, in any of the usual reporting
 * scales, within the rounding either side shows, and written with enough significant digits. Loose: a
 * one-digit figure is in any number with enough zeros (`placesFigure` is strict about that).
 */
const hasFigure = (figure: string, numbers: ReadonlyArray<string>): boolean => {
  const needleDigits = significant(figure);
  return numbers.some((token) => significant(token) >= Math.min(4, needleDigits) && sameValue(figure, token));
};

/** A scale written right after a number (`$10.0 billion`). */
const SCALE_WORD = /^\s*(?:thousand|million|billion|trillion|bn|mn|m|k)\b/i;

/**
 * Whether a document's number is where a figure is written, so the check may say it's there: `hasFigure`.
 * A figure with one significant digit (`1,000`, `0.05`) is any number with enough zeros at some scale (`001`
 * is 1,000 in thousands), and common as itself too (`$1,000 per share`): it's placed only at the cited place
 * (`after`, the text after the number there), written as itself with at least its digits, or in another
 * scale that the word after it names (`$10.0 billion` for 10,000 in millions).
 */
const placesFigure = (figure: string, token: string, after: string | undefined): boolean => {
  if (significant(figure) > 1) return hasFigure(figure, [token]);
  if (after === undefined) return false;
  const asItself = unpadded(token).length >= unpadded(figure).length && sameValue(figure, token, { rescaled: false });
  return asItself || (SCALE_WORD.test(after) && sameValue(figure, token));
};

/** Whether a text, such as a calc's result, shows a figure: `hasFigure` against all its numbers, short ones too. */
export const showsFigure = (figure: string, text: string): boolean => hasFigure(figure, [...text.matchAll(NUMBER)].map((m) => m[0]));

/**
 * Whether two written numbers are the same value, within the rounding either side shows: in any of the
 * usual reporting scales, or only as written (`rescaled: false`).
 */
const sameValue = (figure: string, token: string, { rescaled = true }: { readonly rescaled?: boolean } = {}): boolean => {
  const needles = readingsOf(figure);
  return readingsOf(token).some((page) =>
    needles.some((needle) =>
      // A zero is only a zero: no scale makes it another number, or another number round to it.
      needle.value === 0 || page.value === 0
        ? needle.value === page.value
        : (rescaled ? SCALES : [1]).some((scale) => {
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
/** CEEWire-style `<!-- PAGE:n -->` markers: not the document's words. */
const PAGE_MARK = /<!--\s*PAGE:(\d+)\s*-->/g;

/** Where a quote is in a text, matched loosely (case, spacing and punctuation ignored), across a page break too. */
export const placeQuote = (text: string, quote: string): { from: number; to: number } | undefined => quotePlaces(withoutPageMarks(text), quote)[0];

/** A provider's own `## Page n` heading line: the viewer doesn't show it (`documentBlocks`), so a passage runs past it. */
const PAGE_HEADING = /^[ \t]*#{1,6}[ \t]*Page[ \t]+\d+[ \t]*(?=\r?$)/gim;

/** The text with its page markers and `## Page n` headings blanked, every offset kept. */
export const withoutPageMarks = (text: string): string =>
  text.replace(PAGE_MARK, (mark) => " ".repeat(mark.length)).replace(PAGE_HEADING, (heading) => " ".repeat(heading.length));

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
  const marks = [...text.matchAll(PAGE_MARK)];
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
export const isDataset = (fields: ReadonlyMap<string, string>) => {
  const doc = fields.get("doc");
  return doc === undefined || /\s/.test(doc.trim()) || /^get_/.test(doc) || DATASET_TOOLS.test(fields.get("tool") ?? "");
};

const ORDER: Record<CheckState, number> = { verified: 0, couldntCheck: 1, toCheck: 2, broken: 3 };

/** The worst of them; still to check again when any couldn't be reached. */
const worstOf = <R extends CheckResult>(results: ReadonlyArray<R>): R => {
  const worst = results.reduce((a, b) => (ORDER[b.state] > ORDER[a.state] ? b : a));
  return results.some((r) => r.unreachable) ? { ...worst, unreachable: true } : worst;
};

export interface Checker {
  /** A provider citation's source block, with the figures it vouches for. */
  readonly checkSource: (fields: ReadonlyMap<string, string>, figures: ReadonlyArray<string>) => Promise<CheckResult>;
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

  // And one look for the figures in it: a filing is hundreds of pages, and many citations are looked for in all of it.
  // Page markers aren't the document's words: their numbers aren't figures in it.
  const tokensByText = new Map<string, ReturnType<typeof figureTokens>>();
  const tokensIn = (text: string) => {
    let tokens = tokensByText.get(text);
    if (tokens === undefined) tokensByText.set(text, (tokens = figureTokens(withoutPageMarks(text))));
    return tokens;
  };

  /** Results of a document that wasn't opened: it may open next time, so they're never kept. */
  const unopened = new WeakSet<CheckResult>();
  const failed = (provider: string, read: Extract<ReadResult, { ok: false }>): CheckResult => {
    const failure: CheckResult =
      read.reason === "not-found"
        ? result("broken", `${provider} doesn’t know this document.`)
        : read.reason === "refused"
          ? result("couldntCheck", wontOpen(provider, read.message))
          : { ...result("couldntCheck", `Couldn’t reach ${provider}: ${read.message}`), unreachable: true };
    unopened.add(failure);
    return failure;
  };

  const checkSource = async (fields: ReadonlyMap<string, string>, figures: ReadonlyArray<string>): Promise<CheckResult> => {
    const provider = fields.get("provider")!;
    const doc = fields.get("doc");
    if (provider === "web") return result("couldntCheck", "A web page: the Host doesn’t fetch the web to check it.");
    if (doc === undefined || isDataset(fields)) return result("couldntCheck", "No document to read: the source is a dataset.");
    if (options.kept === undefined) return checkInDocument(provider, doc, fields, figures);
    const key = createHash("sha256").update(JSON.stringify([[...fields], figures])).digest("base64url");
    const checked = options.kept.get(key) ?? (await checkInDocument(provider, doc, fields, figures));
    if (!unopened.has(checked)) options.kept.set(key, checked);
    return checked;
  };

  const checkInDocument = async (provider: string, doc: string, fields: ReadonlyMap<string, string>, figures: ReadonlyArray<string>): Promise<CheckResult> => {
    const locator = locatorOf(fields);
    const where = describeLocator(locator);
    const { text: atLocator, place, refusal } = await readSource(read, provider, doc, locator);
    if (!atLocator.ok) return failed(provider, atLocator);
    const quote = quoteOf(fields);

    if (quote === undefined && figures.length === 0) {
      if (refusal !== undefined) return result("couldntCheck", `${provider} can’t open ${where}: ${refusal}`);
      return atLocator.text.trim() === ""
        ? result("broken", `Nothing at ${where} in this document.`)
        : result("verified", `The cited ${where === "the document" ? "document" : where} exists; no figure to match.`);
    }
    /** The figure a number of `text` places; `atPlace`: the text is the cited place's, not the whole document's. */
    const placedBy = (text: string, atPlace: boolean, { token, index }: { token: string; index: number }) =>
      figures.find((f) => placesFigure(f, token, atPlace ? text.slice(index + token.length, index + token.length + 12) : undefined));
    /** Where in `text` the quote, or one of the figures, is. */
    const find = (text: string, atPlace: boolean): { from: number; to: number } | undefined => {
      if (quote !== undefined) return placeQuote(text, quote);
      const token = tokensIn(text).find((t) => placedBy(text, atPlace, t) !== undefined);
      return token === undefined ? undefined : { from: token.index, to: token.index + token.token.length };
    };
    /** What was found in `text`: the quote, or the first figure it shows. */
    const foundThere = (text: string, atPlace: boolean) =>
      quote !== undefined ? "The quoted passage" : figures.find((f) => tokensIn(text).some((t) => placedBy(text, atPlace, t) === f));
    const shown =
      quote !== undefined
        ? "The quoted passage"
        : figures.length > 3
          ? `${figures.slice(0, 3).join(", ")} and ${figures.length - 3} more`
          : figures.join(", ");
    // A structured fact (XBRL) needn't appear in the document's text as written. Without its concept, its
    // locator says so: it names a data cell and no place in the text.
    const fact = fields.get("concept") ?? (textPlaceOf(locator) === undefined ? locator?.["row"] ?? locator?.["cell"] ?? locator?.["column"] : undefined);
    /** A one-digit figure there only loosely: away from the cited place, or in other numbers that may be it (`001` for 1,000). */
    const looselyIn = (text: string): { figure: string; token: string } | undefined => {
      if (quote !== undefined) return undefined;
      for (const { token } of tokensIn(text)) {
        const figure = figures.find((f) => hasFigure(f, [token]));
        if (figure !== undefined) return { figure, token };
      }
      return undefined;
    };
    const missing = (text: string) => {
      if (fact !== undefined) return result("couldntCheck", `${shown} is a structured fact (${fact}); facts aren’t checked against the document’s text yet.`);
      const loose = looselyIn(text);
      if (loose !== undefined) {
        return result("toCheck", `Can’t place ${loose.figure}: with one significant digit, it’s placed only at the cited place, and the document has it elsewhere or as other numbers (${loose.token}).`);
      }
      return result("broken", `${shown} not found in the document.`);
    };
    // Read at its place in the text, not whole: a one-digit figure may be placed there.
    const atPlace = place !== undefined;
    if (refusal === undefined && find(atLocator.text, atPlace) !== undefined) {
      const found = foundThere(atLocator.text, atPlace);
      return result("verified", place === undefined && locator !== undefined ? `${found} found in the document, but ${where} can’t be opened on its own to check.` : `${found} found on ${where}.`);
    }
    if (refusal === undefined && place === undefined) return missing(atLocator.text);

    const wholeDocument = refusal === undefined ? await read(provider, doc, undefined) : atLocator;
    if (!wholeDocument.ok) return failed(provider, wholeDocument);
    const isnt = (preposition: "on" | "at") => (refusal === undefined ? `${shown} isn’t ${preposition} ${where}; found` : `${provider} can’t open ${where}; ${shown} found`);
    const cited = new Set<number>();
    if (refusal === undefined && typeof place?.["page"] === "number") {
      for (let p = place["page"]; p <= Number(place["page_end"] ?? place["page"]); p++) cited.add(p);
    }
    for (const page of pagesOf(wholeDocument.text)) {
      if (page.page !== undefined && cited.has(page.page)) continue;
      const spot = find(page.text, false);
      if (spot === undefined) continue;
      if (page.page !== undefined) return result("toCheck", `${isnt("on")} on p. ${page.page}.`, { page: page.page });
      const passage = passageAround(wholeDocument.text, page.start + spot.from, page.start + spot.to);
      return result("toCheck", `${isnt("at")} at characters ${passage.start}–${passage.end}.`, {
        charStart: passage.start,
        charEnd: passage.end,
      });
    }
    return missing(wholeDocument.text);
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
          const cited = citedBy(fields);
          // From an Analyst note, `path` starts at the research folder: the calc is in the same Dossier.
          if (cited.kind === "calc") return checkCalc(researchPathOf(placeOf(path).dossierId, cited.ref), next);
          if (cited.kind === "judgement") return undefined; // the analyst's note or statement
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
    const bad = worstOf(counted.map(({ input, check }) => ({ ...check, input })));
    if (bad.state === "verified") return result("verified", `Every input checked: ${counted.map((c) => c.input).join(", ")}.`);
    const { input, ...check } = bad;
    return { ...check, detail: `${input}: ${check.detail}` };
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

  return {
    checkSource,
    // Worked out from the calc file each time, also when its sources' results are kept ones: Clients read a calc again on its time.
    checkCalc: async (ref) => {
      const checked = await checkCalc(ref, new Set());
      return checked === undefined ? undefined : { ...checked, checkedAt: at() };
    },
    compareWithCalc,
  };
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
      const cited = citedBy(fields);
      if (cited.kind === "judgement") return undefined; // Analyst notes and statements cite judgement: not checked.
      const calc = cited.kind === "calc" ? cited.ref : undefined;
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
      const marks = markersIn(text, id, options.calcFile);
      const markers = await Promise.all(marks.map(async (m) => ({ ...(await judge(m.figures, m.values)), key: m.key })));
      const { key: _key, ...footnote } = markers.length > 0 ? worstOf(markers) : { ...(await judge([], [])), key: "" };
      return [id, { ...footnote, markers }] as const;
    }),
  );
  for (const entry of checked) if (entry !== undefined) out.set(entry[0], entry[1]);
  return out;
};
