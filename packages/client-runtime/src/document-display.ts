import { calcRefOf, calcRows, codeAt, footnoteDefinitions, restingOn, type AuthorshipRange, type Citation, type CitationHealth, type TextOrigin } from "@capinaut/contracts";
import { bodyStartOf } from "./note-editing.ts";
import { parseRange, rangeParam, type TextRange } from "./text-range.ts";

// What the document viewer needs that isn't drawing: the URL of an opened
// citation, provider text as blocks, highlights, and labels.

/** A citation opened in the viewer: a footnote of the note or of a calc file, or a calc row (`#c3`). */
export interface ViewerTarget {
  /** The note or calc file whose footnote it is. */
  readonly path: string;
  readonly citationId: string;
  /** The figure to highlight, for a calc input's source. */
  readonly figure?: string;
  /** The marker opened, by its key (`MarkerHealth.key`), which edits elsewhere in the note don't change. */
  readonly marker?: string;
  /** The note's citation this one was reached from, for ‹ n of N ›. */
  readonly from?: string;
  /** The key of the note's mark it was reached from (`from`'s `marker`): a footnote cited more than once. */
  readonly fromMarker?: string;
  /**
   * Opened by Navigate to source: the selection of the note it follows (offsets into its text), so the
   * panel lists the selection's other citations above it (`sourceOfSelection`).
   */
  readonly selection?: TextRange;
}

/**
 * The query string for a target on a note's URL, so each opened citation has
 * its own URL: `?c=s3&m=s3%239f2c…` (one marker of s3, by its key), or
 * `?c=calcs/x.md:s1&f=33,784&from=c1&fm=c1%235d1e…` for a footnote of a calc file.
 */
export const viewerQuery = (target: ViewerTarget | undefined, notePath: string): string => {
  if (target === undefined) return "";
  const params = new URLSearchParams();
  params.set("c", target.path === notePath ? target.citationId : `${target.path}:${target.citationId}`);
  if (target.marker !== undefined) params.set("m", target.marker);
  if (target.figure !== undefined) params.set("f", target.figure);
  if (target.from !== undefined) params.set("from", target.from);
  if (target.fromMarker !== undefined) params.set("fm", target.fromMarker);
  if (target.selection !== undefined) params.set("sel", rangeParam(target.selection));
  return `?${params.toString()}`;
};

export const parseViewerQuery = (search: string, notePath: string): ViewerTarget | undefined => {
  const params = new URLSearchParams(search);
  const c = params.get("c");
  if (c === null || c === "") return undefined;
  const split = /^((?:dossiers\/[^/:]+\/)?(?:notes|calcs)\/[^:]+\.md):(.+)$/.exec(c);
  const figure = params.get("f");
  const from = params.get("from");
  const marker = params.get("m");
  const fromMarker = params.get("fm");
  const selection = parseRange(params.get("sel"));
  return {
    path: split ? split[1]! : notePath,
    citationId: split ? split[2]! : c,
    ...(marker !== null ? { marker } : {}),
    ...(figure !== null ? { figure } : {}),
    ...(from !== null ? { from } : {}),
    ...(fromMarker !== null ? { fromMarker } : {}),
    ...(selection !== undefined ? { selection } : {}),
  };
};

/**
 * The note's mark a target is, or was reached from through a calc file: its
 * footnote, and its key when it was opened by one. Undefined for a target
 * that isn't the note's and wasn't reached from it.
 */
export const openedFrom = (target: ViewerTarget, notePath: string): { readonly citationId: string; readonly key?: string } | undefined => {
  if (target.from !== undefined) return { citationId: target.from, ...(target.fromMarker !== undefined ? { key: target.fromMarker } : {}) };
  if (target.path !== notePath) return undefined;
  return { citationId: target.citationId, ...(target.marker !== undefined ? { key: target.marker } : {}) };
};

/** What a citation opened from `target`'s view (a calc's input or row) was reached from: `target`'s own, else `target`. */
export const reachedFrom = (target: ViewerTarget): Pick<ViewerTarget, "from" | "fromMarker"> =>
  target.from !== undefined
    ? { from: target.from, ...(target.fromMarker !== undefined ? { fromMarker: target.fromMarker } : {}) }
    : { from: target.citationId, ...(target.marker !== undefined ? { fromMarker: target.marker } : {}) };

