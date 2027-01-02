import assert from "node:assert/strict";
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { type TestContext, test } from "node:test";
import { type SignCheck, THESIS_PATH } from "@capinaut/contracts";
import type { DocumentReader } from "../src/citation-check.ts";
import { makeResearchFiles, type ResearchFiles } from "../src/research-files.ts";
import { makeSignatures } from "../src/signatures.ts";
import { openStore } from "../src/store.ts";
import { readThesis } from "../src/thesis-file.ts";
import { incomplete, proseCall } from "../src/thesis-sign.ts";
import { tempDir } from "../../gateway/test/temp-dir.ts";
import { proposalText, thesisText } from "./thesis-fixture.ts";
import { DRAFT, PROPOSAL, reader, setUp } from "./thesis-workspace.ts";

// Sign (docs/ui/slice-3.md#5-sign), through the workspace to the files on disk, and with the Host stopped on the way.

/** As proposed, with nothing signed before it, and a figure its source doesn't have. */
const proposed = proposalText().replace("against_version: 1\n", "").replace("33,784[^s3]", "55,555[^s3]");
const other = proposed.replace(/mandates\/banks-quality\.md/, "mandates/growth.md");

const signing = async (t: TestContext, files: Record<string, string> = { [PROPOSAL]: proposed }, options: Parameters<typeof setUp>[2] = {}, documents?: DocumentReader) => {
  const made = await setUp(t, files, options, documents);
  await made.health.idle();
  const view = (path: string) => made.view(path === THESIS_PATH ? undefined : path);
  const sign = async (path: string, input: Partial<{ seen: string; withProblems: number; signer: string }> = {}) => {
    const check = (await view(path)).document?.sign;
    return made.workspace.signing.sign({ dossierId: "EXB", path, seen: check?.seen ?? "", withProblems: check?.problems.length ?? 0, signer: "Niki", ...input }, made.stamp());
  };
  return {
    ...made,
    check: async (path: string): Promise<SignCheck> => {
      await made.health.idle();
      return (await view(path)).document!.sign!;
    },
    sign: async (path: string, input = {}) => {
      await made.health.idle();
      return made.run(await sign(path, input));
    },
    refused: async (path: string, input = {}) => made.reason(await sign(path, input)),
    /** As the analyst's own editor does. */
    writes: (path: string, text: string) => {
      writeFileSync(made.at(path), text);
      made.research.sync();
    },
    there: (path: string) => existsSync(made.at(path)),
  };
};

test("signing a draft writes the signed file, accepts its proposal and removes the draft", async (t) => {
  const { start, check, sign, onDisk, there, store, signatures, view, marksFile, mark, researchFolder } = await signing(t);
  await start();
  await mark(DRAFT, "verdict");
  const before = await check(DRAFT);
  assert.deepEqual([before.version, before.missing, before.checking, before.cannotCheck, before.warnings, before.signer], [1, [], false, 1, [], { name: "Niki", set: false }]);
  assert.deepEqual(before.problems.map((p) => [p.citationId, p.state]), [["s3", "broken"]]);
  assert.deepEqual(await sign(DRAFT, { signer: " Niki  Vasilev " }), { path: THESIS_PATH, version: 1 });

  const text = onDisk(THESIS_PATH);
  const fields = readThesis(text)!;
  assert.deepEqual([fields.signed, fields.version, fields.problems, fields.citationsAtSigning], [true, 1, [], { broken: 1, toCheck: 0, unreachable: 0, cannotCheck: 1 }]);
  assert.match(text, /\nsigned_by: "Niki Vasilev"\nsigned_at: "\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ"\ncitations_at_signing: \{ broken: 1, to_check: 0, unreachable: 0, cannot_check: 1 \}\n/);
  assert.match(text, /\nstatus: signed .*\nversion: 1\n|\nstatus: signed\nversion: 1\n/);
  assert.ok(text.includes(`based_on:\n  - notes/2026-12-08-capital.md\n  - "${PROPOSAL}"\n`));
  assert.doesNotMatch(text, /suggested|from_proposal|written_by/);
  assert.equal(readFileSync(join(researchFolder, "capinaut.yaml"), "utf8"), 'format: capinaut-research-folder/0\nanalyst: "Niki Vasilev"\n');
  assert.equal(onDisk(PROPOSAL), proposed.replace("status: proposed", "status: accepted"));
  assert.deepEqual([there(DRAFT), store.fileText("EXB", DRAFT), there("history")], [false, undefined, false]);
  assert.equal(readFileSync(marksFile, "utf8").trim(), "{}");

  // The page has it at once, with the checks made for the draft, and it isn't to be signed.
  const { document, drafts, proposals } = await view();
  assert.deepEqual([document?.path, document?.health.broken, document?.sign, document?.changedSinceSigning, drafts, proposals], [THESIS_PATH, 1, undefined, undefined, [], []]);
  const [signature] = signatures.of("EXB", THESIS_PATH);
  assert.deepEqual([signature?.version, signature?.text], [1, text]);
  assert.deepEqual(Object.keys(signature!.restsOn).sort(), ["dossiers/EXB/calcs/thesis.md", `dossiers/EXB/${PROPOSAL}`, "mandates/banks-quality.md"]);
});

