import { test } from "node:test";
import assert from "node:assert/strict";
import type { FieldNoteSummary, HistoryVersion } from "@capinaut/contracts";
import {
  captureBlocked, captureWhen, citesCalcs, companyMatchesFor, draftCitations, fieldNoteKind, fieldNoteProblem, fieldNoteWhen, findFieldNotes, findYourNotes, localMinute, makeFieldNoteCapture,
  privateCitedLine, type CaptureInput, versionLine,
} from "../src/index.ts";

// An analyst in Chişinău, two hours ahead of UTC in winter.
process.env["TZ"] = "Europe/Chisinau";

const none = { verified: 0, toCheck: 0, broken: 0, couldntCheck: 0, checking: 0 };
const note = (path: string, title: string, more: Partial<FieldNoteSummary> = {}): FieldNoteSummary => ({
  dossierId: "MICB", dossierName: "MICB SA", path, title, date: "2026-12-21", type: "call", private: false,
  writtenAt: "2026-12-21T09:30:00Z", updatedAt: "2026-12-21T09:30:00Z", citationCount: 0, health: none, ...more,
});

test("⌘K finds Field Notes by title, company, kind or day, deleted ones last and only when looked for", () => {
  const view = {
    notes: [note("field-notes/2026-12-21-call.md", "The CFO is leaving"), note("field-notes/2026-12-20-site-visit.md", "New branch", { dossierId: "DUH", dossierName: "Duh AD", type: "site-visit" })],
    deleted: [note("field-notes/2026-11-01-call.md", "Old call with the CFO")],
  };
  const found = (query: string) => findFieldNotes(view, query).map((f) => [f.note.title, f.deleted]);
  assert.deepEqual(found("cfo"), [["The CFO is leaving", false], ["Old call with the CFO", true]]);
  assert.deepEqual(found("duh visit"), [["New branch", false]]);
  assert.deepEqual(found("2026-12-20"), [["New branch", false]]);
  assert.deepEqual(found(""), [["The CFO is leaving", false], ["New branch", false]]);
  assert.deepEqual(findFieldNotes(undefined, "x"), []);
});

test("when it happened is the analyst's own day, with the time in UTC", () => {
  // Just after midnight in Chişinău it's still the day before in UTC.
  assert.deepEqual(captureWhen("2026-12-21T00:30"), { date: "2026-12-21", happenedAt: "2026-12-20T22:30:00.000Z" });
  assert.equal(captureWhen(""), undefined);
  assert.equal(captureWhen("2026-13-40T00:00"), undefined);
  assert.equal(localMinute(new Date("2026-12-20T22:30:45Z")), "2026-12-21T00:30");
  assert.equal(fieldNoteWhen({ date: "2026-12-21", happenedAt: "2026-12-20T22:30:00Z" }, "en-GB"), "21 December 2026 at 00:30");
  assert.equal(fieldNoteWhen({ date: "2026-12-21" }, "en-GB"), "21 December 2026");
  assert.equal(fieldNoteWhen({}, "en-GB"), undefined);
  assert.deepEqual((["meeting", "call", "channel-check", "site-visit", "other", undefined] as const).map(fieldNoteKind), ["Meeting", "Call", "Channel check", "Site visit", "Other", "Field Note"]);
});

test("a capture says what's missing before it can be saved", () => {
  const whole = { company: { dossierId: "MICB" }, when: "2026-12-21T10:15", text: "Deposits are flat." };
  assert.equal(captureBlocked(whole), undefined);
  assert.equal(captureBlocked({ ...whole, company: undefined }), "Choose the company it’s about.");
  assert.equal(captureBlocked({ ...whole, when: "" }), "Say when it happened.");
  assert.equal(captureBlocked({ ...whole, text: " \n" }), "Write the note first.");
});