/**
 * Whether the opened target is a footnote of the note itself, not one reached
 * through it (a calc file's footnote, or a calc row `#c2`): the viewer's
 * banner fixes only the note's own.
 */
export const ownFootnote = (target: ViewerTarget, notePath: string): boolean => target.path === notePath && !target.citationId.startsWith("#");

/** A marker `[^id]` in a note's text. */
export interface MarkInText {
  readonly citation: Citation;
  /** Where its `[^id]` starts in the note's text (`MarkerHealth.at`); for a Thesis field's, its label in `cites`. */
  readonly at: number;
  /** Which reference to its footnote it is, from 0: the n-th `[^id]` in the text. A Thesis field's has no place in that count: -1. */
  readonly ordinal: number;
  /** Its key (`MarkerHealth.key`), which the viewer opens it by. */
  readonly key?: string;
  /** Its own health; a citation of the analyst's own note has none. */
  readonly health?: CitationHealth;
  /** The text it vouches for (`MarkerHealth.stretch`); none from a Host that doesn't send it. */
  readonly stretch?: TextRange;
}

/** A citation mark `[^id]` in a note's text; the id is its group. */
export const markPattern = /\[\^([A-Za-z0-9][A-Za-z0-9_-]*)\]/g;
/** A footnote definition line, `[^label]: …`. */
export const definitionLine = /^\[\^[A-Za-z0-9][A-Za-z0-9_-]*\]:/;

/**
 * The note's markers in reading order, each with its own health: what
 * ‹ n of N › and J/K step through. Footnote definitions, the front matter,
 * and marks in code, aren't markers.
 */
export const marksInOrder = (text: string, citations: ReadonlyArray<Citation>): Array<MarkInText> => {
  const byId = new Map(citations.map((c) => [c.id, c]));
  const inCode = codeAt(text);
  const bodyStart = bodyStartOf(text);
  const seen = new Map<string, number>();
  const marks: Array<MarkInText> = [];
  let lineStart = 0;
  for (const line of text.split("\n")) {
    const start = lineStart;
    lineStart += line.length + 1;
    if (start < bodyStart || definitionLine.test(line)) continue;
    for (const match of line.matchAll(markPattern)) {
      const citation = byId.get(match[1]!);
      const at = start + match.index;
      // A mark in code isn't a reference, as the renderer has it.
      if (citation === undefined || inCode(at)) continue;
      const ordinal = seen.get(citation.id) ?? 0;
      seen.set(citation.id, ordinal + 1);
      const own = citation.markers?.find((m) => m.at === at);
      const health = own?.health ?? citation.health;
      marks.push({ citation, at, ordinal, ...(own ? { key: own.key } : {}), ...(health ? { health } : {}), ...(own?.stretch ? { stretch: own.stretch } : {}) });
    }
  }
  return marks;
};

/**
 * Where the opened mark is in `order`: the one with its key, or the footnote's
 * first mark when it was opened without one (a calc file's citation). -1 when
 * it isn't in the order.
 */
export const openedIndex = (order: ReadonlyArray<MarkInText>, citationId: string, key: string | undefined): number =>
  order.findIndex((m) => m.citation.id === citationId && (key === undefined || m.key === key));

/**
 * The health the viewer shows for the opened footnote `citation`: the opened
 * mark's own, by its key. A key no mark has now (its passage changed since it
 * was opened) is checking, as the Host reads it, for a footnote health counts;
 * the footnote's other marks aren't its own. Opened with no key (from Sources),
 * the footnote's own.
 */
export const openedHealth = (order: ReadonlyArray<MarkInText>, citation: Citation, key: string | undefined): CitationHealth | undefined => {
  if (key === undefined) return citation.health;
  const mark = order[openedIndex(order, citation.id, key)];
  if (mark !== undefined) return mark.health;
  return citation.health === undefined ? undefined : { state: "checking" };
};

