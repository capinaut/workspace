import { useEffect, useState, type RefObject } from "react";
import type { Allowed, TextRange } from "@capinaut/client-runtime";

/**
 * The menu a selection in a note's reading view shows
 * (docs/ui/notes-and-citations.md#selecting-text-in-a-note): Ask a side
 * question, and Navigate to source. `body` is the rendered note, drawn with
 * `sourceOffsets`, so the selection is read back as a range of the note's text.
 */
export function SelectionMenu({
  body,
  canAsk,
  onAsk,
  canNavigate,
  onNavigate,
}: {
  body: RefObject<HTMLElement | null>;
  /** Whether a side question can be asked about the range; else why not. */
  canAsk: (range: TextRange) => Allowed<unknown>;
  onAsk: (range: TextRange) => void;
  /** Whether Navigate to source has anything to follow for the range; else why not. */
  canNavigate: (range: TextRange) => Allowed<unknown>;
  onNavigate: (range: TextRange) => void;
}) {
  const [shown, setShown] = useState<{ range: TextRange; top: number; left: number; below: boolean } | undefined>(undefined);

  useEffect(() => {
    // Read when the selection is made (the mouse or a key let go), not on each change while dragging.
    const read = () => {
      const root = body.current;
      const selection = window.getSelection();
      if (root === null || selection === null || selection.isCollapsed || selection.rangeCount === 0) return setShown(undefined);
      const range = selectedRange(root, selection.getRangeAt(0));
      if (range === undefined) return setShown(undefined);
      const box = selection.getRangeAt(0).getBoundingClientRect();
      const frame = root.getBoundingClientRect();
      // Above the selection, or below it when it's at the top of the window.
      const below = box.top < 56;
      setShown({ range, top: (below ? box.bottom : box.top) - frame.top, left: Math.min(Math.max(box.left + box.width / 2 - frame.left, 120), frame.width - 120), below });
    };
    const settle = () => setTimeout(read, 0);
    const cleared = () => {
      if (window.getSelection()?.isCollapsed !== false) setShown(undefined);
    };
    document.addEventListener("mouseup", settle);
    document.addEventListener("keyup", settle);
    document.addEventListener("selectionchange", cleared);
    return () => {
      document.removeEventListener("mouseup", settle);
      document.removeEventListener("keyup", settle);
      document.removeEventListener("selectionchange", cleared);
    };
  }, [body]);

  if (shown === undefined) return null;
  return (
    <div
      role="menu"
      aria-label="Selection"
      // Pressing a button mustn't drop the selection it acts on.
      onMouseDown={(event) => event.preventDefault()}
      className="absolute z-30 flex gap-1 rounded border border-line bg-bg p-1 text-[12.5px] shadow-lg"
      style={{ top: shown.top, left: shown.left, transform: `translate(-50%, ${shown.below ? "8px" : "calc(-100% - 8px)"})` }}
    >
      <MenuItem label="Ask a side question" can={canAsk(shown.range)} onChoose={() => onAsk(shown.range)} onDone={() => setShown(undefined)} />
      <MenuItem label="Navigate to source" can={canNavigate(shown.range)} onChoose={() => onNavigate(shown.range)} onDone={() => setShown(undefined)} />
    </div>
  );
}

/** One of the menu's actions: disabled, saying why, when it can't be taken. Taking it lets the selection go. */
function MenuItem({ label, can, onChoose, onDone }: { label: string; can: Allowed<unknown>; onChoose: () => void; onDone: () => void }) {
  return (
    <button
      type="button"
      role="menuitem"
      disabled={!can.ok}
      title={can.ok ? undefined : can.reason}
      onClick={() => {
        onChoose();
        window.getSelection()?.removeAllRanges();
        onDone();
      }}
      className="rounded px-2 py-1 text-fg hover:bg-selected disabled:cursor-default disabled:text-muted disabled:hover:bg-transparent"
    >
      {label}
    </button>
  );
}

