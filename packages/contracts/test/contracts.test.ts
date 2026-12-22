import { test } from "node:test";
import assert from "node:assert/strict";
import * as Schema from "effect/Schema";
import {
  HostStatusEvent,
  calcRows,
  codeAt,
  footnoteDefinitions,
  restingOn,
  RequestId,
  commandPayload,
  sessionProtocols,
  sessionSecretFromProtocols,
} from "../src/index.ts";

test("the session secret round-trips through the WebSocket subprotocols", () => {
  const header = sessionProtocols("abc_DEF-123").join(", ");
  assert.equal(sessionSecretFromProtocols(header), "abc_DEF-123");
});

test("no session subprotocol means no secret", () => {
  assert.equal(sessionSecretFromProtocols(undefined), undefined);
  assert.equal(sessionSecretFromProtocols("capinaut.v1"), undefined);
  assert.equal(sessionSecretFromProtocols("capinaut.v1, capinaut.session."), undefined);
});

test("a command payload requires a well-formed request id", () => {
  const Pin = commandPayload({ dossierId: Schema.String });
  const decode = Schema.decodeUnknownSync(Pin);
  assert.deepEqual(decode({ requestId: "r_0123456789abcdef", dossierId: "d1" }), {
    requestId: "r_0123456789abcdef",
    dossierId: "d1",
  });
  assert.throws(() => decode({ dossierId: "d1" }));
  assert.throws(() => decode({ requestId: "short", dossierId: "d1" }));
  assert.equal(Schema.is(RequestId)("r_0123456789abcdef"), true);
});

test("subscription events are a snapshot or a numbered update", () => {
  const decode = Schema.decodeUnknownSync(HostStatusEvent);
  const value = { startedAt: "2026-12-08T10:00:00.000Z", clients: 1 };
  assert.equal(decode({ _tag: "Snapshot", epoch: "e1", seq: 0, value })._tag, "Snapshot");
  assert.equal(decode({ _tag: "Update", epoch: "e1", seq: 1, value })._tag, "Update");
  assert.throws(() => decode({ _tag: "Other", epoch: "e1", seq: 1, value }));
});

test("a session answer is Allow, Deny with an optional reason, or answers keyed by question", async () => {
  const { AnswerPayload, SessionId } = await import("../src/index.ts");
  const decode = Schema.decodeUnknownSync(AnswerPayload);
  const base = { requestId: "r_0123456789abcdef", sessionId: "s_0123456789abcdef", needId: "n_1" };
  assert.equal(decode({ ...base, answer: { _tag: "Allow" } }).answer._tag, "Allow");
  assert.deepEqual(decode({ ...base, answer: { _tag: "Deny", reason: "Use the provider" } }).answer, { _tag: "Deny", reason: "Use the provider" });
  assert.deepEqual(decode({ ...base, answer: { _tag: "Answers", answers: { "Which share count?": "Diluted" } } }).answer, {
    _tag: "Answers",
    answers: { "Which share count?": "Diluted" },
  });
  assert.throws(() => decode({ ...base, answer: { _tag: "Maybe" } }));
  assert.equal(Schema.is(SessionId)("s_0123456789abcdef"), true);
  assert.equal(Schema.is(SessionId)("0123456789abcdef"), false);
});

test("a one-line ```code``` at a line start is an inline span, not a fence that hides the rest of the note", () => {
  const text = "```code``` here\n\nLoans 33,784.[^s1]\n";
  const inCode = codeAt(text);
  assert.equal(inCode(text.indexOf("code")), true);
  assert.equal(inCode(text.indexOf("[^s1]")), false);
  // A ~~~ line can carry backticks after it, and is a fence.
  const tilde = "~~~ `x`\n[^s1]\n~~~\n";
  assert.equal(codeAt(tilde)(tilde.indexOf("[^s1]")), true);
});

test("a CRLF blank line ends a paragraph, so an inline code span doesn't run across it", () => {
  const text = "Write `this\r\n\r\nLoans 33,784.[^s1] and `that`.\r\n";
  assert.equal(codeAt(text)(text.indexOf("[^s1]")), false);
});

