import { test } from "node:test";
import assert from "node:assert/strict";
import { history, undo } from "@codemirror/commands";
import { Annotation, EditorSelection, EditorState, type TransactionSpec } from "@codemirror/state";
import { lastWritten, onlyPart } from "../src/editor-part.ts";

const remote = Annotation.define<boolean>();
const TEXT = "# Title\n\n## One\n\nFirst.\n\n## Two\n\nSecond.\n\n[^s1]: source\n";
const at = (words: string, text = TEXT) => text.indexOf(words);
const open = (from: string, to: string | undefined, text = TEXT) => {
  const part = { from: at(from, text), to: to === undefined ? text.length : at(to, text) };
  let state = EditorState.create({ doc: text, selection: EditorSelection.cursor(lastWritten(text, part)), extensions: [history(), onlyPart(part, (tr) => tr.annotation(remote) === true)] });
  return {
    get state() { return state; },
    text: () => state.doc.toString(),
    cursor: () => state.selection.main,
    do: (spec: TransactionSpec) => void (state = state.update(spec).state),
    undo: () => undo({ state, dispatch: (tr) => void (state = tr.state) }),
  };
};

test("the cursor starts after the section's last words, and stays in the section", () => {
  const e = open("## One", "## Two");
  assert.equal(e.cursor().head, at("First.") + 6);
  e.do({ selection: EditorSelection.cursor(at("Second")) });
  assert.equal(e.cursor().head, at("## Two") - 1);
  e.do({ selection: EditorSelection.range(0, TEXT.length) });
  assert.deepEqual([e.cursor().from, e.cursor().to], [at("## One"), at("## Two") - 1]);
});

test("what's typed goes in the section, at its start and its end too, and can be undone", () => {
  const e = open("## One", "## Two");
  e.do({ changes: { from: at("## One"), insert: "A" } });
  e.do({ changes: { from: at("## Two"), insert: "Z" }, selection: { anchor: at("## Two") + 1 } });
  assert.equal(e.text(), TEXT.replace("## One", "A## One").replace("\n\n## Two", "\nZ\n## Two"));
  assert.equal(e.cursor().head, at("\n## Two", e.text()));
  e.undo();
  e.undo();
  assert.equal(e.text(), TEXT);
});

test("nothing typed or deleted reaches the rest of the text", () => {
  const e = open("## One", "## Two");
  e.do({ changes: { from: 0, to: 3, insert: "" } });
  e.do({ changes: { from: at("## One") - 1, to: at("## One"), insert: "" } });
  e.do({ changes: { from: at("## Two") - 1, to: at("## Two") + 2, insert: "" } });
  e.do({ changes: { from: 0, to: TEXT.length, insert: "" } });
  assert.equal(e.text(), TEXT);
});

test("changes made elsewhere go in anywhere, and the section stays the same one", () => {
  const e = open("## One", "## Two");
  e.do({ changes: [{ from: 2, insert: "New " }, { from: at("## Two"), insert: "## Between\n\n" }, { from: TEXT.length, insert: "[^s2]: other\n" }], annotations: remote.of(true), filter: false });
  e.do({ selection: EditorSelection.range(0, e.text().length) });
  assert.equal(e.text().slice(e.cursor().from, e.cursor().to), "## One\n\nFirst.\n");
});

test("the last section of a text without footnotes runs to its end", () => {
  const text = "## One\n\nFirst.\n\n## Two\n";
  const e = open("## Two", undefined, text);
  e.do({ changes: { from: text.length, insert: "\nMore." }, selection: { anchor: text.length + 6 } });
  assert.equal(e.text(), `${text}\nMore.`);
  assert.equal(e.cursor().head, text.length + 6);
});
