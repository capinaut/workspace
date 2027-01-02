import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import type { CiteCandidatesPayload, CitePick } from "@capinaut/contracts";
import { type CheckResult, type DocumentReader, markersIn } from "../src/citation-check.ts";
import type { CitationHealthService, FootnoteResult } from "../src/citation-health.ts";
import { makeCitationFixer } from "../src/citation-fix-service.ts";
import { makeCitePicker } from "../src/cite-picker.ts";
import { analystNameOf, suggestedNameOf } from "../src/analyst-name.ts";
import { openStore, type Store } from "../src/store.ts";
import { makeWorkspace } from "../src/workspace.ts";

// The cite picker (docs/ui/slice-2.md#6-the-cite-picker): the Host's read of
// its candidates, ranked by a figure, and the command adding a picked source's
// footnote to a note, by the naming rules.

const temp = () => mkdtempSync(join(tmpdir(), "capinaut-picker-"));
const agent = { _tag: "Agent", harness: "claude-code", sessionId: "s_bbbbbbbbbb" } as const;
const notePath = "notes/2026-12-08-business-model.md";
const ownCalcs = "calcs/2026-12-08-business-model.md";
const otherCalcs = "calcs/2026-12-08-valuation.md";

const pages: Record<string, Record<number, string>> = {
  d1: { 4: "Total liabilities 2,028,569.", 107: "Bank loans 33,784 and income 617,636." },
  d2: { 1: "Dividend 0.42 per share.", 2: "Deposits 617,636 thousand." },
  d3: { 1: "Nothing to see." },
};
const reader: DocumentReader = {
  read: async (_provider, doc, locator) => {
    const pagesOf = pages[doc];
    if (pagesOf === undefined) return { ok: false, reason: "not-found", message: "unknown" };
    const chosen = locator === undefined ? Object.keys(pagesOf).map(Number) : [Number(locator["page"])];
    return { ok: true, text: chosen.map((p) => `<!-- PAGE:${p} -->\n${pagesOf[p] ?? ""}`).join("\n") };
  },
};

const note = (body: string) => `---\nkind: note\nstatus: draft\n---\n\n# Business model\n\n${body}`;
const calcFile = (owner: string, inputs: ReadonlyArray<string>, calcs: ReadonlyArray<string>, footnotes: ReadonlyArray<string>) =>
  [
    "---",
    "kind: calcs",
    "company: DUH",
    `note: ${owner}`,
    "---",
    "",
    "## Inputs",
    "",
    "| id | input | value | unit | period | source |",
    "|---|---|---:|---|---|---|",
    ...inputs,
    "",
    "## Calculations",
    "",
    "| id | what | formula | result | unit |",
    "|---|---|---|---:|---|",
    ...calcs,
    "",
    ...footnotes,
    "",
  ].join("\n");

type Health = Pick<CheckResult, "state" | "found" | "source">;

/** Stored citation health by hand: each footnote's state, every marker the same. */
const fakeHealth = (store: Store) => {
  const results = new Map<string, Map<string, FootnoteResult>>();
  const service: CitationHealthService = {
    results: (dossierId, p) => {
      const byId = results.get(`${dossierId}/${p}`);
      return byId === undefined ? undefined : { checking: false, byId };
    },
    subscribe: () => () => {},
    startFrom: () => {},
    idle: async () => {},
    close: () => {},
  };
  /** Each footnote's state, every marker the same, or one per marker in order. */
  const set = (p: string, states: Record<string, Health | ReadonlyArray<Health>>) => {
    const text = store.fileText("DUH", p) ?? "";
    const byId = new Map<string, FootnoteResult>();
    const result = (h: Health): CheckResult => ({ ...h, detail: "", checkedAt: "2026-12-08T10:00:00.000Z" });
    for (const [id, given] of Object.entries(states)) {
      const markers = markersIn(text, id);
      const each = Array.isArray(given) ? (given as ReadonlyArray<Health>) : markers.map(() => given as Health);
      const worst = each.find((h) => h.state === "broken") ?? each.find((h) => h.state === "toCheck") ?? each[0] ?? (given as Health);
      byId.set(id, { ...result(worst), markers: markers.map((m, i) => ({ ...result(each[i] ?? worst), key: m.key })) });
    }
    results.set(`DUH/${p}`, byId);
  };
  return { service, set };
};

