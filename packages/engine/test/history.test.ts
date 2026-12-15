import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as Stream from "effect/Stream";
import type { NoteHistory } from "@capinaut/contracts";
import { openStore } from "../src/store.ts";
import { makeWorkspace } from "../src/workspace.ts";
import { fakeGateway } from "./fake-providers.ts";

// A note's history (docs/ui/slice-2.md#3-go-back-through-a-notes-changes).

const temp = () => mkdtempSync(join(tmpdir(), "capinaut-history-"));
const path = "notes/2026-12-08-business-model.md";
const session = { _tag: "Agent", harness: "claude-code", sessionId: "s_bbbbbbbbbb" } as const;
const note = (body: string) => `---\nkind: note\nplaybook: "Business Model"\nstatus: draft\n---\n\n# Business model\n\n${body}`;
const first = <A, E>(stream: Stream.Stream<A, E>, n = 1) => Effect.runPromise(stream.pipe(Stream.take(n), Stream.runCollect));

const setUp = async () => {
  const store = await openStore(temp());
  let clock = Date.UTC(2026, 11, 8, 10);
  const edited: Array<string> = [];
  const workspace = await Effect.runPromise(
    makeWorkspace({
      store,
      dataProviders: fakeGateway([{ id: "ceewire" }]).dataProviders,
      gatewayConfigPath: "/nowhere/gateway.json",
      researchFolder: temp(),
      now: () => new Date(clock),
      deviceLabel: (id) => ({ "dev-1": "studio-mac" })[id],
      sessionName: (id) => (id === "s_bbbbbbbbbb" ? "Deep dive" : undefined),
      onNoteEdited: (_dossierId, p) => edited.push(p),
    }),
  );
  await Effect.runPromise(workspace.createDossier({ issuerId: "ceewire:iss-1" }, { deviceId: "dev-1" }));
  const minutes = (n: number) => {
    clock += n * 60_000;
  };
  let request = 0;
  const stamp = (deviceId = "dev-1") => ({ deviceId, requestId: `r_${String(request++).padStart(16, "0")}` });
  /** Inserts `insert` after `after` in the note's text, as the analyst. */
  const edit = (after: string, insert: string, deviceId?: string) => {
    const text = store.fileText("EXB", path)!;
    const at = text.indexOf(after) + after.length;
    return Effect.runPromise(
      workspace.editNote({ dossierId: "EXB", path, base: store.fileHeads("EXB", path)!, changes: [{ from: at, to: at, insert }] }, stamp(deviceId)),
    );
  };
  return { store, workspace, edited, minutes, stamp, edit, now: () => new Date(clock) };
};

const lines = (history: NoteHistory) =>
  history.versions.map((v) => [v.author._tag, v.kind, v.passages.changed + v.passages.added + v.passages.removed, v.sessionName]);

test("History lists a session's note, a change on disk and the analyst's sitting, newest first", async () => {
  const { store, workspace, minutes, edit, now } = await setUp();
  store.writeFile("EXB", path, note("Holding of MICB.\n\nInsurance.\n"), session, now());
  minutes(60);
  store.writeFile("EXB", path, note("Holding of MICB.\n\nInsurance.\n\nAsk IR.\n"), { _tag: "Disk" }, now());
  minutes(60);
  await edit("Holding of MICB", " (78%)");
  minutes(5);
  await edit("Insurance", " sold");

  const [snapshot] = await first(workspace.watchHistory("EXB", path));
  const history = snapshot!.value;
  assert.deepEqual(lines(history), [
    ["Analyst", "edited", 2, undefined],
    ["Disk", "edited", 1, undefined],
    ["Agent", "created", 3, "Deep dive"],
  ]);
  assert.deepEqual(history.versions[1]!.passages, { changed: 0, added: 1, removed: 0 });
  assert.deepEqual(history.devices, { "dev-1": "studio-mac" });
  assert.equal(history.restorable, true);
  await store.close();
});

