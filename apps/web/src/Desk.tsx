import { lazy, type ReactNode, Suspense, useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import Markdown from "react-markdown";
import remarkGfm from "remark-gfm";
import {
  addCitationProblem,
  DESK_GROUPS,
  deskChecking,
  deskItemAt,
  deskItemKey,
  deskItemMarks,
  deskItemName,
  deskProblems,
  deskProgress,
  draftProblem,
  expectedWords,
  fieldSaysAt,
  healthLabel,
  isProblem,
  makeDraftEdits,
  markerGoes,
  type MarkInText,
  nextOpenItem,
  oneField,
  onlySection,
  passageOf,
  PROPOSAL_UNCHANGED,
  restsOn,
  deskSourceLabel,
  type TextRange,
  thesisMarks,
  thesisPassages,
  verdictWord,
  convictionWord,
  withEdits,
} from "@capinaut/client-runtime";
import { type CitedPassage, type DeskItem, footnoteDefinitions, isDraftPath, type SessionSummary, type Thesis, type ThesisDocument, type ThesisDraftSummary, type ThesisItems, type ThesisProposalSummary } from "@capinaut/contracts";
import { useProse } from "./CitationMarks.tsx";
import { Ask } from "./components/Ask.tsx";
import { Kbd } from "./components/Kbd.tsx";
import { useConnection, useWatchIf } from "./connection.tsx";
import { type FieldDesk, ItemFields, listOf } from "./DeskFields.tsx";
import { NewDraftButton, WriteFromBlankButton } from "./DraftThesis.tsx";
import { formatTime } from "./format.ts";
import { HistoryPanel, historyQuery, parseHistoryQuery, SourcesChanged, VersionBar } from "./History.tsx";
import { overlayOpen, typing, useKey } from "./keys.ts";
import { changeTints, pastComponents } from "./Note.tsx";
import { KeptNotice, Link } from "./NoteBanners.tsx";
import { type Reading, useReading } from "./reading.ts";
import { ReadingPanel } from "./ReadingPanel.tsx";
import { BesideDraft, DismissAsk, RedraftAsk } from "./Redraft.tsx";
import { sectionLinks, sourceOffsets } from "./rehype.ts";
import { dossierPath, navigate, notePath, sessionPath, useSearch } from "./router.ts";
import { SelectionMenu } from "./SelectionMenu.tsx";
import { SignButton, SignDialog, useSignKey } from "./Sign.tsx";
import { SplitView } from "./SplitView.tsx";
import { Field, KILL_STATUS, LABEL, Problems, ProposalLine, Question, SMALL, Suggested, ThesisBody, ValuationFields } from "./ThesisParts.tsx";

const NoteEditor = lazy(() => import("./NoteEditor.tsx").then((m) => ({ default: m.NoteEditor })));

const BUTTON = "flex h-6 items-center gap-2 rounded border border-line bg-bg px-2 hover:bg-selected disabled:opacity-60";

/** Where the analyst was at each desk, for when they come back to it. */
const lastAt = new Map<string, At>();
interface At {
  readonly key: string | undefined;
  readonly index: number;
}

/** The desk opens on the verdict, or once that's reviewed, on the next item that isn't. */
const startAt = (items: ReadonlyArray<DeskItem>): At => {
  const verdict = Math.max(0, items.findIndex((i) => i.kind === "verdict"));
  const first = items[verdict]?.state === undefined ? items[verdict] : (nextOpenItem(items, verdict) ?? items[verdict]);
  return { key: first?.key, index: first === undefined ? 0 : items.indexOf(first) };
};

/** A click leaves the keys with the desk: ⏎ goes on to the next item rather than pressing the button again. */
const keepKeys = (event: React.MouseEvent) => event.preventDefault();

/**
 * The review desk (docs/ui/slice-3.md#3-go-through-the-draft-at-the-desk): a
 * proposal or the analyst's draft, one item at a time above the sources it
 * rests on. The proposal is never changed: the first change makes the draft,
 * which then shows here in its place, at the same address.
 */
export function Desk({
  document,
  address,
  dossier,
  session,
  signedVersion,
  arrived,
  drafts,
  drafting,
  lines,
}: {
  document: ThesisDocument;
  address: string;
  dossier: { readonly id: string; readonly name: string };
  /** The session that drafted the proposal, for one of here. */
  session: SessionSummary | undefined;
  signedVersion: number | undefined;
  /** On a draft: proposals of the agent's for its Mandate it wasn't made from. */
  arrived: ReadonlyArray<ThesisProposalSummary>;
  /** The analyst's drafts in this Dossier. */
  drafts: ReadonlyArray<ThesisDraftSummary>;
  /** The agent is drafting for this Mandate now. */
  drafting: boolean;
  /** What's shown over it: other drafts and proposals. */
  lines: ReactNode;
}) {
  const connection = useConnection();
  const connected = useSyncExternalStore(connection.subscribe, connection.getSnapshot).status === "connected";
  const { dossierId, path, text, bodyStart } = document;
  const draft = isDraftPath(path);
  const items = document.desk?.items ?? [];
  const otherDraft = document.desk?.otherDraft;
  /** Another proposal's draft is under way: this one is only read. */
  const readOnly = otherDraft !== undefined;
  const canEdit = !readOnly && connected;
  const [problem, setProblem] = useState<string | undefined>();

  // ---- The draft, made by the first change --------------------------------------
  const latest = useRef(document);
  latest.current = document;
  const making = useRef<ReturnType<typeof connection.startThesisDraft> | undefined>(undefined);
  const draftPath = useCallback(async () => {
    const now = latest.current;
    if (isDraftPath(now.path)) return { ok: true as const, value: { path: now.path } };
    const asked = (making.current ??= connection.startThesisDraft(now.dossierId, { _tag: "Proposal", path: now.path }));
    const made = await asked;
    if (!made.ok && making.current === asked) making.current = undefined;
    return made;
  }, [connection]);
  const [edits] = useState(() =>
    makeDraftEdits({
      send: async (edit, requestId) => {
        const made = await draftPath();
        return made.ok ? connection.editThesisDraft({ requestId, dossierId: latest.current.dossierId, path: made.value.path, edit }) : made;
      },
      problemOf: draftProblem,
    }),
  );
  useEffect(() => () => edits.close(), [edits]);
  // Discarded: the proposal shows again, and the next change makes another draft.
  const wasDraft = useRef(draft);
  useEffect(() => {
    if (wasDraft.current && !draft) {
      making.current = undefined;
      edits.clear();
    }
    wasDraft.current = draft;
  }, [draft, edits]);
  const { waiting } = useSyncExternalStore(edits.subscribe, edits.getSnapshot);
  const { thesis } = document;
  /** With what's typed and not in the file yet. */
  const now = useMemo(() => withEdits(thesis, [...waiting.values()].map((w) => w.edit)), [thesis, waiting]);

  // ---- Reading --------------------------------------------------------------------
  const passages = useMemo(() => thesisPassages(thesis), [thesis]);
  const file = useMemo(() => ({ ...document, passages }), [document, passages]);
  const order = useMemo(() => thesisMarks(document), [document]);
  const page = useRef<HTMLDivElement>(null);
  const historyRoute = parseHistoryQuery(useSearch());
  const past = draft ? historyRoute.version : undefined;
  const reading = useReading(file, { order, text: page, stepping: past === undefined, ownKeys: true, address });
  const { currentMark, navigation, sideQuestion, panelOpen, close } = reading;

  // ---- The item in view -------------------------------------------------------------
  const [at, setAt] = useState<At>(() => lastAt.get(address) ?? startAt(items));
  const [editing, setEditing] = useState(false);
  const [removing, setRemoving] = useState(false);
  const [redrafting, setRedrafting] = useState(false);
  const [signing, setSigning] = useState(false);
  const found = deskItemAt(items, at);
  const item = found?.item;
  const index = found?.index ?? 0;
  // A section whose heading is being rewritten is still the one in its place; an added item isn't here yet.
  const isEditing = editing && canShowFields(item, at);
  useEffect(() => void lastAt.set(address, at), [address, at]);
  const pane = useRef<HTMLDivElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const itemKey = item?.key;
  useEffect(() => {
    pane.current?.parentElement?.scrollTo(0, 0);
    list.current?.querySelector('[aria-current="true"]')?.scrollIntoView({ block: "nearest" });
  }, [itemKey]);
  const show = useCallback(
    (key: string, index: number) => {
      void edits.flush();
      setEditing(false);
      setRemoving(false);
      setProblem(undefined);
      setAt({ key, index });
    },
    [edits],
  );
  /** To an item the analyst chose: what was open beside the last one closes. */
  const go = (key: string) => {
    show(key, items.findIndex((i) => i.key === key));
    if (panelOpen || past !== undefined) close();
  };
  const move = (delta: 1 | -1) => {
    const next = items[index + delta];
    if (!overlayOpen() && next !== undefined) go(next.key);
  };
  useKey("j", () => move(1), past === undefined);
  useKey("k", () => move(-1), past === undefined);
  // A citation opened from elsewhere (Review flagged, the viewer's next): the desk goes to the item it's in.
  const openedAt = currentMark?.at;
  const [followed, setFollowed] = useState(openedAt);
  if (openedAt !== followed) {
    setFollowed(openedAt);
    const here = (i: DeskItem) => deskItemMarks(i, thesis, order).some((m) => m.at === openedAt);
    const holder = openedAt === undefined || (item !== undefined && (here(item) || opensWith(item, items, here))) ? undefined : items.findIndex(here);
    if (holder !== undefined && holder >= 0) {
      setAt({ key: items[holder]!.key, index: holder });
      setEditing(false);
      setRemoving(false);
    }
  }

  // ---- What the analyst does with it ---------------------------------------------------
  const edit = async () => {
    if (!canEdit || item === undefined || overlayOpen()) return;
    setProblem(undefined);
    if (item.kind === "section") {
      const made = await draftPath();
      if (!made.ok) return setProblem(draftProblem(made.error));
    }
    setEditing(true);
  };
  const doneEditing = useCallback(() => {
    void edits.flush();
    setEditing(false);
  }, [edits]);
  const mark = async (key: string, right: boolean) => {
    // An edit of it that's on its way counts for more.
    await edits.flush();
    const made = making.current === undefined ? undefined : await making.current;
    const marked = await connection.markDeskItem({ dossierId, path: made?.ok ? made.value.path : latest.current.path, key, right });
    if (!marked.ok) setProblem(draftProblem(marked.error));
  };
  /** On to the next item that isn't done: what was typed is sent. */
  const goOn = () => {
    const next = nextOpenItem(items, index);
    if (next !== undefined) go(next.key);
    else doneEditing();
  };
  const skip = (on: boolean) => {
    if (!canEdit || item?.kind !== "question" || item.id === undefined) return;
    const { id } = item;
    if (on) goOn();
    void edits.made({ _tag: "SkipQuestion", id, skip: on }).then((made) => !made.ok && setProblem(draftProblem(made.error)));
  };
  const looksRight = () => {
    if (!canEdit || item === undefined) return;
    if (item.kind === "question" && item.state === undefined) return void edit();
    const next = nextOpenItem(items, index);
    if (next !== undefined) go(next.key);
    else setEditing(false);
    if (item.state === undefined) void mark(item.key, true);
  };
  useKey("e", () => void edit(), past === undefined && !isEditing);
  useKey("s", () => skip(true), past === undefined && !isEditing && item?.kind === "question" && item.state === undefined);
  useEffect(() => {
    if (past !== undefined) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Enter" || event.repeat || event.metaKey || event.ctrlKey || event.altKey || event.shiftKey || typing(event.target) || overlayOpen()) return;
      if (event.target instanceof Element && event.target.closest("button, a, summary") !== null) return;
      event.preventDefault();
      looksRight();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });
  const add = async (to: ThesisItems) => {
    if (!canEdit) return;
    setProblem(undefined);
    const added = await edits.made({ _tag: "AddItem", list: to });
    if (!added.ok) return setProblem(draftProblem(added.error));
    if (added.value.id === undefined) return;
    if (panelOpen || past !== undefined) close();
    setRemoving(false);
    setAt({ key: deskItemKey[to](added.value.id), index });
    setEditing(true);
  };
  const remove = () => {
    const from = item && listOf(item);
    if (item?.id === undefined || from === undefined) return;
    setEditing(false);
    setRemoving(false);
    setAt({ key: item.key, index });
    if (panelOpen) close();
    void edits.made({ _tag: "RemoveItem", list: from, id: item.id }).then((removed) => !removed.ok && setProblem(draftProblem(removed.error)));
  };
  const fixInDraft = useMemo(
    () => (draft || !canEdit ? undefined : () => void draftPath().then((made) => !made.ok && setProblem(draftProblem(made.error)))),
    [draft, canEdit, draftPath],
  );

  // ---- Its citations, added and fixed --------------------------------------------------
  const fields: FieldDesk = {
    edits,
    waiting,
    locked: !canEdit,
    citations: document.citations,
    dossierId,
    path: draft ? path : undefined,
    cite: async (pick) => {
      const made = await draftPath();
      if (!made.ok) return { ok: false, error: made.error._tag === "Disconnected" ? made.error : { _tag: "Defect" } };
      const added = await connection.addCitation({ dossierId, path: made.value.path, pick });
      return added.ok ? { ok: true, label: added.value.label } : added;
    },
    onDone: doneEditing,
    ...(item?.kind === "question" ? { onEnter: goOn } : {}),
  };
  const citeAtCursor = useRef<((passage: CitedPassage) => Promise<string | undefined>) | undefined>(undefined);
  const sectionOpen = isEditing && item?.kind === "section";
  const citePassage = useMemo(
    () => (sectionOpen ? { cite: (passage: CitedPassage) => citeAtCursor.current?.(passage) ?? Promise.resolve(addCitationProblem({ _tag: "Defect" })), markerGoes: markerGoes(true) } : undefined),
    [sectionOpen],
  );

  // ---- History ----------------------------------------------------------------------------
  const historyOpen = draft && historyRoute.open;
  const history = useWatchIf(historyOpen, (c) => c.watchNoteHistory(dossierId, path), `history/${dossierId}/${path}`).state.value;
  const openVersion = useCallback((id: string | undefined) => navigate(address + historyQuery(id)), [address]);
  const step = (delta: 1 | -1) => {
    const versions = history?.versions ?? [];
    const from = past === undefined ? 0 : versions.findIndex((v) => v.id === past);
    const to = versions[from + delta];
    if (from >= 0 && to !== undefined) openVersion(from + delta === 0 ? undefined : to.id);
  };
  const toggleHistory = () => {
    if (overlayOpen()) return;
    setEditing(false);
    navigate(address + (historyOpen ? "" : historyQuery()));
  };
  useKey("h", toggleHistory, draft);
  useKey("[", () => step(1), historyOpen);
  useKey("]", () => step(-1), historyOpen);
  useKey("Escape", () => !overlayOpen() && close(), historyOpen && !panelOpen);

  const canAsk = (range: TextRange) => (sideQuestion.under.ok ? oneField(passages, bodyStart, range) : sideQuestion.under);
  const canNavigate = (range: TextRange) => {
    const within = oneField(passages, bodyStart, range);
    return within.ok ? navigation.canNavigate(range) : within;
  };
  const says =
    currentMark === undefined ? undefined : currentMark.at >= bodyStart ? passageOf(text.slice(bodyStart), currentMark.citation.id, currentMark.ordinal) : fieldSaysAt(thesis, currentMark.at);

  // ---- Sign ---------------------------------------------------------------------------------
  const check = past === undefined ? document.sign : undefined;
  const openSign = useCallback(() => {
    doneEditing();
    setSigning(true);
  }, [doneEditing]);
  const closeSign = useCallback(() => setSigning(false), []);
  useSignKey(openSign, canEdit && check !== undefined);
  const saving = waiting.size === 0 ? undefined : [...waiting.values()].some((w) => w.problem === undefined) ? "saving" as const : "refused" as const;

  const closeRedraft = useCallback(() => setRedrafting(false), []);
  const redraft = !drafting && document.desk?.redraft !== undefined && document.desk.redraft.answers > 0 ? document.desk.redraft : undefined;
  const progress = deskProgress({ items });
  const flagged = deskProblems(order);
  const checking = deskChecking(order);
  const group = DESK_GROUPS.find((g) => item !== undefined && g.kinds.includes(item.kind));
  const marks = item === undefined ? [] : restsOn(deskItemMarks(item, thesis, order));
  return (
    <div className="@container flex h-full">
      {reading.calcWatchers}
      {signing && check && (
        <SignDialog
          document={document}
          order={order}
          unsaved={saving}
          onFix={(mark) => {
            closeSign();
            reading.marks.openMarker(mark);
          }}
          onShow={(key) => {
            closeSign();
            go(key);
          }}
          onClose={closeSign}
        />
      )}
      <nav className="hidden w-72 shrink-0 flex-col border-r border-line @3xl:flex" aria-label="What to review">
        <div ref={list} className="min-h-0 flex-1 overflow-auto px-2 pb-3">
          {DESK_GROUPS.map(({ name, kinds, list: to, add: label }) => {
            const inGroup = items.filter((i) => kinds.includes(i.kind));
            if (inGroup.length === 0 && (to === undefined || readOnly)) return null;
            return (
              <section key={name} aria-label={name}>
                <div className={`flex items-center justify-between px-2 pt-3 pb-1 ${LABEL}`}>
                  {name}
                  {to !== undefined && !readOnly && (
                    <button type="button" onMouseDown={keepKeys} onClick={() => void add(to)} disabled={!canEdit} title={label} aria-label={label} className="-my-1 rounded px-1.5 text-[14px] hover:bg-panel hover:text-fg">
                      +
                    </button>
                  )}
                </div>
                {inGroup.map((i) => (
                  <Row key={i.key} item={i} name={deskItemName(i, now)} current={i === item && past === undefined} marks={deskItemMarks(i, thesis, order)} readOnly={readOnly} onOpen={() => go(i.key)} />
                ))}
              </section>
            );
          })}
        </div>
        {!readOnly && (
          <div className="shrink-0 border-t border-line px-3 py-3">
            <div className="mb-2 flex flex-wrap justify-between gap-x-3 text-[12.5px] text-muted">
              <span>{progress.text}</span>
              {flagged && (
                <button type="button" onMouseDown={keepKeys} onClick={reading.reviewNext} title="Open the next flagged citation (⇧C)" className={`text-right hover:underline ${flagged.broken ? "text-broken" : "text-to-check"}`}>
                  {flagged.text}
                </button>
              )}
              {checking !== undefined && <span>{checking}</span>}
            </div>
            <div className="h-1 overflow-hidden rounded bg-panel-2" aria-hidden>
              <div className="h-1 rounded bg-accent" style={{ width: `${(progress.reviewed / Math.max(1, progress.total)) * 100}%` }} />
            </div>
            {check && <SignButton version={check.version} disabled={!canEdit} onOpen={openSign} className="mt-3 h-8 w-full" />}
          </div>
        )}
      </nav>
      <div className="min-w-0 flex-1">
        <SplitView
          file="Thesis"
          fits
          panel={
            panelOpen
              ? (controls) => (
                  <ReadingPanel reading={reading} controls={controls} citePassage={citePassage} notFixedHere={draft ? undefined : PROPOSAL_UNCHANGED} onFixInDraft={fixInDraft} passage={says} />
                )
              : undefined
          }
          onBack={reading.onBack}
          onClose={close}
          aside={
            historyOpen && (
              <aside className={`w-80 shrink-0 overflow-auto border-l border-line bg-bg px-5 py-6 ${past === undefined ? "absolute inset-y-0 right-0 z-20 shadow-lg xl:static xl:shadow-none" : "hidden xl:block"}`} aria-label="History">
                <HistoryPanel history={history} path={path} playbook={undefined} shown={past} onOpen={openVersion} />
              </aside>
            )
          }
        >
          {past !== undefined ? (
            <PastDraft document={document} version={past} restorable={history?.restorable ?? false} onBack={close} onRestored={() => openVersion(undefined)} onHistory={() => openVersion(undefined)} />
          ) : sectionOpen ? (
            <Suspense fallback={<Opening />}>
              {draft && item.range ? (
                <NoteEditor
                  note={document}
                  section={{ title: deskItemName(item, thesis), range: item.range }}
                  onDone={doneEditing}
                  citeAtCursor={citeAtCursor}
                  onOpenSource={reading.openSource}
                />
              ) : (
                <Opening />
              )}
            </Suspense>
          ) : (
            <div ref={pane} className="px-8 pt-5 pb-24">
              <div className={SMALL}>
                <KeptNotice note={document} />
                {lines}
                <Status
                  document={document}
                  dossier={dossier}
                  session={session}
                  signedVersion={signedVersion}
                  otherDraft={otherDraft}
                  drafts={drafts}
                  drafting={drafting}
                  onRedraft={redraft === undefined || redrafting ? undefined : () => setRedrafting(true)}
                  saving={saving}
                  connected={connected}
                  historyOpen={historyOpen}
                  onHistory={toggleHistory}
                  before={edits.flush}
                  sign={check && <SignButton version={check.version} disabled={!canEdit} onOpen={openSign} className="h-6 @3xl:hidden" />}
                />
                {redrafting && redraft !== undefined && <RedraftAsk dossierId={dossierId} path={path} redraft={redraft} before={edits.flush} onClose={closeRedraft} />}
                {arrived.map((p) => (
                  <BesideDraft key={p.path} dossierId={dossierId} proposal={p.path} draft={path} before={edits.flush}>
                    <Link to={notePath(dossierId, p.path)}>{p.verdict ? `The agent proposes ${verdictWord(p.verdict)}` : "A new proposal by the agent"}</Link> <span className="text-muted">· {formatTime(p.writtenAt)}</span>. Your draft hasn’t changed.
                  </BesideDraft>
                ))}
                <Problems thesis={thesis} file={path} />
              </div>
              {item !== undefined && (
                <div className="max-w-3xl pt-1 font-read text-[18px] leading-[1.55]">
                  <div className="flex items-center gap-2">
                    <p className={LABEL}>
                      {group?.name}
                      {item.id !== undefined && ` · ${item.id}`}
                    </p>
                    {item.state === "right" && !isEditing && (
                      <span className={`${SMALL} flex items-center gap-1.5 text-muted`}>
                        ✓ Marked right
                        {canEdit && (
                          <button type="button" onMouseDown={keepKeys} onClick={() => void mark(item.key, false)} className="underline decoration-line underline-offset-2 hover:text-fg">
                            Undo
                          </button>
                        )}
                      </span>
                    )}
                    {item.state === "answered" && !isEditing && <span className={`${SMALL} text-analyst`}>✓ Answered by you</span>}
                    {item.state === "skipped" && !isEditing && (
                      <span className={`${SMALL} flex items-center gap-1.5 text-muted`}>
                        – Skipped
                        {canEdit && (
                          <button type="button" onMouseDown={keepKeys} onClick={() => skip(false)} className="underline decoration-line underline-offset-2 hover:text-fg">
                            Undo
                          </button>
                        )}
                      </span>
                    )}
                    {item.state === "edited" && !isEditing && <span className={`${SMALL} text-analyst`}>✎ Edited by you</span>}
                    <span className={`${SMALL} ml-auto flex items-center gap-1 text-muted @3xl:hidden`}>
                      <button type="button" className="viewer-icon" onMouseDown={keepKeys} onClick={() => move(-1)} aria-label="Previous item">
                        ‹
                      </button>
                      {index + 1} of {items.length}
                      <button type="button" className="viewer-icon" onMouseDown={keepKeys} onClick={() => move(1)} aria-label="Next item">
                        ›
                      </button>
                    </span>
                  </div>
                  <div className="relative mt-2">
                    <div ref={page}>
                      {isEditing ? <ItemFields key={item.key} item={item} thesis={thesis} now={now} desk={fields} /> : <ItemView item={item} items={items} document={document} thesis={now} reading={reading} />}
                    </div>
                    <SelectionMenu body={page} canAsk={canAsk} onAsk={sideQuestion.askAbout} canNavigate={canNavigate} onNavigate={navigation.navigateToSource} />
                  </div>
                  {!readOnly && (
                    <div className={`mt-4 flex flex-wrap items-center gap-2 ${SMALL}`}>
                      {isEditing ? (
                        <button type="button" onMouseDown={keepKeys} onClick={item.kind === "question" ? goOn : doneEditing} className={PRIMARY}>
                          {item.kind === "question" ? "Save, and next" : "Done"} <span className="opacity-60">⏎</span>
                        </button>
                      ) : (
                        <>
                          <button type="button" onMouseDown={keepKeys} onClick={looksRight} disabled={!canEdit} className={PRIMARY}>
                            {item.state !== undefined ? "Next to review" : item.kind === "question" ? "Answer" : "Looks right"} <span className="opacity-60">⏎</span>
                          </button>
                          {item.kind === "question" && item.state === undefined ? (
                            <button type="button" onMouseDown={keepKeys} onClick={() => skip(true)} disabled={!canEdit} className={`${BUTTON} h-7`}>
                              Skip <Kbd>S</Kbd>
                            </button>
                          ) : (
                            <button type="button" onMouseDown={keepKeys} onClick={() => void edit()} disabled={!canEdit} className={`${BUTTON} h-7`}>
                              {item.state === "skipped" ? "Answer" : item.kind === "question" ? "Edit my answer" : "Edit"} <Kbd>E</Kbd>
                            </button>
                          )}
                        </>
                      )}
                      {listOf(item) !== undefined && !removing && (
                        <button type="button" onMouseDown={keepKeys} onClick={() => setRemoving(true)} disabled={!canEdit} className={`${BUTTON} h-7`}>
                          Remove
                        </button>
                      )}
                      {!isEditing && (
                        <span className="ml-1 text-muted">
                          <Kbd>J</Kbd> <Kbd>K</Kbd> next, previous
                        </span>
                      )}
                      {!connected && <span className="text-to-check">Editing paused until the Host is back. What you typed stays here.</span>}
                    </div>
                  )}
                  {removing && (
                    <div className="mt-3">
                      <Ask label="Remove it" yes="Remove" onYes={remove} onNo={() => setRemoving(false)}>
                        Take {item.id} out of your draft? No other item gets its id.
                      </Ask>
                    </div>
                  )}
                  {problem !== undefined && (
                    <p role="alert" className={`mt-3 text-broken ${SMALL}`}>
                      {problem}
                    </p>
                  )}
                  {marks.length > 0 && !isEditing && <RestsOn marks={marks} reading={reading} />}
                </div>
              )}
            </div>
          )}
        </SplitView>
      </div>
    </div>
  );
}

const PRIMARY = "flex h-7 items-center gap-2 rounded bg-fg px-2.5 font-medium text-bg hover:opacity-90 disabled:opacity-40";
const Opening = () => <div className="px-6 py-5 text-muted">Opening your draft…</div>;

/** The item itself is in view, not the one that was in its place; a section keeps its place while its heading changes. */
const canShowFields = (item: DeskItem | undefined, at: At): item is DeskItem => item !== undefined && (item.key === at.key || item.kind === "section");
/** The verdict shows the opening of the full case under it: a citation there is in view. */
const openingOf = (items: ReadonlyArray<DeskItem>) => items.find((i) => i.key === "section:" && !i.empty);
const opensWith = (item: DeskItem, items: ReadonlyArray<DeskItem>, here: (i: DeskItem) => boolean) => {
  const opening = openingOf(items);
  return item.kind === "verdict" && opening !== undefined && here(opening);
};

const STATES: Record<NonNullable<DeskItem["state"]> | "open", { readonly icon: string; readonly word: string }> = {
  open: { icon: "○", word: "Not reviewed" },
  right: { icon: "✓", word: "Right" },
  edited: { icon: "✎", word: "Edited" },
  answered: { icon: "✓", word: "Answered" },
  skipped: { icon: "–", word: "Skipped" },
};

function Row({ item, name, current, marks, readOnly, onOpen }: { item: DeskItem; name: string; current: boolean; marks: ReadonlyArray<MarkInText>; readOnly: boolean; onOpen: () => void }) {
  const flagged = restsOn(marks).find(isProblem);
  const broken = flagged?.health?.state === "broken";
  const done = item.state !== undefined;
  return (
    <button
      type="button"
      aria-current={current}
      onMouseDown={keepKeys}
      onClick={onOpen}
      title={name}
      className={`flex w-full items-baseline gap-2 rounded px-2 py-1 text-left ${current ? "bg-selected font-medium" : "hover:bg-panel"}`}
    >
      {!readOnly && (
        <span className={`w-3 shrink-0 text-center ${item.state === "edited" || item.state === "answered" ? "text-analyst" : "text-muted"}`} role="img" aria-label={STATES[item.state ?? "open"].word}>
          {STATES[item.state ?? "open"].icon}
        </span>
      )}
      <span className={`truncate ${(done && !current && !readOnly) || item.empty ? "text-muted" : ""}`}>{name}</span>
      {flagged && (
        <span className={`ml-auto shrink-0 ${broken ? "text-broken" : "text-to-check"}`} role="img" aria-label={broken ? "Has a broken citation" : "Has a citation to check"}>
          {broken ? "✗" : "?"}
        </span>
      )}
    </button>
  );
}

/** An item to read, with its marks. */
function ItemView({ item, items, document, thesis, reading }: { item: DeskItem; items: ReadonlyArray<DeskItem>; document: ThesisDocument; thesis: Thesis; reading: Reading }) {
  const shared = { text: document.text, reading };
  const nothing = <p className={`text-muted ${SMALL}`}>Nothing is written here yet.</p>;
  switch (item.kind) {
    case "question": {
      const question = thesis.questions.find((q) => q.id === item.id);
      return question === undefined ? null : (
        <div className="font-ui text-[15px] leading-normal">
          <Question question={question} {...shared} />
        </div>
      );
    }
    case "verdict": {
      const opening = openingOf(items);
      return (
        <>
          <p className="flex flex-wrap items-baseline gap-x-2.5 text-[28px] leading-tight font-semibold tracking-tight">
            {thesis.verdict ? verdictWord(thesis.verdict) : "No verdict"}
            {thesis.conviction && <span className="text-[18px] font-normal text-muted">with {convictionWord(thesis.conviction)}</span>}
          </p>
          {opening?.range && (
            <div className="mt-5 border-l-2 border-line pl-5">
              <SectionProse document={document} range={opening.range} reading={reading} />
            </div>
          )}
        </>
      );
    }
    case "valuation":
      return thesis.valuation === undefined ? nothing : <ValuationFields valuation={thesis.valuation} {...shared} />;
    case "objection":
      return thesis.objection === undefined ? (
        nothing
      ) : (
        <p data-block className="italic">
          <Field field={thesis.objection.text} cites={thesis.objection.cites} {...shared} />
        </p>
      );
    case "section":
      return item.empty || item.range === undefined ? (
        <>
          {item.title && <h2 className="text-[21px] font-semibold">{item.title}</h2>}
          {nothing}
        </>
      ) : (
        <SectionProse document={document} range={item.range} reading={reading} />
      );
    default: {
      const pillar = item.kind === "pillar" ? thesis.pillars.find((p) => p.id === item.id) : undefined;
      const criterion = item.kind === "killCriterion" ? thesis.killCriteria.find((k) => k.id === item.id) : undefined;
      const catalyst = item.kind === "catalyst" ? thesis.catalysts.find((c) => c.id === item.id) : undefined;
      const field = pillar ?? criterion ?? catalyst;
      if (field === undefined) return null;
      const status = criterion?.status;
      return (
        <div data-block>
          {field.text.text === "" ? nothing : (
            <p>
              <Field field={field.text} cites={field.cites} {...shared} />
            </p>
          )}
          <p className={`mt-1 flex gap-2 ${SMALL}`}>
            {criterion && (status === undefined ? <span className="text-muted">No status</span> : <span className={KILL_STATUS[status].tone}>{KILL_STATUS[status].word}</span>)}
            {catalyst?.expected && <span className="text-muted">{expectedWords(catalyst.expected)}</span>}
            {(pillar ?? criterion)?.suggested && <Suggested />}
          </p>
        </div>
      );
    }
  }
}

/** One section of the prose, as the whole of it reads. */
function SectionProse({ document: { text, bodyStart }, range, reading }: { document: ThesisDocument; range: TextRange; reading: Reading }) {
  const { from, to } = range;
  const prose = useMemo(() => onlySection(text, bodyStart, [{ from, to }, ...footnoteDefinitions(text)]), [text, bodyStart, from, to]);
  const components = useProse(reading, { numbered: true, from });
  const rehypePlugins = useMemo(() => [sourceOffsets(bodyStart), sectionLinks], [bodyStart]);
  return (
    <div className="note-body">
      <Markdown remarkPlugins={[remarkGfm]} rehypePlugins={rehypePlugins} components={components}>
        {prose}
      </Markdown>
    </div>
  );
}

/** The sources the item cites, the problem ones first; each opens in the viewer. */
function RestsOn({ marks, reading }: { marks: ReadonlyArray<MarkInText>; reading: Reading }) {
  return (
    <section className={`mt-8 ${SMALL}`} aria-label="What it rests on">
      <h3 className={LABEL}>What it rests on</h3>
      <ul className="mt-2 grid gap-2.5 @5xl:grid-cols-2">
        {marks.map((mark) => {
          const { citation, health } = mark;
          const label = deskSourceLabel(citation);
          const state = health?.state;
          const tone = state === "broken" ? "text-broken" : state === "toCheck" ? "text-to-check" : "text-muted";
          const open = reading.currentMark?.citation === citation;
          return (
            <li key={`${citation.id} ${state ?? ""}`}>
              <button
                type="button"
                onMouseDown={keepKeys}
                onClick={() => reading.marks.openMarker(mark)}
                aria-current={open || undefined}
                title={citation.text}
                className={`flex h-full w-full gap-2.5 rounded border px-3 py-2 text-left leading-snug hover:bg-panel ${open ? "border-accent" : state === "broken" ? "border-broken" : state === "toCheck" ? "border-to-check" : "border-line"}`}
              >
                <span className="font-mono font-semibold">{citation.number || "–"}</span>
                <span className="min-w-0 flex-1">
                  <span className={`block break-words ${citation.kind === "note" || citation.kind === "analyst" ? "text-analyst" : ""}`}>{label.title}</span>
                  {label.detail && <span className="line-clamp-3 break-words text-muted">{label.detail}</span>}
                  {health && (
                    <span className={`mt-0.5 block text-[11.5px] ${tone}`}>
                      {healthLabel(health)}
                      {health.detail && state !== "verified" && <span className="text-muted"> · {health.detail}</span>}
                    </span>
                  )}
                </span>
              </button>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

/** Whose it is and that it isn't signed, whether it's saved, and what can be done with all of it. */
function Status({
  document,
  dossier,
  session,
  signedVersion,
  otherDraft,
  drafts,
  drafting,
  onRedraft,
  saving,
  connected,
  historyOpen,
  onHistory,
  before,
  sign,
}: {
  document: ThesisDocument;
  dossier: { readonly id: string; readonly name: string };
  session: SessionSummary | undefined;
  signedVersion: number | undefined;
  otherDraft: string | undefined;
  drafts: ReadonlyArray<ThesisDraftSummary>;
  drafting: boolean;
  /** Asks for a redraft with the answers the agent doesn't have; undefined when there are none, or it's asked. */
  onRedraft: (() => void) | undefined;
  saving: "saving" | "refused" | undefined;
  connected: boolean;
  historyOpen: boolean;
  onHistory: () => void;
  /** Sends what's waiting first. */
  before: () => Promise<void>;
  /** Where the list, which has it, isn't shown. */
  sign: ReactNode;
}) {
  const connection = useConnection();
  const { dossierId, path, thesis } = document;
  const draft = isDraftPath(path);
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | undefined>();
  const cancel = useCallback(() => {
    setAsking(false);
    setProblem(undefined);
  }, []);
  const discard = async () => {
    setBusy(true);
    setProblem(undefined);
    await before();
    const done = await connection.discardThesisDraft(dossierId, path);
    setBusy(false);
    if (!done.ok) return setProblem(draftProblem(done.error));
    setAsking(false);
    // At the proposal's address, a discarded draft gives way to the proposal; anywhere else there's nothing left to show.
    if (window.location.pathname === notePath(dossierId, path)) navigate(thesis.fromProposal ? notePath(dossierId, thesis.fromProposal) : dossierPath(dossierId, "thesis"), { replace: true });
  };
  const actions = (
    <span className="mb-4 ml-auto flex flex-wrap justify-end gap-2 text-[12.5px]">
      {onRedraft && (
        <button type="button" onMouseDown={keepKeys} onClick={onRedraft} disabled={!connected} className="flex h-6 items-center rounded border border-accent bg-accent-bg px-2 font-medium hover:bg-selected disabled:opacity-60">
          Redraft with my answers
        </button>
      )}
      {otherDraft === undefined && <NewDraftButton dossier={dossier} mandatePath={thesis.mandate?.path} drafts={drafts} drafting={drafting} />}
      {draft ? (
        <button type="button" onMouseDown={keepKeys} onClick={onHistory} aria-pressed={historyOpen} className={`${BUTTON} ${historyOpen ? "bg-selected" : ""}`}>
          History <Kbd>H</Kbd>
        </button>
      ) : (
        otherDraft === undefined && <WriteFromBlankButton dossier={dossier} quiet />
      )}
      {otherDraft === undefined && (
        <button type="button" onClick={() => setAsking(true)} disabled={!connected || asking} className={BUTTON}>
          {draft ? "Discard draft…" : "Dismiss…"}
        </button>
      )}
      {sign}
    </span>
  );
  return (
    <>
      <div className="flex flex-wrap items-start gap-x-3">
        {draft ? (
          <p className="mb-4 flex flex-wrap items-center gap-x-3 gap-y-2">
            <span className="rounded-full border border-analyst px-2.5 py-0.5 text-analyst">
              <b className="font-semibold">Your draft</b> · not signed
            </span>
            <span className={saving === "refused" ? "text-broken" : saving === "saving" && !connected ? "text-to-check" : "text-muted"} role="status">
              {saving === "refused" ? "Something wasn’t saved" : saving === undefined ? `Saved · ${formatTime(document.updatedAt)}` : connected ? "Saving…" : "Kept here until the Host is back"}
            </span>
            {session?.redraftedAt !== undefined && session.kind._tag === "ThesisDraft" && session.kind.proposalPath === thesis.fromProposal && (
              <Link to={sessionPath(session.id, "transcript")}>Redrafted · {formatTime(session.redraftedAt)}</Link>
            )}
            {thesis.mandate && (
              <span className="text-muted" title={thesis.mandate.path}>
                Judged against {thesis.mandate.name}
              </span>
            )}
          </p>
        ) : (
          <ProposalLine thesis={thesis} writtenAt={document.updatedAt} session={session} signedVersion={signedVersion} />
        )}
        {actions}
      </div>
      {otherDraft !== undefined && (
        <BesideDraft dossierId={dossierId} proposal={path} draft={otherDraft} dismissed={notePath(dossierId, otherDraft)}>
          You have a draft for this Mandate that wasn’t made from this proposal, so this one is only to read. <Link to={notePath(dossierId, otherDraft)}>Open your draft</Link>
        </BesideDraft>
      )}
      {asking && !draft && <DismissAsk dossierId={dossierId} path={path} onDone={() => navigate(dossierPath(dossierId, "thesis"), { replace: true })} onClose={cancel} />}
      {asking && draft && (
        <Ask label="Discard draft" yes={busy ? "Discarding…" : "Discard draft"} busy={busy} problem={problem} onYes={() => void discard()} onNo={cancel}>
          {thesis.fromProposal ? "Discard your draft? The agent’s proposal stays open, as it was written." : "Discard your draft? You wrote it from blank: nothing else has its text."}
        </Ask>
      )}
    </>
  );
}

/** The draft as it was at a version, as one page. */
function PastDraft({
  document,
  version: id,
  restorable,
  onBack,
  onRestored,
  onHistory,
}: {
  document: ThesisDocument;
  version: string;
  restorable: boolean;
  onBack: () => void;
  onRestored: () => void;
  onHistory: () => void;
}) {
  const { dossierId, path } = document;
  const { state, error } = useWatchIf(true, (c) => c.watchNoteVersion(dossierId, path, id), `version/${dossierId}/${path}/${id}`);
  const version = state.value?.version.id === id ? state.value : undefined;
  const rehypePlugins = useMemo(() => (version === undefined ? [] : [changeTints(version.text, version.bodyStart, version.changes)]), [version]);
  if (error !== undefined) return <p className="px-8 py-6 text-muted">This version isn’t in the draft’s history.</p>;
  if (version === undefined) return <p className="px-8 py-6 text-muted">Opening the version…</p>;
  return (
    <article className="mx-auto max-w-[44rem] px-10 pt-7 pb-24 font-read text-[18px] leading-[1.55]">
      <div className={SMALL}>
        <VersionBar
          key={id}
          dossierId={dossierId}
          path={path}
          version={version.version}
          playbook={undefined}
          devices={version.devices}
          latest={version.latest}
          restorable={restorable}
          onRestored={onRestored}
          onBack={onBack}
          onHistory={onHistory}
        />
        <SourcesChanged changes={version.sourcesChanged} />
        <p className="mb-6 rounded border border-line bg-panel px-3 py-2 text-[12.5px] text-muted">Citations are checked on today’s version only</p>
      </div>
      {version.thesis === undefined ? (
        <p className="text-muted">The fields at the top of this version can’t be read.</p>
      ) : (
        <ThesisBody
          thesis={version.thesis}
          text={version.text}
          reading={undefined}
          asked="What the agent asked"
          prose={
            <div className="note-body">
              <Markdown remarkPlugins={[remarkGfm]} rehypePlugins={rehypePlugins} components={pastComponents}>
                {version.text.slice(version.bodyStart)}
              </Markdown>
            </div>
          }
        />
      )}
    </article>
  );
}