const setUp = async (options: { readonly body: string; readonly calcs?: Record<string, string>; readonly analyst?: string }) => {
  const store = await openStore(temp());
  const researchFolder = temp();
  const now = () => new Date(Date.UTC(2026, 11, 21, 9, 30));
  store.createDossier({ id: "DUH", name: "DUH", issuerIds: [], listings: [], createdAt: "2026-12-08T09:00:00Z" }, { deviceId: "dev-1" });
  store.writeFile("DUH", notePath, note(options.body), agent, now());
  for (const [p, text] of Object.entries(options.calcs ?? {})) store.writeFile("DUH", p, text, agent, now());
  const health = fakeHealth(store);
  const picker = makeCitePicker({ store, reader, health: health.service, researchFolder, analyst: options.analyst ?? "Niki", now });
  const workspace = await Effect.runPromise(
    makeWorkspace({
      store,
      dataProviders: undefined,
      gatewayConfigPath: "/nowhere/gateway.json",
      researchFolder,
      now,
      health: health.service,
      picker,
      fixer: makeCitationFixer({ store, reader, health: health.service, now, picker }),
    }),
  );
  let request = 0;
  const stamp = () => ({ deviceId: "dev-1", requestId: `r_${String(request++).padStart(16, "0")}` });
  const candidates = (payload: Omit<CiteCandidatesPayload, "dossierId" | "path">) =>
    Effect.runPromise(workspace.citeCandidates({ dossierId: "DUH", path: notePath, ...payload }));
  const add = (pick: CitePick, p = notePath) => Effect.runPromiseExit(workspace.addCitation({ dossierId: "DUH", path: p, pick }, stamp()));
  return { store, workspace, health, researchFolder, candidates, add, stamp };
};

const ok = <A, E>(exit: Exit.Exit<A, E>): A => {
  if (Exit.isSuccess(exit)) return exit.value;
  throw new Error(`Expected success, got ${String(exit.cause)}`);
};