test("footnote definitions run over their four-space continuation lines, CRLF or not", () => {
  const text = "Loans 33,784.[^s1]\r\n\r\n[^s1]: provider=sec; doc=d1;\r\n    page=4\r\n[^c2]:calc=calcs/x.md#c2\r\n\r\n    not a continuation\r\n";
  assert.deepEqual(footnoteDefinitions(text), [
    { label: "s1", from: text.indexOf("[^s1]:"), bodyFrom: text.indexOf("provider"), to: text.indexOf("page=4") + 6 },
    { label: "c2", from: text.indexOf("[^c2]:"), bodyFrom: text.indexOf("calc="), to: text.indexOf("#c2") + 3 },
  ]);
  assert.deepEqual(footnoteDefinitions("no footnotes [^s1] here"), []);
});

test("a calc file's rows: inputs and calculations with each cell's span, and the calcs resting on some rows", () => {
  const text = [
    "# Business model",
    "## Inputs",
    "| id | input | value | unit | period | source |",
    "|---|---|---:|---|---|---|",
    "| i1 | Banking | 334,954 | BGN k | FY2024 | [^s2] |",
    "| i2 | Total | 617,636 | BGN k | FY2024 | [^s1] |",
    "## Calculations",
    "| id | what | formula | result | unit | exact |",
    "|---|---|---|---:|---|---|",
    "| c1 | Banking share | i1 / i2 | 54.2 | % | 0.5423 |",
    "| c2 | Other share | 1 - c1 | 45.8 | % | 0.4577 |",
    "| c3 | Total twice | i2 * 2 | 1,235,272 | BGN k | 1235272 |",
    "## Notes",
    "| i9 | not a row | 1 | x | y | [^s9] |",
    "",
  ].join("\r\n");
  const rows = calcRows(text);
  assert.deepEqual(rows.map((r) => [r.id, r.kind]), [["i1", "input"], ["i2", "input"], ["c1", "calc"], ["c2", "calc"], ["c3", "calc"]]);
  assert.deepEqual(rows[0]!.cells, ["i1", "Banking", "334,954", "BGN k", "FY2024", "[^s2]"]);
  const [from, to] = rows[0]!.spans[5]!;
  assert.equal(text.slice(from, to), "[^s2]");
  assert.deepEqual([...restingOn(rows, ["i1"])].sort(), ["c1", "c2", "i1"]);
});

test("a fix-citation command names the opened marker, how to fix it, and the version of the file and the fix the preview showed", async () => {
  const { FixCitationPayload } = await import("../src/index.ts");
  const decode = Schema.decodeUnknownSync(FixCitationPayload);
  const fix = {
    requestId: "r_0123456789abcdef",
    dossierId: "d1",
    path: "notes/2026-12-08-business-model.md",
    citationId: "s2",
    marker: "s2#9f2c3a7b1d4e5f60",
    how: { _tag: "UseSpot" },
    base: ["h1"],
    fingerprint: "9b1c",
  };
  assert.deepEqual(decode(fix), fix);
  assert.deepEqual(Schema.encodeSync(FixCitationPayload)(decode(fix)), fix);
  // A footnote opened from Sources has no marker.
  const { marker: _, ...footnote } = fix;
  assert.deepEqual(decode(footnote), footnote);
  // Picking another source comes with the cite picker (#66).
  assert.throws(() => decode({ ...fix, how: { _tag: "Retype" } }));
  assert.throws(() => decode({ ...fix, base: undefined }));
  assert.throws(() => decode({ ...fix, fingerprint: undefined }));
});

