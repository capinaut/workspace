import { codeAt, type AuthorshipRange, type Citation, type CitationHealth, type TextOrigin } from "@capinaut/contracts";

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
}

/**
 * The query string for a target on a note's URL, so each opened citation has
 * its own URL: `?c=s3&m=s3%239f2c…` (one marker of s3, by its key), or
 * `?c=calcs/x.md:s1&f=33,784&from=c1` for a footnote of a calc file.
 */
export const viewerQuery = (target: ViewerTarget | undefined, notePath: string): string => {
  if (target === undefined) return "";
  const params = new URLSearchParams();
  params.set("c", target.path === notePath ? target.citationId : `${target.path}:${target.citationId}`);
  if (target.marker !== undefined) params.set("m", target.marker);
  if (target.figure !== undefined) params.set("f", target.figure);
  if (target.from !== undefined) params.set("from", target.from);
  return `?${params.toString()}`;
};

export const parseViewerQuery = (search: string, notePath: string): ViewerTarget | undefined => {
  const params = new URLSearchParams(search);
  const c = params.get("c");
  if (c === null || c === "") return undefined;
  const split = /^((?:notes|calcs)\/[^:]+\.md):(.+)$/.exec(c);
  const figure = params.get("f");
  const from = params.get("from");
  const marker = params.get("m");
  return {
    path: split ? split[1]! : notePath,
    citationId: split ? split[2]! : c,
    ...(marker !== null ? { marker } : {}),
    ...(figure !== null ? { figure } : {}),
    ...(from !== null ? { from } : {}),
  };
};

/** A marker `[^id]` in a note's text. */
export interface MarkInText {
  readonly citation: Citation;
  /** Where its `[^id]` starts in the note's text (`MarkerHealth.at`). */
  readonly at: number;
  /** Which reference to its footnote it is, from 0: the n-th `[^id]` in the text. */
  readonly ordinal: number;
  /** Its key (`MarkerHealth.key`), which the viewer opens it by. */
  readonly key?: string;
  /** Its own health; a citation of the analyst's own note has none. */
  readonly health?: CitationHealth;
}

const markPattern = /\[\^([A-Za-z0-9][A-Za-z0-9_-]*)\]/g;
const definitionLine = /^\[\^[A-Za-z0-9][A-Za-z0-9_-]*\]:/;

/**
 * The note's markers in reading order, each with its own health: what
 * ‹ n of N › and J/K step through. Footnote definitions, and marks in code,
 * aren't markers.
 */
export const marksInOrder = (text: string, citations: ReadonlyArray<Citation>): Array<MarkInText> => {
  const byId = new Map(citations.map((c) => [c.id, c]));
  const inCode = codeAt(text);
  const seen = new Map<string, number>();
  const marks: Array<MarkInText> = [];
  let lineStart = 0;
  for (const line of text.split("\n")) {
    const start = lineStart;
    lineStart += line.length + 1;
    if (definitionLine.test(line)) continue;
    for (const match of line.matchAll(markPattern)) {
      const citation = byId.get(match[1]!);
      const at = start + match.index;
      // A mark in code isn't a reference, as the renderer has it.
      if (citation === undefined || inCode(at)) continue;
      const ordinal = seen.get(citation.id) ?? 0;
      seen.set(citation.id, ordinal + 1);
      const own = citation.markers?.find((m) => m.at === at);
      const health = own?.health ?? citation.health;
      marks.push({ citation, at, ordinal, ...(own ? { key: own.key } : {}), ...(health ? { health } : {}) });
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

/** The mark J (1) or K (-1) goes to from the opened one at `index`, wrapping; from none, the first or the last. */
export const stepFrom = (length: number, index: number, delta: 1 | -1): number =>
  index < 0 ? (delta > 0 ? 0 : length - 1) : (index + delta + length) % length;

/**
 * The marks with the purple dot: the analyst fixed their source
 * (docs/ui/slice-2.md#5-fix-a-flagged-citation). Its `[^id]` was swapped by the
 * analyst, or its footnote's definition (and continuation lines) has text the
 * analyst wrote. By `MarkInText.at`. A calc mark whose calc file's source was
 * fixed has none: the note didn't change, the calc file's History shows it.
 */
export const analystMarks = (
  text: string,
  authorship: ReadonlyArray<AuthorshipRange>,
  order: ReadonlyArray<MarkInText>,
): ReadonlySet<number> => {
  const analyst = authorship.filter((r) => r.author._tag === "Analyst");
  const touched = (from: number, to: number) => analyst.some((r) => r.from < to && r.to > from);
  const definitions = definitionSpans(text);
  const dotted = new Set<number>();
  for (const mark of order) {
    const span = definitions.get(mark.citation.id);
    if (touched(mark.at, mark.at + mark.citation.id.length + 3) || (span !== undefined && touched(span[0], span[1]))) dotted.add(mark.at);
  }
  return dotted;
};

/** Each footnote definition's span in the text, its 4-space continuation lines included. */
const definitionSpans = (text: string): Map<string, readonly [number, number]> => {
  const spans = new Map<string, readonly [number, number]>();
  let open: { id: string; from: number } | undefined;
  let lineStart = 0;
  for (const line of text.split("\n")) {
    const start = lineStart;
    lineStart += line.length + 1;
    const id = /^\[\^([A-Za-z0-9][A-Za-z0-9_-]*)\]:/.exec(line)?.[1];
    if (id !== undefined) open = { id, from: start };
    else if (open === undefined || !line.startsWith("    ")) {
      open = undefined;
      continue;
    }
    spans.set(open.id, [open.from, start + line.length]);
  }
  return spans;
};

/** The flagged markers in reading order, for Review flagged: one failing figure flags only its own marker. */
export const flaggedInOrder = (marks: ReadonlyArray<MarkInText>): Array<MarkInText> =>
  marks.filter((m) => m.health?.state === "toCheck" || m.health?.state === "broken");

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
