import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import Markdown, { type Components } from "react-markdown";
import remarkGfm from "remark-gfm";
import {
  addCitationProblem,
  analystMarks,
  askedUnder,
  citedCalcFiles,
  flaggedInOrder,
  nextFlagged,
  healthLabel,
  healthLine,
  healthText,
  marginMark,
  markerGoes,
  markCitedFrom,
  markerPlace,
  markerProblem,
  marksInOrder,
  nothingFoundLine,
  openedHealth,
  openedFrom,
  openedIndex,
  parseSearchTarget,
  parseSideQuestionTarget,
  parseViewerQuery,
  passageChange,
  passageNow,
  passageOf,
  plainWords,
  removalsBetween,
  sectionAnchor,
  sectionLinks,
  searchOfSelection,
  searchTargetQuery,
  sideQuestionContext,
  sideQuestionQuery,
  sourceOffsets,
  sourceOfSelection,
  sourceLabel,
  stepFrom,
  viewerQuery,
  visibleChanges,
  type MarkInText,
  type SearchPart,
  type TextRange,
  type ViewerTarget,
} from "@capinaut/client-runtime";
import {
  ANALYST_NOTES,
  type AuthorshipRange,
  type Citation,
  type CitationHealth,
  type CitedPassage,
  type HealthCounts,
  isNotePath,
  type NoteAtVersion,
  type NoteAuthor,
  type NoteHistory,
  type NoteView,
  type VersionChange,
} from "@capinaut/contracts";
import { health as healthTokens } from "@capinaut/tokens";
import { isOwn, opensToWrite, ownHistoryPath, OwnNoteMeta, useNewAnalystNote } from "./AnalystNotes.tsx";
import { useCalcFixes } from "./CalcFixes.tsx";
import { Kbd } from "./components/Kbd.tsx";
import { useConnection, useWatch, useWatchIf } from "./connection.tsx";
import { formatDay, formatTime, harnessName } from "./format.ts";
import { HistoryPanel, historyQuery, parseHistoryQuery, SourcesChanged, VersionBar } from "./History.tsx";
import { useKey, useShiftKey } from "./keys.ts";
import { markTitle } from "./mark-title.ts";
import { KeptNotice, Link, RemovedBanner } from "./NoteBanners.tsx";
import { ReviewButton, ReviewedHere, ReviewStatus, useMarkReview } from "./Review.tsx";
import { canGoBack, dossierPath, libraryPath, navigate, notePath, sessionPath, useSearch } from "./router.ts";
import { CandidateSources } from "./CandidateSources.tsx";
import { SelectionMenu, shownRange } from "./SelectionMenu.tsx";
import { SideQuestionPanel } from "./SideQuestion.tsx";
import { Viewer } from "./Viewer.tsx";

const noop = () => {};
const NoteEditor = lazy(() => import("./NoteEditor.tsx").then((m) => ({ default: m.NoteEditor })));
/** Into this note while the note is edited: set by the editor (`NoteEditor`'s `citeAtCursor`). */
type CiteAtCursor = (passage: CitedPassage) => Promise<string | undefined>;

/**
 * The reading view (docs/ui/notes-and-citations.md#reading-a-note): the
 * meta line with citation health, the note in a serif column, margin marks
 * from version history and, on a wide screen, the sources in the margin
 * with what each check found. A mark opens its source in the document
 * viewer beside the note; `?c=s3` in the URL says which. The margin's
 * other tab is the note's History (`H`); `?history&v=<id>` shows a past
 * version in place of the note.
 */
export function NoteScreen({ dossierId, path }: { dossierId: string; path: string }) {
  const { state, error } = useWatch((c) => c.watchNote(dossierId, path), `note/${dossierId}/${path}`);
  const note = state.value;
  // The analyst's own note opens ready to write, unless its address asks for a citation or its History, or it's deleted.
  const [chosen, setEditing] = useState<boolean | undefined>(undefined);
  const [toWrite] = useState(() => opensToWrite({ dossierId, path }, window.location.search));
  const [foundRemoved, setFoundRemoved] = useState(note?.removed);
  if (foundRemoved === undefined && note !== undefined) setFoundRemoved(note.removed);
  const editing = chosen ?? (toWrite && foundRemoved === false);
  const editable = isNotePath(path) && note?.removed !== true;
  const edit = useCallback(() => setEditing(true), []);
  const read = useCallback(() => setEditing(false), []);
  if (error !== undefined) {
    return (
      <div className="mx-auto mt-24 max-w-md px-6">
        <h1 className="text-[15px] font-semibold">This note isn’t on this Host</h1>
        <p className="mt-2 text-muted">
          {dossierId === ANALYST_NOTES ? (
            <>
              There’s no {path}. <Link to={libraryPath}>Back to your notes</Link>
            </>
          ) : (
            <>
              {error._tag === "DossierNotFound" ? `There’s no Dossier “${dossierId}”.` : `${dossierId} has no ${path}.`}{" "}
              <Link to={dossierPath(dossierId)}>Back to the Dossier</Link>
            </>
          )}
        </p>
      </div>
    );
  }
  if (note === undefined) return <div className="px-6 py-5 text-muted">Opening the note…</div>;
  // A note deleted while it's being edited stays in the editor, paused, with its last text.
  return <Reading note={note} onEdit={editable ? edit : undefined} onDoneEditing={editing && isNotePath(path) ? read : undefined} />;
}

/** Below this the note is too narrow to read beside the viewer: the viewer becomes the document page. */
const MIN_NOTE = 380;
const MIN_VIEWER = 360;
const WIDTH_KEY = "capinaut.viewerWidth";

const storedWidth = () => {
  try {
    const value = Number(localStorage.getItem(WIDTH_KEY));
    return Number.isFinite(value) && value >= MIN_VIEWER ? value : undefined;
  } catch {
    return undefined;
  }
};

/**
 * The note read, or edited in its place while `onDoneEditing` (the editor's
 * Done) is given. The document viewer opens beside either: while the note is
 * edited, Cite this passage puts its marker at the editor's cursor.
 */
