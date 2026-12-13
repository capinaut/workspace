import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from "node:fs";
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
const until = async (ready: () => boolean) => {
  for (let i = 0; i < 100 && !ready(); i++) await new Promise((r) => setTimeout(r, 10));
};
const note = "notes/2026-12-08-capital.md";

test("the analyst's edit is written once edits pause, marked; reading it back is no change", async () => {
  const { store, files, write, read } = await setUp();
  write(`MICB/${note}`, "---\nkind: note\n---\n# Capital\n\nCET1 was 18.2%.\n");
  files.sync();
  const base = store.fileHeads("MICB", note)!;
  const at = "---\nkind: note\n---\n# Capital\n\nCET1 was 18.2%.".length;
  store.editFile("MICB", note, base, [{ from: at, to: at, insert: " Comfortable." }], analyst, { at: new Date("2026-12-13T09:00:00Z") });
  files.edited("MICB", note);
  await until(() => read(`MICB/${note}`).includes("Comfortable"));
  assert.equal(
    read(`MICB/${note}`),
    "---\nkind: note\n---\n# Capital\n\nCET1 was 18.2%.<!-- analyst 2026-12-13 --> Comfortable.<!-- /analyst -->\n",
  );
  const changes = store.fileHistory("MICB", note).length;
  files.sync("MICB");
  assert.equal(store.fileHistory("MICB", note).length, changes);
  assert.equal(store.fileText("MICB", note), "---\nkind: note\n---\n# Capital\n\nCET1 was 18.2%. Comfortable.\n");
  await store.close();
});

test("a text-editor change made before the analyst's edit is written merges with it; neither is lost", async () => {
  const { store, files, write, read, setAuthor } = await setUp();
  write(`MICB/${note}`, "Margins held.\nCapital is thin.\n");
  files.sync();
  store.editFile("MICB", note, store.fileHeads("MICB", note)!, [{ from: 13, to: 13, insert: " Mostly." }], analyst);
  files.edited("MICB", note);
  // Before the write, someone edits the second line in a text editor.
  setAuthor({ _tag: "Disk" });
  write(`MICB/${note}`, "Margins held.\nCapital is adequate.\n", new Date("2026-12-13T09:00:00Z"));
  files.sync("MICB");
  assert.equal(store.fileText("MICB", note), "Margins held. Mostly.\nCapital is adequate.\n");
  await until(() => read(`MICB/${note}`).includes("Mostly"));
  assert.match(read(`MICB/${note}`), /^Margins held\.<!-- analyst \d{4}-\d{2}-\d{2} --> Mostly\.<!-- \/analyst -->\nCapital is adequate\.\n$/);
  await store.close();
});

test("a write merges a change on disk the watcher hasn't seen yet instead of overwriting it", async () => {
  const { store, files, write, read } = await setUp();
  write(`MICB/${note}`, "one\ntwo\n");
  files.sync();
  store.editFile("MICB", note, store.fileHeads("MICB", note)!, [{ from: 0, to: 3, insert: "ONE" }], analyst);
  files.edited("MICB", note);
  write(`MICB/${note}`, "one\ntwo\nthree\n");
  files.flush("MICB");
  assert.equal(store.fileText("MICB", note), "ONE\ntwo\nthree\n");
  assert.match(read(`MICB/${note}`), /ONE<!-- \/analyst -->\ntwo\nthree\n$/);
  await store.close();
});

test("markers a harness wrote aren't kept", async () => {
  const { store, files, write } = await setUp();
  write(`MICB/${note}`, "A <!-- analyst 2026-01-01 -->claimed<!-- /analyst --> line.\n");
  files.sync();
  assert.equal(store.fileText("MICB", note), "A claimed line.\n");
  await store.close();
});

test("an edit not written before the Host stopped goes out after a restart; disk versions are kept", async () => {
  const first = await setUp({ writeDelayMs: 60_000 });
  first.write(`MICB/${note}`, "one\ntwo\n");
  first.files.sync();
  first.store.editFile("MICB", note, first.store.fileHeads("MICB", note)!, [{ from: 8, to: 8, insert: "three\n" }], analyst);
  first.files.edited("MICB", note);
  await first.store.close();
  assert.equal(first.read(`MICB/${note}`), "one\ntwo\n");

  const again = await setUp({ researchFolder: first.researchFolder, dataDir: first.dataDir });
  // The file on disk is still at its disk version: no change from disk, and the edit is written.
  again.files.sync();
  assert.equal(again.store.fileText("MICB", note), "one\ntwo\nthree\n");
  await until(() => again.read(`MICB/${note}`).includes("three"));
  assert.match(again.read(`MICB/${note}`), /^one\ntwo<!-- analyst [\d-]+ -->\nthree<!-- \/analyst -->\n$/);
  await again.store.close();
});

