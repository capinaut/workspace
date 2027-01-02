import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Stream from "effect/Stream";
import type { DataProviders } from "../src/data-providers.ts";
import { makeNoteNotices, type NoteNotices } from "../src/note-notices.ts";
import { openStore } from "../src/store.ts";
import { makeWorkspace } from "../src/workspace.ts";
import { fakeGateway } from "./fake-providers.ts";
import { thesisCalcs, thesisText } from "./thesis-fixture.ts";
import { tempDir } from "../../gateway/test/temp-dir.ts";

const temp = () => tempDir("capinaut-ws-");
const device = { deviceId: "dev-1", requestId: "r_0123456789abcdef" };

const setUp = async (providers: DataProviders | "none" = fakeGateway([{ id: "ceewire" }]).dataProviders, notices?: NoteNotices) => {
  const dataProviders = providers === "none" ? undefined : providers;
  const store = await openStore(temp());
  const researchFolder = temp();
  const workspace = await Effect.runPromise(
    makeWorkspace({ store, dataProviders, gatewayConfigPath: "/home/me/.capinaut/gateway.json", researchFolder, ...(notices ? { notices } : {}) }),
  );
  return { store, workspace, researchFolder };
};

const first = <A, E>(stream: Stream.Stream<A, E>, n = 1) => Effect.runPromise(stream.pipe(Stream.take(n), Stream.runCollect));

test("creating a Dossier fills it from the provider, writes dossier.md and stamps the device", async () => {
  const { store, workspace, researchFolder } = await setUp();
  const { dossierId } = await Effect.runPromise(workspace.createDossier({ issuerId: "ceewire:iss-1" }, device));
  assert.equal(dossierId, "EXB");
  const record = store.dossier("EXB");
  assert.equal(record?.name, "Example Bank AD (ceewire)");
  assert.equal(record?.primaryListingId, "ceewire:lst-1");
  assert.ok(existsSync(join(researchFolder, "dossiers", "EXB", "dossier.md")));
  assert.deepEqual(
    store.history("EXB").map(({ who, device, request }) => ({ who, device, request })),
    [{ who: "analyst", device: "dev-1", request: "r_0123456789abcdef" }],
  );
  await store.close();
});

test("creating a Dossier for a company that has one opens the existing one", async () => {
  const { store, workspace } = await setUp();
  const a = await Effect.runPromise(workspace.createDossier({ issuerId: "ceewire:iss-1" }, device));
  const b = await Effect.runPromise(workspace.createDossier({ issuerId: "ceewire:iss-1" }, device));
  assert.equal(a.dossierId, b.dossierId);
  assert.equal(store.dossierIds().length, 1);
  await store.close();
});

test("finding a company says which matches already have a Dossier", async () => {
  const { store, workspace } = await setUp();
  const before = await Effect.runPromise(workspace.findCompany("Example"));
  assert.equal(before.matches[0]?.dossierId, undefined);
  await Effect.runPromise(workspace.createDossier({ issuerId: "ceewire:iss-1" }, device));
  const after = await Effect.runPromise(workspace.findCompany("Example"));
  assert.equal(after.matches[0]?.dossierId, "EXB");
  await store.close();
});

test("without a gateway configuration, lookups say where to set one up", async () => {
  const { store, workspace } = await setUp("none");
  const exit = await Effect.runPromiseExit(workspace.findCompany("Example"));
  assert.ok(Exit.isFailure(exit));
  assert.match(JSON.stringify(exit.cause), /DataProvidersNotSetUp.*gateway\.json/);
  await store.close();
});

test("pinning shows in the sidebar subscription as a numbered update", async () => {
  const { store, workspace } = await setUp();
  await Effect.runPromise(workspace.createDossier({ issuerId: "ceewire:iss-1" }, device));
  const events = Effect.runPromise(workspace.watchSidebar().pipe(Stream.take(2), Stream.runCollect));
  await new Promise((r) => setTimeout(r, 10));
  await Effect.runPromise(workspace.setPinned("EXB", true, device));
  const [snapshot, update] = await events;
  assert.deepEqual(snapshot?.value, { pinned: [] });
  assert.equal(update?._tag, "Update");
  assert.deepEqual(update?.value, { pinned: [{ dossierId: "EXB", name: "Example Bank AD (ceewire)", ticker: "EXB" }] });
  await store.close();
});

