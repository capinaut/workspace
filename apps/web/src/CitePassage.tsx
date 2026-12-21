import { type RefObject, useEffect, useState } from "react";
import { addCitationProblem, NOT_EDITABLE, passageCard, type PassageCard, type PassageToCite } from "@capinaut/client-runtime";

// Cite from a document (docs/ui/slice-2.md#7-cite-from-a-document): selecting
// a passage in the viewer's original column shows a small Cite this passage
// card next to it, with its character count, or why it can't be cited.

/** Into this note: cites a passage of the open document into the note, and says where its marker goes. */
export interface CitePassage {
  /** Undefined once it's in, else why not. */
  readonly cite: (passage: PassageToCite) => Promise<string | undefined>;
  /** For Into this note's tooltip (`markerGoes`). */
  readonly markerGoes: string;
}

/** The card's width, in pixels: it's kept inside the document's text. */
const CARD_WIDTH = 300;

interface Selected {
  readonly card: PassageCard;
  /** Where the card goes, in the container's coordinates: below the selection. */
  readonly top: number;
  readonly left: number;
}

/** The text of `column` before where `range` starts, a line for each of its paragraphs and table cells, as a selection's text reads. */
const textBefore = (column: HTMLElement, range: Range): string => {
  const parts: Array<string> = [];
  for (const block of column.querySelectorAll<HTMLElement>("p, td")) {
    if (block.contains(range.startContainer)) {
      const head = document.createRange();
      head.setStart(block, 0);
      head.setEnd(range.startContainer, range.startOffset);
      parts.push(head.toString());
      break;
    }
    // A block that starts inside the selection, or after it.
    if (range.comparePoint(block, 0) >= 0) break;
    parts.push(block.textContent ?? "");
  }
  return parts.join("\n");
};

/**
 * The selection in `container`'s columns (`data-column` on each page's
 * original and translation, with `data-page`, or `data-start` for a page
 * without a number), as a card next to it. Cleared when the selection goes.
 */
const useViewerSelection = (container: RefObject<HTMLElement | null>): [Selected | undefined, () => void] => {
  const [selected, setSelected] = useState<Selected | undefined>(undefined);
  useEffect(() => {
    const read = () => {
      const element = container.current;
      const selection = window.getSelection();
      if (element === null || selection === null || selection.isCollapsed || selection.rangeCount === 0) return setSelected(undefined);
      const range = selection.getRangeAt(0);
      if (!element.contains(range.commonAncestorContainer)) return setSelected(undefined);
      const columns = [...element.querySelectorAll<HTMLElement>("[data-column]")].filter((c) => range.intersectsNode(c));
      if (columns.length === 0) return setSelected(undefined);
      // In a document without pages, where the shown text starts says which repeat of the quote this is.
      const only = columns.length === 1 ? columns[0]! : undefined;
      const start = only?.dataset["start"];
      const card = passageCard({
        text: selection.toString(),
        columns: columns.map((c) => (c.dataset["column"] === "translation" ? "translation" : "original")),
        pages: columns.map((c) => (c.dataset["page"] ? Number(c.dataset["page"]) : undefined)),
        ...(only !== undefined && start ? { shown: { from: Number(start), before: textBefore(only, range) } } : {}),
      });
      if (card === undefined) return setSelected(undefined);
      const box = range.getBoundingClientRect();
      const frame = element.getBoundingClientRect();
      setSelected({ card, top: box.bottom - frame.top + 6, left: Math.max(0, Math.min(box.left - frame.left, frame.width - CARD_WIDTH)) });
    };
    // A selection is read once the pointer or keys let go of it; one that goes away clears the card.
    const settled = () => window.setTimeout(read, 0);
    const changed = () => {
      if (window.getSelection()?.isCollapsed !== false) setSelected(undefined);
    };
    document.addEventListener("mouseup", settled);
    document.addEventListener("keyup", settled);
    document.addEventListener("selectionchange", changed);
    return () => {
      document.removeEventListener("mouseup", settled);
      document.removeEventListener("keyup", settled);
      document.removeEventListener("selectionchange", changed);
    };
  }, [container]);
  return [selected, () => setSelected(undefined)];
};

type Sent = { readonly kind: "idle" } | { readonly kind: "busy" } | { readonly kind: "failed"; readonly problem: string };

/**
 * The Cite this passage card over the document's text. `citing` is undefined
 * when the open file takes no citation from here: a calc file, a note the
 * analyst can't edit, or a past version of the note.
 */
export function CitePassageCard({ container, citing }: { container: RefObject<HTMLElement | null>; citing: CitePassage | undefined }) {
  const [selected, clear] = useViewerSelection(container);
  const [sent, setSent] = useState<Sent>({ kind: "idle" });
  const card = selected?.card;
  useEffect(() => setSent((s) => (s.kind === "busy" ? s : { kind: "idle" })), [card]);
  if (selected === undefined || card === undefined) return null;

  const cite = () => {
    if (card.kind !== "cite" || citing === undefined || sent.kind === "busy") return;
    setSent({ kind: "busy" });
    void citing.cite(card.passage).then(
      (problem) => {
        if (problem !== undefined) return setSent({ kind: "failed", problem });
        setSent({ kind: "idle" });
        window.getSelection()?.removeAllRanges();
        clear();
      },
      () => setSent({ kind: "failed", problem: addCitationProblem({ _tag: "Defect" }) }),
    );
  };

  return (
    <div
      role="dialog"
      aria-label="Cite this passage"
      className="absolute z-20 rounded border border-line bg-bg px-3 py-2 text-[12.5px] shadow-lg"
      style={{ top: selected.top, left: selected.left, width: CARD_WIDTH }}
      // Clicking the card mustn't take the selection away.
      onMouseDown={(event) => event.preventDefault()}
    >
      <p className="flex items-baseline gap-2">
        <span className="font-semibold">Cite this passage</span>
        <span className={`ml-auto tabular-nums text-[11.5px] ${card.kind === "refused" ? "text-broken" : "text-muted"}`}>{card.count}</span>
      </p>
      {card.kind === "refused" ? (
        <p className="mt-1 text-muted">{card.why}</p>
      ) : citing === undefined ? (
        <p className="mt-1 text-muted">{NOT_EDITABLE}</p>
      ) : (
        <div className="mt-2 flex items-center gap-2">
          <button type="button" className="viewer-button" onClick={cite} disabled={sent.kind === "busy"} title={citing.markerGoes}>
            {sent.kind === "busy" ? "Citing…" : "Into this note"}
          </button>
          {/* New Analyst note arrives with Analyst notes (docs/ui/slice-2.md#8-analyst-notes-and-the-librarys-notes-list). */}
        </div>
      )}
      {sent.kind === "failed" && <p className="mt-1 text-broken">{sent.problem}</p>}
    </div>
  );
}