test("a fix's preview: the file it changes at which version, the footnote lines out and in, who moves, and for a calc file its reach", async () => {
  const { CitationFixPreview, PreviewFixPayload } = await import("../src/index.ts");
  const decodePayload = Schema.decodeUnknownSync(PreviewFixPayload);
  assert.deepEqual(decodePayload({ dossierId: "d1", path: "notes/a.md", citationId: "c5", how: { _tag: "UseSpot" } }), {
    dossierId: "d1",
    path: "notes/a.md",
    citationId: "c5",
    how: { _tag: "UseSpot" },
  });
  const decode = Schema.decodeUnknownSync(CitationFixPreview);
  const split = {
    file: "calcs/2026-12-08-business-model.md",
    base: ["h7"],
    removed: [],
    added: ["<!-- analyst 2026-12-21 -->", "[^s11]: provider=ceewire; doc=f287b91f; page=85", "<!-- /analyst -->"],
    moves: { from: "s2", to: "s11", count: 7 },
    inPlace: false,
    spot: { page: 85 },
    reach: {
      calcs: [{ id: "c5", what: "Banking operating margin FY2024" }],
      notes: [{ path: "notes/2026-12-08-business-model.md", title: "Business model", marks: 12 }],
    },
    fingerprint: "9b1c",
  };
  assert.deepEqual(decode(split), split);
  assert.deepEqual(Schema.encodeSync(CitationFixPreview)(decode(split)), split);
  const inPlace = {
    file: "notes/a.md",
    base: ["h2"],
    removed: ["[^s1]: provider=ceewire; doc=d1; page=8 (provider locator, report pp.156–158)"],
    added: ["<!-- analyst 2026-12-21 -->", "[^s1]: provider=ceewire; doc=d1; page=85", "<!-- /analyst -->"],
    inPlace: true,
    spot: { charStart: 1200, charEnd: 1480 },
    fingerprint: "4e0a",
  };
  assert.deepEqual(decode(inPlace), inPlace);
  // A pick from the cite picker: what it cites instead, in place of a spot.
  const { spot: _, ...noSpot } = inPlace;
  const picked = { ...noSpot, picked: "FY2025 annual report" };
  assert.deepEqual(decode(picked), picked);
  assert.deepEqual(
    decodePayload({ dossierId: "d1", path: "notes/a.md", citationId: "s2", how: { _tag: "Pick", pick: { _tag: "Source", path: "notes/b.md", citationId: "s1", spot: { page: 85 } } } }).how,
    { _tag: "Pick", pick: { _tag: "Source", path: "notes/b.md", citationId: "s1", spot: { page: 85 } } },
  );
  assert.throws(() => decodePayload({ dossierId: "d1", path: "notes/a.md", citationId: "s2", how: { _tag: "Pick", pick: { _tag: "Typed", text: "provider=x" } } }));
});

test("the cite picker: candidates ranked by a figure, and adding a pick, which names only what's recorded", async () => {
  const { AddCitationPayload, CiteCandidates, CiteCandidatesPayload } = await import("../src/index.ts");
  const ask = { dossierId: "d1", path: "notes/a.md", fixing: { citationId: "c5", marker: "c5#ab12" } };
  assert.deepEqual(Schema.decodeUnknownSync(CiteCandidatesPayload)(ask), ask);
  const found = {
    figures: ["617,636"],
    candidates: [
      { pick: { _tag: "Source", path: "notes/a.md", citationId: "s1" }, group: "source", title: "FY2025 report", detail: "p. 107", contains: ["617,636"], verified: true },
      { pick: { _tag: "Calc", path: "calcs/a.md", id: "i7" }, group: "calc", title: "Deposits", detail: "i7 · 617,636 BGN k", contains: ["617,636"], verified: false },
      { pick: { _tag: "Note", researchPath: "notes/doverie.md" }, group: "note", title: "Doverie", detail: "notes/doverie.md", contains: [], verified: false },
    ],
    ownStatement: { analyst: "Niki", asOf: "2026-12-21" },
  };
  assert.deepEqual(Schema.decodeUnknownSync(CiteCandidates)(found), found);
  const add = { requestId: "r_0000000000000001", dossierId: "d1", path: "notes/a.md", pick: { _tag: "OwnStatement" } };
  assert.deepEqual(Schema.encodeSync(AddCitationPayload)(Schema.decodeUnknownSync(AddCitationPayload)(add)), add);
});

