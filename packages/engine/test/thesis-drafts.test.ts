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
import { answersIn } from "../src/thesis-desk.ts";
import { readThesis } from "../src/thesis-file.ts";
import type { Answered } from "../src/thesis-edit.ts";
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

const setUp = async (t: TestContext, files: Record<string, string> = { [PROPOSAL]: proposalText() }, options: Partial<Parameters<typeof makeWorkspace>[0]> = {}) => {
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
      onNoteEdited: research.edited, createFile: research.create, removeFile: research.remove, restoreFile: research.restore, ...options,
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
    /** What a session wrote, taken up once it's done. */
    arrives: (path: string, text: string, input: { readonly previous?: string; readonly answers?: ReadonlyArray<Answered> } = {}) => {
      writeFileSync(at(path), text);
      research.sync();
      return drafts.arrived({ dossierId: "EXB", path, ...input, by: { _tag: "Agent", harness: "claude-code", sessionId: "s_drafting0001" } });
    },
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
  await mark(PROPOSAL, "catalyst:k1");
  assert.match(String(await mark(PROPOSAL, "question:q1").catch((e: unknown) => JSON.stringify(e) + String(e))), /notFound|ThesisDraftEditRefused/);
  assert.deepEqual(await states(PROPOSAL), { "catalyst:k1": "right", "pillar:p1": "right" });
  const suggested = async () => (await view(PROPOSAL)).document!.thesis.pillars.map((p) => p.suggested === true);
  assert.deepEqual(await suggested(), [false, false]);
  assert.match(onDisk(PROPOSAL), /suggested: true/);
  await start();
  assert.doesNotMatch(onDisk(DRAFT), /suggested/);
  assert.deepEqual(await states(DRAFT), { "catalyst:k1": "right", "pillar:p1": "right" });

  const before = onDisk(DRAFT);
  await edit({ _tag: "SetField", field: "verdict", value: "hold" });
  await edit({ _tag: "SetItem", list: "pillars", id: "p1", field: "text", value: "ROTCE stays above 14%" });
  assert.equal(onDisk(DRAFT), before.replace("verdict: buy", "verdict: hold").replace("ROTCE without gains stays above 13% (13.8%)", "ROTCE stays above 14%"));
  assert.deepEqual(await states(DRAFT), { "catalyst:k1": "right", verdict: "edited", "pillar:p1": "edited" });
  await edit({ _tag: "SetField", field: "verdict", value: "buy" });
  await mark(DRAFT, "verdict");
  await mark(DRAFT, "catalyst:k1", false);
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

const NEXT = PROPOSAL.replace("-quality", "-quality-2");
const answer: ThesisEdit = { _tag: "SetAnswer", id: "q1", answer: "No: I want 15%" };
/** The agent's new version: its verdict changed, a pillar reworded, the question as it was. */
const redrafted = (text = proposalText()) => text.replace("verdict: buy", "verdict: hold").replace("The deposit franchise holds", "Deposits stay above 55%");

test("a redraft of a draft with only answers takes the proposal's place, and the draft is made from it with the answers", async (t) => {
  const { start, edit, mark, arrives, states, view, onDisk, store, workspace, run } = await setUp(t);
  await mark(PROPOSAL, "pillar:p1");
  await start();
  await mark(DRAFT, "pillar:p2");
  await mark(DRAFT, "objection");
  await edit(answer);
  assert.match(onDisk(DRAFT), /status: answered\n {4}answer: "No: I want 15%"\n {4}answered_at: "?\d{4}-\d\d-\d\d/);
  assert.equal((await states(DRAFT))["question:q1"], "answered");

  assert.equal(arrives(NEXT, redrafted(), { previous: PROPOSAL }), PROPOSAL);
  assert.throws(() => onDisk(NEXT), /ENOENT/);
  assert.equal(onDisk(PROPOSAL), redrafted());
  const { document, drafts, proposals } = await view(DRAFT);
  assert.deepEqual([document?.thesis.verdict, document?.thesis.questions[0]?.answer?.text, drafts.length, proposals.map((p) => p.path)], ["hold", "No: I want 15%", 1, [PROPOSAL]]);
  // What was right and says the same is still right; the reworded Pillar is looked at again.
  assert.deepEqual(await states(DRAFT), { "question:q1": "answered", "pillar:p1": "right", objection: "right" });
  // The one before is in the history of both.
  assert.ok(store.fileVersions("EXB", PROPOSAL).length >= 2);
  const history = await run(workspace.watchHistory("EXB", DRAFT).pipe(Stream.take(1), Stream.runCollect));
  assert.ok(history[0]!.value.versions.length >= 3);
});

test("a redraft of an edited draft leaves it as it was, beside it, until the analyst replaces theirs", async (t) => {
  const { start, edit, arrives, view, onDisk, workspace, run, stamp, states, reason } = await setUp(t);
  await start();
  await edit(answer);
  await edit({ _tag: "SetField", field: "conviction", value: "high" });
  const mine = onDisk(DRAFT);
  assert.equal(arrives(NEXT, redrafted(), { previous: PROPOSAL }), NEXT);
  assert.deepEqual([onDisk(DRAFT), onDisk(PROPOSAL)], [mine, proposalText()]);
  assert.deepEqual((await view(NEXT)).document?.desk?.otherDraft, DRAFT);
  // Another one takes that one's place: the analyst never took it up.
  const third = NEXT.replace("-2", "-3");
  assert.equal(arrives(third, redrafted().replace("conviction: low", "conviction: medium"), { previous: NEXT }), NEXT);
  assert.equal(onDisk(DRAFT), mine);

  await run(workspace.drafts.replace({ dossierId: "EXB", path: NEXT }, stamp()));
  const { document, proposals } = await view(DRAFT);
  assert.deepEqual([document?.thesis.verdict, document?.thesis.conviction, document?.thesis.fromProposal, document?.thesis.questions.map((q) => [q.status, q.answer?.text])], ["hold", "medium", NEXT, [["answered", "No: I want 15%"]]]);
  assert.deepEqual(await states(DRAFT), { "question:q1": "answered" });
  assert.match(onDisk(PROPOSAL), new RegExp(`status: dismissed[\\s\\S]*dismiss_reason: "?Replaced by ${NEXT}`));
  assert.deepEqual(proposals.map((p) => p.path), [NEXT]);
  assert.equal(await reason(workspace.drafts.replace({ dossierId: "EXB", path: PROPOSAL }, stamp())), "notOpen");
});

test("before there's a draft, a new proposal takes the older one's place; one the analyst dealt with stays so", async (t) => {
  const { arrives, view, onDisk, run, workspace, stamp } = await setUp(t);
  // Another session's.
  assert.equal(arrives(NEXT, redrafted()), PROPOSAL);
  assert.deepEqual([onDisk(PROPOSAL), (await view()).proposals.map((p) => p.path)], [redrafted(), [PROPOSAL]]);
  await run(workspace.drafts.dismiss({ dossierId: "EXB", path: PROPOSAL }, stamp()));
  const third = NEXT.replace("-2", "-3");
  assert.equal(arrives(third, redrafted(), { previous: PROPOSAL }), third);
  assert.match(onDisk(PROPOSAL), /status: dismissed/);
  // For another Mandate it's another question.
  const growth = "proposals/2027-01-01-thesis-proposal-growth.md";
  assert.equal(arrives(growth, redrafted(proposalText("mandates/growth.md"))), growth);
  assert.deepEqual((await view()).proposals.length, 2);
});

test("an answer the agent left out of its redraft is put back, and the desk knows which ones it has", async (t) => {
  let latest = PROPOSAL;
  const { start, edit, arrives, view, onDisk } = await setUp(t, undefined, { draftedBy: () => ({ sessionId: "s_drafting0001", proposalPath: latest }) });
  await start();
  const answers = async () => (await view(DRAFT)).document?.desk?.redraft?.answers;
  assert.equal(await answers(), 0);
  await edit({ _tag: "SkipQuestion", id: "q1", skip: true });
  assert.equal(await answers(), 0);
  await edit(answer);
  assert.equal((await view(DRAFT)).document?.desk?.redraft?.edited, false);
  await edit({ _tag: "SetField", field: "conviction", value: "high" });
  assert.equal(await answers(), 1);
  assert.equal((await view(DRAFT)).document?.desk?.redraft?.edited, true);
  const given = answersIn(onDisk(DRAFT));
  latest = arrives(NEXT, redrafted().replace("question: Is 13.8% enough?", "question: Is the ROTCE enough?"), { previous: PROPOSAL, answers: given });
  assert.equal(latest, NEXT);
  const text = onDisk(NEXT);
  assert.deepEqual(readThesis(text)?.questions.map((q) => [q.id, q.question.text, q.status, q.answer?.text]), [["q1", "Is the ROTCE enough?", "open", undefined], ["q2", "Is 13.8% enough?", "answered", "No: I want 15%"]]);
  assert.deepEqual(readThesis(text)?.problems, []);
  await edit({ _tag: "SetAnswer", id: "q1", answer: "Yes" });
  assert.equal(await answers(), 1);
});
