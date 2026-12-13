import { test } from "node:test";
import assert from "node:assert/strict";
import type { TextChange } from "@capinaut/contracts";
import {
  applyChanges,
  diffChanges,
  editorChanges,
  editorRanges,
  editorText,
  hostChanges,
  makeNoteSync,
  rebaseChanges,
  type NoteState,
  type SendResult,
} from "../src/note-editing.ts";

const settle = () => new Promise((r) => setTimeout(r, 30));

test("the changes between two texts turn one into the other", () => {
  const a = "Margins held.\nCapital is thin.\n";
  const b = "Margins held up.\nCapital is adequate.\n";
  assert.equal(applyChanges(a, diffChanges(a, b)), b);
  assert.deepEqual(diffChanges("same", "same"), []);
});

test("a change from elsewhere lands around the analyst's edits, not over them", () => {
  const base = "one two three";
  // The analyst typed inside "two"; elsewhere, "two three" was deleted.
  const local = [{ from: 5, to: 5, insert: "XX" }];
  const remote = [{ from: 3, to: 13, insert: "" }];
  assert.equal(applyChanges(applyChanges(base, local), rebaseChanges(remote, local)), "oneXX");
  // Both inserted at the same spot: the other's text goes first, the analyst's typing stays after it.
  const typed = [{ from: 1, to: 1, insert: "L" }];
  assert.equal(applyChanges(applyChanges("ab", typed), rebaseChanges([{ from: 1, to: 1, insert: "R" }], typed)), "aRLb");
  // Far apart: both apply as they were.
  const both = rebaseChanges([{ from: 0, to: 3, insert: "ONE" }], [{ from: 8, to: 13, insert: "3" }]);
  assert.equal(applyChanges("one two 3", both), "ONE two 3");
});

test("remote changes that land at the same offset apply in their order, as the editor applies them", () => {
  // The analyst deleted "bcde"; elsewhere, "b" became "X" and "cdef" became "Y".
  const local = [{ from: 1, to: 5, insert: "" }];
  const rebased = rebaseChanges(
    [
      { from: 1, to: 2, insert: "X" },
      { from: 2, to: 6, insert: "Y" },
    ],
    local,
  );
  assert.equal(applyChanges(applyChanges("abcdef", local), rebased), "aXY");
  const inserts = rebaseChanges(
    [
      { from: 1, to: 2, insert: "X" },
      { from: 3, to: 4, insert: "Y" },
    ],
    local,
  );
  assert.equal(applyChanges(applyChanges("abcdef", local), inserts), "aXYf");
});

/** A Host that keeps every version and merges an edit made at an older one. */
const fakeHost = (text: string, latencyMs = 0) => {
  const versions = new Map<string, string>([["v0", text]]);
  let current: NoteState = { text, version: ["v0"], revision: 1 };
  const sent: Array<{ requestId: string; base: string; changes: ReadonlyArray<TextChange> }> = [];
  const applied = new Set<string>();
  let drop = 0;
  const host = {
    sent,
    current: () => current,
    /** The next `n` sends fail as if the connection dropped. */
    dropNext: (n: number) => (drop = n),
    /** Someone else changes the note. */
    change: (next: string) => {
      const version = `v${versions.size}`;
      versions.set(version, next);
      current = { text: next, version: [version], revision: current.revision + 1 };
      return current;
    },
    send: async (edit: { requestId: string; base: ReadonlyArray<string>; changes: ReadonlyArray<TextChange> }): Promise<SendResult> => {
      sent.push({ requestId: edit.requestId, base: edit.base[0]!, changes: edit.changes });
      if (latencyMs > 0) await new Promise((r) => setTimeout(r, latencyMs));
      if (drop > 0) {
        drop--;
        return { ok: false, error: { _tag: "Disconnected" } };
      }
      assert.ok(!applied.has(edit.requestId), "each batch is applied once");
      applied.add(edit.requestId);
      const baseText = versions.get(edit.base[0]!)!;
      const ownVersion = `v${versions.size}`;
      versions.set(ownVersion, applyChanges(baseText, edit.changes));
      const merged = applyChanges(current.text, rebaseChanges(edit.changes, diffChanges(baseText, current.text)));
      const revision = current.revision + 1;
      if (merged !== versions.get(ownVersion)) host.change(merged);
      else current = { text: merged, version: [ownVersion], revision };
      return { ok: true, value: { version: [ownVersion], revision } };
    },
  };
  return host;
};

