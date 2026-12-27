import { useEffect, useRef, useState } from "react";
import { CANDIDATE_SOURCE, originLabel, searchProblemLine, type SearchTarget } from "@capinaut/client-runtime";
import type { CandidateSource, CandidateSources as Found, PassageView } from "@capinaut/contracts";
import { Kbd } from "./components/Kbd.tsx";
import { useConnection } from "./connection.tsx";
import { formatDay } from "./format.ts";
import { PageBlock } from "./Viewer.tsx";

/**
 * Navigate to source on text no citation vouches for
 * (docs/ui/notes-and-citations.md#navigate-to-source, step 3): the
 * company's documents searched, the top match opened at its passage and the
 * others listed above it. Every match is a candidate source: found by
 * search, not checked, never a citation.
 */
export interface CandidateSourcesProps {
  readonly dossierId: string;
  readonly notePath: string;
  readonly target: SearchTarget;
  /** What is searched for: the selection's words. Undefined when it has none (the note changed since). */
  readonly query: string | undefined;
  /** What to say when every provider searched and none found anything: whose text it is, from the note's authorship. */
  readonly nothingFound: string | undefined;
  readonly mode: "beside" | "page";
  readonly onBeside: (() => void) | undefined;
  readonly onPage: () => void;
  /** Opens another match, by its place in the results. */
  readonly onOpen: (index: number) => void;
  /** ← Back to what the panel held before (browser Back). Undefined when it replaced nothing in the app. */
  readonly onBack: (() => void) | undefined;
  readonly onClose: () => void;
  /** Ask a side question about the selection, offered when nothing is found; else why it can't be asked. */
  readonly onAsk: (() => void) | string;
}

// Kept for the page's life: going back to a search, or to a match, costs no more credits or reads.
const searches = new Map<string, Found>();
const passages = new Map<string, PassageView>();

const useCandidateSearch = (dossierId: string, path: string, query: string | undefined) => {
  const connection = useConnection();
  const key = [dossierId, path, query ?? ""].join("\u0000");
  const [state, setState] = useState<{ key: string; found?: Found; error?: string }>({ key });
  useEffect(() => {
    if (query === undefined) return;
    let current = true;
    const cached = searches.get(key);
    if (cached !== undefined) {
      setState({ key, found: cached });
      return;
    }
    setState({ key });
    void connection.searchDocuments({ dossierId, path, query }).then((result) => {
      if (!current) return;
      if (result.ok) {
        // A provider that failed may answer the next time: don't keep that.
        if (result.value.problems.length === 0) searches.set(key, result.value);
        setState({ key, found: result.value });
      } else {
        setState({
          key,
          error:
            result.error._tag === "Disconnected"
              ? "Not connected to the Host."
              : result.error._tag === "DataProvidersNotSetUp"
                ? "The Host has no Data Providers set up, so there are no documents to search."
                : "This note isn’t on the Host any more.",
        });
      }
    });
    return () => {
      current = false;
    };
  }, [connection, key, dossierId, path, query]);
  return state.key === key ? state : { key };
};

const usePassage = (candidate: CandidateSource | undefined) => {
  const connection = useConnection();
  const key = candidate === undefined ? "" : [candidate.documentId, JSON.stringify(candidate.locator), candidate.passage].join("\u0000");
  const [state, setState] = useState<{ key: string; view?: PassageView; error?: string }>({ key });
  useEffect(() => {
    if (candidate === undefined) return;
    let current = true;
    const cached = passages.get(key);
    if (cached !== undefined) {
      setState({ key, view: cached });
      return;
    }
    setState({ key });
    void connection.readPassage({ documentId: candidate.documentId, locator: candidate.locator, passage: candidate.passage }).then((result) => {
      if (!current) return;
      if (result.ok) {
        if (!(result.value._tag === "Unavailable" && result.value.reason === "unreachable")) passages.set(key, result.value);
        setState({ key, view: result.value });
      } else {
        setState({ key, error: result.error._tag === "Disconnected" ? "Not connected to the Host." : "The Host has no Data Providers set up." });
      }
    });
    return () => {
      current = false;
    };
  }, [connection, key, candidate]);
  return state.key === key ? state : { key };
};

