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
  const [written, changed] = store.fileVersions("MICB", path).map((v) => v.id);
  assert.deepEqual(store.authorship("MICB", path), [
    { from: 0, to: 7, author: agent, at: "2026-12-08T10:00:00.000Z", version: written },
    { from: 7, to: 13, author: disk, at: "2026-12-08T11:00:00.000Z", version: changed },
    { from: 13, to: 19, author: agent, at: "2026-12-08T10:00:00.000Z", version: written },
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

const openNote = async (text: string, author: Parameters<Awaited<ReturnType<typeof openStore>>["writeFile"]>[3] = { _tag: "Disk" }) => {
  const store = await openStore(tempDir());
  store.createDossier(micb, { deviceId: "d" });
  store.writeFile("MICB", "notes/x.md", text, author);
  return store;
};

test("edits and writes at older versions merge, validate heads, and are idempotent by requestId", async () => {
  const agent = { _tag: "Agent" as const, harness: "claude-code" }, analyst = { _tag: "Analyst" as const, device: "dev-1" }, f = "notes/x.md";
  const store = await openNote("Margins held.\nCapital is thin.\n", agent);
  const base = store.fileHeads("MICB", f)!, rev = store.fileRevision("MICB", f)!;
  store.writeFile("MICB", f, "Margins held.\nCapital is adequate.\n", agent);
  const edited = store.editFile("MICB", f, base, [{ from: 13, to: 13, insert: " Mostly" }], analyst);
  assert.equal(store.fileText("MICB", f), "Margins held. Mostly\nCapital is adequate.\n");
  assert.equal(store.fileTextAt("MICB", f, edited), "Margins held. Mostly\nCapital is thin.\n");
  assert.equal(store.fileTextAt("MICB", f, base), "Margins held.\nCapital is thin.\n");
  assert.equal(store.fileRevision("MICB", f), rev + 2);
  const text = store.fileText("MICB", f)!, runs = store.authorship("MICB", f).map((r) => [text.slice(r.from, r.to), r.author._tag]);
  assert.equal(runs.map(([t]) => t).join(""), text);
  assert.deepEqual(runs.filter(([, who]) => who === "Analyst"), [[" Mostly", "Analyst"]]);
  for (const bad of [["00".repeat(32)], [], ["not-hex"]]) assert.equal(store.fileTextAt("MICB", f, bad), undefined);
  await store.close();

  const s2 = await openNote("one\ntwo\nthree\n"), onDisk = s2.fileHeads("MICB", f)!;
  s2.editFile("MICB", f, onDisk, [{ from: 0, to: 3, insert: "ONE" }], { _tag: "Analyst" });
  s2.writeFileAt("MICB", f, onDisk, "one\ntwo\nthree\nfour\n", { _tag: "Disk" });
  assert.equal(s2.fileText("MICB", f), "ONE\ntwo\nthree\nfour\n");
  await s2.close();

  // A retry after a Host restart is still recognised by its requestId.
  const d3 = tempDir();
  let s3 = await openStore(d3);
  s3.createDossier(micb, { deviceId: "d" });
  s3.writeFile("MICB", f, "Margins held.\n", { _tag: "Disk" });
  const b3 = s3.fileHeads("MICB", f)!, edit = [{ from: 13, to: 13, insert: " Mostly." }];
  const first = s3.editFile("MICB", f, b3, edit, { _tag: "Analyst" }, { requestId: "r_1" });
  await s3.close();
  s3 = await openStore(d3);
  assert.deepEqual(s3.editFile("MICB", f, b3, edit, { _tag: "Analyst" }, { requestId: "r_1" }), first);
  assert.equal(s3.fileText("MICB", f), "Margins held. Mostly.\n");
  s3.editFile("MICB", f, b3, edit, { _tag: "Analyst" }, { requestId: "r_2" });
  assert.equal(s3.fileText("MICB", f), "Margins held. Mostly. Mostly.\n");
  await s3.close();
});

test("edits at an older version after a restart keep the live text right", async () => {
  // Automerge's changeAt on a document loaded from storage could leave the live text wrong.
  const dir = tempDir(), f = "notes/x.md";
  let store = await openStore(dir);
  store.createDossier(micb, { deviceId: "d" });
  store.writeFile("MICB", f, "Margins held.\n", { _tag: "Disk" });
  const base = store.fileHeads("MICB", f)!;
  for (let i = 0; i < 8; i++) {
    await store.close();
    store = await openStore(dir);
    store.editFile("MICB", f, base, [{ from: 13, to: 13, insert: ` ${i}.` }], { _tag: "Analyst" });
    const live = store.fileText("MICB", f)!;
    assert.equal(live.length, 14 + 3 * (i + 1));
    await store.close();
    store = await openStore(dir);
    assert.equal(store.fileText("MICB", f), live);
  }
  await store.close();
});

test("authorship survives concurrent branches, moved words, and very long files", async () => {
  const filler = Array.from({ length: 40 }, (_, i) => `Line ${i} of the agent's note.`).join("\n"), f = "notes/x.md";
  for (let trial = 0; trial < 12; trial++) {
    const store = await openNote(`Alpha holding.\n${filler}\nEnd.\n`, { _tag: "Agent", harness: "claude-code" });
    let base = store.fileHeads("MICB", f)!;
    const type = (insert: string) => {
      const at = store.fileTextAt("MICB", f, base)!.indexOf("\nEnd.");
      base = store.editFile("MICB", f, base, [{ from: at, to: at, insert }], { _tag: "Analyst" });
      store.authorship("MICB", f);
    };
    type(" The NCI share");
    const onDisk = store.fileHeads("MICB", f)!;
    store.writeFileAt("MICB", f, onDisk, store.fileTextAt("MICB", f, onDisk)!.replace("Alpha holding.", "Alpha holding company."), { _tag: "Disk" });
    for (const word of [" needs", " a", " closer", " look", ..." company"]) type(word);
    const text = store.fileText("MICB", f)!;
    const by = (tag: string) => store.authorship("MICB", f).filter((r) => r.author._tag === tag).map((r) => text.slice(r.from, r.to)).join("");
    assert.equal(by("Disk"), " company");
    assert.equal(by("Analyst"), " The NCI share needs a closer look company");
    await store.close();
  }
  const moved = await openNote("The revenue is 100.\nThe profit is 200.\n", { _tag: "Agent", harness: "claude-code" });
  moved.editFile("MICB", f, moved.fileHeads("MICB", f)!, [{ from: 4, to: 11, insert: "profit" }, { from: 24, to: 30, insert: "margin" }], { _tag: "Analyst" });
  const t = moved.fileText("MICB", f)!;
  assert.equal(t, "The profit is 100.\nThe margin is 200.\n");
  assert.deepEqual(moved.authorship("MICB", f).filter((r) => r.author._tag === "Analyst").map((r) => t.slice(r.from, r.to)), ["profit", "margin"]);
  await moved.close();

  const big = await openNote("x".repeat(200_000));
  big.editFile("MICB", f, big.fileHeads("MICB", f)!, [{ from: 0, to: 0, insert: "y".repeat(150_000) }], { _tag: "Analyst" });
  assert.deepEqual(big.authorship("MICB", f).map((r) => [r.from, r.to, r.author._tag]), [[0, 150_000, "Analyst"], [150_000, 350_000, "Disk"]]);
  await big.close();
});

test("an edit's changes at the same offset land in the order they're listed", async () => {
  const agent = { _tag: "Agent" as const, harness: "claude-code" }, f = "notes/x.md";
  const store = await openNote("Capital is thin.\n", agent);
  const at = store.fileHeads("MICB", f)!;
  store.editFile("MICB", f, at, [{ from: 0, to: 0, insert: "New line.\n" }, { from: 0, to: 0, insert: "Really " }, { from: 0, to: 7, insert: "Equity" }], agent);
  assert.equal(store.fileText("MICB", f), "New line.\nReally Equity is thin.\n");
});

test("a version includes itself and what came before it, not a later or parallel one", async () => {
  const analyst = { _tag: "Analyst" as const }, f = "notes/x.md";
  const store = await openNote("Capital is thin.\n", analyst);
  const first = store.fileHeads("MICB", f)!;
  const second = store.editFile("MICB", f, first, [{ from: 0, to: 0, insert: "A" }], analyst);
  const parallel = store.editFile("MICB", f, first, [{ from: 1, to: 1, insert: "B" }], analyst);
  const merged = store.fileHeads("MICB", f)!;
  assert.ok(store.fileIncludes("MICB", f, first, first));
  assert.ok(store.fileIncludes("MICB", f, second, first));
  assert.equal(store.fileIncludes("MICB", f, first, second), false);
  assert.equal(store.fileIncludes("MICB", f, parallel, second), false);
  assert.ok(store.fileIncludes("MICB", f, merged, second));
  assert.equal(store.fileIncludes("MICB", f, ["0".repeat(64)], first), false);
});

// ---- Versions ----------------------------------------------------------------

test("a file's versions: a session's write, a change on disk, a sitting of the analyst's and a restore", async () => {
  const f = "notes/x.md", mac = { _tag: "Analyst" as const, device: "mac" };
  const at = (minute: number) => new Date(Date.UTC(2026, 11, 8, 10, minute));
  const store = await openNote("", agent);
  store.writeFile("MICB", f, "Margins held.\n\nCapital is thin.\n", agent, at(0));
  store.writeFile("MICB", f, "Margins held.\n\nCapital is thin.\n\nAsk IR.\n", disk, at(5));
  const base = store.fileHeads("MICB", f)!;
  const one = store.editFile("MICB", f, base, [{ from: 26, to: 30, insert: "adequate" }], mac, { at: at(6), sitting: "s1" });
  store.editFile("MICB", f, one, [{ from: 0, to: 0, insert: "Mostly: " }], mac, { at: at(8), sitting: "s1" });

  const versions = store.fileVersions("MICB", f);
  assert.deepEqual(versions.map((v) => v.author._tag), ["Agent", "Disk", "Analyst"]);
  const sitting = versions[2]!;
  assert.equal(sitting.startedAt, at(6).toISOString());
  assert.equal(sitting.at, at(8).toISOString());
  assert.deepEqual(sitting.before, [...base].sort());

  const diff = store.versionDiff("MICB", f, sitting.id)!;
  assert.equal(diff.beforeText, "Margins held.\n\nCapital is thin.\n\nAsk IR.\n");
  assert.equal(diff.text, "Mostly: Margins held.\n\nCapital is adequate.\n\nAsk IR.\n");
  assert.deepEqual(diff.hunks, [
    { from: 0, to: 8, removed: "" },
    { from: 34, to: 42, removed: "thin" },
  ]);
  assert.deepEqual(store.versionDiff("MICB", f, versions[1]!.id)!.hunks, [{ from: 32, to: 41, removed: "" }]);

  // Restoring the disk version adds a version that says so; the sitting's text stays in the history.
  const old = store.versionDiff("MICB", f, versions[1]!.id)!.text;
  store.writeFileAt("MICB", f, store.fileHeads("MICB", f)!, old, mac, at(9), { restored: versions[1]!.id });
  const after = store.fileVersions("MICB", f);
  assert.equal(after.length, 4);
  assert.equal(after[3]!.restored, versions[1]!.id);
  assert.equal(store.fileText("MICB", f), old);
  assert.equal(store.fileTextAt("MICB", f, sitting.heads), diff.text);
  assert.equal(store.versionDiff("MICB", f, "nope"), undefined);
  await store.close();
});

test("a version's id stays the same while its sitting grows, and across a restart", async () => {
  const dir = tempDir();
  const f = "notes/x.md", mac = { _tag: "Analyst" as const, device: "mac" };
  const store = await openStore(dir);
  store.createDossier(micb, { deviceId: "d" });
  store.writeFile("MICB", f, "Alpha.\n", agent);
  const first = store.editFile("MICB", f, store.fileHeads("MICB", f)!, [{ from: 6, to: 6, insert: " Beta." }], mac, { sitting: "s1" });
  const id = store.fileVersions("MICB", f).at(-1)!.id;
  store.editFile("MICB", f, first, [{ from: 0, to: 0, insert: "So: " }], mac, { sitting: "s1" });
  assert.equal(store.fileVersions("MICB", f).at(-1)!.id, id);
  assert.equal(store.versionDiff("MICB", f, id)!.text, "So: Alpha. Beta.\n");
  // The authorship of what the sitting wrote names it.
  assert.deepEqual(store.authorship("MICB", f).filter((r) => r.author._tag === "Analyst").map((r) => r.version), [id, id]);
  await store.close();
  const reopened = await openStore(dir);
  assert.deepEqual(reopened.fileVersions("MICB", f).map((v) => v.id).at(-1), id);
  assert.deepEqual(reopened.authorshipAt("MICB", f, reopened.fileVersions("MICB", f)[0]!.heads).map((r) => r.version), [reopened.fileVersions("MICB", f)[0]!.id]);
  await reopened.close();
});

test("a past version's authorship names the versions as the file groups them, though a session wrote mid-sitting", async () => {
  const f = "notes/x.md", mac = { _tag: "Analyst" as const, device: "mac" };
  // The clone of a past view may order concurrent changes otherwise: a few runs to catch it.
  for (let run = 0; run < 6; run++) {
    const store = await openStore(tempDir());
    store.createDossier(micb, { deviceId: "d" });
    store.writeFile("MICB", f, "Alpha.\n\nOmega.\n", agent);
    const a = store.editFile("MICB", f, store.fileHeads("MICB", f)!, [{ from: 6, to: 6, insert: " Beta." }], mac, { sitting: "s1" });
    store.writeFile("MICB", f, store.fileText("MICB", f)!.replace("Omega.", "Omega, said the session."), agent);
    // Typed on the base from before the session's write.
    store.editFile("MICB", f, a, [{ from: 0, to: 0, insert: "So: " }], mac, { sitting: "s1" });
    const versions = store.fileVersions("MICB", f);
    store.writeFile("MICB", f, store.fileText("MICB", f)! + "\nMore.\n", { _tag: "Disk" });
    const ids = new Set(versions.map((v) => v.id));
    const past = store.authorshipAt("MICB", f, versions.at(-1)!.heads);
    assert.ok(past.every((r) => ids.has(r.version)), `run ${run}`);
    assert.deepEqual(
      past.filter((r) => r.author._tag === "Analyst").map((r) => r.version).sort(),
      store.authorship("MICB", f).filter((r) => r.author._tag === "Analyst").map((r) => r.version).sort(),
    );
    await store.close();
  }
});
