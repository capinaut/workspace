import { useEffect, useMemo, useRef, useState } from "react";
import { candidateNote, candidatesProblem, rankedBy, searchCandidates } from "@capinaut/client-runtime";
import type { CiteCandidate, CiteCandidates, CiteCandidatesPayload, CitePick } from "@capinaut/contracts";
import { health } from "@capinaut/tokens";
import { Kbd } from "./components/Kbd.tsx";
import { useConnection } from "./connection.tsx";

// The cite picker (docs/ui/slice-2.md#6-the-cite-picker), in the editor and in
// the flagged banner: only what's recorded, ranked by a figure (the Host's
// order), searchable, with My own statement last. ↑ ↓ move, ⏎ picks, Esc closes.

/** How many candidates show at once: search narrows the rest. */
const SHOWN = 60;

const GROUP: Record<CiteCandidate["group"], string> = { source: "Source", calc: "Calc", note: "Note" };

type Loaded = { readonly kind: "loading" } | { readonly kind: "failed"; readonly message: string } | { readonly kind: "loaded"; readonly found: CiteCandidates };

type CitePickerProps = Parameters<typeof CitePicker>[0];
/** The picker over what's being written; a click beside it closes it. */
export function CiteOver(props: CitePickerProps) {
  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center bg-black/20 px-4 pt-[14vh]" onMouseDown={props.onClose}>
      <div className="w-full max-w-xl shadow-2xl" onMouseDown={(e) => e.stopPropagation()}>
        <CitePicker {...props} />
      </div>
    </div>
  );
}

