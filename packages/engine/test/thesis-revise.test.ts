import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { type TestContext, test } from "node:test";
import * as Effect from "effect/Effect";
import * as Stream from "effect/Stream";
import { type NoteHistory, signedVersionPath, THESIS_PATH } from "@capinaut/contracts";
import { makeSignatures } from "../src/signatures.ts";
import { openStore } from "../src/store.ts";
import { readThesis } from "../src/thesis-file.ts";
import { proposalText, thesisCalcs, thesisText } from "./thesis-fixture.ts";
import { DRAFT, PROPOSAL, setUp } from "./thesis-workspace.ts";

// The next version of a signed Thesis (docs/ui/slice-3.md#6-revise-it): its draft, the versions before it with what they
// cite, and the History of them all.

const V1 = signedVersionPath(THESIS_PATH, 1);
const first = proposalText().replace("against_version: 1\n", "");

const revising = async (t: TestContext, files: Record<string, string> = { [PROPOSAL]: first }) => {
  const made = await setUp(t, files);
  const { workspace, health, stamp, run } = made;
  const document = async (path?: string) => (await made.view(path)).document;
  const one = async <A>(stream: Stream.Stream<{ readonly value: A }, unknown>) => (await run(stream.pipe(Stream.take(1), Stream.runCollect, Effect.orDie)))[0]!.value;
  return {
    ...made, document,
    sign: async (path: string) => {
      await health.idle();
      const check = (await document(path === THESIS_PATH ? undefined : path))!.sign!;
      return run(workspace.signing.sign({ dossierId: "EXB", path, seen: check.seen, withProblems: check.problems.length, signer: "Niki" }, stamp()));
    },
    revise: () => run(made.workspace.drafts.start({ dossierId: "EXB", from: { _tag: "Signed", path: THESIS_PATH } }, stamp())),
    history: (path: string): Promise<NoteHistory> => one(workspace.watchHistory("EXB", path)),
    versionAt: (path: string, id: string) => one(workspace.watchVersion("EXB", path, id)),
    writes: (path: string, text: string) => {
      writeFileSync(made.at(path), text);
      made.research.sync();
    },
  };
};

test("Edit as v2 makes a draft that says what v1 says, and v1 stays live until v2 is signed", async (t) => {
  const { start, sign, revise, edit, document, view, onDisk, workspace, run, stamp, reason } = await revising(t);
  assert.equal(await reason(workspace.drafts.start({ dossierId: "EXB", from: { _tag: "Signed", path: THESIS_PATH } }, stamp())), "notOpen");
  await start();
  await sign(DRAFT);
  const v1 = onDisk(THESIS_PATH);
  const live = async () => (await run(workspace.watchDossier("EXB").pipe(Stream.take(1), Stream.runCollect)))[0]!.value.theses[0];
  assert.deepEqual([(await live())?.live?.version, (await live())?.draft], [1, undefined]);

  assert.deepEqual(await revise(), { path: DRAFT });
  assert.deepEqual(await revise(), { path: DRAFT });
  const draft = readThesis(onDisk(DRAFT))!;
  assert.deepEqual([draft.kind, draft.againstVersion, draft.fromProposal, draft.signed, draft.version, draft.citationsAtSigning], ["thesis-draft", 1, undefined, false, undefined, undefined]);
  const desk = async () => (await document(DRAFT))!.desk!;
  const states = new Set((await desk()).items.filter((i) => i.kind !== "question" && !i.empty).map((i) => i.state));
  assert.deepEqual([[...states], (await desk()).revises], [["signed"], { version: 1, changed: 0 }]);
  assert.equal((await live())?.draft, DRAFT);

  await edit({ _tag: "SetField", field: "verdict", value: "hold" });
  await edit({ _tag: "RemoveItem", list: "pillars", id: "p2" });
  const after = await desk();
  assert.deepEqual([after.items.find((i) => i.kind === "verdict")?.state, after.revises], ["edited", { version: 1, changed: 2 }]);
  // v1 is what's signed meanwhile.
  assert.deepEqual([(await live())?.live?.verdict, (await document())?.thesis.version, onDisk(THESIS_PATH)], ["buy", 1, v1]);

  assert.deepEqual(await sign(DRAFT), { path: THESIS_PATH, version: 2 });
  assert.deepEqual([(await live())?.live?.verdict, (await live())?.live?.version, (await live())?.draft], ["hold", 2, undefined]);
  assert.deepEqual((await view()).versions.map((v) => [v.version, v.path, v.verdict]), [[2, THESIS_PATH, "hold"], [1, V1, "buy"]]);
});