test("a 10-minute pause, another device or leaving the note starts a new sitting", async () => {
  const { store, workspace, minutes, edit, now } = await setUp();
  store.writeFile("EXB", path, note("One.\n\nTwo.\n"), session, now());
  await edit("One", " a");
  minutes(11);
  await edit("One", " b");
  await edit("Two", " c", "dev-2");

  // Watching the note, then leaving it for more than a reconnect.
  const fiber = Effect.runFork(workspace.watchNote("EXB", path, undefined, "dev-1").pipe(Stream.runDrain));
  await new Promise((r) => setTimeout(r, 10));
  await edit("Two", " d");
  minutes(1);
  await edit("Two", " e");
  await Effect.runPromise(Fiber.interrupt(fiber));
  minutes(1);
  await edit("Two", " f");

  const [snapshot] = await first(workspace.watchHistory("EXB", path));
  // created, a, b, c (dev-2), d+e, f
  assert.deepEqual(snapshot!.value.versions.map((v) => v.author._tag).reverse(), ["Agent", "Analyst", "Analyst", "Analyst", "Analyst", "Analyst"]);
  assert.equal(store.fileVersions("EXB", path).length, 6);
  await store.close();
});

test("a watch that comes back within seconds is a reconnect: the sitting goes on", async () => {
  const { store, workspace, edit, now } = await setUp();
  store.writeFile("EXB", path, note("One.\n"), session, now());
  const watch = () => Effect.runFork(workspace.watchNote("EXB", path, undefined, "dev-1").pipe(Stream.runDrain));
  const a = watch();
  await new Promise((r) => setTimeout(r, 10));
  await edit("One", " a");
  await Effect.runPromise(Fiber.interrupt(a));
  const b = watch();
  await new Promise((r) => setTimeout(r, 10));
  await edit("One a", " b");
  await Effect.runPromise(Fiber.interrupt(b));
  assert.equal(store.fileVersions("EXB", path).length, 2);
  await store.close();
});

test("a past version shows the note as it was, what it changed, its changed sources, and no health", async () => {
  const { store, workspace, minutes, edit, now } = await setUp();
  store.writeFile("EXB", path, note("Loans 33,784.[^s1]\n\nCapital is thin.\n\n[^s1]: provider=ceewire; doc=d1; page=8\n"), session, now());
  minutes(60);
  const text = store.fileText("EXB", path)!;
  const thin = text.indexOf("thin");
  const page = text.indexOf("page=8") + 5;
  await Effect.runPromise(
    workspace.editNote(
      { dossierId: "EXB", path, base: store.fileHeads("EXB", path)!, changes: [{ from: thin, to: thin + 4, insert: "adequate" }, { from: page, to: page + 1, insert: "9" }] },
      { deviceId: "dev-1", requestId: "r_0000000000000001" },
    ),
  );
  minutes(60);
  await edit("Loans 33,784.[^s1]", " Today.");

  const [history] = await first(workspace.watchHistory("EXB", path));
  const sitting = history!.value.versions[1]!;
  const [snapshot] = await first(workspace.watchVersion("EXB", path, sitting.id));
  const view = snapshot!.value;
  assert.equal(view.latest, false);
  assert.equal(view.title, "Business model");
  assert.equal(view.text.includes("Capital is adequate."), true);
  assert.equal(view.text.includes("Today."), false);
  assert.deepEqual(
    view.changes.map((c) => [view.text.slice(c.from, c.to), c.removed]),
    [["adequate", "thin"], ["9", "8"]],
  );
  assert.deepEqual(view.sourcesChanged, [
    { id: "s1", number: 1, before: "provider=ceewire; doc=d1; page=8", after: "provider=ceewire; doc=d1; page=9" },
  ]);
  assert.deepEqual(view.citations.map((c) => [c.id, c.health]), [["s1", undefined]]);
  assert.equal(view.authorship.some((r) => r.version === sitting.id && r.author._tag === "Analyst"), true);
  assert.deepEqual(view.devices, { "dev-1": "studio-mac" });

  // The first version wrote everything: nothing is tinted.
  const created = history!.value.versions.at(-1)!;
  const [original] = await first(workspace.watchVersion("EXB", path, created.id));
  assert.deepEqual([original!.value.changes, original!.value.sourcesChanged], [[], []]);

  const missing = await Effect.runPromiseExit(workspace.watchVersion("EXB", path, "nope").pipe(Stream.take(1), Stream.runCollect));
  assert.ok(Exit.isFailure(missing));
  assert.match(JSON.stringify(missing.cause), /NoteVersionNotFound/);
  await store.close();
});

