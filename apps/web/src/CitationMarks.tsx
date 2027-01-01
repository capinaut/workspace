import { useMemo } from "react";
import { type Components } from "react-markdown";
import { healthText, type MarkInText, sourceLabel } from "@capinaut/client-runtime";
import type { Citation, HealthCounts } from "@capinaut/contracts";
import { health as healthTokens } from "@capinaut/tokens";
import { Kbd } from "./components/Kbd.tsx";
import type { Marks, Reading } from "./reading.ts";
import { scrollToSection } from "./selection-actions.ts";

/**
 * How react-markdown draws a file's prose: its marks open their sources, a
 * "(section N)" scrolls to its heading, links open outside, and the footnote
 * definitions are left out (the margin lists them). `numbered`: the marks say
 * the Host's numbers, where fields before the prose have some of them. `from`:
 * only the prose from there on is drawn, so its marks are counted from there.
 */
export const useProse = ({ file, marks }: Reading, { numbered = false, from = 0 }: { readonly numbered?: boolean; readonly from?: number } = {}): Components => {
  const citations = useMemo(() => new Map(file.citations.map((c) => [c.id.toLowerCase(), c])), [file.citations]);
  return useMemo<Components>(
    () => ({
      a: ({ node: _node, href, children, ...props }) => {
        const record = props as Record<string, unknown>;
        if (record["data-footnote-ref"] !== undefined || record["dataFootnoteRef"] !== undefined) {
          const id = decodeURIComponent((href ?? "").replace(/^#user-content-fn-/, "")).toLowerCase();
          const citation = citations.get(id);
          const before = from === 0 ? 0 : marks.order.filter((m) => m.citation === citation && m.ordinal >= 0 && m.at < from).length;
          const ordinal = before + referenceOrdinal(String(record["id"] ?? ""), id);
          const mark = marks.order.find((m) => m.citation === citation && m.ordinal === ordinal);
          return <CitationMark marks={marks} citation={citation} mark={mark} label={numbered && citation ? String(citation.number) : String(children)} />;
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
                scrollToSection(event.currentTarget.closest(".note-body"), String(section));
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
    [citations, marks, numbered, from],
  );
};

/** Which reference to footnote `id` a rendered mark is, from 0: the n-th is `user-content-fnref-<id>-<n>`, the first unsuffixed. */
const referenceOrdinal = (elementId: string, id: string) => {
  const suffix = /-(\d+)$/.exec(elementId.slice(`user-content-fnref-${id}`.length));
  return suffix ? Number(suffix[1]) - 1 : 0;
};

/** A citation's mark: its number, `?` or `✗` when it's flagged, the purple dot when its source is the analyst's. It opens the source. */
export function CitationMark({
  marks,
  citation: cited,
  mark,
  label,
}: {
  marks: Marks;
  /** Undefined for a mark with no footnote. */
  citation: Citation | undefined;
  mark: MarkInText | undefined;
  label: string;
}) {
  const { openMarker, openSource, currentMark, fixedMarks } = marks;
  const citation = cited && mark?.health ? { ...cited, health: mark.health } : cited;
  const active = mark !== undefined && mark === currentMark;
  const fixed = mark !== undefined && fixedMarks.has(mark.at);
  const source = citation === undefined ? undefined : sourceLabel(citation);
  const state = citation === undefined ? "broken" : (citation.health?.state ?? (citation.kind === "note" || citation.kind === "analyst" ? "analyst" : "none"));
  const symbol = state === "toCheck" ? healthTokens.toCheck.symbol : state === "broken" ? healthTokens.broken.symbol : "";
  return (
    <button
      type="button"
      onClick={() => (mark ? openMarker(mark) : cited && openSource(cited.id))}
      data-cite={citation?.id}
      data-at={mark?.at}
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

/** Shown when something is flagged: a segment bar and Review flagged. */
export function HealthStrip({ counts, text, onReview }: { counts: HealthCounts; text: string; onReview: () => void }) {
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