test("an earlier version opens as it was signed, with what it cites as it was then", async (t) => {
  const { start, sign, revise, edit, document, versionAt, writes, onDisk, workspace, run, health } = await revising(t);
  await start();
  await sign(DRAFT);
  const v1 = onDisk(THESIS_PATH);
  await revise();
  await edit({ _tag: "SetField", field: "verdict", value: "hold" });
  writes("calcs/thesis.md", thesisCalcs.replace("| c6 | ROTCE | i1 * 1 | 13.8 | % | 13.8 |", "| c6 | ROTCE | i1 * 1 | 11.1 | % | 11.1 |"));
  await sign(DRAFT);
  await health.idle();

  // Whatever its file in history/ says now.
  writes(V1, v1.replace("verdict: buy", "verdict: sell"));
  const earlier = (await document(V1))!;
  assert.deepEqual([earlier.text, earlier.thesis.verdict, earlier.earlier, earlier.sign, earlier.desk], [v1, "buy", { version: 1, kept: true }, undefined, undefined]);
  // v2's calc changed under it, and v1's marks say what they did when it was signed.
  const health6 = (doc: typeof earlier) => doc.citations.find((c) => c.id === "c6")?.health?.state;
  assert.equal(health6(earlier), "verified");
  assert.notEqual(health6((await document())!), "verified");

  const read = (path: string, citationId: string, asSigned?: string) => run(workspace.readCitation({ dossierId: "EXB", path, citationId, asSigned }));
  const calcOf = (view: Awaited<ReturnType<typeof read>>) => (view._tag === "Calc" ? [view.calc.result, view.calc.version] : [view._tag]);
  const [was, is] = [await read(V1, "c6", V1), await read(THESIS_PATH, "c6")];
  assert.deepEqual([calcOf(was)[0], calcOf(is)], ["13.8", ["11.1", undefined]]);
  // The calc file's History has that version, with its row in it.
  const { version } = was._tag === "Calc" ? was.calc : {};
  const then = await versionAt("calcs/thesis.md", version!);
  assert.equal(then.text, thesisCalcs);
  // So does a row opened from it, and a source of one that's the same still.
  assert.equal(calcOf(await read("calcs/thesis.md", "#c6", V1))[0], "13.8");
  assert.equal((await read("calcs/thesis.md", "s1", V1))._tag, "Document");
  assert.equal(calcOf(await read(V1, "c9", V1))[0], "17.31");
});

test("a version signed by hand is read from its file, and what it cites as it is now", async (t) => {
  const { sign, document, view } = await revising(t, { [PROPOSAL]: proposalText().replace("against_version: 1", "against_version: 2"), [THESIS_PATH]: thesisText });
  await sign(PROPOSAL);
  const two = signedVersionPath(THESIS_PATH, 2);
  assert.deepEqual([(await document(two))?.earlier, (await document(two))?.text], [{ version: 2, kept: false }, thesisText]);
  assert.deepEqual((await view()).versions.map((v) => v.version), [3, 2]);
  assert.equal(await document(signedVersionPath(THESIS_PATH, 1)), undefined);
});

