import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Stream from "effect/Stream";
import { ANALYST_NOTES, type CaptureFieldNotePayload, type NoteAuthor, type SubscriptionEvent } from "@capinaut/contracts";
import { tempDir } from "../../gateway/test/temp-dir.ts";
import type { DocumentReader } from "../src/citation-check.ts";
import { makeCitationHealth } from "../src/citation-health.ts";
import { makeCitationViewer } from "../src/citation-view.ts";
import { makeCitePicker } from "../src/cite-picker.ts";
import type { DataProviders } from "../src/data-providers.ts";
import { makeResearchFiles } from "../src/research-files.ts";
import { openStore } from "../src/store.ts";
import { makeWorkspace } from "../src/workspace.ts";

// Field Notes (docs/ui/slice-2.md#9-field-note-capture): what the analyst
// writes down from meetings and calls, in a Dossier's `field-notes/`, or in
// `field-notes/private/` when it's never to be sent to the agent.

const temp = () => tempDir("capinaut-field-notes-");
const agent = { _tag: "Agent", harness: "claude-code", sessionId: "s_bbbbbbbbbb" } as const;
const evidence = "notes/2026-12-08-business-model.md";
const calcs = "calcs/2026-12-08-business-model.md";

const pages: Record<string, Record<number, string>> = {
  d1: { 4: "Total liabilities 2,028,569 thousand.", 107: "Customer deposits of 617,636 thousand." },
};
const reader: DocumentReader = {
  read: async (_provider, doc, locator) => {
    const found = pages[doc];
    if (found === undefined) return { ok: false, reason: "not-found", message: "unknown" };
    const at = locator?.["page"];
    const chosen = Object.entries(found).filter(([p]) => at === undefined || Number(p) === at);
    return { ok: true, text: chosen.map(([p, t]) => `<!-- PAGE:${p} -->\n${t}`).join("\n"), origin: { kind: "as_filed" } };
  },
};

const EVIDENCE = [
  "---", "kind: note", "status: draft", "---", "", "# Business model", "",
  "Deposits 617,636.[^s1] Liabilities 2,028,569.[^c1]", "",
  "[^s1]: provider=ceewire; doc=d1; title=Annual report 2025; page=107",
  `[^c1]: calc=${calcs}#c1`, "",
].join("\n");
const CALCS = [
  "---", "kind: calcs", `note: ${evidence}`, "---", "", "## Inputs", "",
  "| id | what | value | unit | period | source |", "| --- | --- | --- | --- | --- | --- |",
  "| i1 | Total liabilities | 2,028,569 | MDL thousand | 2025 | [^s1] |", "",
  "## Calculations", "",
  "| id | what | formula | result | unit |", "| --- | --- | --- | --- | --- |",
  "| c1 | Liabilities, again | i1 | 2,028,569 | MDL thousand |", "",
  "[^s1]: provider=ceewire; doc=d1; title=Annual report 2025; page=4", "",
].join("\n");

/** One company a provider knows that has no Dossier: DUH. */
const providers = (): DataProviders & { failing: boolean } => {
  const self = {
    failing: false,
    findCompany: async () => ({ matches: [], problems: [] }),
    issuer: async (issuerId: string) => {
      if (self.failing) throw new Error("offline");
      return { issuerId, name: "Duh AD", listings: [{ listingId: "ceewire:lst_9", mic: "XBUL", ticker: "DUH" }] };
    },
    latestPrice: async () => undefined,
    close: async () => {},
  };
  return self as unknown as DataProviders & { failing: boolean };
};

