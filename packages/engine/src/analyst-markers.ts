import type { AuthorshipRange } from "@capinaut/contracts";

// Analyst markers (harness-pack FORMAT.md §4): rendered from version history on
// disk write and stripped on read, preserving Markdown block & inline structure.

const OPEN = (date: string) => `<!-- analyst ${date} -->`;
const CLOSE = "<!-- /analyst -->";
const definitionLine = /^\[\^[A-Za-z0-9][A-Za-z0-9_-]*\]:/;
const fenceLine = /^ {0,3}(`{3,}|~{3,})/;
const atomic = /\[\^[A-Za-z0-9][A-Za-z0-9_-]*\]|!?\[[^\]\n]*\]\([^)\n]*\)|`[^`\n]+`|<[A-Za-z][A-Za-z0-9+.-]*:[^>\s]*>/g;
const onlyMarks = /^\s*(?:\[\^[A-Za-z0-9][A-Za-z0-9_-]*\]\s*)+$/;
const delimiterRow = /^[ \t]*\|?[ \t]*:?-+:?[ \t]*(?:\|[ \t]*:?-+:?[ \t]*)*\|?[ \t]*$/;
const heading = /^ {0,3}#{1,6}(?:[ \t]|$)/;
const blankLine = /^[ \t>]*$/;
const skipLine = /^ {0,3}(?:(?:(?:[-*_][ \t]*){3,}|=+[ \t]*|-+[ \t]*)$|\[[^\]]+\]:)/;
const startsBlock = /^ {0,3}(?:#{1,6}(?:[ \t]|$)|>|[-*+][ \t]|\d{1,9}[.)][ \t]|`{3,}|~{3,}|<)/;
const blockPrefix = /^(?:[ \t]*(?:#{1,6}[ \t]+|>[ \t]?|[-*+][ \t]+(?:\[[ xX]\][ \t]+)?|\d{1,9}[.)][ \t]+|\|[ \t]*))*[ \t]*/;
const stopsRun = (line: string) =>
  blankLine.test(line) || heading.test(line) || fenceLine.test(line) || skipLine.test(line) || /^(?: {4}|\t)/.test(line);
const slashes = (s: string) => /\\+$/.exec(s)?.[0].length ?? 0;
const hardBreak = (s: string) => /[ \t]{2,}$/.exec(s)?.[0].length ?? slashes(s) % 2;

/** Marks analyst passages in `text` from `bodyStart` onward. */
export const renderMarkers = (text: string, authorship: ReadonlyArray<AuthorshipRange>, bodyStart = 0): string => {
  const dates: Array<string | undefined> = new Array(text.length);
  let any = false;
  for (const r of authorship) {
    if (r.author._tag !== "Analyst") continue;
    const s = Math.max(r.from, bodyStart);
    const e = Math.min(r.to, text.length);
    if (s < e) {
      dates.fill(r.at.slice(0, 10), s, e);
      any = true;
    }
  }
  if (!any) return text;

  const latest = (from: number, to: number) => {
    let date: string | undefined;
    for (let i = from; i < to; i++) if (dates[i] && (!date || dates[i]! > date)) date = dates[i];
    return date;
  };
  const lines: Array<{ start: number; end: number; text: string }> = [];
  for (let start = bodyStart; start < text.length; ) {
    const nl = text.indexOf("\n", start);
    const stop = nl < 0 ? text.length : nl;
    const end = nl < 0 ? text.length : nl + 1;
    lines.push({ start, end, text: text.slice(start, stop > start && text[stop - 1] === "\r" ? stop - 1 : stop) });
    start = end;
  }

  const eol = text.includes("\r\n") ? "\r\n" : "\n";
  const inserts: Array<{ at: number; text: string; closing: boolean }> = [];
  const add = (at: number, s: string, closing = false) => inserts.push({ at, text: s, closing });
  const wholeLines = new Set<number>();

  // Footnote definitions and fenced blocks: wrap whole, merging adjacent analyst blocks.
  let open: { start: number; end: number; date: string } | undefined;
  const closeBlock = () => {
    if (!open) return;
    add(open.start, `${OPEN(open.date)}${eol}`);
    add(open.end, text[open.end - 1] === "\n" ? `${CLOSE}${eol}` : `${eol}${CLOSE}`, true);
    open = undefined;
  };
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    const fence = fenceLine.exec(line.text)?.[1];
    let last = -1;
    if (definitionLine.test(line.text)) {
      last = i;
      while (last + 1 < lines.length && /^ {4}\S/.test(lines[last + 1]!.text)) last++;
    } else if (fence) {
      let j = i + 1;
      const closeRe = new RegExp(`^ {0,3}${fence[0]}{${fence.length},}\\s*$`);
      while (j < lines.length && !closeRe.test(lines[j]!.text)) j++;
      last = Math.min(j, lines.length - 1);
    }
    if (last < 0) continue;
    for (let k = i; k <= last; k++) wholeLines.add(k);
    const block = { start: line.start, end: lines[last]!.end };
    // A line break alone isn't the block's text: a line added after a file's last line breaks that one.
    const date = latest(block.start, lines[last]!.start + lines[last]!.text.length);
    if (!date) closeBlock();
    else if (open && open.end === block.start) open = { start: open.start, end: block.end, date: date > open.date ? date : open.date };
    else {
      closeBlock();
      open = { ...block, date };
    }
    i = last;
  }
  closeBlock();

  const tables = new Set<number>();
  lines.forEach((line, i) => {
    if (/^[ \t]*\|/.test(line.text)) tables.add(i);
    if (i === 0 || !line.text.includes("|") || !delimiterRow.test(line.text) || !lines[i - 1]!.text.includes("|")) return;
    tables.add(i - 1);
    for (let j = i; j < lines.length && !blankLine.test(lines[j]!.text) && (j === i || !startsBlock.test(lines[j]!.text)); j++) tables.add(j);
  });

  const lastClose = new Map<number, number>();
  for (const [index, line] of lines.entries()) {
    const table = tables.has(index);
    if (wholeLines.has(index) || (table ? delimiterRow.test(line.text) : skipLine.test(line.text))) continue;
    const lineEnd = line.start + line.text.length;
    const prefixEnd = line.start + (blockPrefix.exec(line.text)?.[0].length ?? 0);
    const spans = [...line.text.matchAll(atomic)].map((m) => ({ from: line.start + m.index, to: line.start + m.index + m[0].length }));
    const isPipe = (i: number) => table && text[i] === "|" && text[i - 1] !== "\\" && !spans.some((s) => s.from < i && i < s.to);
    const segments: Array<{ from: number; to: number }> = [];
    for (let i = line.start; i < lineEnd; ) {
      if (dates[i] === undefined || isPipe(i)) {
        i++;
        continue;
      }
      let j = i;
      while (j < lineEnd && dates[j] !== undefined && !isPipe(j)) j++;
      let from = i;
      let to = j;
      for (const s of spans) {
        if (s.from < from && from < s.to) from = s.from;
        if (s.from < to && to < s.to) to = s.to;
      }
      from = Math.max(from, prefixEnd);
      if (table) {
        while (from < to && /\s/.test(text[from]!)) from++;
        while (to > from && /\s/.test(text[to - 1]!)) to--;
      } else if (to === lineEnd) to -= hardBreak(text.slice(from, to));
      if (slashes(text.slice(line.start, from)) % 2) from--;
      if (slashes(text.slice(line.start, to)) % 2) to--;
      // A segment of footnote marks alone isn't marked: version history holds it (workspace#54, rule 11). Not only
      // a fix's marker swap: the file can't tell one from a mark the analyst typed, and a marker wrapped alone reads as
      // a passage of theirs. The purple dot shows the Client which marks are the analyst's (document-display analystMarks).
      if (from < to && text.slice(from, to).trim() && !onlyMarks.test(text.slice(from, to))) {
        const prev = segments.at(-1);
        if (prev && from <= prev.to) prev.to = Math.max(prev.to, to);
        else segments.push({ from, to });
      }
      i = j;
    }
    for (const seg of segments) {
      // A marker before a row's first cell would start the line (after any indent).
      if (table && !text.slice(line.start, seg.from).trim()) continue;
      const opening = OPEN(latest(seg.from, seg.to)!);
      if (table || seg.from > prefixEnd || heading.test(line.text)) add(seg.from, opening);
      else {
        // CommonMark treats `<!--` at line/list/quote start as an HTML block: attach to the previous running line or put on its own line.
        let back = index - 1;
        if (prefixEnd > line.start) while (back >= 0 && blankLine.test(lines[back]!.text)) back--;
        const before = lines[back];
        if (before && !wholeLines.has(back) && !tables.has(back) && !stopsRun(before.text)) {
          add(Math.max(before.start + before.text.length - hardBreak(before.text), lastClose.get(back) ?? 0), opening);
        } else add(line.start, `${/^[ \t]*/.exec(line.text)![0]}${opening}${eol}`);
      }
      add(seg.to, CLOSE, true);
      lastClose.set(index, seg.to);
    }
  }

  inserts.sort((a, b) => a.at - b.at || Number(b.closing) - Number(a.closing));
  let out = "";
  let at = 0;
  for (const ins of inserts) {
    out += text.slice(at, ins.at) + ins.text;
    at = ins.at;
  }
  return out + text.slice(at);
};

/** Removes analyst markers so the store always keeps clean text. */
export const stripMarkers = (text: string): string =>
  text.includes("analyst")
    ? text
        .replace(/\r?\n[ \t]*<!--\s*\/analyst\b[^>]*-->[ \t]*$/, "")
        .replace(/^[ \t]*<!--\s*\/?analyst\b[^>]*-->[ \t]*(?:\r?\n|$)/gm, "")
        .replace(/<!--\s*\/?analyst\b[^>]*?-->/g, "")
    : text;
