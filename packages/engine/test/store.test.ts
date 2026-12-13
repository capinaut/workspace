import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type DossierRecord, openStore } from "../src/store.ts";

const tempDir = () => mkdtempSync(join(tmpdir(), "capinaut-store-"));

const micb: DossierRecord = {
  id: "MICB",
  name: "Moldindconbank",
  sector: undefined as unknown as string,
  issuerIds: ["ceewire:iss_1"],
  listings: [{ listingId: "ceewire:lst_1", mic: "XMOL", ticker: "MICB" }],
  primaryListingId: "ceewire:lst_1",
  createdAt: "2026-12-08T10:00:00.000Z",
};

test("a created Dossier is stored, found by issuer, and kept across a restart", async () => {
  const dir = tempDir();
  const store = await openStore(dir);
  store.createDossier(micb, { deviceId: "dev-1", requestId: "r_1" });
  assert.equal(store.dossier("MICB")?.name, "Moldindconbank");
  assert.equal(store.dossierForIssuer("ceewire:iss_1"), "MICB");
  assert.equal(store.dossierForIssuer("ceewire:iss_2"), undefined);
  await store.close();

  const reopened = await openStore(dir);
  assert.deepEqual(reopened.dossierIds(), ["MICB"]);
  assert.equal(reopened.dossier("MICB")?.listings[0]?.ticker, "MICB");
  await reopened.close();
});

test("every change records who made it, from which device, for which request", async () => {
  const store = await openStore(tempDir());
  store.createDossier(micb, { deviceId: "dev-1", requestId: "r_1" });
  const [created] = store.history("MICB");
  assert.deepEqual({ ...created, time: 0 }, { who: "analyst", device: "dev-1", request: "r_1", time: 0 });
  await store.close();
});

test("pinning and unpinning keep the order, and pinning twice changes nothing", async () => {
  const store = await openStore(tempDir());
  store.createDossier(micb, { deviceId: "d" });
  store.createDossier({ ...micb, id: "VAKBN", issuerIds: ["ceewire:iss_2"] }, { deviceId: "d" });
  let changes = 0;
  store.subscribe(() => changes++);
  store.setPinned("VAKBN", true, { deviceId: "d" });
  store.setPinned("MICB", true, { deviceId: "d" });
  store.setPinned("MICB", true, { deviceId: "d" });
  assert.deepEqual(store.pinned(), ["VAKBN", "MICB"]);
  assert.equal(changes, 2);
  store.setPinned("VAKBN", false, { deviceId: "d" });
  assert.deepEqual(store.pinned(), ["MICB"]);
  await store.close();
});

test("a Dossier id can only be used once", async () => {
  const store = await openStore(tempDir());
  store.createDossier(micb, { deviceId: "d" });
  assert.throws(() => store.createDossier(micb, { deviceId: "d" }));
  await store.close();
});

// ---- Research folder files ---------------------------------------------------

const agent = { _tag: "Agent", harness: "claude-code", sessionId: "s_0123456789" } as const;
const disk = { _tag: "Disk" } as const;

test("a Dossier's files are kept as text with who wrote each change, across a restart", async () => {
  const dir = tempDir();
  const store = await openStore(dir);
  store.createDossier(micb, { deviceId: "dev-1" });
  assert.equal(store.writeFile("MICB", "notes/2026-12-08-capital.md", "CET1 was 18.2%.\n", agent, new Date("2026-12-08T10:00:00Z")), true);
  // The same text again is no change.
  assert.equal(store.writeFile("MICB", "notes/2026-12-08-capital.md", "CET1 was 18.2%.\n", agent), false);
  assert.equal(store.writeFile("MICB", "notes/2026-12-08-capital.md", "CET1 was 18.2% in Q3.\n", disk, new Date("2026-12-08T11:00:00Z")), true);
  assert.deepEqual(store.files("MICB"), ["notes/2026-12-08-capital.md"]);
  assert.deepEqual(store.fileHistory("MICB", "notes/2026-12-08-capital.md"), [
    { author: agent, at: "2026-12-08T10:00:00.000Z" },
    { author: disk, at: "2026-12-08T11:00:00.000Z" },
  ]);
  await store.close();

  const reopened = await openStore(dir);
  assert.equal(reopened.fileText("MICB", "notes/2026-12-08-capital.md"), "CET1 was 18.2% in Q3.\n");
  await reopened.close();
});