const setUp = async (options: { researchFolder?: string; dataDir?: string; onWriteError?: (path: string) => void } = {}) => {
  /** Whose the changes found on disk are. */
  const wrote: { by: NoteAuthor } = { by: { _tag: "Disk" } };
  const told: Array<string> = [];
  const dataDir = options.dataDir ?? temp();
  const researchFolder = options.researchFolder ?? temp();
  const clock = { at: Date.UTC(2026, 11, 21, 9, 30) };
  const now = () => new Date(clock.at);
  const store = await openStore(dataDir);
  if (store.dossier("MICB") === undefined) {
    store.createDossier({ id: "MICB", name: "MICB SA", issuerIds: ["ceewire:iss_1"], listings: [], createdAt: "2026-12-08T09:00:00Z" }, { deviceId: "dev-1" });
  }
  const put = (path: string, text: string) => {
    const full = join(researchFolder, path);
    mkdirSync(join(full, ".."), { recursive: true });
    writeFileSync(full, text);
  };
  if (options.researchFolder === undefined) {
    put(`dossiers/MICB/${evidence}`, EVIDENCE);
    put(`dossiers/MICB/${calcs}`, CALCS);
  }
  const files = makeResearchFiles({
    researchFolder, store, stateFile: join(dataDir, "disk-versions.json"), writeDelayMs: 60_000,
    attribute: (_dossierId, path) => (path.startsWith("field-notes/") ? wrote.by : agent),
    onKept: (_dossierId, path) => void told.push(path),
    onWriteError: options.onWriteError ?? ((path, error) => assert.fail(`${path}: ${String(error)}`)),
  });
  files.sync();
  const health = makeCitationHealth({ store, reader, dataDir, now });
  const picker = makeCitePicker({ store, reader, health, researchFolder, analyst: "Ana", now });
  const dataProviders = providers();
  const workspace = await Effect.runPromise(
    makeWorkspace({
      store, dataProviders, gatewayConfigPath: "/nowhere/gateway.json", researchFolder, now, health, picker,
      citations: makeCitationViewer({ store, reader, health, now }),
      onNoteEdited: files.edited,
      createFile: files.create,
      moveFile: files.move,
      removeFile: files.remove,
      restoreFile: files.restore,
    }),
  );
  let request = 0;
  const stamp = () => ({ deviceId: "dev-1", requestId: `r_${dataDir.slice(-4)}${String(request++).padStart(12, "0")}` });
  const run = <A, E>(effect: Effect.Effect<A, E>) => Effect.runPromiseExit(effect);
  const now1 = async <A, E>(stream: Stream.Stream<SubscriptionEvent<A>, E>): Promise<A> => {
    const [event] = await Effect.runPromise(Stream.runCollect(Stream.take(stream, 1)));
    return event!.value;
  };
  type Capture = Omit<CaptureFieldNotePayload, "requestId">;
  const capturing = (input: Partial<Capture> = {}, by = stamp()) =>
    run(workspace.captureFieldNote({ company: { dossierId: "MICB" }, date: "2026-12-21", type: "call", text: "Deposits are flat.", private: false, ...input }, by));
  return {
    store, researchFolder, dataDir, files, health, picker, workspace, clock, put, run, stamp, wrote, told, dataProviders, capturing,
    capture: async (input: Partial<Capture> = {}) => ok(await capturing(input)).path,
    setPrivate: (path: string, isPrivate: boolean, by = stamp()) => run(workspace.setPrivate({ dossierId: "MICB", path, private: isPrivate }, by)),
    remove: (path: string) => run(workspace.deleteFieldNote({ dossierId: "MICB", path }, stamp())),
    note: (path: string) => now1(workspace.watchNote("MICB", path)),
    history: (path: string) => now1(workspace.watchHistory("MICB", path)),
    dossier: (id = "MICB") => now1(workspace.watchDossier(id)),
    list: () => now1(workspace.watchFieldNotes()),
    disk: (path: string) => readFileSync(join(researchFolder, "dossiers/MICB", path), "utf8"),
    /** Every file in the Dossier's Field Note folders, whatever it is. */
    onDisk: () =>
      ["field-notes", "field-notes/private"].flatMap((dir) => {
        const full = join(researchFolder, "dossiers/MICB", dir);
        return existsSync(full) ? readdirSync(full, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? [] : [`${dir}/${e.name}`])) : [];
      }),
    /** Types `text` at the end of the note. */
    type: async (path: string, text: string) => {
      const view = await now1(workspace.watchNote("MICB", path));
      return run(workspace.editNote({ dossierId: "MICB", path, base: view.version, changes: [{ from: view.text.length, to: view.text.length, insert: text }] }, stamp()));
    },
  };
};
type SetUp = Awaited<ReturnType<typeof setUp>>;

const ok = <A, E>(exit: Exit.Exit<A, E>): A => {
  if (Exit.isSuccess(exit)) return exit.value;
  throw new Error(`Expected success, got ${String(exit.cause)}`);
};
/** The refusal's tag, with its reason when it gives one. */
const refusal = <A, E>(exit: Exit.Exit<A, E>): string | undefined => {
  if (Exit.isSuccess(exit)) return undefined;
  const cause = JSON.stringify(exit.cause);
  const tag = /"_tag":"(\w+(?:NotFound|Refused|Failed))"/.exec(cause)?.[1];
  const reason = /"reason":"(\w+)"/.exec(cause)?.[1];
  return reason === undefined ? tag : `${tag}: ${reason}`;
};
/** Closes the Host's parts and opens them again on the same folders. */
const restarted = async (h: SetUp, options: Parameters<typeof setUp>[0] = {}) => {
  h.files.close();
  h.health.close();
  await h.store.close();
  return setUp({ researchFolder: h.researchFolder, dataDir: h.dataDir, ...options });
};
const kinds = async (h: SetUp, path: string) => (await h.history(path)).versions.map((v) => v.kind);

