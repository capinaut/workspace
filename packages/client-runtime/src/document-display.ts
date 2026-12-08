import type { Citation, TextOrigin } from "@capinaut/contracts";

// What the document viewer needs that isn't drawing: the URL of an opened
// citation, provider text as blocks, highlights, and labels.

/** A citation opened in the viewer: a footnote of the note or of a calc file, or a calc row (`#c3`). */
export interface ViewerTarget {
  /** The note or calc file whose footnote it is. */
  readonly path: string;
  readonly citationId: string;
  /** The figure to highlight, for a calc input's source. */
  readonly figure?: string;
  /** The note's citation this one was reached from, for ‹ n of N ›. */
  readonly from?: string;
}

/**
 * The query string for a target on a note's URL, so each opened citation has
 * its own URL: `?c=s3`, or `?c=calcs/x.md:s1&f=33,784&from=c1` for a footnote
 * of a calc file.
 */
export const viewerQuery = (target: ViewerTarget | undefined, notePath: string): string => {
  if (target === undefined) return "";
  const params = new URLSearchParams();
  params.set("c", target.path === notePath ? target.citationId : `${target.path}:${target.citationId}`);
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
  return {
    path: split ? split[1]! : notePath,
    citationId: split ? split[2]! : c,
    ...(figure !== null ? { figure } : {}),
    ...(from !== null ? { from } : {}),
  };
};

/** The note's citations with a mark, in reading order: what ‹ n of N › and J/K step through. */
export const citationsInOrder = (citations: ReadonlyArray<Citation>): Array<Citation> =>
  citations.filter((c) => c.number > 0).sort((a, b) => a.number - b.number);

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
 * What the note says where a citation's mark is: its paragraph, list item or
 * table row, as plain text with the marks and Markdown emphasis taken out.
 */
export const passageOf = (body: string, citationId: string): string | undefined => {
  const mark = `[^${citationId}]`;
  const lines = body.split(/\r?\n/);
  const at = lines.findIndex((line) => line.includes(mark) && !line.startsWith(`${mark}:`));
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