/**
 * The part of `selected` inside `root`, as a range of the note's text: each
 * end read from the `data-from`/`data-to` of the text it's in. Undefined when
 * the selection isn't in the note.
 */
const selectedRange = (root: HTMLElement, selected: Range): TextRange | undefined => {
  if (!selected.intersectsNode(root)) return undefined;
  const range = selected.cloneRange();
  // Begun or ended outside the note (its meta line, the sources below): only the note's part counts.
  if (selected.comparePoint(root, 0) === 0) range.setStart(root, 0);
  if (selected.comparePoint(root, root.childNodes.length) === 0) range.setEnd(root, root.childNodes.length);
  const texts = textNodes(root);
  const first = texts.find((t) => range.comparePoint(t, t.length) >= 0);
  const last = texts.findLast((t) => range.comparePoint(t, 0) <= 0);
  if (first === undefined || last === undefined) return undefined;
  const from = offsetIn(first, range.startContainer === first ? range.startOffset : 0, "start");
  const to = offsetIn(last, range.endContainer === last ? range.endOffset : last.length, "end");
  if (from === undefined || to === undefined || from === to) return undefined;
  // A Thesis's page shows its fields in another order than its file.
  return from < to ? { from, to } : { from: to, to: from };
};

const textNodes = (root: HTMLElement): Array<Text> => {
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  const found: Array<Text> = [];
  for (let node = walker.nextNode(); node !== null; node = walker.nextNode()) {
    // The page's own words (a Thesis's headings), and the renderer's line breaks between a list's items, are nowhere in the note's text.
    if (!node.parentElement?.closest("[data-from]")) continue;
    if (node.textContent?.trim() !== "" || node.parentElement.closest("[data-text]")) found.push(node as Text);
  }
  return found;
};

/**
 * Where a point in a text node is in the note: in text written in the note
 * (`data-text`), that many characters on from where it starts; in text the
 * renderer added (a mark's number), its element's start or end.
 */
const offsetIn = (node: Text, offset: number, edge: "start" | "end"): number | undefined => {
  const holder = node.parentElement?.closest<HTMLElement>("[data-from]");
  if (holder == null) return undefined;
  const from = Number(holder.dataset["from"]);
  const to = Number(holder.dataset["to"]);
  if (holder.dataset["text"] === undefined) return edge === "start" ? from : to;
  const before = document.createRange();
  before.selectNodeContents(holder);
  before.setEnd(node, offset);
  return from + Math.min(before.toString().length, to - from);
};

/**
 * A range of the note's text in the rendered note, the other way from
 * `selectedRange`: from the `data-from`/`data-to` of the text written in the
 * note. In a Thesis's field that the file writes another way (`data-whole`), all
 * of the field. Undefined when none of it is shown.
 */
export const shownRange = (root: HTMLElement, { from, to }: TextRange): Range | undefined => {
  let start: { node: Text; offset: number } | undefined;
  let end: { node: Text; offset: number } | undefined;
  for (const holder of root.querySelectorAll<HTMLElement>("[data-text][data-from], [data-whole][data-from]")) {
    const until = Number(holder.dataset["to"]);
    let at = Number(holder.dataset["from"]);
    if (until <= from || to <= at) continue;
    const whole = holder.dataset["whole"] !== undefined;
    // A "(section N)" link splits the text it's in: each piece follows on from the last.
    const walker = document.createTreeWalker(holder, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode() as Text | null; node !== null; node = walker.nextNode() as Text | null) {
      const after = at + node.length;
      if (whole || (after > from && at < to)) {
        start ??= { node, offset: whole ? 0 : Math.max(0, from - at) };
        end = { node, offset: whole ? node.length : Math.min(node.length, to - at) };
      }
      at = after;
    }
  }
  if (start === undefined || end === undefined) return undefined;
  const range = document.createRange();
  range.setStart(start.node, start.offset);
  range.setEnd(end.node, end.offset);
  return range;
};