test("a captured Field Note is a file in its Dossier's field-notes/, with the format's front matter, and is edited like any note", async () => {
  const h = await setUp();
  const path = await h.capture({ happenedAt: "2026-12-21T08:15:00.000Z", text: "Spoke to the CFO.\n\nDeposits are flat." });
  assert.equal(path, "field-notes/2026-12-21-call.md");
  assert.equal(
    h.disk(path),
    "---\nkind: field-note\ncompany: MICB\ndate: 2026-12-21\ntype: call\nsource: typed\nhappened_at: 2026-12-21T08:15:00Z\n---\n\nSpoke to the CFO.\n\nDeposits are flat.\n",
  );
  const note = await h.note(path);
  assert.equal(note.title, "Spoke to the CFO.");
  assert.deepEqual(note.fieldNote, { date: "2026-12-21", happenedAt: "2026-12-21T08:15:00Z", type: "call", private: false, citedBy: [] });
  ok(await h.type(path, "Loan growth is slowing.\n"));
  h.files.flush();
  assert.match(h.disk(path), /Deposits are flat\.\nLoan growth is slowing\.\n$/);
  assert.deepEqual((await h.history(path)).versions.map((v) => [v.author._tag, v.kind]), [["Analyst", "edited"], ["Analyst", "created"]]);
});

test("a private Field Note's file is only ever in field-notes/private/", async () => {
  const h = await setUp();
  const path = await h.capture({ private: true, text: "The CFO is leaving." });
  assert.equal(path, "field-notes/2026-12-21-call.md");
  assert.deepEqual(h.onDisk(), ["field-notes/private/2026-12-21-call.md"]);
  assert.equal((await h.note(path)).fieldNote?.private, true);
  ok(await h.type(path, "In March.\n"));
  h.files.flush();
  assert.deepEqual(h.onDisk(), ["field-notes/private/2026-12-21-call.md"]);
  assert.match(h.disk("field-notes/private/2026-12-21-call.md"), /The CFO is leaving\.\nIn March\.\n$/);
});

test("switching privacy moves the file; the note keeps its path, history, version and edits not on disk yet", async () => {
  const h = await setUp();
  const path = await h.capture();
  const before = await h.note(path);
  ok(await h.type(path, "Typed, not written yet.\n"));
  ok(await h.setPrivate(path, true));
  assert.deepEqual(h.onDisk(), ["field-notes/private/2026-12-21-call.md"]);
  // The editor still open on the version before the switch goes on.
  ok(await h.run(h.workspace.editNote({ dossierId: "MICB", path, base: before.version, changes: [{ from: before.text.length, to: before.text.length, insert: "From the open editor.\n" }] }, h.stamp())));
  assert.equal(h.files.flush(), true);
  assert.deepEqual(h.onDisk(), ["field-notes/private/2026-12-21-call.md"]);
  const written = h.disk("field-notes/private/2026-12-21-call.md");
  assert.match(written, /Typed, not written yet\./);
  assert.match(written, /From the open editor\./);
  assert.equal((await h.note(path)).fieldNote?.private, true);
  ok(await h.setPrivate(path, false));
  assert.deepEqual(h.onDisk(), ["field-notes/2026-12-21-call.md"]);
  assert.equal((await h.note(path)).fieldNote?.private, false);
  assert.deepEqual(await kinds(h, path), ["noLongerPrivate", "edited", "madePrivate", "edited", "created"]);
  // Already so: nothing changes.
  ok(await h.setPrivate(path, false));
  assert.equal((await kinds(h, path)).length, 5);
});

test("a switch sent again after another Client's doesn't undo it, also after a restart", async () => {
  const h = await setUp();
  const path = await h.capture({ private: true });
  const first = h.stamp();
  ok(await h.setPrivate(path, false, first));
  ok(await h.setPrivate(path, true));
  ok(await h.setPrivate(path, false, first));
  assert.equal((await h.note(path)).fieldNote?.private, true);
  const again = await restarted(h);
  ok(await again.setPrivate(path, false, first));
  assert.equal((await again.note(path)).fieldNote?.private, true);
  assert.deepEqual(again.onDisk(), ["field-notes/private/2026-12-21-call.md"]);
});

test("a private note never takes the place of another file by its name", async () => {
  const h = await setUp();
  const path = await h.capture({ text: "Mine." });
  // Someone's own file, by the same name.
  h.put("dossiers/MICB/field-notes/private/2026-12-21-call.md", "Theirs.\n");
  ok(await h.setPrivate(path, true));
  h.files.sync();
  assert.deepEqual(h.onDisk(), ["field-notes/private/2026-12-21-call-2.md", "field-notes/private/2026-12-21-call.md"]);
  assert.match(h.disk("field-notes/private/2026-12-21-call-2.md"), /Mine\./);
  assert.equal(h.disk("field-notes/private/2026-12-21-call.md"), "Theirs.\n");
  // Both are notes of their own.
  assert.deepEqual((await h.dossier()).fieldNotes.map((n) => [n.path, n.title, n.private]).sort(), [
    ["field-notes/2026-12-21-call-2.md", "Theirs.", true],
    ["field-notes/2026-12-21-call.md", "Mine.", true],
  ]);
  // Back under its own name, which is free.
  ok(await h.setPrivate(path, false));
  assert.match(h.disk("field-notes/2026-12-21-call.md"), /Mine\./);
});

