import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { NoteAuthor } from "@capinaut/contracts";
import { makeResearchFiles } from "../src/research-files.ts";
import { openStore } from "../src/store.ts";

const temp = (name: string) => mkdtempSync(join(tmpdir(), `capinaut-${name}-`));
const agent: NoteAuthor = { _tag: "Agent", harness: "claude-code", sessionId: "s_0123456789" };

const setUp = async (dirs: { researchFolder?: string; dataDir?: string; writeDelayMs?: number } = {}) => {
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
  write("MICB/field-notes/2026-12-01-call.md", "private-ish");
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

const analyst: NoteAuthor = { _tag: "Analyst", device: "dev-1" };
const until = async (ready: () => boolean) => { for (let i = 0; i < 100 && !ready(); i++) await new Promise((r) => setTimeout(r, 10)); };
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
  write(key, "A <!-- analyst 2026-01-01 -->claimed<!-- /analyst --> line.\n");
  files.sync();
  assert.equal(store.fileText("MICB", note), "A claimed line.\n");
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
