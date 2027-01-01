import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import fs, { chmodSync, existsSync, mkdirSync, readFileSync, rmSync, symlinkSync, utimesSync, writeFileSync } from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import { join } from "node:path";
import { ANALYST_NOTES, type NoteAuthor } from "@capinaut/contracts";
import { makeResearchFiles } from "../src/research-files.ts";
import { openStore } from "../src/store.ts";
import { tempDir } from "../../gateway/test/temp-dir.ts";

const temp = (name: string) => tempDir(`capinaut-${name}-`);
const agent: NoteAuthor = { _tag: "Agent", harness: "claude-code", sessionId: "s_0123456789" };

const setUp = async (dirs: { researchFolder?: string; dataDir?: string; writeDelayMs?: number; onWriteError?: (path: string, error: unknown) => void; onMandatesChanged?: () => void } = {}) => {
  const researchFolder = dirs.researchFolder ?? temp("research");
  const dataDir = dirs.dataDir ?? temp("data");
  const store = await openStore(dataDir);
  if (store.dossier("MICB") === undefined) {
    store.createDossier(
      { id: "MICB", name: "Moldindconbank", issuerIds: ["ceewire:iss_1"], listings: [], createdAt: "2026-12-08T10:00:00.000Z" },
      { deviceId: "dev-1" },
    );
  }
  for (const dir of ["notes", "calcs", "field-notes"]) mkdirSync(join(researchFolder, "dossiers", "MICB", dir), { recursive: true });
  const seen: Array<{ dossierId: string; path: string; mtime: number }> = [];
  let author: NoteAuthor = agent;
  const files = makeResearchFiles({
    researchFolder,
    store,
    stateFile: join(dataDir, "disk-versions.json"),
    writeDelayMs: dirs.writeDelayMs ?? 30,
    ...(dirs.onWriteError ? { onWriteError: dirs.onWriteError } : {}),
    ...(dirs.onMandatesChanged ? { onMandatesChanged: dirs.onMandatesChanged } : {}),
    attribute: (dossierId, path, mtime) => {
      seen.push({ dossierId, path, mtime: mtime.getTime() });
      return author;
    },
  });
  const write = (path: string, text: string, at = new Date("2026-12-08T10:30:00Z")) => {
    const full = join(researchFolder, "dossiers", path);
    writeFileSync(full, text);
    utimesSync(full, at, at);
  };
  const read = (path: string) => readFileSync(join(researchFolder, "dossiers", path), "utf8");
  return { researchFolder, dataDir, store, files, seen, write, read, setAuthor: (a: NoteAuthor) => (author = a) };
};

test("notes and calcs the harness writes come in as changes, attributed and timed by the file", async () => {
  const { store, files, seen, write } = await setUp();
  write("MICB/notes/2026-12-08-capital.md", "# Capital\n");
  write("MICB/calcs/2026-12-08-capital.md", "# Calcs\n");
  // Other parts of the Dossier aren't evidence, and other files aren't notes.
  write("MICB/dossier.md", "Moldindconbank\n");
  write("MICB/notes/scratch.txt", "x");
  files.sync();
  assert.deepEqual(store.files("MICB"), ["calcs/2026-12-08-capital.md", "notes/2026-12-08-capital.md"]);
  assert.deepEqual(store.fileHistory("MICB", "notes/2026-12-08-capital.md"), [{ author: agent, at: "2026-12-08T10:30:00.000Z" }]);
  assert.deepEqual(seen[0], { dossierId: "MICB", path: "calcs/2026-12-08-capital.md", mtime: Date.parse("2026-12-08T10:30:00Z") });
  await store.close();
});

test("a file that hasn't changed adds nothing; an edit and a removal do", async () => {
  const { store, files, write, researchFolder, setAuthor } = await setUp();
  write("MICB/notes/x.md", "one\n");
  files.sync();
  files.sync("MICB");
  assert.equal(store.fileHistory("MICB", "notes/x.md").length, 1);
  setAuthor({ _tag: "Disk" });
  write("MICB/notes/x.md", "one\ntwo\n", new Date("2026-12-08T12:00:00Z"));
  files.sync("MICB");
  assert.deepEqual(store.fileHistory("MICB", "notes/x.md").at(-1), { author: { _tag: "Disk" }, at: "2026-12-08T12:00:00.000Z" });
  rmSync(join(researchFolder, "dossiers", "MICB", "notes", "x.md"));
  files.sync("MICB");
  assert.deepEqual(store.files("MICB"), []);
  await store.close();
});

test("folders without a Dossier are left alone", async () => {
  const { store, files, researchFolder } = await setUp();
  mkdirSync(join(researchFolder, "dossiers", "OTHER", "notes"), { recursive: true });
  writeFileSync(join(researchFolder, "dossiers", "OTHER", "notes", "x.md"), "x");
  files.sync();
  assert.deepEqual(store.files("OTHER"), []);
  await store.close();
});

test("watching picks up a file written on disk", async () => {
  const { store, files, researchFolder } = await setUp();
  const stop = files.watch({ debounceMs: 20 });
  writeFileSync(join(researchFolder, "dossiers", "MICB", "notes", "y.md"), "watched\n");
  for (let i = 0; i < 100 && store.fileText("MICB", "notes/y.md") === undefined; i++) await new Promise((r) => setTimeout(r, 20));
  assert.equal(store.fileText("MICB", "notes/y.md"), "watched\n");
  stop();
  await store.close();
});

test("a link to itself, there at the start or made while watching, stops nothing", async (t) => {
  const { store, files, researchFolder } = await setUp();
  const dir = join(researchFolder, "dossiers", "MICB", "notes");
  symlinkSync("before.md", join(dir, "before.md"));
  const stop = files.watch({ debounceMs: 20 });
  t.after(stop);
  symlinkSync("loop.md", join(dir, "loop.md"));
  await new Promise((r) => setTimeout(r, 200));
  writeFileSync(join(dir, "after.md"), "still watched\n");
  await until(() => store.fileText("MICB", "notes/after.md") !== undefined);
  assert.equal(store.fileText("MICB", "notes/after.md"), "still watched\n");
  assert.deepEqual(store.files("MICB"), ["notes/after.md"]);
  stop();
  await store.close();
});