test("two notes of the same day and kind have names of their own, also when one is deleted or private", async () => {
  const h = await setUp();
  assert.equal(await h.capture(), "field-notes/2026-12-21-call.md");
  assert.equal(await h.capture({ private: true }), "field-notes/2026-12-21-call-2.md");
  ok(await h.remove("field-notes/2026-12-21-call.md"));
  h.put("dossiers/MICB/field-notes/2026-12-21-call-3.md", "On disk, not read yet.\n");
  assert.equal(await h.capture({ private: true }), "field-notes/2026-12-21-call-4.md");
  assert.equal(await h.capture({ type: "site-visit" }), "field-notes/2026-12-21-site-visit.md");
});

test("a Field Note is deleted and put back where it was, with its history", async () => {
  const h = await setUp();
  const path = await h.capture({ private: true });
  ok(await h.remove(path));
  assert.deepEqual(h.onDisk(), []);
  const gone = await h.note(path);
  assert.deepEqual([gone.removed, gone.removedBy?._tag], [true, "Analyst"]);
  assert.deepEqual((await h.dossier()).fieldNotes, []);
  assert.deepEqual((await h.list()).deleted.map((n) => n.path), [path]);
  assert.equal(refusal(await h.setPrivate(path, false)), "NoteEditRefused: removed");
  ok(await h.run(h.workspace.restoreNote({ dossierId: "MICB", path }, h.stamp())));
  assert.deepEqual(h.onDisk(), ["field-notes/private/2026-12-21-call.md"]);
  assert.deepEqual(await kinds(h, path), ["putBack", "deleted", "created"]);
  // Deleting is for Field Notes: not evidence.
  assert.equal(refusal(await h.run(h.workspace.deleteFieldNote({ dossierId: "MICB", path: evidence }, h.stamp()))), "NoteNotFound");
  assert.equal(refusal(await h.run(h.workspace.setPrivate({ dossierId: "MICB", path: evidence, private: true }, h.stamp()))), "NoteNotFound");
});

test("an earlier version is restored; a Field Note is never reviewed", async () => {
  const h = await setUp();
  const path = await h.capture({ text: "First." });
  ok(await h.type(path, "Second.\n"));
  const first = (await h.history(path)).versions.at(-1)!;
  assert.equal((await h.history(path)).restorable, true);
  ok(await h.run(h.workspace.restoreVersion({ dossierId: "MICB", path, version: first.id }, h.stamp())));
  assert.match((await h.note(path)).text, /First\.\n$/);
  const { version } = await h.note(path);
  assert.equal(refusal(await h.run(h.workspace.setReview({ dossierId: "MICB", path, base: version, status: "reviewed" }, h.stamp()))), "NoteEditRefused: notEditable");
});

test("Your notes shows a company's Field Notes, the latest to happen first; evidence doesn't", async () => {
  const h = await setUp();
  await h.capture({ date: "2026-12-19", type: "meeting", text: "# With the CEO" });
  await h.capture({ date: "2026-12-21", happenedAt: "2026-12-21T08:00:00Z", text: "Morning call." });
  await h.capture({ date: "2026-12-21", happenedAt: "2026-12-21T14:00:00Z", text: "Afternoon call.", private: true });
  const dossier = await h.dossier();
  assert.deepEqual(dossier.fieldNotes.map((n) => [n.title, n.date, n.type, n.private]), [
    ["Afternoon call.", "2026-12-21", "call", true],
    ["Morning call.", "2026-12-21", "call", false],
    ["With the CEO", "2026-12-19", "meeting", false],
  ]);
  assert.deepEqual(dossier.evidence.map((g) => g.latest.path), [evidence]);
  assert.deepEqual((await h.list()).notes.map((n) => [n.dossierName, n.title]), [["MICB SA", "Afternoon call."], ["MICB SA", "Morning call."], ["MICB SA", "With the CEO"]]);
});

test("a company with no Dossier gets one when the note is saved, and none when it can't be", async () => {
  const h = await setUp();
  h.dataProviders.failing = true;
  const company = { issuerId: "ceewire:iss_9" };
  assert.equal(refusal(await h.capturing({ company })), "ProvidersFailed");
  assert.deepEqual(h.store.dossierIds(), ["MICB"]);
  h.dataProviders.failing = false;
  assert.deepEqual(ok(await h.capturing({ company, text: "Met the owner." })), { dossierId: "DUH", path: "field-notes/2026-12-21-call.md" });
  assert.deepEqual((await h.dossier("DUH")).fieldNotes.map((n) => n.title), ["Met the owner."]);
  assert.match(readFileSync(join(h.researchFolder, "dossiers/DUH/field-notes/2026-12-21-call.md"), "utf8"), /company: DUH\n/);
  assert.equal(refusal(await h.capturing({ company: { dossierId: "NONE" } })), "DossierNotFound");
});

