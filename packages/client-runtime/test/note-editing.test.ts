import { test } from "node:test";
import assert from "node:assert/strict";
import type { TextChange } from "@capinaut/contracts";
import {
  applyChanges, bodyStartOf, diffChanges, editorChanges, editorRanges, editorText, hostChanges, makeBodyBuffer, makeNoteSync, rebaseChanges,
  type NoteState, type SendResult,
} from "../src/note-editing.ts";

const settle = () => new Promise((r) => setTimeout(r, 30));

test("diffChanges, applyChanges, and rebaseChanges preserve local edits and remote order", () => {
  const a = "Margins held.\nCapital is thin.\n";
  const b = "Margins held up.\nCapital is adequate.\n";
  assert.equal(applyChanges(a, diffChanges(a, b)), b);
  assert.deepEqual(diffChanges("same", "same"), []);
  const front = "---\nkind: note\n---\n";
  assert.deepEqual(diffChanges(`${front}Body\n`, `${front}${front}Body\n`), [{ from: front.length, to: front.length, insert: front }]);
  assert.deepEqual(diffChanges("a😀b", "a😃b"), [{ from: 1, to: 3, insert: "😃" }]);
  const local = [{ from: 5, to: 5, insert: "XX" }];
  const typed = [{ from: 1, to: 1, insert: "L" }];
  const del = [{ from: 1, to: 5, insert: "" }];
  assert.equal(applyChanges(applyChanges("one two three", local), rebaseChanges([{ from: 3, to: 13, insert: "" }], local)), "oneXX");
  assert.equal(applyChanges(applyChanges("ab", typed), rebaseChanges([{ from: 1, to: 1, insert: "R" }], typed)), "aRLb");
  assert.equal(applyChanges("one two 3", rebaseChanges([{ from: 0, to: 3, insert: "ONE" }], [{ from: 8, to: 13, insert: "3" }])), "ONE two 3");
  assert.equal(applyChanges(applyChanges("abcdef", del), rebaseChanges([{ from: 1, to: 2, insert: "X" }, { from: 2, to: 6, insert: "Y" }], del)), "aXY");
  assert.equal(applyChanges(applyChanges("abcdef", del), rebaseChanges([{ from: 1, to: 2, insert: "X" }, { from: 3, to: 4, insert: "Y" }], del)), "aXYf");
});

const fakeHost = (text: string, latencyMs = 0) => {
  const versions = new Map([["v0", text]]);
  const applied = new Set<string>();
  let current: NoteState = { text, version: ["v0"], revision: 1 };
  let drop = 0;
  const sent: Array<{ requestId: string; base: string; changes: ReadonlyArray<TextChange> }> = [];
  const host = {
    sent,
    current: () => current,
    dropNext: (n: number) => (drop = n),
    change: (next: string) => {
      const v = `v${versions.size}`;
      versions.set(v, next);
      return (current = { text: next, version: [v], revision: current.revision + 1 });
    },
    send: async (edit: { requestId: string; base: ReadonlyArray<string>; changes: ReadonlyArray<TextChange> }): Promise<SendResult> => {
      sent.push({ requestId: edit.requestId, base: edit.base[0]!, changes: edit.changes });
      if (latencyMs) await new Promise((r) => setTimeout(r, latencyMs));
      if (drop > 0) {
        drop--;
        return { ok: false, error: { _tag: "Disconnected" } };
      }
      assert.ok(!applied.has(edit.requestId), "each batch is applied once");
      applied.add(edit.requestId);
      const baseText = versions.get(edit.base[0]!)!;
      const bodyStart = bodyStartOf(baseText);
      if (edit.changes.some((c) => c.from < bodyStart || c.to > baseText.length || c.from > c.to)) {
        return { ok: false, error: { _tag: "NoteEditRefused", reason: "badChanges" } };
      }
      const own = `v${versions.size}`;
      versions.set(own, applyChanges(baseText, edit.changes));
      const merged = applyChanges(current.text, rebaseChanges(edit.changes, diffChanges(baseText, current.text)));
      const revision = current.revision + 1;
      if (merged !== versions.get(own)) host.change(merged);
      else current = { text: merged, version: [own], revision };
      return { ok: true, value: { version: [own], revision } };
    },
  };
  return host;
};

const makeEditor = (host: ReturnType<typeof fakeHost>) => {
  const buf = makeBodyBuffer(host.current().text);
  let shown = buf.editorBody();
  const sync = makeNoteSync({
    start: host.current(),
    send: host.send,
    delayMs: 5,
    retryMs: 5,
    onRemote: (changes) => (shown = applyChanges(shown, buf.applyRemote(changes))),
  });
  return {
    sync, buf, text: () => shown,
    replace: (find: string, withText: string) => {
      const from = shown.indexOf(find);
      const typed = [{ from, to: from + find.length, insert: withText }];
      shown = applyChanges(shown, typed);
      sync.edited(buf.applyLocal(typed));
    },
  };
};