/**
 * What the viewer reads the opened citation again on (Viewer.tsx's stamp):
 * its health as shown, and its source block. Not when a document citation
 * was checked: each autosave checks the note again, and reading again resets
 * the viewer. A calc's is: its inputs and result can change while its health
 * reads the same, and its view holds no selection to lose.
 */
export const viewStamp = (citation: Citation | undefined): string => {
  if (citation === undefined) return "";
  if (citation.kind === "calc") return JSON.stringify([citation.text, citation.health ?? {}]);
  const { checkedAt: _checkedAt, ...shown } = citation.health ?? {};
  return JSON.stringify([citation.text, shown]);
};

/** The mark J (1) or K (-1) goes to from the opened one at `index`, wrapping; from none, the first or the last. */
export const stepFrom = (length: number, index: number, delta: 1 | -1): number =>
  index < 0 ? (delta > 0 ? 0 : length - 1) : (index + delta + length) % length;

/** Whether the analyst wrote any of a text's `from`–`to`: the purple dot's test. */
const analystWrote = (authorship: ReadonlyArray<AuthorshipRange>) => {
  const analyst = authorship.filter((r) => r.author._tag === "Analyst");
  return (from: number, to: number) => analyst.some((r) => r.from < to && r.to > from);
};

/** Each footnote definition's span (with its continuation lines), by label. */
const definitionSpans = (text: string) => new Map(footnoteDefinitions(text).map((d) => [d.label, [d.from, d.to] as const]));

/** A `calc=calcs/x.md#c5` source: the calc file and the row. */
const calcSource = (citation: Citation) => {
  const ref = /^(.+)#([^#]+)$/.exec(citation.kind === "calc" ? (calcRefOf((key) => citation.fields[key]) ?? "") : "");
  return ref ? { path: ref[1]!, id: ref[2]! } : undefined;
};

/** The calc files a note's calc marks cite, in order: what the purple dot needs read besides the note. */
export const citedCalcFiles = (citations: ReadonlyArray<Citation>): Array<string> => [
  ...new Set(citations.flatMap((c) => calcSource(c)?.path ?? [])),
];

/** What the analyst fixed in a calc file (docs/ui/slice-2.md#5-fix-a-flagged-citation): a fix there changes no note. */
export interface CalcFixes {
  /** By input row, the labels of its sources the analyst fixed: its `[^id]` swapped, or the footnote's text theirs. */
  readonly sources: ReadonlyMap<string, ReadonlySet<string>>;
  /** Those inputs, and every calc resting on one of them, directly or through other calcs. */
  readonly rows: ReadonlySet<string>;
}

/** A calc file's inputs whose source the analyst fixed, and the calcs on them, from its text and authorship. */
export const calcFixes = (text: string, authorship: ReadonlyArray<AuthorshipRange>): CalcFixes => {
  const wrote = analystWrote(authorship);
  const definitions = definitionSpans(text);
  const sources = new Map<string, Set<string>>();
  const rows = calcRows(text);
  for (const row of rows) {
    const span = row.spans[5];
    if (row.kind !== "input" || span === undefined) continue;
    for (const mark of text.slice(span[0], span[1]).matchAll(markPattern)) {
      const at = span[0] + mark.index;
      const definition = definitions.get(mark[1]!);
      if (!wrote(at, at + mark[0].length) && !(definition !== undefined && wrote(definition[0], definition[1]))) continue;
      sources.set(row.id, (sources.get(row.id) ?? new Set()).add(mark[1]!));
    }
  }
  return { sources, rows: restingOn(rows, sources.keys()) };
};

/**
 * The marks with the purple dot (docs/ui/slice-2.md#5-fix-a-flagged-citation),
 * by `MarkInText.at`. Its `[^id]` or its footnote's definition (continuation
 * lines included) has text the analyst wrote: a fix's marker swap, a footnote
 * changed in place or added. Purple is the analyst's colour throughout (their
 * passages, their versions), so a mark they typed themselves, or any mark of
 * a note they wrote, has the dot too: it reads "your source", which a fix is
 * one case of. A calc mark has it when its calc rests on an input whose source
 * the analyst fixed in its calc file (`calcFiles`, by path; see `calcFixes`):
 * that fix changes the calc file, not the note.
 */
