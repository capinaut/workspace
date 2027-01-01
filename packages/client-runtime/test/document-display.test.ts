import { test } from "node:test";
import assert from "node:assert/strict";
import type { Citation } from "@capinaut/contracts";
import { analystMarks, calcFixes, citedCalcFiles, documentBlocks, ownFootnote, flaggedInOrder, highlightRuns, nextFlagged, marksInOrder, openedFrom, openedHealth, openedIndex, originLabel, parseViewerQuery, passageOf, reachedFrom, stepFrom, viewerQuery, viewStamp } from "../src/document-display.ts";
import type { MarkInText } from "../src/document-display.ts";

const note = "notes/2026-12-08-debt.md";

test("each opened citation has its own URL, and a URL opens it again", () => {
  const cases = [
    { path: note, citationId: "s3" },
    { path: note, citationId: "s3", marker: "s3#9f2c4e1a7b3d5c60.1" },
    { path: "calcs/2026-12-08-debt.md", citationId: "s1", figure: "33,784", from: "c1" },
    { path: "calcs/2026-12-08-debt.md", citationId: "#c2", from: "c1" },
    { path: "calcs/2026-12-08-debt.md", citationId: "s1", figure: "33,784", from: "c1", fromMarker: "c1#5d1e" },
    // Opened by Navigate to source: the selection it came from, so the panel lists the selection's other citations.
    { path: note, citationId: "s3", marker: "s3#9f2c", selection: { from: 120, to: 348 } },
  ];
  for (const target of cases) assert.deepEqual(parseViewerQuery(viewerQuery(target, note), note), target);
  assert.equal(viewerQuery({ path: note, citationId: "s3" }, note), "?c=s3");
  assert.equal(viewerQuery(undefined, note), "");
  assert.equal(viewerQuery({ path: note, citationId: "s3", selection: { from: 120, to: 348 } }, note), "?c=s3&sel=120-348");
  assert.equal(parseViewerQuery("?c=s3&sel=junk", note)?.selection, undefined);
  assert.equal(parseViewerQuery("", note), undefined);
});

test("an opened target is the note's own footnote, or one reached through it: a calc file's footnote, a calc row", () => {
  assert.equal(ownFootnote({ path: note, citationId: "s3" }, note), true);
  assert.equal(ownFootnote({ path: "calcs/2026-12-08-debt.md", citationId: "s1", from: "c1" }, note), false);
  assert.equal(ownFootnote({ path: "calcs/2026-12-08-debt.md", citationId: "#c2", from: "c1" }, note), false);
  assert.equal(ownFootnote({ path: note, citationId: "#c2" }, note), false);
});

const text = [
  "---",
  "title: Debt",
  "---",
  "Loans were 33,784.[^s1] Floating 33,142.[^s2] Leases 1,000.[^s1] My view.[^a1]",
  "",
  "[^s1]: provider=ceewire; doc=d1; page=107",
  "[^s2]: provider=ceewire; doc=d1; page=107",
  "[^a1]: analyst=Niki",
  "",
].join("\n");
const at = (mark: string, n = 0) => {
  let i = text.indexOf(mark);
  for (let k = 0; k < n; k++) i = text.indexOf(mark, i + 1);
  return i;
};
const health = (state: "verified" | "toCheck" | "broken") => ({ state });
const citations: Array<Citation> = [
  { id: "s1", number: 1, kind: "provider", fields: {}, text: "", health: health("toCheck"),
    markers: [{ at: at("[^s1]"), key: "s1#a", health: health("verified") }, { at: at("[^s1]", 1), key: "s1#b", health: health("toCheck") }] },
  { id: "s2", number: 2, kind: "provider", fields: {}, text: "", health: health("broken"), markers: [{ at: at("[^s2]"), key: "s2#a", health: health("broken") }] },
  { id: "a1", number: 3, kind: "analyst", fields: {}, text: "" },
  { id: "s9", number: 0, kind: "provider", fields: {}, text: "" },
];