const analyst: NoteAuthor = { _tag: "Analyst", device: "dev-1" };
const until = async (ready: () => boolean) => { for (let i = 0; i < 100 && !ready(); i++) await new Promise((r) => setTimeout(r, 10)); };
const refused = () => Object.assign(new Error("EACCES: permission denied"), { code: "EACCES" });

test("a Dossier that can't be read for a while is synced again until it can, with no event to say so", async (t) => {
  const told: Array<string> = [];
  const { store, files, researchFolder, write } = await setUp({ onWriteError: (path) => told.push(path) });
  const dir = join(researchFolder, "dossiers", "MICB", "notes");
  write("MICB/notes/idea.md", "one\n");
  files.sync();
  const stop = files.watch({ debounceMs: 20 });
  t.after(stop);
  const { readdirSync } = fs;
  t.mock.method(fs, "readdirSync", ((path: string, ...rest: Array<never>) => {
    if (path === dir) throw refused();
    return readdirSync(path, ...rest);
  }) as typeof readdirSync);
  syncBuiltinESMExports();
  t.after(() => (t.mock.restoreAll(), syncBuiltinESMExports()));
  write("MICB/notes/idea.md", "two\n");
  writeFileSync(join(dir, "new.md"), "new\n");
  await until(() => told.length >= 3);
  assert.ok(told.length >= 3);
  assert.deepEqual(store.files("MICB"), ["notes/idea.md"]);
  t.mock.restoreAll();
  syncBuiltinESMExports();
  await until(() => store.fileText("MICB", "notes/new.md") !== undefined);
  assert.equal(store.fileText("MICB", "notes/idea.md"), "two\n");
  assert.equal(store.fileText("MICB", "notes/new.md"), "new\n");
  files.close();
  stop();
  await store.close();
});

test("a watcher that fails is told once, and watches again with what changed meanwhile", async (t) => {
  const told: Array<string> = [];
  const { store, files, researchFolder, write } = await setUp({ onWriteError: (path) => told.push(path) });
  write("MICB/notes/idea.md", "one\n");
  write("MICB/notes/old.md", "old\n");
  files.sync();
  const { watch } = fs;
  const open = new Map<string, fs.FSWatcher>();
  let refuse = false;
  t.mock.method(fs, "watch", ((path: string, ...rest: Array<never>) => {
    if (refuse) throw refused();
    const watcher = (watch as (...args: Array<unknown>) => fs.FSWatcher)(path, ...rest);
    open.set(path, watcher);
    return watcher;
  }) as typeof watch);
  syncBuiltinESMExports();
  t.after(() => (t.mock.restoreAll(), syncBuiltinESMExports()));
  const stop = files.watch({ debounceMs: 20 });
  t.after(stop);
  refuse = true;
  open.get(researchFolder)!.emit("error", refused());
  write("MICB/notes/idea.md", "two\n");
  rmSync(join(researchFolder, "dossiers", "MICB", "notes", "old.md"));
  await new Promise((r) => setTimeout(r, 300));
  assert.deepEqual(told, [researchFolder]);
  assert.equal(store.fileText("MICB", "notes/idea.md"), "one\n");
  refuse = false;
  await until(() => store.files("MICB").length === 1);
  assert.equal(store.fileText("MICB", "notes/idea.md"), "two\n");
  assert.deepEqual(store.files("MICB"), ["notes/idea.md"]);
  writeFileSync(join(researchFolder, "dossiers", "MICB", "notes", "later.md"), "later\n");
  await until(() => store.fileText("MICB", "notes/later.md") !== undefined);
  assert.equal(store.fileText("MICB", "notes/later.md"), "later\n");
  files.close();
  stop();
  await store.close();
});

for (const [name, folder, id] of [["a Dossier's notes", join("dossiers", "MICB", "notes"), "MICB"], ["Analyst notes", "notes", ANALYST_NOTES], ["every Dossier", "dossiers", "MICB"]] as const) {
  test(`changes on disk arrive after the folder of ${name} was unreadable for a while`, { skip: process.getuid?.() === 0 && "root reads everything" }, async (t) => {
    const told: Array<string> = [];
    const { store, files, researchFolder } = await setUp({ onWriteError: (path) => told.push(path) });
    const dir = join(researchFolder, folder);
    const notes = join(researchFolder, id === ANALYST_NOTES ? "notes" : join("dossiers", "MICB", "notes"));
    mkdirSync(notes, { recursive: true });
    writeFileSync(join(notes, "idea.md"), "one\n");
    files.sync();
    const stop = files.watch({ debounceMs: 20 });
    t.after(stop);
    chmodSync(dir, 0);
    t.after(() => chmodSync(dir, 0o755));
    await until(() => told.length > 0);
    assert.ok(told.length > 0);
    chmodSync(dir, 0o755);
    await new Promise((r) => setTimeout(r, 100));
    writeFileSync(join(notes, "idea.md"), "two\n");
    writeFileSync(join(notes, "new.md"), "new\n");
    await until(() => store.fileText(id, "notes/new.md") !== undefined && store.fileText(id, "notes/idea.md") === "two\n");
    assert.equal(store.fileText(id, "notes/idea.md"), "two\n");
    assert.equal(store.fileText(id, "notes/new.md"), "new\n");
    files.close();
    stop();
    await store.close();
  });
}

const note = "notes/2026-12-08-capital.md", key = `MICB/${note}`;

