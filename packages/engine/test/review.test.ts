import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Stream from "effect/Stream";
import { NoteEditRefused, type NoteStatus, type SubscriptionEvent } from "@capinaut/contracts";
import { type CheckResult, markersIn } from "../src/citation-check.ts";
import type { CitationHealthService, FootnoteResult } from "../src/citation-health.ts";
import { fieldChange } from "../src/front-matter.ts";
import { openStore } from "../src/store.ts";
import { makeWorkspace } from "../src/workspace.ts";
import { fakeGateway } from "./fake-providers.ts";

// Mark reviewed (docs/ui/slice-2.md#4-mark-reviewed).

const temp = () => mkdtempSync(join(tmpdir(), "capinaut-review-"));
const path = "notes/2026-12-08-business-model.md";
const session = { _tag: "Agent", harness: "claude-code", sessionId: "s_bbbbbbbbbb" } as const;
const note = (body: string, status = "draft") =>
  `---\nkind: note\nplaybook: "Business Model"\nstatus: ${status}\n---\n\n# Business model\n\n${body}`;
const body = "DUH holds 78% of MICB[^s1].\n\nInsurance[^s2].\n\n[^s1]: provider=ceewire; doc=d1; page=4\n[^s2]: provider=ceewire; doc=d1; page=5\n";
const first = <A, E>(stream: Stream.Stream<SubscriptionEvent<A>, E>) => Effect.runPromise(stream.pipe(Stream.take(1), Stream.runCollect)).then(([e]) => e!.value);

/**
 * Citation health the test sets by hand, as a check of the note's text as it
 * is when set: each marker's result carries that marker's key.
 */
const fakeHealth = (textNow: () => string | undefined) => {
  const byId = new Map<string, FootnoteResult>();
  const listeners = new Set<() => void>();
  const service: CitationHealthService = {
    results: (_dossierId, p) => (p === path ? { checking: false, byId } : undefined),
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    idle: async () => {},
    close: () => {},
  };
  /** A footnote's state (each of its markers has it), or each of its markers' (the footnote then has the worst). */
  const set = (states: Record<string, CheckResult["state"] | ReadonlyArray<CheckResult["state"]>>) => {
    byId.clear();
    const result = (state: CheckResult["state"]): CheckResult => ({ state, detail: "", checkedAt: "2026-12-08T10:00:00.000Z" });
    const text = textNow() ?? "";
    for (const [id, state] of Object.entries(states)) {
      const keys = markersIn(text, id).map((m) => m.key);
      const each = typeof state === "string" ? keys.map(() => state) : state;
      const worst = typeof state === "string" ? state : each.includes("broken") ? "broken" : each.includes("toCheck") ? "toCheck" : "verified";
      byId.set(id, { ...result(worst), markers: each.map((s, i) => ({ ...result(s), key: keys[i]! })) });
    }
    for (const listener of listeners) listener();
  };
  return { service, set };
};

const setUp = async () => {
  const store = await openStore(temp());
  let clock = Date.UTC(2026, 11, 8, 10);
  const edited: Array<string> = [];
  const health = fakeHealth(() => store.fileText("EXB", path));
  const workspace = await Effect.runPromise(
    makeWorkspace({
      store,
      dataProviders: fakeGateway([{ id: "ceewire" }]).dataProviders,
      gatewayConfigPath: "/nowhere/gateway.json",
      researchFolder: temp(),
      now: () => new Date(clock),
      health: health.service,
      onNoteEdited: (_dossierId, p) => edited.push(p),
    }),
  );
  await Effect.runPromise(workspace.createDossier({ issuerId: "ceewire:iss-1" }, { deviceId: "dev-1" }));
  store.writeFile("EXB", path, note(body), session, new Date(clock));
  health.set({ s1: "verified", s2: "verified" });
  const minutes = (n: number) => {
    clock += n * 60_000;
  };
  let request = 0;
  const stamp = () => ({ deviceId: "dev-1", requestId: `r_${String(request++).padStart(16, "0")}` });
  const mark = (status: NoteStatus, base = store.fileHeads("EXB", path)!, p = path, requestStamp = stamp()) =>
    Effect.runPromiseExit(workspace.setReview({ dossierId: "EXB", path: p, base, status }, requestStamp));
  /** Inserts `insert` after `after` in the note's text, as the analyst. */
  const edit = (after: string, insert: string) => {
    const text = store.fileText("EXB", path)!;
    const at = text.indexOf(after) + after.length;
    return Effect.runPromise(
      workspace.editNote({ dossierId: "EXB", path, base: store.fileHeads("EXB", path)!, changes: [{ from: at, to: at, insert }] }, stamp()),
    );
  };
  const view = () => first(workspace.watchNote("EXB", path));
  const evidence = async () => (await first(workspace.watchDossier("EXB"))).evidence[0]!.latest;
  return { store, workspace, edited, health, minutes, stamp, mark, edit, view, evidence, now: () => new Date(clock) };
};

