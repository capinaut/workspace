import { useEffect, useRef, useState } from "react";
import {
  documentBlocks,
  foundDivider,
  healthLabel,
  highlightRuns,
  languageName,
  originLabel,
  ownFootnote,
  passageLabel,
  reachedFrom,
  sourceLabel,
  type CalcFixes,
  type MarkInText,
  type SearchPart,
  viewStamp,
  type ViewerTarget,
} from "@capinaut/client-runtime";
import { ANALYST_NOTES, isNotePath, placeOf } from "@capinaut/contracts";
import type { CalcView, Citation, CitationHealth, CitationView, CitedPassage, DocumentPage } from "@capinaut/contracts";
import { CitePassageCard, type CitePassage, type NewNoteFromPassage } from "./CitePassage.tsx";
import { Kbd } from "./components/Kbd.tsx";
import { Banner, useCitationFix, type CitationFix } from "./FixBanner.tsx";
import { isOwn } from "./AnalystNotes.tsx";
import { useConnection } from "./connection.tsx";
import { formatDay, formatTime } from "./format.ts";
import { navigate, notePath } from "./router.ts";

/**
 * The document viewer (docs/ui/notes-and-citations.md#the-document-viewer):
 * beside the note, or as the document page when the note gets too narrow.
 * The Host reads the cited spot from the Data Provider each time; nothing is
 * kept on the Client.
 */
export interface ViewerProps {
  readonly dossierId: string;
  readonly notePath: string;
  readonly target: ViewerTarget;
  /** The note's citation, for its live health; undefined for a calc file's footnote. */
  readonly noteCitation: Citation | undefined;
  readonly position: { readonly index: number; readonly total: number } | undefined;
  readonly mode: "beside" | "page";
  /** Undefined when the window is too narrow for the note beside it. */
  readonly onBeside: (() => void) | undefined;
  readonly onPage: () => void;
  readonly onOpen: (target: ViewerTarget) => void;
  readonly onStep: (delta: 1 | -1) => void;
  readonly onClose: () => void;
  /** ← Back to what the panel held before this replaced it (browser Back). Undefined when it replaced nothing in the app. */
  readonly onBack?: (() => void) | undefined;
  /** Opened by Navigate to source on a selection that touches more than one citation: each of them, listed above it. */
  readonly inSelection?: { readonly marks: ReadonlyArray<MarkInText>; readonly onOpen: (mark: MarkInText) => void } | undefined;
  /**
   * Opened by Navigate to source from a selection: Search instead, for candidate sources. `uncited`: the
   * selection has text no citation vouches for, which can be searched on its own.
   */
  readonly searchInstead?: { readonly uncited: boolean; readonly onSearch: (part: SearchPart) => void } | undefined;
  /** Opens the next flagged citation in the note: ⏎ after a fix is applied. Undefined when nothing is flagged. */
  readonly onNextFlagged: (() => void) | undefined;
  /** What the note says where the mark is, for the document page's rail. */
  readonly passage: string | undefined;
  /** What the analyst fixed in the calc files the note cites, by path: a fixed input's source gets the purple dot. */
  readonly calcFiles: ReadonlyMap<string, CalcFixes>;
  /**
   * Cite this passage's Into this note: cites a passage of the open document into the note (undefined
   * once it's in, else why not), and where its marker goes. Undefined when the note takes no citation
   * from here: a calc file, a note the analyst can't edit, or a past version.
   */
  readonly citePassage: { readonly cite: (passage: CitedPassage) => Promise<string | undefined>; readonly markerGoes: string } | undefined;
  /** Cite this passage's New Analyst note: starts one with the passage and opens it (undefined), or says why it couldn't. */
  readonly newNote: (passage: CitedPassage) => Promise<string | undefined>;
}

// Reads are kept for the page's life, so stepping back and forth is instant.
const reads = new Map<string, CitationView>();

