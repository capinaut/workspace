import { test } from "node:test";
import assert from "node:assert/strict";
import type { CitationFixPreview } from "@capinaut/contracts";
import { fixFlow, fixFlowAway, idleFix, type FixState } from "../src/fix-flow.ts";

const preview: CitationFixPreview = {
  file: "notes/2026-12-08-business-model.md",
  base: ["h1"],
  removed: ["[^s2]: provider=ceewire; doc=d1; page=8 (provider locator, report pp.156–158)"],
  added: ["<!-- analyst 2026-12-21 -->", "[^s2]: provider=ceewire; doc=d1; page=85", "<!-- /analyst -->"],
  inPlace: true,
  spot: { page: 85 },
  fingerprint: "f1",
};

const run = (state: FixState, ...events: Parameters<typeof fixFlow>[1][]) =>
  events.reduce<{ state: FixState; run?: string; handled: boolean }>((last, event) => fixFlow(last.state, event, "useSpot", true), { state, handled: false });

test("⏎ previews the change, ⏎ again applies it, and after it's applied ⏎ goes to the next flagged citation", () => {
  const asked = fixFlow(idleFix, { _tag: "Enter" }, "useSpot");
  assert.deepEqual(asked, { state: { step: "previewing" }, run: "preview", handled: true });
  const shown = fixFlow(asked.state, { _tag: "Previewed", preview }, "useSpot");
  assert.deepEqual(shown.state, { step: "confirm", preview });
  const applying = fixFlow(shown.state, { _tag: "Enter" }, "useSpot");
  assert.deepEqual(applying, { state: { step: "applying", preview }, run: "apply", handled: true });
  const done = fixFlow(applying.state, { _tag: "Applied", checkedAt: "2026-12-21T10:00:00Z" }, "useSpot");
  assert.deepEqual(done.state, { step: "done", preview, checkedAt: "2026-12-21T10:00:00Z" });
  assert.deepEqual(fixFlow(done.state, { _tag: "Enter" }, "useSpot", true), { state: done.state, run: "next", handled: true });
});

test("Esc cancels the shown change, and only then: otherwise it's left to close the viewer", () => {
  const shown = run(idleFix, { _tag: "Enter" }, { _tag: "Previewed", preview });
  assert.deepEqual(fixFlow(shown.state, { _tag: "Escape" }, "useSpot"), { state: idleFix, handled: true });
  assert.equal(fixFlow(idleFix, { _tag: "Escape" }, "useSpot").handled, false);
  const done = run(shown.state, { _tag: "Enter" }, { _tag: "Applied", checkedAt: undefined });
  assert.equal(fixFlow(done.state, { _tag: "Escape" }, "useSpot").handled, false);
});

test("⏎ does nothing when there's no spot to use, or while the Host is working", () => {
  for (const offer of ["pickOnly", "none"] as const) assert.deepEqual(fixFlow(idleFix, { _tag: "Enter" }, offer), { state: idleFix, handled: false });
  const previewing = run(idleFix, { _tag: "Enter" });
  assert.deepEqual(fixFlow(previewing.state, { _tag: "Enter" }, "useSpot"), { state: previewing.state, handled: true });
  const applying = run(previewing.state, { _tag: "Previewed", preview }, { _tag: "Enter" });
  assert.deepEqual(fixFlow(applying.state, { _tag: "Enter" }, "useSpot"), { state: applying.state, handled: true });
});

test("a refused preview or fix goes back to the start with the problem; ⏎ tries again", () => {
  const failed = run(idleFix, { _tag: "Enter" }, { _tag: "Previewed", preview }, { _tag: "Enter" }, { _tag: "Failed", problem: "It changed since." });
  assert.deepEqual(failed.state, { step: "idle", problem: "It changed since." });
  assert.equal(fixFlow(failed.state, { _tag: "Enter" }, "useSpot").run, "preview");
  // A result that comes after Esc cancelled is dropped.
  assert.deepEqual(fixFlow(idleFix, { _tag: "Previewed", preview }, "useSpot").state, idleFix);
});