test("History has each signed version, with the draft's edits between them", async (t) => {
  const { start, sign, revise, edit, history, versionAt, writes, onDisk, workspace, run, stamp } = await revising(t);
  const lines = async (path: string) => (await history(path)).versions.map((v) => [v.kind, v.author._tag, v.path ?? path, v.signed?.version]);
  await start();
  await edit({ _tag: "SetField", field: "conviction", value: "medium" });
  await sign(DRAFT);
  const one = await lines(THESIS_PATH);
  assert.deepEqual(one, [["signed", "Analyst", THESIS_PATH, 1], ["edited", "Analyst", DRAFT, undefined], ["created", "Agent", DRAFT, undefined]]);
  await revise();
  await run(workspace.drafts.discard({ dossierId: "EXB", path: DRAFT }, stamp()));
  await revise();
  assert.deepEqual((await lines(THESIS_PATH)).slice(0, 3), [["created", "Analyst", DRAFT, 1], ["deleted", "Analyst", DRAFT, undefined], ["created", "Analyst", DRAFT, 1]]);
  await edit({ _tag: "SetField", field: "verdict", value: "hold" });
  // From the desk, the draft is now; from the page, v1 is.
  const atDesk = await history(DRAFT);
  assert.deepEqual(atDesk.versions.map((v) => v.id), (await history(THESIS_PATH)).versions.map((v) => v.id));
  assert.deepEqual([atDesk.now, (await history(THESIS_PATH)).now, atDesk.restorable, (await history(THESIS_PATH)).restorable], [atDesk.versions[0]?.id, "signed-v1", true, false]);
  // Times are kept to the second: a draft isn't discarded and its next one signed within one.
  await new Promise((resolve) => setTimeout(resolve, 1100));
  await sign(DRAFT);
  const two = await lines(THESIS_PATH);
  assert.deepEqual(two.slice(-3), one);
  assert.deepEqual([two[0], two.at(-4)], [["signed", "Analyst", THESIS_PATH, 2], ["created", "Analyst", DRAFT, 1]]);
  // Only the one they discarded: what signing took away isn't a step of its own.
  assert.equal(two.filter(([kind]) => kind === "deleted" || kind === "putBack").length, 1);

  // A sitting opens from the signed page too, as it was.
  const sitting = (await history(THESIS_PATH)).versions.find((v) => v.path === DRAFT && v.signed?.version === 1)!;
  const then = await versionAt(THESIS_PATH, sitting.id);
  assert.equal(then.thesis?.againstVersion, 1);

  // What's changed outside Sign is among them, and putting it back.
  writes(THESIS_PATH, onDisk(THESIS_PATH).replace("verdict: hold", "verdict: sell"));
  assert.deepEqual((await lines(THESIS_PATH))[0], ["edited", "Disk", THESIS_PATH, undefined]);
  await run(workspace.signing.restore({ dossierId: "EXB", path: THESIS_PATH }, stamp()));
  assert.deepEqual((await lines(THESIS_PATH))[0], ["restored", "Analyst", THESIS_PATH, 2]);
  assert.equal((await history(THESIS_PATH)).now, "signed-v2");
});

test("a file a signed version rests on keeps the version it was in its History, after a restart too", async (t) => {
  const { start, sign, writes, store, dataDir, research } = await revising(t);
  await start();
  await sign(DRAFT);
  const before = store.fileVersions("EXB", "calcs/thesis.md").length;
  // Two changes on disk right after each other are one version; what was signed isn't in it.
  for (const result of ["11.1", "11.2"]) writes("calcs/thesis.md", thesisCalcs.replaceAll("13.8", result));
  const kept = (s: typeof store) => s.fileVersions("EXB", "calcs/thesis.md").map((v) => s.versionDiff("EXB", "calcs/thesis.md", v.id)?.text);
  assert.ok(kept(store).includes(thesisCalcs));
  assert.ok(kept(store).length > before);
  await store.flush();
  const again = await openStore(dataDir);
  t.after(() => again.close());
  makeSignatures({ dataDir, files: research, store: again });
  assert.deepEqual(kept(again), kept(store));
});
