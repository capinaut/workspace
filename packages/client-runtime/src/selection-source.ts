/**
 * Navigate to source for a selection in a note's reading view
 * (docs/ui/notes-and-citations.md#navigate-to-source): what the selected text
 * comes from, by recorded provenance. Searching the documents when nothing
 * is cited comes later (#87).
 */
import type { MarkInText } from "./document-display.ts";
import { NUMBERED, REFERENCE, type TreeNode } from "./section-links.ts";

/** A range of the note's text: UTF-16 offsets, `to` exclusive. */
export interface TextRange {
  readonly from: number;
  readonly to: number;
}

export type SelectionSource =
  /** The citations the selection touches, in reading order, each footnote once: the first opens, the others are listed. */
  | { readonly _tag: "Citations"; readonly marks: ReadonlyArray<MarkInText> }
  /** The selection is a "(section N)" cross-reference to the note's heading numbered N. */
  | { readonly _tag: "Section"; readonly section: string }
  | { readonly _tag: "Uncited" };

/** Where a marker's text is: its stretch, or from a Host that doesn't send it, its own `[^id]`. */
const stretchOf = (mark: MarkInText): TextRange => mark.stretch ?? { from: mark.at, to: mark.at + `[^${mark.citation.id}]`.length };

/** The numbers of the note's numbered headings (`## 2. Debt Structure`), as `sectionLinks` gives them ids. */
const headingNumbers = (text: string): Set<string> => {
  const numbers = new Set<string>();
  for (const line of text.split("\n")) {
    const heading = /^ {0,3}#{1,6}[ \t]+(.*)$/.exec(line);
    const found = heading === null ? undefined : NUMBERED.exec(heading[1]!)?.[1];
    if (found !== undefined) numbers.add(found);
  }
  return numbers;
};

/** The selection without the space and punctuation at its ends. */
const trimmed = (text: string, { from, to }: TextRange): TextRange => {
  const loose = /[\s,.;:]/;
  while (from < to && loose.test(text[from]!)) from += 1;
  while (to > from && loose.test(text[to - 1]!)) to -= 1;
  return { from, to };
};

/** The heading a selection inside a "(section N)" cross-reference points to, when the note has one numbered N. */
const sectionAt = (text: string, selected: TextRange): string | undefined => {
  const { from, to } = trimmed(text, selected);
  if (from >= to) return undefined;
  for (const match of text.matchAll(REFERENCE)) {
    if (match.index <= from && to <= match.index + match[0].length) return headingNumbers(text).has(match[2]!) ? match[2]! : undefined;
  }
  return undefined;
};

/**
 * What Navigate to source follows for `selected`: a "(section N)"
 * cross-reference it lies within, else the citations whose marker's text
 * (`MarkInText.stretch`) it overlaps.
 */
export const sourceOfSelection = (text: string, order: ReadonlyArray<MarkInText>, selected: TextRange): SelectionSource => {
  const section = sectionAt(text, selected);
  if (section !== undefined) return { _tag: "Section", section };
  const seen = new Set<string>();
  const marks = order.filter((mark) => {
    const { from, to } = stretchOf(mark);
    if (!(from < selected.to && selected.from < to) || seen.has(mark.citation.id)) return false;
    seen.add(mark.citation.id);
    return true;
  });
  return marks.length > 0 ? { _tag: "Citations", marks } : { _tag: "Uncited" };
};

// ---- Offsets in the rendered note ----------------------------------------------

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