export const analystMarks = (
  text: string,
  authorship: ReadonlyArray<AuthorshipRange>,
  order: ReadonlyArray<MarkInText>,
  calcFiles: ReadonlyMap<string, CalcFixes> = new Map(),
): ReadonlySet<number> => {
  const wrote = analystWrote(authorship);
  const definitions = definitionSpans(text);
  const dotted = new Set<number>();
  for (const mark of order) {
    const span = definitions.get(mark.citation.id);
    const calc = calcSource(mark.citation);
    if (
      // A Thesis field's mark is the bare label.
      wrote(mark.at, mark.at + mark.citation.id.length + (text.startsWith("[^", mark.at) ? 3 : 0)) ||
      (span !== undefined && wrote(span[0], span[1])) ||
      (calc !== undefined && calcFiles.get(calc.path)?.rows.has(calc.id) === true)
    )
      dotted.add(mark.at);
  }
  return dotted;
};

/** The flagged markers in reading order, for Review flagged: one failing figure flags only its own marker. */
export const flaggedInOrder = (marks: ReadonlyArray<MarkInText>): Array<MarkInText> =>
  marks.filter((m) => m.health?.state === "toCheck" || m.health?.state === "broken");

/**
 * Review flagged's next: the first flagged marker after the opened one in `order`, wrapping; never the
 * opened one itself. By its place in the order: a Thesis's page shows fields in another order than its file.
 */
export const nextFlagged = (order: ReadonlyArray<MarkInText>, opened: MarkInText | undefined): MarkInText | undefined => {
  const index = opened === undefined ? -1 : order.findIndex((m) => m.at === opened.at);
  return flaggedInOrder([...order.slice(index + 1), ...order.slice(0, Math.max(0, index))])[0];
};

export type DocumentBlock =
  | { readonly kind: "line"; readonly text: string }
  | { readonly kind: "heading"; readonly text: string }
  | { readonly kind: "table"; readonly rows: ReadonlyArray<ReadonlyArray<string>> };

const tableLine = /^\s*\|.*\|\s*$/;
const separatorLine = /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$/;

/**
 * Provider text as blocks. Text extracted from PDFs comes as short lines
 * padded with blank ones: each line is kept, blank ones dropped. Markdown
 * tables become tables; the provider's own `## Page n` headings are dropped,
 * since the viewer labels pages itself.
 */
export const documentBlocks = (text: string): Array<DocumentBlock> => {
  const blocks: Array<DocumentBlock> = [];
  let table: Array<Array<string>> | undefined;
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.replace(/\s+$/, "");
    if (tableLine.test(line)) {
      if (separatorLine.test(line)) continue;
      table ??= [];
      table.push(line.trim().replace(/^\||\|$/g, "").split("|").map((cell) => cell.trim()));
      continue;
    }
    if (table !== undefined) {
      blocks.push({ kind: "table", rows: table });
      table = undefined;
    }
    if (line.trim() === "" || /^#{1,6}\s*Page\s+\d+\s*$/i.test(line.trim())) continue;
    const heading = /^#{1,6}\s+(.+)$/.exec(line.trim());
    blocks.push(heading ? { kind: "heading", text: heading[1]! } : { kind: "line", text: line.trim() });
  }
  if (table !== undefined) blocks.push({ kind: "table", rows: table });
  return blocks;
};

