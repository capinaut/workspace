import assert from "node:assert/strict";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { type TestContext, test } from "node:test";
import * as Effect from "effect/Effect";
import * as Stream from "effect/Stream";
import { THESIS_PATH } from "@capinaut/contracts";
import { readThesis } from "../src/thesis-file.ts";
import { proposalText, thesisText } from "./thesis-fixture.ts";
import { DRAFT, PROPOSAL, setUp } from "./thesis-workspace.ts";

// A Thesis for each of a Dossier's Mandates (docs/ui/slice-3.md#7-several-mandates), through the workspace to the files on disk.

const BANKS = "mandates/banks-quality.md";
const GROWTH = "mandates/growth.md";
const first = proposalText().replace("against_version: 1\n", "");
const GROWTH_PROPOSAL = "proposals/2026-12-28-thesis-proposal-growth.md";
const GROWTH_DRAFT = "drafts/thesis-growth.md";
const GROWTH_THESIS = "thesis-growth.md";
const dossierMd = (mandates: ReadonlyArray<string>) => `---\nkind: dossier\nid: EXB # as it trades\nmandates:\n${mandates.map((m) => `  - ${m}\n`).join("")}---\n\nWhat the company does.\n`;

const both = async (t: TestContext, files: Record<string, string> = {}) => {
  const made = await setUp(t, { [PROPOSAL]: first, [GROWTH_PROPOSAL]: first.replace(BANKS, GROWTH), ...files });
  const { workspace, health, stamp, run } = made;
  const one = async <A>(stream: Stream.Stream<{ readonly value: A }, unknown>) => (await run(stream.pipe(Stream.take(1), Stream.runCollect, Effect.orDie)))[0]!.value;
  return {
    ...made, one,
    draft: (path: string) => run(workspace.drafts.start({ dossierId: "EXB", from: { _tag: "Proposal", path } }, stamp())),
    sign: async (path: string, by = stamp()) => {
      await health.idle();
      const check = (await made.view(path)).document!.sign!;
      return run(workspace.signing.sign({ dossierId: "EXB", path, seen: check.seen, withProblems: check.problems.length, signer: "Niki" }, by));
    },
    theses: async () => (await one(workspace.watchDossier("EXB"))).theses,
    listed: () => /mandates:\n((?: +- .*\n)*)/.exec(readFileSync(made.at("dossier.md"), "utf8"))?.[1]?.match(/mandates\/[\w.-]+/g) ?? [],
  };
};

test("two Mandates are drafted at once and signed beside each other, each with its own file, versions and History", async (t) => {
  const { draft, sign, theses, view, onDisk, at, one, workspace, run, stamp, listed } = await both(t);
  assert.deepEqual(await draft(PROPOSAL), { path: DRAFT });
  assert.deepEqual(await draft(GROWTH_PROPOSAL), { path: GROWTH_DRAFT });
  assert.deepEqual(listed(), [BANKS, GROWTH]);
  assert.deepEqual((await theses()).map(({ file, mandate, live, draft: own }) => [file, mandate?.path, live, own]), [[THESIS_PATH, BANKS, undefined, DRAFT], [GROWTH_THESIS, GROWTH, undefined, GROWTH_DRAFT]]);

  assert.deepEqual(await sign(DRAFT), { path: THESIS_PATH, version: 1 });
  const banks = onDisk(THESIS_PATH);
  const request = stamp();
  assert.deepEqual(await sign(GROWTH_DRAFT, request), { path: GROWTH_THESIS, version: 1 });
  // A retry after the Host forgot the request finds the one it signed.
  assert.deepEqual(await run(workspace.signing.sign({ dossierId: "EXB", path: GROWTH_DRAFT, seen: "", withProblems: 0 }, request)), { path: GROWTH_THESIS, version: 1 });
  const growth = onDisk(GROWTH_THESIS);
  assert.deepEqual([readThesis(growth)?.mandatePath, readThesis(growth)?.signed], [GROWTH, true]);

  // The next version of one leaves the other as it is.
  await run(workspace.drafts.start({ dossierId: "EXB", from: { _tag: "Signed", path: GROWTH_THESIS } }, stamp()));
  await run(workspace.drafts.edit({ dossierId: "EXB", path: GROWTH_DRAFT, edit: { _tag: "SetField", field: "verdict", value: "hold" } }, stamp()));
  assert.deepEqual((await view(GROWTH_DRAFT)).document?.desk?.revises, { version: 1, changed: 1 });
  assert.deepEqual(await sign(GROWTH_DRAFT), { path: GROWTH_THESIS, version: 2 });
  assert.equal(onDisk(THESIS_PATH), banks);
  assert.equal(onDisk("history/thesis-growth-v1.md"), growth);
  assert.equal(existsSync(at("history/thesis-v1.md")), false);
  assert.deepEqual((await theses()).map(({ live }) => [live?.verdict, live?.version]), [["buy", 1], ["hold", 2]]);

  const ofGrowth = await view(GROWTH_THESIS);
  assert.deepEqual([ofGrowth.file, ofGrowth.document?.path, ofGrowth.versions.map((v) => v.path)], [GROWTH_THESIS, GROWTH_THESIS, [GROWTH_THESIS, "history/thesis-growth-v1.md"]]);
  const earlier = await view("history/thesis-growth-v1.md");
  assert.deepEqual([earlier.file, earlier.document?.earlier, earlier.document?.text], [GROWTH_THESIS, { version: 1, kept: true }, growth]);
  assert.deepEqual((await view(THESIS_PATH)).versions.map((v) => v.version), [1]);
  const milestones = async (path: string) => (await one(workspace.watchHistory("EXB", path))).versions.flatMap((v) => (v.kind === "signed" ? [v.signed?.path] : []));
  assert.deepEqual(await milestones(THESIS_PATH), [THESIS_PATH]);
  assert.deepEqual(await milestones(GROWTH_THESIS), [GROWTH_THESIS, "history/thesis-growth-v1.md"]);
});