test("a note that cites its company's calcs can't change company: they'd name another's", () => {
  assert.equal(citesCalcs("Up.[^c1]\n\n[^c1]: calc=calcs/x.md#c1\n"), true);
  assert.equal(citesCalcs("Up.[^s1]\n\n[^s1]: provider=ceewire; doc=d1\n"), false);
  assert.equal(citesCalcs("calc=calcs/x.md"), false);
});

const input: CaptureInput = { company: { dossierId: "MICB" }, date: "2026-12-21", type: "call", text: "Deposits are flat.", private: true };

test("a save whose outcome isn't known is only ever sent again as it was; a refused one is a new save", async () => {
  const sent: Array<{ id: string; text: string }> = [];
  const answers: Array<{ ok: true; value: { dossierId: string; path: string } } | { ok: false; error: { _tag: string } }> = [
    { ok: false, error: { _tag: "ProvidersFailed" } },
    { ok: false, error: { _tag: "Disconnected" } },
    { ok: true, value: { dossierId: "MICB", path: "field-notes/2026-12-21-call.md" } },
  ];
  const capture = makeFieldNoteCapture(async ({ requestId, ...rest }) => {
    sent.push({ id: requestId, text: rest.text });
    return answers.shift() as never;
  });
  assert.deepEqual(capture.getSnapshot(), { state: "writing" });
  assert.equal(await capture.save(input), undefined);
  assert.deepEqual(capture.getSnapshot(), { state: "writing", problem: "The Data Provider didn’t answer, so the company’s Dossier couldn’t be created. The note is still here: try again." });

  // Two presses send one.
  const [first, second] = [capture.save({ ...input, text: "Changed." }), capture.save({ ...input, text: "Pressed twice." })];
  assert.deepEqual(capture.getSnapshot(), { state: "saving" });
  assert.deepEqual([await first, await second], [undefined, undefined]);
  assert.equal(capture.getSnapshot().state, "unknown");
  assert.deepEqual(await capture.save({ ...input, text: "Can't be typed now." }), { dossierId: "MICB", path: "field-notes/2026-12-21-call.md" });
  assert.deepEqual(sent.map((s) => s.text), ["Deposits are flat.", "Changed.", "Changed."]);
  assert.notEqual(sent[0]!.id, sent[1]!.id);
  assert.equal(sent[1]!.id, sent[2]!.id);
});

test("History says when a note was made private, and by whom", () => {
  const version = (kind: HistoryVersion["kind"], author: HistoryVersion["author"]): HistoryVersion => ({
    id: "v", author, startedAt: "2026-12-21T09:30:00Z", at: "2026-12-21T09:30:00Z", kind, passages: { changed: 0, added: 0, removed: 0 },
  });
  assert.deepEqual(versionLine(version("madePrivate", { _tag: "Analyst" })), { who: "You", what: "made this note private", kind: "analyst" });
  assert.deepEqual(versionLine(version("madePublic", { _tag: "Analyst" })), { who: "You", what: "made this note no longer private", kind: "analyst" });
  assert.deepEqual(versionLine(version("madePrivate", { _tag: "Disk" })), { who: "Made private on disk", what: "outside Capinaut", kind: "disk" });
  assert.deepEqual(versionLine(version("madePublic", { _tag: "Disk" })), { who: "Made no longer private on disk", what: "outside Capinaut", kind: "disk" });
});

test("a private note that others cite says what sessions still read of it", () => {
  assert.equal(privateCitedLine([]), undefined);
  const by = (path: string, title: string, keepsWords: boolean) => ({ dossierId: "MICB", path, title, keepsWords });
  // As the Host writes them: nothing of the note's.
  assert.equal(privateCitedLine([by("notes/a.md", "Funding", false)]), undefined);
  assert.equal(privateCitedLine([by("notes/a.md", "Funding", true), by("notes/b.md", "Capital", false)]), "Funding cites this note, and its footnote may hold some of its words. Sessions can read those.");
  assert.equal(
    privateCitedLine([by("notes/a.md", "Funding", true), by("notes/b.md", "Capital", true)]),
    "2 notes cite this one, and their footnotes may hold some of its words. Sessions can read those.",
  );
});

