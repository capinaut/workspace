import { test } from "node:test";
import assert from "node:assert/strict";
import type { AuthorshipRange, Citation } from "@capinaut/contracts";
import { marksInOrder } from "../src/document-display.ts";
import { sectionLinks, type TreeNode } from "../src/section-links.ts";
import { nothingFoundLine, parseSearchTarget, searchFailedLine, searchParts, searchProblemLine, searchOfSelection, searchTargetQuery, sourceOfSelection, sourceOffsets } from "../src/selection-source.ts";

// A small evidence note, with each marker's stretch as the Host sends it (`MarkerHealth.stretch`).
const text = [
  "# Debt",
  "",
  "## 2. Debt Structure",
  "",
  "Loans were 33,784.[^s1] Leverage rose to 3.1x (computed).[^c1][^s2] Management sees it falling.",
  "",
  "As covered above (section 2), the bank loans float.[^n1]",
  "",
  "| Item | Value |",
  "|---|---|",
  "| Leases | 1,000[^s2] |",
  "",
  "[^s1]: provider=ceewire; doc=d1; page=107",
  "[^s2]: provider=ceewire; doc=d1; page=152",
  "[^c1]: calc=calcs/debt.md#c1",
  "[^n1]: note=notes/call.md",
].join("\n");
/** Where `piece` is in the note, from its start to its end. */
const span = (piece: string, n = 0) => {
  let from = text.indexOf(piece);
  for (let k = 0; k < n; k++) from = text.indexOf(piece, from + 1);
  assert.ok(from >= 0, piece);
  return { from, to: from + piece.length };
};
const marker = (mark: string, stretch: string, n = 0) => ({ at: span(mark, n).from, key: `${mark}#${n}`, stretch: span(stretch) });
const citations: Array<Citation> = [
  { id: "s1", number: 1, kind: "provider", fields: {}, text: "", markers: [marker("[^s1]", "Loans were 33,784.[^s1]")] },
  { id: "c1", number: 2, kind: "calc", fields: {}, text: "", markers: [marker("[^c1]", " Leverage rose to 3.1x (computed).[^c1]")] },
  {
    id: "s2",
    number: 3,
    kind: "provider",
    fields: {},
    text: "",
    markers: [marker("[^s2]", " Leverage rose to 3.1x (computed).[^c1][^s2]"), marker("[^s2]", "| Leases | 1,000[^s2] |", 1)],
  },
  { id: "n1", number: 4, kind: "note", fields: {}, text: "", markers: [marker("[^n1]", "As covered above (section 2), the bank loans float.[^n1]")] },
];
const order = marksInOrder(text, citations);
const source = (selected: { from: number; to: number }) => {
  const found = sourceOfSelection(text, order, selected);
  return found._tag === "Citations" ? found.marks.map((m) => m.key) : found;
};

test("a selection in a cited sentence opens that sentence's citation", () => {
  assert.deepEqual(source(span("were 33,784")), ["[^s1]#0"]);
});

test("a selection over two cited sentences lists both, in reading order, stacked marks each", () => {
  assert.deepEqual(source(span("33,784.[^s1] Leverage rose")), ["[^s1]#0", "[^c1]#0", "[^s2]#0"]);
});

test("the text after a sentence's last mark is cited by nothing", () => {
  assert.deepEqual(source(span("Management sees it")), { _tag: "Uncited" });
});

test("in a table, a selection anywhere in the row touches the row's marks", () => {
  assert.deepEqual(source(span("Leases")), ["[^s2]#1"]);
});

test("a footnote cited twice in the selection is listed once, at its first mark", () => {
  assert.deepEqual(source({ from: span("Leverage rose").from, to: span("1,000").to }), ["[^c1]#0", "[^s2]#0", "[^n1]#0"]);
});

test('a selection of "(section 2)" goes to that heading, not to the sentence\'s citation', () => {
  assert.deepEqual(source(span("section 2")), { _tag: "Section", section: "2" });
  assert.deepEqual(source(span("(section 2)")), { _tag: "Section", section: "2" });
  // More than the cross-reference: the sentence's citation.
  assert.deepEqual(source(span("above (section 2), the bank")), ["[^n1]#0"]);
});

test('"(section 9)" with no heading numbered 9 is prose like any other', () => {
  const unnumbered = "See the risks (section 9).[^s1]\n\n[^s1]: provider=ceewire; doc=d1";
  const at = unnumbered.indexOf("section 9");
  const marks = marksInOrder(unnumbered, [{ id: "s1", number: 1, kind: "provider", fields: {}, text: "", markers: [{ at: unnumbered.indexOf("[^s1]"), key: "s1#a", stretch: { from: 0, to: unnumbered.indexOf("[^s1]") + 5 } }] }]);
  const found = sourceOfSelection(unnumbered, marks, { from: at, to: at + "section 9".length });
  assert.deepEqual(found._tag === "Citations" ? found.marks.map((m) => m.key) : found, ["s1#a"]);
});

