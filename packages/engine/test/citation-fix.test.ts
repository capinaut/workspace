import { test } from "node:test";
import assert from "node:assert/strict";
import { renderMarkers } from "../src/analyst-markers.ts";
import { applyTextChanges as applyChanges } from "@capinaut/contracts";
import { inputMarkers, nextLabel, planFix, reachOf, relocate } from "../src/citation-fix.ts";

// Source blocks shaped like DUH's (notes/ and calcs/2026-12-08-business-model.md).
const DOC = "doc=f287b91f-fe6e-47f9-a341-549b2d490dc3";
const NOTE_S2 =
  `[^s2]: provider=ceewire; ${DOC}; title=Покана и материали: FY2025 annual consolidated FS, note 46; ` +
  "page=8 (provider locator, report pp.156–158); period=FY2025 and FY2024 comparative; as_of=2026-05-21T11:54:01.108458Z; redistribution=unknown; origin=extracted; method=gemini-ocr";
const CALC_S2 =
  `[^s2]: provider=ceewire; ${DOC}; title="Покана и материали — FY2025 annual consolidated FS, note 46"; page=8; ` +
  "chunk_id=e86a9e56-1c36-407e-90b2-2267bce5532a; as_of=2026-05-21T11:54:01.108458Z; redistribution=unknown; origin=extracted; method=gemini-ocr; tool=search_documents";

test("relocate replaces a page locator whole and keeps every other byte", () => {
  assert.equal(relocate(NOTE_S2, { page: 85 }), NOTE_S2.replace("page=8 (provider locator, report pp.156–158)", "page=85"));
});

test("relocate writes a character range in place of a page and its chunk", () => {
  assert.equal(
    relocate(CALC_S2, { charStart: 120417, charEnd: 120731 }),
    CALC_S2.replace("page=8; chunk_id=e86a9e56-1c36-407e-90b2-2267bce5532a", "char_start=120417; char_end=120731"),
  );
});

test("relocate reads a quoted value with a semicolon as one field", () => {
  const block = '[^s4]: provider=sec; doc=d1; title="Segments; note 46"; section="Page 12; Segment note"; page=8; period=FY2025; as_of=2026-01-01; redistribution=unknown; origin=as_filed';
  assert.equal(relocate(block, { page: 85 }), block.replace("page=8", "page=85"));
});

test("relocate replaces locator keys across continuation lines", () => {
  const block = "[^s5]: provider=ceewire; doc=d1; title=Annual report;\n    page=n/a (provider section Page 8, report pp.82–83); page_end=9;\n    period=FY2025; as_of=2026-01-01; redistribution=unknown; origin=as_filed\n";
  assert.equal(
    relocate(block, { page: 11 }),
    "[^s5]: provider=ceewire; doc=d1; title=Annual report;\n    page=11;\n    period=FY2025; as_of=2026-01-01; redistribution=unknown; origin=as_filed\n",
  );
});

test("relocate keeps a table cell and a section naming a printed page, and drops one naming the provider's page", () => {
  const block = "[^s6]: provider=sec; doc=d1; page=4; section=Page 4; table=Segments; row=Banking; column=FY2025; period=FY2025; as_of=2026-01-01; redistribution=unknown; origin=as_filed";
  assert.equal(relocate(block, { page: 85 }), block.replace("page=4; section=Page 4;", "page=85;"));
  const printed = "[^s7]: provider=sec; doc=d1; section=report p.156; page=4; as_of=2026-01-01; redistribution=unknown; origin=as_filed";
  assert.equal(relocate(printed, { page: 85 }), printed.replace("page=4", "page=85"));
});

test("relocate adds the spot in key order when the block has no locator", () => {
  const block = "[^s8]: provider=sec; doc=d1; title=10-K; filed=2026-02-01; period=FY2025; as_of=2026-01-01; redistribution=unknown; origin=as_filed; x_quote=\"Revenue was 1,234\"";
  assert.equal(relocate(block, { page: 85 }), block.replace("filed=", "page=85; filed="));
  const bare = "[^s9]: provider=sec; doc=d1";
  assert.equal(relocate(bare, { charStart: 5, charEnd: 40 }), "[^s9]: provider=sec; doc=d1; char_start=5; char_end=40");
});