test("a watched Dossier shows its header, then its price once the provider answers", async () => {
  const { store, workspace } = await setUp();
  await Effect.runPromise(workspace.createDossier({ issuerId: "ceewire:iss-1" }, device));
  const [snapshot, withPrice] = await first(workspace.watchDossier("EXB"), 2);
  assert.equal(snapshot?.value.primaryListing?.mic, "XBUL");
  assert.equal(snapshot?.value.price, null);
  assert.deepEqual(snapshot?.value.citations, { verified: 0, toCheck: 0, broken: 0 });
  assert.equal(withPrice?._tag, "Update");
  assert.equal(withPrice?.value.price?.provider, "ceewire");
  await store.close();
});

test("watching or pinning an unknown Dossier fails with DossierNotFound", async () => {
  const { store, workspace } = await setUp();
  const watched = await Effect.runPromiseExit(Stream.runCollect(workspace.watchDossier("NOPE")));
  assert.match(JSON.stringify(watched), /DossierNotFound/);
  const pinned = await Effect.runPromiseExit(workspace.setPinned("NOPE", true, device));
  assert.match(JSON.stringify(pinned), /DossierNotFound/);
  await store.close();
});

// ---- Evidence notes ------------------------------------------------------------

const agentOf = (sessionId: string) => ({ _tag: "Agent", harness: "claude-code", sessionId }) as const;
const evidenceNote = (playbook: string, title: string, refs = "") =>
  `---\nkind: note\nplaybook: "${playbook}"\nmethod: "Banks short"\nstatus: draft\n---\n\n# ${title}\n\nText${refs}.\n\n[^s1]: provider=ceewire; doc=d1; page=4\n`;

test("the Evidence tab lists the latest note per Playbook, with earlier runs behind it", async () => {
  const { store, workspace } = await setUp();
  await Effect.runPromise(workspace.createDossier({ issuerId: "ceewire:iss-1" }, device));
  const at = (h: number) => new Date(Date.UTC(2026, 11, 8, h));
  store.writeFile("EXB", "notes/2026-12-01-capital.md", evidenceNote("Capital", "Capital, first run"), agentOf("s_aaaaaaaaaa"), at(1));
  store.writeFile("EXB", "notes/2026-12-08-capital.md", evidenceNote("Capital", "Capital", "[^s1]"), agentOf("s_bbbbbbbbbb"), at(9));
  store.writeFile("EXB", "notes/2026-12-08-valuation.md", evidenceNote("Valuation", "Valuation"), agentOf("s_bbbbbbbbbb"), at(10));
  store.writeFile("EXB", "notes/2026-12-08-valuation.md", evidenceNote("Valuation", "Valuation, edited"), { _tag: "Disk" }, at(11));
  // Calcs aren't evidence notes of their own.
  store.writeFile("EXB", "calcs/2026-12-08-capital.md", "# Calcs\n", agentOf("s_bbbbbbbbbb"), at(9));

  const [snapshot] = await first(workspace.watchDossier("EXB"));
  const evidence = snapshot!.value.evidence;
  assert.deepEqual(evidence.map((g) => [g.playbook, g.latest.path, g.earlier.map((n) => n.path)]), [
    ["Valuation", "notes/2026-12-08-valuation.md", []],
    ["Capital", "notes/2026-12-08-capital.md", ["notes/2026-12-01-capital.md"]],
  ]);
  assert.deepEqual(evidence[0]!.latest, {
    path: "notes/2026-12-08-valuation.md",
    title: "Valuation, edited",
    playbook: "Valuation",
    status: "draft",
    writtenBy: agentOf("s_bbbbbbbbbb"),
    writtenAt: "2026-12-08T10:00:00.000Z",
    updatedAt: "2026-12-08T11:00:00.000Z",
    // Its footnote has no marker in the text: nothing to count.
    citationCount: 0,
    health: { verified: 0, toCheck: 0, broken: 0, couldntCheck: 0, checking: 0 },
  });
  await store.close();
});

