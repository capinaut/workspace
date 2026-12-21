import { type RefObject, useEffect, useState } from "react";
import { passageCard, type PassageCard } from "@capinaut/client-runtime";
import type { CitedPassage } from "@capinaut/contracts";

// Cite from a document (docs/ui/slice-2.md#7-cite-from-a-document): selecting
// a passage in the viewer's original column shows a small Cite this passage
// card next to it, with its character count, or why it can't be cited.

/** Cites a passage into the note: undefined when it's in, else why not. */
export type CitePassage = (passage: Omit<CitedPassage, "_tag" | "path" | "citationId">) => Promise<string | undefined>;

interface Selected {
  readonly card: PassageCard;
  /** Where the card goes, in the container's coordinates: below the selection. */
  readonly top: number;
  readonly left: number;
}

/**
 * The selection in `container`'s columns (`data-column`, `data-page` on each
 * page's original and translation), as a card next to it. Cleared when the
 * selection goes.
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
      const card = passageCard({
        text: selection.toString(),
        columns: columns.map((c) => (c.dataset["column"] === "translation" ? "translation" : "original")),
        pages: columns.map((c) => (c.dataset["page"] ? Number(c.dataset["page"]) : undefined)),
      });
      if (card === undefined) return setSelected(undefined);
      const box = range.getBoundingClientRect();
      const frame = element.getBoundingClientRect();
      setSelected({ card, top: box.bottom - frame.top + 6, left: Math.max(0, Math.min(box.left - frame.left, frame.width - 300)) });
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
 * The Cite this passage card over the document's text. `onCite` is undefined
 * when the open file takes no citation from here (a calc file).
 */
export function CitePassageCard({ container, onCite }: { container: RefObject<HTMLElement | null>; onCite: CitePassage | undefined }) {
  const [selected, clear] = useViewerSelection(container);
  const [sent, setSent] = useState<Sent>({ kind: "idle" });
  const card = selected?.card;
  useEffect(() => setSent((s) => (s.kind === "busy" ? s : { kind: "idle" })), [card]);
  if (selected === undefined || card === undefined) return null;

  const cite = () => {
    if (card.kind !== "cite" || onCite === undefined || sent.kind === "busy") return;
    setSent({ kind: "busy" });
    void onCite({ quote: card.quote, ...(card.page !== undefined ? { page: card.page } : {}) }).then(
      (problem) => {
        if (problem !== undefined) return setSent({ kind: "failed", problem });
        setSent({ kind: "idle" });
        window.getSelection()?.removeAllRanges();
        clear();
      },
      () => setSent({ kind: "failed", problem: "The Host couldn’t add the citation." }),
    );
  };

  return (
    <div
      role="dialog"
      aria-label="Cite this passage"
      className="absolute z-20 w-[300px] rounded border border-line bg-bg px-3 py-2 text-[12.5px] shadow-lg"
      style={{ top: selected.top, left: selected.left }}
      // Clicking the card mustn't take the selection away.
      onMouseDown={(event) => event.preventDefault()}
    >
      <p className="flex items-baseline gap-2">
        <span className="font-semibold">Cite this passage</span>
        <span className={`ml-auto tabular-nums text-[11.5px] ${card.kind === "refused" ? "text-broken" : "text-muted"}`}>{card.count}</span>
      </p>
      {card.kind === "refused" ? (
        <p className="mt-1 text-muted">{card.why}</p>
      ) : onCite === undefined ? (
        <p className="mt-1 text-muted">Citations are added only to a note you edit.</p>
      ) : (
        <div className="mt-2 flex items-center gap-2">
          <button type="button" className="viewer-button" onClick={cite} disabled={sent.kind === "busy"} title="The marker goes at the end of the paragraph you came from">
            {sent.kind === "busy" ? "Citing…" : "Into this note"}
          </button>
          {/* New Analyst note arrives with Analyst notes (docs/ui/slice-2.md#8-analyst-notes-and-the-librarys-notes-list). */}
        </div>
      )}
      {sent.kind === "failed" && <p className="mt-1 text-broken">{sent.problem}</p>}
    </div>
  );
}