test("J/K and n of N step through the note's markers in reading order, each with its own health", () => {
  assert.deepEqual(
    marksInOrder(text, citations).map((m) => [m.citation.id, m.at, m.ordinal, m.key, m.health?.state]),
    [
      ["s1", at("[^s1]"), 0, "s1#a", "verified"],
      ["s2", at("[^s2]"), 0, "s2#a", "broken"],
      ["s1", at("[^s1]", 1), 1, "s1#b", "toCheck"],
      ["a1", at("[^a1]"), 0, undefined, undefined],
    ],
  );
});

test("Review flagged steps through flagged markers in reading order, not whole footnotes", () => {
  assert.deepEqual(
    flaggedInOrder(marksInOrder(text, citations)).map((m) => [m.citation.id, m.ordinal]),
    [["s2", 0], ["s1", 1]],
  );
});

test("the next flagged marker is one after the opened one, wrapping, and never the opened one itself", () => {
  const flagged = flaggedInOrder(marksInOrder(text, citations));
  const [s2, s1b] = flagged as [MarkInText, MarkInText];
  assert.equal(nextFlagged(flagged, undefined), s2);
  assert.equal(nextFlagged(flagged, s2), s1b);
  assert.equal(nextFlagged(flagged, s1b), s2);
  // The last one flagged: there's no next.
  assert.equal(nextFlagged([s2], s2), undefined);
  assert.equal(nextFlagged([], undefined), undefined);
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
  assert.equal(passageOf("Loans 33,784.[^s1]\n\nLeases 1,000.[^s1]\n", "s1", 1), "Leases 1,000.", "the n-th marker's passage");
});

test("a [^id] in a code span or block isn't a marker, as the note's renderer doesn't make it a reference", () => {
  const code = [
    "Write `[^s1]` after the figure.",
    "",
    "```",
    "Loans 1.[^s1]",
    "```",
    "",
    "Loans were 33,784.[^s1] Leases 1,000.[^s1]",
    "",
    "[^s1]: provider=ceewire; doc=d1; page=107",
  ].join("\n");
  const s1: Citation = { id: "s1", number: 1, kind: "provider", fields: {}, text: "" };
  const first = code.indexOf("[^s1] Leases");
  const second = code.indexOf("[^s1]", first + 1);
  assert.deepEqual(marksInOrder(code, [s1]).map((m) => [m.at, m.ordinal]), [[first, 0], [second, 1]]);
  assert.equal(passageOf(code, "s1", 1), "Loans were 33,784. Leases 1,000.");
});

test("J steps through every mark, a repeated citation of the analyst's note too, and each opens itself", () => {
  const text = "A.[^n1] B 100.[^s1] C.[^n1] D 20.[^s2]\n\n[^n1]: note=notes/other.md\n[^s1]: provider=ceewire; doc=d1\n[^s2]: provider=ceewire; doc=d1\n";
  const nth = (mark: string, n = 0) => {
    let i = text.indexOf(mark);
    for (let k = 0; k < n; k++) i = text.indexOf(mark, i + 1);
    return i;
  };
  // As the Host sends them: every mark keyed, only counted ones with health.
  const citations: Array<Citation> = [
    { id: "n1", number: 1, kind: "note", fields: {}, text: "", markers: [{ at: nth("[^n1]"), key: "n1#a" }, { at: nth("[^n1]", 1), key: "n1#b" }] },
    { id: "s1", number: 2, kind: "provider", fields: {}, text: "", health: health("verified"), markers: [{ at: nth("[^s1]"), key: "s1#a", health: health("verified") }] },
    { id: "s2", number: 3, kind: "provider", fields: {}, text: "", health: health("verified"), markers: [{ at: nth("[^s2]"), key: "s2#a", health: health("verified") }] },
  ];
  const order = marksInOrder(text, citations);
  const visited: Array<string> = [];
  let index = -1;
  for (let press = 0; press < 5; press++) {
    const mark = order[stepFrom(order.length, index, 1)]!;
    // The viewer opens the mark by its footnote and key; the note finds it in its order again.
    index = openedIndex(order, mark.citation.id, mark.key);
    visited.push(`${mark.citation.id}@${order[index]!.at}`);
  }
  assert.deepEqual(visited, [`n1@${nth("[^n1]")}`, `s1@${nth("[^s1]")}`, `n1@${nth("[^n1]", 1)}`, `s2@${nth("[^s2]")}`, `n1@${nth("[^n1]")}`]);
  // K goes back, wrapping.
  assert.equal(stepFrom(order.length, 0, -1), 3);
  assert.equal(stepFrom(order.length, -1, -1), 3);
});