test("the picker ranks the Dossier's recorded sources and calcs by the figure before the cursor, then the rest, verified first", async () => {
  const { store, health, researchFolder, candidates } = await setUp({
    body: [
      "Loans 33,784.[^s1] Liabilities 2,028,569.[^s2] Nothing.[^s3] Price.[^s4] Mine.[^a1]",
      "",
      '[^s1]: provider=ceewire; doc=d1; title="FY2025 report"; page=107; as_of=x',
      '[^s2]: provider=ceewire; doc=d3; title="Press release"; page=1; as_of=x',
      '[^s3]: provider=ceewire; doc=d3; title="Old release"; page=1; as_of=y',
      "[^s4]: provider=ceewire; dataset=prices; as_of=x",
      "[^a1]: analyst=Niki; as_of=2026-12-08",
      "",
    ].join("\n"),
    calcs: {
      [ownCalcs]: calcFile(
        notePath,
        ["| i7 | Deposits | 617,636 | BGN k | 2024 | [^s1] |"],
        ["| c1 | Deposits doubled | i7 * 2 | 1,235,272 | BGN k |"],
        [
          '[^s1]: provider=ceewire; doc=d2; title="H1 report"; page=1; as_of=x',
          // The same source as the note's s1, but with a quote: offered once.
          '[^s2]: provider=ceewire; doc=d1; title="FY2025 report"; page=107; as_of=x; x_quote="Bank loans"',
        ],
      ),
    },
  });
  health.set(notePath, { s1: { state: "verified" }, s2: { state: "toCheck" }, s3: { state: "verified" }, s4: { state: "couldntCheck" } });
  mkdirSync(join(researchFolder, "notes"), { recursive: true });
  writeFileSync(join(researchFolder, "notes", "doverie-dividends.md"), "---\ntitle: Doverie dividends\nupdated: 2026-06-05\n---\n\nText.\n");
  const disk = { _tag: "Disk" } as const;
  store.writeFile("DUH", "field-notes/2026-12-01-call.md", "# Call with the CFO\n\nText.\n", disk);
  store.writeFile("DUH", "field-notes/secret.md", "# Private\n", disk, undefined, { place: "field-notes/private/secret.md" });

  const found = await candidates({ before: "Deposits were 617,636" });
  assert.deepEqual(found.figures, ["617,636"]);
  assert.deepEqual(
    found.candidates.map((c) => [c.group, c.pick, c.contains, c.verified]),
    [
      // At their own locator (or the calc's value) first.
      ["source", { _tag: "Source", path: notePath, citationId: "s1" }, ["617,636"], true],
      ["calc", { _tag: "Calc", path: ownCalcs, id: "i7" }, ["617,636"], false],
      // Elsewhere in their document: the spot goes with the pick.
      ["source", { _tag: "Source", path: ownCalcs, citationId: "s1", spot: { page: 2 } }, ["617,636"], false],
      // The rest, verified first.
      ["source", { _tag: "Source", path: notePath, citationId: "s3" }, [], true],
      ["source", { _tag: "Source", path: notePath, citationId: "s2" }, [], false],
      ["source", { _tag: "Source", path: notePath, citationId: "s4" }, [], false],
      ["calc", { _tag: "Calc", path: ownCalcs, id: "c1" }, [], false],
      ["note", { _tag: "Note", researchPath: "dossiers/DUH/field-notes/2026-12-01-call.md" }, [], false],
      ["note", { _tag: "Note", researchPath: "notes/doverie-dividends.md" }, [], false],
    ],
  );
  const [top, calc] = found.candidates;
  assert.equal(top!.title, "FY2025 report");
  assert.equal(calc!.title, "Deposits");
  assert.deepEqual(
    found.candidates.filter((c) => c.group === "note").map((c) => c.title),
    ["Call with the CFO", "Doverie dividends"],
  );
  assert.deepEqual(found.ownStatement, { analyst: "Niki", asOf: "2026-12-21" });
  await store.close();
});

test("an Analyst note or a Field Note that states the figure ranks with the sources that contain it", async () => {
  const { store, researchFolder, candidates } = await setUp({
    body: 'Loans 33,784.[^s1]\n\n[^s1]: provider=ceewire; doc=d3; title="Press release"; page=1; as_of=x\n',
  });
  mkdirSync(join(researchFolder, "notes"), { recursive: true });
  writeFileSync(join(researchFolder, "notes", "doverie-dividends.md"), "---\ntitle: Doverie dividends\n---\n\nNo deposits here.\n");
  store.writeFile("DUH", "field-notes/2026-12-01-call.md", "# Call with the CFO\n\nDeposits were 617.6 million.\n", { _tag: "Disk" });
  const found = await candidates({ before: "Deposits were 617,636" });
  assert.deepEqual(
    found.candidates.map((c) => [c.group, c.title, c.contains]),
    [
      ["note", "Call with the CFO", ["617,636"]],
      ["source", "Press release", []],
      ["note", "Doverie dividends", []],
    ],
  );
  await store.close();
});

const refusal = <A, E>(exit: Exit.Exit<A, E>) => {
  if (Exit.isSuccess(exit)) throw new Error("Expected a refusal");
  return JSON.stringify(exit.cause);
};