test("the version before goes to history as it was signed, and the draft says what it's against", async (t) => {
  const { start, check, sign, onDisk, writes, arrives } = await signing(t);
  await start();
  await sign(DRAFT);
  const v1 = onDisk(THESIS_PATH);
  writes(THESIS_PATH, v1.replace("verdict: buy", "verdict: sell"));
  arrives("proposals/2027-01-02-b.md", proposalText());
  // Straight from the proposal, without a draft.
  const before = await check("proposals/2027-01-02-b.md");
  assert.deepEqual([before.version, before.signer], [2, { name: "Niki", set: true }]);
  assert.deepEqual(before.warnings, [{ _tag: "SignedFileChanged", version: 1 }]);
  assert.deepEqual(await sign("proposals/2027-01-02-b.md", { signer: undefined }), { path: THESIS_PATH, version: 2 });
  assert.equal(onDisk("history/thesis-v1.md"), v1);
  assert.equal(readThesis(onDisk(THESIS_PATH))?.version, 2);
  assert.match(onDisk("proposals/2027-01-02-b.md"), /\nstatus: accepted\n/);
  // One drafted before v2 was signed can be signed still, with a warning.
  arrives("proposals/2027-01-03-c.md", proposalText());
  assert.deepEqual((await check("proposals/2027-01-03-c.md")).warnings, [{ _tag: "SignedSince", version: 2, against: 1 }]);
});

test("a Thesis signed by hand is the version before, and one that isn't signed is only replaced", async (t) => {
  const { check, sign, onDisk } = await signing(t, { [PROPOSAL]: proposed.replace("status: proposed\n", "status: proposed\nagainst_version: 2\n"), [THESIS_PATH]: thesisText });
  assert.deepEqual([(await check(PROPOSAL)).version, (await check(PROPOSAL)).warnings], [3, []]);
  await sign(PROPOSAL);
  assert.equal(onDisk("history/thesis-v2.md"), thesisText);

  const unsigned = await signing(t, { [PROPOSAL]: proposed, [THESIS_PATH]: "# Notes of mine\n" });
  assert.deepEqual((await unsigned.check(PROPOSAL)).warnings, [{ _tag: "UnsignedFileReplaced" }]);
  assert.deepEqual(await unsigned.sign(PROPOSAL), { path: THESIS_PATH, version: 1 });
  assert.equal(unsigned.there("history"), false);
});

