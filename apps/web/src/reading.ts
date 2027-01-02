import { type RefObject, useCallback, useEffect, useMemo, useRef } from "react";
import {
  analystMarks,
  citedCalcFiles,
  type FieldPassage,
  type MarkInText,
  nextFlagged,
  openedFrom,
  openedIndex,
  sidePanelOf,
  stepFrom,
  viewerQuery,
  type ViewerTarget,
} from "@capinaut/client-runtime";
import { ANALYST_NOTES, type CitedPassage, type NoteView, type ThesisDocument } from "@capinaut/contracts";
import { useNewAnalystNote } from "./AnalystNotes.tsx";
import { useCalcFixes } from "./CalcFixes.tsx";
import { overlayOpen, useKey, useShiftKey } from "./keys.ts";
import { navigate, notePath, useSearch } from "./router.ts";
import { useCandidateSearch, useNavigateToSource, usePanelBack, useSearchFor, useSideQuestion } from "./selection-actions.ts";

/** What reading a file with its citations needs: a note, a calc file or the signed Thesis. */
export interface ReadFile extends Pick<NoteView, "dossierId" | "path" | "title" | "text" | "bodyStart" | "version" | "authorship" | "citations"> {
  readonly companies?: NoteView["companies"];
  readonly fieldNote?: NoteView["fieldNote"];
  /** An earlier signed Thesis version: what it cites is read as it was then. */
  readonly earlier?: ThesisDocument["earlier"];
  /** A Thesis's fields. */
  readonly passages?: ReadonlyArray<FieldPassage>;
}

/**
 * Reading a file with its citations (docs/ui/notes-and-citations.md#reading-a-note):
 * the marks with J, K and Review flagged (⇧C), the open one, and what the side
 * panel holds: a citation, candidate sources for a selection, or a Side question
 * about it. All of it lives in the URL, so Back works and a link opens it
 * elsewhere. `order` is the file's marks in reading order; `text` holds the
 * rendered text. `stepping` is off where the marks aren't shown, and `ownKeys`
 * is on where J and K do something else. `address`: where it's read, when that
 * isn't the file's own.
 */
