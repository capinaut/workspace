import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Stream from "effect/Stream";
import type { CitationFixPreview, SubscriptionEvent } from "@capinaut/contracts";
import { type CheckResult, type DocumentReader, markersIn } from "../src/citation-check.ts";
import type { CitationHealthService, FootnoteResult } from "../src/citation-health.ts";
import { makeCitationFixer } from "../src/citation-fix-service.ts";
import { makeResearchFiles } from "../src/research-files.ts";
import { openStore, type Store } from "../src/store.ts";
import { makeWorkspace } from "../src/workspace.ts";
import { tempDir } from "../../gateway/test/temp-dir.ts";

// Fixing a flagged citation (docs/ui/slice-2.md#5-fix-a-flagged-citation): the
// Host's preview read and fix command over a store, a paged document and
// citation health set by hand.

const temp = () => tempDir("capinaut-fix-");
const path = "notes/2026-12-08-business-model.md";
const calcPath = "calcs/2026-12-08-business-model.md";
const session = { _tag: "Agent", harness: "claude-code", sessionId: "s_bbbbbbbbbb" } as const;
const first = <A, E>(stream: Stream.Stream<SubscriptionEvent<A>, E>) =>
  Effect.runPromise(stream.pipe(Stream.take(1), Stream.runCollect)).then(([e]) => e!.value);

/** Document d1: the figures aren't on p. 8, where the notes cite them, but on p. 85. */
const pages: Record<number, string> = {
  8: "Contents. Equity 9,876.",
  85: "Loans 33,784; deposits 12,345; equity 9,876; income 617,636 and 334,954.",
  86: "Fees 4,321.",
};
const reader: DocumentReader = {
  read: async (_provider, doc, locator) => {
    if (doc !== "d1") return { ok: false, reason: "not-found", message: "unknown" };
    const chosen = locator === undefined ? Object.keys(pages).map(Number) : [Number(locator["page"])];
    return { ok: true, text: chosen.map((p) => `<!-- PAGE:${p} -->\n${pages[p] ?? ""}`).join("\n") };
  },
};

/** The reader, held at each read until let go: what the Host does while the analyst edits, or another tab fixes. */
const held = () => {
  let gate: { readonly opened: Promise<void>; readonly open: () => void } | undefined;
  let reads = 0;
  const waiting: Array<{ readonly n: number; readonly resolve: () => void }> = [];
  /** Holds the reads from now on, until `release`. */
  const hold = () => {
    let open!: () => void;
    const opened = new Promise<void>((resolve) => (open = resolve));
    gate = { opened, open };
  };
  const release = () => {
    gate?.open();
    gate = undefined;
  };
  hold();
  const heldReader: DocumentReader = {
    read: async (...args) => {
      const at = gate;
      reads++;
      for (const w of waiting) if (reads >= w.n) w.resolve();
      if (at !== undefined) await at.opened;
      return reader.read(...args);
    },
  };
  /** Resolves once `n` reads in all have started. */
  const reading = (n = 1) => (reads >= n ? Promise.resolve() : new Promise<void>((resolve) => waiting.push({ n, resolve })));
  return { reader: heldReader, reading, hold, release };
};

const s1 = "[^s1]: provider=ceewire; doc=d1; title=\"FY2025 report\"; page=8 (provider locator, report pp.156–158); period=FY2025; as_of=2026-12-03";
const note = (body: string) => `---\nkind: note\nplaybook: "Business Model"\nstatus: draft\n---\n\n# Business model\n\n${body}`;

type Health = Pick<CheckResult, "state" | "found" | "mismatch" | "source">;
const toCheck = (page: number): Health => ({ state: "toCheck", found: { page } });
const verified: Health = { state: "verified" };

/** Citation health set by hand, as a check of each note's text when set: one result per marker, in order. */
const fakeHealth = (store: Store) => {
  const results = new Map<string, Map<string, FootnoteResult>>();
  const listeners = new Set<() => void>();
  const service: CitationHealthService = {
    results: (dossierId, p) => {
      const byId = results.get(`${dossierId}/${p}`);
      return byId === undefined ? undefined : { checking: false, byId };
    },
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    startFrom: () => {},
    idle: async () => {},
    close: () => {},
  };
  const set = (p: string, states: Record<string, ReadonlyArray<Health>>) => {
    const text = store.fileText("EXB", p) ?? "";
    const byId = new Map<string, FootnoteResult>();
    const result = (h: Health): CheckResult => ({ ...h, detail: "", checkedAt: "2026-12-08T10:00:00.000Z" });
    for (const [id, each] of Object.entries(states)) {
      const keys = markersIn(text, id).map((m) => m.key);
      const worst = each.find((h) => h.state === "broken") ?? each.find((h) => h.state === "toCheck") ?? each[0]!;
      byId.set(id, { ...result(worst), markers: each.map((h, i) => ({ ...result(h), key: keys[i]! })) });
    }
    results.set(`EXB/${p}`, byId);
    for (const listener of listeners) listener();
  };
  return { service, set };
};

