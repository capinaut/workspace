import { useMemo } from "react";
import { compareTheses, type CompareItem, type ComparePart, type CompareSpan, verdictWord } from "@capinaut/client-runtime";
import type { ThesisDocument } from "@capinaut/contracts";
import { Kbd } from "./components/Kbd.tsx";
import { useWatch } from "./connection.tsx";
import { formatTime } from "./format.ts";
import { overlayOpen, useKey } from "./keys.ts";
import { BesideDraft } from "./Redraft.tsx";
import { navigate, notePath } from "./router.ts";
import { LABEL, SMALL } from "./ThesisParts.tsx";

/**
 * Compare (docs/ui/slice-3.md#4-answer-the-agent-and-redraft): the analyst's draft on one side and the agent's proposal
 * on the other, with only what differs, by field and section.
 */
export function Compare({ proposal, draftPath }: { proposal: ThesisDocument; draftPath: string }) {
  const { dossierId, path } = proposal;
  const draft = useWatch((c) => c.watchThesis(dossierId, draftPath), `thesis/${dossierId}/${draftPath}`).state.value?.document;
  const groups = useMemo(() => (draft === undefined ? undefined : compareTheses(draft, proposal)), [draft, proposal]);
  const back = notePath(dossierId, draftPath);
  useKey("Escape", () => !overlayOpen() && navigate(back));
  if (draft === undefined || groups === undefined) return <p className="px-8 py-6 text-muted">Opening your draft…</p>;
  const differing = groups.reduce((n, g) => n + g.items.length, 0);
  const { mandate, verdict } = proposal.thesis;
  return (
    <div className="@container h-full overflow-auto">
      <article className="mx-auto max-w-6xl px-8 pt-5 pb-24">
        <div className={SMALL}>
          <div className="mb-4 flex flex-wrap items-baseline gap-x-3">
            <h2 className="text-[16px] font-semibold">Your draft and the agent’s proposal</h2>
            <span className="text-muted">
              {mandate && `For ${mandate.name} · `}
              {differing === 0 ? "nothing differs" : `${differing} ${differing === 1 ? "item differs" : "items differ"}`}
            </span>
            <button type="button" onClick={() => navigate(back)} className="ml-auto flex h-6 items-center gap-2 rounded border border-line bg-bg px-2 text-[12.5px] hover:bg-selected">
              Back to my draft <Kbd>Esc</Kbd>
            </button>
          </div>
          <BesideDraft dossierId={dossierId} proposal={path} draft={draftPath} comparing dismissed={back}>
            {verdict ? `The agent proposes ${verdictWord(verdict)}` : "The agent’s proposal"} <span className="text-muted">· {formatTime(proposal.updatedAt)}</span>. Neither changes until you pick.
          </BesideDraft>
        </div>
        {differing === 0 ? (
          <p className={`${SMALL} text-muted`}>They say the same, from the same sources. Your answers are only in your draft; they stay whichever you pick.</p>
        ) : (
          <>
            <div className={`${SMALL} sticky top-0 z-10 hidden grid-cols-2 gap-x-8 border-b border-line bg-bg py-2 font-semibold @3xl:grid`}>
              <span className="text-analyst">Your draft</span>
              <span className="text-accent">The agent’s proposal</span>
            </div>
            {groups.map((group) => (
              <section key={group.name} aria-label={group.name} className="pt-6">
                <h3 className={LABEL}>{group.name}</h3>
                {group.items.map((item) => (
                  <Item key={item.key} item={item} />
                ))}
              </section>
            ))}
          </>
        )}
      </article>
    </div>
  );
}

const ONLY = { mine: "only in your draft", theirs: "only in the agent’s proposal" };

function Item({ item }: { item: CompareItem }) {
  return (
    <div className="border-b border-line py-4 last:border-b-0">
      <h4 className={`${SMALL} font-semibold`}>
        {item.name}
        {item.only && <span className="font-normal text-muted"> · {ONLY[item.only]}</span>}
      </h4>
      {item.parts.map((part, i) => (
        <Part key={i} part={part} only={item.only !== undefined} />
      ))}
    </div>
  );
}

function Part({ part, only }: { part: ComparePart; only: boolean }) {
  if (part._tag === "Same") {
    return <p className={`${SMALL} my-2.5 text-center text-[12px] text-muted`}>{part.paragraphs === 1 ? "1 paragraph the same" : `${part.paragraphs} paragraphs the same`}</p>;
  }
  if (part._tag === "Sources") {
    return (
      <div className={`${SMALL} mt-2`}>
        <p className="text-[12px] text-muted">
          {part.name}
          {part.same > 0 && ` · ${part.same} the same`}
        </p>
        <div className="grid gap-x-8 gap-y-2 @3xl:grid-cols-2">
          <Sources whose="Your draft" titles={part.mine} more={part.same > 0} mine />
          <Sources whose="The agent’s proposal" titles={part.theirs} more={part.same > 0} />
        </div>
      </div>
    );
  }
  return (
    <div className="mt-2">
      {part.name && <p className={`${SMALL} text-[12px] text-muted`}>{part.name}</p>}
      <div className="grid gap-x-8 gap-y-2 font-read text-[16.5px] leading-[1.5] @3xl:grid-cols-2">
        <Side whose="Your draft" spans={part.mine} tone="bg-analyst/15" mine only={only} />
        <Side whose="The agent’s proposal" spans={part.theirs} tone="bg-accent/15" only={only} />
      </div>
    </div>
  );
}

/** One side's own sources, one a line; those both cite are only counted. */
function Sources({ whose, titles, more, mine = false }: { whose: string; titles: ReadonlyArray<string>; more: boolean; mine?: boolean }) {
  return (
    <div className="min-w-0 break-words">
      <span className={`text-[12px] @3xl:sr-only ${mine ? "text-analyst" : "text-accent"}`}>{whose}</span>
      {titles.length === 0 ? (
        <p className="py-0.5 text-muted">{more ? "No others" : "–"}</p>
      ) : (
        <ul>
          {titles.map((title, i) => (
            <li key={i} className="py-0.5">
              {title}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function Side({ whose, spans, tone, mine = false, only }: { whose: string; spans: ReadonlyArray<CompareSpan> | undefined; tone: string; mine?: boolean; only: boolean }) {
  // Changed whole, it's plain that it is: no highlight on every word.
  const all = spans?.every((s) => s.changed);
  return (
    <div className="min-w-0 break-words">
      <span className={`${SMALL} text-[12px] @3xl:sr-only ${mine ? "text-analyst" : "text-accent"}`}>{whose}</span>
      {spans === undefined ? (
        <p className={`${SMALL} py-0.5 text-muted`}>{only ? "–" : mine ? "Not in your draft" : "Not in the proposal"}</p>
      ) : (
        <p>
          {spans.map((span, i) =>
            span.changed && !all ? (
              <mark key={i} className={`rounded-sm text-fg ${tone}`}>
                {span.text}
              </mark>
            ) : (
              <span key={i}>{span.text}</span>
            ),
          )}
        </p>
      )}
    </div>
  );
}