test("adding a picked source writes its footnote by the naming rules, reuses an identical one, and never renames", async () => {
  const body = [
    "Loans 33,784.[^s1] Mine.[^a1]",
    "",
    '[^s1]: provider=ceewire; doc=d1; title="FY2025 report"; page=107; as_of=x',
    "[^a1]: analyst=Niki; as_of=2026-12-08",
    "",
  ].join("\n");
  const { store, researchFolder, add } = await setUp({
    body,
    calcs: {
      [ownCalcs]: calcFile(
        notePath,
        ["| i7 | Deposits | 617,636 | BGN k | 2024 | [^s1] |"],
        ["| c1 | Deposits doubled | i7 * 2 | 1,235,272 | BGN k |"],
        ['[^s1]: provider=ceewire; doc=d2; title="H1 report"; page=1; as_of=x; x_quote="Dividend 0.42"'],
      ),
      [otherCalcs]: calcFile("notes/2026-12-08-valuation.md", [], ["| c2 | Fair value | 1 + 1 | 2 | BGN |", "| c3 | Upside | c2 / 2 | 1 | x |"], []),
    },
  });
  mkdirSync(join(researchFolder, "notes"), { recursive: true });
  writeFileSync(join(researchFolder, "notes", "doverie-dividends.md"), "---\ntitle: Doverie dividends\nupdated: 2026-06-05\n---\n\nText.\n");
  const labels: Array<string> = [];
  for (const pick of [
    // Another file's source, its quote left behind, at the spot the figure was found.
    { _tag: "Source", path: ownCalcs, citationId: "s1", spot: { page: 2 } },
    // Identical to the note's own s1: reused.
    { _tag: "Source", path: notePath, citationId: "s1" },
    { _tag: "Calc", path: ownCalcs, id: "i7" },
    { _tag: "Calc", path: ownCalcs, id: "i7" },
    { _tag: "Calc", path: otherCalcs, id: "c2" },
    { _tag: "Calc", path: otherCalcs, id: "c3" },
    { _tag: "Note", researchPath: "notes/doverie-dividends.md" },
    { _tag: "OwnStatement" },
  ] as const) {
    labels.push(ok(await add(pick)).label);
  }
  assert.deepEqual(labels, ["s2", "s1", "i7", "i7", "cf1", "cf2", "n1", "a2"]);
  assert.equal(
    store.fileText("DUH", notePath),
    note(
      [
        "Loans 33,784.[^s1] Mine.[^a1]",
        "",
        '[^s1]: provider=ceewire; doc=d1; title="FY2025 report"; page=107; as_of=x',
        "[^a1]: analyst=Niki; as_of=2026-12-08",
        '[^s2]: provider=ceewire; doc=d2; title="H1 report"; page=2; as_of=x',
        `[^i7]: calc=${ownCalcs}#i7`,
        `[^cf1]: calc=${otherCalcs}#c2`,
        `[^cf2]: calc=${otherCalcs}#c3`,
        '[^n1]: note=notes/doverie-dividends.md; title="Doverie dividends"; updated=2026-06-05; origin=as_filed',
        "[^a2]: analyst=Niki; as_of=2026-12-21",
        "",
      ].join("\n"),
    ),
  );
  await store.close();
});

test("a note with no footnotes gets its first after a blank line; a pick that names nothing recorded is refused", async () => {
  const { store, add } = await setUp({ body: "Deposits 617,636." });
  assert.equal(ok(await add({ _tag: "OwnStatement" })).label, "a1");
  assert.equal(store.fileText("DUH", notePath), note("Deposits 617,636.\n\n[^a1]: analyst=Niki; as_of=2026-12-21\n"));
  assert.match(refusal(await add({ _tag: "Source", path: notePath, citationId: "s9" })), /notRecorded/);
  assert.match(refusal(await add({ _tag: "Note", researchPath: "dossiers/DUH/field-notes/private/secret.md" })), /notRecorded/);
  assert.match(refusal(await add({ _tag: "OwnStatement" }, ownCalcs)), /NoteNotFound|notEditable/);
  await store.close();
});

// ---- Pick another source, in the flagged banner ----------------------------------

const pickFix = (setup: Awaited<ReturnType<typeof setUp>>, citationId: string, pick: CitePick, marker?: string) => {
  const target = { dossierId: "DUH", path: notePath, citationId, marker, how: { _tag: "Pick" as const, pick } };
  return {
    preview: () => Effect.runPromiseExit(setup.workspace.previewFix(target)),
    fix: (shown: { readonly base: ReadonlyArray<string>; readonly fingerprint: string }) =>
      Effect.runPromiseExit(setup.workspace.fixCitation({ ...target, base: shown.base, fingerprint: shown.fingerprint }, setup.stamp())),
  };
};