test("from a Host that sends no stretch, a selection touches a marker only over its own mark", () => {
  const bare = citations.map(({ markers, ...rest }) => ({ ...rest, markers: markers?.map(({ stretch: _stretch, ...m }) => m) }));
  const marks = marksInOrder(text, bare);
  assert.deepEqual(sourceOfSelection(text, marks, span("were 33,784")), { _tag: "Uncited" });
  const found = sourceOfSelection(text, marks, span("33,784.[^s1]"));
  assert.deepEqual(found._tag === "Citations" ? found.marks.map((m) => m.key) : found, ["[^s1]#0"]);
});

// ---- Searching for candidate sources ------------------------------------------

test("an uncited selection is searched for as its words, without the Markdown", () => {
  assert.equal(searchOfSelection(text, order, span("Management sees it falling"), "all"), "Management sees it falling");
  const bold = "Margins **held** at 4%.[^s1]";
  assert.equal(searchOfSelection(bold, [], { from: 0, to: bold.length }, "all"), "Margins held at 4%.");
});

test("Search instead: all of a cited selection, its marks left out, or only its uncited part", () => {
  const selected = span("(computed).[^c1][^s2] Management sees it falling");
  assert.equal(searchOfSelection(text, order, selected, "all"), "(computed). Management sees it falling");
  assert.equal(searchOfSelection(text, order, selected, "uncited"), "Management sees it falling");
  assert.equal(searchOfSelection(text, order, span("Loans were 33,784."), "uncited"), undefined, "all of it is cited");
});

test("Search instead offers the uncited part beside the whole selection only when the selection touches citations and has text they don't vouch for", () => {
  assert.deepEqual(searchParts(text, order, span("(computed).[^c1][^s2] Management sees it falling")), ["uncited", "all"]);
  assert.deepEqual(searchParts(text, order, span("Loans were 33,784.")), ["all"], "all of it is cited");
  assert.deepEqual(searchParts(text, order, span("Management sees it falling")), ["all"], "none of it is cited: the uncited part is the whole");
});

test("a selection that cuts a mark doesn't search for what's left of it", () => {
  const cut = { from: span("Loans were").from, to: span("[^s1]").from + 3 };
  assert.equal(searchOfSelection(text, order, cut, "all"), "Loans were 33,784.");
});

test("a search rides in the URL, with the candidate source opened", () => {
  const target = { selection: { from: 120, to: 348 }, part: "uncited" as const, open: 2 };
  assert.equal(searchTargetQuery(target), "?find=120-348&part=uncited&at=2");
  assert.deepEqual(parseSearchTarget("?find=120-348&part=uncited&at=2"), target);
  assert.deepEqual(parseSearchTarget("?find=5-9"), { selection: { from: 5, to: 9 }, part: "all", open: 0 });
  assert.equal(parseSearchTarget("?c=s1"), undefined);
});

// ---- When nothing is found: whose text it is -----------------------------------

const agent = { _tag: "Agent", harness: "claude-code", sessionId: "s_1" } as const;
const analyst = { _tag: "Analyst", device: "laptop" } as const;
/** The agent wrote the note; the analyst then wrote `edit` on Dec 8. */
const editedBy = (edit: string): Array<AuthorshipRange> => {
  const { from, to } = span(edit);
  return [
    { from: 0, to: from, author: agent, at: "2026-12-01T09:00:00.000Z", version: "v1" },
    { from, to, author: analyst, at: "2026-12-08T15:00:00.000Z", version: "v2" },
    { from: to, to: text.length, author: agent, at: "2026-12-01T09:00:00.000Z", version: "v1" },
  ];
};
const searched = (piece: string, part: "all" | "uncited" = "all") => ({ selection: span(piece), part, open: 0 });

test("nothing found for the agent's text says it's the agent's own analysis", () => {
  assert.equal(
    nothingFoundLine(text, editedBy("Management sees"), order, searched("the bank loans float"), "en-US"),
    "The agent’s own analysis: no document found that discusses this.",
  );
});

test("nothing found for the analyst's own text says it's their judgement, and when they added it", () => {
  assert.equal(
    nothingFoundLine(text, editedBy("Management sees it falling."), order, searched("sees it falling"), "en-US"),
    "Your own judgement, added Dec 8. No document found.",
  );
});

test("nothing found for a selection that is partly each names both parts, the larger first", () => {
  const authorship = editedBy("Management sees it falling.");
  assert.equal(
    nothingFoundLine(text, authorship, order, searched("Leverage rose to 3.1x (computed).[^c1][^s2] Management sees it falling"), "en-US"),
    "Mostly the agent’s analysis, partly your edit on Dec 8. No document found.",
  );
  assert.equal(
    nothingFoundLine(text, authorship, order, searched("[^s2] Management sees it falling"), "en-US"),
    "Mostly your edit on Dec 8, partly the agent’s analysis. No document found.",
  );
});

