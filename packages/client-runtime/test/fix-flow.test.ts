import { test } from "node:test";
import assert from "node:assert/strict";
import type { CitationFixPreview } from "@capinaut/contracts";
import { fixFlow, idleFix, type FixState } from "../src/fix-flow.ts";

const preview: CitationFixPreview = {
  file: "notes/2026-12-08-business-model.md",
  base: ["h1"],
  removed: ["[^s2]: provider=ceewire; doc=d1; page=8 (provider locator, report pp.156–158)"],
  added: ["<!-- analyst 2026-12-21 -->", "[^s2]: provider=ceewire; doc=d1; page=85", "<!-- /analyst -->"],
  inPlace: true,
  spot: { page: 85 },
};

const run = (state: FixState, ...events: Parameters<typeof fixFlow>[1][]) =>
  events.reduce<{ state: FixState; run?: string; handled: boolean }>((last, event) => fixFlow(last.state, event, "useSpot"), { state, handled: false });

test("⏎ previews the change, ⏎ again applies it, and after it's applied ⏎ goes to the next flagged citation", () => {
  const asked = fixFlow(idleFix, { _tag: "Enter" }, "useSpot");
  assert.deepEqual(asked, { state: { step: "previewing" }, run: "preview", handled: true });
  const shown = fixFlow(asked.state, { _tag: "Previewed", preview }, "useSpot");
  assert.deepEqual(shown.state, { step: "confirm", preview });
  const applying = fixFlow(shown.state, { _tag: "Enter" }, "useSpot");
  assert.deepEqual(applying, { state: { step: "applying", preview }, run: "apply", handled: true });
  const done = fixFlow(applying.state, { _tag: "Applied" }, "useSpot");
  assert.deepEqual(done.state, { step: "done", preview });
  assert.deepEqual(fixFlow(done.state, { _tag: "Enter" }, "useSpot"), { state: done.state, run: "next", handled: true });
});

test("Esc cancels the shown change, and only then: otherwise it's left to close the viewer", () => {
  const shown = run(idleFix, { _tag: "Enter" }, { _tag: "Previewed", preview });
  assert.deepEqual(fixFlow(shown.state, { _tag: "Escape" }, "useSpot"), { state: idleFix, handled: true });
  assert.equal(fixFlow(idleFix, { _tag: "Escape" }, "useSpot").handled, false);
  const done = run(shown.state, { _tag: "Enter" }, { _tag: "Applied" });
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
