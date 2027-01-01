import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import Markdown, { type Components } from "react-markdown";
import remarkGfm from "remark-gfm";
import {
  addCitationProblem,
  healthLabel,
  healthLine,
  marginMark,
  markerGoes,
  markCitedFrom,
  markerPlace,
  markerProblem,
  marksInOrder,
  passageChange,
  passageOf,
  plainWords,
  removalsBetween,
  sourceLabel,
  visibleChanges,
} from "@capinaut/client-runtime";
import {
  ANALYST_NOTES,
  type AuthorshipRange,
  type Citation,
  type CitationHealth,
  type CitedPassage,
  isNotePath,
  type NoteAtVersion,
  type NoteAuthor,
  type NoteHistory,
  type NoteView,
  type VersionChange,
} from "@capinaut/contracts";
import { isOwn, opensToWrite, ownHistoryPath, OwnNoteMeta } from "./AnalystNotes.tsx";
import { HealthStrip, useProse } from "./CitationMarks.tsx";
import { Kbd } from "./components/Kbd.tsx";
import { useConnection, useWatch, useWatchIf } from "./connection.tsx";
import { formatDay, formatTime, harnessName } from "./format.ts";
import { HistoryPanel, historyQuery, parseHistoryQuery, SourcesChanged, VersionBar } from "./History.tsx";
import { useKey } from "./keys.ts";
import { markTitle } from "./mark-title.ts";
import { KeptNotice, Link, RemovedBanner } from "./NoteBanners.tsx";
import { useReading } from "./reading.ts";
import { ReadingPanel } from "./ReadingPanel.tsx";
import { ReviewButton, ReviewedHere, ReviewStatus, useMarkReview } from "./Review.tsx";
import { dossierPath, libraryPath, navigate, sessionPath, useSearch } from "./router.ts";
import { sectionLinks, sourceOffsets, type TreeNode } from "./rehype.ts";
import { SelectionMenu } from "./SelectionMenu.tsx";
import { SplitView } from "./SplitView.tsx";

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

/**
 * The note read, or edited in its place while `onDoneEditing` (the editor's
 * Done) is given. The document viewer opens beside either: while the note is
 * edited, Cite this passage puts its marker at the editor's cursor.
 */
function Reading({ note, onEdit, onDoneEditing }: { note: NoteView; onEdit: (() => void) | undefined; onDoneEditing: (() => void) | undefined }) {
  const editing = onDoneEditing !== undefined;
  const body = note.text.slice(note.bodyStart);
  const order = useMemo(() => marksInOrder(note.text, note.citations), [note.text, note.citations]);
  const noteBody = useRef<HTMLDivElement>(null);
  const search = useSearch();
  const historyRoute = useMemo(() => parseHistoryQuery(search), [search]);
  const versionId = historyRoute.version;
  const past = versionId !== undefined;
  const reading = useReading(note, { order, text: noteBody, stepping: !past });
  const { base, target, panelOpen, close, current, currentKey, currentMark, reviewNext, openSource, navigation, sideQuestion } = reading;

  // History, the margin's other tab, and a past version shown in place of the note.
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

  // Esc goes back to now from History, when the side panel isn't what it closes.
  useKey("Escape", close, historyRoute.open && !panelOpen);
  useKey("e", onEdit ?? noop, onEdit !== undefined && !past && !editing);
  // Mark reviewed (⇧R): on a past version, only on the one the analyst reviewed while the note
  // changed since. There it marks today's version, and goes back to it.
  const reviewedHere = past && note.review?.changedSince === true && versionId === note.review.version;
  const review = useMarkReview(note, { active: !editing && (!past || reviewedHere), onMarked: past ? close : undefined });

  const components = useProse(reading);
  const rehypePlugins = useMemo(
    // Offsets first: `sectionLinks` splits text that keeps its place.
    () => [sourceOffsets(note.bodyStart), marginMarks(note.authorship, note.bodyStart, note.devices), sectionLinks],
    [note.authorship, note.bodyStart, note.devices],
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
  const own = isOwn(note);
  const editorHistory = useCallback(() => {
    onDoneEditing?.();
    navigate(ownHistoryPath(note));
  }, [onDoneEditing, note]);
  const sources = [...note.citations].sort((a, b) => (a.number || Infinity) - (b.number || Infinity));

  return (
    <>
      {reading.calcWatchers}
      <SplitView
        file="note"
        panel={
          panelOpen
            ? (controls) => (
                <ReadingPanel
                  reading={reading}
                  controls={controls}
                  citePassage={citeIntoNote}
                  passage={current === undefined ? undefined : passageOf(body, current, currentMark?.ordinal)}
                />
              )
            : undefined
        }
        onBack={reading.onBack}
        onClose={close}
        aside={
          editing ? null : (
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
          )
        }
      >
        {onDoneEditing !== undefined ? (
          <Suspense fallback={<div className="px-6 py-5 text-muted">Opening the editor…</div>}>
            <NoteEditor
              note={note}
              own={note}
              onDone={onDoneEditing}
              citeAtCursor={citeAtCursor}
              onOpenSource={openSource}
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
                    canAsk={() => sideQuestion.under}
                    onAsk={sideQuestion.askAbout}
                    canNavigate={navigation.canNavigate}
                    onNavigate={navigation.navigateToSource}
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
      </SplitView>
    </>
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
export const pastComponents: Components = {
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

/**
 * A rehype plugin: gives each top-level block (each item, for a list) a
 * margin mark from version history. Offsets in the tree are into the
 * body; version history's are into the whole file.
 */
const marginMarks = (ranges: ReadonlyArray<AuthorshipRange>, bodyStart: number, devices: Readonly<Record<string, string>>) => () => (tree: TreeNode) => {
  const mark = (node: TreeNode) => {
    const from = node.position?.start.offset;
    const to = node.position?.end.offset;
    if (from === undefined || to === undefined) return node;
    const found = marginMark(ranges, bodyStart + from, bodyStart + to);
    if (found === undefined) return node;
    const span: TreeNode = {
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
      const scroll: TreeNode = { type: "element", tagName: "div", properties: { className: ["note-table-scroll"] }, children: [node] };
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

const element = (tagName: string, className: string, children: Array<TreeNode>): TreeNode => ({
  type: "element",
  tagName,
  properties: { className: [className] },
  children,
});
const textNode = (value: string) => ({ type: "text", value }) as unknown as TreeNode;

/**
 * A rehype plugin: tints each block (each item, for a list) the version
 * changed, with its old wording struck through under it, and shows where a
 * passage it took out was. Offsets in the tree are into the body.
 */
const LIST_ITEM = /^\s*([-*+]|\d+[.)])\s/;

export const changeTints = (text: string, bodyStart: number, changes: ReadonlyArray<VersionChange>) => () => (tree: TreeNode) => {
  const shown = visibleChanges(text, bodyStart, changes);
  if (shown.length === 0) return;
  // A list item's passage keeps its list, so a paragraph taken out above the list goes before the list.
  const passages: Array<{ from: number; to: number; node: TreeNode; parent: Array<TreeNode>; list?: TreeNode }> = [];
  const collect = (node: TreeNode, parent: Array<TreeNode>, list?: TreeNode) => {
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
