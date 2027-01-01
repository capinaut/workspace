import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Stream from "effect/Stream";
import { ANALYST_NOTES, type CitationPick, type NoteAuthor, type SubscriptionEvent } from "@capinaut/contracts";
import type { DocumentReader } from "../src/citation-check.ts";
import { makeCitationFixer } from "../src/citation-fix-service.ts";
import { makeCitationHealth } from "../src/citation-health.ts";
import { makeCitationViewer } from "../src/citation-view.ts";
import { makeCitePicker } from "../src/cite-picker.ts";
import { makeResearchFiles } from "../src/research-files.ts";
import { openStore } from "../src/store.ts";
import { makeWorkspace } from "../src/workspace.ts";

// Analyst notes (docs/ui/slice-2.md#8-analyst-notes): the analyst's own
// notes, in the research folder's top-level `notes/`, opened, edited, cited
// and restored like any note, under the reserved id ANALYST_NOTES.

const temp = () => mkdtempSync(join(tmpdir(), "capinaut-analyst-notes-"));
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

const DUH_NOTE = [
  "---", "kind: note", "status: draft", "---", "", "# Business model", "",
  "Deposits 617,636.[^s1] Liabilities 2,028,569.[^c1]", "",
  "[^s1]: provider=ceewire; doc=d1; title=Annual report 2025; page=107",
  `[^c1]: calc=${calcs}#c1`, "",
].join("\n");
const DUH_CALCS = [
  "---", "kind: calcs", `note: ${evidence}`, "---", "", "## Inputs", "",
  "| id | what | value | unit | period | source |", "| --- | --- | --- | --- | --- | --- |",
  "| i1 | Total liabilities | 2,028,569 | BGN thousand | 2025 | [^s1] |", "",
  "## Calculations", "",
  "| id | what | formula | result | unit |", "| --- | --- | --- | --- | --- |",
  "| c1 | Liabilities, again | i1 | 2,028,569 | BGN thousand |", "",
  "[^s1]: provider=ceewire; doc=d1; title=Annual report 2025; page=4", "",
].join("\n");

const setUp = async (options: { researchFolder?: string; dataDir?: string; onWriteError?: (path: string) => void } = {}) => {
  /** Whose the changes found in notes/ are. */
  const wrote: { by: NoteAuthor } = { by: { _tag: "Disk" } };
  const told: Array<string> = [];
  const dataDir = options.dataDir ?? temp();
  const researchFolder = options.researchFolder ?? temp();
  const clock = { at: Date.UTC(2026, 11, 21, 9, 30) };
  const now = () => new Date(clock.at);
  const store = await openStore(dataDir);
  for (const [id, name] of [["DUH", "Duh AD"], ["MICB", "MICB SA"]] as const) {
    if (store.dossier(id) === undefined)
      store.createDossier({ id, name, issuerIds: [], listings: [], createdAt: "2026-12-08T09:00:00Z" }, { deviceId: "dev-1" });
  }
  const put = (path: string, text: string) => {
    const full = join(researchFolder, path);
    mkdirSync(join(full, ".."), { recursive: true });
    writeFileSync(full, text);
  };
  if (options.researchFolder === undefined) {
    put(`dossiers/DUH/${evidence}`, DUH_NOTE);
    put(`dossiers/DUH/${calcs}`, DUH_CALCS);
  }
  const files = makeResearchFiles({
    researchFolder, store, stateFile: join(dataDir, "disk-versions.json"), writeDelayMs: 60_000,
    attribute: (dossierId) => (dossierId === "DUH" ? agent : wrote.by),
    onKept: (_dossierId, path) => void told.push(path),
    onWriteError: options.onWriteError ?? ((path, error) => assert.fail(`${path}: ${String(error)}`)),
  });
  files.sync();
  const health = makeCitationHealth({ store, reader, dataDir, now });
  const picker = makeCitePicker({ store, reader, health, researchFolder, analyst: "Ana", now });
  const workspace = await Effect.runPromise(
    makeWorkspace({
      store, dataProviders: undefined, gatewayConfigPath: "/nowhere/gateway.json", researchFolder, now, health, picker,
      citations: makeCitationViewer({ store, reader, health, now }),
      fixer: makeCitationFixer({ store, reader, health, now, picker }),
      onNoteEdited: files.edited,
      createFile: files.create,
      removeFile: files.remove,
      restoreFile: files.restore,
    }),
  );
  let request = 0;
  const stamp = () => ({ deviceId: "dev-1", requestId: `r_${String(request++).padStart(16, "0")}` });
  const run = <A, E>(effect: Effect.Effect<A, E>) => Effect.runPromiseExit(effect);
  const now1 = async <A, E>(stream: Stream.Stream<SubscriptionEvent<A>, E>): Promise<A> => {
    const [event] = await Effect.runPromise(Stream.runCollect(Stream.take(stream, 1)));
    return event!.value;
  };
  return {
    store, researchFolder, dataDir, files, health, workspace, clock, put, run, stamp, wrote, told,
    create: async (companies: ReadonlyArray<string> = [], pick?: { dossierId: string; pick: Extract<CitationPick, { _tag: "Passage" }> }) =>
      ok(await run(workspace.createAnalystNote({ companies, ...(pick ? { passage: { ...pick.pick, dossierId: pick.dossierId } } : {}) }, stamp()))).path,
    note: (path: string) => now1(workspace.watchNote(ANALYST_NOTES, path)),
    history: (path: string) => now1(workspace.watchHistory(ANALYST_NOTES, path)),
    dossier: (id: string) => now1(workspace.watchDossier(id)),
    list: () => now1(workspace.watchAnalystNotes()),
    disk: (path: string) => readFileSync(join(researchFolder, path), "utf8"),
    onDisk: (path: string) => existsSync(join(researchFolder, path)),
    /** Gives the note these companies, as a Client that has seen it as it is now. */
    setCompanies: async (path: string, companies: Array<string>, base?: ReadonlyArray<string>) =>
      run(workspace.setNoteCompanies({ path, companies, base: base ?? store.fileHeads(ANALYST_NOTES, path) ?? [] }, stamp())),
    /** Types `text` at the end of the note. */
    type: async (path: string, text: string) => {
      const view = await now1(workspace.watchNote(ANALYST_NOTES, path));
      return run(workspace.editNote({ dossierId: ANALYST_NOTES, path, base: view.version, changes: [{ from: view.text.length, to: view.text.length, insert: text }] }, stamp()));
    },
  };
};

