import { test } from "node:test";
import assert from "node:assert/strict";
import { addCitationProblem } from "../src/cite-picker.ts";
import type { Citation } from "@capinaut/contracts";
import { marksInOrder } from "../src/document-display.ts";
import { editorCursorAt, markCitedFrom, markerGoes, markerPlace, markerProblem, passageCard, type SelectedColumn } from "../src/cite-passage.ts";

// Cite from a document (docs/ui/slice-2.md#7-cite-from-a-document): what the
// Cite this passage card says about a selection, and where Into this note puts
// the marker when the note isn't being edited.

/** What's selected in a column: the original or the translation of a page (undefined: a document without pages). */
const original = (text: string, page: number | undefined, shown?: SelectedColumn["shown"]) =>
  ({ column: "original", page, text, ...(shown ? { shown } : {}) }) as const;
const translation = (text: string, page: number | undefined) => ({ column: "translation", page, text }) as const;

test("a selection in one page of the original column can be cited, with its character count", () => {
  assert.deepEqual(passageCard({ columns: [original("  депозити от клиенти\n  в размер на 617 636 хил. лв. ", 107)] }), {
    kind: "cite",
    passage: { quote: "депозити от клиенти в размер на 617 636 хил. лв.", page: 107 },
    count: "48 of 500 characters",
  });
  // A document without pages, shown from where the Host doesn't know: the Host finds where it is.
  assert.deepEqual(passageCard({ columns: [original("Дивидент 0,42 лв.", undefined)] }), {
    kind: "cite",
    passage: { quote: "Дивидент 0,42 лв." },
    count: "17 of 500 characters",
  });
  // Nothing selected, or only spaces: no card.
  assert.equal(passageCard({ columns: [original(" \n ", 107)] }), undefined);
});

test("a selection running onto the next page is cited at both pages", () => {
  assert.deepEqual(passageCard({ columns: [original("Кредитите нарастват", 107), original("с 12% през годината.", 108)] }), {
    kind: "cite",
    passage: { quote: "Кредитите нарастват с 12% през годината.", page: 107, pageEnd: 108 },
    count: "40 of 500 characters",
  });
});

test("a column the selection only touches, with nothing selected in it, isn't counted", () => {
  // A triple-click on a page's last paragraph ends the selection at the start of the next page's columns.
  assert.deepEqual(passageCard({ columns: [original("Ликвидността е висока.\n", 107), translation("", 107), original("", 108)] }), {
    kind: "cite",
    passage: { quote: "Ликвидността е висока.", page: 107 },
    count: "22 of 500 characters",
  });
  // In a document without pages, the one column holding the selection still says where it was selected.
  assert.deepEqual(passageCard({ columns: [original("0,42 лв.", undefined, { from: 0, before: "" }), original(" ", undefined)] }), {
    kind: "cite",
    passage: { quote: "0,42 лв.", shownFrom: 0, occurrence: 0 },
    count: "8 of 500 characters",
  });
});

test("side by side, a selection from one page's original to the next page's quotes the originals, past the translation between them", () => {
  assert.deepEqual(
    passageCard({ columns: [original("Кредитите нарастват", 107), translation("Loans grow", 107), original("с 12% през годината.", 108)] }),
    { kind: "cite", passage: { quote: "Кредитите нарастват с 12% през годината.", page: 107, pageEnd: 108 }, count: "40 of 500 characters" },
  );
});

test("in a document without pages, the card says which of the quote's repeats was selected, from where the shown text starts", () => {
  // The shown text starts 120 characters in; the quote is in it once before the selection, written differently.
  const card = passageCard({
    columns: [original("0,42 лв. на акция", undefined, { from: 120, before: "Дивидентът е 0,42 ЛВ. на  акция за 2024.\nЗа 2025 дивидентът е " })],
  });
  assert.deepEqual(card, { kind: "cite", passage: { quote: "0,42 лв. на акция", shownFrom: 120, occurrence: 1 }, count: "17 of 500 characters" });
  // Selected at the start of the shown text: the first one from there.
  assert.deepEqual(passageCard({ columns: [original("0,42 лв.", undefined, { from: 0, before: "" })] }), {
    kind: "cite",
    passage: { quote: "0,42 лв.", shownFrom: 0, occurrence: 0 },
    count: "8 of 500 characters",
  });
});