function Reading({ note, onEdit, onDoneEditing }: { note: NoteView; onEdit: (() => void) | undefined; onDoneEditing: (() => void) | undefined }) {
  const editing = onDoneEditing !== undefined;
  const citations = useMemo(() => new Map(note.citations.map((c) => [c.id.toLowerCase(), c])), [note.citations]);
  const body = note.text.slice(note.bodyStart);

  // The open citation lives in the URL, so Back works and a link opens it elsewhere.
  const search = useSearch();
  const target = useMemo(() => parseViewerQuery(search, note.path), [search, note.path]);
  const base = notePath(note.dossierId, note.path);
  const open = useCallback((next: ViewerTarget) => navigate(base + viewerQuery(next, note.path)), [base, note.path]);
  const close = useCallback(() => navigate(base), [base]);
  // Or a search for candidate sources, opened by Navigate to source on a selection: in the side panel too.
  const finding = useMemo(() => (target === undefined ? parseSearchTarget(search) : undefined), [search, target]);
  // Or a Side question about a selection: about to be asked, or asked.
  const asking = useMemo(
    () => (target === undefined && finding === undefined ? parseSideQuestionTarget(search) : undefined),
    [search, target, finding],
  );
  const panelOpen = target !== undefined || finding !== undefined || asking !== undefined;

  // History, the margin's other tab, and a past version shown in place of the note.
  const historyRoute = useMemo(() => parseHistoryQuery(search), [search]);
  const versionId = historyRoute.version;
  const past = versionId !== undefined;
  const history = useWatchIf(historyRoute.open, (c) => c.watchNoteHistory(note.dossierId, note.path), `history/${note.dossierId}/${note.path}`).state.value;
  const atVersion = useWatchIf(past, (c) => c.watchNoteVersion(note.dossierId, note.path, versionId!), `version/${note.dossierId}/${note.path}/${versionId}`);
  const openVersion = useCallback((id: string | undefined) => navigate(base + historyQuery(id)), [base]);
  // Below `xl`, History lies over the note: picking a version folds it away so the version can be read.
  // Opened on a past version (a link, a reload), the version is what's read.
  const [drawer, setDrawer] = useState(() => historyRoute.version === undefined);
  // Back at now (Back, a restore, `]` to the newest), the list shows again; not when it was picked from the list.
  const picked = useRef(false);
  useEffect(() => {
    if (versionId === undefined && !picked.current) setDrawer(true);
    picked.current = false;
  }, [versionId]);
  const pickVersion = useCallback(
    (id: string | undefined) => {
      setDrawer(false);
      // Only a pick that changes the version runs the effect, which then clears this.
      picked.current = id !== versionId;
      openVersion(id);
    },
    [openVersion, versionId],
  );
  const showDrawer = useCallback(() => setDrawer(true), []);
  const toggleHistory = useCallback(() => {
    setDrawer(true);
    // With the list folded away on a narrow screen (`xl` is 80rem), H brings it back rather than leaving History.
    if (historyRoute.open && !drawer && !window.matchMedia("(min-width: 80rem)").matches) return;
    navigate(base + (historyRoute.open ? "" : historyQuery()));
  }, [base, historyRoute.open, drawer]);
  // `[` older, `]` newer; the newest is the note as it is now.
  const stepVersion = useCallback(
    (delta: 1 | -1) => {
      const versions = history?.versions ?? [];
      const at = versionId === undefined ? 0 : versions.findIndex((v) => v.id === versionId);
      if (at < 0 || versions[at + delta] === undefined) return;
      openVersion(at + delta === 0 ? undefined : versions[at + delta]!.id);
    },
    [history, versionId, openVersion],
  );
  const older = useCallback(() => stepVersion(1), [stepVersion]);
  const newer = useCallback(() => stepVersion(-1), [stepVersion]);
  // History is the reading view's margin: not beside the editor.
  useKey("h", toggleHistory, !editing);
  useKey("[", older, historyRoute.open && !editing);
  useKey("]", newer, historyRoute.open && !editing);
  // A margin mark opens the version that wrote its passage.
  const openMark = useCallback(
    (event: React.MouseEvent) => {
      const mark = event.target instanceof Element ? event.target.closest<HTMLElement>(".margin-mark[data-version]") : null;
      const id = mark?.dataset["version"];
      if (!id) return;
      // The latest version is the note as it is: History opens on it, with its list in view.
      if (id === note.latestVersion) {
        setDrawer(true);
        openVersion(undefined);
      } else pickVersion(id);
    },
    [pickVersion, openVersion, note.latestVersion],
  );

  // Each marker is opened, stepped through and flagged on its own.
  const order = useMemo(() => marksInOrder(note.text, note.citations), [note.text, note.citations]);
  // The opened marker (or the one a calc's citation was reached from) by its key, which edits elsewhere in the
  // note (⇧R's status line, a session's write) don't change.
  const opened = target === undefined ? undefined : openedFrom(target, note.path);
  const current = opened?.citationId;
  const currentKey = opened?.key;
  const index = current === undefined ? -1 : openedIndex(order, current, currentKey);
  const currentMark = order[index];
  // The purple dot: marks whose source the analyst fixed, in the note or in a calc file it cites.
  const calcPaths = useMemo(() => citedCalcFiles(note.citations), [note.citations]);
  const { calcFiles, watchers: calcWatchers } = useCalcFixes(note.dossierId, calcPaths);
  const fixedMarks = useMemo(() => analystMarks(note.text, note.authorship, order, calcFiles), [note.text, note.authorship, order, calcFiles]);
  const openMarker = useCallback(
    (mark: MarkInText) => open({ path: note.path, citationId: mark.citation.id, ...(mark.key !== undefined ? { marker: mark.key } : {}) }),
    [open, note.path],
  );
  const step = useCallback(
    (delta: 1 | -1) => {
      if (order.length === 0) return;
      openMarker(order[stepFrom(order.length, index, delta)]!);
    },
    [order, index, openMarker],
  );
  const stepNext = useCallback(() => step(1), [step]);
  const stepBack = useCallback(() => step(-1), [step]);
  useKey("j", stepNext, !past);
  useKey("k", stepBack, !past);
  // Esc closes the viewer, or goes back to now from History.
  useKey("Escape", close, panelOpen || historyRoute.open);
  useKey("e", onEdit ?? noop, onEdit !== undefined && !past && !editing);
  // Mark reviewed (⇧R): on a past version, only on the one the analyst reviewed while the note
  // changed since. There it marks today's version, and goes back to it.
  const reviewedHere = past && note.review?.changedSince === true && versionId === note.review.version;
  const review = useMarkReview(note, { active: !editing && (!past || reviewedHere), onMarked: past ? close : undefined });

  // Review flagged (⇧C): each press opens the next flagged marker.
  const flagged = useMemo(() => flaggedInOrder(order), [order]);
  const following = nextFlagged(flagged, currentMark);
  const reviewNext = useCallback(() => {
    if (following === undefined || past) return;
    openMarker(following);
  }, [following, openMarker, past]);
  useShiftKey("c", reviewNext);

  // The paragraph the open citation is in stays tinted; it flashes when the viewer closes.
  const previous = useRef<{ id: string; ordinal: number } | undefined>(undefined);
  useEffect(() => {
    for (const element of document.querySelectorAll(".note-block-active")) element.classList.remove("note-block-active");
    const opened = current === undefined ? previous.current : { id: current, ordinal: currentMark?.ordinal ?? 0 };
    const mark =
      opened === undefined ? undefined : document.querySelectorAll<HTMLElement>(`.note-body [data-cite="${CSS.escape(opened.id)}"]`)[opened.ordinal];
    const block = mark?.closest<HTMLElement>(".note-body li, .note-body tr, .note-body > *");
    if (current !== undefined) {
      block?.classList.add("note-block-active");
      const box = mark?.getBoundingClientRect();
      if (mark && box && (box.top < 0 || box.bottom > window.innerHeight)) mark.scrollIntoView({ block: "center" });
    } else if (block) {
      block.classList.remove("note-block-flash");
      void block.offsetWidth;
      block.classList.add("note-block-flash");
    }
    previous.current = opened;
  }, [current, currentMark, note]);

  // The divider: the viewer's width, and the document page when the note would get too narrow.
  const container = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  useEffect(() => {
    const element = container.current;
    if (element === null) return;
    const observer = new ResizeObserver(() => setWidth(element.clientWidth));
    observer.observe(element);
    setWidth(element.clientWidth);
    return () => observer.disconnect();
  }, []);
  const [viewerWidth, setViewerWidth] = useState(() => storedWidth() ?? Math.round(window.innerWidth * 0.42));
  const [pageChosen, setPageChosen] = useState(false);
  const tooNarrow = width > 0 && width < MIN_NOTE + MIN_VIEWER;
  const mode: "beside" | "page" = pageChosen || tooNarrow || (width > 0 && width - viewerWidth < MIN_NOTE) ? "page" : "beside";
  const shownWidth = Math.max(MIN_VIEWER, Math.min(viewerWidth, width - MIN_NOTE));
  const remember = (value: number) => {
    setViewerWidth(value);
    try {
      localStorage.setItem(WIDTH_KEY, String(Math.round(value)));
    } catch {
      // A private window: the width is only for this visit.
    }
  };
  const beside = () => {
    setPageChosen(false);
    if (width - viewerWidth < MIN_NOTE) remember(Math.round(width * 0.42));
  };
  const drag = (event: React.PointerEvent<HTMLDivElement>) => {
    const element = container.current;
    if (element === null) return;
    // Dragging mustn't select the text it passes over.
    event.preventDefault();
    document.body.classList.add("dragging-divider");
    event.currentTarget.setPointerCapture(event.pointerId);
    const right = element.getBoundingClientRect().right;
    const move = (moved: PointerEvent) => {
      const next = right - moved.clientX;
      if (element.clientWidth - next < MIN_NOTE) {
        setPageChosen(true);
        up();
        return;
      }
      remember(Math.max(MIN_VIEWER, next));
    };
    const up = () => {
      document.body.classList.remove("dragging-divider");
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
  };

  const components = useMemo<Components>(
    () => ({
      a: ({ node: _node, href, children, ...props }) => {
        const record = props as Record<string, unknown>;
        if (record["data-footnote-ref"] !== undefined || record["dataFootnoteRef"] !== undefined) {
          const id = decodeURIComponent((href ?? "").replace(/^#user-content-fn-/, "")).toLowerCase();
          const citation = citations.get(id);
          const ordinal = referenceOrdinal(String(record["id"] ?? ""), id);
          const mark = order.find((m) => m.citation === citation && m.ordinal === ordinal);
          return (
            <CitationMark
              citation={citation && mark?.health ? { ...citation, health: mark.health } : citation}
              label={String(children)}
              active={mark !== undefined && mark === currentMark}
              fixed={mark !== undefined && fixedMarks.has(mark.at)}
              onShow={() => (mark ? openMarker(mark) : citation && open({ path: note.path, citationId: citation.id }))}
            />
          );
        }
        // "(section N)" scrolls to the note's own heading numbered N (the sectionLinks plugin).
        const section = record["data-section"] ?? record["dataSection"];
        if (section !== undefined) {
          return (
            <a
              href={href}
              data-section={String(section)}
              onClick={(event) => {
                event.preventDefault();
                const id = (href ?? "").slice(1);
                event.currentTarget.closest(".note-body")?.querySelector(`#${CSS.escape(id)}`)?.scrollIntoView({ behavior: "smooth", block: "start" });
              }}
              className="text-accent underline decoration-accent/40"
            >
              {children}
            </a>
          );
        }
        // Links in agent text open outside, never in place of the note.
        return (
          <a href={href} target="_blank" rel="noreferrer noopener" className="text-accent underline decoration-accent/40">
            {children}
          </a>
        );
      },
      // The footnote definitions are the sources, shown in the margin or below.
      section: ({ node: _node, children, ...props }) =>
        (props as Record<string, unknown>)["data-footnotes"] !== undefined ? null : <section>{children}</section>,
    }),
    [citations, order, currentMark, fixedMarks, open, openMarker, note.path],
  );

  const rehypePlugins = useMemo(
    // Offsets first: `sectionLinks` splits text that keeps its place.
    () => [sourceOffsets(note.bodyStart), marginMarks(note.authorship, note.bodyStart, note.devices), sectionLinks],
    [note.authorship, note.bodyStart, note.devices],
  );

  // Navigate to source for a selection in the note (docs/ui/notes-and-citations.md#navigate-to-source): the
  // first citation it touches opens as a click on its mark does, with the selection in the URL so the panel
  // lists the others above it; a "(section N)" scrolls to that heading. With neither, the company's documents
  // are searched, and the panel shows candidate sources.
  const noteBody = useRef<HTMLDivElement>(null);
  const canNavigate = useCallback(
    (range: TextRange) =>
      sourceOfSelection(note.text, order, range)._tag === "Uncited" && searchOfSelection(note.text, order, range, "all") === undefined
        ? "Nothing in the selection to search for"
        : true,
    [note.text, order],
  );
  // With nothing cited, the company's documents are searched: candidate sources, never citations.
  const searchFor = useCallback(
    (range: TextRange, part: SearchPart) => navigate(base + searchTargetQuery({ selection: range, part, open: 0 })),
    [base],
  );
  const navigateToSource = useCallback(
    (range: TextRange) => {
      const found = sourceOfSelection(note.text, order, range);
      if (found._tag === "Uncited") searchFor(range, "all");
      else if (found._tag === "Section") {
        noteBody.current?.querySelector(`#${CSS.escape(sectionAnchor(found.section))}`)?.scrollIntoView({ behavior: "smooth", block: "start" });
      } else if (found._tag === "Citations") {
        const first = found.marks[0]!;
        open({ path: note.path, citationId: first.citation.id, ...(first.key !== undefined ? { marker: first.key } : {}), selection: range });
      }
    },
    [note.text, note.path, order, open, searchFor],
  );
  const selection = target?.path === note.path ? target.selection : undefined;
  const searchInstead = useMemo(
    () =>
      selection === undefined
        ? undefined
        : { uncited: searchOfSelection(note.text, order, selection, "uncited") !== undefined, onSearch: (part: SearchPart) => searchFor(selection, part) },
    [note.text, order, selection, searchFor],
  );
  const searchQuery = useMemo(
    () => (finding === undefined ? undefined : searchOfSelection(note.text, order, finding.selection, finding.part)),
    [note.text, order, finding],
  );
  // Whose text it is, said when the search finds nothing (step 5).
  const nothingFound = useMemo(
    () => (finding === undefined ? undefined : nothingFoundLine(note.text, note.authorship, order, finding)),
    [note.text, note.authorship, order, finding],
  );
  const openCandidate = useCallback(
    (index: number) => finding !== undefined && navigate(base + searchTargetQuery({ ...finding, open: index })),
    [base, finding],
  );
  // Ask a side question (docs/ui/notes-and-citations.md#ask-a-side-question): the panel quotes the selection,
  // with an empty input; nothing runs until a question is sent. Once asked, the panel shows its session.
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
  const askedContext = askedSession.state.value?.sideQuestion?.context;
  const asked = useCallback(
    (sessionId: string) => navigate(base + sideQuestionQuery({ _tag: "Asked", sessionId }), { replace: true }),
    [base],
  );
  // The passage it's about stays highlighted in the note: as it was when asked, wherever it is now.
  const passageAsked = useMemo(
    () =>
      asking?._tag === "Draft"
        ? draft && asking.selection
        : askedContext !== undefined && askedContext.note.dossierId === note.dossierId && askedContext.note.path === note.path
          ? passageNow(note.text, askedContext.selection)
          : undefined,
    [asking, draft, askedContext, note.dossierId, note.path, note.text],
  );
  const passageKey = passageAsked === undefined ? "" : `${passageAsked.from}-${passageAsked.to}`;
  const scrolledTo = useRef("");
  useEffect(() => {
    const root = noteBody.current;
    const range = root === null || passageAsked === undefined ? undefined : shownRange(root, passageAsked);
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
  }, [passageAsked, passageKey, note]);
  const inSelection = useMemo(() => {
    if (selection === undefined) return [];
    const found = sourceOfSelection(note.text, order, selection);
    return found._tag === "Citations" ? found.marks : [];
  }, [note.text, order, selection]);
  const openInSelection = useCallback(
    (mark: MarkInText) =>
      open({ path: note.path, citationId: mark.citation.id, ...(mark.key !== undefined ? { marker: mark.key } : {}), ...(selection ? { selection } : {}) }),
    [open, note.path, selection],
  );
  // Cite this passage's Into this note (docs/ui/slice-2.md#7-cite-from-a-document). While the note is edited, the
  // editor puts the marker at its cursor. Else the marker goes at the end of the paragraph the analyst came from,
  // in the note as they saw it.
  const connection = useConnection();
  const citeAtCursor = useRef<CiteAtCursor | undefined>(undefined);
  const citeFrom = current === undefined ? undefined : markCitedFrom(order, current, currentKey)?.at;
  const citePassage = useCallback(
    async (passage: CitedPassage): Promise<string | undefined> => {
      const seen = note;
      const added = await connection.addCitation({ dossierId: seen.dossierId, path: seen.path, pick: passage });
      if (!added.ok) return addCitationProblem(added.error);
      const at = markerPlace(seen.text, citeFrom);
      const marker = `[^${added.value.label}]`;
      // Cited there already: nothing more to put in.
      if (seen.text.slice(at - marker.length, at) === marker) return undefined;
      const marked = await connection.editNote({ dossierId: seen.dossierId, path: seen.path, base: seen.version, changes: [{ from: at, to: at, insert: marker }] });
      return marked.ok ? undefined : markerProblem(marked.error);
    },
    [connection, note, citeFrom],
  );
  const citeIntoNote = useMemo(
    () =>
      editing
        ? {
            cite: (passage: CitedPassage) => citeAtCursor.current?.(passage) ?? Promise.resolve(addCitationProblem({ _tag: "Defect" })),
            markerGoes: markerGoes(true),
          }
        : onEdit !== undefined && !past
          ? { cite: citePassage, markerGoes: markerGoes(false, citeFrom !== undefined) }
          : undefined,
    [editing, onEdit, past, citePassage, citeFrom],
  );
  // Cite this passage's New Analyst note: about the note's company, or the companies an Analyst note names.
  const inDossier = note.dossierId !== ANALYST_NOTES;
  const own = isOwn(note);
  const createNote = useNewAnalystNote();
  const newNote = useCallback(
    (passage: CitedPassage) =>
      createNote({ companies: inDossier ? [note.dossierId] : (note.companies ?? []).filter((c) => !c.noDossier).map((c) => c.dossierId), passage: { ...passage, dossierId: note.dossierId } }),
    [createNote, inDossier, note.companies, note.dossierId],
  );
  const editorHistory = useCallback(() => {
    onDoneEditing?.();
    navigate(ownHistoryPath(note));
  }, [onDoneEditing, note]);
  const openFromEditor = useCallback((citationId: string) => open({ path: note.path, citationId }), [open, note.path]);
  const sources = [...note.citations].sort((a, b) => (a.number || Infinity) - (b.number || Infinity));
  const openSource = (id: string) => open({ path: note.path, citationId: id });

  return (
    <div ref={container} className="relative flex h-full">
      {calcWatchers}
      <div className={`min-w-0 flex-1 overflow-auto ${panelOpen && mode === "page" ? "hidden" : ""}`}>
        {onDoneEditing !== undefined ? (
          <Suspense fallback={<div className="px-6 py-5 text-muted">Opening the editor…</div>}>
            <NoteEditor
              note={note}
              onDone={onDoneEditing}
              citeAtCursor={citeAtCursor}
              onOpenSource={openFromEditor}
              cursorFrom={target !== undefined ? { mark: citeFrom } : own ? "end" : undefined}
              onHistory={own ? editorHistory : undefined}
            />
          </Suspense>
        ) : (
          <article className="mx-auto max-w-[40rem] px-10 pt-8 pb-24">
            {past ? (
              <PastVersion
                note={note}
                version={atVersion.state.value?.version.id === versionId ? atVersion.state.value : undefined}
                missing={atVersion.error !== undefined}
                history={history}
                onOpenMark={openMark}
                onBack={close}
                onRestored={() => openVersion(undefined)}
                onHistory={showDrawer}
                review={reviewedHere && review.enabled ? review : undefined}
              />
            ) : (
              <>
                <RemovedBanner note={note} />
                <MetaLine
                  note={note}
                  onReview={reviewNext}
                  onEdit={onEdit}
                  onHistory={toggleHistory}
                  historyOpen={historyRoute.open}
                  review={review}
                  onOpenVersion={pickVersion}
                />
                <KeptNotice note={note} />
                {/* Clicks on margin marks open History; the marks themselves are drawn by the plugin. */}
                <div className="relative">
                  <div ref={noteBody} className="note-body" onClick={openMark}>
                    <Markdown remarkPlugins={[remarkGfm]} rehypePlugins={rehypePlugins} components={components}>
                      {body}
                    </Markdown>
                  </div>
                  <SelectionMenu
                    body={noteBody}
                    canAsk={typeof under === "string" ? under : true}
                    onAsk={askAbout}
                    canNavigate={canNavigate}
                    onNavigate={navigateToSource}
                  />
                </div>
              </>
            )}
            {sources.length > 0 && !past && (
              <section className={`mt-12 border-t border-line pt-4 ${panelOpen ? "" : "xl:hidden"}`} aria-label="Sources">
                <h2 className="mb-2 text-[11px] uppercase tracking-wide text-muted">Sources</h2>
                <Sources sources={sources} active={current} idPrefix="below" onOpen={openSource} />
              </section>
            )}
          </article>
        )}
      </div>
      {panelOpen ? (
        <>
          {mode === "beside" && (
            <div
              role="separator"
              aria-orientation="vertical"
              aria-label="Drag to resize the viewer"
              onPointerDown={drag}
              className="viewer-divider"
            />
          )}
          <div className="min-w-0 shrink-0" style={mode === "page" ? { flex: 1 } : { width: shownWidth }}>
            {asking !== undefined ? (
              <SideQuestionPanel
                under={under}
                draft={draft}
                asked={askedId === undefined ? undefined : { session: askedSession.state.value, missing: askedSession.error !== undefined }}
                passageFound={passageAsked !== undefined}
                onAsked={asked}
                mode={mode}
                onBeside={tooNarrow ? undefined : beside}
                onPage={() => (mode === "page" ? beside() : setPageChosen(true))}
                onBack={canGoBack() ? () => window.history.back() : undefined}
                onClose={close}
              />
            ) : target === undefined ? (
              <CandidateSources
                dossierId={note.dossierId}
                notePath={note.path}
                target={finding!}
                query={searchQuery}
                nothingFound={nothingFound}
                mode={mode}
                onBeside={tooNarrow ? undefined : beside}
                onPage={() => (mode === "page" ? beside() : setPageChosen(true))}
                onOpen={openCandidate}
                onBack={canGoBack() ? () => window.history.back() : undefined}
                onClose={close}
                onAsk={typeof under === "string" ? under : () => askAbout(finding!.selection)}
              />
            ) : (
              <Viewer
                dossierId={note.dossierId}
                notePath={note.path}
                target={target}
                noteCitation={target.path === note.path ? openedCitation(note.citations, order, target) : undefined}
                position={index >= 0 ? { index, total: order.length } : undefined}
                mode={mode}
                onBeside={tooNarrow ? undefined : beside}
                onPage={() => (mode === "page" ? beside() : setPageChosen(true))}
                onOpen={open}
                onStep={step}
                onClose={close}
                onBack={selection !== undefined && canGoBack() ? () => window.history.back() : undefined}
                inSelection={inSelection.length > 1 ? { marks: inSelection, onOpen: openInSelection } : undefined}
                searchInstead={searchInstead}
                onNextFlagged={following !== undefined ? reviewNext : undefined}
                calcFiles={calcFiles}
                citePassage={citeIntoNote}
                newNote={newNote}
                passage={current === undefined ? undefined : passageOf(body, current, currentMark?.ordinal)}
              />
            )}
          </div>
        </>
      ) : editing ? null : (
        // On a narrow screen only History shows here, over the note; the sources are below it.
        <aside
          className={`w-80 shrink-0 overflow-auto border-l border-line bg-bg px-5 py-6 ${
            historyRoute.open && drawer ? "absolute inset-y-0 right-0 z-20 shadow-lg xl:static xl:shadow-none" : "hidden xl:block"
          }`}
          aria-label={historyRoute.open ? "History" : "Sources"}
        >
          <SideTabs history={historyRoute.open} onToggle={toggleHistory} />
          {historyRoute.open ? (
            <HistoryPanel history={history} path={note.path} playbook={note.playbook} shown={versionId} onOpen={pickVersion} />
          ) : sources.length > 0 ? (
            <>
              <Sources sources={sources} active={current} idPrefix="source" onOpen={openSource} />
              <p className="mt-4 text-[11.5px] text-muted">
                Each figure is checked against the cited page. Click a mark or a source to open it beside the note; J and K step through them.
              </p>
            </>
          ) : (
            <p className="text-[12.5px] text-muted">No sources in this {note.path.startsWith("calcs/") ? "calc file" : "note"}.</p>
          )}
        </aside>
      )}
    </div>
  );
}

/** The margin's two tabs; `H` switches between them. */
function SideTabs({ history, onToggle }: { history: boolean; onToggle: () => void }) {
  const tab = (label: string, active: boolean) => (
    <button
      type="button"
      role="tab"
      aria-selected={active}
      onClick={active ? undefined : onToggle}
      className={`-mb-px border-b-2 py-1.5 ${active ? "border-accent text-fg" : "border-transparent text-muted hover:text-fg"}`}
    >
      {label}
    </button>
  );
  return (
    <div role="tablist" className="mb-4 flex items-center gap-4 border-b border-line text-[12.5px]">
      {tab("Sources", !history)}
      {tab("History", history)}
      <span className="ml-auto pb-1">
        <Kbd>H</Kbd>
      </span>
    </div>
  );
}

/**
 * A past version in the reading view: the bar, the sources it changed, the
 * note as it was with what the version changed tinted and the old wording
 * struck through, and plain citation marks (only today's version is checked).
 */
function PastVersion({
  note,
  version,
  missing,
  history,
  onOpenMark,
  onBack,
  onRestored,
  onHistory,
  review,
}: {
  note: NoteView;
  version: NoteAtVersion | undefined;
  missing: boolean;
  history: NoteHistory | undefined;
  onOpenMark: (event: React.MouseEvent) => void;
  onBack: () => void;
  onRestored: () => void;
  onHistory: () => void;
  /** Shown on the version the analyst reviewed, while the note changed since. */
  review: { mark: () => void; busy: boolean; problem: string | undefined } | undefined;
}) {
  const rehypePlugins = useMemo(
    () => (version === undefined ? [] : [changeTints(version.text, version.bodyStart, version.changes), marginMarks(version.authorship, version.bodyStart, version.devices)]),
    [version],
  );
  if (missing) {
    return (
      <p className="text-muted">
        This version isn’t in the {note.path.startsWith("calcs/") ? "calc file’s" : "note’s"} history.{" "}
        <button type="button" onClick={onBack} className="underline decoration-line underline-offset-2 hover:decoration-fg">
          Back to now
        </button>
      </p>
    );
  }
  if (version === undefined) return <p className="text-muted">Opening the version…</p>;
  return (
    <>
      <VersionBar
        // A question or a problem belongs to one version.
        key={version.version.id}
        dossierId={note.dossierId}
        path={note.path}
        version={version.version}
        playbook={note.playbook}
        devices={{ ...(history?.devices ?? {}), ...version.devices }}
        latest={version.latest}
        restorable={history?.restorable ?? false}
        onRestored={onRestored}
        onBack={onBack}
        onHistory={onHistory}
      />
      {review && <ReviewedHere onMark={review.mark} busy={review.busy} />}
      {review?.problem && <p className="-mt-3 mb-5 text-[12.5px] text-broken">{review.problem}</p>}
      <SourcesChanged changes={version.sourcesChanged} />
      <p className="mb-6 rounded border border-line bg-panel px-3 py-2 text-[12.5px] text-muted">Citations are checked on today’s version only</p>
      <div className="note-body" onClick={onOpenMark}>
        <Markdown remarkPlugins={[remarkGfm]} rehypePlugins={rehypePlugins} components={pastComponents}>
          {version.text.slice(version.bodyStart)}
        </Markdown>
      </div>
    </>
  );
}

/** A past version's marks are plain numbers: its citations aren't checked, and don't open the viewer. */
const pastComponents: Components = {
  a: ({ node: _node, href, children, ...props }) => {
    const record = props as Record<string, unknown>;
    if (record["data-footnote-ref"] !== undefined || record["dataFootnoteRef"] !== undefined) {
      return (
        <span className="citation-mark" data-state="past">
          {children}
        </span>
      );
    }
    return (
      <a href={href} target="_blank" rel="noreferrer noopener" className="text-accent underline decoration-accent/40">
        {children}
      </a>
    );
  },
  section: ({ node: _node, children, ...props }) =>
    (props as Record<string, unknown>)["data-footnotes"] !== undefined ? null : <section>{children}</section>,
};

function MetaLine({
  note,
  onReview,
  onEdit,
  onHistory,
  historyOpen,
  review,
  onOpenVersion,
}: {
  note: NoteView;
  onReview: () => void;
  onEdit: (() => void) | undefined;
  onHistory: () => void;
  historyOpen: boolean;
  review: { mark: () => void; busy: boolean; problem: string | undefined; enabled: boolean };
  onOpenVersion: (version: string) => void;
}) {
  const author = note.writtenBy;
  const line = healthLine(note.health);
  return (
    <>
    <OwnNoteMeta note={note} />
    <p className="mb-5 flex flex-wrap items-center gap-x-3 gap-y-1 text-[12.5px] text-muted">
      {!isOwn(note) && <ReviewStatus note={note} onOpen={onOpenVersion} />}
      <span>
        Written by {authorName(author)}
        {author._tag === "Agent" && author.sessionId && (
          <>
            {" "}
            in <Link to={sessionPath(author.sessionId)}>a session</Link>
          </>
        )}
        , {formatDay(note.writtenAt)}
        {note.updatedAt !== note.writtenAt && <> · changed {formatTime(note.updatedAt)}</>}
      </span>
      {note.playbook && <span>Playbook: {note.playbook}</span>}
      {!line.flagged && <span>{line.text}</span>}
      <span className="ml-auto flex gap-2">
        {/* The History tab is in the margin on a wide screen; this opens it on any. */}
        <button
          type="button"
          onClick={onHistory}
          aria-pressed={historyOpen}
          className={`flex h-6 items-center gap-2 rounded border border-line px-2 text-fg hover:bg-selected xl:hidden ${historyOpen ? "bg-selected" : "bg-bg"}`}
        >
          History <Kbd>H</Kbd>
        </button>
        {review.enabled && <ReviewButton note={note} onMark={review.mark} busy={review.busy} />}
        {onEdit && (
          <button type="button" onClick={onEdit} className="flex h-6 items-center gap-2 rounded border border-line bg-bg px-2 text-fg hover:bg-selected">
            Edit <Kbd>E</Kbd>
          </button>
        )}
      </span>
    </p>
    {review.problem && <p className="-mt-3 mb-5 text-[12.5px] text-broken">{review.problem}</p>}
    {line.flagged && <HealthStrip counts={note.health} text={line.text} onReview={onReview} />}
    </>
  );
}

/** Shown when something is flagged: a segment bar and Review flagged. */
function HealthStrip({ counts, text, onReview }: { counts: HealthCounts; text: string; onReview: () => void }) {
  const total = counts.verified + counts.toCheck + counts.broken + counts.couldntCheck + counts.checking;
  const segments: Array<[number, string, string]> = [
    [counts.verified, "bg-verified/50", "verified"],
    [counts.toCheck, "bg-to-check", "to check"],
    [counts.broken, "bg-broken", "broken"],
    [counts.couldntCheck, "bg-line", "couldn’t check"],
    [counts.checking, "bg-panel-2", "checking"],
  ];
  return (
    <div className="mb-6 flex flex-wrap items-center gap-x-4 gap-y-2 rounded border border-line bg-panel px-3 py-2 text-[12.5px]">
      <div className="flex h-1.5 w-full shrink-0 overflow-hidden rounded-full bg-panel-2 sm:w-40" aria-hidden>
        {segments.map(([n, color, name]) => n > 0 && <span key={name} className={color} style={{ width: `${(n / total) * 100}%` }} />)}
      </div>
      <span className="min-w-0 flex-1">
        <span className="text-to-check">{counts.toCheck > 0 && `${counts.toCheck} ${healthTokens.toCheck.symbol} `}</span>
        <span className="text-broken">{counts.broken > 0 && `${counts.broken} ${healthTokens.broken.symbol} `}</span>
        <span className="text-muted">
          {text} · {counts.verified} verified
        </span>
      </span>
      <button type="button" onClick={onReview} className="flex h-6 shrink-0 items-center gap-2 rounded border border-line bg-bg px-2 hover:bg-selected">
        Review flagged <Kbd>⇧C</Kbd>
      </button>
    </div>
  );
}

/** Which reference to footnote `id` a rendered mark is, from 0: the n-th is `user-content-fnref-<id>-<n>`, the first unsuffixed. */
const referenceOrdinal = (elementId: string, id: string) => {
  const suffix = /-(\d+)$/.exec(elementId.slice(`user-content-fnref-${id}`.length));
  return suffix ? Number(suffix[1]) - 1 : 0;
};

/** The note's citation the viewer opened, with the health it shows (`openedHealth`). */
const openedCitation = (citations: ReadonlyArray<Citation>, order: ReadonlyArray<MarkInText>, target: ViewerTarget): Citation | undefined => {
  const citation = citations.find((c) => c.id === target.citationId);
  if (citation === undefined) return undefined;
  const { health: _health, ...rest } = citation;
  const health = openedHealth(order, citation, target.marker);
  return health === undefined ? rest : { ...rest, health };
};

function CitationMark({
  citation,
  label,
  active,
  fixed,
  onShow,
}: {
  citation: Citation | undefined;
  label: string;
  active: boolean;
  /** The analyst fixed its source: it gets the purple dot. */
  fixed: boolean;
  onShow: () => void;
}) {
  const source = citation === undefined ? undefined : sourceLabel(citation);
  const state = citation === undefined ? "broken" : (citation.health?.state ?? (citation.kind === "note" || citation.kind === "analyst" ? "analyst" : "none"));
  const symbol = state === "toCheck" ? healthTokens.toCheck.symbol : state === "broken" ? healthTokens.broken.symbol : "";
  return (
    <button
      type="button"
      onClick={onShow}
      data-cite={citation?.id}
      data-state={state}
      data-fixed={fixed || undefined}
      title={
        source === undefined
          ? "No source block for this mark"
          : [source.title, source.detail, citation?.health ? healthText(citation.health) : undefined, fixed ? "Its source is your change" : undefined]
              .filter(Boolean)
              .join("\n")
      }
      className={`citation-mark ${active ? "citation-mark-active" : ""}`}
    >
      {label}
      {symbol}
    </button>
  );
}

function Sources({
  sources,
  active,
  idPrefix,
  onOpen,
}: {
  sources: ReadonlyArray<Citation>;
  active: string | undefined;
  idPrefix: string;
  onOpen: (id: string) => void;
}) {
  return (
    <ol className="space-y-3">
      {sources.map((citation) => {
        const label = sourceLabel(citation);
        return (
          <li
            key={citation.id}
            id={`${idPrefix}-${citation.id}`}
            title={citation.text}
            onClick={() => onOpen(citation.id)}
            className={`cursor-pointer border-l-2 pl-2.5 text-[12.5px] leading-snug hover:bg-panel ${active === citation.id ? "border-accent" : "border-transparent"}`}
          >
            <span className="mr-1.5 font-mono font-semibold">{citation.number || "–"}</span>
            <span className={citation.kind === "note" || citation.kind === "analyst" ? "text-analyst" : "text-fg"}>{label.title}</span>
            {label.detail && <span className="block text-muted break-words">{label.detail}</span>}
            {citation.health && <HealthNote health={citation.health} />}
          </li>
        );
      })}
    </ol>
  );
}

function HealthNote({ health }: { health: CitationHealth }) {
  const color =
    health.state === "toCheck" ? "text-to-check" : health.state === "broken" ? "text-broken" : "text-muted";
  return (
    <span className={`mt-0.5 block text-[11.5px] ${color}`}>
      {healthLabel(health)}
      {health.detail && health.state !== "verified" && <span className="text-muted"> · {health.detail}</span>}
      {health.found?.page !== undefined && <span className="text-to-check"> → p. {health.found.page}</span>}
    </span>
  );
}

const authorName = (author: NoteAuthor) =>
  author._tag === "Agent" ? `the agent (${harnessName(author.harness)})` : author._tag === "Analyst" ? "you" : "an edit on disk";

// ---- Margin marks ------------------------------------------------------------

interface HastNode {
  type: string;
  tagName?: string;
  properties?: Record<string, unknown>;
  children?: Array<HastNode>;
  position?: { start: { offset?: number }; end: { offset?: number } };
}

/**
 * A rehype plugin: gives each top-level block (each item, for a list) a
 * margin mark from version history. Offsets in the tree are into the
 * body; version history's are into the whole file.
 */
const marginMarks = (ranges: ReadonlyArray<AuthorshipRange>, bodyStart: number, devices: Readonly<Record<string, string>>) => () => (tree: HastNode) => {
  const mark = (node: HastNode) => {
    const from = node.position?.start.offset;
    const to = node.position?.end.offset;
    if (from === undefined || to === undefined) return node;
    const found = marginMark(ranges, bodyStart + from, bodyStart + to);
    if (found === undefined) return node;
    const span: HastNode = {
      type: "element",
      tagName: "span",
      properties: {
        className: ["margin-mark"],
        dataMark: found.kind,
        ...(found.version ? { dataVersion: found.version } : {}),
        title: `${markTitle(found.authors, found.at, devices)}${found.version ? "\nClick to open this version" : ""}`,
        ariaHidden: "true",
      },
      children: [],
    };
    // A table can't hold the mark; it goes on a wrapper that also scrolls wide tables.
    if (node.tagName === "table") {
      const scroll: HastNode = { type: "element", tagName: "div", properties: { className: ["note-table-scroll"] }, children: [node] };
      return { type: "element", tagName: "div", properties: { className: ["note-table"] }, children: [span, scroll], position: node.position };
    }
    node.children = [span, ...(node.children ?? [])];
    return node;
  };
  tree.children = (tree.children ?? []).map((node) => {
    if (node.type !== "element") return node;
    if (node.tagName === "ul" || node.tagName === "ol") {
      node.children = (node.children ?? []).map((item) => (item.type === "element" && item.tagName === "li" ? mark(item) : item));
      return node;
    }
    if (node.tagName === "section") return node;
    return mark(node);
  });
};


// ---- A past version's changes ---------------------------------------------------

const element = (tagName: string, className: string, children: Array<HastNode>): HastNode => ({
  type: "element",
  tagName,
  properties: { className: [className] },
  children,
});
const textNode = (value: string) => ({ type: "text", value }) as unknown as HastNode;

/**
 * A rehype plugin: tints each block (each item, for a list) the version
 * changed, with its old wording struck through under it, and shows where a
 * passage it took out was. Offsets in the tree are into the body.
 */
const LIST_ITEM = /^\s*([-*+]|\d+[.)])\s/;

const changeTints = (text: string, bodyStart: number, changes: ReadonlyArray<VersionChange>) => () => (tree: HastNode) => {
  const shown = visibleChanges(text, bodyStart, changes);
  if (shown.length === 0) return;
  // A list item's passage keeps its list, so a paragraph taken out above the list goes before the list.
  const passages: Array<{ from: number; to: number; node: HastNode; parent: Array<HastNode>; list?: HastNode }> = [];
  const collect = (node: HastNode, parent: Array<HastNode>, list?: HastNode) => {
    const from = node.position?.start.offset;
    const to = node.position?.end.offset;
    if (from !== undefined && to !== undefined) passages.push({ from: bodyStart + from, to: bodyStart + to, node, parent, ...(list ? { list } : {}) });
  };
  const top = tree.children ?? [];
  for (const node of top) {
    if (node.type !== "element" || node.tagName === "section") continue;
    if (node.tagName === "ul" || node.tagName === "ol") {
      const items = node.children ?? [];
      for (const child of items) if (child.type === "element" && child.tagName === "li") collect(child, items, node);
    } else collect(node, top);
  }
  for (const passage of passages) {
    const change = passageChange(text, passage.from, passage.to, shown);
    if (!change.changed) continue;
    const { node } = passage;
    const className = node.properties?.["className"];
    node.properties = { ...node.properties, className: [...(Array.isArray(className) ? className : []), "vh-changed"] };
    const was = change.was === undefined ? "" : plainWords(change.was);
    if (was !== "" && was !== plainWords(text.slice(passage.from, passage.to)) && node.tagName !== "table") {
      node.children = [...(node.children ?? []), element("span", "vh-was", [textNode("Was: "), element("del", "", [textNode(was)])])];
    }
  }
  // Removed passages, inserted from the end so earlier positions hold.
  const removals = removalsBetween(shown, passages);
  for (const { before, removed } of [...removals].reverse()) {
    const marker = (tag: string) => element(tag, "vh-removed", [textNode("Taken out: "), element("del", "", [textNode(plainWords(removed))])]);
    const next = passages[before];
    if (next === undefined) {
      const footnotes = top.findIndex((n) => n.tagName === "section");
      top.splice(footnotes < 0 ? top.length : footnotes, 0, marker("div"));
    } else if (next.list && !LIST_ITEM.test(removed) && passages[before - 1]?.list !== next.list) {
      top.splice(top.indexOf(next.list), 0, marker("div"));
    } else {
      next.parent.splice(next.parent.indexOf(next.node), 0, marker(next.list ? "li" : "div"));
    }
  }
};