const ok = <A, E>(exit: Exit.Exit<A, E>): A => {
  if (Exit.isSuccess(exit)) return exit.value;
  throw new Error(`Expected success, got ${String(exit.cause)}`);
};
/** The refusal's tag, with its reason when it gives one. */
const refusal = <A, E>(exit: Exit.Exit<A, E>): string | undefined => {
  if (Exit.isSuccess(exit)) return undefined;
  const cause = JSON.stringify(exit.cause);
  const tag = /"_tag":"(\w+(?:NotFound|Refused))"/.exec(cause)?.[1];
  const reason = /"reason":"(\w+)"/.exec(cause)?.[1];
  return reason === undefined ? tag : `${tag}: ${reason}`;
};

test("a new Analyst note is a file in the research folder's notes/, and is edited like any note", async () => {
  const env = await setUp();
  const path = await env.create(["DUH"]);
  assert.equal(path, "notes/2026-12-21-duh.md");
  assert.equal(env.disk(path), "---\nkind: analyst-note\ncompanies:\n  - DUH\ndate: 2026-12-21\nwritten_by: analyst\n---\n\n");
  const view = await env.note(path);
  assert.deepEqual(view.writtenBy, { _tag: "Analyst", device: "dev-1" });
  assert.deepEqual(view.companies, [{ dossierId: "DUH", name: "Duh AD" }]);

  ok(await env.type(path, "Deposits are sticky.\n"));
  env.files.flush();
  // All of it is the analyst's: the file carries no markers saying so.
  assert.match(env.disk(path), /---\n\nDeposits are sticky\.\n$/);
  assert.deepEqual((await env.history(path)).versions.map((v) => v.kind), ["edited", "created"]);
});

test("it shows under Your notes on every company it names, and in the Library's Notes newest first", async () => {
  const env = await setUp();
  const first = await env.create(["DUH", "MICB"]);
  ok(await env.type(first, "# Banks in Moldova and Bulgaria\n"));
  env.clock.at += 60_000;
  const second = await env.create();
  ok(await env.type(second, "> Funding costs are **rising**.\n"));

  assert.deepEqual((await env.list()).notes.map((n) => [n.title, n.companies.map((c) => c.name)]), [
    ["Funding costs are rising.", []],
    ["Banks in Moldova and Bulgaria", ["Duh AD", "MICB SA"]],
  ]);
  for (const id of ["DUH", "MICB"]) assert.deepEqual((await env.dossier(id)).yourNotes.map((n) => n.path), [first]);
  // What a note can name: every company with a Dossier here.
  assert.deepEqual((await env.list()).companies, [{ dossierId: "DUH", name: "Duh AD" }, { dossierId: "MICB", name: "MICB SA" }]);
  // The evidence notes are the Dossier's own.
  assert.deepEqual((await env.dossier("DUH")).evidence.map((g) => g.latest.path), [evidence]);
});

test("its companies change: several, or none; the rest of its front matter stays", async () => {
  const env = await setUp();
  const path = await env.create(["DUH"]);
  const set = (companies: Array<string>) => env.setCompanies(path, companies);
  ok(await set(["DUH", "MICB"]));
  env.files.flush();
  assert.equal(env.disk(path), "---\nkind: analyst-note\ncompanies:\n  - DUH\n  - MICB\ndate: 2026-12-21\nwritten_by: analyst\n---\n\n");
  assert.deepEqual((await env.dossier("MICB")).yourNotes.map((n) => n.path), [path]);
  ok(await set([]));
  assert.deepEqual((await env.note(path)).companies, []);
  assert.deepEqual((await env.dossier("DUH")).yourNotes, []);
  // The file keeps its name: citations of the note use it.
  assert.deepEqual((await env.list()).notes.map((n) => n.path), [path]);
  assert.equal(refusal(await set(["NOPE"])), "DossierNotFound");
  assert.equal(refusal(await env.run(env.workspace.createAnalystNote({ companies: ["NOPE"] }, env.stamp()))), "DossierNotFound");
});