const setUp = async (body: string, fixReader: DocumentReader = reader) => {
  const store = await openStore(temp());
  const clock = Date.UTC(2026, 11, 8, 10);
  const edited: Array<string> = [];
  const health = fakeHealth(store);
  const now = () => new Date(clock);
  store.createDossier({ id: "EXB", name: "EXB", issuerIds: [], listings: [], createdAt: "2026-12-08T09:00:00Z" }, { deviceId: "dev-1" });
  store.writeFile("EXB", path, note(body), session, now());
  const workspace = await Effect.runPromise(
    makeWorkspace({
      store,
      dataProviders: undefined,
      gatewayConfigPath: "/nowhere/gateway.json",
      researchFolder: temp(),
      now,
      health: health.service,
      fixer: makeCitationFixer({ store, reader: fixReader, health: health.service, now }),
      onNoteEdited: (_dossierId, p) => edited.push(p),
    }),
  );
  let request = 0;
  const stamp = () => ({ deviceId: "dev-1", requestId: `r_${String(request++).padStart(16, "0")}` });
  const keyOf = (id: string, n = 0, p = path) => markersIn(store.fileText("EXB", p)!, id)[n]!.key;
  const target = (citationId: string, marker?: string) => ({ dossierId: "EXB", path, citationId, marker, how: { _tag: "UseSpot" } as const });
  const preview = (citationId: string, marker?: string) => Effect.runPromiseExit(workspace.previewFix(target(citationId, marker)));
  /** The fix a preview showed: its `base`, and its fingerprint echoed. */
  const fix = (citationId: string, marker: string | undefined, shown: Pick<CitationFixPreview, "base" | "fingerprint">, requestStamp = stamp()) =>
    Effect.runPromiseExit(workspace.fixCitation({ ...target(citationId, marker), base: shown.base, fingerprint: shown.fingerprint }, requestStamp));
  return { store, workspace, health, edited, stamp, keyOf, preview, fix };
};

const ok = <A, E>(exit: Exit.Exit<A, E>): A => {
  if (Exit.isSuccess(exit)) return exit.value;
  throw new Error(`Expected success, got ${String(exit.cause)}`);
};

test("when none of its markers still verify, Use this spot changes the footnote itself: only the locator", async () => {
  const { store, workspace, health, edited, keyOf, preview, fix } = await setUp(`Loans 33,784.[^s1] Deposits 12,345.[^s1]\n\n${s1}\n`);
  health.set(path, { s1: [toCheck(85), toCheck(85)] });

  const shown = ok(await preview("s1", keyOf("s1")));
  const fixed = s1.replace("page=8 (provider locator, report pp.156–158)", "page=85");
  assert.deepEqual(shown, {
    file: path,
    base: [...store.fileHeads("EXB", path)!],
    removed: [s1],
    added: ["<!-- analyst 2026-12-08 -->", fixed, "<!-- /analyst -->"],
    inPlace: true,
    spot: { page: 85 },
    fingerprint: shown.fingerprint,
  });

  const result = ok(await fix("s1", keyOf("s1"), shown));
  assert.equal(store.fileText("EXB", path), note(`Loans 33,784.[^s1] Deposits 12,345.[^s1]\n\n${fixed}\n`));
  assert.deepEqual(result, { path, version: [...store.fileHeads("EXB", path)!] });
  assert.deepEqual(edited, [path]);
  const history = await first(workspace.watchHistory("EXB", path));
  assert.deepEqual(history.versions.map((v) => v.author), [{ _tag: "Analyst", device: "dev-1" }, session]);
  await store.close();
});

