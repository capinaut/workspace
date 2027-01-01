import { test } from "node:test";
import assert from "node:assert/strict";
import { setTimeout as sleep } from "node:timers/promises";
import type { ThesisEdit } from "@capinaut/contracts";
import { type DraftEditResult, editKey, makeDraftEdits } from "../src/draft-edits.ts";

const claim = (id: string, value: string): ThesisEdit => ({ _tag: "SetItem", list: "pillars", id, field: "text", value });
const verdict = (value: string): ThesisEdit => ({ _tag: "SetField", field: "verdict", value });
const ok: DraftEditResult = { ok: true, value: {} };
const no = (_tag: string, reason?: string): DraftEditResult => ({ ok: false, error: { _tag, ...(reason ? { reason } : {}) } });

const host = (answer: (edit: ThesisEdit, n: number) => DraftEditResult | Promise<DraftEditResult> = () => ok) => {
  const sent: Array<{ readonly edit: ThesisEdit; readonly requestId: string }> = [];
  const edits = makeDraftEdits({
    send: async (edit, requestId) => {
      sent.push({ edit, requestId });
      return answer(edit, sent.length);
    },
    problemOf: (e) => e.reason ?? e._tag,
    delayMs: 15,
    retryMs: 5,
  });
  return { sent, edits, said: () => sent.map(({ edit }) => ("value" in edit ? edit.value : edit._tag)) };
};

test("typing is sent once it stops, with each field's last text, in the order the fields were changed", async () => {
  const { edits, said } = host();
  edits.typed(claim("p1", "Cap"));
  edits.typed(claim("p2", "Low"));
  edits.typed(claim("p1", "Capital"));
  assert.deepEqual(said(), []);
  assert.equal(edits.getSnapshot().waiting.size, 2);
  await sleep(40);
  assert.deepEqual(said(), ["Capital", "Low"]);
  assert.equal(edits.getSnapshot().waiting.size, 0);
});

test("a whole change goes at once, after what was typed before it", async () => {
  const { edits, said } = host();
  edits.typed(claim("p1", "Capital"));
  assert.deepEqual(await edits.made(verdict("buy")), ok);
  assert.deepEqual(said(), ["Capital", "buy"]);
});

test("one change is on its way at a time; typing meanwhile waits for it", async () => {
  let answer = (_: DraftEditResult) => {};
  const { edits, said } = host((_, n) => (n === 1 ? new Promise((resolve) => (answer = resolve)) : ok));
  void edits.made(claim("p1", "First"));
  edits.typed(claim("p1", "Second"));
  await sleep(30);
  assert.deepEqual(said(), ["First"]);
  assert.deepEqual(edits.getSnapshot().waiting.get("pillars/p1/text"), { edit: claim("p1", "Second") });
  answer(ok);
  await edits.flush();
  assert.deepEqual(said(), ["First", "Second"]);
});

test("a dropped connection loses nothing: the same request is sent until the Host answers", async () => {
  const { edits, sent } = host((_, n) => (n < 3 ? no("Disconnected") : ok));
  edits.typed(claim("p1", "Kept"));
  await edits.flush();
  assert.equal(sent.length, 3);
  assert.equal(new Set(sent.map((s) => s.requestId)).size, 1);
});

test("a refused change stays with why, holds nothing up, and the field's next change tries again", async () => {
  const { edits, said } = host((edit) => ("value" in edit && edit.value === "maybe" ? no("ThesisDraftEditRefused", "badValue") : ok));
  void edits.made(verdict("maybe"));
  await edits.made(claim("p1", "Capital"));
  assert.deepEqual([...edits.getSnapshot().waiting], [["field/verdict", { edit: verdict("maybe"), problem: "badValue" }]]);
  await edits.made(verdict("hold"));
  assert.deepEqual(said(), ["maybe", "Capital", "hold"]);
  assert.equal(edits.getSnapshot().waiting.size, 0);
});

test("discarding the draft forgets what's waiting; closing the desk still sends it", async () => {
  const one = host();
  one.edits.typed(claim("p1", "Gone"));
  one.edits.clear();
  await sleep(30);
  assert.deepEqual(one.said(), []);
  const two = host();
  two.edits.typed(claim("p1", "Sent"));
  two.edits.close();
  assert.deepEqual(two.said(), ["Sent"]);
});

test("adding twice adds two", async () => {
  const { edits, said } = host();
  const add: ThesisEdit = { _tag: "AddItem", list: "pillars" };
  await Promise.all([edits.made(add), edits.made(add)]);
  assert.deepEqual(said(), ["AddItem", "AddItem"]);
  assert.notEqual(editKey({ _tag: "SetCites", of: "price", labels: [] }), editKey({ _tag: "SetCites", of: { list: "pillars", id: "p1" }, labels: [] }));
});
