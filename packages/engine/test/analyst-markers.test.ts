import { test } from "node:test";
import assert from "node:assert/strict";
import type { AuthorshipRange, NoteAuthor } from "@capinaut/contracts";
import { renderMarkers, stripMarkers } from "../src/analyst-markers.ts";

const agent: NoteAuthor = { _tag: "Agent", harness: "claude-code" }, analyst: NoteAuthor = { _tag: "Analyst", device: "dev-1" };
const A = "<!-- analyst 2026-12-13 -->", Z = "<!-- /analyst -->";

/** Marks analyst passages in «guillemets», renders markers, and asserts clean round-trip stripping. */
const render = (marked: string, bodyStart = 0) => {
  let text = "";
  const ranges: Array<AuthorshipRange> = [];
  for (const [i, part] of marked.split(/[«»]/).entries()) {
    if (!part) continue;
    ranges.push({ from: text.length, to: text.length + part.length, author: i % 2 ? analyst : agent, at: "2026-12-13T09:00:00.000Z" });
    text += part;
  }
  const out = renderMarkers(text, ranges, bodyStart);
  assert.equal(stripMarkers(out), text, "stripping gives back the store's text");
  return out;
};

test("renderMarkers preserves Markdown structure and round-trips through stripMarkers", () => {
  const fm = "---\nkind: note\nstatus: draft\n---\n";
  const cases: Array<[string, string, number?]> = [
    ["# Capital\n\nCET1 was 18.2%.[^s1]\n", "# Capital\n\nCET1 was 18.2%.[^s1]\n"],
    ["Margins held.« Mostly on pricing.»\n", `Margins held.${A} Mostly on pricing.${Z}\n`],
    ["CET1 was 18.2%.[^«s2»]\n", `CET1 was 18.2%.${A}[^s2]${Z}\n`],
    ["«Fees grew 9%.[^»s3]\n", `${A}\nFees grew 9%.[^s3]${Z}\n`],
    ["One.«\n»\nTwo.\n", "One.\n\nTwo.\n"],
    ["---\nkind: note\n«status: draft»\n---\n# T\n«Body.»\n", `${fm}# T\n${A}\nBody.${Z}\n`, fm.length],
    ["«## Risks\n- Thin capital\n»- Rates\n", `## ${A}Risks${Z}\n${A}\n- Thin capital${Z}\n- Rates\n`],
    ["- Rates\n«- Thin **capital**»\n", `- Rates${A}\n- Thin **capital**${Z}\n`],
    ["> Quoted.\n«> More **bold**.»\n", `> Quoted.${A}\n> More **bold**.${Z}\n`],
    ["- Thin «and thinner»\n", `- Thin ${A}and thinner${Z}\n`],
    ["Line one\\\n«Line two»\n", `Line one${A}\\\nLine two${Z}\n`],
    ["Line one  \n«Line two»\n", `Line one${A}  \nLine two${Z}\n`],
    ["Text\n\n---\n«Line two»\n", `Text\n\n---\n${A}\nLine two${Z}\n`],
    ["Agent «one»\n«two»\n", `Agent ${A}one${Z}${A}\ntwo${Z}\n`],
    ["Agent text.\n«My **bold** line.»\nMore agent.\n", `Agent text.${A}\nMy **bold** line.${Z}\nMore agent.\n`],
    ["Agent text.\n\n«My **bold** line.»\n", `Agent text.\n\n${A}\nMy **bold** line.${Z}\n`],
    ["Text\n\n«---»\n", "Text\n\n---\n"],
    ["A\n\n«Title\n===»\n", `A\n\n${A}\nTitle${Z}\n===\n`],
    ["[a]: http://x.com\n«[b]: http://y.com»\n", "[a]: http://x.com\n[b]: http://y.com\n"],
    ["- a\n\n«- b **x**»\n", `- a${A}\n\n- b **x**${Z}\n`],
    ["- item\n\n  «second **b**»\n", `- item${A}\n\n  second **b**${Z}\n`],
    ["> - item\n>\n>   «second **b**»\n", `> - item${A}\n>\n>   second **b**${Z}\n`],
    ["«Line one\\\nLine two»\n", `${A}\nLine one${Z}${A}\\\nLine two${Z}\n`],
    ["Path «C:\\» folder\n", `Path ${A}C:${Z}\\ folder\n`],
    ["Text.[^s1][^a1]\n\n[^s1]: provider=sec; doc=10-K\n[^a1]: analyst=«call with CFO»\n[^a2]: «analyst=site visit»\n", `Text.[^s1][^a1]\n\n[^s1]: provider=sec; doc=10-K\n${A}\n[^a1]: analyst=call with CFO\n[^a2]: analyst=site visit\n${Z}\n`],
    ["x\n\n[^a1]: «analyst=call»", `x\n\n${A}\n[^a1]: analyst=call\n${Z}`],
    ["Text.\n\n«| Column | Column |\n| --- | --- |\n| 100 | 200 |\n»", `Text.\n\n| ${A}Column${Z} | ${A}Column${Z} |\n| --- | --- |\n| ${A}100${Z} | ${A}200${Z} |\n`],
    ["| a | b |\n|---|---|\n| 1 | «20» |\n", `| a | b |\n|---|---|\n| 1 | ${A}20${Z} |\n`],
    ["«a | b\n--- | ---\n1 | 2»\n", `a | ${A}b${Z}\n--- | ---\n1 | ${A}2${Z}\n`],
    ["one\r\n«two\r\n»three\r\n", `one${A}\r\ntwo${Z}\r\nthree\r\n`],
    ["one\r\n\r\n«two»\r\n", `one\r\n\r\n${A}\r\ntwo${Z}\r\n`],
  ];
  for (const [input, expected, bodyStart] of cases) assert.equal(render(input, bodyStart), expected);
  assert.equal(stripMarkers("<!-- analyst 2026-01-01 -->\n[^a1]: analyst=x\n<!-- /analyst -->\nA <!-- analyst -->b<!--/analyst--> c\n"), "[^a1]: analyst=x\nA b c\n");
  assert.equal(stripMarkers("plain text\n"), "plain text\n");
});