export function CitePicker(props: {
  readonly ask: CiteCandidatesPayload;
  readonly onPick: (pick: CitePick) => void;
  readonly onClose: () => void;
  /** Why the last pick didn't go through. */
  readonly problem?: string | undefined;
  /** A pick is on its way: the list waits. */
  readonly busy?: boolean;
}) {
  const connection = useConnection();
  const { dossierId, path, before, fixing } = props.ask;
  const citationId = fixing?.citationId;
  const marker = fixing?.marker;
  const [loaded, setLoaded] = useState<Loaded>({ kind: "loading" });
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState(0);
  const input = useRef<HTMLInputElement>(null);

  useEffect(() => {
    let current = true;
    setLoaded({ kind: "loading" });
    connection
      .citeCandidates({ dossierId, ...(path !== undefined ? { path } : {}), ...(before !== undefined ? { before } : {}), ...(citationId !== undefined ? { fixing: { citationId, marker } } : {}) })
      .then(
        (result) => {
          if (!current) return;
          setLoaded(result.ok ? { kind: "loaded", found: result.value } : { kind: "failed", message: candidatesProblem(result.error) });
        },
        () => current && setLoaded({ kind: "failed", message: candidatesProblem({ _tag: "Defect" }) }),
      );
    return () => {
      current = false;
    };
  }, [connection, dossierId, path, before, citationId, marker]);

  useEffect(() => input.current?.focus(), []);

  const found = loaded.kind === "loaded" ? loaded.found : undefined;
  const hits = useMemo(() => (found === undefined ? [] : searchCandidates(found.candidates, query)), [found, query]);
  const shown = hits.slice(0, SHOWN);
  // My own statement is always offered, last.
  const options: ReadonlyArray<CitePick> = found === undefined ? [] : [...shown.map((c) => c.pick), { _tag: "OwnStatement" }];
  const active = Math.min(selected, Math.max(options.length - 1, 0));

  const pick = (p: CitePick | undefined) => {
    if (p !== undefined && props.busy !== true) props.onPick(p);
  };
  const onKeyDown = (event: React.KeyboardEvent) => {
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      props.onClose();
    } else if (event.key === "ArrowDown") {
      event.preventDefault();
      setSelected(Math.min(active + 1, options.length - 1));
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      setSelected(Math.max(active - 1, 0));
    } else if (event.key === "Enter") {
      event.preventDefault();
      event.stopPropagation();
      pick(options[active]);
    }
  };

  const ranking = rankedBy(found?.figures ?? []);
  return (
    <div className="rounded border border-line bg-bg text-[12.5px]" onKeyDown={onKeyDown} role="dialog" aria-label="Cite picker">
      <div className="flex items-center gap-2 border-b border-line px-2">
        <input
          ref={input}
          value={query}
          onChange={(event) => {
            setQuery(event.target.value);
            setSelected(0);
          }}
          placeholder={found ? `Search ${found.candidates.length} recorded sources, calcs and notes` : "Search recorded sources, calcs and notes"}
          className="h-9 flex-1 bg-transparent outline-none placeholder:text-muted"
          aria-label="Search sources"
        />
        <Kbd>Esc</Kbd>
      </div>
      {ranking !== undefined && <p className="border-b border-line px-2 py-1 text-[11.5px] text-muted">{ranking}</p>}
      <div className="max-h-72 overflow-auto py-1" aria-busy={loaded.kind === "loading" || props.busy === true}>
        {loaded.kind === "loading" && <p className="px-2 py-1 text-muted">Checking the Dossier’s sources for the figure…</p>}
        {loaded.kind === "failed" && <p className="px-2 py-1 text-broken">{loaded.message}</p>}
        {found !== undefined && hits.length === 0 && <p className="px-2 py-1 text-muted">Nothing recorded matches “{query.trim()}”.</p>}
        {shown.map((candidate, index) => (
          <Row key={index} candidate={candidate} active={index === active} onHover={() => setSelected(index)} onPick={() => pick(candidate.pick)} />
        ))}
        {hits.length > SHOWN && <p className="px-2 py-1 text-[11.5px] text-muted">{hits.length - SHOWN} more: search to narrow them.</p>}
        {found !== undefined && (
          <button
            type="button"
            onMouseMove={() => setSelected(shown.length)}
            onClick={() => pick({ _tag: "OwnStatement" })}
            aria-selected={active === shown.length}
            className={`mt-1 flex w-full items-baseline gap-2 border-t border-line px-2 py-1.5 text-left ${active === shown.length ? "bg-selected" : ""}`}
          >
            <span className="text-analyst">✎ My own statement</span>
            <span className="truncate text-[11.5px] text-muted">
              analyst={found.ownStatement.analyst}; as_of={found.ownStatement.asOf} · optional, not counted in health
            </span>
          </button>
        )}
      </div>
      {props.problem !== undefined && <p className="border-t border-line px-2 py-1 text-broken">{props.problem}</p>}
      <div className="flex items-center gap-3 border-t border-line px-2 py-1 text-[11.5px] text-muted">
        <span>
          <Kbd>↑</Kbd> <Kbd>↓</Kbd> to move
        </span>
        <span>
          <Kbd>⏎</Kbd> to cite it
        </span>
        <span>Only what’s recorded is offered.</span>
      </div>
    </div>
  );
}

function Row({ candidate, active, onHover, onPick }: { candidate: CiteCandidate; active: boolean; onHover: () => void; onPick: () => void }) {
  const note = candidateNote(candidate);
  return (
    <button
      type="button"
      onMouseMove={onHover}
      onClick={onPick}
      aria-selected={active}
      className={`flex w-full items-baseline gap-2 px-2 py-1 text-left ${active ? "bg-selected" : ""}`}
    >
      <span className="w-12 shrink-0 text-[11px] text-muted">{GROUP[candidate.group]}</span>
      <span className="min-w-0 flex-1">
        <span className="block truncate">
          {candidate.title}
          {/* Containing the figure isn't a health; verified is, in its fixed grey with its symbol (docs/ui/design-direction.md). */}
          {candidate.contains.length > 0 ? (
            <span className="text-accent"> · {note}</span>
          ) : (
            note !== "" && (
              <span className="text-verified">
                {" "}
                · {health.verified.symbol} {note}
              </span>
            )
          )}
        </span>
        <span className="block truncate text-[11.5px] text-muted">{candidate.detail}</span>
      </span>
    </button>
  );
}
