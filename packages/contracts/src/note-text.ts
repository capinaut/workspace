/**
 * How a note's Markdown reads where it matters to both the Host and every
 * Client: a `[^id]` inside code isn't a footnote reference, as the renderer
 * (remark) doesn't make it one.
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
