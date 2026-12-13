import { test } from "node:test";
import assert from "node:assert/strict";
import type { AuthorshipRange, NoteAuthor } from "@capinaut/contracts";
import { renderMarkers, stripMarkers } from "../src/analyst-markers.ts";

const agent: NoteAuthor = { _tag: "Agent", harness: "claude-code" };
const analyst: NoteAuthor = { _tag: "Analyst", device: "dev-1" };

/** Authorship from a text where the analyst's parts are in «guillemets». */
const authored = (marked: string, at = "2026-12-13T09:00:00.000Z") => {
  let text = "";
  const ranges: Array<AuthorshipRange> = [];
  for (const [i, part] of marked.split(/[«»]/).entries()) {
    if (part === "") continue;
    ranges.push({ from: text.length, to: text.length + part.length, author: i % 2 === 1 ? analyst : agent, at });
    text += part;
  }
  return { text, ranges };
};

const render = (marked: string, bodyStart = 0) => {
  const { text, ranges } = authored(marked);
  const out = renderMarkers(text, ranges, bodyStart);
  assert.equal(stripMarkers(out), text, "stripping gives back the store's text");
  return out;
};

test("a note the analyst hasn't touched is written as it is", () => {
  assert.equal(render("# Capital\n\nCET1 was 18.2%.[^s1]\n"), "# Capital\n\nCET1 was 18.2%.[^s1]\n");
});

test("the analyst's words in a paragraph are wrapped inline, with the date of the change", () => {
  assert.equal(
    render("Margins held.« Mostly on pricing.»\n"),
    "Margins held.<!-- analyst 2026-12-13 --> Mostly on pricing.<!-- /analyst -->\n",
  );
});

test("a citation mark inside a passage belongs to it; a marker never splits one", () => {
  assert.equal(render("CET1 was 18.2%.[^«s2»]\n"), "CET1 was 18.2%.<!-- analyst 2026-12-13 -->[^s2]<!-- /analyst -->\n");
  assert.equal(
    render("«Fees grew 9%.[^»s3]\n"),
    "<!-- analyst 2026-12-13 -->\nFees grew 9%.[^s3]<!-- /analyst -->\n",
  );
});

test("a passage across lines is wrapped line by line; a list item's or quote's text never starts with a marker", () => {
  const A = "<!-- analyst 2026-12-13 -->";
  const Z = "<!-- /analyst -->";
  // After a heading's mark is fine; a list's first item gets a line of its own.
  assert.equal(render("«## Risks\n- Thin capital\n»- Rates\n"), `## ${A}Risks${Z}\n${A}\n- Thin capital${Z}\n- Rates\n`);
  // An item after another: the marker ends the item before.
  assert.equal(render("- Rates\n«- Thin **capital**»\n"), `- Rates${A}\n- Thin **capital**${Z}\n`);
  // The same in a quote.
  assert.equal(render("> Quoted.\n«> More **bold**.»\n"), `> Quoted.${A}\n> More **bold**.${Z}\n`);
  // Mid-item text is wrapped where it is.
  assert.equal(render("- Thin «and thinner»\n"), `- Thin ${A}and thinner${Z}\n`);
});

test("a marker ending the line before keeps its hard break, and never follows a thematic break", () => {
  const A = "<!-- analyst 2026-12-13 -->";
  const Z = "<!-- /analyst -->";
  assert.equal(render("Line one\\\n«Line two»\n"), `Line one${A}\\\nLine two${Z}\n`);
  assert.equal(render("Line one  \n«Line two»\n"), `Line one${A}  \nLine two${Z}\n`);
  assert.equal(render("Text\n\n---\n«Line two»\n"), `Text\n\n---\n${A}\nLine two${Z}\n`);
  // The line before ends with the analyst's own passage: one closes before the next opens.
  assert.equal(render("Agent «one»\n«two»\n"), `Agent ${A}one${Z}${A}\ntwo${Z}\n`);
});

test("footnote definitions are wrapped whole, markers on their own lines", () => {
  const out = render("Text.[^s1][^a1]\n\n[^s1]: provider=sec; doc=10-K\n[^a1]: analyst=«call with CFO»\n[^a2]: «analyst=site visit»\n");
  assert.equal(
    out,
    "Text.[^s1][^a1]\n\n[^s1]: provider=sec; doc=10-K\n<!-- analyst 2026-12-13 -->\n[^a1]: analyst=call with CFO\n[^a2]: analyst=site visit\n<!-- /analyst -->\n",
  );
});

test("a definition on the last line, with no newline after it, round-trips", () => {
  assert.equal(render("x\n\n[^a1]: «analyst=call»"), "x\n\n<!-- analyst 2026-12-13 -->\n[^a1]: analyst=call\n<!-- /analyst -->");
});

