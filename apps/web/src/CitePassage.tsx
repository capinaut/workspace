import { type RefObject, useEffect, useRef, useState } from "react";
import { addCitationProblem, NOT_EDITABLE, passageCard, type PassageCard, type PassageToCite, type SelectedColumn } from "@capinaut/client-runtime";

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

/** New Analyst note: starts one with the passage, about the note's company, and opens it (undefined); else why not. */
export type NewNoteFromPassage = (passage: PassageToCite) => Promise<string | undefined>;

/** The card's width, in pixels: it's kept inside the document's text. */
const CARD_WIDTH = 300;

interface Selected {
  readonly card: PassageCard;
  /** Where the card goes, in the container's coordinates: below the selection. */
  readonly top: number;
  readonly left: number;
}

/** `range`, cut to what of it is inside `node`. */
const clipped = (range: Range, node: Node): Range => {
  const whole = document.createRange();
  whole.selectNodeContents(node);
  const clip = range.cloneRange();
  if (range.compareBoundaryPoints(Range.START_TO_START, whole) < 0) clip.setStart(whole.startContainer, whole.startOffset);
  if (range.compareBoundaryPoints(Range.END_TO_END, whole) > 0) clip.setEnd(whole.endContainer, whole.endOffset);
  return clip;
};

/** A column's paragraphs and table cells. */
const blocksOf = (column: HTMLElement) => column.querySelectorAll<HTMLElement>("p, td");

/** The text of `range` in `column`, a line for each of its paragraphs and table cells, as a selection's text reads. */
const selectedText = (column: HTMLElement, range: Range): string =>
  [...blocksOf(column)].filter((block) => range.intersectsNode(block)).map((block) => clipped(range, block).toString()).join("\n");

