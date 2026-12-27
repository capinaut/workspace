/**
 * What a note's side panel holds (docs/ui/notes-and-citations.md#selecting-text-in-a-note): one thing at a
 * time, named by the note's URL query, so a new one replaces what's there and ← Back returns to it.
 */
import { parseViewerQuery, type ViewerTarget } from "./document-display.ts";
import { parseSearchTarget, type SearchTarget } from "./selection-source.ts";
import { parseSideQuestionTarget, type SideQuestionTarget } from "./side-question.ts";

export type SidePanel =
  /** A citation in the document viewer. */
  | { readonly _tag: "Citation"; readonly target: ViewerTarget }
  /** Candidate sources a search found for a selection. */
  | { readonly _tag: "Search"; readonly target: SearchTarget }
  /** A Side question about a selection, about to be asked or asked. */
  | { readonly _tag: "SideQuestion"; readonly target: SideQuestionTarget };

/** What the side panel of the note at `notePath` holds for its URL query `search`; undefined when it's closed. */
export const sidePanelOf = (search: string, notePath: string): SidePanel | undefined => {
  const citation = parseViewerQuery(search, notePath);
  if (citation !== undefined) return { _tag: "Citation", target: citation };
  const found = parseSearchTarget(search);
  if (found !== undefined) return { _tag: "Search", target: found };
  const asking = parseSideQuestionTarget(search);
  return asking === undefined ? undefined : { _tag: "SideQuestion", target: asking };
};

/**
 * Whether the panel at `now` replaced what it held at `from` (the note's previous URL query), so ← Back
 * returns to it. Not when the panel was closed, nor between citations stepped to in the viewer, which has
 * its own ‹ ›: only a citation Navigate to source opened (it carries the selection) counts there.
 */
export const replacesPanel = (from: string, now: string, notePath: string): boolean => {
  const before = sidePanelOf(from, notePath);
  const after = sidePanelOf(now, notePath);
  if (before === undefined || after === undefined || from === now) return false;
  return !(before._tag === "Citation" && after._tag === "Citation" && after.target.selection === undefined);
};