test("with citation health, each citation carries its state and the Dossier counts its latest notes", async () => {
  const { makeCitationHealth } = await import("../src/citation-health.ts");
  const store = await openStore(temp());
  const reader = { read: async () => ({ ok: true as const, text: "Total 33,784." }) };
  const health = makeCitationHealth({ store, reader, dataDir: temp() });
  const workspace = await Effect.runPromise(
    makeWorkspace({ store, dataProviders: fakeGateway([{ id: "ceewire" }]).dataProviders, gatewayConfigPath: "x", researchFolder: temp(), health }),
  );
  await Effect.runPromise(workspace.createDossier({ issuerId: "ceewire:iss-1" }, device));
  const text = [
    "---",
    'playbook: "Capital"',
    "---",
    "# Capital",
    "",
    "Loans 33,784.[^s1] Deposits 1,856,434.[^s2] As noted.[^n1]",
    "",
    "[^s1]: provider=ceewire; doc=d1; page=4; as_of=x; redistribution=unknown; origin=as_filed",
    "[^s2]: provider=ceewire; doc=d1; page=4; as_of=x; redistribution=unknown; origin=as_filed",
    "[^n1]: note=notes/call.md; origin=as_filed",
  ].join("\n");
  store.writeFile("EXB", "notes/2026-12-08-capital.md", text, agentOf("s_bbbbbbbbbb"));
  await health.idle();

  const [note] = await first(workspace.watchNote("EXB", "notes/2026-12-08-capital.md"));
  assert.deepEqual(note!.value.citations.map((c) => [c.id, c.health?.state]), [["s1", "verified"], ["s2", "broken"], ["n1", undefined]]);
  assert.deepEqual(note!.value.health, { verified: 1, toCheck: 0, broken: 1, couldntCheck: 0, checking: 0 });
  const [dossier] = await first(workspace.watchDossier("EXB"));
  assert.deepEqual(dossier!.value.citations, { verified: 1, toCheck: 0, broken: 1 });
  health.close();
  await store.close();
});

test("health is per marker: each marker carries its own state and where it is, and the counts count markers", async () => {
  const { makeCitationHealth } = await import("../src/citation-health.ts");
  const store = await openStore(temp());
  const reader = { read: async () => ({ ok: true as const, text: "Total 33,784 and 42,604." }) };
  const health = makeCitationHealth({ store, reader, dataDir: temp() });
  const workspace = await Effect.runPromise(
    makeWorkspace({ store, dataProviders: fakeGateway([{ id: "ceewire" }]).dataProviders, gatewayConfigPath: "x", researchFolder: temp(), health }),
  );
  await Effect.runPromise(workspace.createDossier({ issuerId: "ceewire:iss-1" }, device));
  const text = [
    "---",
    'playbook: "Capital"',
    "---",
    "# Capital",
    "",
    "Loans 33,784.[^s1] Deposits 1,856,434.[^s1] Bonds 42,604.[^s1] Unused.[^s2]",
    "",
    "[^s1]: provider=ceewire; doc=d1; page=4; as_of=x; redistribution=unknown; origin=as_filed",
    "[^s2]: provider=ceewire; doc=d1; page=4; as_of=x; redistribution=unknown; origin=as_filed",
  ].join("\n");
  store.writeFile("EXB", "notes/2026-12-08-capital.md", text, agentOf("s_bbbbbbbbbb"));
  await health.idle();

  const [note] = await first(workspace.watchNote("EXB", "notes/2026-12-08-capital.md"));
  const s1 = note!.value.citations.find((c) => c.id === "s1")!;
  assert.deepEqual(
    s1.markers?.map((m) => [text.slice(m.at, m.at + 5), m.health?.state]),
    [["[^s1]", "verified"], ["[^s1]", "broken"], ["[^s1]", "verified"]],
  );
  assert.deepEqual(s1.markers?.map((m) => m.at), [...text.matchAll(/\[\^s1\](?!:)/g)].map((m) => m.index));
  // Each marker's stretch, what a selection in the note touches.
  assert.deepEqual(
    s1.markers?.map((m) => m.stretch && text.slice(m.stretch.from, m.stretch.to)),
    ["Loans 33,784.[^s1]", " Deposits 1,856,434.[^s1]", " Bonds 42,604.[^s1]"],
  );
  // The footnote's own health is its worst marker.
  assert.equal(s1.health?.state, "broken");
  assert.deepEqual(note!.value.health, { verified: 3, toCheck: 0, broken: 1, couldntCheck: 0, checking: 0 });
  const [dossier] = await first(workspace.watchDossier("EXB"));
  assert.deepEqual(dossier!.value.citations, { verified: 3, toCheck: 0, broken: 1 });
  // The Evidence tab counts the same markers as the Dossier's header: four, not two footnotes.
  assert.equal(dossier!.value.evidence[0]!.latest.citationCount, 4);
  health.close();
  await store.close();
});