test("analyst edits write marked, ignore read-back, strip harness markers, and merge with disk edits", async () => {
  const { store, files, write, read } = await setUp();
  const baseText = "---\nkind: note\n---\n# Capital\n\nCET1 was 18.2%.\n";
  write(key, baseText);
  files.sync();
  store.editFile("MICB", note, store.fileHeads("MICB", note)!, [{ from: baseText.length - 1, to: baseText.length - 1, insert: " Comfortable." }], analyst, { at: new Date("2026-12-13T09:00:00Z") });
  files.edited("MICB", note);
  await until(() => read(key).includes("Comfortable"));
  assert.equal(read(key), "---\nkind: note\n---\n# Capital\n\nCET1 was 18.2%.<!-- analyst 2026-12-13 --> Comfortable.<!-- /analyst -->\n");
  const changes = store.fileHistory("MICB", note).length;
  files.sync("MICB");
  assert.equal(store.fileHistory("MICB", note).length, changes);
  assert.equal(store.fileText("MICB", note), "---\nkind: note\n---\n# Capital\n\nCET1 was 18.2%. Comfortable.\n");
  // A harness can't claim analyst text with markers of its own; they're stripped.
  write(key, "---\nkind: note\n---\n# Capital\n\nA <!-- analyst 2026-01-01 -->claimed<!-- /analyst --> line. Comfortable.\n");
  files.sync();
  assert.equal(store.fileText("MICB", note), "---\nkind: note\n---\n# Capital\n\nA claimed line. Comfortable.\n");
  assert.deepEqual(store.authorship("MICB", note).filter((r) => r.author._tag === "Analyst").map((r) => store.fileText("MICB", note)!.slice(r.from, r.to)), [" Comfortable."]);
  await store.close();

  const a = await setUp();
  a.write(key, "Margins held.\nCapital is thin.\n");
  a.files.sync();
  a.store.editFile("MICB", note, a.store.fileHeads("MICB", note)!, [{ from: 13, to: 13, insert: " Mostly." }], analyst);
  a.files.edited("MICB", note);
  a.setAuthor({ _tag: "Disk" });
  a.write(key, "Margins held.\nCapital is adequate.\n", new Date("2026-12-13T09:00:00Z"));
  a.files.sync("MICB");
  assert.equal(a.store.fileText("MICB", note), "Margins held. Mostly.\nCapital is adequate.\n");
  await until(() => a.read(key).includes("Mostly"));
  assert.match(a.read(key), /^Margins held\.<!-- analyst \d{4}-\d{2}-\d{2} --> Mostly\.<!-- \/analyst -->\nCapital is adequate\.\n$/);
  a.files.close();
  await a.store.close();

  const b = await setUp();
  b.write(key, "one\ntwo\n");
  b.files.sync();
  b.store.editFile("MICB", note, b.store.fileHeads("MICB", note)!, [{ from: 0, to: 3, insert: "ONE" }], analyst);
  b.files.edited("MICB", note);
  b.write(key, "one\ntwo\nthree\n");
  b.files.flush("MICB");
  assert.equal(b.store.fileText("MICB", note), "ONE\ntwo\nthree\n");
  assert.match(b.read(key), /ONE<!-- \/analyst -->\ntwo\nthree\n$/);
  b.files.close();
  await b.store.close();
});

test("a state file that can't be saved leaves memory, the file, and the note as they were, then retries", async () => {
  const env = await setUp({ writeDelayMs: 60_000 });
  env.write(key, "one\ntwo\n");
  env.files.sync();
  const stateFile = join(env.dataDir, "disk-versions.json");
  const saved = readFileSync(stateFile, "utf8");
  mkdirSync(`${stateFile}.tmp`); // saving the state file now fails
  env.store.editFile("MICB", note, env.store.fileHeads("MICB", note)!, addThree, analyst);
  env.files.edited("MICB", note);
  env.files.flush();
  assert.equal(readFileSync(stateFile, "utf8"), saved);
  assert.equal(env.read(key), "one\ntwo\n");
  assert.equal(existsSync(join(env.researchFolder, "dossiers", `${key}.capinaut-write`)), false);
  rmSync(`${stateFile}.tmp`, { recursive: true });
  env.files.flush();
  assert.match(env.read(key), /three/);
  assert.equal(JSON.parse(readFileSync(stateFile, "utf8"))[key].writing, undefined);
  env.files.close();
  await env.store.close();
});

test("a disk edit merged while the state file can't be saved is merged once", async () => {
  const env = await setUp({ writeDelayMs: 20 });
  env.write(key, "one\n");
  env.files.sync();
  const stateFile = join(env.dataDir, "disk-versions.json");
  mkdirSync(`${stateFile}.tmp`); // saving the state file now fails
  env.store.editFile("MICB", note, env.store.fileHeads("MICB", note)!, [{ from: 0, to: 0, insert: "A " }], analyst);
  env.files.edited("MICB", note);
  env.write(key, "one\ntwo\n");
  env.files.sync();
  await new Promise((r) => setTimeout(r, 200)); // the pending write keeps retrying
  assert.equal(env.store.fileText("MICB", note), "A one\n"); // the merge waits for the state file
  assert.equal(env.read(key), "one\ntwo\n");
  rmSync(`${stateFile}.tmp`, { recursive: true });
  await until(() => env.read(key).includes("A "));
  assert.equal(env.store.fileText("MICB", note), "A one\ntwo\n");
  assert.equal(env.read(key).split("two").length, 2);
  env.files.close();
  await env.store.close();
});

test("a disk edit isn't merged twice across a restart when the state file was behind", async () => {
  // The state file can't be saved: the merge waits, and happens once after the restart.
  const a = await setUp();
  const stateA = join(a.dataDir, "disk-versions.json");
  a.write(key, "one\n");
  a.files.sync();
  mkdirSync(`${stateA}.tmp`);
  a.write(key, "one\ntwo\n");
  a.files.sync();
  a.files.flush();
  a.files.close();
  await a.store.close();
  rmSync(`${stateA}.tmp`, { recursive: true });
  const a2 = await setUp({ researchFolder: a.researchFolder, dataDir: a.dataDir });
  a2.files.sync();
  assert.equal(a2.store.fileText("MICB", note), "one\ntwo\n");
  a2.files.close();
  await a2.store.close();

  // The state file is older than the store (restored, or a save lost): the store already has the text.
  const b = await setUp();
  const stateB = join(b.dataDir, "disk-versions.json");
  b.write(key, "one\n");
  b.files.sync();
  const old = readFileSync(stateB, "utf8");
  b.write(key, "one\ntwo\n");
  b.files.sync();
  b.files.close();
  await b.store.close();
  writeFileSync(stateB, old);
  const b2 = await setUp({ researchFolder: b.researchFolder, dataDir: b.dataDir });
  b2.files.sync();
  assert.equal(b2.store.fileText("MICB", note), "one\ntwo\n");
  b2.files.close();
  await b2.store.close();
});

