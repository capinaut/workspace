import assert from "node:assert/strict";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { type TestContext, test } from "node:test";
import * as Effect from "effect/Effect";
import * as Stream from "effect/Stream";
import type { ThesisEdit } from "@capinaut/contracts";
import type { DocumentReader } from "../src/citation-check.ts";
import { makeCitationFixer } from "../src/citation-fix-service.ts";
import { makeCitationHealth } from "../src/citation-health.ts";
import { makeDeskMarks } from "../src/desk-marks.ts";
import { makeResearchFiles } from "../src/research-files.ts";
import { openStore } from "../src/store.ts";
import { makeWorkspace } from "../src/workspace.ts";
import { tempDir } from "../../gateway/test/temp-dir.ts";
import { proposalText, thesisCalcs, thesisText } from "./thesis-fixture.ts";

// The analyst's draft (docs/ui/slice-3.md#3-the-review-desk), through the workspace to the files on disk, with the
// citations checked against a document whose figures are on page 4, but for 4,321, on page 9.

const PROPOSAL = "proposals/2027-01-01-thesis-proposal-banks-quality.md";
const DRAFT = "drafts/thesis-banks-quality.md";
const pages: Record<number, string> = { 4: "Revenue 33,784. ROTCE 13.8%.", 9: "Fees 4,321." };
const reader: DocumentReader = {
  read: async (_provider, _doc, locator) => {
    const chosen = locator === undefined ? Object.keys(pages).map(Number) : [Number(locator["page"])];
    return { ok: true, text: chosen.map((p) => `<!-- PAGE:${p} -->\n${pages[p] ?? ""}`).join("\n") };
  },
};

const setUp = async (t: TestContext, files: Record<string, string> = { [PROPOSAL]: proposalText() }) => {
  const [dataDir, researchFolder] = [tempDir("capinaut-draft-"), tempDir("capinaut-draft-")];
  const at = (path: string) => join(researchFolder, "dossiers/EXB", path);
  for (const folder of ["proposals", "calcs", "drafts"]) mkdirSync(at(folder), { recursive: true });
  mkdirSync(join(researchFolder, "mandates"));
  for (const name of ["banks-quality", "growth"]) writeFileSync(join(researchFolder, `mandates/${name}.md`), `---\nkind: mandate\nname: ${name}\n---\n`);
  for (const [path, text] of Object.entries({ "calcs/thesis.md": thesisCalcs, ...files })) writeFileSync(at(path), text);
  const store = await openStore(dataDir);
  store.createDossier({ id: "EXB", name: "Example Bank", issuerIds: [], listings: [], createdAt: "2026-12-08T09:00:00Z" }, { deviceId: "dev-1" });
  const research = makeResearchFiles({ researchFolder, store, attribute: (_d, path) => (path.startsWith("proposals/") ? { _tag: "Agent", harness: "claude-code" } : { _tag: "Disk" }), stateFile: join(dataDir, "disk.json") });
  research.sync();
  const health = makeCitationHealth({ store, reader, dataDir });
  const marksFile = join(dataDir, "marks.json");
  const workspace = await Effect.runPromise(
    makeWorkspace({
      store, dataProviders: undefined, gatewayConfigPath: "/nowhere/gateway.json", researchFolder, health, marks: makeDeskMarks(marksFile),
      fixer: makeCitationFixer({ store, reader, health }),
      onNoteEdited: research.edited, createFile: research.create, removeFile: research.remove, restoreFile: research.restore,
    }),
  );
  t.after(async () => {
    health.close();
    research.close();
    await store.close();
  });
  let request = 0;
  const stamp = () => ({ deviceId: "dev-1", requestId: `r_${String(request++).padStart(16, "0")}` });
  const run = Effect.runPromise;
  const { drafts } = workspace;
  const reason = async (effect: Effect.Effect<unknown, unknown>) => {
    const text = JSON.stringify(await Effect.runPromiseExit(effect as Effect.Effect<unknown, never>));
    return /"reason":"(\w+)"/.exec(text)?.[1] ?? /"_tag":"(\w+NotFound)"/.exec(text)?.[1] ?? text;
  };
  return {
    store, workspace, health, stamp, run, reason, marksFile,
    onDisk: (path: string) => {
      research.flush();
      return readFileSync(at(path), "utf8");
    },
    start: () => run(drafts.start({ dossierId: "EXB", from: { _tag: "Proposal", path: PROPOSAL } }, stamp())),
    edit: (edit: ThesisEdit) => run(drafts.edit({ dossierId: "EXB", path: DRAFT, edit }, stamp())),
    mark: (path: string, key: string, right = true) => run(drafts.mark({ dossierId: "EXB", path, key, right }, stamp())),
    view: async (path?: string) => (await run(workspace.watchThesis("EXB", path).pipe(Stream.take(1), Stream.runCollect)))[0]!.value,
    states: async (path: string) => {
      const [event] = await run(workspace.watchThesis("EXB", path).pipe(Stream.take(1), Stream.runCollect));
      return Object.fromEntries(event!.value.document!.desk!.items.flatMap((i) => (i.state ? [[i.key, i.state]] : [])));
    },
  };
};