test("the latest version's view follows the sitting as it grows", async () => {
  const { store, workspace, edit, now } = await setUp();
  store.writeFile("EXB", path, note("One.\n"), session, now());
  await edit("One", " a");
  const id = store.fileVersions("EXB", path).at(-1)!.id;
  const events = Effect.runPromise(workspace.watchVersion("EXB", path, id).pipe(Stream.take(2), Stream.runCollect));
  await new Promise((r) => setTimeout(r, 10));
  await edit("One a", " b");
  const [snapshot, update] = await events;
  assert.equal(snapshot!.value.latest, true);
  assert.equal(snapshot!.value.text.includes("One a b"), false);
  assert.equal(update!.value.text.includes("One a b"), true);
  await store.close();
});

test("Restore puts a version's text back as a new version of the analyst's, and writes the note out", async () => {
  const { store, workspace, edited, minutes, stamp, edit, now } = await setUp();
  const original = note("Holding of MICB.\n");
  store.writeFile("EXB", path, original, session, now());
  minutes(60);
  await edit("Holding of MICB", " (78%)");
  const created = store.fileVersions("EXB", path)[0]!;
  edited.length = 0;

  await Effect.runPromise(workspace.restoreVersion({ dossierId: "EXB", path, version: created.id }, stamp()));
  assert.equal(store.fileText("EXB", path), original);
  assert.deepEqual(edited, [path]);
  const [snapshot] = await first(workspace.watchHistory("EXB", path));
  const top = snapshot!.value.versions[0]!;
  assert.deepEqual([top.author, top.kind, top.restoredFrom], [{ _tag: "Analyst", device: "dev-1" }, "restored", { id: created.id, at: created.at }]);
  // Today's text stays in the history.
  assert.equal(snapshot!.value.versions.length, 3);

  // An edit after the restore is a sitting of its own.
  await edit("Holding", " ok");
  assert.equal(store.fileVersions("EXB", path).length, 4);

  // Restoring the text the note already has adds nothing.
  const latest = store.fileVersions("EXB", path).at(-1)!;
  await Effect.runPromise(workspace.restoreVersion({ dossierId: "EXB", path, version: latest.id }, stamp()));
  assert.equal(store.fileVersions("EXB", path).length, 4);
  await store.close();
});

test("Restore is refused on a calc file, on a note deleted on disk and for a version the note never had", async () => {
  const { store, workspace, stamp, now } = await setUp();
  const calc = "calcs/2026-12-08-valuation.md";
  store.writeFile("EXB", calc, "# Calcs\n", session, now());
  store.writeFile("EXB", path, note("One.\n"), session, now());
  const restore = (p: string, version: string) => Effect.runPromiseExit(workspace.restoreVersion({ dossierId: "EXB", path: p, version }, stamp()));

  const [calcHistory] = await first(workspace.watchHistory("EXB", calc));
  assert.equal(calcHistory!.value.restorable, false);
  assert.equal(calcHistory!.value.versions.length, 1);
  assert.match(JSON.stringify((await restore(calc, store.fileVersions("EXB", calc)[0]!.id)).toJSON()), /notEditable/);

  assert.match(JSON.stringify((await restore(path, "nope")).toJSON()), /NoteVersionNotFound/);

  const version = store.fileVersions("EXB", path)[0]!.id;
  store.removeFile("EXB", path, { _tag: "Disk" }, now());
  assert.match(JSON.stringify((await restore(path, version)).toJSON()), /removed/);
  const [history] = await first(workspace.watchHistory("EXB", path));
  assert.equal(history!.value.restorable, false);
  assert.equal(history!.value.versions[0]!.kind, "deleted");
  await store.close();
});

