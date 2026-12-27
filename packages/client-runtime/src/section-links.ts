/**
 * "(section N)" cross-references in a note
 * (docs/ui/notes-and-citations.md#navigate-to-source, step 2). Agent-written
 * notes point at their own numbered headings in prose, e.g. "(section 2)"
 * for `## 2. Debt Structure`. The reading view links each one to its heading,
 * but only when the note has a heading with that number.
 */

/** A node of the rendered note, as react-markdown hands it to a rehype plugin (hast). */
export interface TreeNode {
  type: string;
  tagName?: string;
  properties?: Record<string, unknown>;
  children?: Array<TreeNode>;
  value?: string;
  /** Where it is in the Markdown it was rendered from, when it is there as written. */
  position?: { start: { offset?: number }; end: { offset?: number } };
}

/** The id a heading numbered `number` gets, e.g. "section-2-3" for 2.3. */
export const sectionAnchor = (number: string) => `section-${number.replaceAll(".", "-")}`;

const HEADING = /^h[1-6]$/;
/** Text that is already a link, or code, is left as written. */
const LEFT_AS_WRITTEN = new Set(["a", "code", "pre"]);
/** An ATX heading line of the Markdown (`## 2. Debt Structure`, its closing `#`s left out): its text. */
const HEADING_LINE = /^ {0,3}#{1,6}[ \t]+(.*?)(?:[ \t]+#+)?[ \t]*$/;
export const headingText = (line: string): string | undefined => HEADING_LINE.exec(line)?.[1]?.trim();

/** A heading's number, e.g. "2.3" in "2.3 Covenants" or "2." in "2. Debt Structure". */
export const NUMBERED = /^\s*(\d+(?:\.\d+)*)\.?(?:\s|$)/;
/** A "(section N)" cross-reference: the label in the link, then N. */
export const REFERENCE = /\((section (\d+(?:\.\d+)*))\)/gi;

const textOf = (node: TreeNode): string => (node.type === "text" ? (node.value ?? "") : (node.children ?? []).map(textOf).join(""));

/**
 * A rehype plugin: gives each numbered heading its section's id, and turns
 * each "(section N)" in prose into a link to it. The link is an `a` with
 * `href="#section-N"` and `data-section="N"`.
 */
export const sectionLinks = () => (tree: TreeNode) => {
  const sections = new Set<string>();
  const number = (node: TreeNode) => {
    if (node.type === "element" && HEADING.test(node.tagName ?? "")) {
      const found = NUMBERED.exec(textOf(node))?.[1];
      if (found !== undefined && !sections.has(found)) {
        node.properties = { ...node.properties, id: sectionAnchor(found) };
        sections.add(found);
      }
      return;
    }
    for (const child of node.children ?? []) number(child);
  };
  number(tree);

  const link = (node: TreeNode) => {
    if (node.children === undefined || LEFT_AS_WRITTEN.has(node.tagName ?? "")) return;
    node.children = node.children.flatMap((child) => {
      if (child.type !== "text") {
        link(child);
        return [child];
      }
      const value = child.value ?? "";
      const parts: Array<TreeNode> = [];
      let last = 0;
      for (const match of value.matchAll(REFERENCE)) {
        const label = match[1]!;
        const section = match[2]!;
        if (!sections.has(section)) continue;
        const from = match.index + 1;
        if (from > last) parts.push({ type: "text", value: value.slice(last, from) });
        parts.push({ type: "element", tagName: "a", properties: { href: `#${sectionAnchor(section)}`, dataSection: section }, children: [{ type: "text", value: label }] });
        last = from + label.length;
      }
      if (parts.length === 0) return [child];
      if (last < value.length) parts.push({ type: "text", value: value.slice(last) });
      return parts;
    });
  };
  link(tree);
};
