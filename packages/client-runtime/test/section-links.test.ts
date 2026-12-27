import { test } from "node:test";
import assert from "node:assert/strict";
import { sectionLinks, type TreeNode } from "../src/section-links.ts";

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