const editor = (host: ReturnType<typeof fakeHost>) => {
  let text = host.current().text;
  const sync = makeNoteSync({
    start: host.current(),
    send: host.send,
    onRemote: (changes) => (text = applyChanges(text, changes)),
    delayMs: 5,
    retryMs: 5,
  });
  return {
    sync,
    text: () => text,
    type: (edit: (text: string) => string) => {
      text = edit(text);
      sync.edited(text);
    },
  };
};

test("edits made within the delay go to the Host as one batch against the version it has", async () => {
  const host = fakeHost("Margins held.\n");
  const e = editor(host);
  e.type((t) => t.replace("held", "held up"));
  e.type((t) => t.replace("up", "up well"));
  assert.equal(e.sync.saveState()._tag, "Saving");
  await settle();
  assert.equal(host.sent.length, 1);
  assert.equal(host.sent[0]!.base, "v0");
  assert.equal(host.current().text, "Margins held up well.\n");
  assert.equal(e.sync.saveState()._tag, "Saved");
});

test("a change from elsewhere while a batch is in flight is applied after it, over what the analyst typed since", async () => {
  const host = fakeHost("Margins held.\nCapital is thin.\n", 15);
  const e = editor(host);
  e.type((t) => t.replace("held", "held up"));
  await new Promise((r) => setTimeout(r, 10)); // The batch is on its way.
  assert.equal(host.sent.length, 1);
  // A session rewrites the second line; its view arrives while the analyst keeps typing.
  e.sync.received(host.change(host.current().text.replace("thin", "adequate")));
  e.type((t) => t.replace("up", "up well"));
  assert.equal(e.text(), "Margins held up well.\nCapital is thin.\n");
  await settle();
  // That view came before the Host had the first batch: it waits for one that has both.
  assert.equal(e.text(), "Margins held up well.\nCapital is thin.\n");
  // The Host sends a view after every change, as the subscription does.
  for (let i = 0; i < 3; i++) {
    e.sync.received(host.current());
    await settle();
  }
  assert.equal(host.current().text, "Margins held up well.\nCapital is adequate.\n");
  assert.equal(e.text(), host.current().text);
  assert.equal(e.sync.saveState()._tag, "Saved");
});

test("a view from before the analyst's last edit doesn't undo it", async () => {
  const host = fakeHost("one\n");
  const e = editor(host);
  const before = host.current();
  e.type((t) => t.replace("one", "one two"));
  await settle();
  e.sync.received(before);
  assert.equal(e.text(), "one two\n");
});

test("a batch sent while the connection drops goes again with the same request id, and is applied once", async () => {
  const host = fakeHost("one\n");
  host.dropNext(2);
  const e = editor(host);
  e.type((t) => t.replace("one", "one two"));
  await settle();
  await settle();
  assert.equal(host.sent.length, 3);
  assert.equal(new Set(host.sent.map((s) => s.requestId)).size, 1);
  assert.equal(host.current().text, "one two\n");
});

test("closing the editor still sends what was typed last", async () => {
  const host = fakeHost("one\n");
  const e = editor(host);
  e.type((t) => t.replace("one", "one two"));
  e.sync.close();
  await settle();
  assert.equal(host.current().text, "one two\n");
});

test("an edit the Host refuses leaves the editor marked unsaved, and closing doesn't send it again", async () => {
  let state = "";
  let sends = 0;
  const sync = makeNoteSync({
    start: { text: "a", version: ["v0"], revision: 1 },
    send: async () => (sends++, { ok: false, error: { _tag: "NoteEditRefused", reason: "unknownVersion" } }),
    onRemote: () => {},
    onSaveState: (s) => (state = s._tag === "Refused" ? `Refused:${s.reason}` : s._tag),
    delayMs: 1,
  });
  sync.edited("ab");
  await settle();
  assert.equal(state, "Refused:unknownVersion");
  sync.edited("abc");
  sync.close();
  await settle();
  assert.equal(sends, 1);
});