test("citing from a document: a passage of a recorded source's document, at most 500 characters, and why the Host won't add it", async () => {
  const { AddCitationPayload, AddCitationRefused, QUOTE_LIMIT, quoteLength, quoteOfSelection } = await import("../src/index.ts");
  const add = {
    requestId: "r_0000000000000002",
    dossierId: "d1",
    path: "notes/a.md",
    pick: { _tag: "Passage", path: "notes/a.md", citationId: "s1", quote: "Депозити 617 636 хил. лв.", page: 107 },
  };
  assert.deepEqual(Schema.encodeSync(AddCitationPayload)(Schema.decodeUnknownSync(AddCitationPayload)(add)), add);
  const { page: _, ...noPage } = add.pick;
  assert.deepEqual(Schema.decodeUnknownSync(AddCitationPayload)({ ...add, pick: noPage }).pick, noPage);
  // Running onto the next page; or, without pages, which repeat of the quote from where the viewer showed the text.
  const range = { ...add.pick, pageEnd: 108 };
  assert.deepEqual(Schema.decodeUnknownSync(AddCitationPayload)({ ...add, pick: range }).pick, range);
  const repeat = { ...noPage, shownFrom: 120, occurrence: 1 };
  assert.deepEqual(Schema.decodeUnknownSync(AddCitationPayload)({ ...add, pick: repeat }).pick, repeat);
  // A fix by a pick still names only what the picker offers: a passage is cited, not picked.
  const { PreviewFixPayload } = await import("../src/index.ts");
  assert.throws(() => Schema.decodeUnknownSync(PreviewFixPayload)({ dossierId: "d1", path: "notes/a.md", citationId: "s2", how: { _tag: "Pick", pick: add.pick } }));

  assert.equal(QUOTE_LIMIT, 500);
  // As the selection reads, its spacing and line breaks made one space.
  assert.equal(quoteOfSelection("  Депозити\n\t617 636   хил. лв.\n"), "Депозити 617 636 хил. лв.");
  // A letter with its accent counts once, written as one character or two.
  assert.equal(quoteLength("йо"), 2);
  assert.equal(quoteLength("и\u0306о"), 2);
  const decode = Schema.decodeUnknownSync(AddCitationRefused);
  for (const reason of ["notRecorded", "notEditable", "removed", "tooLong", "notInDocument", "unreachable", "repeated"]) {
    assert.equal(decode({ _tag: "AddCitationRefused", dossierId: "d1", path: "notes/a.md", reason }).reason, reason);
  }
});

test("a fix the Host won't make says why", async () => {
  const { CitationFixRefused } = await import("../src/index.ts");
  const decode = Schema.decodeUnknownSync(CitationFixRefused);
  const refused = { _tag: "CitationFixRefused", dossierId: "d1", path: "notes/a.md", citationId: "s1", reason: "noSpot" };
  for (const reason of ["noSpot", "notRecorded", "mismatch", "notFlagged", "stale", "unknownVersion", "removed"]) {
    assert.equal(decode({ ...refused, reason }).reason, reason);
  }
  assert.throws(() => decode({ ...refused, reason: "busy" }));
});

test("a captured Field Note names its company by Dossier or by issuer, and is never blank or undated", async () => {
  const { CaptureFieldNotePayload } = await import("../src/index.ts");
  const decode = Schema.decodeUnknownSync(CaptureFieldNotePayload);
  const note = { requestId: "r_0123456789abcdef", company: { dossierId: "MICB" }, date: "2026-12-21", type: "call", text: "Deposits are flat.", private: false };
  assert.deepEqual(decode(note).company, { dossierId: "MICB" });
  assert.deepEqual(decode({ ...note, company: { issuerId: "ceewire:iss_1", listingId: "ceewire:lst_1" }, happenedAt: "2026-12-21T09:30:00.000Z" }).company, {
    issuerId: "ceewire:iss_1",
    listingId: "ceewire:lst_1",
  });
  assert.throws(() => decode({ ...note, text: " \n" }));
  assert.throws(() => decode({ ...note, date: "21 Dec 2026" }));
  assert.throws(() => decode({ ...note, happenedAt: "2026-12-21T11:30:00+02:00" }));
  assert.throws(() => decode({ ...note, type: "lunch" }));
});