test("relocate reads leniently a block the grammar refuses", () => {
  const block = '[^s3]: provider=ceewire; doc=d1; title=Report "FY25" annual; page=8; as_of=2026-01-01; redistribution=unknown; origin=as_filed';
  assert.equal(relocate(block, { page: 85 }), block.replace("page=8", "page=85"));
});

test("nextLabel is one past the highest label of its kind, gaps and all", () => {
  const text = "A.[^s1] B.[^s10][^n2] C.[^s3]\n\n[^s1]: provider=sec; doc=d1\n[^s3]: provider=sec; doc=d2\n[^s10]: provider=sec; doc=d3\n[^n2]: note=notes/x.md\n";
  assert.equal(nextLabel(text, "s"), "s11");
  assert.equal(nextLabel(text, "n"), "n3");
  assert.equal(nextLabel(text, "a"), "a1");
});

const NOTE = [
  "# Business model",
  "",
  "Banking made 334,954.[^s2] Retail made 193,202.[^s1]",
  "",
  "| Segment | FY2024 | FY2025 |",
  "| --- | --- | --- |",
  "| Banking | 334,954[^s2] | 416,777[^s2] |",
  "",
  "[^s1]: provider=ceewire; doc=d1; page=4; as_of=2026-01-01; redistribution=unknown; origin=as_filed",
  NOTE_S2,
  "[^s10]: provider=ceewire; doc=d9; page=2; as_of=2026-01-01; redistribution=unknown; origin=as_filed",
  "",
].join("\n");
const at = (text: string, marker: string, nth = 0) => {
  let i = -1;
  for (let n = 0; n <= nth; n++) i = text.indexOf(marker, i + 1);
  assert.ok(i >= 0, `${marker} #${nth} is in the text`);
  return i;
};
const s2Markers = [at(NOTE, "[^s2]", 0), at(NOTE, "[^s2]", 1), at(NOTE, "[^s2]", 2)];

test("planFix changes the footnote in place when every marker fails where it points, the spot showing only some", () => {
  const plan = planFix({ text: NOTE, label: "s2", failing: s2Markers, moving: [s2Markers[0]!], spot: { page: 85 }, date: "2026-12-21" });
  const fixed = NOTE_S2.replace("page=8 (provider locator, report pp.156–158)", "page=85");
  assert.equal(plan.inPlace, true);
  assert.equal(plan.newLabel, undefined);
  assert.equal(applyChanges(NOTE, plan.changes), NOTE.replace(NOTE_S2, fixed));
  assert.deepEqual(plan.changes, [{ from: at(NOTE, "page=8 ("), to: at(NOTE, "; period=FY2025"), insert: "page=85" }]);
  assert.deepEqual(plan.removed, [NOTE_S2]);
  assert.deepEqual(plan.added, ["<!-- analyst 2026-12-21 -->", fixed, "<!-- /analyst -->"]);
});

test("planFix adds a new footnote after the old one and swaps only the moving markers", () => {
  const plan = planFix({ text: NOTE, label: "s2", failing: [s2Markers[2]!], moving: [s2Markers[2]!], spot: { page: 85 }, date: "2026-12-21" });
  const added = NOTE_S2.replace("[^s2]:", "[^s11]:").replace("page=8 (provider locator, report pp.156–158)", "page=85");
  assert.equal(plan.inPlace, false);
  assert.equal(plan.newLabel, "s11");
  assert.equal(
    applyChanges(NOTE, plan.changes),
    NOTE.replace("416,777[^s2]", "416,777[^s11]").replace(`${NOTE_S2}\n`, `${NOTE_S2}\n${added}\n`),
  );
  assert.deepEqual(plan.removed, []);
  assert.deepEqual(plan.added, ["<!-- analyst 2026-12-21 -->", added, "<!-- /analyst -->"]);
});

test("planFix gives a moved provider source the next s label, whatever the old footnote's label (#54 rule 13)", () => {
  const text = NOTE.replaceAll("[^s2]", "[^fy24]");
  const failing = [at(text, "[^fy24]", 2)];
  const plan = planFix({ text, label: "fy24", failing, moving: failing, spot: { page: 85 }, date: "2026-12-21" });
  assert.equal(plan.newLabel, "s11");
});