test("disk changes that waited for the state file come in once it saves, without another change", async () => {
  const env = await setUp();
  const stateFile = join(env.dataDir, "disk-versions.json");
  env.write(key, "one\n");
  env.files.sync();
  mkdirSync(`${stateFile}.tmp`); // saving the state file now fails
  env.write(key, "one\ntwo\n");
  env.write("MICB/notes/new.md", "fresh\n");
  env.files.sync();
  assert.equal(env.store.fileText("MICB", note), "one\n");
  assert.equal(env.store.fileText("MICB", "notes/new.md"), undefined);
  assert.equal(env.files.flush("MICB"), true); // no edits pending: tool calls aren't refused
  rmSync(`${stateFile}.tmp`, { recursive: true });
  await until(() => env.store.fileText("MICB", "notes/new.md") !== undefined);
  assert.equal(env.store.fileText("MICB", note), "one\ntwo\n");
  assert.equal(env.store.fileText("MICB", "notes/new.md"), "fresh\n");
  env.files.close();
  await env.store.close();
});

const restart = async (
  initial: string,
  setup: (
    env: Awaited<ReturnType<typeof setUp>>,
    known: ReadonlyArray<string>,
    setDisk: (w: ReadonlyArray<string>, beforeRename?: boolean) => void,
  ) => void,
) => {
  const first = await setUp({ writeDelayMs: 60_000 });
  first.write(key, initial);
  first.files.sync();
  const known = first.store.fileHeads("MICB", note)!;
  setup(first, known, (writing, beforeRename = false) => {
    writeFileSync(join(first.dataDir, "disk-versions.json"), JSON.stringify({ [key]: { version: known, writing } }));
    // Stopped before the rename: the temp file is still there.
    if (beforeRename) writeFileSync(join(first.researchFolder, "dossiers", `${key}.capinaut-write`), "half-written");
  });
  first.files.close();
  await first.store.close();
  const again = await setUp({ researchFolder: first.researchFolder, dataDir: first.dataDir });
  again.files.sync();
  return again;
};

const addThree = [{ from: 8, to: 8, insert: "three\n" }];
const addMostly = [{ from: 13, to: 13, insert: " Mostly" }];
const lost = ["ab".repeat(32)];

const recoveryCases: Array<[string, string, Parameters<typeof restart>[1], (env: Awaited<ReturnType<typeof setUp>>) => Promise<void>]> = [
  ["unwritten edit flushes after restart", "one\ntwo\n", (f, k) => {
    f.store.editFile("MICB", note, k, addThree, analyst);
    f.files.edited("MICB", note);
    assert.equal(f.read(key), "one\ntwo\n");
  }, async (e) => {
    assert.equal(e.store.fileText("MICB", note), "one\ntwo\nthree\n");
    await until(() => e.read(key).includes("three"));
    assert.match(e.read(key), /^one\ntwo<!-- analyst [\d-]+ -->\nthree<!-- \/analyst -->\n$/);
  }],
  ["stopped after rename before clearing writing", "one\ntwo\n", (f, k, setDisk) => {
    f.store.editFile("MICB", note, k, addThree, analyst);
    f.files.edited("MICB", note);
    f.files.flush();
    setDisk(f.store.fileHeads("MICB", note)!);
  }, async (e) => {
    assert.equal(e.store.fileText("MICB", note), "one\ntwo\nthree\n");
    assert.equal(JSON.parse(readFileSync(join(e.dataDir, "disk-versions.json"), "utf8"))[key].writing, undefined);
  }],
  ["stopped before rename with writing set", "one\ntwo\n", (f, k, setDisk) => {
    f.store.editFile("MICB", note, k, addThree, analyst);
    setDisk(f.store.fileHeads("MICB", note)!, true);
  }, async (e) => {
    assert.equal(e.store.fileText("MICB", note), "one\ntwo\nthree\n");
    assert.equal(existsSync(join(e.researchFolder, "dossiers", `${key}.capinaut-write`)), false);
    await until(() => e.read(key).includes("three"));
  }],
  ["stopped after rename, then the file changed before restart", "one\ntwo\n", (f, k, setDisk) => {
    f.store.editFile("MICB", note, k, addThree, analyst);
    f.files.edited("MICB", note);
    f.files.flush();
    setDisk(f.store.fileHeads("MICB", note)!);
    writeFileSync(join(f.researchFolder, "dossiers", key), `${f.read(key)}four\n`);
  }, async (e) => {
    assert.equal(e.store.fileText("MICB", note), "one\ntwo\nthree\nfour\n");
  }],
  ["lost store save after rename recovers once without duplicating", "Margins held.\n", (f, k, setDisk) => {
    f.store.editFile("MICB", note, k, addMostly, analyst);
    writeFileSync(join(f.researchFolder, "dossiers", key), "Margins held. Mostly on pricing.\n");
    setDisk(lost);
  }, async (e) => {
    assert.equal(e.store.fileText("MICB", note), "Margins held. Mostly on pricing.\n");
  }],
  ["lost store save before rename still flushes saved edits", "Margins held.\n", (f, k, setDisk) => {
    f.store.editFile("MICB", note, k, addMostly, analyst);
    setDisk(lost, true);
  }, async (e) => {
    assert.equal(e.store.fileText("MICB", note), "Margins held. Mostly\n");
    await until(() => e.read(key).includes("Mostly"));
  }],
  ["lost store save before rename, with nothing else to write, still merges later disk edits", "Margins held.\n", (_f, _k, setDisk) => {
    setDisk(lost, true);
  }, async (e) => {
    assert.equal(JSON.parse(readFileSync(join(e.dataDir, "disk-versions.json"), "utf8"))[key].writing, undefined);
    e.store.editFile("MICB", note, e.store.fileHeads("MICB", note)!, addMostly, analyst);
    e.files.edited("MICB", note);
    e.write(key, "Margins held.\nCapital is thin.\n");
    e.files.sync();
    assert.equal(e.store.fileText("MICB", note), "Margins held. Mostly\nCapital is thin.\n");
  }],
];