test("batching, stale views, in-flight remote rebase, disconnect retry, and close flush", async () => {
  const host = fakeHost("Margins held.\n");
  const e = makeEditor(host);
  const before = host.current();
  e.replace("held", "held up");
  e.replace("up", "up well");
  assert.equal(e.sync.saveState()._tag, "Saving");
  await settle();
  assert.deepEqual([host.sent.length, host.sent[0]!.base, host.current().text, e.sync.saveState()._tag], [1, "v0", "Margins held up well.\n", "Saved"]);
  e.sync.received(before);
  assert.equal(e.text(), "Margins held up well.\n");

  const slow = fakeHost("Margins held.\nCapital is thin.\n", 15);
  const es = makeEditor(slow);
  es.replace("held", "held up");
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(slow.sent.length, 1);
  es.sync.received(slow.change(slow.current().text.replace("thin", "adequate")));
  es.replace("up", "up well");
  assert.equal(es.text(), "Margins held up well.\nCapital is thin.\n");
  await settle();
  assert.equal(es.text(), "Margins held up well.\nCapital is thin.\n");
  for (let i = 0; i < 3; i++) {
    es.sync.received(slow.current());
    await settle();
  }
  assert.deepEqual([slow.current().text, es.text(), es.sync.saveState()._tag], ["Margins held up well.\nCapital is adequate.\n", "Margins held up well.\nCapital is adequate.\n", "Saved"]);

  const flaky = fakeHost("one\n");
  flaky.dropNext(2);
  const ef = makeEditor(flaky);
  ef.replace("one", "one two");
  await settle();
  await settle();
  assert.deepEqual([flaky.sent.length, new Set(flaky.sent.map((s) => s.requestId)).size, flaky.current().text], [3, 1, "one two\n"]);

  const closing = fakeHost("one\n");
  const ec = makeEditor(closing);
  ec.replace("one", "one two");
  ec.sync.close();
  await settle();
  assert.equal(closing.current().text, "one two\n");
});

test("refused edits stop sending and closed editors emit no further save states", async () => {
  let state = "";
  let sends = 0;
  const start = { text: "a", version: ["v0"], revision: 1 };
  const s1 = makeNoteSync({
    start,
    send: async () => (sends++, { ok: false, error: { _tag: "NoteEditRefused", reason: "unknownVersion" } }),
    onRemote: () => {},
    onSaveState: (s) => (state = s._tag === "Refused" ? `Refused:${s.reason}` : s._tag),
    delayMs: 1,
  });
  s1.edited("ab");
  await settle();
  assert.equal(state, "Refused:unknownVersion");
  s1.edited("abc");
  s1.close();
  await settle();
  assert.equal(sends, 1);

  const states: Array<string> = [];
  let answer: (r: SendResult) => void = () => {};
  const s2 = makeNoteSync({
    start,
    send: () => new Promise((r) => (answer = r)),
    onRemote: () => {},
    onSaveState: (s) => states.push(s._tag),
    delayMs: 1,
  });
  s2.edited("ab");
  await settle();
  s2.close();
  answer({ ok: true, value: { version: ["v1"], revision: 2 } });
  await settle();
  assert.deepEqual(states, ["Saving"]);
});

test("CRLF, mixed, and rewritten line breaks stay faithful between editor and Host", async () => {
  const h1 = fakeHost("---\r\nkind: note\r\n---\r\n# Title\r\nBody\r\n");
  const e1 = makeEditor(h1);
  assert.equal(e1.text(), "# Title\nBody\n");
  e1.replace("Body\n", "Body, edited\nMore\n");
  await settle();
  const t1 = h1.current().text;
  assert.equal(t1, "---\r\nkind: note\r\n---\r\n# Title\r\nBody, edited\r\nMore\r\n");
  assert.deepEqual(
    e1.buf.authorship([{ from: t1.indexOf("More"), to: t1.length, author: { _tag: "Analyst" }, at: "2026-12-13T00:00:00Z", version: "v" }]).map((r) => [r.from, r.to]),
    [[e1.text().indexOf("More"), e1.text().length]],
  );
  assert.equal(editorText("a\r\nb\r"), "a\nb\n");
  assert.deepEqual(editorChanges("a\r\nb", "a\r\nc", [{ from: 3, to: 4, insert: "c" }]), [{ from: 2, to: 3, insert: "c" }]);
  assert.deepEqual(hostChanges("a\r\nb", [{ from: 2, to: 3, insert: "c\nd" }]), [{ from: 3, to: 4, insert: "c\r\nd" }]);
  assert.deepEqual(editorRanges("a\r\nb", [{ from: 3, to: 4 }]), [{ from: 2, to: 3 }]);

  for (const [init, remotes, shownAfter, [find, rep], expected] of [
    ["Risks\r\nare low.\r\n", ["Risks\nare low.\n", "Risks\nare high.\n"], "Risks\nare high.\n", ["high.", "high. Checked."], "Risks\nare high. Checked.\n"],
    ["a\r\nb\nCET1 18.2%\r\n", ["a\r\nb\nCET1 18.4%\r\n"], "a\nb\nCET1 18.4%\n", ["b", "bb"], "a\r\nbb\nCET1 18.4%\r\n"],
    ["a\nb\n", ["a\r\nb\r\n"], "a\nb\n", ["b", "b!"], "a\r\nb!\r\n"],
  ] as const) {
    const h = fakeHost(init);
    const ed = makeEditor(h);
    for (const r of remotes) ed.sync.received(h.change(r));
    assert.equal(ed.text(), shownAfter);
    ed.replace(find, rep);
    await settle();
    assert.equal(h.current().text, expected);
  }
});

