import { type RefObject, useCallback, useEffect, useMemo, useRef } from "react";
import {
  allowed,
  type Allowed,
  askedUnder,
  nothingFoundLine,
  passageNow,
  refused,
  replacesPanel,
  searchOfSelection,
  searchParts,
  searchTargetQuery,
  sectionAnchor,
  sideQuestionContext,
  sideQuestionQuery,
  sourceOfSelection,
  type MarkInText,
  type SearchPart,
  type SearchTarget,
  type SideQuestionTarget,
  type TextRange,
  type ViewerTarget,
} from "@capinaut/client-runtime";
import { useWatchIf } from "./connection.tsx";
import type { ReadFile } from "./reading.ts";
import { cameFrom, navigate } from "./router.ts";
import { shownRange } from "./SelectionMenu.tsx";

// The reading view's selection actions (docs/ui/notes-and-citations.md#selecting-text-in-a-note), one hook
// for each thing the side panel can hold after a selection: the citations it touches, candidate sources,
// and a Side question. Each takes the note, its marks in reading order and its address (`base`).

/** Scrolls the rendered note to its heading numbered `section`, as "(section N)" does. */
export const scrollToSection = (root: Element | null | undefined, section: string) =>
  root?.querySelector(`#${CSS.escape(sectionAnchor(section))}`)?.scrollIntoView({ behavior: "smooth", block: "start" });

/** ← Back, when the panel replaced what it held (browser Back returns to it); undefined when it replaced nothing. */
export const usePanelBack = (base: string, search: string, notePath: string): (() => void) | undefined => {
  const from = cameFrom();
  const sameNote = from !== undefined && (from === base || from.startsWith(`${base}?`));
  return sameNote && replacesPanel(from.slice(base.length), search, notePath) ? () => window.history.back() : undefined;
};

/** Opens a search for candidate sources for a selection: the whole of it, or its uncited part. */
export const useSearchFor = (base: string) =>
  useCallback((range: TextRange, part: SearchPart) => navigate(base + searchTargetQuery({ selection: range, part, open: 0 })), [base]);

/**
 * Navigate to source (docs/ui/notes-and-citations.md#navigate-to-source): the first citation the selection
 * touches opens as a click on its mark does, with the selection in the URL so the viewer lists the others
 * above it and offers Search instead; a "(section N)" scrolls to that heading. With neither, it searches.
 */
export const useNavigateToSource = (options: {
  readonly note: ReadFile;
  readonly order: ReadonlyArray<MarkInText>;
  readonly target: ViewerTarget | undefined;
  readonly open: (target: ViewerTarget) => void;
  readonly searchFor: (range: TextRange, part: SearchPart) => void;
  readonly noteBody: RefObject<HTMLElement | null>;
}) => {
  const { note, order, target, open, searchFor, noteBody } = options;
  const canNavigate = useCallback(
    (range: TextRange): Allowed<true> =>
      sourceOfSelection(note.text, order, range)._tag === "Uncited" && searchOfSelection(note.text, order, range, "all", note.passages) === undefined
        ? refused("Nothing in the selection to search for")
        : allowed(true),
    [note.text, note.passages, order],
  );
  const navigateToSource = useCallback(
    (range: TextRange) => {
      const found = sourceOfSelection(note.text, order, range);
      if (found._tag === "Uncited") searchFor(range, "all");
      else if (found._tag === "Section") scrollToSection(noteBody.current, found.section);
      else open({ path: note.path, citationId: found.marks[0]!.citation.id, ...(found.marks[0]!.key !== undefined ? { marker: found.marks[0]!.key } : {}), selection: range });
    },
    [note.text, note.path, order, open, searchFor, noteBody],
  );
  // The citation open in the viewer, when Navigate to source opened it: the selection it came from.
  const selection = target?.path === note.path ? target.selection : undefined;
  const searchInstead = useMemo(
    () => (selection === undefined ? undefined : { parts: searchParts(note.text, order, selection), onSearch: (part: SearchPart) => searchFor(selection, part) }),
    [note.text, order, selection, searchFor],
  );
  const inSelection = useMemo(() => {
    if (selection === undefined) return undefined;
    const found = sourceOfSelection(note.text, order, selection);
    if (found._tag !== "Citations" || found.marks.length < 2) return undefined;
    return {
      marks: found.marks,
      onOpen: (mark: MarkInText) => open({ path: note.path, citationId: mark.citation.id, ...(mark.key !== undefined ? { marker: mark.key } : {}), selection }),
    };
  }, [note.text, note.path, order, selection, open]);
  return { canNavigate, navigateToSource, searchInstead, inSelection };
};