test("every mark has a key, whether its footnote counts in health or not; only counted ones are counted", async () => {
  const { makeCitationHealth } = await import("../src/citation-health.ts");
  const store = await openStore(temp());
  const reader = { read: async () => ({ ok: true as const, text: "Total 100 and 20." }) };
  const health = makeCitationHealth({ store, reader, dataDir: temp() });
  const workspace = await Effect.runPromise(
    makeWorkspace({ store, dataProviders: fakeGateway([{ id: "ceewire" }]).dataProviders, gatewayConfigPath: "x", researchFolder: temp(), health }),
  );
  await Effect.runPromise(workspace.createDossier({ issuerId: "ceewire:iss-1" }, device));
  const text = [
    "# Marks",
    "",
    "A.[^n1] B 100.[^s1] C.[^n1] D 20.[^s2]",
    "",
    "[^n1]: note=notes/other.md",
    "[^s1]: provider=ceewire; doc=d1; page=4; as_of=x; redistribution=unknown; origin=as_filed",
    "[^s2]: provider=ceewire; doc=d1; page=4; as_of=x; redistribution=unknown; origin=as_filed",
  ].join("\n");
  store.writeFile("EXB", "notes/2026-12-08-marks.md", text, agentOf("s_bbbbbbbbbb"));
  await health.idle();

  const [note] = await first(workspace.watchNote("EXB", "notes/2026-12-08-marks.md"));
  const marks = note!.value.citations
    .flatMap((c) => (c.markers ?? []).map((m) => ({ id: c.id, at: m.at, key: m.key, state: m.health?.state })))
    .sort((a, b) => a.at - b.at);
  assert.deepEqual(marks.map((m) => [m.id, text.slice(m.at, m.at + 5), m.state]), [
    ["n1", "[^n1]", undefined],
    ["s1", "[^s1]", "verified"],
    ["n1", "[^n1]", undefined],
    ["s2", "[^s2]", "verified"],
  ]);
  assert.equal(new Set(marks.map((m) => m.key)).size, 4, "each mark its own key");
  // The analyst's note isn't counted.
  assert.deepEqual(note!.value.health, { verified: 2, toCheck: 0, broken: 0, couldntCheck: 0, checking: 0 });
  const [dossier] = await first(workspace.watchDossier("EXB"));
  assert.equal(dossier!.value.evidence[0]!.latest.citationCount, 2);
  health.close();
  await store.close();
});

test("a result kept by an older check (CHECKS_VERSION 5, one per footnote) is checked again; meanwhile its markers are checking", async () => {
  const { makeCitationHealth } = await import("../src/citation-health.ts");
  const store = await openStore(temp());
  const creating = await Effect.runPromise(
    makeWorkspace({ store, dataProviders: fakeGateway([{ id: "ceewire" }]).dataProviders, gatewayConfigPath: "x", researchFolder: temp() }),
  );
  await Effect.runPromise(creating.createDossier({ issuerId: "ceewire:iss-1" }, device));
  const path = "notes/2026-12-08-capital.md";
  const text = "# Capital\n\nLoans 33,784.[^s1] Deposits 1,856,434.[^s1]\n\n[^s1]: provider=ceewire; doc=d1; page=4; as_of=x\n";
  store.writeFile("EXB", path, text, agentOf("s_bbbbbbbbbb"));
  // As a check before markers were judged one by one kept it: the footnote's result only.
  const dataDir = temp();
  const stored = { state: "broken", detail: "1,856,434 not found in the document.", checkedAt: "2026-12-07T10:00:00.000Z" };
  writeFileSync(join(dataDir, "citation-health.json"), JSON.stringify({ [`EXB/${path}`]: { version: `checks@5|${store.fileVersion("EXB", path)}`, byId: { s1: stored } } }));

  // The recheck's reads wait at a gate.
  let release = () => {};
  const gate = new Promise<void>((resolve) => (release = resolve));
  let reads = 0;
  const reader = {
    read: async () => {
      reads += 1;
      await gate;
      return { ok: true as const, text: "Total 33,784." };
    },
  };
  const health = makeCitationHealth({ store, reader, dataDir });
  const workspace = await Effect.runPromise(
    makeWorkspace({ store, dataProviders: fakeGateway([{ id: "ceewire" }]).dataProviders, gatewayConfigPath: "x", researchFolder: temp(), health }),
  );
  const view = async () => (await first(workspace.watchNote("EXB", path)))[0]!.value;
  const meanwhile = await view();
  const s1 = meanwhile.citations.find((c) => c.id === "s1")!;
  assert.deepEqual(s1.markers?.map((m) => m.health?.state), ["checking", "checking"], "no marker takes the footnote's old state");
  assert.equal(s1.health?.state, "broken", "the footnote shows what the last check found");
  assert.deepEqual(meanwhile.health, { verified: 0, toCheck: 0, broken: 0, couldntCheck: 0, checking: 2 });

  release();
  await health.idle();
  assert.ok(reads > 0, "checked again");
  const after = (await view()).citations.find((c) => c.id === "s1")!;
  assert.deepEqual(after.markers?.map((m) => m.health?.state), ["verified", "broken"]);
  health.close();
  await store.close();
});

