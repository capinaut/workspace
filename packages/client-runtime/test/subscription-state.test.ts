import { test } from "node:test";
import assert from "node:assert/strict";
import { applyEvent, emptySubscription, resumeFrom } from "../src/subscription-state.ts";

test("a snapshot sets the value and where to resume from", () => {
  const state = applyEvent(emptySubscription<number>(), { _tag: "Snapshot", epoch: "e1", seq: 4, value: 10 });
  assert.notEqual(state, "gap");
  if (state === "gap") return;
  assert.equal(state.value, 10);
  assert.deepEqual(resumeFrom(state), { epoch: "e1", seq: 4 });
});

test("numbered updates apply in order", () => {
  let state = applyEvent(emptySubscription<number>(), { _tag: "Snapshot", epoch: "e1", seq: 4, value: 10 });
  if (state === "gap") throw new Error("unexpected gap");
  state = applyEvent(state, { _tag: "Update", epoch: "e1", seq: 5, value: 11 });
  if (state === "gap") throw new Error("unexpected gap");
  assert.equal(state.value, 11);
  assert.deepEqual(resumeFrom(state), { epoch: "e1", seq: 5 });
});

test("a missing update, an update from another epoch, or one before any snapshot is a gap", () => {
  const start = applyEvent(emptySubscription<number>(), { _tag: "Snapshot", epoch: "e1", seq: 4, value: 10 });
  if (start === "gap") throw new Error("unexpected gap");
  assert.equal(applyEvent(start, { _tag: "Update", epoch: "e1", seq: 6, value: 12 }), "gap");
  assert.equal(applyEvent(start, { _tag: "Update", epoch: "e2", seq: 5, value: 12 }), "gap");
  assert.equal(applyEvent(emptySubscription<number>(), { _tag: "Update", epoch: "e1", seq: 1, value: 1 }), "gap");
});

test("nothing received yet means no resume point", () => {
  assert.equal(resumeFrom(emptySubscription()), undefined);
});

test("snapshots are counted, so a resume that needed none can be told apart", () => {
  let state = applyEvent(emptySubscription<number>(), { _tag: "Snapshot", epoch: "e1", seq: 1, value: 1 });
  if (state === "gap") throw new Error("unexpected gap");
  state = applyEvent(state, { _tag: "Snapshot", epoch: "e2", seq: 0, value: 2 });
  if (state === "gap") throw new Error("unexpected gap");
  assert.equal(state.snapshots, 2);
});