export const useReading = (
  file: ReadFile,
  {
    order,
    text,
    stepping = true,
    ownKeys = false,
    address,
  }: {
    readonly order: ReadonlyArray<MarkInText>;
    readonly text: RefObject<HTMLDivElement | null>;
    readonly stepping?: boolean;
    readonly ownKeys?: boolean;
    readonly address?: string;
  },
) => {
  const search = useSearch();
  const panel = useMemo(() => sidePanelOf(search, file.path), [search, file.path]);
  const target = panel?._tag === "Citation" ? panel.target : undefined;
  const base = address ?? notePath(file.dossierId, file.path);
  const open = useCallback((next: ViewerTarget) => navigate(base + viewerQuery(next, file.path)), [base, file.path]);
  const close = useCallback(() => navigate(base), [base]);
  // A dialog over the page (Run a Method, over the Thesis) has the keys while it's open.
  useKey("Escape", useCallback(() => !overlayOpen() && close(), [close]), panel !== undefined);

  // The opened marker (or the one a calc's citation was reached from) by its key, which edits elsewhere in the
  // file (⇧R's status line, a session's write) don't change.
  const opened = target === undefined ? undefined : openedFrom(target, file.path);
  const current = opened?.citationId;
  const currentKey = opened?.key;
  const index = current === undefined ? -1 : openedIndex(order, current, currentKey);
  const currentMark = order[index];
  // The purple dot: marks whose source the analyst fixed, in the file or in a calc file it cites.
  const calcPaths = useMemo(() => (file.earlier === undefined ? citedCalcFiles(file.citations) : []), [file.citations, file.earlier]);
  const { calcFiles, watchers: calcWatchers } = useCalcFixes(file.dossierId, calcPaths);
  const fixedMarks = useMemo(() => analystMarks(file.text, file.authorship, order, calcFiles), [file.text, file.authorship, order, calcFiles]);

  // Each marker is opened, stepped through and flagged on its own.
  const openMarker = useCallback(
    (mark: MarkInText) => open({ path: file.path, citationId: mark.citation.id, ...(mark.key !== undefined ? { marker: mark.key } : {}) }),
    [open, file.path],
  );
  const openSource = useCallback((citationId: string) => open({ path: file.path, citationId }), [open, file.path]);
  const step = useCallback(
    (delta: 1 | -1) => {
      if (order.length === 0) return;
      openMarker(order[stepFrom(order.length, index, delta)]!);
    },
    [order, index, openMarker],
  );
  const stepNext = useCallback(() => !overlayOpen() && step(1), [step]);
  const stepBack = useCallback(() => !overlayOpen() && step(-1), [step]);
  useKey("j", stepNext, stepping && !ownKeys);
  useKey("k", stepBack, stepping && !ownKeys);
  // Review flagged (⇧C): each press opens the next flagged marker.
  const following = useMemo(() => nextFlagged(order, currentMark), [order, currentMark]);
  const reviewNext = useCallback(() => {
    if (following === undefined || !stepping) return;
    openMarker(following);
  }, [following, openMarker, stepping]);
  useShiftKey("c", useCallback(() => !overlayOpen() && reviewNext(), [reviewNext]));

  // The paragraph the open citation is in stays tinted; it flashes when the viewer closes.
  const currentAt = current === undefined ? undefined : (currentMark ?? order.find((m) => m.citation.id === current))?.at;
  const previous = useRef<number | undefined>(undefined);
  useEffect(() => {
    for (const element of document.querySelectorAll(".note-block-active")) element.classList.remove("note-block-active");
    const at = current === undefined ? previous.current : currentAt;
    const mark = at === undefined ? undefined : document.querySelector<HTMLElement>(`.citation-mark[data-at="${at}"]`);
    const block = mark?.closest<HTMLElement>("[data-block], .note-body li, .note-body tr, .note-body > *");
    if (current !== undefined) {
      block?.classList.add("note-block-active");
      const box = mark?.getBoundingClientRect();
      if (mark && box && (box.top < 0 || box.bottom > window.innerHeight)) mark.scrollIntoView({ block: "center" });
    } else if (block) {
      block.classList.remove("note-block-flash");
      void block.offsetWidth;
      block.classList.add("note-block-flash");
    }
    previous.current = at;
  }, [current, currentAt, file]);

  // The selection menu's actions (docs/ui/notes-and-citations.md#selecting-text-in-a-note), each opening in the side panel.
  const searchFor = useSearchFor(base);
  const navigation = useNavigateToSource({ note: file, order, target, open, searchFor, noteBody: text });
  const candidateSearch = useCandidateSearch({ note: file, order, base, finding: panel?._tag === "Search" ? panel.target : undefined, searchFor });
  const asking = panel?._tag === "SideQuestion" ? panel.target : undefined;
  const sideQuestion = useSideQuestion({ note: file, order, base, asking, noteBody: text });
  const onBack = usePanelBack(base, search, file.path);

  // Cite this passage's New Analyst note: about the file's company, or the companies an Analyst note names.
  const createNote = useNewAnalystNote();
  const newNote = useCallback(
    (passage: CitedPassage) =>
      createNote({
        companies: file.dossierId !== ANALYST_NOTES ? [file.dossierId] : (file.companies ?? []).filter((c) => !c.noDossier).map((c) => c.dossierId),
        passage: { ...passage, dossierId: file.dossierId },
      }),
    [createNote, file.companies, file.dossierId],
  );

  const marks = useMemo(() => ({ order, currentMark, fixedMarks, openMarker, openSource }), [order, currentMark, fixedMarks, openMarker, openSource]);

  return {
    file, order, marks, base, ownKeys,
    panelOpen: panel !== undefined,
    target, asking, current, currentKey, currentMark, index,
    open, close, openSource, step, reviewNext, following, onBack,
    calcFiles, calcWatchers,
    navigation, candidateSearch, sideQuestion, newNote,
  };
};
export type Reading = ReturnType<typeof useReading>;
/** What drawing a mark needs: the same value until one of them changes, so the drawn prose is kept. */
export type Marks = Reading["marks"];