test("Mark reviewed writes status: reviewed as the analyst's change and remembers the version", async () => {
  const { store, workspace, edited, minutes, mark, view, evidence } = await setUp();
  minutes(30);
  assert.ok(Exit.isSuccess(await mark("reviewed")));

  assert.equal(store.fileText("EXB", path), note(body, "reviewed"));
  assert.deepEqual(edited, [path]);
  const seen = await view();
  assert.equal(seen.status, "reviewed");
  const history = await first(workspace.watchHistory("EXB", path));
  assert.deepEqual(history.versions.map((v) => [v.author._tag, v.kind]), [["Analyst", "reviewed"], ["Agent", "created"]]);
  // The reviewed version is the one the analyst saw: the session's.
  assert.deepEqual(seen.review, { device: "dev-1", at: "2026-12-08T10:30:00.000Z", version: history.versions[1]!.id, changedSince: false });
  assert.deepEqual((await evidence()).review, seen.review);
  // The status line is the analyst's text (on disk, analyst markers only wrap the body).
  assert.equal(seen.authorship.some((r) => r.author._tag === "Analyst" && r.from < seen.bodyStart), true);
  await store.close();
});

test("the analyst's own edits keep the review; a session's change says it changed since", async () => {
  const { store, minutes, mark, edit, view, evidence, now } = await setUp();
  await mark("reviewed");
  minutes(1);
  await edit("Insurance", " sold");
  assert.equal((await view()).review?.changedSince, false);

  minutes(5);
  store.writeFile("EXB", path, store.fileText("EXB", path)!.replace("78%", "79%"), session, now());
  const changed = await view();
  assert.equal(changed.status, "reviewed");
  assert.equal(changed.review?.changedSince, true);
  assert.equal((await evidence()).review?.changedSince, true);
  await store.close();
});

test("a change on disk says changed since too", async () => {
  const { store, mark, view, now } = await setUp();
  await mark("reviewed");
  store.writeFile("EXB", path, `${store.fileText("EXB", path)!}\nAsk IR.\n`, { _tag: "Disk" }, now());
  assert.equal((await view()).review?.changedSince, true);
  await store.close();
});

test("⇧R on a note that changed since marks the new version reviewed; on any other reviewed note it goes back to draft", async () => {
  const { store, workspace, minutes, mark, view, now } = await setUp();
  await mark("reviewed");
  minutes(1);
  store.writeFile("EXB", path, store.fileText("EXB", path)!.replace("78%", "79%"), session, now());
  const before = (await view()).review!;

  minutes(1);
  assert.ok(Exit.isSuccess(await mark("reviewed")));
  const again = (await view()).review!;
  assert.equal(again.changedSince, false);
  assert.notEqual(again.version, before.version);
  assert.equal(store.fileText("EXB", path), note(body.replace("78%", "79%"), "reviewed"));

  // Already reviewed and unchanged: nothing to do.
  const heads = store.fileHeads("EXB", path);
  await mark("reviewed");
  assert.deepEqual(store.fileHeads("EXB", path), heads);

  minutes(1);
  await mark("draft");
  const draft = await view();
  assert.equal(draft.status, "draft");
  assert.equal(draft.review, undefined);
  assert.equal(store.fileText("EXB", path), note(body.replace("78%", "79%"), "draft"));
  const history = await first(workspace.watchHistory("EXB", path));
  assert.deepEqual(history.versions.map((v) => v.kind), ["markedDraft", "reviewed", "edited", "reviewed", "created"]);
  // A draft stays a draft.
  const draftHeads = store.fileHeads("EXB", path);
  await mark("draft");
  assert.deepEqual(store.fileHeads("EXB", path), draftHeads);
  await store.close();
});

