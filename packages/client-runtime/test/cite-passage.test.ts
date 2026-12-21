import { test } from "node:test";
import assert from "node:assert/strict";
import { addCitationProblem } from "../src/cite-picker.ts";
import { markerGoes, markerPlace, markerProblem, passageCard } from "../src/cite-passage.ts";

// Cite from a document (docs/ui/slice-2.md#7-cite-from-a-document): what the
// Cite this passage card says about a selection, and where Into this note puts
// the marker when the note isn't being edited.

test("a selection in one page of the original column can be cited, with its character count", () => {
  assert.deepEqual(passageCard({ text: "  депозити от клиенти\n  в размер на 617 636 хил. лв. ", columns: ["original"], pages: [107] }), {
    kind: "cite",
    passage: { quote: "депозити от клиенти в размер на 617 636 хил. лв.", page: 107 },
    count: "48 of 500 characters",
  });
  // A document without pages, shown from where the Host doesn't know: the Host finds where it is.
  assert.deepEqual(passageCard({ text: "Дивидент 0,42 лв.", columns: ["original"], pages: [undefined] }), {
    kind: "cite",
    passage: { quote: "Дивидент 0,42 лв." },
    count: "17 of 500 characters",
  });
  // Nothing selected, or only spaces: no card.
  assert.equal(passageCard({ text: " \n ", columns: ["original"], pages: [107] }), undefined);
});

test("a selection running onto the next page is cited at both pages", () => {
  assert.deepEqual(passageCard({ text: "Кредитите нарастват\nс 12% през годината.", columns: ["original", "original"], pages: [107, 108] }), {
    kind: "cite",
    passage: { quote: "Кредитите нарастват с 12% през годината.", page: 107, pageEnd: 108 },
    count: "40 of 500 characters",
  });
});

test("in a document without pages, the card says which of the quote's repeats was selected, from where the shown text starts", () => {
  // The shown text starts 120 characters in; the quote is in it once before the selection, written differently.
  const card = passageCard({
    text: "0,42 лв. на акция",
    columns: ["original"],
    pages: [undefined],
    shown: { from: 120, before: "Дивидентът е 0,42 ЛВ. на  акция за 2024.\nЗа 2025 дивидентът е " },
  });
  assert.deepEqual(card, { kind: "cite", passage: { quote: "0,42 лв. на акция", shownFrom: 120, occurrence: 1 }, count: "17 of 500 characters" });
  // Selected at the start of the shown text: the first one from there.
  assert.deepEqual(passageCard({ text: "0,42 лв.", columns: ["original"], pages: [undefined], shown: { from: 0, before: "" } }), {
    kind: "cite",
    passage: { quote: "0,42 лв.", shownFrom: 0, occurrence: 0 },
    count: "8 of 500 characters",
  });
});

test("a selection in the translation, or over 500 characters, or across pages apart, says why it can't be cited", () => {
  assert.deepEqual(passageCard({ text: "Customer deposits", columns: ["translation"], pages: [107] }), {
    kind: "refused",
    count: "17 of 500 characters",
    why: "Select in the original column: a citation quotes the document as filed, not its translation.",
  });
  assert.equal(passageCard({ text: "Депозити Customer deposits", columns: ["original", "translation"], pages: [107] })?.kind, "refused");
  assert.deepEqual(passageCard({ text: "д".repeat(501), columns: ["original"], pages: [107] }), {
    kind: "refused",
    count: "501 of 500 characters",
    why: "Too long to cite: 500 characters at most. Select less.",
  });
  assert.equal(passageCard({ text: "д".repeat(500), columns: ["original"], pages: [107] })?.kind, "cite");
  // The cited page and the spot the check found aren't one range.
  assert.deepEqual(passageCard({ text: "Край на стр. 4. Начало на стр. 9.", columns: ["original", "original"], pages: [4, 9] }), {
    kind: "refused",
    count: "33 of 500 characters",
    why: "Select within one page, or pages next to each other: a citation points to a page or a range of pages.",
  });
});

test("why the Host didn't cite the passage", () => {
  assert.equal(addCitationProblem({ _tag: "AddCitationRefused", reason: "tooLong" }), "Too long to cite: 500 characters at most. Select less.");
  assert.equal(
    addCitationProblem({ _tag: "AddCitationRefused", reason: "notInDocument" }),
    "The passage isn’t in the document where it was selected. Select it again in the original column.",
  );
  assert.equal(addCitationProblem({ _tag: "AddCitationRefused", reason: "unreachable" }), "Couldn’t reach the provider to find the passage. Try again.");
  assert.equal(
    addCitationProblem({ _tag: "AddCitationRefused", reason: "repeated" }),
    "The passage is in the document more than once, and the Host can’t tell which you selected. Select a longer passage.",
  );
});

const NOTE = [
  "---",
  "kind: note",
  "---",
  "",
  "# Business model",
  "",
  "Deposits were 617,636[^s1] and grew",
  "faster than loans.",
  "",
  "- Loans 33,784.[^s2]",
  "- Other.",
  "",
  "| Item | Value |",
  "|---|---|",
  "| Deposits | 617,636[^s1] |",
  "",
  "Last paragraph.  ",
  "",
  "[^s1]: provider=ceewire; doc=d1; page=107; as_of=x",
  "[^s2]: provider=ceewire; doc=d1; page=4; as_of=x",
  "",
].join("\n");

test("Into this note says where the marker goes: at the cursor while editing, else at the end of the paragraph", () => {
  assert.equal(markerGoes(true), "The marker goes at your cursor in the note");
  assert.equal(markerGoes(false), "The marker goes at the end of the paragraph you came from");
});

test("Into this note puts the marker at the end of the paragraph the analyst came from", () => {
  const after = (text: string) => NOTE.indexOf(text) + text.length;
  // A paragraph runs to its blank line.
  assert.equal(markerPlace(NOTE, NOTE.indexOf("[^s1]")), after("faster than loans."));
  // A list item is its own paragraph.
  assert.equal(markerPlace(NOTE, NOTE.indexOf("[^s2]")), after("- Loans 33,784.[^s2]"));
  // In a table, the end of the cell the mark is in.
  assert.equal(markerPlace(NOTE, NOTE.indexOf("[^s1] |")), after("| Deposits | 617,636[^s1]"));
  // From no mark in the note: the end of its last paragraph, before the sources.
  assert.equal(markerPlace(NOTE, undefined), after("Last paragraph."));
  assert.equal(markerPlace("---\nkind: note\n---\n\nOnly text.\n", undefined), "---\nkind: note\n---\n\nOnly text.".length);
});

test("why the marker didn't go in once the passage's source is in the note", () => {
  assert.equal(markerProblem({ _tag: "Disconnected" }), "The source is in the note. The Host isn’t connected.");
  assert.equal(markerProblem({ _tag: "NoteEditRefused", reason: "removed" }), "The file was deleted on disk. Restore it first.");
  assert.equal(markerProblem({ _tag: "NoteEditRefused", reason: "unknownVersion" }), "The source is in the note. The Host couldn’t put its marker in.");
  assert.equal(markerProblem({ _tag: "Defect" }), "The source is in the note. The Host couldn’t put its marker in.");
});