test("planFix keeps a failing marker the spot doesn't show on the old footnote when another still verifies there", () => {
  const plan = planFix({ text: NOTE, label: "s2", failing: [s2Markers[1]!, s2Markers[2]!], moving: [s2Markers[2]!], spot: { page: 85 }, date: "2026-12-21" });
  assert.equal(plan.inPlace, false);
  assert.equal(applyChanges(NOTE, plan.changes).match(/\[\^s2\](?!:)/g)?.length, 2);
  assert.ok(applyChanges(NOTE, plan.changes).includes("416,777[^s11]"));
});

test("planFix refuses a moving marker that doesn't fail where the footnote points", () => {
  assert.throws(() => planFix({ text: NOTE, label: "s2", failing: [s2Markers[2]!], moving: [s2Markers[1]!, s2Markers[2]!], spot: { page: 85 }, date: "2026-12-21" }));
});

test("planFix refuses an offset that isn't a marker of the footnote, nothing to move, or no spot", () => {
  assert.throws(() => planFix({ text: NOTE, label: "s2", failing: [at(NOTE, "[^s1]")], moving: [at(NOTE, "[^s1]")], spot: { page: 85 }, date: "2026-12-21" }));
  assert.throws(() => planFix({ text: NOTE, label: "s2", failing: s2Markers, moving: [], spot: { page: 85 }, date: "2026-12-21" }));
  assert.throws(() => planFix({ text: NOTE, label: "s2", failing: s2Markers, moving: s2Markers, spot: {}, date: "2026-12-21" }));
});

test("planFix doesn't count a [^label] in code as a marker: the others moving is every marker", () => {
  const text = NOTE.replace("| Segment |", "```\nWrite 334,954[^s2] for a mark.\n```\n\nInline `[^s2]` too.\n\n| Segment |");
  const markers = [at(text, "[^s2]", 0), at(text, "[^s2]", 3), at(text, "[^s2]", 4)];
  const plan = planFix({ text, label: "s2", failing: markers, moving: [markers[0]!], spot: { page: 85 }, date: "2026-12-21" });
  assert.equal(plan.inPlace, true);
  assert.throws(() => planFix({ text, label: "s2", failing: [at(text, "[^s2]", 1)], moving: [at(text, "[^s2]", 1)], spot: { page: 85 }, date: "2026-12-21" }));
});

test("planFix moves markers to an identical source already in the file instead of adding one", () => {
  const same = NOTE_S2.replace("[^s2]:", "[^s7]:").replace("page=8 (provider locator, report pp.156–158)", "page=85");
  const text = `${NOTE}${same}\n`;
  const plan = planFix({ text, label: "s2", failing: [s2Markers[0]!], moving: [s2Markers[0]!], spot: { page: 85 }, date: "2026-12-21" });
  assert.equal(plan.inPlace, false);
  assert.equal(plan.newLabel, "s7");
  assert.equal(applyChanges(text, plan.changes), text.replace("334,954.[^s2]", "334,954.[^s7]"));
  assert.deepEqual(plan.added, []);
});

/** The numbers of a text, outside markers and the locator keys a spot replaces. */
const numbersOutsideLocators = (text: string): Array<string> =>
  text
    .replace(/\[\^[A-Za-z0-9_-]+\]/g, "")
    .replace(/\b(?:page|page_end|char_start|char_end|chunk_id)=[^;\n]*/g, "")
    .match(/\d[\d,.]*/g) ?? [];

