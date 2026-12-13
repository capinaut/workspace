import type { AuthorshipRange } from "@capinaut/contracts";

// Analyst markers (harness-pack FORMAT.md §4): on disk, the analyst's text in
// a note is wrapped in `<!-- analyst <date> -->…<!-- /analyst -->`, so a
// harness reading the file knows which passages are the analyst's. The
// markers are written from version history each time the Host writes the
// file and stripped each time it reads it: the store's text never holds
// them, so a marker a harness writes, moves or deletes changes nothing.
//
// In the body they wrap passages inline, never nested, and never inside a
// citation mark, link or code span (a mark inside a passage belongs to it).
// A footnote definition, and a fenced block, is wrapped whole, with the
// markers on their own lines. In a table, markers go inside cells, and never
// on the row under the header, so the table stays a table. A marker never
// starts a line of text, where other Markdown readers would take the line
// for HTML: at a paragraph's start it has a line of its own, and further in,
// it ends the line before.

const OPEN = (date: string) => `<!-- analyst ${date} -->`;
const CLOSE = "<!-- /analyst -->";

const definitionLine = /^\[\^[A-Za-z0-9][A-Za-z0-9_-]*\]:/;
const continuationLine = /^ {4}\S/;
const fenceLine = /^ {0,3}(`{3,}|~{3,})/;
/** Spans a marker mustn't split: citation marks, links and images, code spans, autolinks. */
const atomic = /\[\^[A-Za-z0-9][A-Za-z0-9_-]*\]|!?\[[^\]\n]*\]\([^)\n]*\)|`[^`\n]+`|<[A-Za-z][A-Za-z0-9+.-]*:[^>\s]*>/g;
const tableRow = /^[ \t]*\|/;
const delimiterRow = /^[ \t]*\|?[ \t]*:?-+:?[ \t]*(?:\|[ \t]*:?-+:?[ \t]*)*\|?[ \t]*$/;
const heading = /^ {0,3}#{1,6}(?:[ \t]|$)/;
/** A thematic break, or a setext heading's underline. */
const thematicOrUnderline = /^ {0,3}(?:(?:[-*_][ \t]*){3,}|=+[ \t]*|-+[ \t]*)$/;
const indentedCode = /^(?: {4}|\t)/;
const linkDefinition = /^ {0,3}\[[^\]]+\]:/;
/** A line that starts a block of its own, and so ends a table. */
const startsBlock = /^ {0,3}(?:#{1,6}(?:[ \t]|$)|>|[-*+][ \t]|\d{1,9}[.)][ \t]|`{3,}|~{3,}|<)/;
/** Blank, or blank but for quote marks. */
const blankLine = /^[ \t>]*$/;
/** How much of a line's end is a hard break: two spaces or more, or an unescaped backslash. */
const hardBreak = (text: string) => {
  const spaces = /[ \t]{2,}$/.exec(text)?.[0].length;
  if (spaces !== undefined) return spaces;
  const slashes = /\\+$/.exec(text)?.[0].length ?? 0;
  return slashes % 2;
};
/** What starts a line's block (heading, quote, list item, table row); an opening marker goes after it. */
const blockPrefix = /^(?:[ \t]*(?:#{1,6}[ \t]+|>[ \t]?|[-*+][ \t]+(?:\[[ xX]\][ \t]+)?|\d{1,9}[.)][ \t]+|\|[ \t]*))*[ \t]*/;

interface Insert {
  readonly at: number;
  readonly text: string;
  /** Closing markers go before opening ones at the same offset. */
  readonly closing: boolean;
}

interface Line {
  readonly start: number;
  /** After the line's newline, or the end of the text. */
  readonly end: number;
  /** Without its line ending (`\n` or `\r\n`). */
  readonly text: string;
}

const linesOf = (text: string, from: number): Array<Line> => {
  const lines: Array<Line> = [];
  let start = from;
  while (start < text.length) {
    const newline = text.indexOf("\n", start);
    const end = newline < 0 ? text.length : newline + 1;
    const stop = newline < 0 ? text.length : newline;
    lines.push({ start, end, text: text.slice(start, stop > start && text[stop - 1] === "\r" ? stop - 1 : stop) });
    start = end;
  }
  return lines;
};

/** Footnote definitions (with their continuation lines) and fenced blocks: wrapped whole. */
const wholeBlocks = (lines: ReadonlyArray<Line>): Array<{ start: number; end: number }> => {
  const blocks: Array<{ start: number; end: number }> = [];
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    if (definitionLine.test(line.text)) {
      let j = i;
      while (j + 1 < lines.length && continuationLine.test(lines[j + 1]!.text)) j++;
      blocks.push({ start: line.start, end: lines[j]!.end });
      i = j;
      continue;
    }
    const fence = fenceLine.exec(line.text);
    if (fence) {
      const mark = fence[1]!;
      let j = i + 1;
      while (j < lines.length && !new RegExp(`^ {0,3}${mark[0] === "`" ? "`" : "~"}{${mark.length},}\\s*$`).test(lines[j]!.text)) j++;
      const last = Math.min(j, lines.length - 1);
      blocks.push({ start: line.start, end: lines[last]!.end });
      i = last;
    }
  }
  return blocks;
};

/**
 * The note's text with the analyst's passages marked. `authorship` covers
 * `text`; nothing before `bodyStart` (the front matter) is marked.
 */
export const renderMarkers = (text: string, authorship: ReadonlyArray<AuthorshipRange>, bodyStart = 0): string => {
  // The date of the analyst change that wrote each character, or undefined.
  const dates: Array<string | undefined> = new Array(text.length).fill(undefined);
  let any = false;
  for (const range of authorship) {
    if (range.author._tag !== "Analyst") continue;
    for (let i = Math.max(range.from, bodyStart); i < Math.min(range.to, text.length); i++) {
      dates[i] = range.at.slice(0, 10);
      any = true;
    }
  }
  if (!any) return text;
  const latest = (from: number, to: number) => {
    let date: string | undefined;
    for (let i = from; i < to; i++) if (dates[i] !== undefined && (date === undefined || dates[i]! > date)) date = dates[i];
    return date;
  };

  const inserts: Array<Insert> = [];
  const lines = linesOf(text, bodyStart);
  // Marker lines end as the file's lines do.
  const eol = text.includes("\r\n") ? "\r\n" : "\n";
  const covered: Array<boolean> = new Array(text.length).fill(false);

  // Whole blocks: one pair of own-line markers around each run of adjacent analyst blocks.
  let open: { start: number; end: number; date: string } | undefined;
  const closeBlock = () => {
    if (open === undefined) return;
    inserts.push({ at: open.start, text: `${OPEN(open.date)}${eol}`, closing: false });
    inserts.push(
      text[open.end - 1] === "\n"
        ? { at: open.end, text: `${CLOSE}${eol}`, closing: true }
        : { at: open.end, text: `${eol}${CLOSE}`, closing: true },
    );
    open = undefined;
  };
  for (const block of wholeBlocks(lines)) {
    for (let i = block.start; i < block.end; i++) covered[i] = true;
    const date = latest(block.start, block.end);
    if (date === undefined) {
      closeBlock();
      continue;
    }
    if (open !== undefined && open.end === block.start) {
      open = { start: open.start, end: block.end, date: date > open.date ? date : open.date };
    } else {
      closeBlock();
      open = { ...block, date };
    }
  }
  closeBlock();

  // Table rows: those starting with a pipe, and a GFM table's header, delimiter and rows without one.
  const tables = new Set<number>();
  lines.forEach((line, i) => {
    if (tableRow.test(line.text)) tables.add(i);
    if (i === 0 || !line.text.includes("|") || !delimiterRow.test(line.text) || !lines[i - 1]!.text.includes("|")) return;
    tables.add(i - 1);
    // A GFM table goes on until a blank line or another block's start, pipes or not.
    for (let j = i; j < lines.length && !blankLine.test(lines[j]!.text) && (j === i || !startsBlock.test(lines[j]!.text)); j++) tables.add(j);
  });

  /** Whether a line's text runs on into the next line's: not blank, and not a block of its own. */
  const runsOn = (line: Line, index: number) =>
    !blankLine.test(line.text) &&
    !linkDefinition.test(line.text) &&
    !covered[line.start] &&
    !tables.has(index) &&
    !heading.test(line.text) &&
    !fenceLine.test(line.text) &&
    !thematicOrUnderline.test(line.text) &&
    !indentedCode.test(line.text);
  const lastClose = new Map<number, number>();

  // Inline passages: per line, so a marker never spans a block boundary.
  for (const [index, line] of lines.entries()) {
    const table = tables.has(index);
    if (table && delimiterRow.test(line.text)) continue;
    // A thematic break, a setext underline or a link definition with a marker on it is
    // neither: it goes unmarked (version history still has who wrote it).
    if (!table && (thematicOrUnderline.test(line.text) || linkDefinition.test(line.text))) continue;
    const lineEnd = line.start + line.text.length;
    const spans = [...line.text.matchAll(atomic)].map((m) => ({ from: line.start + m.index, to: line.start + m.index + m[0].length }));
    const prefixEnd = line.start + (blockPrefix.exec(line.text)?.[0].length ?? 0);
    // In a table row, a passage stops at each cell's pipe.
    const pipe = (i: number) => table && text[i] === "|" && text[i - 1] !== "\\" && !spans.some((span) => span.from < i && i < span.to);
    const segments: Array<{ from: number; to: number }> = [];
    for (let i = line.start; i < lineEnd; ) {
      if (covered[i] || dates[i] === undefined || pipe(i)) {
        i++;
        continue;
      }
      let j = i;
      while (j < lineEnd && !covered[j] && dates[j] !== undefined && !pipe(j)) j++;
      let from = i;
      let to = j;
      for (const span of spans) {
        if (span.from < from && from < span.to) from = span.from;
        if (span.from < to && to < span.to) to = span.to;
      }
      from = Math.max(from, prefixEnd);
      if (table) {
        while (from < to && /\s/.test(text[from]!)) from++;
        while (to > from && /\s/.test(text[to - 1]!)) to--;
      } else if (to === lineEnd) {
        // A closing marker goes before the line's hard break, which must end the line.
        to -= hardBreak(text.slice(from, to));
      }
      // No marker goes after a backslash, which would escape its `<`.
      const escapes = (at: number) => /(?:^|[^\\])(?:\\\\)*\\$/.test(text.slice(line.start, at));
      if (escapes(from)) from--;
      if (escapes(to)) to--;
      if (from < to && text.slice(from, to).trim() !== "") {
        const last = segments.at(-1);
        if (last !== undefined && from <= last.to) last.to = Math.max(last.to, to);
        else segments.push({ from, to });
      }
      i = j;
    }
    for (const segment of segments) {
      const opening = OPEN(latest(segment.from, segment.to)!);
      if (table) {
        // A row of a table without outer pipes can't start with a marker, nor follow a marker
        // line, and stay a table: its first cell goes unmarked (version history still has it).
        if (segment.from === line.start) continue;
        inserts.push({ at: segment.from, text: opening, closing: false });
      } else if (segment.from > prefixEnd || heading.test(line.text)) {
        inserts.push({ at: segment.from, text: opening, closing: false });
      } else {
        // Text starting with `<!--`, at a line's start or after a list or quote mark, is an
        // HTML block to other Markdown readers, and its Markdown isn't rendered. When the
        // line before goes on into this one, the marker ends it; at a block's start, the
        // marker has a line of its own.
        // A list item's or quote's line after a blank one (a loose list's next item, an item's
        // second paragraph) belongs to the same list: the marker ends the text before the blank.
        let back = index - 1;
        if (prefixEnd > line.start) while (back >= 0 && blankLine.test(lines[back]!.text)) back--;
        const before = lines[back];
        const indent = /^[ \t]*/.exec(line.text)![0];
        if (before !== undefined && runsOn(before, back)) {
          const at = Math.max(before.start + before.text.length - hardBreak(before.text), lastClose.get(back) ?? 0);
          inserts.push({ at, text: opening, closing: false });
        } else inserts.push({ at: line.start, text: `${indent}${opening}${eol}`, closing: false });
      }
      inserts.push({ at: segment.to, text: CLOSE, closing: true });
      lastClose.set(index, segment.to);
    }
  }

  inserts.sort((a, b) => a.at - b.at || Number(b.closing) - Number(a.closing));
  let out = "";
  let at = 0;
  for (const insert of inserts) {
    out += text.slice(at, insert.at) + insert.text;
    at = insert.at;
  }
  return out + text.slice(at);
};

const markerLineAtEnd = /\r?\n[ \t]*<!--\s*\/analyst\b[^>]*-->[ \t]*$/;
const markerLine = /^[ \t]*<!--\s*\/?analyst\b[^>]*-->[ \t]*(?:\r?\n|$)/gm;
const markerInline = /<!--\s*\/?analyst\b[^>]*?-->/g;

/** The text without analyst markers: what the store keeps. */
export const stripMarkers = (text: string): string =>
  text.includes("analyst") ? text.replace(markerLineAtEnd, "").replace(markerLine, "").replace(markerInline, "") : text;