/** The text of `column` before where `range` starts, a line for each of its paragraphs and table cells, as a selection's text reads. */
const textBefore = (column: HTMLElement, range: Range): string => {
  const parts: Array<string> = [];
  for (const block of blocksOf(column)) {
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
 * What a selection holds of a column (`data-column`, with `data-page` and `data-page-end`, or for a page
 * without a number `data-start`, else `data-at`).
 */
const selectedColumn = (column: HTMLElement, range: Range): SelectedColumn => {
  const inColumn = clipped(range, column);
  const { start, at, pageEnd } = column.dataset;
  const shown = start ? { from: Number(start) } : at ? { at: JSON.parse(at) as Record<string, string | number> } : undefined;
  return {
    column: column.dataset["column"] === "translation" ? "translation" : "original",
    page: column.dataset["page"] ? Number(column.dataset["page"]) : undefined,
    ...(pageEnd ? { pageEnd: Number(pageEnd) } : {}),
    text: selectedText(column, inColumn),
    ...(shown ? { shown: { ...shown, before: textBefore(column, inColumn) } } : {}),
  };
};

/**
 * The selection in `container`'s columns, as a card next to it. Cleared when
 * the selection goes. A pointer or key let go inside the card (`card`) isn't
 * a new selection.
 */
const useViewerSelection = (container: RefObject<HTMLElement | null>, card: RefObject<HTMLElement | null>): [Selected | undefined, () => void] => {
  const [selected, setSelected] = useState<Selected | undefined>(undefined);
  useEffect(() => {
    const read = () => {
      const element = container.current;
      const selection = window.getSelection();
      if (element === null || selection === null || selection.isCollapsed || selection.rangeCount === 0) return setSelected(undefined);
      const range = selection.getRangeAt(0);
      if (!element.contains(range.commonAncestorContainer)) return setSelected(undefined);
      const columns = [...element.querySelectorAll<HTMLElement>("[data-column]")].filter((c) => range.intersectsNode(c)).map((c) => selectedColumn(c, range));
      const passage = passageCard({ columns });
      if (passage === undefined) return setSelected(undefined);
      const box = range.getBoundingClientRect();
      const frame = element.getBoundingClientRect();
      setSelected({ card: passage, top: box.bottom - frame.top + 6, left: Math.max(0, Math.min(box.left - frame.left, frame.width - CARD_WIDTH)) });
    };
    // A selection is read once the pointer or keys let go of it; one that goes away clears the card.
    const timers = new Set<number>();
    const settled = (event: Event) => {
      if (event.target instanceof Node && card.current?.contains(event.target)) return;
      const timer = window.setTimeout(() => {
        timers.delete(timer);
        read();
      }, 0);
      timers.add(timer);
    };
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
      for (const timer of timers) window.clearTimeout(timer);
    };
  }, [container, card]);
  return [selected, () => setSelected(undefined)];
};

type Sent = { readonly kind: "idle" } | { readonly kind: "busy"; readonly making: "marker" | "note" } | { readonly kind: "failed"; readonly problem: string };

/**
 * The Cite this passage card over the document's text. `citing` is undefined
 * when the open file takes no citation from here: a calc file, a note the
 * analyst can't edit, or a past version of the note. A new Analyst note always can.
 */
export function CitePassageCard({
  container,
  citing,
  newNote,
}: {
  container: RefObject<HTMLElement | null>;
  citing: CitePassage | undefined;
  newNote: NewNoteFromPassage;
}) {
  const cardElement = useRef<HTMLDivElement>(null);
  const [selected, clear] = useViewerSelection(container, cardElement);
  const [sent, setSent] = useState<Sent>({ kind: "idle" });
  const card = selected?.card;
  // The selection's content, not its object: reading the same selection again leaves the card as it was.
  const cardKey = card === undefined ? undefined : JSON.stringify(card);
  const latestKey = useRef(cardKey);
  latestKey.current = cardKey;
  const request = useRef(0);
  // A card gone (another citation opened) has nothing to settle: its selection isn't the one there now.
  const live = useRef(true);
  useEffect(() => {
    live.current = true;
    return () => {
      live.current = false;
    };
  }, []);
  useEffect(() => setSent((s) => (s.kind === "busy" ? s : { kind: "idle" })), [cardKey]);
  if (selected === undefined || card === undefined) return null;

  const send = (making: "marker" | "note", how: (passage: PassageToCite) => Promise<string | undefined>) => {
    if (card.kind !== "cite" || sent.kind === "busy") return;
    setSent({ kind: "busy", making });
    const mine = ++request.current;
    const forKey = cardKey;
    const settle = (problem: string | undefined) => {
      if (!live.current || mine !== request.current) return;
      // The analyst selected something else meanwhile: that selection's card stays as it is.
      if (forKey !== latestKey.current) return setSent({ kind: "idle" });
      if (problem !== undefined) return setSent({ kind: "failed", problem });
      setSent({ kind: "idle" });
      window.getSelection()?.removeAllRanges();
      clear();
    };
    void how(card.passage).then(settle, () => settle(addCitationProblem({ _tag: "Defect" })));
  };

  return (
    <div
      ref={cardElement}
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
      ) : (
        <>
          {citing === undefined && <p className="mt-1 text-muted">{NOT_EDITABLE}</p>}
          <div className="mt-2 flex items-center gap-2">
            {citing !== undefined && (
              <button type="button" className="viewer-button" onClick={() => send("marker", citing.cite)} disabled={sent.kind === "busy"} title={citing.markerGoes}>
                {sent.kind === "busy" && sent.making === "marker" ? "Citing…" : "Into this note"}
              </button>
            )}
            <button
              type="button"
              className="viewer-button"
              onClick={() => send("note", newNote)}
              disabled={sent.kind === "busy"}
              title="Starts a note of yours with this passage and its citation"
            >
              {sent.kind === "busy" && sent.making === "note" ? "Creating…" : "New Analyst note"}
            </button>
          </div>
        </>
      )}
      {sent.kind === "failed" && <p className="mt-1 text-broken">{sent.problem}</p>}
    </div>
  );
}