test("a fix never changes a number: every number outside the replaced locator keys stays, in place or split", () => {
  const text = [
    "# Figures 2025",
    "",
    "Banking made 334,954[^s2] of 617,636 (54.2%)[^s1] in FY2024 and 416,777.[^s2]",
    "",
    "| Banking | 1,234.5[^s2] | (2,345)[^s2][^s1] | -3.4% |",
    "",
    "[^s1]: provider=ceewire; doc=d1; page=4; as_of=2026-01-01; redistribution=unknown; origin=as_filed",
    NOTE_S2,
    "",
  ].join("\n");
  const staying = [at(text, "[^s2]", 0), at(text, "[^s2]", 1)];
  const moving = [at(text, "[^s2]", 2), at(text, "[^s2]", 3)];
  const split = planFix({ text, label: "s2", failing: moving, moving, spot: { charStart: 120417, charEnd: 120731 }, date: "2026-12-21" });
  const splitText = applyChanges(text, split.changes);
  const added = split.added.slice(1, -1).join("\n");
  assert.ok(splitText.includes(`${added}\n`));
  assert.deepEqual(numbersOutsideLocators(splitText.replace(`${added}\n`, "")), numbersOutsideLocators(text));

  const inPlace = planFix({ text, label: "s2", failing: [...staying, ...moving], moving, spot: { page: 85 }, date: "2026-12-21" });
  assert.equal(inPlace.inPlace, true);
  assert.deepEqual(numbersOutsideLocators(applyChanges(text, inPlace.changes)), numbersOutsideLocators(text));
  assert.ok(numbersOutsideLocators(text).includes("334,954") && numbersOutsideLocators(text).includes("1,234.5"));
});

const input = (id: string, what: string, value: string, source: string) => `| ${id} | ${what} | ${value} | BGN k | 2024-01-01..2024-12-31 | ${source} |`;
const calc = (id: string, what: string, formula: string) => `| ${id} | ${what} | ${formula} | 1.0 | % | 1.0 |`;
const CALC = [
  "---",
  "kind: calc",
  "---",
  "# Business model",
  "",
  "## Inputs",
  "",
  "| id | input | value | unit | period | source |",
  "|---|---|---:|---|---|---|",
  input("i1", "Banking FY2023", "350,601", "[^s1]"),
  input("i2", "Total FY2023", "595,176", "[^s1]"),
  input("i6", "Banking FY2024 (cites [^s2] in its name)", "334,954", "[^s2]"),
  input("i7", "Total FY2024", "617,636", "[^s2]"),
  input("i11", "Banking FY2025", "416,777", "[^s2]"),
  input("i12", "Total FY2025", "681,853", "[^s2]"),
  input("i13", "Retail FY2025", "213,412", "[^s2] [^s1]"),
  "",
  "## Calculations",
  "",
  "| id | what | formula | result | unit | exact |",
  "|---|---|---|---:|---|---|",
  calc("c1", "Banking share FY2023", "i1 / i2"),
  calc("c5", "Banking share FY2024", "i6 / i7"),
  calc("c9", "Banking share FY2025", "i11 / i12"),
  calc("c10", "Retail share FY2025", "i13 / i12"),
  calc("c13", "Banking growth FY2025", "i11 / i6 - 1"),
  calc("c40", "Share change FY2025", "c9 - c5"),
  calc("c41", "Change in share change", "c40 * 2"),
  "",
  "[^s1]: provider=ceewire; doc=d1; page=4; as_of=2026-01-01; redistribution=unknown; origin=as_filed",
  CALC_S2,
  "",
].join("\n");

test("inputMarkers finds a footnote's marker in the source cell of each input row", () => {
  const source = "334,954 | BGN k | 2024-01-01..2024-12-31 | ";
  assert.deepEqual(inputMarkers(CALC, "s2", ["i6", "i13"]), [at(CALC, source) + source.length, at(CALC, "[^s2] [^s1]")]);
  assert.deepEqual(inputMarkers(CALC, "s2", ["i1"]), []);
});

test("planFix in a calc file counts only the inputs' source cells as markers: a [^s2] in an input's name isn't one", () => {
  const all = inputMarkers(CALC, "s2", ["i6", "i7", "i11", "i12", "i13"]);
  const plan = planFix({ text: CALC, label: "s2", markers: all, failing: all, moving: all.slice(0, 2), spot: { page: 85 }, date: "2026-12-21" });
  assert.equal(plan.inPlace, true);
  assert.deepEqual(plan.removed, [CALC_S2]);
});