for (const [name, initial, setup, check] of recoveryCases) {
  test(`crash recovery: ${name}`, async () => {
    const env = await restart(initial, setup);
    await check(env);
    env.files.close();
    await env.store.close();
  });
}

test("a session's write can't undo the analyst's text: it's kept, the rest applies, and the file is written over", async () => {
  const kept: Array<{ path: string; author: NoteAuthor; kept: number }> = [];
  const researchFolder = temp("research");
  const dataDir = temp("data");
  const { store, files, write, read } = await setUp({ researchFolder, dataDir, writeDelayMs: 60_000 });
  files.close();
  const guarded = makeResearchFiles({
    researchFolder, store, stateFile: join(dataDir, "disk-versions.json"), writeDelayMs: 60_000,
    attribute: () => agent,
    onKept: (_d, path, author, n) => kept.push({ path, author, kept: n }),
  });
  const old = "Margins held.\nCapital is thin.\n";
  write(key, old);
  guarded.sync();
  // The analyst adds a sentence; it reaches the file before the session's next tool call.
  store.editFile("MICB", note, store.fileHeads("MICB", note)!, [{ from: 13, to: 13, insert: " Mostly on pricing." }], analyst);
  guarded.edited("MICB", note);
  assert.ok(guarded.flush("MICB"));
  // The session writes the whole file from its old copy, changing its own line.
  write(key, "Margins held.\nCapital is adequate.\n", new Date("2026-12-13T09:00:00Z"));
  guarded.sync("MICB");
  assert.equal(store.fileText("MICB", note), "Margins held. Mostly on pricing.\nCapital is adequate.\n");
  assert.deepEqual(kept, [{ path: note, author: agent, kept: " Mostly on pricing.".length }]);
  // The same disk text isn't merged again; before the next tool call, the file gets the analyst's text back.
  const changes = store.fileHistory("MICB", note).length;
  guarded.sync("MICB");
  assert.equal(store.fileHistory("MICB", note).length, changes);
  assert.ok(guarded.flush("MICB"));
  assert.match(read(key), /^Margins held\.<!-- analyst \d{4}-\d{2}-\d{2} --> Mostly on pricing\.<!-- \/analyst -->\nCapital is adequate\.\n$/);
  guarded.sync("MICB");
  assert.equal(store.fileHistory("MICB", note).length, changes);
  assert.equal(kept.length, 1);
  guarded.close();
  await store.close();
});

test("a text editor's change to the analyst's text isn't guarded: it's the analyst's own hand", async () => {
  const { store, files, write, setAuthor } = await setUp({ writeDelayMs: 60_000 });
  write(key, "Margins held.\n");
  files.sync();
  store.editFile("MICB", note, store.fileHeads("MICB", note)!, [{ from: 13, to: 13, insert: " Mostly." }], analyst);
  files.edited("MICB", note);
  assert.ok(files.flush("MICB"));
  setAuthor({ _tag: "Disk" });
  write(key, "Margins held.\n", new Date("2026-12-13T09:00:00Z"));
  files.sync("MICB");
  assert.equal(store.fileText("MICB", note), "Margins held.\n");
  files.close();
  await store.close();
});

test("a note deleted on disk keeps its last text and is restored as the analyst's change", async () => {
  const { store, files, write, read, researchFolder } = await setUp();
  write(key, "Margins held.\n");
  files.sync();
  rmSync(join(researchFolder, "dossiers", key));
  files.sync("MICB");
  assert.equal(store.fileText("MICB", note), undefined);
  assert.equal(store.removedText("MICB", note), "Margins held.\n");
  assert.ok(files.restore("MICB", note, analyst));
  assert.equal(read(key), "Margins held.\n");
  assert.equal(store.fileText("MICB", note), "Margins held.\n");
  assert.deepEqual(store.fileHistory("MICB", note).at(-1)?.author, analyst);
  const changes = store.fileHistory("MICB", note).length;
  files.sync("MICB");
  assert.equal(store.fileHistory("MICB", note).length, changes);
  assert.equal(files.restore("MICB", note, analyst), false, "nothing to restore once it's back");
  files.close();
  await store.close();
});

test("crash recovery: a guarded session write waiting to be written over isn't merged again after a restart", async () => {
  for (const beforeRename of [false, true]) {
    const researchFolder = temp("research");
    const dataDir = temp("data");
    const first = await setUp({ researchFolder, dataDir, writeDelayMs: 60_000 });
    first.write(key, "Margins held.\nCapital is thin.\n");
    first.files.sync();
    first.store.editFile("MICB", note, first.store.fileHeads("MICB", note)!, [{ from: 13, to: 13, insert: " Mostly." }], analyst);
    first.files.edited("MICB", note);
    assert.ok(first.files.flush("MICB"));
    // The session's write was merged, keeping the analyst's text, and the Host stopped before writing the file over.
    const raw = "Margins held.\nCapital is adequate.\n";
    first.write(key, raw, new Date("2026-12-13T09:00:00Z"));
    first.files.sync("MICB");
    const merged = first.store.fileHeads("MICB", note)!;
    const changes = first.store.fileHistory("MICB", note).length;
    first.write(key, raw, new Date("2026-12-13T09:00:00Z"));
    const state = { version: merged, merged: createHash("sha256").update(raw).digest("hex"), ...(beforeRename ? { writing: merged } : {}) };
    writeFileSync(join(dataDir, "disk-versions.json"), JSON.stringify({ [key]: state }));
    if (beforeRename) writeFileSync(join(researchFolder, "dossiers", `${key}.capinaut-write`), "half-written");
    first.files.close();
    await first.store.close();

    const again = await setUp({ researchFolder, dataDir, writeDelayMs: 30 });
    again.files.sync();
    assert.equal(again.store.fileHistory("MICB", note).length, changes, `not merged again (${beforeRename ? "before" : "after"} rename)`);
    assert.equal(again.store.fileText("MICB", note), "Margins held. Mostly.\nCapital is adequate.\n");
    await until(() => again.read(key).includes("Mostly"));
    assert.match(again.read(key), /Mostly\.<!-- \/analyst -->\nCapital is adequate\.\n$/);
    again.files.close();
    await again.store.close();
  }
});