test("Esc while the fix is being applied is the banner's: it doesn't close the viewer, and the fix still lands", () => {
  const applying = run(idleFix, { _tag: "Enter" }, { _tag: "Previewed", preview }, { _tag: "Enter" });
  assert.deepEqual(fixFlow(applying.state, { _tag: "Escape" }, "useSpot"), { state: applying.state, handled: true });
});

test("on the last flagged citation, ⏎ after a fix goes nowhere: there's no next", () => {
  const done = run(idleFix, { _tag: "Enter" }, { _tag: "Previewed", preview }, { _tag: "Enter" }, { _tag: "Applied", checkedAt: undefined });
  assert.deepEqual(fixFlow(done.state, { _tag: "Enter" }, "useSpot", false), { state: done.state, handled: false });
});

test("checked again after the fix and still flagged, the banner says what's wrong again; verified, it stays fixed", () => {
  const done = run(idleFix, { _tag: "Enter" }, { _tag: "Previewed", preview }, { _tag: "Enter" }, { _tag: "Applied", checkedAt: "2026-12-21T10:00:00Z" });
  // The result from before the fix, seen again: still the fix's.
  assert.deepEqual(fixFlow(done.state, { _tag: "Checked", checkedAt: "2026-12-21T10:00:00Z", flagged: true }, "useSpot").state, done.state);
  assert.deepEqual(fixFlow(done.state, { _tag: "Checked", checkedAt: "2026-12-21T10:05:00Z", flagged: false }, "useSpot").state, done.state);
  assert.deepEqual(fixFlow(done.state, { _tag: "Checked", checkedAt: "2026-12-21T10:05:00Z", flagged: true }, "useSpot"), { state: idleFix, handled: false });
  // A footnote new with the fix had no result: its first is the recheck.
  const moved = run(idleFix, { _tag: "Enter" }, { _tag: "Previewed", preview }, { _tag: "Enter" }, { _tag: "Applied", checkedAt: undefined });
  assert.deepEqual(fixFlow(moved.state, { _tag: "Checked", checkedAt: "2026-12-21T10:05:00Z", flagged: true }, "useSpot").state, idleFix);
  // Before a fix, a recheck changes nothing in the flow.
  assert.deepEqual(fixFlow(idleFix, { _tag: "Checked", checkedAt: "2026-12-21T10:05:00Z", flagged: true }, "useSpot"), { state: idleFix, handled: false });
});

test("⏎ on a focused button other than the banner's own is that button's", () => {
  for (const state of [idleFix, run(idleFix, { _tag: "Enter" }, { _tag: "Previewed", preview }).state])
    assert.deepEqual(fixFlow(state, { _tag: "Enter", onOtherControl: true }, "useSpot", true), { state, handled: false });
  const done = run(idleFix, { _tag: "Enter" }, { _tag: "Previewed", preview }, { _tag: "Enter" }, { _tag: "Applied", checkedAt: undefined });
  assert.deepEqual(fixFlow(done.state, { _tag: "Enter", onOtherControl: true }, "useSpot", true), { state: done.state, handled: false });
});