test("planFix in a calc file swaps the moving inputs' source cells and adds the footnote", () => {
  const moving = inputMarkers(CALC, "s2", ["i6", "i7"]);
  const plan = planFix({ text: CALC, label: "s2", failing: moving, moving, spot: { charStart: 100, charEnd: 180 }, date: "2026-12-21" });
  const added = CALC_S2.replace("[^s2]:", "[^s3]:").replace("page=8; chunk_id=e86a9e56-1c36-407e-90b2-2267bce5532a", "char_start=100; char_end=180");
  assert.equal(plan.newLabel, "s3");
  assert.equal(
    applyChanges(CALC, plan.changes),
    CALC.replace("334,954 | BGN k | 2024-01-01..2024-12-31 | [^s2]", "334,954 | BGN k | 2024-01-01..2024-12-31 | [^s3]")
      .replace("617,636 | BGN k | 2024-01-01..2024-12-31 | [^s2]", "617,636 | BGN k | 2024-01-01..2024-12-31 | [^s3]")
      .replace(`${CALC_S2}\n`, `${CALC_S2}\n${added}\n`),
  );
});

test("reachOf lists the calcs resting on the moving inputs, transitively, and the marks citing them in each note", () => {
  const calcPath = "calcs/2026-12-08-business-model.md";
  const notes = [
    {
      path: "notes/2026-12-08-business-model.md",
      text: "Banking was 54.2%[^c5] then 61.1%[^c9]; the share rose 6.9 points.[^c40]\n\n| Bank | 54.2%[^c5] |\n\n" +
        `[^c5]: calc=${calcPath}#c5\n[^c9]: calc=${calcPath}#c9\n[^c40]: calc=${calcPath}#c40\n`,
    },
    { path: "notes/2026-12-08-valuation.md", text: `Retail was 31.3%.[^c10]\n\n[^c10]: calc=${calcPath}#c10\n` },
    { path: "notes/2026-12-08-indebtedness.md", text: "Leverage was 54.2%.[^c5]\n\n[^c5]: calc=calcs/2026-12-08-indebtedness.md#c5\n" },
  ];
  assert.deepEqual(reachOf({ calcPath, calcText: CALC, inputs: ["i6", "i7"], notes }), {
    calcs: [
      { id: "c5", what: "Banking share FY2024" },
      { id: "c13", what: "Banking growth FY2025" },
      { id: "c40", what: "Share change FY2025" },
      { id: "c41", what: "Change in share change" },
    ],
    notes: [{ path: "notes/2026-12-08-business-model.md", marks: 3 }],
  });
});

/** The file on disk after a fix: the text its changes insert is the analyst's. */
const onDisk = (text: string, changes: ReadonlyArray<{ from: number; to: number; insert: string }>) => {
  let shift = 0;
  const ranges = changes.map((c) => {
    const from = c.from + shift;
    shift += c.insert.length - (c.to - c.from);
    return { from, to: from + c.insert.length, author: { _tag: "Analyst" as const, device: "d" }, at: "2026-12-21T10:00:00.000Z", version: "v" };
  });
  return renderMarkers(applyChanges(text, changes), ranges);
};

test("on disk a split fix has its new footnote wrapped whole and the marker swap unwrapped, as `added` shows", () => {
  const plan = planFix({ text: NOTE, label: "s2", failing: [s2Markers[2]!], moving: [s2Markers[2]!], spot: { page: 85 }, date: "2026-12-21" });
  const disk = onDisk(NOTE, plan.changes);
  assert.ok(disk.includes(`| 416,777[^s11] |`));
  assert.ok(disk.includes(`${NOTE_S2}\n${plan.added.join("\n")}\n`));
});

test("on disk a split of the footnote on the file's last line, with no line break after it, leaves the old footnote unwrapped", () => {
  const text = NOTE.replace(/\n\[\^s10\]:.*\n$/, "");
  assert.ok(text.endsWith(NOTE_S2));
  const plan = planFix({ text, label: "s2", failing: [s2Markers[2]!], moving: [s2Markers[2]!], spot: { page: 85 }, date: "2026-12-21" });
  const disk = onDisk(text, plan.changes);
  assert.ok(disk.includes(`[^s1]: provider=ceewire; doc=d1; page=4; as_of=2026-01-01; redistribution=unknown; origin=as_filed\n${NOTE_S2}\n${plan.added.join("\n")}`));
});