test("a note written in another editor is an Analyst note too, with or without front matter; the folder's README isn't", async () => {
  const env = await setUp();
  env.put("notes/README.md", "# Your notes\n");
  env.put("notes/idea.md", "Sticky deposits?\n");
  env.put("notes/banks.md", "---\ncompanies: [DUH, 'MICB', GONE]\n---\n\n# Banks\n");
  env.files.sync();
  assert.deepEqual((await env.list()).notes.map((n) => [n.path, n.title, n.companies.map((c) => c.dossierId)]).sort(), [
    ["notes/banks.md", "Banks", ["DUH", "MICB", "GONE"]],
    ["notes/idea.md", "Sticky deposits?", []],
  ]);
  ok(await env.setCompanies("notes/idea.md", ["DUH"]));
  // A company with no Dossier here stays until the analyst takes it out.
  ok(await env.setCompanies("notes/banks.md", ["DUH", "GONE"]));
  env.files.flush();
  assert.equal(env.disk("notes/idea.md"), "---\ncompanies:\n  - DUH\n---\nSticky deposits?\n");
  assert.equal(env.disk("notes/banks.md"), "---\ncompanies:\n  - DUH\n  - GONE\n---\n\n# Banks\n");
});

test("companies written by hand are read, and changed without leaving the old ones behind", async () => {
  const env = await setUp();
  const cases: Array<[string, Array<string>, Array<string>, string]> = [
    // Not indented.
    ["companies:\n- DUH\ndate: 2026-12-21", ["DUH"], ["DUH", "MICB"], "companies:\n- DUH\n- MICB\ndate: 2026-12-21"],
    ["companies:\n- DUH\ndate: 2026-12-21", ["DUH"], [], "companies: []\ndate: 2026-12-21"],
    // A comment above the items, and one on an item, stay.
    ["companies:\n  # the bank\n  - DUH\ndate: 2026-12-21", ["DUH"], ["MICB"], "companies:\n  # the bank\n  - MICB\ndate: 2026-12-21"],
    ["companies:\n  - DUH # mine\n  - MICB\n# when\ndate: 2026-12-21", ["DUH", "MICB"], ["DUH"], "companies:\n  - DUH # mine\n# when\ndate: 2026-12-21"],
    // [...] over several lines.
    ["companies: [\n  DUH, # the bank\n  'MICB'\n]\ndate: 2026-12-21", ["DUH", "MICB"], ["MICB"], "companies:\n  - MICB\ndate: 2026-12-21"],
    ["companies: [DUH,\n  MICB]", ["DUH", "MICB"], [], "companies: []"],
    // Never closed: no company, and only its own line is replaced.
    ["companies: [\ndate: 2026-12-21", [], ["DUH"], "companies:\n  - DUH\ndate: 2026-12-21"],
  ];
  for (const [i, [yaml, read, set, after]] of cases.entries()) {
    for (const eol of ["\n", "\r\n"]) {
      const path = `notes/hand-${i}-${eol.length}.md`;
      const file = (front: string) => `---\n${front}\n---\n\nMine.\n`.replace(/\n/g, eol);
      env.put(path, file(yaml));
      env.files.sync();
      assert.deepEqual((await env.note(path)).companies!.map((c) => c.dossierId), read, yaml);
      ok(await env.setCompanies(path, set));
      env.files.flush();
      assert.equal(env.disk(path), file(after), yaml);
      assert.deepEqual((await env.note(path)).companies!.map((c) => c.dossierId), set, yaml);
    }
  }
});

test("two Clients change a note's companies from the same version: both changes hold", async () => {
  const env = await setUp();
  env.store.createDossier({ id: "GOOGL", name: "Alphabet", issuerIds: [], listings: [], createdAt: "2026-12-08T09:00:00Z" }, { deviceId: "dev-1" });
  const path = await env.create(["DUH"]);
  const { version } = await env.note(path);
  const named = async () => (await env.note(path)).companies!.map((c) => c.dossierId);
  ok(await env.setCompanies(path, ["DUH", "MICB"], version));
  ok(await env.setCompanies(path, ["DUH", "GOOGL"], version));
  assert.deepEqual(await named(), ["DUH", "MICB", "GOOGL"]);
  // One takes DUH out as the other, who hadn't seen that, adds nothing: it stays out.
  ok(await env.setCompanies(path, ["MICB"], (await env.note(path)).version));
  assert.deepEqual(await named(), ["MICB"]);
  ok(await env.setCompanies(path, ["DUH"], version));
  assert.deepEqual(await named(), ["MICB"]);
  assert.equal(refusal(await env.setCompanies(path, [], ["0".repeat(64)])), "NoteEditRefused: unknownVersion");
  // A retry after another Client took the company out again doesn't put it back.
  const stamp = env.stamp();
  const add = { path, base: (await env.note(path)).version, companies: ["MICB", "DUH"] };
  ok(await env.run(env.workspace.setNoteCompanies(add, stamp)));
  ok(await env.setCompanies(path, ["MICB"]));
  ok(await env.run(env.workspace.setNoteCompanies(add, stamp)));
  assert.deepEqual(await named(), ["MICB"]);
});