test("Restore doesn't overwrite a file that's back on disk", async () => {
  const { store, files, write, read, researchFolder } = await setUp();
  write(key, "Margins held.\n");
  files.sync();
  rmSync(join(researchFolder, "dossiers", key));
  files.sync("MICB");
  write(key, "A new note.\n");
  assert.equal(files.restore("MICB", note, analyst), false);
  assert.equal(read(key), "A new note.\n");
  assert.equal(store.fileText("MICB", note), "A new note.\n");
  files.close();
  await store.close();
});

test("a Restore that fails before the note is back leaves no record of it", async () => {
  const { files, write, researchFolder, dataDir } = await setUp();
  write(key, "Margins held.\n");
  files.sync();
  rmSync(join(researchFolder, "dossiers", key));
  files.sync("MICB");
  // A file where the note's folder was: the folder can't be made.
  const folder = join(researchFolder, "dossiers", key, "..");
  rmSync(folder, { recursive: true });
  writeFileSync(folder, "not a folder");
  assert.throws(() => files.restore("MICB", note, analyst));
  assert.doesNotMatch(readFileSync(join(dataDir, "disk-versions.json"), "utf8"), /restoring/);
  files.close();
});

test("crash recovery: a session's write the Host was merging when it stopped is merged again as the session's, keeping the analyst's text", async () => {
  for (const storeGotIt of [true, false]) {
    const researchFolder = temp("research");
    const dataDir = temp("data");
    const first = await setUp({ researchFolder, dataDir, writeDelayMs: 60_000 });
    first.write(key, "Margins held.\nCapital is thin.\n");
    first.files.sync();
    first.store.editFile("MICB", note, first.store.fileHeads("MICB", note)!, [{ from: 13, to: 13, insert: " Mostly." }], analyst);
    first.files.edited("MICB", note);
    assert.ok(first.files.flush("MICB"));
    const known = first.store.fileHeads("MICB", note)!;
    const raw = "Margins held.\nCapital is adequate.\n";
    first.write(key, raw, new Date("2026-12-13T09:00:00Z"));
    if (storeGotIt) first.files.sync("MICB");
    // Stopped before the outcome was saved: the state file still has the merge it was starting.
    first.write(key, raw, new Date("2026-12-13T09:00:00Z"));
    const guarding = { digest: createHash("sha256").update(raw).digest("hex"), author: agent };
    writeFileSync(join(dataDir, "disk-versions.json"), JSON.stringify({ [key]: { version: known, guarding } }));
    first.files.close();
    await first.store.close();

    // No session is running now: without the record, the raw text would come in as a disk edit.
    const again = await setUp({ researchFolder, dataDir, writeDelayMs: 30 });
    again.setAuthor({ _tag: "Disk" });
    again.files.sync();
    assert.equal(again.store.fileText("MICB", note), "Margins held. Mostly.\nCapital is adequate.\n", storeGotIt ? "store had the merge" : "store hadn't");
    await until(() => again.read(key).includes("Mostly"));
    assert.equal(JSON.parse(readFileSync(join(dataDir, "disk-versions.json"), "utf8"))[key].guarding, undefined);
    again.files.close();
    await again.store.close();
  }
});

test("a session putting back a note deleted on disk can't undo the analyst's text either", async () => {
  const { store, files, write, read, researchFolder } = await setUp({ writeDelayMs: 60_000 });
  write(key, "Margins held.\nCapital is thin.\n");
  files.sync();
  store.editFile("MICB", note, store.fileHeads("MICB", note)!, [{ from: 13, to: 13, insert: " Mostly." }], analyst);
  files.edited("MICB", note);
  assert.ok(files.flush("MICB"));
  rmSync(join(researchFolder, "dossiers", key));
  files.sync("MICB");
  assert.equal(store.fileText("MICB", note), undefined);
  write(key, "Margins held.\nCapital is adequate.\n", new Date("2026-12-13T09:00:00Z"));
  files.sync("MICB");
  assert.equal(store.fileText("MICB", note), "Margins held. Mostly.\nCapital is adequate.\n");
  assert.match(read(key), /Mostly\.<!-- \/analyst -->\nCapital is adequate\.\n$/);
  files.close();
  await store.close();
});

test("a session's write while the analyst's latest edit waits to be written is guarded against it too", async () => {
  const { store, files, write } = await setUp({ writeDelayMs: 60_000 });
  write(key, "Capital is thin.\n");
  files.sync();
  store.editFile("MICB", note, store.fileHeads("MICB", note)!, [{ from: 11, to: 15, insert: "strong" }], analyst);
  files.edited("MICB", note);
  write(key, "Summary: capital is weak.\n", new Date("2026-12-13T09:00:00Z"));
  files.sync("MICB");
  assert.equal(store.fileText("MICB", note), "strong\nSummary: capital is weak.\n");
  files.close();
  await store.close();
});

test("with no record of the version on disk, a session's write is still read against the note, keeping the analyst's text", async () => {
  const researchFolder = temp("research");
  const dataDir = temp("data");
  const first = await setUp({ researchFolder, dataDir, writeDelayMs: 60_000 });
  first.write(key, "Margins held.\nCapital is thin.\n");
  first.files.sync();
  first.store.editFile("MICB", note, first.store.fileHeads("MICB", note)!, [{ from: 13, to: 13, insert: " Mostly." }], analyst);
  first.files.edited("MICB", note);
  assert.ok(first.files.flush("MICB"));
  first.files.close();
  await first.store.close();
  rmSync(join(dataDir, "disk-versions.json"));
  const again = await setUp({ researchFolder, dataDir, writeDelayMs: 60_000 });
  again.write(key, "Margins held.\nCapital is adequate.\n", new Date("2026-12-13T09:00:00Z"));
  again.files.sync();
  assert.equal(again.store.fileText("MICB", note), "Margins held. Mostly.\nCapital is adequate.\n");
  again.files.close();
  await again.store.close();
});