test("a save sent again is the same note, also after the Host restarted", async () => {
  const h = await setUp();
  const by = h.stamp();
  const first = ok(await h.capturing({}, by));
  assert.deepEqual(ok(await h.capturing({}, by)), first);
  const again = await restarted(h);
  assert.deepEqual(ok(await again.capturing({}, by)), first);
  assert.deepEqual(again.onDisk(), [first.path]);
});

test("Field Notes added, changed, moved and deleted on disk come in as the disk's changes", async () => {
  const h = await setUp();
  h.put("dossiers/MICB/field-notes/2026-12-01-lunch.md", "# Lunch with a supplier\n\nOrders are down.\n");
  h.put("dossiers/MICB/field-notes/private/2026-12-02-call.md", "---\nkind: field-note\ncompany: MICB\ndate: 2026-12-02\ntype: call\nsource: spoken\n---\n\nOff the record.\n");
  h.files.sync();
  const [call, lunch] = (await h.dossier()).fieldNotes;
  assert.deepEqual([call!.path, call!.date, call!.private], ["field-notes/2026-12-02-call.md", "2026-12-02", true]);
  assert.deepEqual([lunch!.title, lunch!.date, lunch!.private], ["Lunch with a supplier", "2026-12-01", false]);

  // Moved by hand, with an edit waiting to be written.
  ok(await h.type(lunch!.path, "Typed before the move.\n"));
  renameSync(join(h.researchFolder, "dossiers/MICB/field-notes/2026-12-01-lunch.md"), join(h.researchFolder, "dossiers/MICB/field-notes/private/2026-12-01-lunch.md"));
  h.files.flush();
  h.files.sync();
  h.files.flush();
  assert.equal((await h.note(lunch!.path)).fieldNote?.private, true);
  assert.deepEqual(h.onDisk(), ["field-notes/private/2026-12-01-lunch.md", "field-notes/private/2026-12-02-call.md"]);
  assert.match(h.disk("field-notes/private/2026-12-01-lunch.md"), /Typed before the move\./);
  assert.deepEqual((await h.history(lunch!.path)).versions.map((v) => [v.author._tag, v.kind]), [["Disk", "madePrivate"], ["Analyst", "edited"], ["Disk", "created"]]);

  rmSync(join(h.researchFolder, "dossiers/MICB/field-notes/private/2026-12-02-call.md"));
  h.files.sync();
  assert.deepEqual([(await h.note(call!.path)).removed, (await h.note(call!.path)).removedBy?._tag], [true, "Disk"]);
});

test("whatever a session does to a Field Note is undone, and told", async () => {
  const h = await setUp();
  const open = await h.capture({ text: "Deposits are flat." });
  const hidden = await h.capture({ text: "The CFO is leaving.", private: true });
  const at = (path: string) => join(h.researchFolder, "dossiers/MICB", path);
  h.wrote.by = agent;
  // Changed: the analyst's text stays, with nothing of ours in the file.
  writeFileSync(at(open), h.disk(open).replace("Deposits are flat.", "Deposits fell."));
  h.files.sync();
  assert.match(h.disk(open), /Deposits are flat\./);
  assert.doesNotMatch(h.disk(open), /<!--/);
  // Taken out of private: back, before anything can read it.
  renameSync(at("field-notes/private/2026-12-21-call-2.md"), at(hidden));
  h.files.sync();
  assert.deepEqual(h.onDisk(), ["field-notes/2026-12-21-call.md", "field-notes/private/2026-12-21-call-2.md"]);
  assert.equal((await h.note(hidden)).fieldNote?.private, true);
  // Deleted: put back.
  rmSync(at(open));
  h.files.sync();
  assert.match(h.disk(open), /Deposits are flat\./);
  assert.deepEqual(h.told, [open, hidden, open]);
  assert.deepEqual(await kinds(h, hidden), ["created"]);
});

