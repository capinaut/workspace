/**
 * How a note's Markdown reads where it matters to both the Host and every
 * Client: a `[^id]` inside code isn't a footnote reference, as the renderer
 * (remark) doesn't make it one; a footnote definition runs over its
 * four-space continuation lines.
 */

const FENCE = /^ {0,3}(`{3,}|~{3,})/;
/** An inline code span: a run of backticks, closed by a run of the same length, within one paragraph (LF or CRLF). */
const SPAN = /(?<!`)(`+)(?!`)((?:(?!\n[ \t\r]*\n)[\s\S])*?[^`])\1(?!`)/g;

/** Whether an offset of `text` is in code: a fenced block (``` or ~~~) or an inline code span. */
export const codeAt = (text: string): ((offset: number) => boolean) => {
  const ranges: Array<readonly [number, number]> = [];
  // Fenced blocks first; a span is looked for only outside them.
  let outside = "";
  let open: { readonly char: string; readonly length: number; readonly from: number } | undefined;
  let start = 0;
  for (const line of text.split("\n")) {
    const end = start + line.length + 1;
    const fence = FENCE.exec(line);
    // A backtick fence's info string has no backtick: "```code```" is an inline span.
    const opens = fence !== null && !(fence[1]![0] === "`" && line.slice(fence[0].length).includes("`"));
    if (open === undefined && fence && opens) {
      open = { char: fence[1]![0]!, length: fence[1]!.length, from: start };
      outside += " ".repeat(line.length) + "\n";
    } else if (open !== undefined) {
      if (fence && fence[1]![0] === open.char && fence[1]!.length >= open.length && line.trim() === fence[1]) {
        ranges.push([open.from, Math.min(end, text.length)]);
        open = undefined;
      }
      outside += " ".repeat(line.length) + "\n";
    } else {
      outside += `${line}\n`;
    }
    start = end;
  }
  // A fence never closed runs to the end.
  if (open !== undefined) ranges.push([open.from, text.length]);
  for (const span of outside.matchAll(SPAN)) ranges.push([span.index, span.index + span[0].length]);
  return (offset) => ranges.some(([from, to]) => from <= offset && offset < to);
};

/** A footnote definition `[^label]: …` in a text (format v0 §4.2), with its four-space continuation lines. */
export interface FootnoteDefinition {
  readonly label: string;
  /** Start of the definition line. */
  readonly from: number;
  /** Start of the source block: after `]:` and one space. */
  readonly bodyFrom: number;
  /** End of its last line, before the line break. */
  readonly to: number;
}

const DEFINITION = /^\[\^([A-Za-z0-9][A-Za-z0-9_-]*)\]:[ \t]?/;
const CONTINUATION = /^ {4}\S/;

/** The line break a text uses, so a line put in matches the rest: CRLF if any line has one, else LF. */
export const lineBreakOf = (text: string): "\r\n" | "\n" => (text.includes("\r\n") ? "\r\n" : "\n");

/** A line of a text: where it starts and ends, without its line break (LF or CRLF). */
export interface TextLine {
  readonly start: number;
  readonly end: number;
  readonly text: string;
}

/** The lines of a text with their offsets. */
export const textLines = (text: string): Array<TextLine> => {
  const lines: Array<TextLine> = [];
  for (let start = 0; start <= text.length; ) {
    const nl = text.indexOf("\n", start);
    let end = nl < 0 ? text.length : nl;
    if (end > start && text[end - 1] === "\r") end--;
    lines.push({ start, end, text: text.slice(start, end) });
    if (nl < 0) break;
    start = nl + 1;
  }
  return lines;
};

/** Every footnote definition in a text, in order, LF or CRLF. */
export const footnoteDefinitions = (text: string): Array<FootnoteDefinition> => {
  const lines = textLines(text);
  const out: Array<FootnoteDefinition> = [];
  for (let i = 0; i < lines.length; i++) {
    const def = DEFINITION.exec(lines[i]!.text);
    if (!def) continue;
    const from = lines[i]!.start;
    while (i + 1 < lines.length && CONTINUATION.test(lines[i + 1]!.text)) i++;
    out.push({ label: def[1]!, from, bodyFrom: from + def[0].length, to: lines[i]!.end });
  }
  return out;
};

/** Applies non-overlapping changes, in the order they're in the text. */
export const applyTextChanges = (text: string, changes: ReadonlyArray<{ readonly from: number; readonly to: number; readonly insert: string }>): string => {
  let out = "";
  let at = 0;
  for (const c of changes) {
    out += text.slice(at, c.from) + c.insert;
    at = c.to;
  }
  return out + text.slice(at);
};
