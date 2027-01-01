import { test } from "node:test";
import assert from "node:assert/strict";
import { ANALYST_NOTES, type Citation } from "@capinaut/contracts";
import { marksInOrder } from "../src/document-display.ts";
import { askedUnder, parseSideQuestionTarget, passageNow, quotedSelection, sideQuestionContext, sideQuestionQuery, sideQuestionWords } from "../src/side-question.ts";

// A small evidence note, with each marker's stretch as the Host sends it (`MarkerHealth.stretch`).
const text = [
  "---",
  "title: Debt",
  "---",
  "# Debt",
  "",
  "## 2. Debt Structure",
  "",
  "Loans were 33,784.[^s1] Leverage rose to 3.1x (computed).[^c1] Management sees it falling.",
  "",
  "## 3. Outlook",
  "",
  "Rates will fall next year.",
  "",
  "[^s1]: provider=ceewire; doc=d1; page=107",
  "[^c1]: calc=calcs/debt.md#c1",
].join("\n");
const span = (piece: string) => {
  const from = text.indexOf(piece);
  assert.ok(from >= 0, piece);
  return { from, to: from + piece.length };
};
const marker = (mark: string, stretch: string) => ({ at: span(mark).from, key: `${mark}#0`, stretch: span(stretch) });
const citations: Array<Citation> = [
  { id: "s1", number: 1, kind: "provider", fields: {}, text: "", markers: [marker("[^s1]", "Loans were 33,784.[^s1]")] },
  { id: "c1", number: 2, kind: "calc", fields: {}, text: "", markers: [marker("[^c1]", " Leverage rose to 3.1x (computed).[^c1]")] },
];
const order = marksInOrder(text, citations);
const note = { dossierId: "duh", path: "notes/2026-12-08-debt.md", title: "Debt", text, version: ["v1"] };

test("a selection's context: the selected text, its note, heading, paragraph and the footnotes it cites", () => {
  const selected = span("33,784.[^s1] Leverage rose");
  assert.deepEqual(sideQuestionContext(note, order, selected), {
    note: { dossierId: "duh", path: "notes/2026-12-08-debt.md", kind: "evidence", title: "Debt", version: ["v1"] },
    heading: "2. Debt Structure",
    selection: { text: "33,784.[^s1] Leverage rose", ...selected },
    paragraph: "Loans were 33,784.[^s1] Leverage rose to 3.1x (computed).[^c1] Management sees it falling.",
    cites: ["s1", "c1"],
  });
});

test("an uncited selection cites nothing, and is under its own section's heading", () => {
  assert.deepEqual(sideQuestionContext(note, order, span("Rates will fall")).cites, []);
  assert.equal(sideQuestionContext(note, order, span("Rates will fall")).heading, "3. Outlook");
});

test("a side question is asked under the note's Dossier, or for an Analyst note, the first company it names that has one", () => {
  assert.deepEqual(askedUnder({ dossierId: "duh", path: "notes/a.md" }), { ok: true, value: "duh" });
  assert.deepEqual(
    askedUnder({ dossierId: ANALYST_NOTES, path: "notes/a.md", companies: [{ dossierId: "xyz", name: "XYZ", noDossier: true }, { dossierId: "duh", name: "DUH" }] }),
    { ok: true, value: "duh" },
  );
});

test("a side question can't be asked about a private Field Note, a calc file, or an Analyst note about no covered company", () => {
  assert.deepEqual(askedUnder({ dossierId: "duh", path: "field-notes/private/a.md", fieldNote: { private: true } }), {
    ok: false,
    reason: "This Field Note is private: it is never sent to the agent, so it can’t be asked about.",
  });
  assert.equal(askedUnder({ dossierId: "duh", path: "calcs/debt.md" }).ok, false);
  assert.equal(askedUnder({ dossierId: ANALYST_NOTES, path: "notes/a.md", companies: [] }).ok, false);
  assert.deepEqual(askedUnder({ dossierId: "duh", path: "field-notes/a.md", fieldNote: { private: false } }), { ok: true, value: "duh" });
});

test("a side question not yet asked is its selection in the URL; once asked, its session", () => {
  assert.equal(sideQuestionQuery({ _tag: "Draft", selection: { from: 120, to: 348 } }), "?ask=120-348");
  assert.equal(sideQuestionQuery({ _tag: "Asked", sessionId: "s_abcdefgh12" }), "?side=s_abcdefgh12");
  assert.deepEqual(parseSideQuestionTarget("?ask=120-348"), { _tag: "Draft", selection: { from: 120, to: 348 } });
  assert.deepEqual(parseSideQuestionTarget("?side=s_abcdefgh12"), { _tag: "Asked", sessionId: "s_abcdefgh12" });
  assert.equal(parseSideQuestionTarget("?c=s1"), undefined);
  assert.equal(parseSideQuestionTarget("?ask=348-120"), undefined);
});

test("the passage a side question was asked about is found again in the note as it is now", () => {
  const asked = { text: "Leverage rose to 3.1x", ...span("Leverage rose to 3.1x") };
  // Unchanged: where it was.
  assert.deepEqual(passageNow(text, asked), span("Leverage rose to 3.1x"));
  // Text added before it: where it moved to.
  const edited = text.replace("## 2. Debt Structure", "## 2. Debt Structure\n\nA new opening paragraph.");
  const moved = edited.indexOf("Leverage rose to 3.1x");
  assert.deepEqual(passageNow(edited, asked), { from: moved, to: moved + asked.text.length });
  // Reworded: not in the note any more.
  assert.equal(passageNow(text.replace("3.1x", "3.4x"), asked), undefined);
});

test("of several places the passage's words are, the one nearest where it was asked", () => {
  const twice = `${text}\n\nLoans were 33,784.`;
  const asked = { text: "Loans were", ...span("Loans were") };
  assert.deepEqual(passageNow(twice, { ...asked, from: asked.from + 5, to: asked.to + 5 }), span("Loans were"));
  const last = twice.lastIndexOf("Loans were");
  assert.deepEqual(passageNow(twice, { ...asked, from: last - 3, to: last - 3 + asked.text.length }), { from: last, to: last + asked.text.length });
});

test("a side question's selection is quoted as plain words: no Markdown, no marks, one line", () => {
  const quoted = (kind: "evidence" | "thesis", text: string, paragraph: string) => quotedSelection({ note: { kind }, selection: { text, from: 0, to: text.length }, paragraph });
  assert.equal(quoted("evidence", "33,784.[^s1] **Leverage**\n- rose to 3.1x", ""), "33,784. Leverage rose to 3.1x");
  // A Thesis's field as the page shows it, not as YAML writes it; a part of one as selected.
  assert.equal(quoted("thesis", "It''s cheap", "It's cheap"), "It's cheap");
  assert.equal(quoted("thesis", "above 13%", "ROTCE stays above 13%"), "above 13%");
});

test("a side question is named by what was asked and the selection it's about, in quotes", () => {
  const words = sideQuestionWords({ question: "What supports this?", context: { note: { kind: "evidence" }, selection: { text: "Leverage **rose** to 3.1x.[^c1]", from: 0, to: 31 }, paragraph: "" } });
  assert.deepEqual(words, {
    question: "“What supports this?”",
    selection: "“Leverage rose to 3.1x.”",
    line: "“What supports this?” about “Leverage rose to 3.1x.”",
  });
});