test("a Host stopped between writing a file and keeping its version doesn't read its own write back as a change", async () => {
  const first = await setUp({ writeDelayMs: 60_000 });
  first.write(`MICB/${note}`, "one\ntwo\n");
  first.files.sync();
  const before = JSON.parse(readFileSync(join(first.dataDir, "disk-versions.json"), "utf8"));
  first.store.editFile("MICB", note, first.store.fileHeads("MICB", note)!, [{ from: 8, to: 8, insert: "three\n" }], analyst);
  first.files.edited("MICB", note);
  first.files.flush();
  // The Host stopped after the rename, before the new disk version was kept.
  const key = `MICB/${note}`;
  writeFileSync(
    join(first.dataDir, "disk-versions.json"),
    JSON.stringify({ [key]: { version: before[key].version, writing: first.store.fileHeads("MICB", note) } }),
  );
  await first.store.close();

  const again = await setUp({ researchFolder: first.researchFolder, dataDir: first.dataDir });
  again.files.sync();
  assert.equal(again.store.fileText("MICB", note), "one\ntwo\nthree\n");
  assert.equal(JSON.parse(readFileSync(join(again.dataDir, "disk-versions.json"), "utf8"))[key].writing, undefined);
  await again.store.close();
});

test("a Host stopped before the rename keeps the disk version it had", async () => {
  const first = await setUp({ writeDelayMs: 60_000 });
  first.write(`MICB/${note}`, "one\ntwo\n");
  first.files.sync();
  const key = `MICB/${note}`;
  const before = JSON.parse(readFileSync(join(first.dataDir, "disk-versions.json"), "utf8"));
  first.store.editFile("MICB", note, first.store.fileHeads("MICB", note)!, [{ from: 8, to: 8, insert: "three\n" }], analyst);
  writeFileSync(
    join(first.dataDir, "disk-versions.json"),
    JSON.stringify({ [key]: { version: before[key].version, writing: first.store.fileHeads("MICB", note) } }),
  );
  await first.store.close();

  const again = await setUp({ researchFolder: first.researchFolder, dataDir: first.dataDir });
  again.files.sync();
  // The file still has the old text: nothing changed on disk, and the edit goes out again.
  assert.equal(again.store.fileText("MICB", note), "one\ntwo\nthree\n");
  await until(() => again.read(key).includes("three"));
  await again.store.close();
});

test("a write the store lost in a crash comes back from the file once, not twice", async () => {
  const first = await setUp({ writeDelayMs: 60_000 });
  first.write(`MICB/${note}`, "Margins held.\n");
  first.files.sync();
  const key = `MICB/${note}`;
  const known = first.store.fileHeads("MICB", note)!;
  first.store.editFile("MICB", note, known, [{ from: 13, to: 13, insert: " Mostly" }], analyst);
  // The file was written with a later edit the store didn't save before the Host stopped.
  writeFileSync(join(first.researchFolder, "dossiers", key), "Margins held. Mostly on pricing.\n");
  writeFileSync(join(first.dataDir, "disk-versions.json"), JSON.stringify({ [key]: { version: known, writing: ["ab".repeat(32)] } }));
  await first.store.close();

  const again = await setUp({ researchFolder: first.researchFolder, dataDir: first.dataDir });
  again.files.sync();
  assert.equal(again.store.fileText("MICB", note), "Margins held. Mostly on pricing.\n");
  await again.store.close();
});

test("a write the store lost, stopped before its rename, keeps the edits the store saved", async () => {
  const first = await setUp({ writeDelayMs: 60_000 });
  first.write(`MICB/${note}`, "Margins held.\n");
  first.files.sync();
  const key = `MICB/${note}`;
  const known = first.store.fileHeads("MICB", note)!;
  first.store.editFile("MICB", note, known, [{ from: 13, to: 13, insert: " Mostly" }], analyst);
  // A later edit was being written; the store lost it, and the file wasn't renamed yet.
  writeFileSync(join(first.dataDir, "disk-versions.json"), JSON.stringify({ [key]: { version: known, writing: ["ab".repeat(32)] } }));
  await first.store.close();

  const again = await setUp({ researchFolder: first.researchFolder, dataDir: first.dataDir });
  again.files.sync();
  assert.equal(again.store.fileText("MICB", note), "Margins held. Mostly\n");
  await until(() => again.read(key).includes("Mostly"));
  await again.store.close();
});