test("the viewer shows the opened mark's own health; a key no mark has now is checking; no key, the footnote's own", () => {
  // [^s1]: its first mark broken, its second verified, which is open. Then the second's passage is edited:
  // its key changes and, until the recheck, it is checking. The footnote keeps its worst from before.
  const before = "Loans 1.[^s1] Leases 2.[^s1]\n\n[^s1]: provider=ceewire; doc=d1\n";
  const after = "Loans 1.[^s1] Leases 3.[^s1]\n\n[^s1]: provider=ceewire; doc=d1\n";
  type Own = { readonly state: "verified" | "toCheck" | "broken" | "checking" };
  const s1 = (second: { key: string; health: Own }, first: Own = health("broken")): Citation => ({
    id: "s1",
    number: 1,
    kind: "provider",
    fields: {},
    text: "",
    health: health("broken"),
    markers: [{ at: before.indexOf("[^s1]"), key: "s1#a", health: first }, { at: before.indexOf("[^s1]\n"), ...second }],
  });
  const opened = s1({ key: "s1#b", health: health("verified") });
  assert.deepEqual(openedHealth(marksInOrder(before, [opened]), opened, "s1#b"), health("verified"));
  const edited = s1({ key: "s1#c", health: { state: "checking" } });
  assert.deepEqual(openedHealth(marksInOrder(after, [edited]), edited, "s1#b"), { state: "checking" });
  // Opened from Sources, with no mark: the footnote's own, not its first mark's.
  const sources = s1({ key: "s1#b", health: health("verified") }, health("toCheck"));
  assert.deepEqual(openedHealth(marksInOrder(before, [sources]), sources, undefined), health("broken"));
  // The analyst's note has no health, a stale key included.
  const n1: Citation = { id: "n1", number: 1, kind: "note", fields: {}, text: "", markers: [{ at: 2, key: "n1#a" }] };
  assert.equal(openedHealth(marksInOrder("A.[^n1]\n\n[^n1]: note=notes/o.md\n", [n1]), n1, "n1#gone"), undefined);
});

test("a citation reached through a calc file keeps the note's mark it was opened from, not its footnote's first", () => {
  // [^s1] is cited twice; the analyst opens its second mark, then an input's filing from its calc.
  const opened = { path: note, citationId: "s1", marker: "s1#b" };
  const filing = { path: "calcs/2026-12-08-debt.md", citationId: "s9", figure: "33,784", ...reachedFrom(opened) };
  const row = { path: "calcs/2026-12-08-debt.md", citationId: "#c2", ...reachedFrom(filing) };
  const order = marksInOrder(text, citations);
  for (const target of [opened, filing, row]) {
    const from = openedFrom(target, note)!;
    assert.equal(order[openedIndex(order, from.citationId, from.key)]!.at, at("[^s1]", 1));
  }
  // From Sources, no mark: the footnote's first. A calc file's own footnote opened on its page: none of the note's.
  assert.deepEqual(openedFrom({ path: note, citationId: "s1" }, note), { citationId: "s1" });
  assert.equal(openedFrom({ path: "calcs/2026-12-08-debt.md", citationId: "s9" }, note), undefined);
});

test("the viewer reads its citation again when what it shows changes, not each time the note is checked again", () => {
  const s1 = (health: Citation["health"], text = "[^s1]: provider=ceewire; doc=d1; page=107"): Citation => ({ id: "s1", number: 1, kind: "provider", fields: {}, text, ...(health ? { health } : {}) });
  const found = { page: 108 };
  const at = (checkedAt: string) => s1({ state: "toCheck", detail: "Not at p. 107", found, checkedAt });
  // An autosave rechecks the note: an untouched mark's health is the same but for when it was checked.
  assert.equal(viewStamp(at("2026-12-21T10:00:00Z")), viewStamp(at("2026-12-21T10:00:05Z")));
  assert.notEqual(viewStamp(at("2026-12-21T10:00:00Z")), viewStamp(s1({ state: "toCheck", detail: "Not at p. 107", found: { page: 109 } })));
  assert.notEqual(viewStamp(at("2026-12-21T10:00:00Z")), viewStamp(s1({ state: "verified" })));
  // Its source block edited: read where it points now.
  assert.notEqual(viewStamp(s1({ state: "verified" })), viewStamp(s1({ state: "verified" }, "[^s1]: provider=ceewire; doc=d1; page=108")));
  assert.equal(viewStamp(undefined), "");
});