test("the editor's last save just after leaving, or a retry before the watch reconnects, stays in the sitting", async () => {
  const { store, workspace, minutes, edit, now } = await setUp();
  store.writeFile("EXB", path, note("One.\n"), session, now());
  const watch = () => Effect.runFork(workspace.watchNote("EXB", path, undefined, "dev-1").pipe(Stream.runDrain));
  const a = watch();
  await new Promise((r) => setTimeout(r, 10));
  await edit("One", " a");
  await Effect.runPromise(Fiber.interrupt(a));
  // Saved on the way out, then a retried edit before the watch is back.
  await edit("One a", " b");
  minutes(0.2);
  await edit("One a b", " c");
  assert.equal(store.fileVersions("EXB", path).length, 2);
  // Back five minutes later, without a reconnect: a new sitting.
  minutes(5);
  const b = watch();
  await new Promise((r) => setTimeout(r, 10));
  await edit("One a b c", " d");
  await Effect.runPromise(Fiber.interrupt(b));
  assert.equal(store.fileVersions("EXB", path).length, 3);
  await store.close();
});

test("Restore brings back the body and keeps today's front matter", async () => {
  const { store, workspace, minutes, stamp, edit, now } = await setUp();
  store.writeFile("EXB", path, note("Holding of MICB.\n"), session, now());
  const created = store.fileVersions("EXB", path)[0]!;
  minutes(60);
  await edit("Holding of MICB", " (78%)");
  store.writeFile("EXB", path, store.fileText("EXB", path)!.replace("status: draft", "status: reviewed"), { _tag: "Disk" }, now());
  await Effect.runPromise(workspace.restoreVersion({ dossierId: "EXB", path, version: created.id }, stamp()));
  assert.equal(store.fileText("EXB", path), note("Holding of MICB.\n").replace("status: draft", "status: reviewed"));
  await store.close();
});

test("a new sitting begun after leaving the note doesn't carry the leaving over to its next edit", async () => {
  const { store, workspace, minutes, edit, now } = await setUp();
  store.writeFile("EXB", path, note("One.\n"), session, now());
  const watch = Effect.runFork(workspace.watchNote("EXB", path, undefined, "dev-1").pipe(Stream.runDrain));
  await new Promise((r) => setTimeout(r, 10));
  await edit("One", " a");
  await Effect.runPromise(Fiber.interrupt(watch));
  minutes(1);
  await edit("One a", " b");
  minutes(1);
  await edit("One a b", " c");
  // created, a, b+c
  assert.equal(store.fileVersions("EXB", path).length, 3);
  await store.close();
});

test("Restore onto a note emptied down to its front matter keeps a line break before the body", async () => {
  const { store, workspace, minutes, stamp, now } = await setUp();
  store.writeFile("EXB", path, note("Holding of MICB.\n"), session, now());
  const created = store.fileVersions("EXB", path)[0]!;
  minutes(60);
  store.writeFile("EXB", path, `---\nkind: note\nplaybook: "Business Model"\nstatus: reviewed\n---`, { _tag: "Disk" }, now());
  await Effect.runPromise(workspace.restoreVersion({ dossierId: "EXB", path, version: created.id }, stamp()));
  assert.equal(store.fileText("EXB", path), note("Holding of MICB.\n").replace("status: draft", "status: reviewed"));
  await store.close();
});