const useCitationView = (dossierId: string, target: ViewerTarget, stamp: string) => {
  const connection = useConnection();
  const key = [dossierId, target.path, target.citationId, target.figure ?? "", target.marker ?? "", stamp].join("\u0000");
  const [state, setState] = useState<{ key: string; view?: CitationView; error?: string }>({ key });
  useEffect(() => {
    let current = true;
    const cached = reads.get(key);
    if (cached !== undefined) {
      setState({ key, view: cached });
      return;
    }
    setState({ key });
    void connection
      .readCitation({ dossierId, path: target.path, citationId: target.citationId, figure: target.figure, marker: target.marker })
      .then((result) => {
        if (!current) return;
        if (result.ok) {
          // A provider that couldn't be reached may be back by the next look: don't keep that.
          if (!(result.value._tag === "Unavailable" && result.value.reason === "unreachable")) reads.set(key, result.value);
          setState({ key, view: result.value });
        } else {
          setState({
            key,
            error:
              result.error._tag === "Disconnected"
                ? "Not connected to the Host."
                : result.error._tag === "CitationNotFound"
                  ? `There’s no [^${target.citationId}] in ${target.path}.`
                  : "This note isn’t on the Host any more.",
          });
        }
      });
    return () => {
      current = false;
    };
  }, [connection, key, dossierId, target.path, target.citationId, target.figure, target.marker]);
  return state.key === key ? state : { key };
};

export function Viewer(props: ViewerProps) {
  const { target, noteCitation, mode } = props;
  // A note's citation is read again when the health it shows changes: the opened mark's own
  // (`openedHealth`), so a mark whose passage was edited is read again as checking, not kept from before.
  // Not when it's only checked again (each autosave): reading again would reset the analyst's place.
  const stamp = viewStamp(noteCitation);
  const { view, error } = useCitationView(props.dossierId, target, stamp);
  // The note's live health wins over the one read with the text.
  const citation = view === undefined ? noteCitation : { ...view.citation, ...(noteCitation?.health ? { health: noteCitation.health } : {}) };

  const fix = useCitationFix({
    dossierId: props.dossierId,
    notePath: props.notePath,
    target,
    health: citation?.health,
    onNextFlagged: props.onNextFlagged,
    onOpen: props.onOpen,
    // What was read before the fix is stale; the note's health changing reads the opened one again.
    onFixed: () => reads.clear(),
  });

  const body = useRef<HTMLDivElement>(null);
  useEffect(() => {
    body.current?.querySelector(".doc-hit")?.scrollIntoView({ block: "center" });
  }, [view]);
  // Another citation opened: a selection in the last one's text isn't one in this one's.
  const opened = targetKey(target);
  useEffect(() => {
    const selection = window.getSelection();
    if (selection !== null && selection.rangeCount > 0 && body.current?.contains(selection.getRangeAt(0).commonAncestorContainer)) selection.removeAllRanges();
  }, [opened]);

  const nested = !ownFootnote(target, props.notePath);
  // A passage of the open document, quoting the source the viewer opened.
  const intoNote = props.citePassage;
  const citeFromOpened: CitePassage | undefined =
    intoNote === undefined
      ? undefined
      : { cite: (passage) => intoNote.cite({ _tag: "Passage", path: target.path, citationId: target.citationId, ...passage }), markerGoes: intoNote.markerGoes };
  const newNoteFromOpened: NewNoteFromPassage = (passage) =>
    props.newNote({ _tag: "Passage", path: target.path, citationId: target.citationId, ...passage });
  const content =
    error !== undefined ? (
      <p className="px-5 py-6 text-muted">{error}</p>
    ) : view === undefined ? (
      <p className="px-5 py-6 text-muted">Reading the cited page…</p>
    ) : (
      <ViewBody
        view={view}
        citation={citation}
        fix={fix}
        target={target}
        onOpen={props.onOpen}
        dossierId={props.dossierId}
        calcFiles={props.calcFiles}
        citing={citeFromOpened}
        newNote={newNoteFromOpened}
      />
    );

  return (
    <section className="flex h-full min-w-0 flex-col bg-bg" aria-label="Document viewer">
      <header className="shrink-0 border-b border-line px-3 pt-2 pb-2 text-[12.5px]">
        <div className="flex flex-wrap items-center gap-2">
          {mode === "page" && props.onBeside !== undefined && (
            <button type="button" onClick={props.onBeside} className="viewer-button">
              ⇤ Show the note beside it
            </button>
          )}
          {props.position !== undefined && (
            <span className="flex shrink-0 items-center gap-1 text-muted">
              <button type="button" className="viewer-icon" onClick={() => props.onStep(-1)} title="Previous citation (K)" aria-label="Previous citation">
                ‹
              </button>
              <span className="tabular-nums">
                {props.position.index + 1} of {props.position.total}
              </span>
              <button type="button" className="viewer-icon" onClick={() => props.onStep(1)} title="Next citation (J)" aria-label="Next citation">
                ›
              </button>
            </span>
          )}
          {(nested || props.onBack !== undefined) && (
            <button type="button" className="viewer-button" onClick={props.onBack ?? (() => history.back())} title="Back (browser Back)">
              ← Back
            </button>
          )}
          <span className="flex-1" />
          {citation?.health && <StatePill health={citation.health} />}
          <button type="button" onClick={props.onPage} className="viewer-icon" title={mode === "page" ? "Show the note beside it" : "Open as the document page"}>
            ⤢
          </button>
          {view?._tag === "Document" && view.url && (
            <a href={view.url} target="_blank" rel="noreferrer noopener" className="viewer-button">
              Provider page ↗
            </a>
          )}
          <button type="button" onClick={props.onClose} className="viewer-button">
            Close <Kbd>Esc</Kbd>
          </button>
        </div>
        <p className="mt-1.5 line-clamp-2 leading-snug" title={headerTitle(view, citation)}>
          <span className="font-semibold">{headerTitle(view, citation)}</span>
          {view?._tag === "Document" && <span className="text-muted"> · {view.where}</span>}
        </p>
      </header>
      {props.inSelection !== undefined && <InSelection marks={props.inSelection.marks} target={target} onOpen={props.inSelection.onOpen} />}
      {props.searchInstead !== undefined && <SearchInstead {...props.searchInstead} />}
      {view?._tag === "Document" && <SourceStrip view={view} citation={citation} />}
      <div className="flex min-h-0 flex-1">
        {mode === "page" && (
          <aside className="hidden w-72 shrink-0 overflow-auto border-r border-line px-5 py-5 text-[12.5px] md:block">
            {props.passage && (
              <>
                <h3 className="mb-1.5 text-[11px] uppercase tracking-wide text-muted">What the note says</h3>
                <p className="mb-5 border-l-2 border-accent pl-2.5 font-read text-[14.5px] leading-snug">{props.passage}</p>
              </>
            )}
            {citation && (
              <>
                <h3 className="mb-1.5 text-[11px] uppercase tracking-wide text-muted">Source block</h3>
                <SourceBlock citation={citation} />
              </>
            )}
          </aside>
        )}
        <div ref={body} className="min-w-0 flex-1 overflow-auto">
          {content}
        </div>
      </div>
    </section>
  );
}