test("a note moved into private/ while a session's call runs stays there, and the move isn't called the session's", async () => {
  const h = await setUp();
  const [moved, renamed, copied, over] = [await h.capture({ text: "The CFO is leaving." }), await h.capture({ text: "The auditor too." }), await h.capture({ text: "So is the chair." }), await h.capture({ text: "And the CEO." })];
  const taken = await h.capture({ text: "Fees are up.", private: true });
  const at = (path: string) => join(h.researchFolder, "dossiers/MICB/field-notes", path);
  h.wrote.by = agent;
  renameSync(at("2026-12-21-call.md"), at("private/2026-12-21-call.md"));
  h.files.sync();
  assert.equal((await h.note(moved)).fieldNote?.private, true);
  assert.deepEqual((await h.history(moved)).versions.map((v) => [v.author._tag, v.kind]), [["Disk", "madePrivate"], ["Analyst", "created"]]);
  // With another name there.
  renameSync(at("2026-12-21-call-2.md"), at("private/auditor.md"));
  h.files.sync();
  assert.equal((await h.note(renamed)).fieldNote?.private, true);
  // Copied and then deleted, as between two disks.
  writeFileSync(at("private/chair.md"), h.disk(copied));
  h.files.sync();
  rmSync(at("2026-12-21-call-3.md"));
  h.files.sync();
  assert.equal((await h.note(copied)).removed, true);
  // In place of another there.
  renameSync(at("2026-12-21-call-4.md"), at("private/2026-12-21-call-5.md"));
  h.files.sync();
  assert.equal((await h.note(over)).removed, true);
  assert.match(h.disk("field-notes/private/2026-12-21-call-5.md"), /And the CEO\./);
  assert.equal((await h.note(taken)).fieldNote?.private, true);
  assert.deepEqual(h.onDisk(), ["2026-12-21-call-5.md", "2026-12-21-call.md", "auditor.md", "chair.md"].map((file) => `field-notes/private/${file}`));
});

test("stopped while a note is made private: its text is in one place, and the switch is the analyst's", async () => {
  const h = await setUp();
  const path = await h.capture({ text: "The CFO is leaving." });
  ok(await h.type(path, "In March.\n"));
  // The Host dies between moving the file and recording it.
  (h.store as { moveFile: unknown }).moveFile = () => {
    throw new Error("stopped");
  };
  assert.ok(Exit.isFailure(await h.setPrivate(path, true)));
  assert.deepEqual(h.onDisk(), ["field-notes/private/2026-12-21-call.md"]);
  const again = await restarted(h);
  assert.equal((await again.note(path)).fieldNote?.private, true);
  assert.deepEqual((await again.history(path)).versions.map((v) => [v.author._tag, v.kind]), [["Analyst", "madePrivate"], ["Analyst", "edited"], ["Analyst", "created"]]);
  again.files.flush();
  assert.deepEqual(again.onDisk(), ["field-notes/private/2026-12-21-call.md"]);
  assert.match(again.disk("field-notes/private/2026-12-21-call.md"), /In March\./);
});

test("a note that can't be made private says so, and stays where it is", async () => {
  const h = await setUp({ onWriteError: () => {} });
  const path = await h.capture();
  // Something in the folder's place.
  writeFileSync(join(h.researchFolder, "dossiers/MICB/field-notes/private"), "");
  assert.ok(Exit.isFailure(await h.setPrivate(path, true)));
  assert.equal((await h.note(path)).fieldNote?.private, false);
  assert.match(h.disk(path), /Deposits are flat\./);
  rmSync(join(h.researchFolder, "dossiers/MICB/field-notes/private"));
  ok(await h.setPrivate(path, true));
  assert.deepEqual(h.onDisk(), ["field-notes/private/2026-12-21-call.md"]);
});

test("a write cut short before the switch leaves nothing of the note in field-notes/", async () => {
  const h = await setUp();
  const path = await h.capture();
  // What a crash leaves while writing: the text in a file of our own next to the note.
  writeFileSync(join(h.researchFolder, "dossiers/MICB", `${path}.capinaut-write`), "Deposits are flat.");
  ok(await h.setPrivate(path, true));
  assert.deepEqual(h.onDisk(), ["field-notes/private/2026-12-21-call.md"]);
});

test("a Field Note cites its Dossier's evidence, private or not: sources and calcs, checked like any citation", async () => {
  const h = await setUp();
  const path = await h.capture();
  const add = async (pick: Parameters<typeof h.workspace.addCitation>[0]["pick"]) => ok(await h.run(h.workspace.addCitation({ dossierId: "MICB", path, pick }, h.stamp()))).label;
  const { candidates } = ok(await h.run(h.workspace.citeCandidates({ dossierId: "MICB", path, before: "Deposits of 617,636" })));
  assert.deepEqual(candidates[0]!.contains, ["617,636"]);
  assert.equal(await add(candidates[0]!.pick as never), "s1");
  assert.equal(await add({ _tag: "Calc", path: calcs, id: "c1" }), "cf1");
  ok(await h.type(path, "\nDeposits of 617,636[^s1] and liabilities of 2,028,569.[^cf1]\n"));
  await h.health.idle();
  assert.equal((await h.note(path)).health.verified, 2);
  ok(await h.setPrivate(path, true));
  await h.health.idle();
  assert.equal((await h.note(path)).health.verified, 2);
  const calc = ok(await h.run(h.workspace.readCitation({ dossierId: "MICB", path, citationId: "cf1" })));
  assert.equal(calc._tag, "Calc");
});