test("each Mandate's tab has its own drafts and proposals", async (t) => {
  const { draft, view } = await both(t);
  await draft(PROPOSAL);
  const [banks, growth] = [await view(THESIS_PATH), await view(GROWTH_THESIS)];
  assert.deepEqual([banks.file, banks.drafts.map((d) => d.path), banks.proposals.map((p) => p.path)], [THESIS_PATH, [DRAFT], [PROPOSAL]]);
  assert.deepEqual([growth.file, growth.document, growth.drafts, growth.proposals.map((p) => p.path)], [GROWTH_THESIS, undefined, [], [GROWTH_PROPOSAL]]);
  // A proposal's page is its Mandate's; a Mandate the Dossier doesn't have opens the first.
  assert.deepEqual([(await view(GROWTH_PROPOSAL)).file, (await view("thesis-income.md")).file, (await view()).file], [GROWTH_THESIS, THESIS_PATH, THESIS_PATH]);
});

test("thesis.md is for the Mandate listed first, also when another's is signed before it, and a signed file is never renamed", async (t) => {
  const { sign, theses, research, at, onDisk, run, workspace, stamp } = await both(t, { "dossier.md": dossierMd([BANKS, GROWTH]) });
  assert.deepEqual(await sign(GROWTH_PROPOSAL), { path: GROWTH_THESIS, version: 1 });
  assert.equal(existsSync(at(THESIS_PATH)), false);
  assert.deepEqual(await sign(PROPOSAL), { path: THESIS_PATH, version: 1 });

  writeFileSync(at("dossier.md"), dossierMd([GROWTH, BANKS]));
  research.sync();
  assert.deepEqual((await theses()).map((m) => [m.file, m.mandate?.name]), [[GROWTH_THESIS, "growth"], [THESIS_PATH, "banks-quality"]]);
  await run(workspace.drafts.start({ dossierId: "EXB", from: { _tag: "Signed", path: THESIS_PATH } }, stamp()));
  assert.deepEqual(await sign(DRAFT), { path: THESIS_PATH, version: 2 });
  assert.equal(readThesis(onDisk(THESIS_PATH))?.mandatePath, BANKS);
});

test("a Mandate is added at the end of dossier.md's list, after those with a Thesis, and the rest of the file stays", async (t) => {
  const { theses, at, run, reason, workspace, listed } = await both(t, { [THESIS_PATH]: thesisText, "dossier.md": dossierMd([]).replace("mandates:\n", "") });
  const add = (mandatePath: string) => workspace.addDossierMandate({ dossierId: "EXB", mandatePath });
  await run(add(GROWTH));
  assert.deepEqual(listed(), [BANKS, GROWTH]);
  const text = readFileSync(at("dossier.md"), "utf8");
  assert.match(text, /^---\nkind: dossier\nid: EXB # as it trades\n/);
  assert.match(text, /\nWhat the company does\.\n$/);
  // Again changes nothing.
  await run(add(GROWTH));
  assert.equal(readFileSync(at("dossier.md"), "utf8"), text);
  assert.deepEqual((await theses()).map((m) => [m.file, m.live?.version]), [[THESIS_PATH, 2], [GROWTH_THESIS, undefined]]);

  assert.equal(await reason(add("mandates/none.md")), "MandateNotFound");
  writeFileSync(at("dossier.md"), "No front matter.\n");
  assert.match(await reason(add("mandates/growth.md")), /AddDossierMandateRefused/);
  assert.equal(readFileSync(at("dossier.md"), "utf8"), "No front matter.\n");
});