test("a draft is made from a proposal, which stays as it is and opens as the draft from then on", async (t) => {
  const { start, view, onDisk, health, store } = await setUp(t);
  await health.idle();
  const proposed = (await view(PROPOSAL)).document!;
  assert.equal(proposed.desk?.items.length, 9);
  assert.deepEqual(await start(), { path: DRAFT });
  assert.equal(onDisk(PROPOSAL), proposalText());
  // It's the analyst's file: no analyst markers in it.
  assert.equal(onDisk(DRAFT), proposalText().replace("thesis-proposal", "thesis-draft").replace("status: proposed\n", `status: draft\nfrom_proposal: "${PROPOSAL}"\n`).replace("written_by: agent\n", ""));
  const opened = await view(PROPOSAL);
  assert.deepEqual([opened.document?.path, opened.document?.thesis.fromProposal, opened.document?.thesis.problems], [DRAFT, PROPOSAL, []]);
  // The checks made for the proposal show until its own are done.
  assert.deepEqual(opened.document?.health, proposed.health);
  assert.ok(proposed.health.verified > 0);
  assert.deepEqual(opened.drafts.map((d) => [d.path, d.verdict, d.mandate?.name, d.fromProposal]), [[DRAFT, "buy", "banks-quality", PROPOSAL]]);
  assert.deepEqual((await view()).document, undefined);
  // Again: the same draft.
  assert.deepEqual(await start(), { path: DRAFT });
  assert.equal(store.fileVersions("EXB", DRAFT).length, 1);
});

test("an edit changes its field in the file, and the desk shows what's edited and what's right", async (t) => {
  const { start, edit, mark, states, onDisk, view, store } = await setUp(t);
  await mark(PROPOSAL, "pillar:p1");
  await mark(PROPOSAL, "question:q1");
  assert.deepEqual(await states(PROPOSAL), { "question:q1": "right", "pillar:p1": "right" });
  const suggested = async () => (await view(PROPOSAL)).document!.thesis.pillars.map((p) => p.suggested === true);
  assert.deepEqual(await suggested(), [false, false]);
  assert.match(onDisk(PROPOSAL), /suggested: true/);
  await start();
  assert.doesNotMatch(onDisk(DRAFT), /suggested/);
  assert.deepEqual(await states(DRAFT), { "question:q1": "right", "pillar:p1": "right" });

  const before = onDisk(DRAFT);
  await edit({ _tag: "SetField", field: "verdict", value: "hold" });
  await edit({ _tag: "SetItem", list: "pillars", id: "p1", field: "text", value: "ROTCE stays above 14%" });
  assert.equal(onDisk(DRAFT), before.replace("verdict: buy", "verdict: hold").replace("ROTCE without gains stays above 13% (13.8%)", "ROTCE stays above 14%"));
  assert.deepEqual(await states(DRAFT), { "question:q1": "right", verdict: "edited", "pillar:p1": "edited" });
  await edit({ _tag: "SetField", field: "verdict", value: "buy" });
  await mark(DRAFT, "verdict");
  await mark(DRAFT, "question:q1", false);
  assert.deepEqual(await states(DRAFT), { verdict: "right", "pillar:p1": "edited" });
  // One sitting of the analyst's, after the draft was made of the agent's words; which are theirs is known.
  const analyst = { _tag: "Analyst", device: "dev-1" };
  assert.deepEqual(store.fileVersions("EXB", DRAFT).map((v) => v.author), [{ _tag: "Agent", harness: "claude-code" }, analyst]);
  const text = store.fileText("EXB", DRAFT)!;
  const theirs = store.authorship("EXB", DRAFT).filter((r) => r.author._tag === "Analyst").map((r) => text.slice(r.from, r.to));
  assert.match(theirs.join("|"), /stays above 14%/);
  assert.ok(theirs.join("").length < 60, theirs.join("|"));
});