test("a note subscription sends its text, authorship and citations, then its changes", async () => {
  const { store, workspace } = await setUp();
  await Effect.runPromise(workspace.createDossier({ issuerId: "ceewire:iss-1" }, device));
  const path = "notes/2026-12-08-capital.md";
  const text = evidenceNote("Capital", "Capital", "[^s1]");
  store.writeFile("EXB", path, text, agentOf("s_bbbbbbbbbb"), new Date("2026-12-08T09:00:00Z"));

  const events = Effect.runPromise(workspace.watchNote("EXB", path).pipe(Stream.take(2), Stream.runCollect));
  await new Promise((r) => setTimeout(r, 10));
  store.writeFile("EXB", path, `${text}More.\n`, { _tag: "Disk" }, new Date("2026-12-08T10:00:00Z"));
  const [snapshot, update] = await events;

  const note = snapshot!.value;
  assert.equal(note.dossierName, "Example Bank AD (ceewire)");
  assert.equal(note.title, "Capital");
  assert.equal(note.method, "Banks short");
  assert.equal(note.text, text);
  assert.equal(text.slice(note.bodyStart).startsWith("\n# Capital"), true);
  const [written, changed] = store.fileVersions("EXB", path).map((v) => v.id);
  assert.deepEqual(note.authorship, [{ from: 0, to: text.length, author: agentOf("s_bbbbbbbbbb"), at: "2026-12-08T09:00:00.000Z", version: written }]);
  assert.deepEqual(note.citations.map((c) => [c.id, c.number, c.kind]), [["s1", 1, "provider"]]);

  assert.equal(update!._tag, "Update");
  assert.equal(update!.value.text, `${text}More.\n`);
  assert.deepEqual(update!.value.authorship.at(-1), { from: text.length, to: text.length + 6, author: { _tag: "Disk" }, at: "2026-12-08T10:00:00.000Z", version: changed });
  await store.close();
});

test("a note that isn't there, or a path outside the Dossier's notes, is not found", async () => {
  const { store, workspace } = await setUp();
  await Effect.runPromise(workspace.createDossier({ issuerId: "ceewire:iss-1" }, device));
  for (const [dossierId, path, tag] of [
    ["EXB", "notes/missing.md", "NoteNotFound"],
    ["EXB", "../../etc/passwd", "NoteNotFound"],
    ["EXB", "thesis.md", "NoteNotFound"],
    ["NOPE", "notes/x.md", "DossierNotFound"],
  ] as const) {
    const exit = await Effect.runPromiseExit(workspace.watchNote(dossierId, path).pipe(Stream.take(1), Stream.runCollect));
    assert.ok(Exit.isFailure(exit), path);
    assert.match(JSON.stringify(exit.cause), new RegExp(tag), path);
  }
  await store.close();
});

// ---- The signed Thesis ---------------------------------------------------------