test("authorship gives each run of text the change that wrote it", async () => {
  const store = await openStore(tempDir());
  store.createDossier(micb, { deviceId: "dev-1" });
  const path = "notes/x.md";
  store.writeFile("MICB", path, "Alpha. Gamma.", agent, new Date("2026-12-08T10:00:00Z"));
  store.writeFile("MICB", path, "Alpha. Beta. Gamma.", disk, new Date("2026-12-08T11:00:00Z"));
  assert.deepEqual(store.authorship("MICB", path), [
    { from: 0, to: 7, author: agent, at: "2026-12-08T10:00:00.000Z" },
    { from: 7, to: 13, author: disk, at: "2026-12-08T11:00:00.000Z" },
    { from: 13, to: 19, author: agent, at: "2026-12-08T10:00:00.000Z" },
  ]);
  await store.close();
});

test("a removed file leaves the list but keeps its history", async () => {
  const store = await openStore(tempDir());
  store.createDossier(micb, { deviceId: "dev-1" });
  store.writeFile("MICB", "notes/x.md", "x", agent);
  store.removeFile("MICB", "notes/x.md", disk);
  assert.deepEqual(store.files("MICB"), []);
  assert.equal(store.fileText("MICB", "notes/x.md"), undefined);
  assert.equal(store.fileHistory("MICB", "notes/x.md").length, 2);
  // Written again, it's back.
  store.writeFile("MICB", "notes/x.md", "y", agent);
  assert.deepEqual(store.files("MICB"), ["notes/x.md"]);
  await store.close();
});

test("an edit made at an older version merges with what came after it, and each keeps its author", async () => {
  const store = await openStore(tempDir());
  store.createDossier(micb, { deviceId: "d" });
  const agent = { _tag: "Agent" as const, harness: "claude-code" };
  const analyst = { _tag: "Analyst" as const, device: "dev-1" };
  store.writeFile("MICB", "notes/x.md", "Margins held.\nCapital is thin.\n", agent);
  const base = store.fileHeads("MICB", "notes/x.md")!;
  const revision = store.fileRevision("MICB", "notes/x.md")!;
  // The agent rewrites the second line meanwhile.
  store.writeFile("MICB", "notes/x.md", "Margins held.\nCapital is adequate.\n", agent);
  // The analyst's edit was made against the first version.
  const edited = store.editFile("MICB", "notes/x.md", base, [{ from: 13, to: 13, insert: " Mostly" }], analyst);
  assert.equal(store.fileText("MICB", "notes/x.md"), "Margins held. Mostly\nCapital is adequate.\n");
  assert.equal(store.fileTextAt("MICB", "notes/x.md", edited), "Margins held. Mostly\nCapital is thin.\n");
  assert.equal(store.fileTextAt("MICB", "notes/x.md", base), "Margins held.\nCapital is thin.\n");
  assert.equal(store.fileRevision("MICB", "notes/x.md"), revision + 2);
  const text = store.fileText("MICB", "notes/x.md")!;
  const runs = store.authorship("MICB", "notes/x.md").map((r) => [text.slice(r.from, r.to), r.author._tag]);
  assert.equal(runs.map(([t]) => t).join(""), text);
  assert.deepEqual(runs.filter(([, who]) => who === "Analyst"), [[" Mostly", "Analyst"]]);
  await store.close();
});

test("a version the file never had is unknown", async () => {
  const store = await openStore(tempDir());
  store.createDossier(micb, { deviceId: "d" });
  store.writeFile("MICB", "notes/x.md", "x\n", { _tag: "Disk" });
  assert.equal(store.fileTextAt("MICB", "notes/x.md", ["00".repeat(32)]), undefined);
  assert.equal(store.fileTextAt("MICB", "notes/x.md", []), undefined);
  await store.close();
});

test("text written at an older version keeps the newer edits it doesn't touch", async () => {
  const store = await openStore(tempDir());
  store.createDossier(micb, { deviceId: "d" });
  store.writeFile("MICB", "notes/x.md", "one\ntwo\nthree\n", { _tag: "Disk" });
  const onDisk = store.fileHeads("MICB", "notes/x.md")!;
  store.editFile("MICB", "notes/x.md", onDisk, [{ from: 0, to: 3, insert: "ONE" }], { _tag: "Analyst" });
  store.writeFileAt("MICB", "notes/x.md", onDisk, "one\ntwo\nthree\nfour\n", { _tag: "Disk" });
  assert.equal(store.fileText("MICB", "notes/x.md"), "ONE\ntwo\nthree\nfour\n");
  await store.close();
});