test("only notes/ is written as an Analyst note: a Dossier's own files are read there, not changed", async () => {
  const env = await setUp();
  const path = `dossiers/DUH/${evidence}`;
  const file = { dossierId: ANALYST_NOTES, path };
  const { version, latestVersion } = await env.note(path);
  assert.equal(refusal(await env.run(env.workspace.restoreVersion({ ...file, version: latestVersion }, env.stamp()))), "NoteEditRefused: notEditable");
  assert.equal(refusal(await env.run(env.workspace.addCitation({ ...file, pick: { _tag: "OwnStatement" } }, env.stamp()))), "AddCitationRefused: notEditable");
  assert.equal(refusal(await env.run(env.workspace.setReview({ ...file, base: version, status: "reviewed" }, env.stamp()))), "NoteEditRefused: notEditable");
  const target = { ...file, citationId: "s1", how: { _tag: "UseSpot" as const } };
  assert.equal(refusal(await env.run(env.workspace.previewFix(target))), "NoteNotFound");
  assert.equal(refusal(await env.run(env.workspace.fixCitation({ ...target, base: version, fingerprint: "" }, env.stamp()))), "NoteNotFound");

  rmSync(join(env.researchFolder, path));
  env.files.sync();
  assert.equal(refusal(await env.run(env.workspace.restoreNote(file, env.stamp()))), "NoteNotFound");
  assert.equal(env.onDisk(path), false);
  ok(await env.run(env.workspace.restoreNote({ dossierId: "DUH", path: evidence }, env.stamp())));
  assert.equal(env.onDisk(path), true);
});

test("new notes never take the name of another: one on disk, or one deleted", async () => {
  const env = await setUp();
  const first = await env.create(["DUH"]);
  ok(await env.run(env.workspace.deleteAnalystNote({ path: first }, env.stamp())));
  // On disk, not read yet.
  env.put("notes/2026-12-21-duh-2.md", "Mine already.\n");
  assert.equal(await env.create(["DUH"]), "notes/2026-12-21-duh-3.md");
  assert.equal(env.disk("notes/2026-12-21-duh-2.md"), "Mine already.\n");
  assert.equal(await env.create(), "notes/2026-12-21-note.md");
});