/** Search instead: the company's documents searched for the selection, on purpose, past the citations it touches. */
function SearchInstead({ uncited, onSearch }: { uncited: boolean; onSearch: (part: SearchPart) => void }) {
  return (
    <p className="flex shrink-0 flex-wrap items-center gap-2 border-b border-line px-3 py-1.5 text-[12px] text-muted">
      <span>Search instead:</span>
      {uncited && (
        <button type="button" className="viewer-button" onClick={() => onSearch("uncited")}>
          The uncited part
        </button>
      )}
      <button type="button" className="viewer-button" onClick={() => onSearch("all")}>
        {uncited ? "All of it" : "The whole selection"}
      </button>
    </p>
  );
}

/** The citations a selection touches, the open one marked: Navigate to source opened the first. */
function InSelection({ marks, target, onOpen }: { marks: ReadonlyArray<MarkInText>; target: ViewerTarget; onOpen: (mark: MarkInText) => void }) {
  return (
    <nav className="shrink-0 border-b border-line px-3 py-2 text-[12.5px]" aria-label="Citations in the selection">
      <h3 className="mb-1 text-[11px] uppercase tracking-wide text-muted">In the selection</h3>
      <ol className="space-y-0.5">
        {marks.map((mark) => {
          const open = mark.citation.id === target.citationId && (target.marker === undefined || mark.key === target.marker);
          const label = sourceLabel(mark.citation);
          return (
            <li key={mark.key ?? mark.citation.id}>
              <button
                type="button"
                aria-current={open || undefined}
                onClick={open ? undefined : () => onOpen(mark)}
                className={`flex w-full gap-2 border-l-2 pl-2 text-left leading-snug ${open ? "border-accent" : "border-transparent hover:bg-panel"}`}
              >
                <span className="font-mono font-semibold">{mark.citation.number || "–"}</span>
                <span className={`min-w-0 truncate ${mark.citation.kind === "note" || mark.citation.kind === "analyst" ? "text-analyst" : ""}`}>{label.title}</span>
                {label.detail && <span className="min-w-0 truncate text-muted">{label.detail}</span>}
              </button>
            </li>
          );
        })}
      </ol>
    </nav>
  );
}

