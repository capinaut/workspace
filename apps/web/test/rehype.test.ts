import { test } from "node:test";
import assert from "node:assert/strict";
import { sectionLinks, sourceOffsets, type TreeNode } from "../src/rehype.ts";

// Small rendered notes, shaped as react-markdown hands them to a rehype plugin.
const text = (value: string): TreeNode => ({ type: "text", value });
const el = (tagName: string, children: Array<TreeNode>, properties: Record<string, unknown> = {}): TreeNode => ({ type: "element", tagName, properties, children });
const root = (...children: Array<TreeNode>): TreeNode => ({ type: "root", children });
const linked = (tree: TreeNode) => {
  sectionLinks()(tree);
  return tree;
};

test('"(section 2)" links to the note\'s "## 2." heading', () => {
  const tree = linked(
    root(el("h2", [text("2. Debt Structure & Capital Allocation")]), el("p", [text("Leverage is covered above (section 2), and it matters.")])),
  );
  const [heading, paragraph] = tree.children!;
  assert.equal(heading!.properties!["id"], "section-2");
  assert.deepEqual(paragraph!.children, [
    text("Leverage is covered above ("),
    el("a", [text("section 2")], { href: "#section-2", dataSection: "2" }),
    text("), and it matters."),
  ]);
});

test('"(section 9)" stays plain prose when the note has no heading numbered 9', () => {
  const tree = linked(root(el("h2", [text("2. Debt Structure")]), el("p", [text("See the risks (section 9).")])));
  assert.deepEqual(tree.children![1]!.children, [text("See the risks (section 9).")]);
});

test('"(section 2.3)" links to a sub-heading, and a citation right after it stays a citation', () => {
  const citation = el("sup", [el("a", [text("16")], { href: "#user-content-fn-s16", dataFootnoteRef: true })]);
  const tree = linked(
    root(
      el("h2", [text("2. Debt Structure")]),
      el("h3", [text("2.3 Covenants")]),
      el("ul", [el("li", [text("Headroom is thin (section 2.3)"), citation, text(".")])]),
    ),
  );
  assert.equal(tree.children![1]!.properties!["id"], "section-2-3");
  assert.deepEqual(tree.children![2]!.children![0]!.children, [
    text("Headroom is thin ("),
    el("a", [text("section 2.3")], { href: "#section-2-3", dataSection: "2.3" }),
    text(")"),
    citation,
    text("."),
  ]);
});

test('"(section 2)" inside code or an existing link is left as written', () => {
  const tree = linked(
    root(
      el("h2", [text("2. Debt Structure")]),
      el("p", [el("code", [text("(section 2)")]), text(" and "), el("a", [text("the filing (section 2)")], { href: "https://example.com" })]),
      el("pre", [el("code", [text("(section 2)")])]),
    ),
  );
  assert.deepEqual(tree.children![1]!.children, [el("code", [text("(section 2)")]), text(" and "), el("a", [text("the filing (section 2)")], { href: "https://example.com" })]);
  assert.deepEqual(tree.children![2]!.children, [el("code", [text("(section 2)")])]);
});

test("when two headings share a number, the first is the section", () => {
  const tree = linked(root(el("h2", [text("2. Debt Structure")]), el("h2", [text("2. Debt Structure (again)")])));
  assert.equal(tree.children![0]!.properties!["id"], "section-2");
  assert.equal(tree.children![1]!.properties!["id"], undefined);
});

test('a heading that is just its number ("## 3") is a section too, but a word starting with a digit is not', () => {
  const tree = linked(root(el("h2", [text("3")]), el("h2", [text("4th quarter")]), el("p", [text("(section 3) (section 4)")])));
  assert.equal(tree.children![0]!.properties!["id"], "section-3");
  assert.equal(tree.children![1]!.properties!["id"], undefined);
  assert.deepEqual(tree.children![2]!.children, [text("("), el("a", [text("section 3")], { href: "#section-3", dataSection: "3" }), text(") (section 4)")]);
});

// ---- Offsets in the rendered note ----------------------------------------------

const at = (from: number, to: number) => ({ start: { offset: from }, end: { offset: to } });
const node = (tagName: string, position: ReturnType<typeof at> | undefined, children: Array<TreeNode>): TreeNode => ({
  type: "element",
  tagName,
  properties: {},
  children,
  ...(position ? { position } : {}),
});
const words = (value: string, position?: ReturnType<typeof at>): TreeNode => ({ type: "text", value, ...(position ? { position } : {}) });

test("the rendered note keeps where each piece of its text is in the Markdown", () => {
  // "Loans were 33,784.[^s1]" in a body that starts 40 characters into the note.
  const mark = node("sup", at(18, 23), [node("a", undefined, [words("1")])]);
  const tree: TreeNode = { type: "root", children: [node("p", at(0, 23), [words("Loans were 33,784.", at(0, 18)), mark])] };
  sourceOffsets(40)()(tree);
  const paragraph = tree.children![0]!;
  assert.deepEqual(paragraph.properties, { dataFrom: 40, dataTo: 63 });
  const [text, sup] = paragraph.children!;
  assert.deepEqual(text, { type: "element", tagName: "span", properties: { dataFrom: 40, dataTo: 58, dataText: true }, children: [words("Loans were 33,784.", at(0, 18))] });
  assert.deepEqual(sup!.properties, { dataFrom: 58, dataTo: 63 });
  // The mark's number is the renderer's, not the note's text: it has no place of its own.
  assert.deepEqual(sup!.children![0]!.children, [words("1")]);
});

test('"(section N)" still links inside text that keeps its place', () => {
  const tree: TreeNode = {
    type: "root",
    children: [node("h2", at(0, 9), [words("2. Debt", at(3, 9))]), node("p", at(11, 31), [words("See above (section 2).", at(11, 33))])],
  };
  sourceOffsets(0)()(tree);
  sectionLinks()(tree);
  const span = tree.children![1]!.children![0]!;
  assert.equal(span.properties!["dataFrom"], 11);
  assert.deepEqual(span.children!.map((c) => c.tagName ?? c.value), ["See above (", "a", ")."]);
});