test("a picked source takes only the failing markers it shows; the others stay on the old footnote", async () => {
  const s1 = '[^s1]: provider=ceewire; doc=d3; title="Press release"; page=1; as_of=x';
  const setup = await setUp({
    body: `Income 617,636.[^s1] Nothing.[^s1]\n\n${s1}\n`,
    calcs: { [ownCalcs]: calcFile(notePath, [], [], ['[^s1]: provider=ceewire; doc=d1; title="FY2025 report"; page=107; as_of=x; x_quote="Bank loans"']) },
  });
  const { store, health } = setup;
  health.set(notePath, { s1: [{ state: "broken" }, { state: "verified" }] });
  const key = markersIn(store.fileText("DUH", notePath)!, "s1")[0]!.key;
  const { preview, fix } = pickFix(setup, "s1", { _tag: "Source", path: ownCalcs, citationId: "s1" }, key);
  const shown = ok(await preview());
  const s2 = '[^s2]: provider=ceewire; doc=d1; title="FY2025 report"; page=107; as_of=x';
  assert.deepEqual(shown, {
    file: notePath,
    base: [...store.fileHeads("DUH", notePath)!],
    removed: [],
    added: ["<!-- analyst 2026-12-21 -->", s2, "<!-- /analyst -->"],
    moves: { from: "s1", to: "s2", count: 1 },
    inPlace: false,
    picked: "FY2025 report",
    fingerprint: shown.fingerprint,
  });
  assert.equal(ok(await fix(shown)).path, notePath);
  assert.equal(store.fileText("DUH", notePath), note(`Income 617,636.[^s2] Nothing.[^s1]\n\n${s1}\n${s2}\n`));
  await store.close();
});

test("a pick is called what the picker called it: a dataset or a web page by its name when it has no title", async () => {
  const s1 = '[^s1]: provider=ceewire; doc=d3; title="Press release"; page=1; as_of=x';
  const setup = await setUp({
    body: `Price 12.40.[^s1]\n\n${s1}\n`,
    calcs: {
      [ownCalcs]: calcFile(notePath, [], [], ["[^s1]: provider=ceewire; dataset=prices; as_of=x", "[^s2]: provider=web; url=https://example.com/duh; as_of=x"]),
    },
  });
  const { store, health, candidates } = setup;
  health.set(notePath, { s1: { state: "broken" } });
  const key = markersIn(store.fileText("DUH", notePath)!, "s1")[0]!.key;
  const offered = await candidates({ fixing: { citationId: "s1", marker: key } });
  for (const citationId of ["s1", "s2"]) {
    const candidate = offered.candidates.find((c) => c.pick._tag === "Source" && c.pick.path === ownCalcs && c.pick.citationId === citationId)!;
    const shown = ok(await pickFix(setup, "s1", candidate.pick, key).preview());
    assert.equal(shown.picked, candidate.title);
  }
  assert.deepEqual(
    offered.candidates.filter((c) => c.pick._tag === "Source" && c.pick.path === ownCalcs).map((c) => c.title),
    ["prices", "https://example.com/duh"],
  );
  await store.close();
});

test("the footnote being fixed isn't offered, nor a copy of it recorded in another file", async () => {
  const s1 = '[^s1]: provider=ceewire; doc=d3; title="Press release"; page=1; as_of=x';
  const setup = await setUp({
    body: `Income 617,636.[^s1]\n\n${s1}\n`,
    calcs: { [ownCalcs]: calcFile(notePath, [], [], [`${s1}; x_quote="Nothing"`, '[^s2]: provider=ceewire; doc=d1; title="FY2025 report"; page=107; as_of=x']) },
  });
  const { store, health, candidates } = setup;
  health.set(notePath, { s1: { state: "broken" } });
  const key = markersIn(store.fileText("DUH", notePath)!, "s1")[0]!.key;
  const offered = await candidates({ fixing: { citationId: "s1", marker: key } });
  assert.deepEqual(
    offered.candidates.filter((c) => c.group === "source").map((c) => c.title),
    ["FY2025 report"],
  );
  await store.close();
});

