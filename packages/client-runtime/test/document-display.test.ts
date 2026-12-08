import { test } from "node:test";
import assert from "node:assert/strict";
import type { Citation } from "@capinaut/contracts";
import { citationsInOrder, documentBlocks, highlightRuns, originLabel, parseViewerQuery, passageOf, viewerQuery } from "../src/document-display.ts";

const note = "notes/2026-12-08-debt.md";

test("each opened citation has its own URL, and a URL opens it again", () => {
  const cases = [
    { path: note, citationId: "s3" },
    { path: "calcs/2026-12-08-debt.md", citationId: "s1", figure: "33,784", from: "c1" },
    { path: "calcs/2026-12-08-debt.md", citationId: "#c2", from: "c1" },
  ];
  for (const target of cases) assert.deepEqual(parseViewerQuery(viewerQuery(target, note), note), target);
  assert.equal(viewerQuery({ path: note, citationId: "s3" }, note), "?c=s3");
  assert.equal(viewerQuery(undefined, note), "");
  assert.equal(parseViewerQuery("", note), undefined);
});

test("J/K and n of N step through the note's marks in reading order", () => {
  const c = (id: string, number: number): Citation => ({ id, number, kind: "provider", fields: {}, text: "" });
  assert.deepEqual(citationsInOrder([c("s2", 2), c("s9", 0), c("s1", 1)]).map((x) => x.id), ["s1", "s2"]);
});

test("provider text becomes lines and tables; blank lines and the provider's page headings go", () => {
  const text = "\n## Page 160\n\nДОВЕРИЕ ОБЕДИНЕН ХОЛДИНГ АД \n \n   \n Оперативна печалба  \n153,245  \n## Notes\n| Item | 2026 |\n|---|---:|\n| Loans | 33,784 |\nAfter.";
  assert.deepEqual(documentBlocks(text), [
    { kind: "line", text: "ДОВЕРИЕ ОБЕДИНЕН ХОЛДИНГ АД" },
    { kind: "line", text: "Оперативна печалба" },
    { kind: "line", text: "153,245" },
    { kind: "heading", text: "Notes" },
    { kind: "table", rows: [["Item", "2026"], ["Loans", "33,784"]] },
    { kind: "line", text: "After." },
  ]);
});

test("highlights mark whole numbers only, and the longest match wins", () => {
  assert.deepEqual(highlightRuns("Loans 33,784 and 133,784.", ["33,784"]), [
    { text: "Loans ", hit: false },
    { text: "33,784", hit: true },
    { text: " and 133,784.", hit: false },
  ]);
  assert.deepEqual(highlightRuns("five long-term agreements", ["long-term", "five long-term agreements"]), [
    { text: "five long-term agreements", hit: true },
  ]);
  assert.deepEqual(highlightRuns("nothing", []), [{ text: "nothing", hit: false }]);
});

test("an origin reads as how the text was made", () => {
  assert.equal(originLabel({ kind: "as_filed" }), "as filed");
  assert.equal(
    originLabel({ kind: "translated", method: "machine (CEEWire)", fromLanguage: "pl", toLanguage: "en" }),
    "translated · machine (CEEWire), Polish → English",
  );
});

test("what the note says is the paragraph, item or row with the mark, as plain text", () => {
  const body = [
    "# Debt",
    "",
    "Revenue grew **8.2%**[^s1] to PLN 1.84bn,",
    "but organic growth was _3.1%_.[^s2]",
    "",
    "- Loans were 33,784.[^s3]",
    "- Leases 1,000.",
    "",
    "| Bank loans | 33,784[^s4] | 42,604 |",
    "",
    "[^s1]: provider=ceewire; doc=d1",
  ].join("\n");
  assert.equal(passageOf(body, "s1"), "Revenue grew 8.2% to PLN 1.84bn, but organic growth was 3.1%.");
  assert.equal(passageOf(body, "s3"), "Loans were 33,784.");
  assert.equal(passageOf(body, "s4"), "Bank loans · 33,784 · 42,604");
  assert.equal(passageOf(body, "s9"), undefined);
});