test("a calc citation's view is read again each time it's checked: its inputs can change with its health the same", () => {
  const c1 = (checkedAt: string): Citation => ({ id: "c1", number: 1, kind: "calc", fields: {}, text: "[^c1]: calc=calcs/a.md#r1", health: { state: "verified", detail: "Every input checked.", checkedAt } });
  assert.notEqual(viewStamp(c1("2026-12-21T10:00:00Z")), viewStamp(c1("2026-12-21T10:00:05Z")));
});

test("a single-marker footnote opened by its mark reads its view again once its passage is edited", () => {
  // The viewer keeps reads by the opened health (Viewer.tsx's stamp): before the recheck, the footnote's
  // health is still its verified one from before the edit, so a stale key showing it would serve the old view.
  const text = "Loans 1.[^s1]\n\n[^s1]: provider=ceewire; doc=d1\n";
  const checked = { state: "verified" as const, checkedAt: "2026-12-20T10:00:00Z" };
  const s1 = (key: string, own: { state: "verified" | "checking"; checkedAt?: string }): Citation => ({
    id: "s1", number: 1, kind: "provider", fields: {}, text: "", health: checked, markers: [{ at: text.indexOf("[^s1]"), key, health: own }],
  });
  const before = s1("s1#a", checked);
  const during = s1("s1#b", { state: "checking" });
  assert.deepEqual(openedHealth(marksInOrder(text, [before]), before, "s1#a"), checked);
  assert.deepEqual(openedHealth(marksInOrder(text, [during]), during, "s1#a"), { state: "checking" });
});

test("a mark the analyst fixed has the purple dot: its marker swapped, or its footnote changed in place", () => {
  const fixed = [
    "Loans were 33,784.[^s3] Floating 33,142.[^s2] Leases 1,000.[^s1]",
    "",
    "[^s1]: provider=ceewire; doc=d1; page=107",
    "[^s3]: provider=ceewire; doc=d1; page=85",
    "[^s2]: provider=ceewire; doc=d1; page=12",
    "    title=Annual report",
    "",
  ].join("\n");
  const cites: Array<Citation> = ["s1", "s2", "s3"].map((id, i) => ({ id, number: i + 1, kind: "provider", fields: {}, text: "" }));
  const agent = { _tag: "Agent", harness: "claude-code" } as const;
  const analyst = { _tag: "Analyst", device: "laptop" } as const;
  const range = (from: number, to: number, author: typeof agent | typeof analyst) => ({ from, to, author, at: "2026-12-21T10:00:00.000Z", version: "v" });
  const s3 = fixed.indexOf("[^s3]");
  const s2line = fixed.indexOf("[^s2]:");
  const s1line = fixed.indexOf("[^s1]:");
  const order = marksInOrder(fixed, cites);
  const dotted = (ranges: ReadonlyArray<ReturnType<typeof range>>) => [...analystMarks(fixed, ranges, order)].map((at) => fixed.slice(at, at + 5));

  // The swap [^s1] → [^s3] in the sentence: only the "3" is the analyst's.
  assert.deepEqual(dotted([range(0, fixed.length, agent), range(s3 + 3, s3 + 4, analyst)]), ["[^s3]"]);
  // s2's footnote changed in place, on its continuation line: its marker has the dot.
  const title = fixed.indexOf("Annual");
  assert.deepEqual(dotted([range(0, fixed.length, agent), range(title, title + 6, analyst)]), ["[^s2]"]);
  // The agent's own marks and footnotes have none.
  assert.deepEqual(dotted([range(0, fixed.length, agent)]), []);
  // A whole new footnote line the analyst wrote dots every mark citing it.
  assert.deepEqual(dotted([range(s1line, s1line + 40, analyst)]), ["[^s1]"]);
});

