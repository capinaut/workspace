/**
 * The reading view's rehype plugins: they change the note as react-markdown
 * renders it (hast), so the web UI alone uses them.
 */
import { NUMBERED, REFERENCE, sectionAnchor } from "@capinaut/client-runtime";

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

const HEADING = /^h[1-6]$/;
/** Text that is already a link, or code, is left as written. */
const LEFT_AS_WRITTEN = new Set(["a", "code", "pre"]);

const textOf = (node: TreeNode): string => (node.type === "text" ? (node.value ?? "") : (node.children ?? []).map(textOf).join(""));

/**
 * "(section N)" cross-references (docs/ui/notes-and-citations.md#navigate-to-source, step 2). A rehype plugin:
 * gives each numbered heading its section's id, and turns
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

/**
 * A rehype plugin: keeps in the rendered note where its text is in the
 * Markdown, so a selection in the reading view becomes a range of the note's
 * text. Each element written in the Markdown gets `data-from` and `data-to`
 * (offsets into the note; the tree's are into its body, which starts at
 * `bodyStart`); each piece of text is wrapped in a `span` that has them and
 * `data-text`. Text the renderer adds (a mark's number) has none. Runs before
 * `sectionLinks`, which then splits text inside the spans.
 */
export const sourceOffsets = (bodyStart: number) => () => (tree: TreeNode) => {
  const placeOf = (node: TreeNode) => {
    const from = node.position?.start.offset;
    const to = node.position?.end.offset;
    return from === undefined || to === undefined ? undefined : { dataFrom: bodyStart + from, dataTo: bodyStart + to };
  };
  const walk = (node: TreeNode) => {
    node.children = node.children?.map((child) => {
      const place = placeOf(child);
      if (child.type === "text") {
        return place === undefined ? child : { type: "element", tagName: "span", properties: { ...place, dataText: true }, children: [child] };
      }
      if (child.type === "element" && place !== undefined) child.properties = { ...child.properties, ...place };
      walk(child);
      return child;
    });
  };
  walk(tree);
};