test("only the markers that fail and that the spot shows move, to a new footnote after the old one", async () => {
  const s10 = "[^s10]: provider=ceewire; doc=d2; page=3";
  const body = `Loans 33,784.[^s1] Equity 9,876.[^s1] Fees 4,321.[^s1] Deposits 12,345.[^s1] Other.[^s10]\n\n${s1}\n${s10}\n`;
  const { store, health, keyOf, preview, fix } = await setUp(body);
  health.set(path, { s1: [toCheck(85), verified, toCheck(86), toCheck(85)], s10: [verified] });

  const shown = ok(await preview("s1", keyOf("s1", 0)));
  const s11 = s1.replace("[^s1]", "[^s11]").replace("page=8 (provider locator, report pp.156–158)", "page=85");
  assert.deepEqual(
    { removed: shown.removed, added: shown.added, moves: shown.moves, inPlace: shown.inPlace },
    { removed: [], added: ["<!-- analyst 2026-12-08 -->", s11, "<!-- /analyst -->"], moves: { from: "s1", to: "s11", count: 2 }, inPlace: false },
  );

  ok(await fix("s1", keyOf("s1", 0), shown));
  assert.equal(
    store.fileText("EXB", path),
    note(`Loans 33,784.[^s11] Equity 9,876.[^s1] Fees 4,321.[^s1] Deposits 12,345.[^s11] Other.[^s10]\n\n${s1}\n${s11}\n${s10}\n`),
  );
  await store.close();
});

test("two failing markers found on different pages: the footnote changes itself to one spot, and the other is fixed next", async () => {
  const { store, health, keyOf, preview, fix } = await setUp(`Loans 33,784.[^s1] Fees 4,321.[^s1]\n\n${s1}\n`);
  health.set(path, { s1: [toCheck(85), toCheck(86)] });

  // None verifies where s1 points: s1 itself moves to p. 85, Fees with it, though p. 85 doesn't show 4,321.
  const shown = ok(await preview("s1", keyOf("s1", 0)));
  const at85 = s1.replace("page=8 (provider locator, report pp.156–158)", "page=85");
  assert.deepEqual({ inPlace: shown.inPlace, moves: shown.moves, removed: shown.removed }, { inPlace: true, moves: undefined, removed: [s1] });
  ok(await fix("s1", keyOf("s1", 0), shown));
  assert.equal(store.fileText("EXB", path), note(`Loans 33,784.[^s1] Fees 4,321.[^s1]\n\n${at85}\n`));

  // Rechecked: Loans verifies at p. 85, Fees is still flagged, found on p. 86. Its fix moves it alone.
  health.set(path, { s1: [verified, toCheck(86)] });
  const next = ok(await preview("s1", keyOf("s1", 1)));
  assert.deepEqual({ inPlace: next.inPlace, moves: next.moves }, { inPlace: false, moves: { from: "s1", to: "s2", count: 1 } });
  ok(await fix("s1", keyOf("s1", 1), next));
  const s2 = at85.replace("[^s1]", "[^s2]").replace("page=85", "page=86");
  assert.equal(store.fileText("EXB", path), note(`Loans 33,784.[^s1] Fees 4,321.[^s2]\n\n${at85}\n${s2}\n`));
  await store.close();
});

const refusal = <A, E>(exit: Exit.Exit<A, E>) => {
  assert.ok(Exit.isFailure(exit), "refused");
  const error = exit.cause.reasons.find((r) => r._tag === "Fail")?.error as { _tag: string; reason?: string } | undefined;
  return error?.reason ?? error?._tag;
};

test("a fix is refused with no spot, for a mismatch with its calc, unflagged, or deleted on disk", async () => {
  const body = `Loans 33,784.[^s1] Fees 9.[^s2] Equity 9,876.[^s3] Debt 1.[^c1]\n\n${s1}\n${s1.replace("[^s1]", "[^s2]")}\n${s1.replace("[^s1]", "[^s3]")}\n[^c1]: calc=${calcPath}#c1\n`;
  const { store, health, keyOf, preview, fix } = await setUp(body);
  health.set(path, {
    s1: [{ state: "broken" }],
    s2: [toCheck(85)],
    s3: [verified],
    c1: [{ state: "broken", found: { page: 85 }, mismatch: { figure: "1", result: "2" } }],
  });

  assert.equal(refusal(await preview("s1", keyOf("s1"))), "noSpot");
  assert.equal(refusal(await preview("s3", keyOf("s3"))), "notFlagged");
  assert.equal(refusal(await preview("c1", keyOf("c1"))), "mismatch");
  assert.equal(refusal(await preview("s9")), "CitationNotFound");
  assert.equal(refusal(await fix("s1", keyOf("s1"), { base: store.fileHeads("EXB", path)!, fingerprint: "" })), "noSpot");

  store.removeFile("EXB", path, { _tag: "Disk" });
  assert.equal(refusal(await preview("s2")), "removed");
  await store.close();
});