/** Candidate sources for a selection (step 3): what is searched for, what to say when nothing is found, and switching. */
export const useCandidateSearch = (options: {
  readonly note: ReadFile;
  readonly order: ReadonlyArray<MarkInText>;
  readonly base: string;
  readonly finding: SearchTarget | undefined;
  readonly searchFor: (range: TextRange, part: SearchPart) => void;
}) => {
  const { note, order, base, finding, searchFor } = options;
  return useMemo(() => {
    if (finding === undefined) return undefined;
    return {
      target: finding,
      query: searchOfSelection(note.text, order, finding.selection, finding.part, note.passages),
      // Whose text it is, said when the search finds nothing (step 5).
      nothingFound: nothingFoundLine(note.text, note.authorship, order, finding),
      parts: searchParts(note.text, order, finding.selection),
      onSearch: (part: SearchPart) => searchFor(finding.selection, part),
      onOpen: (index: number) => navigate(base + searchTargetQuery({ ...finding, open: index })),
    };
  }, [note.text, note.passages, note.authorship, order, base, finding, searchFor]);
};

/**
 * Ask a side question (docs/ui/notes-and-citations.md#ask-a-side-question): the panel quotes the selection, with
 * an empty input; nothing runs until a question is sent. Once asked, the panel shows its session, and the
 * passage it's about stays highlighted in the note: as it was when asked, wherever it is now.
 */
export const useSideQuestion = (options: {
  readonly note: ReadFile;
  readonly order: ReadonlyArray<MarkInText>;
  readonly base: string;
  readonly asking: SideQuestionTarget | undefined;
  readonly noteBody: RefObject<HTMLElement | null>;
}) => {
  const { note, order, base, asking, noteBody } = options;
  const under = useMemo(() => askedUnder(note), [note]);
  const askAbout = useCallback((range: TextRange) => navigate(base + sideQuestionQuery({ _tag: "Draft", selection: range })), [base]);
  const draft = useMemo(
    () =>
      asking?._tag === "Draft" && asking.selection.to <= note.text.length && note.text.slice(asking.selection.from, asking.selection.to).trim() !== ""
        ? sideQuestionContext(note, order, asking.selection)
        : undefined,
    [asking, note, order],
  );
  const askedId = asking?._tag === "Asked" ? asking.sessionId : undefined;
  const askedSession = useWatchIf(askedId !== undefined, (c) => c.watchSession(askedId!), `session/${askedId}`);
  const askedKind = askedSession.state.value?.kind;
  const askedContext = askedKind?._tag === "SideQuestion" ? askedKind.context : undefined;
  // Sent: its session takes the draft's place, and Back skips the draft.
  const onAsked = useCallback((sessionId: string) => navigate(base + sideQuestionQuery({ _tag: "Asked", sessionId }), { replace: true }), [base]);
  const passageAsked = useMemo(
    () =>
      asking?._tag === "Draft"
        ? draft && asking.selection
        : askedContext !== undefined && askedContext.note.dossierId === note.dossierId && askedContext.note.path === note.path
          ? passageNow(note.text, askedContext.selection)
          : undefined,
    [asking, draft, askedContext, note.dossierId, note.path, note.text],
  );
  usePassageHighlight(noteBody, passageAsked, note);
  return {
    under,
    askAbout,
    draft,
    asked: askedId === undefined ? undefined : { session: askedSession.state.value, missing: askedSession.error !== undefined },
    onAsked,
    passageFound: passageAsked !== undefined,
  };
};

/** Highlights a passage of the rendered note (the CSS Custom Highlight API), scrolled to once when it's out of view. */
const usePassageHighlight = (noteBody: RefObject<HTMLElement | null>, passage: TextRange | undefined, note: ReadFile) => {
  const passageKey = passage === undefined ? "" : `${passage.from}-${passage.to}`;
  const scrolledTo = useRef("");
  useEffect(() => {
    const root = noteBody.current;
    const range = root === null || passage === undefined ? undefined : shownRange(root, passage);
    if (typeof CSS === "undefined" || !("highlights" in CSS)) return;
    if (range === undefined) {
      CSS.highlights.delete("side-question");
      scrolledTo.current = "";
      return;
    }
    CSS.highlights.set("side-question", new Highlight(range));
    // Opened from the session list: scroll to the passage, once.
    if (scrolledTo.current !== passageKey) {
      scrolledTo.current = passageKey;
      const box = range.getBoundingClientRect();
      if (box.top < 0 || box.bottom > window.innerHeight) range.startContainer.parentElement?.scrollIntoView({ block: "center" });
    }
    return () => {
      CSS.highlights.delete("side-question");
    };
  }, [noteBody, passage, passageKey, note]);
};