export function CandidateSources(props: CandidateSourcesProps) {
  const { target, mode } = props;
  const { found, error } = useCandidateSearch(props.dossierId, props.notePath, props.query);
  const candidates = found?.candidates ?? [];
  const openIndex = Math.min(target.open, Math.max(0, candidates.length - 1));
  const candidate = candidates[openIndex];
  const passage = usePassage(candidate);
  const view = passage.view;

  const body = useRef<HTMLDivElement>(null);
  useEffect(() => {
    body.current?.querySelector(".doc-hit")?.scrollIntoView({ block: "center" });
  }, [view]);

  return (
    <section className="flex h-full min-w-0 flex-col bg-bg" aria-label="Candidate sources">
      <header className="shrink-0 border-b border-line px-3 pt-2 pb-2 text-[12.5px]">
        <div className="flex flex-wrap items-center gap-2">
          {mode === "page" && props.onBeside !== undefined && (
            <button type="button" onClick={props.onBeside} className="viewer-button">
              ⇤ Show the note beside it
            </button>
          )}
          {props.onBack !== undefined && (
            <button type="button" className="viewer-button" onClick={props.onBack} title="Back (browser Back)">
              ← Back
            </button>
          )}
          <span className="flex-1" />
          <span className="shrink-0 rounded-full border border-to-check px-2 py-px text-[11.5px] text-to-check">Candidate source</span>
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
        <p className="mt-1.5 line-clamp-2 leading-snug" title={candidate?.title}>
          <span className="font-semibold">{candidate?.title ?? "Candidate sources"}</span>
          {candidate && <span className="text-muted"> · {candidate.where}</span>}
        </p>
        <p className="mt-1 text-[11.5px] text-to-check">{CANDIDATE_SOURCE}</p>
        {target.part === "uncited" && <p className="mt-0.5 text-[11.5px] text-muted">Searched for the uncited part of the selection.</p>}
      </header>
      {found !== undefined && found.problems.length > 0 && (
        <ul className="shrink-0 border-b border-line px-4 py-1.5 text-[11.5px] text-muted" aria-label="Providers that couldn't search">
          {found.problems.map((problem) => (
            <li key={problem.provider}>{searchProblemLine(problem, new Date())}</li>
          ))}
        </ul>
      )}
      {candidates.length > 1 && <Matches candidates={candidates} open={openIndex} onOpen={props.onOpen} />}
      {view?._tag === "Document" && <Strip view={view} />}
      <div ref={body} className="min-w-0 flex-1 overflow-auto">
        {props.query === undefined ? (
          <p className="px-5 py-6 text-muted">Nothing in the selection to search for.</p>
        ) : error !== undefined ? (
          <p className="px-5 py-6 text-muted">{error}</p>
        ) : found === undefined ? (
          <p className="px-5 py-6 text-muted">Searching the company’s documents for “{props.query}”…</p>
        ) : candidate === undefined ? (
          <NothingFound
            onAsk={props.onAsk}
            line={
              found.problems.length > 0
                ? "No document found by the providers that could search."
                : (props.nothingFound ?? "No document found that discusses this.")
            }
          />
        ) : passage.error !== undefined ? (
          <p className="px-5 py-6 text-muted">{passage.error}</p>
        ) : view === undefined ? (
          <p className="px-5 py-6 text-muted">Reading the passage…</p>
        ) : view._tag === "Unavailable" ? (
          <div className="px-5 py-5 text-[13px]">
            <p className="mb-4">{view.message}</p>
            <h3 className="mb-1.5 text-[11px] uppercase tracking-wide text-muted">The passage the search found</h3>
            <p className="border-l-2 border-to-check pl-2.5 font-read text-[14.5px] leading-snug">{candidate.passage}</p>
          </div>
        ) : (
          <div className="px-6 pb-16">
            {view.pages.map((page, i) => (
              <PageBlock key={`p${page.page ?? i}`} page={page} kind="found" columns="original" labels={["Original", "Translation"]} />
            ))}
          </div>
        )}
      </div>
    </section>
  );
}

/** The search found nothing: whose text it is, and Ask a side question about it. */
function NothingFound({ line, onAsk }: { line: string; onAsk: (() => void) | string }) {
  return (
    <div className="px-5 py-6 text-[13px]">
      <p className="mb-3">{line}</p>
      <button
        type="button"
        disabled={typeof onAsk === "string"}
        title={typeof onAsk === "string" ? onAsk : undefined}
        onClick={typeof onAsk === "string" ? undefined : onAsk}
        className="viewer-button disabled:cursor-default disabled:text-muted"
      >
        Ask a side question
      </button>
    </div>
  );
}

/** The search's matches, the open one marked: each a candidate source, none checked. */
function Matches({ candidates, open, onOpen }: { candidates: ReadonlyArray<CandidateSource>; open: number; onOpen: (index: number) => void }) {
  return (
    <nav className="max-h-56 shrink-0 overflow-auto border-b border-line px-3 py-2 text-[12.5px]" aria-label="Candidate sources found">
      <h3 className="mb-1 text-[11px] uppercase tracking-wide text-muted">Found by search · {candidates.length} candidate sources</h3>
      <ol className="space-y-1">
        {candidates.map((candidate, i) => (
          <li key={`${candidate.documentId}\u0000${JSON.stringify(candidate.locator)}\u0000${i}`}>
            <button
              type="button"
              aria-current={i === open || undefined}
              onClick={i === open ? undefined : () => onOpen(i)}
              className={`block w-full border-l-2 pl-2 text-left leading-snug ${i === open ? "border-to-check" : "border-transparent hover:bg-panel"}`}
            >
              <span className="flex gap-2">
                <span className="min-w-0 truncate font-semibold">{candidate.title}</span>
                <span className="shrink-0 text-muted">{candidate.where}</span>
                {candidate.citedInNote && <span className="shrink-0 text-muted">· cited in this note</span>}
              </span>
              <span className="line-clamp-2 text-muted">{candidate.passage}</span>
            </button>
          </li>
        ))}
      </ol>
    </nav>
  );
}

function Strip({ view }: { view: Extract<PassageView, { _tag: "Document" }> }) {
  const origin = originLabel(view.origin);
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
      <span>Not checked</span>
    </p>
  );
}