test("a fix after an edit elsewhere since its preview still applies, and a retry applies once", async () => {
  const body = `Loans 33,784.[^s1] Deposits 12,345.[^s1]\n\n${s1}\n`;
  const { store, workspace, health, keyOf, preview, fix, stamp } = await setUp(body);
  health.set(path, { s1: [toCheck(85), toCheck(85)] });
  const opened = keyOf("s1");
  const shown = ok(await preview("s1", opened));
  const fixed = s1.replace("page=8 (provider locator, report pp.156–158)", "page=85");

  // The analyst typed elsewhere after the preview: the fix still applies, merged.
  const typed = (after: string, insert: string) => {
    const text = store.fileText("EXB", path)!;
    const at = text.indexOf(after) + after.length;
    return Effect.runPromise(workspace.editNote({ dossierId: "EXB", path, base: store.fileHeads("EXB", path)!, changes: [{ from: at, to: at, insert }] }, stamp()));
  };
  await typed("# Business model\n\n", "Intro.\n\n");
  const request = stamp();
  const result = ok(await fix("s1", opened, shown, request));
  assert.equal(store.fileText("EXB", path), note(`Intro.\n\nLoans 33,784.[^s1] Deposits 12,345.[^s1]\n\n${fixed}\n`));
  const versions = store.fileVersions("EXB", path).length;

  // The same request again: what it did, nothing more.
  assert.deepEqual(ok(await fix("s1", opened, shown, request)), result);
  assert.equal(store.fileVersions("EXB", path).length, versions);

  // A version that never was; and a fix shown before the footnote was edited.
  assert.equal(refusal(await fix("s1", opened, { ...shown, base: ["0".repeat(64)] })), "unknownVersion");
  assert.equal(refusal(await fix("s1", opened, shown)), "notFlagged", "the footnote is at the spot already");
  await store.close();
});

test("a fix shown before the footnote changed is stale", async () => {
  const body = `Loans 33,784.[^s1] Deposits 12,345.[^s1]\n\n${s1}\n`;
  const { store, workspace, health, keyOf, preview, fix, stamp } = await setUp(body);
  health.set(path, { s1: [toCheck(85), toCheck(85)] });
  const shown = ok(await preview("s1", keyOf("s1")));
  const text = store.fileText("EXB", path)!;
  const at = text.indexOf("period=FY2025");
  await Effect.runPromise(
    workspace.editNote({ dossierId: "EXB", path, base: shown.base, changes: [{ from: at, to: at + "period=FY2025".length, insert: "period=FY2024" }] }, stamp()),
  );
  assert.equal(refusal(await fix("s1", keyOf("s1"), shown)), "stale");
  await store.close();
});

const calcs = (source: string) =>
  [
    "# Business model calcs",
    "",
    "## Inputs",
    "",
    "| id | input | value | unit | period | source |",
    "|---|---|---|---|---|---|",
    "| i1 | Loans | 33,784 | BGN k | FY2025 | [^s2] |",
    "| i2 | Income | 617,636 | BGN k | FY2025 | [^s2] |",
    "| i3 | Equity | 9,876 | BGN k | FY2025 | [^s2] |",
    "| i4 | Growth | 3 | % | FY2026 | assumption: management guidance |",
    "",
    "## Calculations",
    "",
    "| id | what | formula | result | unit | exact |",
    "|---|---|---|---|---|---|",
    "| c1 | Loans to income | i1 / i2 | 5.5 | % | 5.47 |",
    "| c2 | Loans to income, bp | c1 * 100 | 547 | bp | 547 |",
    "| c3 | Equity plus one | i3 + 1 | 9,877 | BGN k | 9877 |",
    "| c4 | Growth doubled | i4 * 2 | 6 | % | 6 |",
    "",
    source,
    "",
  ].join("\n");