/** Which citation the viewer has open: a mark of it, with its figure. */
const targetKey = (target: ViewerTarget) => [target.path, target.citationId, target.marker ?? "", target.figure ?? ""].join("\u0000");

const headerTitle = (view: CitationView | undefined, citation: Citation | undefined) => {
  if (view?._tag === "Document") return view.title;
  if (view?._tag === "Calc") return `Calculation ${view.calc.id}`;
  return citation ? sourceLabel(citation).title : "…";
};

function StatePill({ health }: { health: CitationHealth }) {
  return (
    <span className="shrink-0 rounded-full border px-2 py-px text-[11.5px]" data-state={health.state} data-pill>
      {healthLabel(health)}
    </span>
  );
}

function SourceStrip({ view, citation }: { view: Extract<CitationView, { _tag: "Document" }>; citation: Citation | undefined }) {
  const origin = originLabel(view.origin) ?? citation?.fields["origin"]?.replace(/_/g, " ");
  return (
    <p className="flex shrink-0 flex-wrap gap-x-4 gap-y-0.5 border-b border-line px-4 py-1.5 text-[11.5px] text-muted">
      <span>
        Provider <span className="text-fg">{view.provider}</span>
      </span>
      {origin && (
        <span>
          Origin <span className="text-fg">{origin}</span>
        </span>
      )}
      {view.asOf && (
        <span>
          As of <span className="text-fg">{formatDay(view.asOf)}</span>
        </span>
      )}
      {citation?.health?.checkedAt && (
        <span>
          Checked <span className="text-fg">{formatTime(citation.health.checkedAt)}</span>
        </span>
      )}
    </p>
  );
}

function ViewBody({
  view,
  citation,
  fix,
  target,
  onOpen,
  dossierId,
  calcFiles,
  citing,
  newNote,
}: {
  view: CitationView;
  citation: Citation | undefined;
  fix: CitationFix;
  target: ViewerTarget;
  onOpen: (target: ViewerTarget) => void;
  dossierId: string;
  calcFiles: ReadonlyMap<string, CalcFixes>;
  citing: CitePassage | undefined;
  newNote: NewNoteFromPassage;
}) {
  const health = citation?.health;
  // A banner for any health but verified or still checking: flagged, or couldn't be checked. A fixed
  // citation keeps its banner, saying so, while it's checked again.
  const healthToSay = health !== undefined && health.state !== "verified" && health.state !== "checking";
  const banner = (healthToSay || fix.state.step !== "idle") && <Banner health={health} fix={fix} />;
  switch (view._tag) {
    case "Document":
      return (
        <>
          {banner}
          {/* Its own for each citation opened: a read kept from before mustn't keep the last one's card. */}
          <DocumentText key={targetKey(target)} view={view} citing={citing} newNote={newNote} />
        </>
      );
    case "Calc":
      return (
        <>
          {banner}
          <CalcBody calc={view.calc} fixes={calcFiles.get(view.calc.path)} from={reachedFrom(target)} onOpen={onOpen} dossierId={dossierId} />
        </>
      );
    case "Unavailable":
      return (
        <div className="px-5 py-5 text-[13px]">
          {banner}
          <p className="mb-4">{view.message}</p>
          {view.url && (
            <p className="mb-4">
              <a href={view.url} target="_blank" rel="noreferrer noopener" className="text-accent underline decoration-accent/40">
                {view.url}
              </a>
            </p>
          )}
          <h3 className="mb-1.5 text-[11px] uppercase tracking-wide text-muted">Source block</h3>
          <SourceBlock citation={view.citation} />
        </div>
      );
    case "Analyst":
      return (
        <div className="px-5 py-5 text-[13px]">
          <p className="mb-4 text-analyst">
            {view.citation.kind === "note" ? "Your own note: it cites judgement, not a document." : "Your own statement: it cites judgement, not a document."}
          </p>
          {view.citation.kind === "note" && view.notePath === undefined && (
            <p className="mb-4 text-muted">Another note has had this name since, so which one it cites can't be told.</p>
          )}
          {/* Its path starts at the research folder. */}
          {view.notePath !== undefined && isNotePath(placeOf(view.notePath).path) && isOwn(placeOf(view.notePath)) && (
            <p className="mb-4">
              <a
                href={notePath(ANALYST_NOTES, view.notePath)}
                onClick={(event) => {
                  event.preventDefault();
                  navigate(notePath(ANALYST_NOTES, view.notePath!));
                }}
                className="text-fg underline decoration-line underline-offset-2"
              >
                Open {view.notePath}
              </a>
            </p>
          )}
          <SourceBlock citation={view.citation} />
        </div>
      );
  }
}