test("a removed item's id isn't used again, nor one the signed versions had", async (t) => {
  const signed = thesisText.replace("id: k1", "id: k4");
  const { start, edit, view, marksFile, run, workspace, stamp } = await setUp(t, { [PROPOSAL]: proposalText(), "thesis.md": signed });
  await start();
  assert.deepEqual(await edit({ _tag: "AddItem", list: "pillars" }), { id: "p3" });
  await edit({ _tag: "RemoveItem", list: "pillars", id: "p3" });
  assert.deepEqual(makeDeskMarks(marksFile).of("EXB", DRAFT).highest, { pillars: 3, killCriteria: 1, catalysts: 4 });
  assert.deepEqual(await edit({ _tag: "AddItem", list: "pillars" }), { id: "p4" });
  assert.deepEqual(await edit({ _tag: "AddItem", list: "catalysts" }), { id: "k5" });
  const { document } = await view(DRAFT);
  assert.deepEqual(document!.thesis.pillars.map((p) => p.id), ["p1", "p2", "p4"]);
  // Empty, it's not done yet.
  assert.deepEqual(document!.desk!.items.filter((i) => i.id === "p4").map((i) => [i.empty, i.state]), [[true, undefined]]);
  // A retry adds no second one.
  const again = stamp();
  await run(workspace.drafts.edit({ dossierId: "EXB", path: DRAFT, edit: { _tag: "AddItem", list: "pillars" } }, again));
  await run(workspace.drafts.edit({ dossierId: "EXB", path: DRAFT, edit: { _tag: "AddItem", list: "pillars" } }, again));
  assert.deepEqual((await view(DRAFT)).document!.thesis.pillars.map((p) => p.id), ["p1", "p2", "p4", "p5"]);
});

test("the prose is edited as a note's, and a version of the draft comes back with its fields", async (t) => {
  const { start, edit, view, workspace, run, reason, stamp, store, onDisk } = await setUp(t);
  await start();
  const { text, version, bodyStart, latestVersion } = (await view(DRAFT)).document!;
  const change = (from: number) => workspace.editNote({ dossierId: "EXB", path: DRAFT, base: version, changes: [{ from, to: from, insert: "My view. " }] }, stamp());
  assert.equal(await reason(change(10)), "badChanges");
  const at = text.indexOf("ROTCE is 13.8%");
  assert.ok(at > bodyStart);
  await run(change(at));
  await edit({ _tag: "SetField", field: "verdict", value: "sell" });
  assert.match(onDisk(DRAFT), /verdict: sell[\s\S]*My view\. ROTCE is 13\.8%/);
  const history = await run(workspace.watchHistory("EXB", DRAFT).pipe(Stream.take(1), Stream.runCollect));
  assert.equal(history[0]!.value.restorable, true);
  const [then] = await run(workspace.watchVersion("EXB", DRAFT, latestVersion).pipe(Stream.take(1), Stream.runCollect));
  assert.equal(then!.value.thesis?.verdict, "buy");
  await run(workspace.restoreVersion({ dossierId: "EXB", path: DRAFT, version: latestVersion }, stamp()));
  assert.equal(store.fileText("EXB", DRAFT), text);
});

test("a discarded draft leaves its proposal open, and the next one starts afresh", async (t) => {
  const { start, edit, view, run, workspace, stamp, states, reason, onDisk } = await setUp(t);
  await start();
  await edit({ _tag: "SetField", field: "verdict", value: "sell" });
  await run(workspace.drafts.discard({ dossierId: "EXB", path: DRAFT }, stamp()));
  assert.throws(() => onDisk(DRAFT), /ENOENT/);
  const { document, drafts } = await view(PROPOSAL);
  assert.deepEqual([document?.path, drafts, (await view(DRAFT)).document], [PROPOSAL, [], undefined]);
  assert.equal(await reason(workspace.drafts.edit({ dossierId: "EXB", path: DRAFT, edit: { _tag: "SetField", field: "verdict", value: "buy" } }, stamp())), "notOpen");
  await start();
  assert.match(onDisk(DRAFT), /^verdict: buy$/m);
  assert.deepEqual(await states(DRAFT), {});
});