test("marking at the version the analyst saw: a session's concurrent write is changed since, and History opens before it", async () => {
  const { store, workspace, minutes, mark, view, now } = await setUp();
  const seen = store.fileHeads("EXB", path)!;
  minutes(1);
  store.writeFile("EXB", path, store.fileText("EXB", path)!.replace("78%", "79%"), session, now());
  minutes(1);
  await mark("reviewed", seen);
  const after = await view();
  assert.equal(after.text, note(body.replace("78%", "79%"), "reviewed"));
  assert.equal(after.review?.changedSince, true);
  // The reviewed version is the text the analyst saw, and the session's change comes after it.
  const reviewed = await first(workspace.watchVersion("EXB", path, after.review!.version));
  assert.match(reviewed.text, /78%/);
  assert.equal(reviewed.latest, false);
  await store.close();
});

test("a status line a session changed meanwhile doesn't garble the mark", async () => {
  const { store, mark, view, now } = await setUp();
  const seen = store.fileHeads("EXB", path)!;
  store.writeFile("EXB", path, note(body, "final"), session, now());
  await mark("reviewed", seen);
  const after = await view();
  assert.equal(after.text, note(body, "reviewed"));
  assert.deepEqual([after.status, after.review?.changedSince], ["reviewed", true]);
  // And the other way: the note went to draft by a change on disk after the analyst saw it reviewed.
  await mark("reviewed");
  const reviewedAt = store.fileHeads("EXB", path)!;
  store.writeFile("EXB", path, note(body, "draft"), { _tag: "Disk" }, now());
  await mark("reviewed", reviewedAt);
  assert.deepEqual([(await view()).status, store.fileText("EXB", path)], ["reviewed", note(body, "reviewed")]);
  await store.close();
});

test("a citation that becomes flagged says changed since; one already flagged when marked doesn't", async () => {
  const { store, health, mark, view } = await setUp();
  health.set({ s1: "broken", s2: "verified" });
  await mark("reviewed");
  assert.equal((await view()).review?.changedSince, false);
  // s2 is being checked again: no result yet.
  health.set({ s1: "broken" });
  assert.equal((await view()).review?.changedSince, false);
  health.set({ s1: "broken", s2: "toCheck" });
  assert.equal((await view()).review?.changedSince, true);
  // Marking again takes in what's flagged now.
  await mark("reviewed");
  assert.equal((await view()).review?.changedSince, false);
  await store.close();
});

test("a note a session wrote as reviewed has no review of the analyst's; ⇧R sets it to draft; a draft written on disk undoes a mark", async () => {
  const { store, mark, view, now } = await setUp();
  store.writeFile("EXB", path, note(body, "reviewed"), session, now());
  const seen = await view();
  assert.deepEqual([seen.status, seen.review], ["reviewed", undefined]);
  await mark("draft");
  assert.equal((await view()).status, "draft");
  // The analyst's mark, undone in a text editor (a session's writes keep it: see analyst-guard), no longer counts.
  await mark("reviewed");
  store.writeFile("EXB", path, note(body, "draft"), { _tag: "Disk" }, now());
  assert.deepEqual([(await view()).status, (await view()).review], ["draft", undefined]);
  await store.close();
});

test("only evidence notes are reviewed: calc files, deleted notes and unknown versions are refused; a retry does nothing twice", async () => {
  const { store, workspace, mark, stamp, now } = await setUp();
  const calc = "calcs/2026-12-08-business-model.md";
  store.writeFile("EXB", calc, "# Calcs\n", session, now());
  const refusal = (p: string, base: ReadonlyArray<string>) =>
    Effect.runPromise(Effect.flip(workspace.setReview({ dossierId: "EXB", path: p, base, status: "reviewed" }, stamp())));

  assert.deepEqual(await refusal(calc, store.fileHeads("EXB", calc)!), new NoteEditRefused({ dossierId: "EXB", path: calc, reason: "notEditable" }));
  assert.equal(((await refusal(path, ["00".repeat(32)])) as NoteEditRefused).reason, "unknownVersion");
  assert.equal((await refusal("notes/nope.md", store.fileHeads("EXB", path)!))._tag, "NoteNotFound");

  const retried = stamp();
  const base = store.fileHeads("EXB", path)!;
  await mark("reviewed", base, path, retried);
  const heads = store.fileHeads("EXB", path);
  await mark("reviewed", base, path, retried);
  assert.deepEqual(store.fileHeads("EXB", path), heads);

  store.removeFile("EXB", path, { _tag: "Disk" }, now());
  assert.equal(((await refusal(path, store.fileHeads("EXB", path)!)) as NoteEditRefused).reason, "removed");
  await store.close();
});

