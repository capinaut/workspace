import { test } from "node:test";
import assert from "node:assert/strict";
import type { TextChange } from "@capinaut/contracts";
import { applyChanges, diffChanges, editorChanges, editorRanges, editorText, hostChanges, makeNoteSync, rebaseChanges, type NoteState, type SendResult } from "../src/note-editing.ts";

const settle = () => new Promise((r) => setTimeout(r, 30));

test("diffChanges, applyChanges, and rebaseChanges preserve local edits and remote order", () => {
  const a = "Margins held.\nCapital is thin.\n", b = "Margins held up.\nCapital is adequate.\n";
  assert.equal(applyChanges(a, diffChanges(a, b)), b);
  assert.deepEqual(diffChanges("same", "same"), []);
  const local = [{ from: 5, to: 5, insert: "XX" }], typed = [{ from: 1, to: 1, insert: "L" }], del = [{ from: 1, to: 5, insert: "" }];
  assert.equal(applyChanges(applyChanges("one two three", local), rebaseChanges([{ from: 3, to: 13, insert: "" }], local)), "oneXX");
  assert.equal(applyChanges(applyChanges("ab", typed), rebaseChanges([{ from: 1, to: 1, insert: "R" }], typed)), "aRLb");
  assert.equal(applyChanges("one two 3", rebaseChanges([{ from: 0, to: 3, insert: "ONE" }], [{ from: 8, to: 13, insert: "3" }])), "ONE two 3");
  assert.equal(applyChanges(applyChanges("abcdef", del), rebaseChanges([{ from: 1, to: 2, insert: "X" }, { from: 2, to: 6, insert: "Y" }], del)), "aXY");
  assert.equal(applyChanges(applyChanges("abcdef", del), rebaseChanges([{ from: 1, to: 2, insert: "X" }, { from: 3, to: 4, insert: "Y" }], del)), "aXYf");
});

const fakeHost = (text: string, latencyMs = 0) => {
  const versions = new Map([["v0", text]]), applied = new Set<string>();
  let current: NoteState = { text, version: ["v0"], revision: 1 }, drop = 0;
  const sent: Array<{ requestId: string; base: string; changes: ReadonlyArray<TextChange> }> = [];
  const host = {
    sent, current: () => current, dropNext: (n: number) => (drop = n),
    change: (next: string) => { const v = `v${versions.size}`; versions.set(v, next); return (current = { text: next, version: [v], revision: current.revision + 1 }); },
    send: async (edit: { requestId: string; base: ReadonlyArray<string>; changes: ReadonlyArray<TextChange> }): Promise<SendResult> => {
      sent.push({ requestId: edit.requestId, base: edit.base[0]!, changes: edit.changes });
      if (latencyMs) await new Promise((r) => setTimeout(r, latencyMs));
      if (drop > 0) { drop--; return { ok: false, error: { _tag: "Disconnected" } }; }
      assert.ok(!applied.has(edit.requestId), "each batch is applied once");
      applied.add(edit.requestId);
      const baseText = versions.get(edit.base[0]!)!, own = `v${versions.size}`;
      versions.set(own, applyChanges(baseText, edit.changes));
      const merged = applyChanges(current.text, rebaseChanges(edit.changes, diffChanges(baseText, current.text))), revision = current.revision + 1;
      if (merged !== versions.get(own)) host.change(merged); else current = { text: merged, version: [own], revision };
      return { ok: true, value: { version: [own], revision } };
    },
  };
  return host;
};

const makeEditor = (host: ReturnType<typeof fakeHost>) => {
  let hostText = host.current().text, shown = editorText(hostText);
  const sync = makeNoteSync({
    start: host.current(), send: host.send, delayMs: 5, retryMs: 5,
    onRemote: (changes) => { const before = hostText; hostText = applyChanges(before, changes); shown = applyChanges(shown, editorChanges(before, hostText, changes)); },
  });
  return {
    sync, text: () => shown,
    replace: (find: string, withText: string) => {
      const from = shown.indexOf(find), typed = [{ from, to: from + find.length, insert: withText }];
      shown = applyChanges(shown, typed);
      sync.edited((hostText = applyChanges(hostText, hostChanges(hostText, typed))));
    },
  };
};