test("My own statement for a footnote whose every marker fails: the footnote's line becomes the new one, under the next a label", async () => {
  const s1 = '[^s1]: provider=ceewire; doc=d3; title="Press release"; page=1; as_of=x';
  const setup = await setUp({ body: `Income 617,636.[^s1] Later.\n\n${s1}\n[^a1]: analyst=Niki; as_of=2026-12-08\n` });
  const { store, health } = setup;
  health.set(notePath, { s1: { state: "broken" } });
  const { preview, fix } = pickFix(setup, "s1", { _tag: "OwnStatement" }, markersIn(store.fileText("DUH", notePath)!, "s1")[0]!.key);
  const shown = ok(await preview());
  assert.deepEqual(
    [shown.removed, shown.added, shown.moves, shown.inPlace, shown.picked],
    [[s1], ["<!-- analyst 2026-12-21 -->", "[^a2]: analyst=Niki; as_of=2026-12-21", "<!-- /analyst -->"], { from: "s1", to: "a2", count: 1 }, false, "your own statement"],
  );
  ok(await fix(shown));
  assert.equal(store.fileText("DUH", notePath), note("Income 617,636.[^a2] Later.\n\n[^a2]: analyst=Niki; as_of=2026-12-21\n[^a1]: analyst=Niki; as_of=2026-12-08\n"));
  await store.close();
});

test("DUH's business-model s2: one pick changes the calc file's footnote itself, shows its reach, and repairs every calc on it", async () => {
  const s2 = '[^s2]: provider=ceewire; doc=d3; title="Press release"; page=1; chunk_id=e86a9e56; as_of=2026-12-03; origin=extracted';
  const calcText = calcFile(
    notePath,
    ["| i6 | Loans | 33,784 | BGN k | FY2025 | [^s2] |", "| i7 | Income | 617,636 | BGN k | FY2025 | [^s2] |"],
    ["| c5 | Loans to income | i6 / i7 | 0.05 | x |", "| c6 | Income doubled | i7 * 2 | 1,235,272 | BGN k |"],
    [s2],
  );
  const setup = await setUp({
    body: `Loans to income 0.05.[^c5] Doubled 1,235,272.[^c6] Loans 33,784.[^s1]\n\n[^c5]: calc=${ownCalcs}#c5\n[^c6]: calc=${ownCalcs}#c6\n[^s1]: provider=ceewire; doc=d1; title="FY2025 report"; page=107; as_of=x\n`,
    calcs: { [ownCalcs]: calcText },
  });
  const { store, health, candidates } = setup;
  const source = { path: ownCalcs, citationId: "s2" };
  health.set(notePath, { c5: { state: "broken", source }, c6: { state: "broken", source }, s1: { state: "verified" } });
  const c5 = markersIn(store.fileText("DUH", notePath)!, "c5")[0]!.key;

  // Ranked by the calc file's failing inputs: the FY2025 report shows both; no calc is offered for a calc file.
  const offered = await candidates({ fixing: { citationId: "c5", marker: c5 } });
  assert.deepEqual(offered.figures, ["33,784", "617,636"]);
  assert.deepEqual(offered.candidates[0]!.pick, { _tag: "Source", path: notePath, citationId: "s1" });
  assert.deepEqual(offered.candidates[0]!.contains, ["33,784", "617,636"]);
  assert.equal(offered.candidates.some((c) => c.group === "calc"), false);

  const { preview, fix } = pickFix(setup, "c5", offered.candidates[0]!.pick, c5);
  const shown = ok(await preview());
  const fixed = '[^s2]: provider=ceewire; doc=d1; title="FY2025 report"; page=107; as_of=x';
  assert.deepEqual(
    [shown.file, shown.removed, shown.added, shown.moves, shown.inPlace, shown.reach],
    [
      ownCalcs,
      [s2],
      ["<!-- analyst 2026-12-21 -->", fixed, "<!-- /analyst -->"],
      undefined,
      true,
      { calcs: [{ id: "c5", what: "Loans to income" }, { id: "c6", what: "Income doubled" }], notes: [{ path: notePath, title: "Business model", marks: 2 }] },
    ],
  );
  assert.equal(ok(await fix(shown)).path, ownCalcs);
  assert.equal(store.fileText("DUH", ownCalcs), calcText.replace(s2, fixed));
  await store.close();
});