test("it's refused when it isn't what the analyst saw, when they didn't confirm, and when it's incomplete", async (t) => {
  const { start, edit, check, sign, refused, there, stamp, workspace, run, store, writes, onDisk } = await signing(t, { [PROPOSAL]: proposed, "proposals/other.md": other });
  await start();
  const { seen } = await check(DRAFT);
  assert.equal(await refused(DRAFT, { withProblems: 0 }), "unconfirmed");
  assert.equal(await refused(DRAFT, { signer: "  " }), "noSigner");
  await edit({ _tag: "SetField", field: "conviction", value: "high" });
  assert.equal((await check(DRAFT)).seen === seen, false);
  assert.equal(await refused(DRAFT, { seen }), "changed");
  await edit({ _tag: "SetField", field: "verdict", value: "" });
  await edit({ _tag: "RemoveItem", list: "pillars", id: "p2" });
  await edit({ _tag: "SetItem", list: "pillars", id: "p1", field: "text", value: "" });
  assert.deepEqual((await check(DRAFT)).missing, [{ message: "It has no verdict.", key: "verdict" }, { message: "Nothing is written in Pillar p1 yet.", key: "pillar:p1" }]);
  assert.equal(await refused(DRAFT), "incomplete");
  assert.equal(there(THESIS_PATH), false);
  await edit({ _tag: "SetField", field: "verdict", value: "hold" });
  await edit({ _tag: "SetItem", list: "pillars", id: "p1", field: "text", value: "Deposits stay" });
  await edit({ _tag: "SetField", field: "objection", value: "" });
  assert.deepEqual((await check(DRAFT)).warnings, [{ _tag: "NoObjection" }]);
  // A retry after the Host has forgotten the request finds the version it signed.
  const again = stamp();
  const input = { dossierId: "EXB", path: DRAFT, seen: (await check(DRAFT)).seen, withProblems: 1, signer: "Niki" };
  assert.deepEqual(await run(workspace.signing.sign(input, again)), await run(workspace.signing.sign(input, again)));
  assert.equal(await refused(DRAFT), "notOpen");
  assert.doesNotMatch(store.fileText("EXB", THESIS_PATH)!, /objection/);
  // Another Mandate's is signed beside it, unless a file by its name is a Thesis for a third.
  assert.deepEqual([(await check("proposals/other.md")).file, (await check("proposals/other.md")).otherMandate], ["thesis-growth.md", undefined]);
  writes("thesis-growth.md", onDisk(THESIS_PATH).replace("mandates/banks-quality.md", "mandates/income.md"));
  assert.deepEqual((await check("proposals/other.md")).otherMandate, { path: "mandates/income.md", name: "income" });
  assert.equal(await refused("proposals/other.md"), "otherMandate");
});

test("a draft waits for its citations to be checked", async (t) => {
  let asked = Promise.withResolvers<void>();
  let answers = Promise.resolve();
  const slow: DocumentReader = { read: async (...args) => {
    asked.resolve();
    await answers;
    return reader.read(...args);
  } };
  const { start, edit, view, refused, sign, health } = await signing(t, undefined, {}, slow);
  await start();
  await health.idle();
  const held = Promise.withResolvers<void>();
  answers = held.promise;
  asked = Promise.withResolvers<void>();
  await edit({ _tag: "SetField", field: "conviction", value: "high" });
  const check = async () => (await view(DRAFT)).document?.sign;
  assert.equal((await check())?.checking, true);
  assert.equal(await refused(DRAFT), "checking");
  // While it's being checked, too, and what the check before said still holds.
  await asked.promise;
  assert.deepEqual([(await check())?.checking, (await check())?.problems.map((p) => p.state)], [true, ["broken"]]);
  assert.equal(await refused(DRAFT), "checking");
  held.resolve();
  assert.equal((await sign(DRAFT)).version, 1);
});

test("a change outside Sign is noticed, signed as the next version, or put back", async (t) => {
  const { start, check, sign, onDisk, writes, view, workspace, run, reason, stamp, at, research } = await signing(t);
  await start();
  await sign(DRAFT);
  const v1 = onDisk(THESIS_PATH);
  const restore = () => workspace.signing.restore({ dossierId: "EXB", path: THESIS_PATH }, stamp());
  const edited = v1.replace("verdict: buy", "verdict: hold");
  writes(THESIS_PATH, edited);
  const changed = (await view()).document!;
  assert.deepEqual([changed.changedSinceSigning, changed.sign?.version, changed.thesis.verdict, changed.sign?.warnings], [{ version: 1 }, 2, "hold", []]);
  await run(restore());
  assert.equal(onDisk(THESIS_PATH), v1);
  assert.equal((await view()).document?.changedSinceSigning, undefined);
  // Nothing to do, and nothing it would have been.
  await run(restore());
  assert.equal(await reason(workspace.signing.restore({ dossierId: "EXB", path: DRAFT }, stamp())), "notOpen");

  writes(THESIS_PATH, edited);
  await check(THESIS_PATH);
  assert.deepEqual(await sign(THESIS_PATH), { path: THESIS_PATH, version: 2 });
  assert.equal(onDisk("history/thesis-v1.md"), v1);
  assert.deepEqual([readThesis(onDisk(THESIS_PATH))?.verdict, readThesis(onDisk(THESIS_PATH))?.version], ["hold", 2]);

  // Deleted, it comes back the same way.
  rmSync(at(THESIS_PATH));
  research.sync();
  await run(restore());
  assert.equal(readThesis(onDisk(THESIS_PATH))?.version, 2);
});