test("a fix in a calc file shows its reach, moves the failing inputs, and is a version of the calc file", async () => {
  const s2 = "[^s2]: provider=ceewire; doc=d1; title=\"FY2025 report\"; page=8; chunk_id=e86a9e56; as_of=2026-12-03; origin=extracted";
  const { store, workspace, health, edited, keyOf, preview, fix } = await setUp(`Loans are 5.5% of income.[^c1]\n\n[^c1]: calc=${calcPath}#c1\n`);
  store.writeFile("EXB", calcPath, calcs(s2), session);
  const other = "notes/2026-12-09-funding.md";
  store.writeFile("EXB", other, `# Funding\n\n547 bp.[^c2] Again 547 bp.[^c2] Equity.[^c3]\n\n[^c2]: calc=${calcPath}#c2\n[^c3]: calc=${calcPath}#c3\n`, session);
  const source = { path: calcPath, citationId: "s2" };
  health.set(path, { c1: [{ state: "toCheck", found: { page: 85 }, source }] });

  const shown = ok(await preview("c1", keyOf("c1")));
  const s3 = "[^s3]: provider=ceewire; doc=d1; title=\"FY2025 report\"; page=85; as_of=2026-12-03; origin=extracted";
  assert.deepEqual(shown, {
    file: calcPath,
    base: [...store.fileHeads("EXB", calcPath)!],
    removed: [],
    added: ["<!-- analyst 2026-12-08 -->", s3, "<!-- /analyst -->"],
    moves: { from: "s2", to: "s3", count: 2 },
    inPlace: false,
    spot: { page: 85 },
    reach: {
      calcs: [{ id: "c1", what: "Loans to income" }, { id: "c2", what: "Loans to income, bp" }],
      notes: [
        { path, title: "Business model", marks: 1 },
        { path: other, title: "Funding", marks: 2 },
      ],
    },
    fingerprint: shown.fingerprint,
  });

  const result = ok(await fix("c1", keyOf("c1"), shown));
  assert.equal(result.path, calcPath);
  const fixed = calcs(`${s2}\n${s3}`).replace("| 33,784 | BGN k | FY2025 | [^s2] |", "| 33,784 | BGN k | FY2025 | [^s3] |").replace("| 617,636 | BGN k | FY2025 | [^s2] |", "| 617,636 | BGN k | FY2025 | [^s3] |");
  assert.equal(store.fileText("EXB", calcPath), fixed);
  assert.deepEqual(edited, [calcPath]);
  const history = await first(workspace.watchHistory("EXB", calcPath));
  assert.deepEqual(history.versions.map((v) => v.author), [{ _tag: "Analyst", device: "dev-1" }, session]);
  await store.close();
});

test("a fix is a version of its own, between the analyst's edits", async () => {
  const body = `Loans 33,784.[^s1]\n\nLater.\n\n${s1}\n`;
  const { store, workspace, health, keyOf, preview, fix, stamp } = await setUp(body);
  health.set(path, { s1: [toCheck(85)] });
  const typed = (after: string, insert: string) => {
    const text = store.fileText("EXB", path)!;
    const at = text.indexOf(after) + after.length;
    return Effect.runPromise(workspace.editNote({ dossierId: "EXB", path, base: store.fileHeads("EXB", path)!, changes: [{ from: at, to: at, insert }] }, stamp()));
  };
  await typed("Later", " One.");
  ok(await fix("s1", keyOf("s1"), ok(await preview("s1", keyOf("s1")))));
  await typed("One.", " Two.");
  const history = await first(workspace.watchHistory("EXB", path));
  assert.deepEqual(history.versions.map((v) => v.author._tag), ["Analyst", "Analyst", "Analyst", "Agent"]);
  await store.close();
});