test("a session's write that meets the analyst's edit not yet on disk reads cleanly: no words run together, none lost", async () => {
  const cases: Array<[string, { from: number; insert: string }, string, string]> = [
    ["Intro.\nMargins are thin.\nNext.\n", { from: 19, insert: "very " }, "Intro.\nNext.\n", "Intro.\nvery\nNext.\n"],
    ["Para A.\n\nPara B.\n", { from: 7, insert: " Key point." }, "Para B.\n", "Key point.\n\nPara B.\n"],
    ["Margins are thin.\nNext.\n", { from: 16, insert: " because of deposit costs" }, "Margins are thin and falling.\nNext.\n", "Margins are thin and falling because of deposit costs.\nNext.\n"],
  ];
  for (const [disk, edit, session, expected] of cases) {
    const { store, files, write } = await setUp({ writeDelayMs: 60_000 });
    write(key, disk);
    files.sync();
    store.editFile("MICB", note, store.fileHeads("MICB", note)!, [{ from: edit.from, to: edit.from, insert: edit.insert }], analyst);
    files.edited("MICB", note);
    write(key, session, new Date("2026-12-13T09:00:00Z"));
    files.sync("MICB");
    assert.equal(store.fileText("MICB", note), expected);
    files.close();
    await store.close();
  }
});

test("crash recovery: a note put back on disk by Restore before the Host recorded it comes in as the analyst's", async () => {
  const researchFolder = temp("research");
  const dataDir = temp("data");
  const first = await setUp({ researchFolder, dataDir });
  first.write(key, "Margins held.\n");
  first.files.sync();
  rmSync(join(researchFolder, "dossiers", key));
  first.files.sync("MICB");
  // Restore recorded its intent and placed the file, then the Host stopped.
  writeFileSync(join(dataDir, "disk-versions.json"), JSON.stringify({ [key]: { version: first.store.fileHeads("MICB", note), restoring: analyst } }));
  first.write(key, "Margins held.\n");
  first.files.close();
  await first.store.close();
  const again = await setUp({ researchFolder, dataDir });
  again.setAuthor({ _tag: "Disk" });
  again.files.sync();
  assert.equal(again.store.fileText("MICB", note), "Margins held.\n");
  assert.deepEqual(again.store.fileHistory("MICB", note).at(-1)?.author, analyst);
  assert.equal(JSON.parse(readFileSync(join(dataDir, "disk-versions.json"), "utf8"))[key].restoring, undefined);
  again.files.close();
  await again.store.close();
});

test("a session's write landing while the analyst's edits are written isn't written over", async () => {
  const { store, files, write, read, researchFolder, dataDir } = await setUp({ writeDelayMs: 60_000 });
  write(key, "Margins held.\nCapital is thin.\n");
  files.sync();
  store.editFile("MICB", note, store.fileHeads("MICB", note)!, [{ from: 13, to: 13, insert: " Mostly." }], analyst);
  files.edited("MICB", note);
  // The session writes the note between the sync before the write-out and its rename.
  const rename = fs.renameSync;
  let landed = false;
  fs.renameSync = ((from: fs.PathLike, to: fs.PathLike) => {
    if (!landed && to === join(dataDir, "disk-versions.json") && existsSync(join(researchFolder, "dossiers", `${key}.capinaut-write`))) {
      landed = true;
      write(key, "Margins held.\nCapital is adequate.\n", new Date("2026-12-08T10:31:00Z"));
    }
    return rename(from, to);
  }) as typeof fs.renameSync;
  syncBuiltinESMExports();
  try {
    assert.ok(files.flush("MICB"));
  } finally {
    fs.renameSync = rename;
    syncBuiltinESMExports();
  }
  assert.ok(landed);
  assert.equal(store.fileText("MICB", note), "Margins held. Mostly.\nCapital is adequate.\n");
  assert.match(read(key), /Mostly\.<!-- \/analyst -->\nCapital is adequate\.\n$/);
  files.close();
  await store.close();
});

const guardingNotes = async (initial: string) => {
  const researchFolder = temp("research");
  const dataDir = temp("data");
  const store = await openStore(dataDir);
  let author: NoteAuthor = { _tag: "Disk" };
  const kept: Array<[string, number]> = [];
  const full = (path: string) => join(researchFolder, path);
  mkdirSync(full("notes"));
  writeFileSync(full("notes/idea.md"), initial);
  const files = makeResearchFiles({
    researchFolder, store, stateFile: join(dataDir, "disk-versions.json"), writeDelayMs: 60_000,
    attribute: () => author,
    onKept: (_d, path, _author, n) => kept.push([path, n]),
  });
  files.sync();
  author = agent;
  return {
    store, files, kept, full, text: () => store.fileText(ANALYST_NOTES, "notes/idea.md"),
    disk: () => readFileSync(full("notes/idea.md"), "utf8"),
    setAuthor: (a: NoteAuthor) => (author = a),
    /** A session's write, found on disk. */
    write: (text: string, path = "notes/idea.md") => {
      writeFileSync(full(path), text);
      files.sync(ANALYST_NOTES);
    },
  };
};