test("with Search instead on the uncited part, only that part's authorship counts", () => {
  // The cited sentence is the agent's; what was searched is the analyst's.
  assert.equal(
    nothingFoundLine(text, editedBy(" Management sees it falling."), order, searched("(computed).[^c1][^s2] Management sees it falling", "uncited"), "en-US"),
    "Your own judgement, added Dec 8. No document found.",
  );
});

test("text changed on disk outside Capinaut is named as that, not as anyone's", () => {
  const onDisk: Array<AuthorshipRange> = [{ from: 0, to: text.length, author: { _tag: "Disk" }, at: "2026-12-05T09:00:00.000Z", version: "v1" }];
  assert.equal(
    nothingFoundLine(text, onDisk, order, searched("the bank loans float"), "en-US"),
    "Changed on disk outside Capinaut, on Dec 5: no document found that discusses this.",
  );
  assert.equal(nothingFoundLine(text, [], order, searched("the bank loans float"), "en-US"), "No document found that discusses this.");
});

test("a provider out of credits says when they reset; another failure says why", () => {
  const now = new Date("2026-12-08T12:00:00Z");
  const line = (resetsAt?: string) => searchProblemLine({ provider: "ceewire", message: "Rate limit reached.", ...(resetsAt ? { resetsAt } : {}) }, now);
  assert.equal(line("2026-12-08T12:00:30Z"), "ceewire is out of search credits: they reset in under a minute.");
  assert.equal(line("2026-12-08T12:25:00Z"), "ceewire is out of search credits: they reset in 25 min.");
  assert.equal(line("2026-12-08T17:00:00Z"), "ceewire is out of search credits: they reset in 5 h.");
  assert.equal(line("2027-01-01T00:00:00Z"), "ceewire is out of search credits: they reset on 2027-01-01.");
  assert.equal(line(), "ceewire couldn’t search: Rate limit reached.");
});

// ---- Offsets in the rendered note ----------------------------------------------

const at = (from: number, to: number) => ({ start: { offset: from }, end: { offset: to } });
const node = (tagName: string, position: ReturnType<typeof at> | undefined, children: Array<TreeNode>): TreeNode => ({
  type: "element",
  tagName,
  properties: {},
  children,
  ...(position ? { position } : {}),
});
const words = (value: string, position?: ReturnType<typeof at>): TreeNode => ({ type: "text", value, ...(position ? { position } : {}) });

test("the rendered note keeps where each piece of its text is in the Markdown", () => {
  // "Loans were 33,784.[^s1]" in a body that starts 40 characters into the note.
  const mark = node("sup", at(18, 23), [node("a", undefined, [words("1")])]);
  const tree: TreeNode = { type: "root", children: [node("p", at(0, 23), [words("Loans were 33,784.", at(0, 18)), mark])] };
  sourceOffsets(40)()(tree);
  const paragraph = tree.children![0]!;
  assert.deepEqual(paragraph.properties, { dataFrom: 40, dataTo: 63 });
  const [text, sup] = paragraph.children!;
  assert.deepEqual(text, { type: "element", tagName: "span", properties: { dataFrom: 40, dataTo: 58, dataText: true }, children: [words("Loans were 33,784.", at(0, 18))] });
  assert.deepEqual(sup!.properties, { dataFrom: 58, dataTo: 63 });
  // The mark's number is the renderer's, not the note's text: it has no place of its own.
  assert.deepEqual(sup!.children![0]!.children, [words("1")]);
});

test('"(section N)" still links inside text that keeps its place', () => {
  const tree: TreeNode = {
    type: "root",
    children: [node("h2", at(0, 9), [words("2. Debt", at(3, 9))]), node("p", at(11, 31), [words("See above (section 2).", at(11, 33))])],
  };
  sourceOffsets(0)()(tree);
  sectionLinks()(tree);
  const span = tree.children![1]!.children![0]!;
  assert.equal(span.properties!["dataFrom"], 11);
  assert.deepEqual(span.children!.map((c) => c.tagName ?? c.value), ["See above (", "a", ")."]);
});

test("a search that couldn't run says so, never that nothing was found", () => {
  assert.equal(searchFailedLine({ _tag: "NoCompanyToSearch" }), "Couldn’t search: this note names no company with a Dossier, so there are no documents to search.");
  assert.equal(searchFailedLine({ _tag: "DataProvidersNotSetUp" }), "Couldn’t search: the Host has no Data Providers set up, so there are no documents to search.");
  assert.equal(searchFailedLine({ _tag: "NoteNotFound" }), "This note isn’t on the Host any more.");
});