test("the front matter is never marked", () => {
  const out = render("---\nkind: note\n«status: draft»\n---\n# T\n«Body.»\n", "---\nkind: note\nstatus: draft\n---\n".length);
  assert.equal(out, "---\nkind: note\nstatus: draft\n---\n# T\n<!-- analyst 2026-12-13 -->\nBody.<!-- /analyst -->\n");
});

test("a marker never starts a line of text, which other Markdown readers would take for HTML", () => {
  // Inside a paragraph: the marker ends the line before.
  assert.equal(
    render("Agent text.\n«My **bold** line.»\nMore agent.\n"),
    "Agent text.<!-- analyst 2026-12-13 -->\nMy **bold** line.<!-- /analyst -->\nMore agent.\n",
  );
  // At a paragraph's start: a line of its own.
  assert.equal(
    render("Agent text.\n\n«My **bold** line.»\n"),
    "Agent text.\n\n<!-- analyst 2026-12-13 -->\nMy **bold** line.<!-- /analyst -->\n",
  );
});

test("whitespace alone isn't a passage", () => {
  assert.equal(render("One.«\n»\nTwo.\n"), "One.\n\nTwo.\n");
});

test("markers a harness wrote or moved are dropped on reading", () => {
  assert.equal(
    stripMarkers("<!-- analyst 2026-01-01 -->\n[^a1]: analyst=x\n<!-- /analyst -->\nA <!-- analyst -->b<!--/analyst--> c\n"),
    "[^a1]: analyst=x\nA b c\n",
  );
  assert.equal(stripMarkers("plain text\n"), "plain text\n");
});

test("in a table the markers go inside cells, and the row under the header has none", () => {
  const A = "<!-- analyst 2026-12-13 -->";
  const Z = "<!-- /analyst -->";
  assert.equal(
    render("Text.\n\n«| Column | Column |\n| --- | --- |\n| 100 | 200 |\n»"),
    `Text.\n\n| ${A}Column${Z} | ${A}Column${Z} |\n| --- | --- |\n| ${A}100${Z} | ${A}200${Z} |\n`,
  );
  // One cell the analyst changed, in the agent's table.
  assert.equal(render("| a | b |\n|---|---|\n| 1 | «20» |\n"), `| a | b |\n|---|---|\n| 1 | ${A}20${Z} |\n`);
  // Without the outer pipes, still a table; a row's first cell can't be marked and keep it one.
  assert.equal(render("«a | b\n--- | ---\n1 | 2»\n"), `a | ${A}b${Z}\n--- | ---\n1 | ${A}2${Z}\n`);
});

test("a line ending in \\r\\n keeps its \\r outside the passage", () => {
  assert.equal(render("one\r\n«two\r\n»three\r\n"), "one<!-- analyst 2026-12-13 -->\r\ntwo<!-- /analyst -->\r\nthree\r\n");
  // Marker lines end in \r\n too.
  assert.equal(render("one\r\n\r\n«two»\r\n"), "one\r\n\r\n<!-- analyst 2026-12-13 -->\r\ntwo<!-- /analyst -->\r\n");
});

test("other Markdown readers see the same blocks with the markers as without", () => {
  const A = "<!-- analyst 2026-12-13 -->";
  const Z = "<!-- /analyst -->";
  // A rule, a setext underline and a link definition the analyst wrote stay unmarked.
  assert.equal(render("Text\n\n«---»\n"), "Text\n\n---\n");
  assert.equal(render("A\n\n«Title\n===»\n"), `A\n\n${A}\nTitle${Z}\n===\n`);
  assert.equal(render("[a]: http://x.com\n«[b]: http://y.com»\n"), "[a]: http://x.com\n[b]: http://y.com\n");
  // A loose list's next item and an item's second paragraph: the marker ends the text before the blank line.
  assert.equal(render("- a\n\n«- b **x**»\n"), `- a${A}\n\n- b **x**${Z}\n`);
  assert.equal(render("- item\n\n  «second **b**»\n"), `- item${A}\n\n  second **b**${Z}\n`);
  // A quote's blank line is blank.
  assert.equal(render("> - item\n>\n>   «second **b**»\n"), `> - item${A}\n>\n>   second **b**${Z}\n`);
  // The analyst's own hard break stays at the line's end, and no marker follows a backslash.
  assert.equal(render("«Line one\\\nLine two»\n"), `${A}\nLine one${Z}${A}\\\nLine two${Z}\n`);
  assert.equal(render("Path «C:\\» folder\n"), `Path ${A}C:${Z}\\ folder\n`);
});