test("a Dossier's header has its live Thesis, and its Thesis tab the whole of it", async () => {
  const { store, workspace, researchFolder } = await setUp("none");
  store.createDossier({ id: "EXB", name: "Example Bank", issuerIds: [], listings: [], createdAt: "2026-12-08T10:00:00Z" }, device);
  const tab = Effect.runPromise(workspace.watchThesis("EXB").pipe(Stream.take(3), Stream.runCollect));
  await new Promise((r) => setTimeout(r, 10));
  mkdirSync(join(researchFolder, "mandates"), { recursive: true });
  writeFileSync(join(researchFolder, "mandates", "banks-quality.md"), "---\nkind: mandate\nname: Banks, quality\n---\n\nThe lens.\n");
  store.writeFile("EXB", "thesis.md", thesisText, { _tag: "Disk" }, new Date("2026-12-28T16:00:00Z"));
  const mandate = { path: "mandates/banks-quality.md", name: "Banks, quality" };

  const [dossier] = await first(workspace.watchDossier("EXB"));
  const [thesis] = dossier!.value.theses;
  const live = thesis!.live!;
  assert.deepEqual([thesis!.mandate, live.verdict, live.conviction, live.version, live.signedAt], [mandate, "buy", "low", 2, "2026-12-28T16:00:00Z"]);
  assert.deepEqual([live.fairValue?.low?.text, live.fairValue?.high?.text], ["12.70", "17.31"]);
  // It's no evidence note.
  assert.deepEqual(dossier!.value.evidence, []);

  // A draft left in its place isn't live, and the tab says so; nor is one deleted, whose last text stays.
  store.writeFile("EXB", "thesis.md", thesisText.replace("status: signed", "status: draft"), { _tag: "Disk" });
  const [draft] = await first(workspace.watchDossier("EXB"));
  assert.equal(draft!.value.theses[0]?.live, undefined);
  const [none, signed, unsigned] = await tab;
  assert.deepEqual(none!.value, { dossierId: "EXB", file: "thesis.md", proposals: [], drafts: [], versions: [] });
  const document = signed!.value.document!;
  assert.deepEqual([document.path, document.title, document.thesis.mandate, document.thesis.problems], ["thesis.md", "Example Bank: Thesis", mandate, []]);
  assert.equal(document.citations.find((c) => c.id === "c6")?.markers?.length, 4);
  assert.deepEqual(unsigned!.value.document!.thesis.problems.map((p) => p.message), ["Its status is “draft”, so it isn’t signed."]);

  store.writeFile("EXB", "thesis.md", thesisText, { _tag: "Disk" });
  store.removeFile("EXB", "thesis.md", { _tag: "Disk" });
  const [gone] = await first(workspace.watchDossier("EXB"));
  assert.equal(gone!.value.theses[0]?.live, undefined);
  const [removed] = await first(workspace.watchThesis("EXB"));
  assert.equal(removed!.value.document?.removed, true);
  await store.close();
});

test("a Thesis tab says what of the file couldn't be read, and that its Mandate isn't there", async () => {
  const { store, workspace, researchFolder } = await setUp("none");
  store.createDossier({ id: "EXB", name: "Example Bank", issuerIds: [], listings: [], createdAt: "2026-12-08T10:00:00Z" }, device);
  store.writeFile("EXB", "thesis.md", thesisText, { _tag: "Disk" });
  const problems = async () => (await first(workspace.watchThesis("EXB")))[0]!.value.document!.thesis.problems.map((p) => p.message);
  assert.deepEqual(await problems(), ["Its Mandate, mandates/banks-quality.md, isn’t in the research folder."]);
  // Added since: the Host is told.
  mkdirSync(join(researchFolder, "mandates"), { recursive: true });
  writeFileSync(join(researchFolder, "mandates/banks-quality.md"), "---\nname: Banks quality\n---\n");
  workspace.refreshTheses();
  assert.deepEqual(await problems(), []);
  store.writeFile("EXB", "thesis.md", "Buy it.\n", { _tag: "Disk" });
  assert.match((await problems())[0]!, /^Its fields can’t be read.*The text below is the whole file/);
  // A folder by the Mandate's name, which can't be read as one.
  store.writeFile("EXB", "thesis.md", thesisText.replace("banks-quality.md", "folder.md"), { _tag: "Disk" });
  mkdirSync(join(researchFolder, "mandates/folder.md"));
  workspace.refreshTheses();
  assert.deepEqual(await problems(), ["Its Mandate, mandates/folder.md, isn’t in the research folder."]);
  await store.close();
});