test("in a chunk the Host doesn't know the start of, the card says where it was read, for the Host to find on citing", () => {
  const card = passageCard({ columns: [original("0,42 лв. на акция", undefined, { at: { chunk_id: "c2" }, before: "Дивидентът е 0,42 лв. на акция за 2024.\n" })] });
  assert.deepEqual(card, { kind: "cite", passage: { quote: "0,42 лв. на акция", shownAt: { chunk_id: "c2" }, occurrence: 1 }, count: "17 of 500 characters" });
});

test("a selection in pages read without page marks is cited at all of them, for the Host to narrow", () => {
  const card = passageCard({ columns: [{ column: "original", page: 107, pageEnd: 108, text: "с 12% през годината." }] });
  assert.deepEqual(card, { kind: "cite", passage: { quote: "с 12% през годината.", page: 107, pageEnd: 108 }, count: "20 of 500 characters" });
  // Running on into the next page's text: the pages from the first to the last.
  assert.deepEqual(passageCard({ columns: [{ column: "original", page: 107, pageEnd: 108, text: "годината." }, original("Ликвидността", 109)] }), {
    kind: "cite",
    passage: { quote: "годината. Ликвидността", page: 107, pageEnd: 109 },
    count: "22 of 500 characters",
  });
});

test("a selection in the translation, or over 500 characters, or across pages apart, says why it can't be cited", () => {
  const inTranslation = "Select in the original column: a citation quotes the document as filed, not its translation.";
  assert.deepEqual(passageCard({ columns: [translation("Customer deposits", 107)] }), { kind: "refused", count: "17 of 500 characters", why: inTranslation });
  // Starting or ending in the translation.
  assert.deepEqual(passageCard({ columns: [original("Депозити", 107), translation("Customer deposits", 107)] }), {
    kind: "refused",
    count: "26 of 500 characters",
    why: inTranslation,
  });
  assert.equal(passageCard({ columns: [translation("deposits", 107), original("Кредитите", 108)] })?.kind, "refused");
  assert.deepEqual(passageCard({ columns: [original("д".repeat(501), 107)] }), {
    kind: "refused",
    count: "501 of 500 characters",
    why: "Too long to cite: 500 characters at most. Select less.",
  });
  assert.equal(passageCard({ columns: [original("д".repeat(500), 107)] })?.kind, "cite");
  // The cited page and the spot the check found aren't one range.
  assert.deepEqual(passageCard({ columns: [original("Край на стр. 4.", 4), original("Начало на стр. 9.", 9)] }), {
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
  // With no mark of the opened footnote to go by: where the marker really goes.
  assert.equal(markerGoes(false, false), "The marker goes at the end of the note, before its sources");
});

test("once the opened mark's sentence is reworded, the marker goes by its footnote's only mark; with more, by none", () => {
  const before = "Loans grew.[^s1]\n\nDeposits too.[^s2] Again.[^s2]\n\n[^s1]: provider=ceewire; doc=d1\n[^s2]: provider=ceewire; doc=d1\n";
  const after = before.replace("Loans grew.", "Loans grew fast.").replace("Deposits too.", "Deposits grew too.");
  const s = (id: string, keys: ReadonlyArray<string>): Citation => ({
    id, number: 1, kind: "provider", fields: {}, text: "",
    markers: keys.map((key, i) => ({ at: [...after.matchAll(new RegExp(`\\[\\^${id}\\](?!:)`, "g"))][i]!.index, key })),
  });
  // Rechecked: the reworded sentences' marks have new keys.
  const order = marksInOrder(after, [s("s1", ["s1#new"]), s("s2", ["s2#new", "s2#b"])]);
  assert.equal(markCitedFrom(order, "s1", "s1#old")?.at, after.indexOf("[^s1]"));
  assert.equal(markCitedFrom(order, "s2", "s2#old"), undefined);
  // A key a mark has: that mark; no key (from Sources): the footnote's first.
  assert.equal(markCitedFrom(order, "s2", "s2#b")?.at, after.lastIndexOf("[^s2]\n\n"));
  assert.equal(markCitedFrom(order, "s2", undefined)?.at, after.indexOf("[^s2]"));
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

test("from no mark, the marker never goes in the front matter", () => {
  const text = "---\nkind: note\n---\n\n[^s1]: provider=ceewire; doc=d1; page=4; as_of=x\n";
  assert.equal(markerPlace(text, undefined), "---\nkind: note\n---\n".length);
});

test("in a table row, the marker goes inside the last cell, never after the row's closing pipe", () => {
  const text = "Intro.\n\n| Item | Value |\n|---|---|\n| Deposits | 617,636 |[^s1]\n\n[^s1]: provider=ceewire; doc=d1; page=4; as_of=x\n";
  assert.equal(markerPlace(text, text.indexOf("[^s1]")), text.indexOf("617,636") + "617,636".length);
  // The row the note ends with.
  const last = "| Item | Value |\n|---|---|\n| Deposits | 617,636[^s1] |";
  assert.equal(markerPlace(last, last.indexOf("[^s1]")), last.indexOf("[^s1]") + "[^s1]".length);
});

test("from no mark, a note ending with a table row gets the marker inside the row's last cell", () => {
  const text = "Intro.\n\n| Item | Value |\n|---|---|\n| Deposits | 617,636 |\n\n[^s1]: provider=ceewire; doc=d1; page=4; as_of=x\n";
  assert.equal(markerPlace(text, undefined), text.indexOf("617,636") + "617,636".length);
});

test("in a table's header row, the marker goes inside its last cell, the delimiter row below it", () => {
  const text = "| Metric | Value |[^s1]\n|---|---|\n| Deposits | 617,636 |\n";
  assert.equal(markerPlace(text, text.indexOf("[^s1]")), "| Metric | Value".length);
});

test("in a row without a closing pipe, a mark starting the last cell keeps the marker in that cell", () => {
  const text = "| Item | Value |\n|---|---|\n| Deposits | [^s1]\n";
  assert.equal(markerPlace(text, text.indexOf("[^s1]")), text.indexOf("[^s1]") + "[^s1]".length);
});

test("a list item wrapped onto more lines ends at its last line; a heading ends at its own line", () => {
  const text = "- Loans grew[^s1]\n  strongly this year.\n- Other.\n\n## Funding[^s2]\nDeposits grew.\n";
  assert.equal(markerPlace(text, text.indexOf("[^s1]")), text.indexOf("strongly this year.") + "strongly this year.".length);
  assert.equal(markerPlace(text, text.indexOf("[^s2]")), text.indexOf("[^s2]") + "[^s2]".length);
});

test("while the note is edited, the cursor starts where Into this note would put the marker, in the editor's text", () => {
  const body = (at: number) => at - "---\nkind: note\n---\n".length;
  assert.equal(editorCursorAt(NOTE, NOTE.indexOf("[^s1]")), body(NOTE.indexOf("faster than loans.") + "faster than loans.".length));
  // The editor's text has its line breaks as LF.
  const crlf = NOTE.replace(/\n/g, "\r\n");
  assert.equal(editorCursorAt(crlf, crlf.indexOf("[^s1]")), body(NOTE.indexOf("faster than loans.") + "faster than loans.".length));
});

test("why the marker didn't go in once the passage's source is in the note", () => {
  assert.equal(markerProblem({ _tag: "Disconnected" }), "The source is in the note. The Host isn’t connected.");
  assert.equal(markerProblem({ _tag: "NoteEditRefused", reason: "removed" }), "The file was deleted on disk. Restore it first.");
  assert.equal(markerProblem({ _tag: "NoteEditRefused", reason: "unknownVersion" }), "The source is in the note. The Host couldn’t put its marker in.");
  assert.equal(markerProblem({ _tag: "Defect" }), "The source is in the note. The Host couldn’t put its marker in.");
});