test("a note's citation of a Field Note still opens it when it's made private; the picker no longer offers it, nor its sources", async () => {
  const h = await setUp();
  const path = await h.capture({ text: "Spoke to the CFO.\n\nFees fell.[^s1]\n\n[^s1]: provider=ceewire; doc=d9; title=Fee schedule; page=1" });
  const picked = { _tag: "Note", researchPath: `dossiers/MICB/${path}` } as const;
  const { label } = ok(await h.run(h.workspace.addCitation({ dossierId: "MICB", path: evidence, pick: picked }, h.stamp())));
  assert.deepEqual((await h.note(path)).fieldNote?.citedBy, [{ dossierId: "MICB", path: evidence, title: "Business model", keepsWords: false }]);
  const offered = async () =>
    ok(await h.run(h.workspace.citeCandidates({ dossierId: "MICB", path: evidence }))).candidates.map((c) => c.title).filter((t) => t === "Fee schedule" || t === "Spoke to the CFO.");
  assert.deepEqual(await offered(), ["Fee schedule", "Spoke to the CFO."]);

  ok(await h.setPrivate(path, true));
  assert.deepEqual(await offered(), []);
  assert.equal(refusal(await h.run(h.workspace.addCitation({ dossierId: "MICB", path: evidence, pick: picked }, h.stamp()))), "AddCitationRefused: notRecorded");
  assert.equal(
    refusal(await h.run(h.workspace.addCitation({ dossierId: "MICB", path: evidence, pick: { _tag: "Source", path, citationId: "s1" } }, h.stamp()))),
    "AddCitationRefused: notRecorded",
  );
  // The footnote stays as written, and leads the analyst to the note.
  const view = ok(await h.run(h.workspace.readCitation({ dossierId: "MICB", path: evidence, citationId: label })));
  assert.equal(view._tag === "Analyst" && view.notePath, `dossiers/MICB/${path}`);
  assert.deepEqual((await h.note(path)).fieldNote?.citedBy.length, 1);
});

test("a footnote the Host writes for a Field Note says its kind and day, never the analyst's words; one written by hand that says more is told", async () => {
  const h = await setUp();
  const path = await h.capture({ text: "Spoke to the CFO." });
  // Written in another editor: its front matter can say anything.
  h.put("dossiers/MICB/field-notes/2026-12-01-lunch.md", "---\nkind: field-note\ntitle: The CFO is leaving\ndate: just before Christmas\nupdated: when he called\n---\n\nOrders are down.\n");
  h.files.sync();
  // What isn't a day isn't taken for one.
  assert.equal((await h.dossier()).fieldNotes.find((n) => n.path.endsWith("lunch.md"))?.date, "2026-12-01");
  const pick = (to: string) => ({ _tag: "Note", researchPath: `dossiers/MICB/${to}` }) as const;
  const footnotes = () => h.store.fileText("MICB", evidence)!.split("\n").filter((line) => line.startsWith("[^n"));
  for (const to of [path, "field-notes/2026-12-01-lunch.md"]) ok(await h.run(h.workspace.addCitation({ dossierId: "MICB", path: evidence, pick: pick(to) }, h.stamp())));
  const day = (to: string) => h.store.fileHistory("MICB", to).at(-1)!.at.slice(0, 10);
  assert.deepEqual(footnotes(), [
    `[^n1]: note=dossiers/MICB/${path}; title="Call, 2026-12-21"; updated=${day(path)}; origin=as_filed`,
    `[^n2]: note=dossiers/MICB/field-notes/2026-12-01-lunch.md; title="Field Note, 2026-12-01"; updated=${day("field-notes/2026-12-01-lunch.md")}; origin=as_filed`,
  ]);
  const drafted = ok(await h.run(h.workspace.draftCitation({ dossierId: "MICB", text: "As he said.", pick: pick(path) })));
  assert.match(drafted.change!.insert, /title="Call, 2026-12-21"/);
  assert.doesNotMatch(drafted.change!.insert, /CFO/);
  // The picker calls it by the analyst's words: only they see that.
  const { candidates } = ok(await h.run(h.workspace.citeCandidates({ dossierId: "MICB", path: evidence })));
  assert.deepEqual(candidates.filter((c) => c.pick._tag === "Note").map((c) => c.title), ["The CFO is leaving", "Spoke to the CFO."]);

  const keepsWords = async () => (await h.note(path)).fieldNote!.citedBy.map((c) => c.keepsWords);
  assert.deepEqual(await keepsWords(), [false]);
  // A session's, or one written by hand.
  const named = `[^n1]: note=dossiers/MICB/${path}`;
  for (const [fields, keeps] of [["title=Call; origin=as_filed", false], ["title=The CFO is leaving", true], ["x_quote=He is leaving", true]] as const) {
    h.put("dossiers/MICB/notes/2026-12-09-funding.md", `# Funding\n\nAs he said.[^n1]\n\n${named}; ${fields}\n`);
    h.files.sync();
    assert.deepEqual(await keepsWords(), [false, keeps], fields);
  }
});