test("a file that can't be written leaves everything as it was", async (t) => {
  const made = await signing(t);
  await made.start();
  for (const at of [1, 2, 3]) {
    let n = 0;
    const files: ResearchFiles = { ...made.research, set: (...args) => {
      // Once: undoing it works.
      if (++n === at) throw new Error("no space left");
      made.research.set(...args);
    } };
    const signatures = makeSignatures({ dataDir: made.dataDir, files, store: made.store });
    const change = (path: string, before: string | undefined, after: string | undefined) => ({ path, before, after });
    const [proposal, draft] = [made.onDisk(PROPOSAL), made.onDisk(DRAFT)];
    assert.throws(() => signatures.write({
      dossierId: "EXB", path: THESIS_PATH, author: { _tag: "Analyst", device: "dev-1" },
      changes: [change(THESIS_PATH, undefined, thesisText), change(PROPOSAL, proposal, proposal.replace("status: proposed", "status: accepted")), change(DRAFT, draft, undefined)],
      signature: { version: 1, signedAt: "2027-01-02T00:00:00Z", device: "dev-1", text: thesisText, restsOn: {} },
    }), /no space/);
    assert.deepEqual([made.there(THESIS_PATH), made.onDisk(PROPOSAL), made.onDisk(DRAFT), signatures.of("EXB", THESIS_PATH)], [false, proposal, draft, []]);
    assert.equal(existsSync(join(made.dataDir, "signing.json")), false);
  }
});

/** The research folder's files, by path. */
const filesIn = (folder: string) =>
  Object.fromEntries(readdirSync(folder, { recursive: true, withFileTypes: true }).filter((e) => e.isFile() && !e.name.endsWith(".capinaut-write")).map((e) => [join(e.parentPath, e.name).slice(folder.length + 1), readFileSync(join(e.parentPath, e.name), "utf8")]).sort());

test("a Host that stops anywhere in it finishes signing at its next start, or undoes it", async (t) => {
  // v1 signed by hand, so there's a history file to write too. What's on disk is copied before and after each write.
  const copies: Array<{ dataDir: string; researchFolder: string }> = [];
  const made = await setUp(t, { [PROPOSAL]: proposed, [THESIS_PATH]: thesisText });
  await made.health.idle();
  await made.start();
  await made.store.flush();
  const copy = () => {
    const to = { dataDir: tempDir("capinaut-stop-"), researchFolder: tempDir("capinaut-stop-") };
    cpSync(made.dataDir, to.dataDir, { recursive: true });
    cpSync(made.researchFolder, to.researchFolder, { recursive: true });
    copies.push(to);
  };
  const files: ResearchFiles = { ...made.research, set: (...args) => {
    copy();
    made.research.set(...args);
    copy();
  } };
  const signatures = makeSignatures({ dataDir: made.dataDir, files, store: made.store });
  const before = filesIn(made.researchFolder);
  const draft = made.onDisk(DRAFT);
  const signed = draft.replace("kind: thesis-draft", "kind: thesis").replace("status: draft", "status: signed\nversion: 3");
  const accepted = proposed.replace("status: proposed", "status: accepted");
  signatures.write({
    dossierId: "EXB", path: THESIS_PATH, author: { _tag: "Analyst", device: "dev-1" },
    changes: [
      { path: THESIS_PATH, before: thesisText, after: signed }, { path: "history/thesis-v2.md", after: thesisText },
      { path: PROPOSAL, before: made.research.read("EXB", PROPOSAL), after: accepted }, { path: DRAFT, before: draft },
    ],
    signature: { version: 3, signedAt: "2027-01-02T00:00:00Z", device: "dev-1", text: signed, restsOn: {} },
  });
  copy();
  const after = filesIn(made.researchFolder);
  assert.equal(copies.length, 9);
  assert.equal(after["dossiers/EXB/history/thesis-v2.md"], thesisText);

  const startAgain = async ({ dataDir, researchFolder }: (typeof copies)[number]) => {
    const store = await openStore(dataDir);
    const research = makeResearchFiles({ researchFolder, store, attribute: () => ({ _tag: "Disk" }), stateFile: join(dataDir, "disk.json") });
    const signatures = makeSignatures({ dataDir, files: research, store });
    await signatures.ready();
    research.sync();
    research.flush();
    const author = store.fileVersions("EXB", THESIS_PATH).at(-1)?.author._tag;
    const inStore = Object.fromEntries([THESIS_PATH, "history/thesis-v2.md", PROPOSAL, DRAFT].map((p) => [p, store.fileText("EXB", p)]));
    research.close();
    await store.close();
    assert.equal(existsSync(join(dataDir, "signing.json")), false);
    return { signatures: signatures.of("EXB", THESIS_PATH), author, inStore };
  };
  for (const [i, at] of copies.entries()) {
    // Changed since, by the analyst while the Host was stopped: then it can't be finished.
    const touched = { dataDir: `${at.dataDir}-b`, researchFolder: `${at.researchFolder}-b` };
    cpSync(at.dataDir, touched.dataDir, { recursive: true });
    cpSync(at.researchFolder, touched.researchFolder, { recursive: true });
    t.after(() => [touched.dataDir, touched.researchFolder].forEach((d) => rmSync(d, { recursive: true, force: true })));

    const finished = await startAgain(at);
    assert.deepEqual(filesIn(at.researchFolder), after, `copy ${i}`);
    assert.deepEqual([finished.signatures.length, finished.author, finished.inStore], [1, "Analyst", { [THESIS_PATH]: signed, "history/thesis-v2.md": thesisText, [PROPOSAL]: accepted, [DRAFT]: undefined }], `copy ${i}`);

    if (i === copies.length - 1) continue;
    const proposal = join(touched.researchFolder, "dossiers/EXB", PROPOSAL);
    writeFileSync(proposal, `${readFileSync(proposal, "utf8")}\nMine.\n`);
    const undone = await startAgain(touched);
    assert.deepEqual([undone.signatures, filesIn(touched.researchFolder)[`dossiers/EXB/${PROPOSAL}`]?.endsWith("\nMine.\n")], [[], true], `copy ${i}`);
    const { [`dossiers/EXB/${PROPOSAL}`]: _, ...rest } = filesIn(touched.researchFolder);
    const { [`dossiers/EXB/${PROPOSAL}`]: __, ...was } = before;
    assert.deepEqual(rest, was, `copy ${i}`);
  }
});