test("after a calc file's fix the dot goes on the note's calc marks resting on a fixed input, and on that input's source", () => {
  const calcPath = "calcs/2026-12-08-business-model.md";
  const calc = [
    "# Business model",
    "## Inputs",
    "| id | input | value | unit | period | source |",
    "|---|---|---:|---|---|---|",
    "| i1 | Banking FY2023 | 350,601 | BGN k | FY2023 | [^s1] |",
    "| i2 | Total FY2023 | 595,176 | BGN k | FY2023 | [^s1] |",
    "| i6 | Banking FY2024 | 334,954 | BGN k | FY2024 | [^s3] |",
    "| i7 | Total FY2024 | 617,636 | BGN k | FY2024 | [^s2] |",
    "## Calculations",
    "| id | what | formula | result | unit | exact |",
    "|---|---|---|---:|---|---|",
    "| c1 | Banking share FY2023 | i1 / i2 | 58.9 | % | 0.589 |",
    "| c5 | Banking share FY2024 | i6 / i7 | 54.2 | % | 0.542 |",
    "| c40 | Share change | c5 - c1 | -4.7 | pp | -4.7 |",
    "",
    "[^s1]: provider=ceewire; doc=d1; page=4",
    "[^s2]: provider=ceewire; doc=d1; page=8",
    "[^s3]: provider=ceewire; doc=d1; page=85",
    "",
  ].join("\n");
  const agent = { _tag: "Agent", harness: "claude-code" } as const;
  const analyst = { _tag: "Analyst", device: "laptop" } as const;
  const range = (from: number, to: number, author: typeof agent | typeof analyst) => ({ from, to, author, at: "2026-12-21T10:00:00.000Z", version: "v" });
  const swap = calc.indexOf("[^s3] |");
  const s3line = calc.indexOf("[^s3]:");
  // i6 moved from s2 to a new s3: its marker swapped and the new footnote line are the analyst's.
  const split = calcFixes(calc, [range(0, calc.length, agent), range(swap + 3, swap + 4, analyst), range(s3line, s3line + 41, analyst)]);
  assert.deepEqual([...split.sources].map(([id, labels]) => [id, [...labels]]), [["i6", ["s3"]]]);
  assert.deepEqual([...split.rows].sort(), ["c40", "c5", "i6"]);
  // s1 changed in place: both its inputs, and what rests on them.
  const page4 = calc.indexOf("page=4");
  const inPlace = calcFixes(calc, [range(page4 + 5, page4 + 6, analyst)]);
  assert.deepEqual([...inPlace.sources.keys()], ["i1", "i2"]);
  assert.deepEqual([...inPlace.rows].sort(), ["c1", "c40", "i1", "i2"]);
  assert.equal(calcFixes(calc, [range(0, calc.length, agent)]).rows.size, 0);

  const text = `Share 54.2%[^c5], before 58.9%[^c1].[^s9]\n\n[^c5]: calc=${calcPath}#c5\n[^c1]: calc=${calcPath}#c1\n[^s9]: provider=sec; doc=d2\n`;
  const cites: Array<Citation> = [
    { id: "c5", number: 1, kind: "calc", fields: { calc: `${calcPath}#c5` }, text: "" },
    { id: "c1", number: 2, kind: "calc", fields: { calc: `${calcPath}#c1` }, text: "" },
    { id: "s9", number: 3, kind: "provider", fields: { provider: "sec" }, text: "" },
  ];
  assert.deepEqual(citedCalcFiles(cites), [calcPath]);
  const order = marksInOrder(text, cites);
  const dotted = [...analystMarks(text, [range(0, text.length, agent)], order, new Map([[calcPath, split]]))];
  assert.deepEqual(dotted, [text.indexOf("[^c5]")]);
});

test("a mark in the front matter isn't one, so the prose's are counted as the renderer has them", () => {
  const fronted = "---\nquestion: Is 15.5%[^s1] enough?\n---\n\nIt is 15.5%.[^s1]\n";
  const s1: Citation = { id: "s1", number: 1, kind: "provider", fields: {}, text: "" };
  assert.deepEqual(marksInOrder(fronted, [s1]).map((m) => [m.at, m.ordinal]), [[fronted.lastIndexOf("[^s1]"), 0]]);
});