test("rechecked and still flagged while the fix was being applied, the banner says what's wrong once it's applied", () => {
  const applying = run(idleFix, { _tag: "Enter" }, { _tag: "Previewed", preview }, { _tag: "Enter" });
  // The fix was sent with the result checked at 10:00; the next one comes in before it's applied.
  const rechecked = fixFlow(applying.state, { _tag: "Checked", checkedAt: "2026-12-21T10:05:00Z", flagged: true }, "useSpot");
  assert.deepEqual(fixFlow(rechecked.state, { _tag: "Applied", checkedAt: "2026-12-21T10:00:00Z" }, "useSpot").state, idleFix);
  // Verified by then, it stays fixed; a result already seen at the fix isn't a recheck.
  const verified = fixFlow(rechecked.state, { _tag: "Checked", checkedAt: "2026-12-21T10:06:00Z", flagged: false }, "useSpot");
  assert.equal(fixFlow(verified.state, { _tag: "Applied", checkedAt: "2026-12-21T10:00:00Z" }, "useSpot").state.step, "done");
  const same = fixFlow(applying.state, { _tag: "Checked", checkedAt: "2026-12-21T10:00:00Z", flagged: true }, "useSpot");
  assert.equal(fixFlow(same.state, { _tag: "Applied", checkedAt: "2026-12-21T10:00:00Z" }, "useSpot").state.step, "done");
});

test("a result that comes after the analyst left the citation still settles it: coming back never finds it stuck on Applying", () => {
  const previewing = run(idleFix, { _tag: "Enter" });
  const applying = run(previewing.state, { _tag: "Previewed", preview }, { _tag: "Enter" });
  assert.deepEqual(fixFlowAway(applying.state, { _tag: "Applied", checkedAt: "2026-12-21T10:00:00Z" }), {
    step: "done",
    preview,
    checkedAt: "2026-12-21T10:00:00Z",
  });
  assert.deepEqual(fixFlowAway(applying.state, { _tag: "Failed", problem: "It changed since." }), { step: "idle", problem: "It changed since." });
  // A change shown to no one isn't kept to apply on return.
  assert.deepEqual(fixFlowAway(previewing.state, { _tag: "Previewed", preview }), idleFix);
  assert.deepEqual(fixFlowAway(previewing.state, { _tag: "Failed", problem: "No spot." }), { step: "idle", problem: "No spot." });
});

const pick = { _tag: "Source", path: "notes/2026-12-08-business-model.md", citationId: "s1" } as const;

test("P opens the cite picker; a pick previews the change for it, ⏎ applies it; Esc goes back a step", () => {
  for (const offer of ["useSpot", "pickOnly"] as const) {
    assert.deepEqual(fixFlow(idleFix, { _tag: "Pick" }, offer), { state: { step: "picking" }, handled: true });
  }
  assert.deepEqual(fixFlow(idleFix, { _tag: "Pick" }, "none"), { state: idleFix, handled: false });
  const picking = fixFlow(idleFix, { _tag: "Pick" }, "pickOnly").state;
  // Esc closes the picker, back to the banner.
  assert.deepEqual(fixFlow(picking, { _tag: "Escape" }, "pickOnly"), { state: idleFix, handled: true });
  // ⏎ in the picker is the picker's own.
  assert.deepEqual(fixFlow(picking, { _tag: "Enter" }, "pickOnly"), { state: picking, handled: false });

  const asked = fixFlow(picking, { _tag: "Picked", pick }, "pickOnly");
  assert.deepEqual(asked, { state: { step: "previewing", pick }, run: "preview", handled: false });
  const shown = fixFlow(asked.state, { _tag: "Previewed", preview }, "pickOnly");
  assert.deepEqual(shown.state, { step: "confirm", preview, pick });
  // Esc on a pick's change goes back to the picker, to pick another.
  assert.deepEqual(fixFlow(shown.state, { _tag: "Escape" }, "pickOnly"), { state: { step: "picking" }, handled: true });
  const applying = fixFlow(shown.state, { _tag: "Enter" }, "pickOnly");
  assert.deepEqual(applying, { state: { step: "applying", preview, pick }, run: "apply", handled: true });
  assert.deepEqual(fixFlow(applying.state, { _tag: "Applied", checkedAt: undefined }, "pickOnly").state, { step: "done", preview, checkedAt: undefined });
});

test("a pick is only taken while the picker is open", () => {
  assert.deepEqual(fixFlow(idleFix, { _tag: "Picked", pick }, "pickOnly"), { state: idleFix, handled: false });
});