test("what a Thesis lacks is said in plain words", () => {
  const messages = (text: string) => incomplete(text).map((m) => m.message);
  const draft = proposed.replace("thesis-proposal", "thesis-draft");
  assert.deepEqual(messages(draft), []);
  assert.deepEqual(messages(draft.replace(/fair_value: \{.*\}/, "fair_value: null")), []);
  assert.deepEqual(messages(draft.replace('high: "17.31"', 'high: ""')), ["Its fair value has no high end."]);
  assert.deepEqual(messages("---\nkind: thesis-draft\nstatus: draft\n---\n"), [
    "It has no Mandate.", "It has no verdict.", "It has no valuation: a fair value, or that there is none.", "It has no Pillar.", "It has no Kill criterion.",
  ]);
  assert.match(messages("---\nkind: thesis-draft\nverdict: [\n---\n")[0]!, /can’t be read/);
});

test("the prose's verdict is only taken from where it's plainly stated", () => {
  const call = (body: string) => proseCall(`---\nkind: thesis\n---\n\n# Example\n\n${body}\n`);
  assert.deepEqual(call("**BUY, low conviction.** The shares are cheap."), { verdict: "buy", conviction: "low" });
  assert.deepEqual(call("**HOLD. Conviction: low.** At this price"), { verdict: "hold", conviction: "low" });
  assert.deepEqual(call("**AVOID, medium conviction.** It"), { verdict: "avoid", conviction: "medium" });
  assert.deepEqual(call("## Verdict\n**Strong buy**[^s1]"), { verdict: "strong-buy" });
  assert.deepEqual(call("Verdict: Hold with high conviction. I'd buy lower."), { verdict: "hold", conviction: "high" });
  assert.deepEqual(call("**Verdict:** Trim"), { verdict: "trim" });
  assert.deepEqual(call("**HOLD, low-to-medium conviction.**"), { verdict: "hold" });
  for (const body of [
    "**Why Avoid.** It", "**Buy, hold or sell?** It depends", "**Sell-side views.** They", "**Hold on to deposits.** The", "**Buy if it falls below 10.**", "- **BUY** the dip", "| **SELL** | x |",
    "> **Avoid.** Said an analyst", "The verdict is to buy.", "**Was Buy.** Now", "## What would change the verdict\n\n**Sell.** If CET1 falls", "## Earlier verdicts\n\nVerdict: Buy",
  ]) assert.equal(call(body), undefined, body);
});