test("body-only buffer handles front-matter-only notes (Enter, save-then-delete, CRLF), BOM, and remote front-matter edits", async () => {
  const fmOnly = makeBodyBuffer("---\nkind: note\n---");
  assert.equal(fmOnly.editorBody(), "");
  assert.equal(fmOnly.applyLocal([{ from: 0, to: 0, insert: "\n" }]), "---\nkind: note\n---\n\n");
  assert.equal(fmOnly.applyLocal([{ from: 1, to: 1, insert: "foo" }]), "---\nkind: note\n---\n\nfoo");
  assert.equal(bodyStartOf(fmOnly.hostText()), "---\nkind: note\n---\n".length);
  assert.equal(bodyStartOf("---\n---\nMine.\n"), 8);
  assert.deepEqual(fmOnly.applyRemote([{ from: 23, to: 23, insert: "!" }]), [{ from: 4, to: 4, insert: "!" }]);
  assert.equal(fmOnly.editorBody(), "\nfoo!");
  assert.equal(fmOnly.applyLocal([{ from: 0, to: 5, insert: "" }]), "---\nkind: note\n---\n");

  // Save then delete/clear on LF and CRLF front-matter-only notes must stay valid against Host bodyStart checks.
  for (const [initial, eol] of [["---\nkind: note\n---", "\n"], ["---\r\nkind: note\r\n---", "\r\n"]] as const) {
    const host = fakeHost(initial);
    const ed = makeEditor(host);
    ed.replace("", "x");
    await settle();
    assert.equal(ed.sync.saveState()._tag, "Saved");
    assert.equal(host.current().text, `${initial}${eol}x`);
    ed.replace("x", "");
    await settle();
    assert.equal(ed.sync.saveState()._tag, "Saved");
    assert.equal(host.current().text, `${initial}${eol}`);
  }

  const bom = makeBodyBuffer("\uFEFF---\nstatus: draft\n---\nBody\n");
  assert.equal(bom.editorBody(), "Body\n");
  assert.deepEqual(bom.applyRemote(diffChanges(bom.hostText(), "\uFEFF---\nstatus: reviewed\n---\nBody\n")), []);
  assert.deepEqual(bom.applyRemote(diffChanges(bom.hostText(), "\uFEFF---\nstatus: reviewe!\n---\nBody\n")), []);
  assert.equal(bom.editorBody(), "Body\n");
});

// Like the Host's command log, the fake answers a request it has seen with its first answer.
const removableHost = () => {
  const host = { removed: true, sent: [] as Array<string>, applied: [] as Array<ReadonlyArray<TextChange>> };
  const answers = new Map<string, SendResult>();
  const send = async (edit: { requestId: string; changes: ReadonlyArray<TextChange> }): Promise<SendResult> => {
    host.sent.push(edit.requestId);
    const seen = answers.get(edit.requestId);
    if (seen) return seen;
    const answer: SendResult = host.removed
      ? { ok: false, error: { _tag: "NoteEditRefused", reason: "removed" } }
      : (host.applied.push(edit.changes), { ok: true, value: { version: [`v${host.applied.length}`], revision: host.applied.length + 1 } });
    answers.set(edit.requestId, answer);
    return answer;
  };
  return { host, send };
};

test("an edit refused because the note was deleted on disk waits and goes through once it's restored", async () => {
  const { host, send } = removableHost();
  const states: Array<string> = [];
  const sync = makeNoteSync({
    start: { text: "a\n", version: ["v0"], revision: 1 },
    delayMs: 1,
    retryMs: 5,
    onRemote: () => {},
    onSaveState: (s) => states.push(s._tag),
    send,
  });
  sync.edited("a\nb\n");
  await new Promise((r) => setTimeout(r, 30));
  assert.equal(sync.saveState()._tag, "Saving", "held, not refused");
  host.removed = false;
  await new Promise((r) => setTimeout(r, 30));
  assert.equal(sync.saveState()._tag, "Saved");
  assert.equal(host.applied.length, 1, "applied once");
  assert.ok(new Set(host.sent).size >= 2, "each retry is a new request, so the Host's remembered refusal isn't replayed");
  assert.ok(!states.includes("Refused"));
  sync.close();
});

test("an edit held for a deleted note still goes through after the editor closes", async () => {
  const { host, send } = removableHost();
  const sync = makeNoteSync({ start: { text: "a\n", version: ["v0"], revision: 1 }, delayMs: 50, retryMs: 5, onRemote: () => {}, send });
  sync.edited("a\nb\n");
  sync.close();
  await new Promise((r) => setTimeout(r, 20));
  host.removed = false;
  await new Promise((r) => setTimeout(r, 30));
  assert.equal(host.applied.length, 1);
});