function DocumentText({ view, citing, newNote }: { view: Extract<CitationView, { _tag: "Document" }>; citing: CitePassage | undefined; newNote: NewNoteFromPassage }) {
  const documentText = useRef<HTMLDivElement>(null);
  const translated = view.pages.some((p) => p.translation !== undefined) || view.found?.translation !== undefined;
  const [show, setShow] = useState<"both" | "original" | "translation">("both");
  const original = languageName(view.language) ?? "Original";
  const into = languageName(view.translationOrigin?.toLanguage) ?? "Translation";
  const columns = translated ? show : "original";
  return (
    <div ref={documentText} className="relative px-6 pb-16">
      <CitePassageCard container={documentText} citing={citing} newNote={newNote} />
      {translated && (
        <div className="sticky top-0 z-10 -mx-6 mb-2 flex justify-end gap-1 bg-bg px-6 py-2 text-[11.5px]">
          {(
            [
              ["both", "Side by side"],
              ["original", original],
              ["translation", into],
            ] as const
          ).map(([value, label]) => (
            <button key={value} type="button" onClick={() => setShow(value)} className="viewer-toggle" data-on={show === value}>
              {label}
            </button>
          ))}
        </div>
      )}
      {view.pages.map((page, i) => (
        <PageBlock
          key={`p${page.page ?? i}`}
          page={page}
          kind="cited"
          columns={columns}
          labels={[`${original} · original, as filed`, translationLabel(view, into)]}
        />
      ))}
      {view.found && (
        <>
          <p className="my-6 select-none text-center font-mono text-[11px] text-to-check">··· {foundDivider(view.found)} ···</p>
          <PageBlock page={view.found} kind="found" columns={columns} labels={[`${original} · original, as filed`, translationLabel(view, into)]} />
        </>
      )}
    </div>
  );
}

const translationLabel = (view: Extract<CitationView, { _tag: "Document" }>, into: string) =>
  `${into} · ${view.translationOrigin?.method ? `translation, ${view.translationOrigin.method}` : "translation"}`;

export function PageBlock({
  page,
  kind,
  columns,
  labels,
}: {
  page: DocumentPage;
  kind: "cited" | "found";
  columns: "both" | "original" | "translation";
  labels: [string, string];
}) {
  const both = columns === "both" && page.translation !== undefined;
  // Which column, and the provider's page or pages (or, without one, where the text starts in the document, or
  // where it was read), a selection is in: Cite this passage quotes only the original.
  const selectionAttributes = {
    "data-page": page.page ?? "",
    "data-page-end": page.pageEnd ?? "",
    "data-start": page.start ?? "",
    "data-at": page.at !== undefined ? JSON.stringify(page.at) : "",
  };
  const original = (
    <div data-column="original" {...selectionAttributes}>
      <Blocks text={page.text} highlights={page.highlights} />
    </div>
  );
  const translation =
    page.translation !== undefined ? (
      <div data-column="translation" {...selectionAttributes}>
        <Blocks text={page.translation} highlights={page.translationHighlights ?? []} />
      </div>
    ) : undefined;
  return (
    <div className="mt-5">
      {/* Labels aren't the document's text: a selection running onto the next page leaves them out. */}
      <p className="mb-2 select-none border-b border-dashed border-line pb-1 font-mono text-[11px] text-muted">{passageLabel(page, kind)}</p>
      {both ? (
        <div className="grid grid-cols-2 gap-6">
          <div>
            <p className="mb-2 select-none text-[10.5px] uppercase tracking-wide text-muted">{labels[0]}</p>
            {original}
          </div>
          <div>
            <p className="mb-2 select-none text-[10.5px] uppercase tracking-wide text-muted">{labels[1]}</p>
            {translation}
          </div>
        </div>
      ) : columns === "translation" && translation !== undefined ? (
        translation
      ) : (
        original
      )}
    </div>
  );
}