test("deleting takes the file away as the analyst's change; the note is still found, and Restore the file brings it back", async () => {
  const env = await setUp();
  const path = await env.create(["DUH"]);
  ok(await env.type(path, "# Deposits\n"));
  // Typed a moment ago, not on disk yet: not lost.
  ok(await env.run(env.workspace.deleteAnalystNote({ path }, env.stamp())));
  assert.equal(env.onDisk(path), false);
  const list = await env.list();
  assert.deepEqual([list.notes, list.deleted.map((n) => n.title)], [[], ["Deposits"]]);
  assert.deepEqual((await env.dossier("DUH")).yourNotes, []);
  const gone = await env.note(path);
  assert.equal(gone.removed, true);
  assert.deepEqual(gone.removedBy, { _tag: "Analyst", device: "dev-1" });
  assert.equal(refusal(await env.type(path, "more")), "NoteEditRefused: removed");
  assert.equal(refusal(await env.setCompanies(path, [])), "NoteEditRefused: removed");
  // Once more changes nothing, and a sync doesn't either.
  ok(await env.run(env.workspace.deleteAnalystNote({ path }, env.stamp())));
  env.files.sync();

  ok(await env.run(env.workspace.restoreNote({ dossierId: ANALYST_NOTES, path }, env.stamp())));
  assert.match(env.disk(path), /# Deposits\n$/);
  assert.equal((await env.note(path)).removedBy, undefined);
  const { versions } = await env.history(path);
  assert.deepEqual(versions.map((v) => [v.kind, v.author._tag]), [["putBack", "Analyst"], ["deleted", "Analyst"], ["edited", "Analyst"], ["created", "Analyst"]]);
});

test("deleting keeps what another editor wrote since the last sync", async () => {
  const env = await setUp();
  const path = await env.create();
  env.put(path, `${env.disk(path)}From another editor.\n`);
  ok(await env.run(env.workspace.deleteAnalystNote({ path }, env.stamp())));
  assert.match((await env.note(path)).text, /From another editor\./);
});

test("an earlier version is restored; the note is never reviewed", async () => {
  const env = await setUp();
  const path = await env.create();
  ok(await env.type(path, "One.\n"));
  env.clock.at += 20 * 60_000;
  ok(await env.type(path, "Two.\n"));
  const { versions, restorable } = await env.history(path);
  assert.equal(restorable, true);
  ok(await env.run(env.workspace.restoreVersion({ dossierId: ANALYST_NOTES, path, version: versions[1]!.id }, env.stamp())));
  const view = await env.note(path);
  assert.match(view.text, /\n\nOne\.\n$/);
  assert.equal(
    refusal(await env.run(env.workspace.setReview({ dossierId: ANALYST_NOTES, path, base: view.version, status: "reviewed" }, env.stamp()))),
    "NoteEditRefused: notEditable",
  );
});

test("a path from a Client reaches only Analyst notes and Mandates the Host has, never outside their folders", async () => {
  const env = await setUp();
  env.put("mandates/value.md", "Mine.\n");
  env.put("notes/private/x.md", "Not listed.\n");
  env.files.sync();
  const outside = ["mandates/value.md", "notes/../mandates/value.md", "../x.md", "notes/private/x.md", "/etc/passwd", "notes\\..\\mandates\\value.md", `dossiers/DUH/${evidence}`, "notes/nope.md", "calcs/x.md"];
  for (const path of outside) {
    assert.equal(refusal(await env.run(env.workspace.deleteAnalystNote({ path }, env.stamp()))), "NoteNotFound", path);
    assert.equal(refusal(await env.setCompanies(path, [])), "NoteNotFound", path);
    const edited = refusal(await env.run(env.workspace.editNote({ dossierId: ANALYST_NOTES, path, base: [], changes: [] }, env.stamp())));
    // A Dossier's note opens from an Analyst note that cites it, but changes only as that Dossier's.
    // A Mandate is written in the same editor, but names no company and isn't deleted here.
    assert.equal(edited, path.startsWith("dossiers/DUH/") ? "NoteEditRefused: notEditable" : path === "mandates/value.md" ? "NoteEditRefused: unknownVersion" : "NoteNotFound", path);
  }
  assert.equal(env.disk("mandates/value.md"), "Mine.\n");
  assert.equal(env.onDisk(`dossiers/DUH/${evidence}`), true);
});

test("Analyst notes survive a restart, and a deletion while the Host was off is the disk's", async () => {
  const env = await setUp();
  const [kept, gone] = [await env.create(["DUH"]), await env.create()];
  env.files.flush();
  env.files.close();
  await env.store.close();
  rmSync(join(env.researchFolder, gone));
  const again = await setUp({ researchFolder: env.researchFolder, dataDir: env.dataDir });
  assert.deepEqual((await again.list()).notes.map((n) => n.path), [kept]);
  assert.deepEqual((await again.note(kept)).writtenBy, { _tag: "Analyst", device: "dev-1" });
  assert.deepEqual((await again.note(gone)).removedBy, { _tag: "Disk" });
});

const pickOf = async (env: Awaited<ReturnType<typeof setUp>>, path: string, title: string, dossierId: string = ANALYST_NOTES) => {
  const { candidates } = ok(await env.run(env.workspace.citeCandidates({ dossierId, path })));
  const found = candidates.find((c) => c.title === title);
  assert.ok(found, `${title} in ${candidates.map((c) => c.title).join(", ")}`);
  return found.pick;
};

test("an Analyst note cites its companies' evidence: their sources and calcs, checked and counted like any citation", async () => {
  const env = await setUp();
  env.put(`dossiers/MICB/${evidence}`, "# MICB\n\n[^s1]\n\n[^s1]: provider=ceewire; doc=d9; title=MICB report; page=1\n");
  env.files.sync();
  const other = await env.create();
  ok(await env.type(other, "# Funding\n"));
  const path = await env.create(["DUH"]);
  ok(await env.type(path, "# Thoughts\n"));
  const { candidates } = ok(await env.run(env.workspace.citeCandidates({ dossierId: ANALYST_NOTES, path, before: "Deposits 617,636" })));
  assert.deepEqual(candidates.map((c) => c.title).sort(), ["Annual report 2025", "Annual report 2025", "Funding", "Liabilities, again", "Total liabilities"]);
  assert.deepEqual(candidates[0]!.contains, ["617,636"]);

  const add = async (pick: CitationPick) => ok(await env.run(env.workspace.addCitation({ dossierId: ANALYST_NOTES, path, pick }, env.stamp()))).label;
  assert.equal(await add(candidates[0]!.pick), "s1");
  assert.equal(await add(await pickOf(env, path, "Liabilities, again")), "cf1");
  assert.equal(await add(await pickOf(env, path, "Funding")), "n1");
  const view = await env.note(path);
  assert.match(view.text, /\[\^s1\]: provider=ceewire; doc=d1; title=Annual report 2025; page=107\n/);
  // A calc's path starts at its Dossier's folder; the Dossier is an extension key.
  assert.match(view.text, /\[\^cf1\]: calc=calcs\/2026-12-08-business-model\.md#c1; x_dossier=DUH\n/);
  assert.match(view.text, new RegExp(`\\[\\^n1\\]: note=${other}; title=Funding; updated=2026-12-21; origin=as_filed`));

  const at = view.text.indexOf("# Thoughts\n") + "# Thoughts\n".length;
  ok(await env.run(env.workspace.editNote({ dossierId: ANALYST_NOTES, path, base: view.version, changes: [{ from: at, to: at, insert: "\nDeposits 617,636.[^s1] Liabilities 2,028,569.[^cf1] As I wrote.[^n1]\n" }] }, env.stamp())));
  await env.health.idle();
  const checked = await env.note(path);
  assert.deepEqual(checked.citations.map((c) => [c.id, c.health?.state]), [["s1", "verified"], ["cf1", "verified"], ["n1", undefined]]);
  assert.deepEqual([checked.citationCount, checked.health.verified], [2, 2]);
  // Again, it's the same source.
  assert.equal(await add(await pickOf(env, path, "Liabilities, again")), "cf1");
});

test("a calc cited from an Analyst note opens with its inputs, and is checked again when its Dossier's calc file changes", async () => {
  const env = await setUp();
  const path = await env.create(["DUH"]);
  ok(await env.type(path, `Liabilities 2,028,569.[^cf1]\n\n[^cf1]: calc=${calcs}#c1; x_dossier=DUH\n`));
  await env.health.idle();
  const read = async (file: string, citationId: string) => ok(await env.run(env.workspace.readCitation({ dossierId: ANALYST_NOTES, path: file, citationId })));
  const opened = await read(path, "cf1");
  assert.ok(opened._tag === "Calc");
  assert.equal(opened.calc.path, `dossiers/DUH/${calcs}`);
  // Its input's source opens from there.
  const source = await read(opened.calc.path, "s1");
  assert.ok(source._tag === "Document");
  // So does an input that cites another calc file of that Dossier.
  env.put("dossiers/DUH/calcs/b.md", DUH_CALCS.replace("[^s1]: provider=ceewire; doc=d1; title=Annual report 2025; page=4", `[^s1]: calc=${calcs}#c1`));
  env.files.sync("DUH");
  const nested = await read("dossiers/DUH/calcs/b.md", "s1");
  assert.equal(nested._tag === "Calc" && nested.calc.path, `dossiers/DUH/${calcs}`);

  env.put(`dossiers/DUH/${calcs}`, DUH_CALCS.replace("| 2,028,569 | BGN thousand |\n\n[", "| 3,000,000 | BGN thousand |\n\n[").replace("i1 | 2,028,569", "i1 | 3,000,000"));
  env.files.sync("DUH");
  await env.health.idle();
  assert.equal((await env.note(path)).citations[0]!.health?.state, "broken");
});

test("fixing a calc's source from an Analyst note changes its Dossier's calc file, and says which notes it reaches", async () => {
  const env = await setUp();
  env.put(`dossiers/DUH/${calcs}`, DUH_CALCS.replace("page=4", "page=107"));
  env.files.sync("DUH");
  const path = await env.create(["DUH"]);
  ok(await env.type(path, `# Leverage\n\nLiabilities 2,028,569.[^cf1]\n\n[^cf1]: calc=${calcs}#c1; x_dossier=DUH\n`));
  await env.health.idle();
  const target = { dossierId: ANALYST_NOTES, path, citationId: "cf1", how: { _tag: "UseSpot" as const } };
  const { base, fingerprint, reach, file } = ok(await env.run(env.workspace.previewFix(target)));
  assert.equal(file, `dossiers/DUH/${calcs}`);
  assert.deepEqual(reach?.notes.map((n) => [n.title, n.marks]), [["Business model", 1], ["Leverage", 1]]);
  // The same fix opened from the Dossier's note counts both notes too.
  const own = ok(await env.run(env.workspace.previewFix({ ...target, dossierId: "DUH", path: evidence, citationId: "c1" })));
  assert.deepEqual(own.reach?.notes.map((n) => [n.title, n.marks]), [["Business model", 1], ["Leverage", 1]]);
  ok(await env.run(env.workspace.fixCitation({ ...target, base, fingerprint }, env.stamp())));
  env.files.flush();
  assert.match(env.disk(`dossiers/DUH/${calcs}`), /page=4/);
  await env.health.idle();
  assert.equal((await env.note(path)).citations[0]!.health?.state, "verified");
});

test("a Dossier's note cites an Analyst note, by its title and last change, outside health", async () => {
  const env = await setUp();
  const path = await env.create(["DUH"]);
  ok(await env.type(path, "Deposits are sticky.\n"));
  env.files.flush();
  const pick = await pickOf(env, evidence, "Deposits are sticky.", "DUH");
  assert.deepEqual(pick, { _tag: "Note", researchPath: path });
  ok(await env.run(env.workspace.addCitation({ dossierId: "DUH", path: evidence, pick }, env.stamp())));
  assert.match(env.store.fileText("DUH", evidence)!, new RegExp(`\\[\\^n1\\]: note=${path}; title="?Deposits are sticky\\."?; updated=2026-12-21; origin=as_filed`));
  // The installer's README about the folder isn't a note to cite.
  env.put("notes/README.md", "# Your notes\n");
  const { candidates } = ok(await env.run(env.workspace.citeCandidates({ dossierId: "DUH", path: evidence })));
  assert.equal(candidates.some((c) => c.title === "Your notes"), false);
});

test("Cite this passage's New Analyst note: a note about the company, quoting the passage and citing it", async () => {
  const env = await setUp();
  const passage = { _tag: "Passage" as const, path: evidence, citationId: "s1", quote: "Customer deposits of\n617,636 thousand", page: 107 };
  const path = await env.create(["DUH"], { dossierId: "DUH", pick: passage });
  const view = await env.note(path);
  assert.match(
    view.text,
    /---\n\n> Customer deposits of 617,636 thousand\[\^s1\]\n\n\n\n\[\^s1\]: provider=ceewire; doc=d1; title="Annual report 2025"; page=107; origin=as_filed; x_quote="Customer deposits of 617,636 thousand"\n$/,
  );
  await env.health.idle();
  assert.equal((await env.note(path)).citations[0]!.health?.state, "verified");
  // A passage of a document opened from an Analyst note goes in another the same way.
  const next = await env.create([], { dossierId: ANALYST_NOTES, pick: { ...passage, path } });
  assert.match((await env.note(next)).text, /\[\^s1\]: provider=ceewire; doc=d1/);
  // A passage that isn't there makes no note.
  const before = (await env.list()).notes.length;
  const refused = await env.run(env.workspace.createAnalystNote({ companies: ["DUH"], passage: { ...passage, dossierId: "DUH", quote: "Not in it" } }, env.stamp()));
  assert.equal(refusal(refused), "AddCitationRefused: notInDocument");
  assert.equal((await env.list()).notes.length, before);
});

test("an editor's lock file, a link to nothing, stops neither the Host nor the other notes", async () => {
  const researchFolder = temp();
  mkdirSync(join(researchFolder, "notes"));
  for (const name of [".#idea.md", "gone.md"]) symlinkSync(join(researchFolder, "nowhere"), join(researchFolder, "notes", name));
  symlinkSync("loop.md", join(researchFolder, "notes/loop.md"));
  writeFileSync(join(researchFolder, "notes/idea.md"), "Mine.\n");
  const env = await setUp({ researchFolder });
  assert.deepEqual((await env.list()).notes.map((n) => n.path), ["notes/idea.md"]);
  writeFileSync(join(researchFolder, "notes/idea.md"), "Mine, again.\n");
  env.files.sync(ANALYST_NOTES);
  assert.equal((await env.note("notes/idea.md")).text, "Mine, again.\n");
});

test("a session's own file in notes/ can go again; one with any of the analyst's text is put back", async () => {
  const env = await setUp();
  env.wrote.by = agent;
  env.put("notes/tmp.md", "Scratch.\n");
  env.files.sync(ANALYST_NOTES);
  env.told.length = 0;
  rmSync(join(env.researchFolder, "notes/tmp.md"));
  env.files.sync(ANALYST_NOTES);
  assert.deepEqual([env.onDisk("notes/tmp.md"), env.told], [false, []]);

  env.put("notes/tmp2.md", "Scratch.\n");
  env.files.sync(ANALYST_NOTES);
  ok(await env.type("notes/tmp2.md", "Mine.\n"));
  env.files.flush();
  rmSync(join(env.researchFolder, "notes/tmp2.md"));
  env.files.sync(ANALYST_NOTES);
  assert.equal(env.disk("notes/tmp2.md"), "Scratch.\nMine.\n");
});

test("the picker says which of a company's sources and calcs are verified, as in the company's own note", async () => {
  const env = await setUp();
  const path = await env.create(["DUH"]);
  await env.health.idle();
  const verified = async (dossierId: string, file: string) => {
    const { candidates } = ok(await env.run(env.workspace.citeCandidates({ dossierId, path: file })));
    return candidates.filter((c) => c.verified).map((c) => `${c.title} ${c.detail.split(" ·")[0]}`).sort();
  };
  const own = await verified("DUH", evidence);
  assert.ok(own.some((c) => c.startsWith("Liabilities, again")), own.join());
  assert.ok(own.some((c) => c.startsWith("Annual report")), own.join());
  assert.deepEqual(await verified(ANALYST_NOTES, path), own);
});

test("typing at the start of a note without front matter, as its first company is added, leaves the front matter first", async () => {
  // Which of two insertions at one place comes first is up to the merge: several times, to meet both.
  for (let i = 0; i < 12; i++) {
    const env = await setUp();
    env.put("notes/idea.md", "Mine.\n");
    env.files.sync(ANALYST_NOTES);
    const { version } = await env.note("notes/idea.md");
    ok(await env.setCompanies("notes/idea.md", ["DUH"], version));
    const typed = ok(await env.run(env.workspace.editNote({ dossierId: ANALYST_NOTES, path: "notes/idea.md", base: version, changes: [{ from: 0, to: 0, insert: "My " }] }, env.stamp())));
    ok(await env.run(env.workspace.editNote({ dossierId: ANALYST_NOTES, path: "notes/idea.md", base: typed.version, changes: [{ from: 3, to: 3, insert: "view: " }] }, env.stamp())));
    const { text, companies } = await env.note("notes/idea.md");
    assert.deepEqual(companies!.map((c) => c.dossierId), ["DUH"], text);
    assert.match(text, /^---\ncompanies:\n  - DUH\n---\n+My view: Mine\.\n$/);
  }
});

test("a company with no Dossier here is named as such", async () => {
  const env = await setUp();
  env.put("notes/idea.md", "---\ncompanies: [DUH, GONE]\n---\nMine.\n");
  env.files.sync(ANALYST_NOTES);
  assert.deepEqual((await env.note("notes/idea.md")).companies, [{ dossierId: "DUH", name: "Duh AD" }, { dossierId: "GONE", name: "GONE", noDossier: true }]);
});

test("a note a session took is back before its next tool call, with the edits waiting to be written", async () => {
  const env = await setUp();
  env.put("notes/idea.md", "Mine.\n");
  env.files.sync(ANALYST_NOTES);
  ok(await env.type("notes/idea.md", "More.\n"));
  env.wrote.by = agent;
  rmSync(join(env.researchFolder, "notes/idea.md"));
  assert.equal(env.files.flush(ANALYST_NOTES), true);
  assert.equal(env.disk("notes/idea.md"), "Mine.\nMore.\n");
});

test("an Analyst note's text is taken as it is: a marker pasted into it is the analyst's own text", async () => {
  const env = await setUp();
  const text = "Pasted.<!-- analyst 2026-12-08 --> Mine.<!-- /analyst -->\n";
  env.put("notes/idea.md", text);
  env.files.sync(ANALYST_NOTES);
  assert.equal((await env.note("notes/idea.md")).text, text);
});

test("fixing a Dossier's calc file from an Analyst note offers only the notes that file may cite; the folder's README is never one", async () => {
  const env = await setUp();
  env.put(`dossiers/DUH/${calcs}`, DUH_CALCS.replace("page=4", "page=107"));
  env.files.sync("DUH");
  for (const id of ["DUH", "MICB"]) env.put(`dossiers/${id}/field-notes/2026-12-01-call.md`, `# Call ${id}\n`);
  env.files.sync();
  env.put("notes/README.md", "About this folder.\n");
  const path = await env.create(["DUH", "MICB"]);
  ok(await env.type(path, `Liabilities 2,028,569.[^c1]\n\n[^c1]: calc=${calcs}#c1; x_dossier=DUH\n`));
  await env.health.idle();
  const offered = async (fixing?: { citationId: string }) =>
    ok(await env.run(env.workspace.citeCandidates({ dossierId: ANALYST_NOTES, path, ...(fixing ? { fixing } : {}) }))).candidates.filter((c) => c.group === "note").map((c) => c.title).sort();
  assert.deepEqual(await offered(), ["Call DUH", "Call MICB"]);
  assert.deepEqual(await offered({ citationId: "c1" }), ["Call DUH"]);
  // Its sources too, though the note no longer names the company, and none of the other's.
  env.put(`dossiers/DUH/${evidence}`, `${DUH_NOTE}[^s2]: provider=ceewire; doc=d3; title=Interim report; page=1\n`);
  env.files.sync("DUH");
  env.put(`dossiers/MICB/${evidence}`, "MICB.[^s1]\n\n[^s1]: provider=ceewire; doc=d2; title=MICB report; page=1\n");
  env.files.sync("MICB");
  for (const companies of [["DUH", "MICB"], ["MICB"]]) {
    ok(await env.setCompanies(path, companies));
    const { candidates } = ok(await env.run(env.workspace.citeCandidates({ dossierId: ANALYST_NOTES, path, fixing: { citationId: "c1" } })));
    assert.deepEqual([...new Set(candidates.filter((c) => c.group === "source").map((c) => c.title))], ["Interim report"], companies.join());
  }
  mkdirSync(join(env.researchFolder, "notes/dir.md"));
  symlinkSync("loop.md", join(env.researchFolder, "notes/loop.md"));
  for (const researchPath of ["notes/dir.md", "notes/loop.md"])
    assert.equal(refusal(await env.run(env.workspace.addCitation({ dossierId: ANALYST_NOTES, path, pick: { _tag: "Note", researchPath } }, env.stamp()))), "AddCitationRefused: notRecorded");
  const refused = await env.run(env.workspace.addCitation({ dossierId: ANALYST_NOTES, path, pick: { _tag: "Note", researchPath: "notes/README.md" } }, env.stamp()));
  assert.equal(refusal(refused), "AddCitationRefused: notRecorded");
});

test("a note that can't be read for now, or its folder, isn't taken for a deleted one: typing not on disk yet stays, and is written later", async () => {
  // Too long a name to look up: an error that, like a missing permission, doesn't say it's gone (root has every permission).
  for (const broken of ["notes/idea.md", "notes"]) {
    const reported: Array<string> = [];
    const env = await setUp({ onWriteError: (path) => void reported.push(path) });
    env.put("notes/idea.md", "Mine.\n");
    env.files.sync(ANALYST_NOTES);
    ok(await env.type("notes/idea.md", "Just typed.\n"));
    const full = join(env.researchFolder, broken);
    renameSync(full, `${full}.away`);
    symlinkSync("x".repeat(300), full);
    env.files.sync(ANALYST_NOTES);
    assert.equal(env.files.flush(), false, broken);
    const { text, removed } = await env.note("notes/idea.md");
    assert.deepEqual([text, removed], ["Mine.\nJust typed.\n", false], broken);
    assert.ok(reported.length > 0, broken);
    rmSync(full);
    renameSync(`${full}.away`, full);
    assert.equal(env.files.flush(), true, broken);
    assert.equal(env.disk("notes/idea.md"), "Mine.\nJust typed.\n", broken);
    env.files.close();
  }
});