test("on disk, the new footnote line is wrapped in analyst markers and the marker swap isn't", async () => {
  const researchFolder = temp();
  const store = await openStore(temp());
  const now = () => new Date(Date.UTC(2026, 11, 8, 10));
  store.createDossier({ id: "EXB", name: "EXB", issuerIds: [], listings: [], createdAt: "2026-12-08T09:00:00Z" }, { deviceId: "dev-1" });
  mkdirSync(join(researchFolder, "dossiers", "EXB", "notes"), { recursive: true });
  const full = join(researchFolder, "dossiers", "EXB", path);
  writeFileSync(full, note(`Loans 33,784.[^s1] Equity 9,876.[^s1]\n\n${s1}\n`));
  const files = makeResearchFiles({ researchFolder, store, stateFile: join(researchFolder, "disk-versions.json"), attribute: () => session });
  files.sync();
  const health = fakeHealth(store);
  health.set(path, { s1: [toCheck(85), verified] });
  const workspace = await Effect.runPromise(
    makeWorkspace({
      store,
      dataProviders: undefined,
      gatewayConfigPath: "/nowhere/gateway.json",
      researchFolder,
      now,
      health: health.service,
      fixer: makeCitationFixer({ store, reader, health: health.service, now }),
      onNoteEdited: (dossierId, p) => files.edited(dossierId, p),
    }),
  );
  const target = { dossierId: "EXB", path, citationId: "s1", marker: markersIn(store.fileText("EXB", path)!, "s1")[0]!.key, how: { _tag: "UseSpot" } as const };
  const { base, fingerprint } = await Effect.runPromise(workspace.previewFix(target));
  await Effect.runPromise(workspace.fixCitation({ ...target, base, fingerprint }, { deviceId: "dev-1", requestId: "r_0000000000000001" }));
  files.flush();

  const s2 = s1.replace("[^s1]", "[^s2]").replace("page=8 (provider locator, report pp.156–158)", "page=85");
  assert.equal(
    readFileSync(full, "utf8"),
    note(`Loans 33,784.[^s2] Equity 9,876.[^s1]\n\n${s1}\n<!-- analyst 2026-12-08 -->\n${s2}\n<!-- /analyst -->\n`),
  );
  files.close();
  await store.close();
});

test("a footnote opened from Sources, with no marker, moves the markers its spot was found for", async () => {
  const { store, health, preview, fix } = await setUp(`Loans 33,784.[^s1] Equity 9,876.[^s1]\n\n${s1}\n`);
  health.set(path, { s1: [toCheck(85), verified] });
  const shown = ok(await preview("s1"));
  assert.deepEqual([shown.inPlace, shown.moves], [false, { from: "s1", to: "s2", count: 1 }]);
  ok(await fix("s1", undefined, shown));
  assert.match(store.fileText("EXB", path)!, /Loans 33,784\.\[\^s2\] Equity 9,876\.\[\^s1\]/);
  await store.close();
});

test("a fix the health changed since the preview is stale, though the note didn't change", async () => {
  // Shown while Deposits couldn't be checked: it may verify at p. 8, so Loans alone moved to [^s2].
  const { store, health, keyOf, preview, fix } = await setUp(`Loans 33,784.[^s1] Deposits 12,345.[^s1]\n\n${s1}\n`);
  health.set(path, { s1: [toCheck(85), { state: "couldntCheck" }] });
  const shown = ok(await preview("s1", keyOf("s1")));
  assert.deepEqual([shown.inPlace, shown.moves], [false, { from: "s1", to: "s2", count: 1 }]);

  // Checked since: neither verifies at p. 8, so the fix now would change [^s1] itself, which isn't what was shown.
  health.set(path, { s1: [toCheck(85), toCheck(85)] });
  assert.equal(refusal(await fix("s1", keyOf("s1"), shown)), "stale");
  assert.equal(store.fileText("EXB", path), note(`Loans 33,784.[^s1] Deposits 12,345.[^s1]\n\n${s1}\n`));
  await store.close();
});

test("a preview is of the version it read: an edit made while it reads makes its fix stale", async () => {
  const gate = held();
  const body = `Loans 33,784.[^s1] Deposits 12,345.[^s1]\n\n${s1}\n`;
  const { store, workspace, health, keyOf, preview, fix, stamp } = await setUp(body, gate.reader);
  health.set(path, { s1: [toCheck(85), toCheck(85)] });
  const before = store.fileHeads("EXB", path)!;
  const previewing = preview("s1", keyOf("s1"));
  await gate.reading();
  // The analyst changes the footnote while the Host reads the document.
  const text = store.fileText("EXB", path)!;
  const at = text.indexOf("period=FY2025");
  await Effect.runPromise(
    workspace.editNote({ dossierId: "EXB", path, base: before, changes: [{ from: at, to: at + "period=FY2025".length, insert: "period=FY2024" }] }, stamp()),
  );
  gate.release();
  const shown = ok(await previewing);
  assert.deepEqual([shown.base, shown.removed], [[...before], [s1]]);
  assert.equal(refusal(await fix("s1", keyOf("s1"), shown)), "stale");
  assert.match(store.fileText("EXB", path)!, /period=FY2024/);
  assert.doesNotMatch(store.fileText("EXB", path)!, /page=85/);
  await store.close();
});