test("a mark that splits a session's version re-reads authorship: its later passage belongs to the later version", async () => {
  const { store, workspace, mark, view, now } = await setUp();
  const seen = store.fileHeads("EXB", path)!;
  store.writeFile("EXB", path, `${store.fileText("EXB", path)!}\nPeers trade at 0.9x.\n`, session, now());
  // Watched in between, so authorship was replayed with both writes in one version.
  const before = await view();
  assert.equal(new Set(before.authorship.map((r) => r.version)).size, 1);
  await mark("reviewed", seen);
  const after = await view();
  const peers = after.authorship.find((r) => after.text.slice(r.from, r.to).includes("Peers"))!;
  assert.notEqual(peers.version, after.review!.version);
  const history = await first(workspace.watchHistory("EXB", path));
  assert.deepEqual(history.versions.map((v) => v.kind), ["reviewed", "edited", "created"]);
  assert.equal(peers.version, history.versions[1]!.id);
  await store.close();
});

test("setting a note back to draft doesn't split History versions", async () => {
  const { store, workspace, mark, now } = await setUp();
  store.writeFile("EXB", path, note(body, "reviewed"), session, now());
  const seen = store.fileHeads("EXB", path)!;
  store.writeFile("EXB", path, `${note(body, "reviewed")}\nPeers.\n`, session, now());
  await mark("draft", seen);
  const history = await first(workspace.watchHistory("EXB", path));
  assert.deepEqual(history.versions.map((v) => v.kind), ["markedDraft", "created"]);
  await store.close();
});

test("a citation the analyst added or changed since, once flagged, keeps the review: it's their own edit", async () => {
  const { store, health, mark, edit, view } = await setUp();
  await mark("reviewed");
  // A new citation of theirs, which the check can't confirm.
  await edit("Insurance[^s2]", " Sold in 2025[^s3].");
  await edit("page=5\n", "[^s3]: provider=ceewire; doc=d1; page=9\n");
  health.set({ s1: "verified", s2: "verified", s3: "toCheck" });
  assert.equal((await view()).review?.changedSince, false);
  // A locator they changed, flagged on the check that follows.
  await edit("page=5", "1");
  health.set({ s1: "verified", s2: "toCheck", s3: "toCheck" });
  assert.equal((await view()).review?.changedSince, false);
  // A source they reviewed, flagged on a recheck: changed since.
  health.set({ s1: "broken", s2: "toCheck", s3: "toCheck" });
  assert.equal((await view()).review?.changedSince, true);
  assert.match(store.fileText("EXB", path)!, /page=51/);
  await store.close();
});

test("health is per marker: another marker of a flagged footnote, flagged on a recheck, says changed since; one the analyst added doesn't", async () => {
  const { store, health, mark, edit, view } = await setUp();
  // Two markers on s1 when marked; the second is flagged.
  await edit("78% of MICB[^s1].", " Its stake is worth 1,234[^s1].");
  health.set({ s1: ["verified", "broken"], s2: "verified" });
  await mark("reviewed");
  assert.equal((await view()).review?.changedSince, false);

  // The analyst adds a third marker on s1, which the check flags: their own edit.
  await edit("worth 1,234[^s1].", " Bought at 5,678[^s1].");
  health.set({ s1: ["verified", "broken", "toCheck"], s2: "verified" });
  assert.equal((await view()).review?.changedSince, false);

  // A recheck flags the first marker, which they reviewed unflagged.
  health.set({ s1: ["toCheck", "broken", "toCheck"], s2: "verified" });
  assert.equal((await view()).review?.changedSince, true);
  await mark("reviewed");
  assert.equal((await view()).review?.changedSince, false);
  await store.close();
});