test("a thesis.md that says it's something else is said so, and none of it is left out", async () => {
  const { store, workspace, researchFolder } = await setUp("none");
  mkdirSync(join(researchFolder, "mandates"), { recursive: true });
  writeFileSync(join(researchFolder, "mandates/banks-quality.md"), "---\nname: Banks quality\n---\n");
  store.createDossier({ id: "EXB", name: "Example Bank", issuerIds: [], listings: [], createdAt: "2026-12-08T10:00:00Z" }, device);
  const read = async (text: string) => {
    store.writeFile("EXB", "thesis.md", text, { _tag: "Disk" });
    return (await first(workspace.watchThesis("EXB")))[0]!.value.document!.thesis;
  };
  const proposal = await read(thesisText.replace("kind: thesis", "kind: thesis-proposal").replace("status: signed", "status: proposed"));
  assert.deepEqual(proposal.problems.map((p) => p.message), ["Its kind is “thesis-proposal”. A signed Thesis says “kind: thesis” and “status: signed”."]);
  assert.equal(proposal.pillars.length, 2);
  const wrong = await read(thesisText.replace("kind: thesis", "kind: Thesis"));
  assert.match(wrong.problems[0]!.message, /at the end of this page, as written/);
  assert.deepEqual(wrong.other.map((o) => o.name), ["Front matter"]);
  assert.match(wrong.other[0]!.text, /^---\nkind: Thesis\n[\s\S]*x_desk: kept here\n---$/);
  await store.close();
});

test("a Thesis says its text was put back, until its file changes again", async () => {
  const notices = makeNoteNotices();
  const { store, workspace } = await setUp("none", notices);
  store.createDossier({ id: "EXB", name: "Example Bank", issuerIds: [], listings: [], createdAt: "2026-12-08T10:00:00Z" }, device);
  store.writeFile("EXB", "thesis.md", thesisText, { _tag: "Disk" });
  const kept = async () => (await first(workspace.watchThesis("EXB")))[0]!.value.document!.analystTextKept;
  assert.equal(await kept(), undefined);
  notices.setKept("EXB", "thesis.md", { sessionId: "s-1", at: "2026-12-28T17:00:00Z", characters: 12, version: store.fileHeads("EXB", "thesis.md")! });
  assert.deepEqual(await kept(), { sessionId: "s-1", at: "2026-12-28T17:00:00Z", characters: 12 });
  store.writeFile("EXB", "thesis.md", thesisText.replace("version: 2", "version: 3"), { _tag: "Disk" });
  assert.equal(await kept(), undefined);
  await store.close();
});

test("a signed Thesis isn't changed: no edit, citation, review mark or fix goes in", async () => {
  const { store, workspace } = await setUp("none");
  store.createDossier({ id: "EXB", name: "Example Bank", issuerIds: [], listings: [], createdAt: "2026-12-08T10:00:00Z" }, device);
  store.writeFile("EXB", "calcs/thesis.md", thesisCalcs, { _tag: "Disk" });
  store.writeFile("EXB", "thesis.md", thesisText, { _tag: "Disk" });
  const file = { dossierId: "EXB", path: "thesis.md" };
  const base = [...store.fileHeads("EXB", "thesis.md")!];
  const refused = async (effect: Effect.Effect<unknown, unknown>, reason: string) =>
    assert.match(JSON.stringify(await Effect.runPromiseExit(effect)), new RegExp(`"reason":"${reason}"`));
  await refused(workspace.editNote({ ...file, base, changes: [{ from: thesisText.length, to: thesisText.length, insert: "x" }] }, device), "notEditable");
  await refused(workspace.setReview({ ...file, base, status: "reviewed" }, device), "notEditable");
  await refused(workspace.addCitation({ ...file, pick: { _tag: "Source", path: "thesis.md", citationId: "s3" } }, device), "notEditable");
  await refused(workspace.previewFix({ ...file, citationId: "s3", how: { _tag: "UseSpot" } }), "signed");
  assert.equal(store.fileText("EXB", "thesis.md"), thesisText);
  await store.close();
});