test("fixing a calc mark ranks by the calc file's inputs that fail, not those still verifying", async () => {
  const s2 = '[^s2]: provider=ceewire; doc=d2; title="H1 report"; page=2; as_of=x';
  const setup = await setUp({
    body: `Loans to income 0.05.[^c5]\n\n[^c5]: calc=${ownCalcs}#c5\n`,
    calcs: {
      [ownCalcs]: calcFile(
        notePath,
        ["| i6 | Loans | 33,784 | BGN k | FY2025 | [^s2] |", "| i7 | Deposits | 617,636 | BGN k | FY2025 | [^s2] |"],
        ["| c5 | Loans to deposits | i6 / i7 | 0.05 | x |"],
        [s2],
      ),
    },
  });
  const { store, health, candidates } = setup;
  health.set(notePath, { c5: { state: "broken", source: { path: ownCalcs, citationId: "s2" } } });
  const c5 = markersIn(store.fileText("DUH", notePath)!, "c5")[0]!.key;
  const offered = await candidates({ fixing: { citationId: "c5", marker: c5 } });
  assert.deepEqual(offered.figures, ["33,784"]);
  await store.close();
});

test("My own statement names the analyst by the Host's setting, else their git name, else their account, not a system one", () => {
  const found = (gitName: string | undefined, account: string | undefined) => ({ gitName: () => gitName, account: () => account });
  assert.equal(analystNameOf(" Niki Vasilev ", found("Someone Else", "niki")), "Niki Vasilev");
  assert.equal(analystNameOf(undefined, found(" Niki Vasilev\n", "niki")), "Niki Vasilev");
  assert.equal(analystNameOf("  ", found(undefined, "niki")), "niki");
  assert.equal(analystNameOf(undefined, found(undefined, "root")), "root");
  assert.equal(analystNameOf(undefined, found("", "root")), "root");
  assert.equal(analystNameOf(undefined, found(undefined, undefined)), "analyst");
  // A system account's name names nobody, when there's a better one.
  assert.equal(analystNameOf(undefined, found("root", "niki")), "niki");
  assert.equal(analystNameOf(undefined, found("Administrator", "root")), "Administrator");
  // Asked who signs, the analyst isn't offered a system account's name.
  assert.deepEqual([suggestedNameOf(undefined, found("", "root")), suggestedNameOf(undefined, found("Niki", "root")), suggestedNameOf("N.V.", found("", "root"))], ["", "Niki", "N.V."]);
});

test("the signed Thesis's sources are offered; those of a draft, an earlier version, a Decision or another Mandate's Thesis aren't", async () => {
  const { store, candidates } = await setUp({ body: "Income 617,636.\n" });
  const source = (title: string, page: number) => `Income.[^s1]\n\n[^s1]: provider=ceewire; doc=d1; title="${title}"; page=${page}; as_of=x\n`;
  ["thesis.md", "thesis-value.md", "drafts/thesis-value.md", "history/thesis-v1.md", "decisions/2026-12-01-buy.md"].forEach((path, i) => store.writeFile("DUH", path, source(path, i + 1), { _tag: "Disk" }));
  assert.deepEqual((await candidates({})).candidates.filter((c) => c.group === "source").map((c) => c.title), ["thesis.md"]);
  await store.close();
});