function Blocks({ text, highlights }: { text: string; highlights: ReadonlyArray<string> }) {
  const blocks = documentBlocks(text);
  if (blocks.length === 0) return <p className="text-muted">This page has no text.</p>;
  return (
    <div className="doc-text">
      {blocks.map((block, i) =>
        block.kind === "table" ? (
          <div key={i} className="my-3 overflow-x-auto">
            <table className="doc-table">
              <tbody>
                {block.rows.map((row, r) => (
                  <tr key={r}>
                    {row.map((cell, c) => {
                      const runs = highlightRuns(cell, highlights);
                      return (
                        <td key={c} className={runs.some((run) => run.hit) ? "doc-cell-hit" : undefined}>
                          <Runs runs={runs} />
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : block.kind === "heading" ? (
          <p key={i} className="doc-heading">
            <Runs runs={highlightRuns(block.text, highlights)} />
          </p>
        ) : (
          <p key={i} className="doc-line">
            <Runs runs={highlightRuns(block.text, highlights)} />
          </p>
        ),
      )}
    </div>
  );
}

function Runs({ runs }: { runs: ReadonlyArray<{ text: string; hit: boolean }> }) {
  return (
    <>
      {runs.map((run, i) =>
        run.hit ? (
          <mark key={i} className="doc-hit">
            {run.text}
          </mark>
        ) : (
          <span key={i}>{run.text}</span>
        ),
      )}
    </>
  );
}

function CalcBody({
  calc,
  fixes,
  from,
  onOpen,
  dossierId,
}: {
  calc: CalcView;
  /** What the analyst fixed in its calc file. */
  fixes: CalcFixes | undefined;
  /** The note's mark its citations are reached from. */
  from: Pick<ViewerTarget, "from" | "fromMarker">;
  onOpen: (target: ViewerTarget) => void;
  dossierId: string;
}) {
  return (
    <div className="px-6 py-5 text-[13px]">
      <p className="font-read text-[16px] leading-snug">{calc.what}</p>
      <p className="mt-3 font-mono text-[13px]">
        {calc.id} = {calc.formula}
      </p>
      <p className="mt-1 text-[15px] font-semibold tabular-nums">
        {calc.result} <span className="font-normal text-muted">{calc.unit}</span>
      </p>
      <h3 className="mt-6 mb-2 text-[11px] uppercase tracking-wide text-muted">Rests on</h3>
      <table className="w-full text-[12.5px]">
        <tbody>
          {calc.inputs.map((input) => (
            <tr key={input.id} className="border-t border-line align-top">
              <td className="py-2 pr-3 font-mono">{input.id}</td>
              <td className="py-2 pr-3">
                {input.label}
                {input.period && <span className="block text-[11.5px] text-muted">{input.period}</span>}
                {input.formula && <span className="block font-mono text-[11.5px] text-muted">= {input.formula}</span>}
              </td>
              <td className="py-2 pr-3 text-right tabular-nums whitespace-nowrap">
                {input.value} <span className="text-muted">{input.unit}</span>
              </td>
              <td className="py-2">
                {input.kind === "calc" ? (
                  <button type="button" className="viewer-link" onClick={() => onOpen({ path: calc.path, citationId: `#${input.id}`, ...from })}>
                    Open {input.id}
                  </button>
                ) : input.assumption ? (
                  <span className="text-analyst">assumption</span>
                ) : input.sources.length === 0 ? (
                  <span className="text-broken">no source</span>
                ) : (
                  input.sources.map((source) => (
                    <button
                      key={source.id}
                      type="button"
                      className="viewer-link block text-left"
                      data-fixed={fixes?.sources.get(input.id)?.has(source.id) || undefined}
                      title={fixes?.sources.get(input.id)?.has(source.id) ? "Its source is your change" : undefined}
                      onClick={() => onOpen({ path: calc.path, citationId: source.id, figure: input.value, ...from })}
                    >
                      {source.title}
                    </button>
                  ))
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="mt-6 text-[12px]">
        <a
          href={notePath(dossierId, calc.path)}
          title={calc.path}
          onClick={(event) => {
            event.preventDefault();
            navigate(notePath(dossierId, calc.path));
          }}
          className="text-muted underline decoration-line underline-offset-2 hover:text-fg"
        >
          Open calc file
        </a>
      </p>
    </div>
  );
}

function SourceBlock({ citation }: { citation: Citation }) {
  const entries = Object.entries(citation.fields);
  if (entries.length === 0) return <p className="text-muted">No source block.</p>;
  return (
    <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-[12px]">
      {entries.map(([key, value]) => (
        <div key={key} className="contents">
          <dt className="text-muted">{key}</dt>
          <dd className="min-w-0 break-words">{value}</dd>
        </div>
      ))}
    </dl>
  );
}