test("a note removed while its preview reads is refused, not a defect", async () => {
  const gate = held();
  const { store, health, keyOf, preview } = await setUp(`Loans 33,784.[^s1] Deposits 12,345.[^s1]\n\n${s1}\n`, gate.reader);
  health.set(path, { s1: [toCheck(85), toCheck(85)] });
  const previewing = preview("s1", keyOf("s1"));
  await gate.reading();
  store.removeFile("EXB", path, { _tag: "Disk" });
  gate.release();
  assert.equal(refusal(await previewing), "removed");
  await store.close();
});

test("two fixes of one preview at once, from two tabs, apply once: the second is stale", async () => {
  const gate = held();
  const { store, health, keyOf, preview, fix } = await setUp(`Loans 33,784.[^s1] Deposits 12,345.[^s1]\n\n${s1}\n`, gate.reader);
  health.set(path, { s1: [toCheck(85), toCheck(85)] });
  const previewing = preview("s1", keyOf("s1"));
  await gate.reading();
  gate.release();
  const shown = ok(await previewing);
  const opened = keyOf("s1");

  gate.hold();
  const firstFix = fix("s1", opened, shown);
  const secondFix = fix("s1", opened, shown);
  await gate.reading(3);
  gate.release();
  const results = [await firstFix, await secondFix];
  assert.equal(results.filter(Exit.isSuccess).length, 1);
  assert.equal(refusal(results.find(Exit.isFailure)!), "stale");
  const fixed = s1.replace("page=8 (provider locator, report pp.156–158)", "page=85");
  assert.equal(store.fileText("EXB", path), note(`Loans 33,784.[^s1] Deposits 12,345.[^s1]\n\n${fixed}\n`));
  await store.close();
});

test("a footnote edited while the fix reads is stale, and the edit stays as typed", async () => {
  const gate = held();
  const { store, workspace, health, keyOf, preview, fix, stamp } = await setUp(`Loans 33,784.[^s1] Deposits 12,345.[^s1]\n\n${s1}\n`, gate.reader);
  health.set(path, { s1: [toCheck(85), toCheck(85)] });
  const previewing = preview("s1", keyOf("s1"));
  await gate.reading();
  gate.release();
  const shown = ok(await previewing);

  gate.hold();
  const fixing = fix("s1", keyOf("s1"), shown);
  await gate.reading(2);
  const text = store.fileText("EXB", path)!;
  const at = text.indexOf("as_of=2026-12-03");
  await Effect.runPromise(
    workspace.editNote({ dossierId: "EXB", path, base: shown.base, changes: [{ from: at, to: at + "as_of=2026-12-03".length, insert: "as_of=2026-12-04" }] }, stamp()),
  );
  gate.release();
  assert.equal(refusal(await fixing), "stale");
  assert.equal(store.fileText("EXB", path), note(`Loans 33,784.[^s1] Deposits 12,345.[^s1]\n\n${s1.replace("as_of=2026-12-03", "as_of=2026-12-04")}\n`));
  await store.close();
});

test("in a calc file, a [^s2] outside the inputs' source cells isn't a marker: every input failing changes the footnote itself", async () => {
  const s2 = "[^s2]: provider=ceewire; doc=d1; title=\"FY2025 report\"; page=8; as_of=2026-12-03; origin=extracted";
  const { store, health, keyOf, preview } = await setUp(`Loans are 5.5% of income.[^c1]\n\n[^c1]: calc=${calcPath}#c1\n`);
  // Equity no longer cites [^s2]; its name and the file's prose do.
  const text = calcs(s2)
    .replace("| i3 | Equity | 9,876 | BGN k | FY2025 | [^s2] |", "| i3 | Equity (as in [^s2]) | 9,876 | BGN k | FY2025 | assumption: own count |")
    .replace("## Calculations", "Loans and income are from [^s2].\n\n## Calculations");
  store.writeFile("EXB", calcPath, text, session);
  health.set(path, { c1: [{ state: "toCheck", found: { page: 85 }, source: { path: calcPath, citationId: "s2" } }] });

  const shown = ok(await preview("c1", keyOf("c1")));
  assert.deepEqual([shown.inPlace, shown.moves, shown.removed], [true, undefined, [s2]]);
  await store.close();
});