test("there's one draft for each Mandate, and one from blank needs a Mandate that's there", async (t) => {
  const other = PROPOSAL.replace("2027-01-01", "2027-01-02");
  const { start, view, run, workspace, stamp, reason, onDisk, states } = await setUp(t, { [PROPOSAL]: proposalText(), [other]: proposalText(), "thesis.md": thesisText });
  const blank = (mandatePath: string) => workspace.drafts.start({ dossierId: "EXB", from: { _tag: "Blank", mandatePath } }, stamp());
  await start();
  assert.equal(await reason(workspace.drafts.start({ dossierId: "EXB", from: { _tag: "Proposal", path: other } }, stamp())), "draftExists");
  assert.equal(await reason(blank("mandates/banks-quality.md")), "draftExists");
  assert.equal(await reason(blank("mandates/nowhere.md")), "MandateNotFound");
  assert.equal(await reason(blank("mandates/../../x.md")), "MandateNotFound");
  const second = (await view(other)).document!;
  assert.deepEqual([second.path, second.desk?.otherDraft], [other, DRAFT]);
  await run(workspace.drafts.discard({ dossierId: "EXB", path: DRAFT }, stamp()));
  await run(blank("mandates/banks-quality.md"));
  assert.match(onDisk(DRAFT), /^---\nkind: thesis-draft\ncompany: EXB\nmandate: mandates\/banks-quality\.md\nstatus: draft\nagainst_version: 2\npillars: \[\]/);
  const { document } = await view(DRAFT);
  assert.deepEqual(document!.thesis.problems, []);
  assert.deepEqual(document!.desk!.items.map((i) => [i.key, i.empty]), ["verdict", "valuation", "objection", "section:", "section:the case", "section:main risks", "section:what would change the verdict"].map((k) => [k, true]));
  assert.deepEqual(await states(DRAFT), {});
  await run(blank("mandates/growth.md"));
  assert.deepEqual((await view()).drafts.map((d) => d.mandate?.name).sort(), ["banks-quality", "growth"]);
});

test("a dismissed proposal says so in its file, and isn't offered any more", async (t) => {
  const { view, run, workspace, stamp, reason, onDisk } = await setUp(t);
  const dismiss = (why?: string) => workspace.drafts.dismiss({ dossierId: "EXB", path: PROPOSAL, ...(why ? { reason: why } : {}) }, stamp());
  await run(dismiss("Too early: wait for\nthe annual report"));
  assert.equal(onDisk(PROPOSAL), proposalText().replace("status: proposed", "status: dismissed").replace("written_by: agent\n", 'written_by: agent\ndismiss_reason: "Too early: wait for the annual report"\n'));
  const { document, proposals } = await view(PROPOSAL);
  assert.deepEqual([document, proposals], [undefined, []]);
  assert.equal(await reason(dismiss()), "notOpen");
});

test("a citation of a field is fixed in the draft, where it's only a label", async (t) => {
  // Cited by a Catalyst and, where it's right, by the prose: the fix moves the Catalyst's to a footnote of its own.
  const proposal = proposalText()
    .replace('{ id: k1, event: "FY2026 annual report", expected: 2027-04, cites: [s2] }', '{ id: k1, event: "Fees of 4,321 again", expected: 2027-04, cites: ["s3"] }');
  const { start, view, health, run, workspace, stamp, reason, onDisk } = await setUp(t, { [PROPOSAL]: proposal });
  await health.idle();
  const flagged = (await view(PROPOSAL)).document!.citations.find((c) => c.id === "s3")!.markers!.find((m) => m.health?.state === "toCheck")!;
  const target = (path: string) => ({ dossierId: "EXB", path, citationId: "s3", marker: flagged.key, how: { _tag: "UseSpot" } as const });
  assert.equal(await reason(workspace.previewFix(target(PROPOSAL))), "proposal");
  await start();
  await health.idle();
  const before = onDisk(DRAFT);
  const shown = await run(workspace.previewFix(target(DRAFT)));
  assert.deepEqual([shown.inPlace, shown.moves], [false, { from: "s3", to: "s4", count: 1 }]);
  await run(workspace.fixCitation({ ...target(DRAFT), base: shown.base, fingerprint: shown.fingerprint }, stamp()));
  const s3 = "[^s3]: provider=ceewire; doc=d1; page=4; as_of=2026-12-23\n";
  assert.equal(onDisk(DRAFT), before.replace('cites: ["s3"]', 'cites: ["s4"]').replace(s3, `${s3}${s3.replace("s3", "s4").replace("page=4", "page=9")}`));
  assert.equal(onDisk(PROPOSAL), proposal);
  await health.idle();
  assert.deepEqual((await view(DRAFT)).document!.citations.find((c) => c.id === "s4")?.markers?.map((m) => m.health?.state), ["verified"]);
});