test("a citation of a Field Note opens that note wherever it went since, never another that has its name", async () => {
  const h = await setUp();
  const cite = async (path: string) => {
    const place = h.store.fileAt("MICB", path);
    return ok(await h.run(h.workspace.addCitation({ dossierId: "MICB", path: evidence, pick: { _tag: "Note", researchPath: `dossiers/MICB/${place}` } }, h.stamp()))).label;
  };
  const opens = async (citationId: string) => {
    const view = ok(await h.run(h.workspace.readCitation({ dossierId: "MICB", path: evidence, citationId })));
    return view._tag === "Analyst" ? view.notePath?.replace("dossiers/MICB/", "") : undefined;
  };
  const mine = await h.capture({ text: "Mine.", private: true });
  // Someone's own file takes the name mine would have.
  h.put("dossiers/MICB/field-notes/2026-12-21-call.md", "Theirs.\n");
  h.files.sync();
  const theirs = "field-notes/2026-12-21-call-2.md";
  ok(await h.setPrivate(mine, false));
  assert.equal(h.store.fileAt("MICB", mine), "field-notes/2026-12-21-call-2.md");
  const [toMine, toTheirs] = [await cite(mine), await cite(theirs)];
  assert.deepEqual([await opens(toMine), await opens(toTheirs)], [mine, theirs]);
  ok(await h.setPrivate(mine, true));
  assert.deepEqual([await opens(toMine), await opens(toTheirs)], [mine, theirs]);
  assert.deepEqual([(await h.note(mine)).fieldNote?.citedBy.length, (await h.note(theirs)).fieldNote?.citedBy.length], [1, 1]);
  // Nor does a note get a name another was cited by: the other's going back, or a new one.
  ok(await h.setPrivate(theirs, true));
  ok(await h.setPrivate(theirs, false));
  const later = [await h.capture({ text: "Later." }), await h.capture({ text: "Later still." })];
  assert.deepEqual(later, ["field-notes/2026-12-21-call-3.md", "field-notes/2026-12-21-call-4.md"]);
  assert.deepEqual([await opens(toMine), await opens(toTheirs)], [mine, theirs]);
  // A file put there by hand: which of the two was meant can't be told any more.
  h.put("dossiers/MICB/field-notes/2026-12-21-call-2.md", "Another.\n");
  h.files.sync();
  assert.deepEqual([await opens(toMine), await opens(toTheirs)], [undefined, theirs]);
  assert.deepEqual((await h.note(mine)).fieldNote?.citedBy, []);
  // The same after a restart.
  const again = await restarted(h);
  const reopened = ok(await again.run(again.workspace.readCitation({ dossierId: "MICB", path: evidence, citationId: toTheirs })));
  assert.equal(reopened._tag === "Analyst" && reopened.notePath, `dossiers/MICB/${theirs}`);
});

test("citing in a Field Note that isn't saved yet: the same picks, and the footnote each writes", async () => {
  const h = await setUp();
  const { candidates } = ok(await h.run(h.workspace.citeCandidates({ dossierId: "MICB", before: "Deposits of 617,636" })));
  assert.deepEqual([candidates[0]!.title, candidates[0]!.contains], ["Annual report 2025", ["617,636"]]);
  const pick = candidates[0]!.pick;
  const text = "Deposits of 617,636";
  const drafted = ok(await h.run(h.workspace.draftCitation({ dossierId: "MICB", text, pick })));
  assert.deepEqual(drafted, {
    label: "s1",
    change: { from: 19, to: 19, insert: "\n\n[^s1]: provider=ceewire; doc=d1; title=Annual report 2025; page=107\n" },
  });
  const cited = text + drafted.change!.insert;
  assert.deepEqual(ok(await h.run(h.workspace.draftCitation({ dossierId: "MICB", text: cited, pick }))), { label: "s1" });
  // A company with no Dossier has the analyst's own notes to cite, and their own statement.
  h.put("notes/2026-12-20-banks.md", "Banks at large.\n");
  const own = ok(await h.run(h.workspace.citeCandidates({ dossierId: ANALYST_NOTES })));
  assert.deepEqual(own.candidates.map((c) => c.title), ["Banks at large."]);
  assert.equal(refusal(await h.run(h.workspace.draftCitation({ dossierId: "MICB", text, pick: { _tag: "Calc", path: calcs, id: "c9" } }))), "AddCitationRefused: notRecorded");
});
