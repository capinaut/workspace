import { test } from "node:test";
import assert from "node:assert/strict";
import type { AuthorshipRange, NoteAuthor } from "@capinaut/contracts";
import { renderMarkers, stripMarkers } from "../src/analyst-markers.ts";

const agent: NoteAuthor = { _tag: "Agent", harness: "claude-code" };
const analyst: NoteAuthor = { _tag: "Analyst", device: "dev-1" };
const A = "<!-- analyst 2026-12-13 -->";
const Z = "<!-- /analyst -->";

/** Marks analyst passages in «guillemets», renders markers, and asserts clean round-trip stripping. */
const render = (marked: string, bodyStart = 0) => {
  let text = "";
  const ranges: Array<AuthorshipRange> = [];
  for (const [i, part] of marked.split(/[«»]/).entries()) {
    if (!part) continue;
    ranges.push({ from: text.length, to: text.length + part.length, author: i % 2 ? analyst : agent, at: "2026-12-13T09:00:00.000Z", version: "v" });
    text += part;
  }
  const out = renderMarkers(text, ranges, bodyStart);
  assert.equal(stripMarkers(out), text, "stripping gives back the store's text");
  return out;
};

const fm = "---\nkind: note\nstatus: draft\n---\n";
const cases: Array<[string, string, string, number?]> = [
  ["untouched note", "# Capital\n\nCET1 was 18.2%.[^s1]\n", "# Capital\n\nCET1 was 18.2%.[^s1]\n"],
  ["inline passage with date", "Margins held.« Mostly on pricing.»\n", `Margins held.${A} Mostly on pricing.${Z}\n`],
  ["citation mark alone unmarked (a fix's marker swap)", "CET1 was 18.2%.[^«s2»]\n", "CET1 was 18.2%.[^s2]\n"],
  ["whole swapped marker unmarked", "CET1 was 18.2%.«[^s11]»\n", "CET1 was 18.2%.[^s11]\n"],
  ["swapped marker in a stack unmarked", "Revenue grew.[^s1]«[^s11]»[^c2]\n", "Revenue grew.[^s1][^s11][^c2]\n"],
  ["swapped marker in a table cell unmarked", "| a | b |\n|---|---|\n| 1 | 20[^«s11»] |\n", "| a | b |\n|---|---|\n| 1 | 20[^s11] |\n"],
  ["text with its marker still marked", "CET1 was «18.2%.[^s2]»\n", `CET1 was ${A}18.2%.[^s2]${Z}\n`],
  ["passage ending inside citation mark", "«Fees grew 9%.[^»s3]\n", `${A}\nFees grew 9%.[^s3]${Z}\n`],
  ["whitespace alone unmarked", "One.«\n»\nTwo.\n", "One.\n\nTwo.\n"],
  ["front matter unmarked", "---\nkind: note\n«status: draft»\n---\n# T\n«Body.»\n", `${fm}# T\n${A}\nBody.${Z}\n`, fm.length],
  ["heading and first list item", "«## Risks\n- Thin capital\n»- Rates\n", `## ${A}Risks${Z}\n${A}\n- Thin capital${Z}\n- Rates\n`],
  ["subsequent list item", "- Rates\n«- Thin **capital**»\n", `- Rates${A}\n- Thin **capital**${Z}\n`],
  ["subsequent quote line", "> Quoted.\n«> More **bold**.»\n", `> Quoted.${A}\n> More **bold**.${Z}\n`],
  ["mid-item inline edit", "- Thin «and thinner»\n", `- Thin ${A}and thinner${Z}\n`],
  ["backslash hard break on previous line", "Line one\\\n«Line two»\n", `Line one${A}\\\nLine two${Z}\n`],
  ["two-space hard break on previous line", "Line one  \n«Line two»\n", `Line one${A}  \nLine two${Z}\n`],
  ["line after thematic break", "Text\n\n---\n«Line two»\n", `Text\n\n---\n${A}\nLine two${Z}\n`],
  ["consecutive analyst lines", "Agent «one»\n«two»\n", `Agent ${A}one${Z}${A}\ntwo${Z}\n`],
  ["mid-paragraph line", "Agent text.\n«My **bold** line.»\nMore agent.\n", `Agent text.${A}\nMy **bold** line.${Z}\nMore agent.\n`],
  ["paragraph start", "Agent text.\n\n«My **bold** line.»\n", `Agent text.\n\n${A}\nMy **bold** line.${Z}\n`],
  ["analyst thematic break unmarked", "Text\n\n«---»\n", "Text\n\n---\n"],
  ["analyst setext underline unmarked", "A\n\n«Title\n===»\n", `A\n\n${A}\nTitle${Z}\n===\n`],
  ["analyst link definition unmarked", "[a]: http://x.com\n«[b]: http://y.com»\n", "[a]: http://x.com\n[b]: http://y.com\n"],
  ["loose list next item", "- a\n\n«- b **x**»\n", `- a${A}\n\n- b **x**${Z}\n`],
  ["list item second paragraph", "- item\n\n  «second **b**»\n", `- item${A}\n\n  second **b**${Z}\n`],
  ["quote with blank line", "> - item\n>\n>   «second **b**»\n", `> - item${A}\n>\n>   second **b**${Z}\n`],
  ["analyst hard break preserved", "«Line one\\\nLine two»\n", `${A}\nLine one${Z}${A}\\\nLine two${Z}\n`],
  ["no marker after backslash", "Path «C:\\» folder\n", `Path ${A}C:${Z}\\ folder\n`],
  ["adjacent footnote definitions wrapped whole", "Text.[^s1][^a1]\n\n[^s1]: provider=sec; doc=10-K\n[^a1]: analyst=«call with CFO»\n[^a2]: «analyst=site visit»\n", `Text.[^s1][^a1]\n\n[^s1]: provider=sec; doc=10-K\n${A}\n[^a1]: analyst=call with CFO\n[^a2]: analyst=site visit\n${Z}\n`],
  ["footnote line added after a last line with no line break: only the new one marked", "x\n\n[^s1]: provider=sec«\n[^s2]: provider=sec; page=85»", `x\n\n[^s1]: provider=sec\n${A}\n[^s2]: provider=sec; page=85\n${Z}`],
  ["footnote at EOF without newline", "x\n\n[^a1]: «analyst=call»", `x\n\n${A}\n[^a1]: analyst=call\n${Z}`],
  ["whole table marks cells only", "Text.\n\n«| Column | Column |\n| --- | --- |\n| 100 | 200 |\n»", `Text.\n\n| ${A}Column${Z} | ${A}Column${Z} |\n| --- | --- |\n| ${A}100${Z} | ${A}200${Z} |\n`],
  ["single table cell", "| a | b |\n|---|---|\n| 1 | «20» |\n", `| a | b |\n|---|---|\n| 1 | ${A}20${Z} |\n`],
  ["pipe-less outer table skips first cell", "«a | b\n--- | ---\n1 | 2»\n", `a | ${A}b${Z}\n--- | ---\n1 | ${A}2${Z}\n`],
  ["indented pipe-less table skips first cell", "  «a | b\n  --- | ---\n  1 | 2»\n", `  a | ${A}b${Z}\n  --- | ---\n  1 | ${A}2${Z}\n`],
  ["CRLF inline line break", "one\r\n«two\r\n»three\r\n", `one${A}\r\ntwo${Z}\r\nthree\r\n`],
  ["CRLF own-line marker", "one\r\n\r\n«two»\r\n", `one\r\n\r\n${A}\r\ntwo${Z}\r\n`],
];

for (const [name, input, expected, bodyStart] of cases) {
  test(`renderMarkers: ${name}`, () => assert.equal(render(input, bodyStart), expected));
}

test("stripMarkers drops harness-written or moved markers", () => {
  assert.equal(stripMarkers("<!-- analyst 2026-01-01 -->\n[^a1]: analyst=x\n<!-- /analyst -->\nA <!-- analyst -->b<!--/analyst--> c\n"), "[^a1]: analyst=x\nA b c\n");
  assert.equal(stripMarkers("plain text\n"), "plain text\n");
});