test("all of an Analyst note is the analyst's: a session's write keeps text from another editor and the front matter, and adds its own", async () => {
  const front = "---\ncompanies:\n  - DUH\n---\n";
  const env = await guardingNotes(`${front}\nDeposits are sticky.\n`);
  env.write("---\ncompanies:\n  - MICB\nstatus: done\n---\n\nDeposits are flighty.\nSays the session.\n");
  assert.equal(env.text(), `${front}\nDeposits are sticky.\nSays the session.\n`);
  assert.equal(env.disk(), env.text());
  assert.equal(env.kept.length, 1);
  assert.ok(env.kept[0]![1] > "sticky".length);
  // The front matter taken out, or all of it.
  env.write("Deposits are sticky.\nSays the session.\n");
  env.write("");
  assert.equal(env.text()!.trimEnd(), `${front}\nDeposits are sticky.`);
  assert.equal(env.disk(), env.text());
  // The analyst's own hand in another editor isn't guarded.
  env.setAuthor({ _tag: "Disk" });
  env.write("Deposits are flighty.\n");
  assert.equal(env.text(), "Deposits are flighty.\n");
  env.files.close();
  await env.store.close();
});

test("the analyst's edit not on disk yet survives a session's write to an Analyst note, their front matter too", async () => {
  const env = await guardingNotes("---\ncompanies:\n  - DUH\n---\nOne.\n");
  const at = "---\ncompanies:\n  - DUH\n".length;
  env.store.editFile(ANALYST_NOTES, "notes/idea.md", env.store.fileHeads(ANALYST_NOTES, "notes/idea.md")!, [{ from: at, to: at, insert: "  - MICB\n" }, { from: at + 9, to: at + 9, insert: "Two.\n" }], analyst);
  env.write("---\ncompanies:\n  - DUH\n---\nOne.\nThe session's.\n");
  assert.match(env.text()!, /^---\ncompanies:\n  - DUH\n  - MICB\n---\nOne\.\n/);
  assert.deepEqual(env.text()!.split("\n").slice(5).sort(), ["", "One.", "The session's.", "Two."].sort());
  assert.equal(env.disk(), env.text());
  env.files.close();
  await env.store.close();
});

test("a session deleting an Analyst note gets it put back; a new file there is the session's, and the analyst hears of both", async () => {
  const env = await guardingNotes("Mine.\n");
  rmSync(env.full("notes"), { recursive: true });
  env.files.sync();
  assert.deepEqual([env.text(), env.disk()], ["Mine.\n", "Mine.\n"]);
  assert.deepEqual(env.kept, [["notes/idea.md", "Mine.\n".length]]);
  env.write("# Session's\n", "notes/new.md");
  assert.deepEqual(env.store.fileHistory(ANALYST_NOTES, "notes/new.md").map((c) => c.author), [agent]);
  assert.deepEqual(env.kept.at(-1), ["notes/new.md", 0]);
  assert.equal(existsSync(env.full("notes/new.md")), true);
  // Deleted in the file manager: the analyst's own hand.
  env.setAuthor({ _tag: "Disk" });
  rmSync(env.full("notes/idea.md"));
  env.files.sync();
  assert.equal(env.text(), undefined);
  env.files.close();
  await env.store.close();
});

test("the signed Thesis comes in from the Dossier's folder, and a session's write to it is undone whole", async () => {
  const { store, files, write, read, setAuthor, researchFolder } = await setUp({ writeDelayMs: 5 });
  setAuthor({ _tag: "Disk" });
  write("MICB/thesis.md", "---\nkind: thesis\nverdict: buy\n---\n\nThe case.\n");
  files.sync();
  assert.deepEqual(store.files("MICB"), ["thesis.md"]);
  setAuthor(agent);
  write("MICB/thesis.md", "---\nkind: thesis\nverdict: sell\n---\n\nThe case.\n", new Date("2026-12-08T11:00:00Z"));
  files.sync("MICB");
  // No marks of the Host's in it: it's the analyst's file.
  assert.equal(read("MICB/thesis.md"), "---\nkind: thesis\nverdict: buy\n---\n\nThe case.\n");
  // Text only added is undone as well, and each thing written is kept aside, once.
  for (let i = 0; i < 2; i++) {
    write("MICB/thesis.md", "---\nkind: thesis\nverdict: buy\n---\n\nThe case.\nMore.\n", new Date(`2026-12-08T12:0${i}:00Z`));
    files.sync("MICB");
    assert.equal(read("MICB/thesis.md"), "---\nkind: thesis\nverdict: buy\n---\n\nThe case.\n");
  }
  assert.match(read("MICB/.scratch/undone/thesis.md"), /verdict: sell/);
  assert.match(read("MICB/.scratch/undone/thesis-2.md"), /More\./);
  assert.equal(existsSync(join(researchFolder, "dossiers/MICB/.scratch/undone/thesis-3.md")), false);
  assert.equal(store.fileHistory("MICB", "thesis.md").length, 1);
  rmSync(join(researchFolder, "dossiers", "MICB", "thesis.md"));
  setAuthor({ _tag: "Disk" });
  files.sync("MICB");
  assert.deepEqual(store.files("MICB"), []);
  await store.close();
});

test("a Thesis signed by hand is found while the Host watches the folder", async () => {
  const { store, files, write, setAuthor } = await setUp();
  setAuthor({ _tag: "Disk" });
  files.sync();
  const stop = files.watch({ debounceMs: 10 });
  try {
    write("MICB/events.md", "# Events\n");
    write("MICB/thesis.md", "---\nkind: thesis\n---\n");
    for (let i = 0; i < 100 && store.files("MICB").length === 0; i++) await new Promise((r) => setTimeout(r, 20));
    assert.deepEqual(store.files("MICB"), ["thesis.md"]);
  } finally {
    stop();
  }
  await store.close();
});

test("a change in the research folder's mandates/ is told, also when the folder is new", async (t) => {
  let told = 0;
  const { store, files, researchFolder } = await setUp({ onMandatesChanged: () => (told += 1) });
  const stop = files.watch({ debounceMs: 20 });
  t.after(stop);
  mkdirSync(join(researchFolder, "mandates"));
  writeFileSync(join(researchFolder, "mandates", "a.md"), "---\nname: A\n---\n");
  await until(() => told > 0);
  assert.ok(told > 0);
  await new Promise((r) => setTimeout(r, 100));
  const before = told;
  writeFileSync(join(researchFolder, "mandates", "a.md"), "---\nname: B\n---\n");
  await until(() => told > before);
  assert.ok(told > before);
  stop();
  files.close();
  await store.close();
});
