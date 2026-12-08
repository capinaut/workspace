import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { NoteAuthor } from "@capinaut/contracts";
import { makeResearchFiles } from "../src/research-files.ts";
import { openStore } from "../src/store.ts";

const temp = (name: string) => mkdtempSync(join(tmpdir(), `capinaut-${name}-`));
const agent: NoteAuthor = { _tag: "Agent", harness: "claude-code", sessionId: "s_0123456789" };

const setUp = async () => {
  const researchFolder = temp("research");
  const store = await openStore(temp("data"));
  store.createDossier(
    { id: "MICB", name: "Moldindconbank", issuerIds: ["ceewire:iss_1"], listings: [], createdAt: "2026-12-08T10:00:00.000Z" },
    { deviceId: "dev-1" },
  );
  for (const dir of ["notes", "calcs", "field-notes"]) mkdirSync(join(researchFolder, "dossiers", "MICB", dir), { recursive: true });
  const seen: Array<{ dossierId: string; path: string; mtime: number }> = [];
  let author: NoteAuthor = agent;
  const files = makeResearchFiles({
    researchFolder,
    store,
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
  return { researchFolder, store, files, seen, write, setAuthor: (a: NoteAuthor) => (author = a) };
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
