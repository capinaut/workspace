import { test } from "node:test";
import assert from "node:assert/strict";
import type { AnalystNoteSummary, Citation, HistoryVersion } from "@capinaut/contracts";
import { citedCalcFiles, findAnalystNotes, keptHeading, ownNoteProblem, paletteNotes, parseViewerQuery, removedHeading, versionLine, viewerQuery, writingCursorAt } from "../src/index.ts";

const none = { verified: 0, toCheck: 0, broken: 0, couldntCheck: 0, checking: 0 };
const note = (path: string, title: string, companies: Array<[string, string]> = []): AnalystNoteSummary => ({
  path, title, companies: companies.map(([dossierId, name]) => ({ dossierId, name })), writtenAt: "2026-12-21T09:30:00Z", updatedAt: "2026-12-21T09:30:00Z", citationCount: 0, health: none,
});
const view = {
  companies: [],
  notes: [note("notes/b.md", "Funding costs", [["DUH", "Duh AD"]]), note("notes/a.md", "Sticky deposits")],
  deleted: [note("notes/c.md", "Old funding idea")],
};

test("⌘K finds Analyst notes by title or company, those there first, then deleted ones marked so", () => {
  const found = (query: string) => findAnalystNotes(view, query).map((f) => [f.note.title, f.deleted]);
  assert.deepEqual(found("funding"), [["Funding costs", false], ["Old funding idea", true]]);
  assert.deepEqual(found("duh cost"), [["Funding costs", false]]);
  assert.deepEqual(found("nothing"), []);
  // With nothing typed, the newest; deleted ones only when looked for.
  assert.deepEqual(found(" "), [["Funding costs", false], ["Sticky deposits", false]]);
  assert.deepEqual(findAnalystNotes(undefined, "x"), []);
});

test("⌘K shows the first notes found and says how many more there are; all of them when asked, a deleted one last", () => {
  const same = Array.from({ length: 8 }, (_, i) => note(`notes/${i}.md`, "Valuation"));
  const found = findAnalystNotes({ ...view, notes: same, deleted: [note("notes/gone.md", "Valuation")] }, "valuation");
  const first = paletteNotes(found, false);
  assert.deepEqual([first.shown.length, first.more], [6, 3]);
  const all = paletteNotes(found, true);
  assert.deepEqual([all.shown.at(-1), all.more], [{ note: note("notes/gone.md", "Valuation"), deleted: true }, 0]);
  assert.equal(paletteNotes(found.slice(0, 6), false).more, 0);
});

test("the notice on a note says whether a session went for the analyst's text, or only wrote in their note", () => {
  assert.equal(keptHeading({ at: "2026-12-21T09:30:00Z", characters: 12 }, "notes/a.md"), "A session tried to change your text; it was kept.");
  assert.equal(keptHeading({ at: "2026-12-21T09:30:00Z", characters: 0 }, "notes/a.md"), "A session wrote in this note, which is yours alone to write.");
  // Signed by saving the file, which the Host can take for a running session's write.
  const undone = { at: "2026-12-21T09:30:00Z", characters: 12, undone: { savedAs: ".scratch/undone/thesis.md" } };
  assert.match(keptHeading(undone, "thesis.md"), /^thesis\.md was changed .* put back as it was\. What was written is in \.scratch\/undone\/thesis\.md\. If the change was yours, save it again/);
  assert.match(keptHeading(undone, "notes/a.md"), /^This note was changed/);
  assert.match(keptHeading({ ...undone, undone: {} }, "thesis.md"), /^thesis\.md was deleted .* put back\.$/);
});

test("a deleted note says who deleted it, in the banner and in History", () => {
  assert.equal(removedHeading({ path: "notes/a.md", removedBy: { _tag: "Analyst" } }), "You deleted this note");
  assert.equal(removedHeading({ path: "notes/a.md", removedBy: { _tag: "Disk" } }), "This note was deleted on disk, outside Capinaut");
  assert.equal(removedHeading({ path: "notes/a.md" }), "This note was deleted on disk, outside Capinaut");
  const version: HistoryVersion = {
    id: "v", author: { _tag: "Analyst" }, startedAt: "2026-12-21T09:30:00Z", at: "2026-12-21T09:30:00Z", kind: "deleted", passages: { changed: 0, added: 0, removed: 0 },
  };
  assert.deepEqual(versionLine(version), { who: "You", what: "deleted this note", kind: "analyst" });
});

test("a calc cited from an Analyst note is its Dossier's file, in the viewer's URL too", () => {
  const cited: Citation = { id: "cf1", number: 1, kind: "calc", fields: { calc: "calcs/x.md#c1", x_dossier: "DUH" }, text: "" };
  assert.deepEqual(citedCalcFiles([cited]), ["dossiers/DUH/calcs/x.md"]);
  const target = { path: "dossiers/DUH/calcs/x.md", citationId: "s1", from: "cf1" };
  assert.deepEqual(parseViewerQuery(viewerQuery(target, "notes/mine.md"), "notes/mine.md"), target);
});

test("why an Analyst note wasn't made, changed or deleted, in plain words", () => {
  assert.equal(ownNoteProblem({ _tag: "Disconnected" }), "The Host isn’t connected.");
  assert.equal(ownNoteProblem({ _tag: "NoteEditRefused", reason: "removed" }), "The note was deleted. Restore the file first.");
  assert.match(ownNoteProblem({ _tag: "AddCitationRefused", reason: "tooLong" }), /500/);
});

test("the cursor of an Analyst note opened to write is where the writing goes on: after its text, before its sources", () => {
  const front = "---\nkind: analyst-note\n---\n";
  const at = (body: string) => {
    const cursor = writingCursorAt(front + body);
    return `${body.slice(0, cursor)}|${body.slice(cursor)}`;
  };
  assert.equal(at("\n"), "\n|");
  assert.equal(at("\nDeposits are sticky.\n"), "\nDeposits are sticky.|\n");
  // Started from a passage: on the empty line after the quote.
  assert.equal(at("\n> Deposits[^s1]\n\n\n\n[^s1]: provider=x\n"), "\n> Deposits[^s1]\n\n|\n\n[^s1]: provider=x\n");
  assert.equal(at("\nText.[^s1]\n\n[^s1]: provider=x\n"), "\nText.[^s1]|\n\n[^s1]: provider=x\n");
});