/** A text cut into runs, the highlighted strings marked; longer highlights win. */
export const highlightRuns = (text: string, highlights: ReadonlyArray<string>): Array<{ text: string; hit: boolean }> => {
  const needles = [...new Set(highlights)].filter((h) => h !== "").sort((a, b) => b.length - a.length);
  if (needles.length === 0) return [{ text, hit: false }];
  const escaped = needles.map((n) => n.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
  // A number matches only as a whole number, never inside a longer one.
  const pattern = new RegExp(escaped.map((e, i) => (/^[\d.,\s]+$/.test(needles[i]!) ? `(?<![\\d.,])${e}(?![\\d])` : e)).join("|"), "g");
  const runs: Array<{ text: string; hit: boolean }> = [];
  let last = 0;
  for (const match of text.matchAll(pattern)) {
    if (match.index > last) runs.push({ text: text.slice(last, match.index), hit: false });
    runs.push({ text: match[0], hit: true });
    last = match.index + match[0].length;
  }
  if (last < text.length) runs.push({ text: text.slice(last), hit: false });
  return runs;
};

const languageNames = new Map([
  ["bg", "Bulgarian"],
  ["cs", "Czech"],
  ["de", "German"],
  ["en", "English"],
  ["hr", "Croatian"],
  ["hu", "Hungarian"],
  ["lt", "Lithuanian"],
  ["lv", "Latvian"],
  ["et", "Estonian"],
  ["pl", "Polish"],
  ["ro", "Romanian"],
  ["ru", "Russian"],
  ["sk", "Slovak"],
  ["sl", "Slovenian"],
  ["sr", "Serbian"],
  ["tr", "Turkish"],
  ["uk", "Ukrainian"],
]);

/** `BG` → Bulgarian; an unknown code as it is. */
export const languageName = (code: string | undefined) =>
  code === undefined ? undefined : (languageNames.get(code.toLowerCase().slice(0, 2)) ?? code);

/** "as filed", "extracted · tabula", "translated · machine (CEEWire), Polish → English". */
export const originLabel = (origin: TextOrigin | undefined): string | undefined => {
  if (origin === undefined) return undefined;
  const kind = origin.kind.replace(/_/g, " ");
  const how = origin.method ? ` · ${origin.method}` : "";
  const languages =
    origin.fromLanguage && origin.toLanguage ? `, ${languageName(origin.fromLanguage)} → ${languageName(origin.toLanguage)}` : "";
  return `${kind}${how}${languages}`;
};

/**
 * What the note says where a citation's mark is (its `ordinal`-th, from 0):
 * its paragraph, list item or table row, as plain text with the marks and
 * Markdown emphasis taken out.
 */
export const passageOf = (body: string, citationId: string, ordinal = 0): string | undefined => {
  const mark = `[^${citationId}]`;
  const inCode = codeAt(body);
  const raw = body.split("\n");
  const lines = raw.map((line) => line.replace(/\r$/, ""));
  let before = 0;
  let lineStart = 0;
  const at = raw.findIndex((line) => {
    const start = lineStart;
    lineStart += line.length + 1;
    if (line.startsWith(`${mark}:`)) return false;
    // A mark in code isn't a reference, as the renderer has it.
    for (let i = line.indexOf(mark); i >= 0; i = line.indexOf(mark, i + mark.length)) if (!inCode(start + i)) before += 1;
    return before > ordinal;
  });
  if (at < 0) return undefined;
  const plain = (text: string) =>
    text
      .replace(/\[\^[^\]]+\]/g, "")
      .replace(/\*\*|__|(?<!\w)[*_](?!\s)|(?<!\s)[*_](?!\w)|`/g, "")
      .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
      .replace(/\s+/g, " ")
      .trim();
  const line = lines[at]!;
  // A table row: its cells, separated.
  if (/^\s*\|/.test(line)) return plain(line.trim().replace(/^\||\|$/g, "").split("|").map((c) => c.trim()).filter(Boolean).join(" · "));
  // A list item is its own passage; a paragraph runs between blank lines.
  if (/^\s*([-*+]|\d+[.)])\s/.test(line)) return plain(line.replace(/^\s*([-*+]|\d+[.)])\s+/, ""));
  let start = at;
  while (start > 0 && lines[start - 1]!.trim() !== "" && !/^\s*([-*+]|\d+[.)]|#|\|)/.test(lines[start - 1]!)) start--;
  let end = at;
  while (end + 1 < lines.length && lines[end + 1]!.trim() !== "" && !/^\s*([-*+]|\d+[.)]|#|\|)/.test(lines[end + 1]!)) end++;
  return plain(lines.slice(start, end + 1).join(" ").replace(/^#+\s+/, ""));
};