test("text an edit made at an older version merges around keeps its author, however Automerge orders the branches", async () => {
  // Diffing across a branch, Automerge sometimes takes the other branch's text out and puts it back.
  // Which branch wins depends on random actor ids, so this runs the case several times.
  const filler = Array.from({ length: 40 }, (_, i) => `Line ${i} of the agent's note.`).join("\n");
  for (let trial = 0; trial < 12; trial++) {
    const store = await openStore(tempDir());
    store.createDossier(micb, { deviceId: "d" });
    store.writeFile("MICB", "notes/x.md", `Alpha holding.\n${filler}\nEnd.\n`, { _tag: "Agent", harness: "claude-code" });
    let base = store.fileHeads("MICB", "notes/x.md")!;
    const type = (insert: string) => {
      const at = store.fileTextAt("MICB", "notes/x.md", base)!.indexOf("\nEnd.");
      base = store.editFile("MICB", "notes/x.md", base, [{ from: at, to: at, insert }], { _tag: "Analyst" });
      store.authorship("MICB", "notes/x.md");
    };
    type(" The NCI share");
    const onDisk = store.fileHeads("MICB", "notes/x.md")!;
    store.writeFileAt("MICB", "notes/x.md", onDisk, store.fileTextAt("MICB", "notes/x.md", onDisk)!.replace("Alpha holding.", "Alpha holding company."), { _tag: "Disk" });
    // Single letters the disk's change has too: each is still the analyst's.
    for (const word of [" needs", " a", " closer", " look", ..." company"]) type(word);
    const text = store.fileText("MICB", "notes/x.md")!;
    const by = (tag: string) =>
      store
        .authorship("MICB", "notes/x.md")
        .filter((r) => r.author._tag === tag)
        .map((r) => text.slice(r.from, r.to))
        .join("");
    assert.equal(by("Disk"), " company");
    assert.equal(by("Analyst"), " The NCI share needs a closer look company");
    await store.close();
  }
});

test("text moved in one edit is the analyst's where it lands", async () => {
  const store = await openStore(tempDir());
  store.createDossier(micb, { deviceId: "d" });
  store.writeFile("MICB", "notes/x.md", "The revenue is 100.\nThe profit is 200.\n", { _tag: "Agent", harness: "claude-code" });
  const base = store.fileHeads("MICB", "notes/x.md")!;
  store.editFile("MICB", "notes/x.md", base, [
    { from: 4, to: 11, insert: "profit" },
    { from: 24, to: 30, insert: "margin" },
  ], { _tag: "Analyst" });
  const text = store.fileText("MICB", "notes/x.md")!;
  assert.equal(text, "The profit is 100.\nThe margin is 200.\n");
  const analyst = store
    .authorship("MICB", "notes/x.md")
    .filter((r) => r.author._tag === "Analyst")
    .map((r) => text.slice(r.from, r.to));
  assert.deepEqual(analyst, ["profit", "margin"]);
  await store.close();
});

test("an edit sent again with its request id is made once", async () => {
  const store = await openStore(tempDir());
  store.createDossier(micb, { deviceId: "d" });
  store.writeFile("MICB", "notes/x.md", "Margins held.\n", { _tag: "Disk" });
  const base = store.fileHeads("MICB", "notes/x.md")!;
  const edit = [{ from: 13, to: 13, insert: " Mostly." }];
  const first = store.editFile("MICB", "notes/x.md", base, edit, { _tag: "Analyst" }, { requestId: "r_1" });
  // The Host restarted before the answer went out; the Client sends the same request again.
  const again = store.editFile("MICB", "notes/x.md", base, edit, { _tag: "Analyst" }, { requestId: "r_1" });
  assert.deepEqual(again, first);
  assert.equal(store.fileText("MICB", "notes/x.md"), "Margins held. Mostly.\n");
  store.editFile("MICB", "notes/x.md", base, edit, { _tag: "Analyst" }, { requestId: "r_2" });
  assert.equal(store.fileText("MICB", "notes/x.md"), "Margins held. Mostly. Mostly.\n");
  await store.close();
});

test("a malformed version is unknown, not an error", async () => {
  const store = await openStore(tempDir());
  store.createDossier(micb, { deviceId: "d" });
  store.writeFile("MICB", "notes/x.md", "x\n", { _tag: "Disk" });
  assert.equal(store.fileTextAt("MICB", "notes/x.md", ["not-hex"]), undefined);
  await store.close();
});

test("a very long file's authorship is replayed", async () => {
  const store = await openStore(tempDir());
  store.createDossier(micb, { deviceId: "d" });
  store.writeFile("MICB", "notes/x.md", "x".repeat(200_000), { _tag: "Disk" });
  const base = store.fileHeads("MICB", "notes/x.md")!;
  store.editFile("MICB", "notes/x.md", base, [{ from: 0, to: 0, insert: "y".repeat(150_000) }], { _tag: "Analyst" });
  assert.deepEqual(
    store.authorship("MICB", "notes/x.md").map((r) => [r.from, r.to, r.author._tag]),
    [
      [0, 150_000, "Analyst"],
      [150_000, 350_000, "Disk"],
    ],
  );
  await store.close();
});