test("why a Field Note wasn't changed, in plain words", () => {
  assert.equal(fieldNoteProblem({ _tag: "Disconnected" }), "The Host isn’t connected.");
  assert.equal(fieldNoteProblem({ _tag: "NoteEditRefused", reason: "removed" }), "The note was deleted. Restore the file first.");
});

test("the capture's company search offers Dossiers first, and a company with none by what makes one", () => {
  const listing = { listingId: "ceewire:lst_9", mic: "XBUL", ticker: "DUH" };
  const matches = [
    { issuerId: "ceewire:iss_9", name: "Duh AD", provider: "ceewire", listings: [listing] },
    { issuerId: "ceewire:iss_1", name: "MICB SA", provider: "ceewire", listings: [], dossierId: "MICB" },
  ];
  assert.deepEqual(companyMatchesFor(matches), [
    { name: "MICB SA", company: { dossierId: "MICB" }, detail: "MICB" },
    { name: "Duh AD", company: { issuerId: "ceewire:iss_9", listingId: "ceewire:lst_9" }, detail: "DUH · XBUL · no Dossier yet" },
  ]);
});

test("the company search offers the Dossiers here even when no Data Provider answers, each once", () => {
  const here = [{ dossierId: "MICB", name: "MICB SA" }, { dossierId: "DUH", name: "Duh AD" }];
  const micb = { provider: "ceewire", issuerId: "ceewire:iss_1", name: "Moldindconbank", listings: [], dossierId: "MICB" };
  assert.deepEqual(companyMatchesFor([], { dossiers: here, query: " duh" }), [{ name: "Duh AD", company: { dossierId: "DUH" }, detail: "DUH" }]);
  assert.deepEqual(companyMatchesFor([micb], { dossiers: here, query: "micb" }), [{ name: "MICB SA", company: { dossierId: "MICB" }, detail: "MICB" }]);
  assert.deepEqual(companyMatchesFor([], { dossiers: here, query: "" }).map((m) => m.name), ["MICB SA", "Duh AD"]);
});

test("a draft's footnotes are numbered by their first mark, as in a saved note", () => {
  const text = "Up.[^s2] Down.[^c1] Up again.[^s2]\n\n[^c1]: calc=calcs/x.md#c1\n[^s2]: provider=ceewire; doc=d1\n[^n]: analyst=me\n";
  assert.deepEqual(draftCitations(text), [
    { id: "c1", number: 2, kind: "calc", fields: {}, text: "calc=calcs/x.md#c1" },
    { id: "s2", number: 1, kind: "provider", fields: {}, text: "provider=ceewire; doc=d1" },
    { id: "n", number: 0, kind: "analyst", fields: {}, text: "analyst=me" },
  ]);
});

test("⌘K lists the analyst's notes and Field Notes together, the last written first, deleted ones last", () => {
  const own = (path: string, title: string, writtenAt: string) => ({ path, title, companies: [], writtenAt, updatedAt: writtenAt, citationCount: 0, health: none });
  const analyst = { companies: [], notes: [own("notes/b.md", "Funding costs", "2026-12-21T12:00:00Z"), own("notes/a.md", "Sticky funding", "2026-12-01T12:00:00Z")], deleted: [own("notes/c.md", "Old funding", "2026-12-22T09:00:00Z")] };
  const fields = { notes: [note("field-notes/2026-12-10-call.md", "Funding call", { writtenAt: "2026-12-10T12:00:00Z" })], deleted: [] };
  assert.deepEqual(
    findYourNotes(analyst, fields, "funding").map((f) => [f.kind, f.note.title, f.deleted]),
    [["analyst", "Funding costs", false], ["field", "Funding call", false], ["analyst", "Sticky funding", false], ["analyst", "Old funding", true]],
  );
  assert.deepEqual(findYourNotes(undefined, fields, "").map((f) => f.note.title), ["Funding call"]);
});