test("a split fix whose old footnote already points at the spot is refused: it would add a [^sN] identical to it", async () => {
  // Shown while [^s1] pointed at p. 8; edited since, before the recheck, to p. 85 itself.
  const { store, workspace, health, keyOf, preview, fix, stamp } = await setUp(`Loans 33,784.[^s1] Equity 9,876.[^s1]\n\n${s1}\n`);
  health.set(path, { s1: [toCheck(85), verified] });
  const shown = ok(await preview("s1", keyOf("s1")));
  assert.deepEqual([shown.inPlace, shown.moves], [false, { from: "s1", to: "s2", count: 1 }]);
  const old = "page=8 (provider locator, report pp.156–158)";
  const at = store.fileText("EXB", path)!.indexOf(old);
  await Effect.runPromise(workspace.editNote({ dossierId: "EXB", path, base: shown.base, changes: [{ from: at, to: at + old.length, insert: "page=85" }] }, stamp()));
  const edited = store.fileText("EXB", path);

  assert.equal(refusal(await fix("s1", keyOf("s1"), shown)), "notFlagged");
  assert.equal(refusal(await preview("s1", keyOf("s1"))), "notFlagged");
  assert.equal(store.fileText("EXB", path), edited);
  await store.close();
});

test("a split fix is stale when other markers move than the preview showed, though as many", async () => {
  const { store, health, keyOf, preview, fix } = await setUp(`Loans 33,784.[^s1] Deposits 12,345.[^s1] Equity 9,876.[^s1]\n\n${s1}\n`);
  health.set(path, { s1: [toCheck(85), toCheck(85), verified] });
  const shown = ok(await preview("s1", keyOf("s1")));
  assert.deepEqual(shown.moves, { from: "s1", to: "s2", count: 2 });

  // Rechecked since: Deposits verifies where s1 points, Equity doesn't. Two move still, but not the two shown.
  health.set(path, { s1: [toCheck(85), verified, toCheck(85)] });
  assert.equal(refusal(await fix("s1", keyOf("s1"), shown)), "stale");
  assert.equal(store.fileText("EXB", path), note(`Loans 33,784.[^s1] Deposits 12,345.[^s1] Equity 9,876.[^s1]\n\n${s1}\n`));
  await store.close();
});

test("a calc file's fix is stale when its reach changed since the preview", async () => {
  const s2 = "[^s2]: provider=ceewire; doc=d1; title=\"FY2025 report\"; page=8; as_of=2026-12-03; origin=extracted";
  const { store, health, keyOf, preview, fix } = await setUp(`Loans are 5.5% of income.[^c1]\n\n[^c1]: calc=${calcPath}#c1\n`);
  store.writeFile("EXB", calcPath, calcs(s2), session);
  health.set(path, { c1: [{ state: "toCheck", found: { page: 85 }, source: { path: calcPath, citationId: "s2" } }] });
  const shown = ok(await preview("c1", keyOf("c1")));
  assert.deepEqual(shown.reach?.notes.map((n) => n.path), [path]);

  // Another note starts citing c2 after the preview: the fix now changes more than the banner said.
  store.writeFile("EXB", "notes/2026-12-09-funding.md", `# Funding\n\n547 bp.[^c2]\n\n[^c2]: calc=${calcPath}#c2\n`, session);
  assert.equal(refusal(await fix("c1", keyOf("c1"), shown)), "stale");
  assert.equal(store.fileText("EXB", calcPath), calcs(s2));
  await store.close();
});

test("a calc file deleted since the preview is refused as removed, and a retry of a fix made before still finds it", async () => {
  const s2 = "[^s2]: provider=ceewire; doc=d1; title=\"FY2025 report\"; page=8; as_of=2026-12-03; origin=extracted";
  const { store, health, keyOf, preview, fix, stamp } = await setUp(`Loans are 5.5% of income.[^c1]\n\n[^c1]: calc=${calcPath}#c1\n`);
  store.writeFile("EXB", calcPath, calcs(s2), session);
  health.set(path, { c1: [{ state: "toCheck", found: { page: 85 }, source: { path: calcPath, citationId: "s2" } }] });
  const shown = ok(await preview("c1", keyOf("c1")));
  const request = stamp();
  const result = ok(await fix("c1", keyOf("c1"), shown, request));

  store.removeFile("EXB", calcPath, { _tag: "Disk" });
  assert.deepEqual(ok(await fix("c1", keyOf("c1"), shown, request)), result);
  assert.equal(refusal(await fix("c1", keyOf("c1"), shown)), "removed");
  await store.close();
});