test("a marker the analyst inserts above flagged ones while the recheck runs is checking; the others keep their own state and the review", async () => {
  const { store, health, mark, edit, view } = await setUp();
  await edit("78% of MICB[^s1].", " Its stake is worth 1,234[^s1].");
  health.set({ s1: ["verified", "broken"], s2: "verified" });
  await mark("reviewed");
  // No recheck yet: the results are the previous text's.
  await edit("# Business model\n\n", "Staff 5,000[^s1].\n\n");
  const seen = await view();
  assert.deepEqual(seen.citations.find((c) => c.id === "s1")?.markers?.map((m) => m.health?.state), ["checking", "verified", "broken"]);
  assert.equal(seen.review?.changedSince, false);
  await store.close();
});

test("⇧R while the recheck of a session's write runs remembers the markers that were flagged, not the ones in their place", async () => {
  const { store, health, mark, edit, view, now } = await setUp();
  await edit("78% of MICB[^s1].", " Its stake is worth 1,234[^s1].");
  health.set({ s1: ["verified", "broken"], s2: "verified" });
  await mark("reviewed");
  // A session adds a marker above both; its recheck hasn't run when the analyst marks the note again.
  store.writeFile("EXB", path, store.fileText("EXB", path)!.replace("DUH holds", "Staff 5,000[^s1]. DUH holds"), session, now());
  assert.equal((await view()).review?.changedSince, true);
  await mark("reviewed");
  assert.equal((await view()).review?.changedSince, false);
  // The recheck finds what was flagged when marked still flagged, and the new marker verified.
  health.set({ s1: ["verified", "verified", "broken"], s2: "verified" });
  assert.equal((await view()).review?.changedSince, false);
  await store.close();
});

test("two markers of one footnote with the same figures are told apart: the one reviewed unflagged, flagged on a recheck, says changed since", async () => {
  const { store, health, mark, edit, view } = await setUp();
  // Neither marker has a figure: both used to be `s1@`.
  await edit("78% of MICB[^s1].", " Its stake is held directly[^s1].");
  health.set({ s1: ["verified", "broken"], s2: "verified" });
  await mark("reviewed");
  assert.equal((await view()).review?.changedSince, false);
  // An edit elsewhere in the note doesn’t make them new markers.
  await edit("Insurance[^s2].", " More below.");
  health.set({ s1: ["broken", "broken"], s2: "verified" });
  assert.equal((await view()).review?.changedSince, true);
  await store.close();
});

test("a mark from before markers were judged one by one (it lists footnotes) flags a footnote only when none of its markers verify", async () => {
  const { store, health, edit, view } = await setUp();
  await edit("78% of MICB[^s1].", " Its stake is worth 1,234[^s1]. Bought at 5,678[^s1].");
  health.set({ s1: "verified", s2: "verified" });
  // As main wrote it: the flagged footnotes, none here.
  const text = store.fileText("EXB", path)!;
  store.markReview("EXB", path, store.fileHeads("EXB", path)!, fieldChange(text, "status", "reviewed"), { _tag: "Analyst", device: "dev-1" }, {
    review: "reviewed",
    flagged: [],
    at: new Date(Date.UTC(2026, 11, 8, 11)),
  });
  // One of s1's three markers is flagged now; main judged s1 verified when any of its figures was found.
  health.set({ s1: ["verified", "toCheck", "verified"], s2: "verified" });
  assert.equal((await view()).review?.changedSince, false);
  health.set({ s1: ["toCheck", "toCheck", "broken"], s2: "verified" });
  assert.equal((await view()).review?.changedSince, true);
  await store.close();
});

test("a mark made now with nothing flagged says changed since when one marker of a footnote is flagged", async () => {
  const { store, health, edit, mark, view } = await setUp();
  await edit("78% of MICB[^s1].", " Its stake is worth 1,234[^s1]. Bought at 5,678[^s1].");
  health.set({ s1: "verified", s2: "verified" });
  await mark("reviewed");
  health.set({ s1: ["verified", "toCheck", "verified"], s2: "verified" });
  assert.equal((await view()).review?.changedSince, true);
  await store.close();
});