test("a closed editor's last batch says nothing to the editor opened after it", async () => {
  const states: Array<string> = [];
  let answer: (result: SendResult) => void = () => {};
  const sync = makeNoteSync({
    start: { text: "a", version: ["v0"], revision: 1 },
    send: () => new Promise((resolve) => (answer = resolve)),
    onRemote: () => {},
    onSaveState: (s) => states.push(s._tag),
    delayMs: 1,
  });
  sync.edited("ab");
  await settle();
  sync.close();
  answer({ ok: true, value: { version: ["v1"], revision: 2 } });
  await settle();
  assert.deepEqual(states, ["Saving"]);
});

/** An editor showing the note with `\n` only, wired to the sync as NoteEditor wires CodeMirror. */
const lfEditor = (host: ReturnType<typeof fakeHost>) => {
  let hostText = host.current().text;
  let shown = editorText(hostText);
  const sync = makeNoteSync({
    start: host.current(),
    send: host.send,
    onRemote: (changes) => {
      const before = hostText;
      hostText = applyChanges(before, changes);
      shown = applyChanges(shown, editorChanges(before, hostText, changes));
    },
    delayMs: 5,
    retryMs: 5,
  });
  return {
    sync,
    shown: () => shown,
    /** The analyst replaces `find` with `replace` in what the editor shows. */
    type: (find: string, replace: string) => {
      const from = shown.indexOf(find);
      const typed = [{ from, to: from + find.length, insert: replace }];
      shown = applyChanges(shown, typed);
      hostText = applyChanges(hostText, hostChanges(hostText, typed));
      sync.edited(hostText);
    },
  };
};

test("a note with \\r\\n line breaks is shown with \\n and keeps its own line breaks", async () => {
  const host = fakeHost("---\r\nkind: note\r\n---\r\n# Title\r\nBody\r\n");
  const ed = lfEditor(host);
  assert.equal(ed.shown(), "---\nkind: note\n---\n# Title\nBody\n");
  ed.type("Body\n", "Body, edited\nMore\n");
  await settle();
  assert.equal(host.current().text, "---\r\nkind: note\r\n---\r\n# Title\r\nBody, edited\r\nMore\r\n");
  // Authorship from the Host lands on the editor's offsets.
  const text = host.current().text;
  assert.deepEqual(editorRanges(text, [{ from: text.indexOf("More"), to: text.length }]), [{ from: ed.shown().indexOf("More"), to: ed.shown().length }]);
});

test("line breaks rewritten or mixed elsewhere land in the editor as the Host has them", async () => {
  // A session rewrites a \r\n note with \n, then edits it, before the analyst types.
  const crlf = fakeHost("Risks\r\nare low.\r\n");
  const a = lfEditor(crlf);
  a.sync.received(crlf.change("Risks\nare low.\n"));
  a.sync.received(crlf.change("Risks\nare high.\n"));
  assert.equal(a.shown(), "Risks\nare high.\n");
  a.type("high.", "high. Checked.");
  await settle();
  assert.equal(crlf.current().text, "Risks\nare high. Checked.\n");

  // Mixed line breaks: a change elsewhere lands where it was made, and an edit keeps each line's break.
  const mixed = fakeHost("a\r\nb\nCET1 18.2%\r\n");
  const b = lfEditor(mixed);
  b.sync.received(mixed.change("a\r\nb\nCET1 18.4%\r\n"));
  assert.equal(b.shown(), "a\nb\nCET1 18.4%\n");
  b.type("b", "bb");
  await settle();
  assert.equal(mixed.current().text, "a\r\nbb\nCET1 18.4%\r\n");

  // A \n note rewritten with \r\n: nothing changes in the editor, and the next edit keeps the \r\n.
  const lf = fakeHost("a\nb\n");
  const c = lfEditor(lf);
  c.sync.received(lf.change("a\r\nb\r\n"));
  assert.equal(c.shown(), "a\nb\n");
  c.type("b", "b!");
  await settle();
  assert.equal(lf.current().text, "a\r\nb!\r\n");
});