test("batching, stale views, in-flight remote rebase, disconnect retry, and close flush", async () => {
  const host = fakeHost("Margins held.\n"), e = makeEditor(host), before = host.current();
  e.replace("held", "held up"); e.replace("up", "up well");
  assert.equal(e.sync.saveState()._tag, "Saving");
  await settle();
  assert.deepEqual([host.sent.length, host.sent[0]!.base, host.current().text, e.sync.saveState()._tag], [1, "v0", "Margins held up well.\n", "Saved"]);
  e.sync.received(before); assert.equal(e.text(), "Margins held up well.\n");

  const slow = fakeHost("Margins held.\nCapital is thin.\n", 15), es = makeEditor(slow);
  es.replace("held", "held up"); await new Promise((r) => setTimeout(r, 10));
  assert.equal(slow.sent.length, 1);
  es.sync.received(slow.change(slow.current().text.replace("thin", "adequate")));
  es.replace("up", "up well");
  assert.equal(es.text(), "Margins held up well.\nCapital is thin.\n");
  await settle(); assert.equal(es.text(), "Margins held up well.\nCapital is thin.\n");
  for (let i = 0; i < 3; i++) { es.sync.received(slow.current()); await settle(); }
  assert.deepEqual([slow.current().text, es.text(), es.sync.saveState()._tag], ["Margins held up well.\nCapital is adequate.\n", "Margins held up well.\nCapital is adequate.\n", "Saved"]);

  const flaky = fakeHost("one\n"); flaky.dropNext(2);
  const ef = makeEditor(flaky); ef.replace("one", "one two"); await settle(); await settle();
  assert.deepEqual([flaky.sent.length, new Set(flaky.sent.map((s) => s.requestId)).size, flaky.current().text], [3, 1, "one two\n"]);

  const closing = fakeHost("one\n"), ec = makeEditor(closing);
  ec.replace("one", "one two"); ec.sync.close(); await settle();
  assert.equal(closing.current().text, "one two\n");
});

test("refused edits stop sending and closed editors emit no further save states", async () => {
  let state = "", sends = 0;
  const start = { text: "a", version: ["v0"], revision: 1 };
  const s1 = makeNoteSync({ start, send: async () => (sends++, { ok: false, error: { _tag: "NoteEditRefused", reason: "unknownVersion" } }), onRemote: () => {}, onSaveState: (s) => (state = s._tag === "Refused" ? `Refused:${s.reason}` : s._tag), delayMs: 1 });
  s1.edited("ab"); await settle(); assert.equal(state, "Refused:unknownVersion");
  s1.edited("abc"); s1.close(); await settle(); assert.equal(sends, 1);

  const states: string[] = [];
  let answer: (r: SendResult) => void = () => {};
  const s2 = makeNoteSync({ start, send: () => new Promise((r) => (answer = r)), onRemote: () => {}, onSaveState: (s) => states.push(s._tag), delayMs: 1 });
  s2.edited("ab"); await settle(); s2.close();
  answer({ ok: true, value: { version: ["v1"], revision: 2 } }); await settle();
  assert.deepEqual(states, ["Saving"]);
});

test("CRLF, mixed, and rewritten line breaks stay faithful between editor and Host", async () => {
  const h1 = fakeHost("---\r\nkind: note\r\n---\r\n# Title\r\nBody\r\n"), e1 = makeEditor(h1);
  assert.equal(e1.text(), "---\nkind: note\n---\n# Title\nBody\n");
  e1.replace("Body\n", "Body, edited\nMore\n"); await settle();
  const t1 = h1.current().text;
  assert.equal(t1, "---\r\nkind: note\r\n---\r\n# Title\r\nBody, edited\r\nMore\r\n");
  assert.deepEqual(editorRanges(t1, [{ from: t1.indexOf("More"), to: t1.length }]), [{ from: e1.text().indexOf("More"), to: e1.text().length }]);
  for (const [init, remotes, shownAfter, [find, rep], expected] of [
    ["Risks\r\nare low.\r\n", ["Risks\nare low.\n", "Risks\nare high.\n"], "Risks\nare high.\n", ["high.", "high. Checked."], "Risks\nare high. Checked.\n"],
    ["a\r\nb\nCET1 18.2%\r\n", ["a\r\nb\nCET1 18.4%\r\n"], "a\nb\nCET1 18.4%\n", ["b", "bb"], "a\r\nbb\nCET1 18.4%\r\n"],
    ["a\nb\n", ["a\r\nb\r\n"], "a\nb\n", ["b", "b!"], "a\r\nb!\r\n"],
  ] as const) {
    const h = fakeHost(init), ed = makeEditor(h);
    for (const r of remotes) ed.sync.received(h.change(r));
    assert.equal(ed.text(), shownAfter);
    ed.replace(find, rep); await settle(); assert.equal(h.current().text, expected);
  }
});
