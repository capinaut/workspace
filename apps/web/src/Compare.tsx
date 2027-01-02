import { createContext, type ReactNode, useContext, useMemo } from "react";
import { type CompareGroup, compareTheses, type CompareItem, type ComparePart, type CompareSpan, verdictWord } from "@capinaut/client-runtime";
import { isDraftPath, isProposalPath, type ThesisDocument } from "@capinaut/contracts";
import { Kbd } from "./components/Kbd.tsx";
import { useWatch } from "./connection.tsx";
import { formatTime } from "./format.ts";
import { overlayOpen, useKey } from "./keys.ts";
import { BesideDraft } from "./Redraft.tsx";
import { navigate, notePath } from "./router.ts";
import { LABEL, SMALL } from "./ThesisParts.tsx";

/** One of the two: what its column is called, and how it's named in a sentence. */
interface Named {
  readonly title: string;
  readonly noun: string;
  readonly mine: boolean;
}
const DRAFT: Named = { title: "Your draft", noun: "your draft", mine: true };
const PROPOSAL: Named = { title: "The agent’s proposal", noun: "the agent’s proposal", mine: false };
const signedAs = (version: number | undefined): Named => ({ title: `v${version ?? "?"}, signed`, noun: `v${version ?? "?"}`, mine: true });
const Sides = createContext<readonly [Named, Named]>([DRAFT, PROPOSAL]);

/**
 * Compare (docs/ui/slice-3.md#4-answer-the-agent-and-redraft): the analyst's draft on one side and the agent's proposal
 * on the other, with only what differs, by field and section.
 */
export function Compare({ proposal, draftPath }: { proposal: ThesisDocument; draftPath: string }) {
  const { dossierId, path } = proposal;
  const draft = useWatch((c) => c.watchThesis(dossierId, draftPath), `thesis/${dossierId}/${draftPath}`).state.value?.document;
  const groups = useMemo(() => (draft === undefined ? undefined : compareTheses(draft, proposal)), [draft, proposal]);
  const back = notePath(dossierId, draftPath);
  if (groups === undefined) return <p className="px-8 py-6 text-muted">Opening your draft…</p>;
  const { verdict } = proposal.thesis;
  return (
    <Differences
      title="Your draft and the agent’s proposal"
      of={proposal}
      sides={[DRAFT, PROPOSAL]}
      groups={groups}
      same="They say the same, from the same sources. Your answers are only in your draft; they stay whichever you pick."
      back={{ to: back, name: "Back to my draft" }}
    >
      <BesideDraft dossierId={dossierId} proposal={path} draft={draftPath} comparing dismissed={back}>
        {verdict ? `The agent proposes ${verdictWord(verdict)}` : "The agent’s proposal"} <span className="text-muted">· {formatTime(proposal.updatedAt)}</span>. Neither changes until you pick.
      </BesideDraft>
    </Differences>
  );
}

/** The signed version beside what would come after it, a draft or a proposal, or after an earlier one of its own (docs/ui/slice-3.md#6-revise-it). */
export function CompareSigned({ signed, other }: { signed: ThesisDocument; other: ThesisDocument }) {
  const { dossierId, path } = other;
  const live = signedAs(signed.thesis.version);
  const [before, after, sides] =
    other.earlier !== undefined
      ? [other, signed, [signedAs(other.earlier.version), { ...live, mine: false }] as const]
      : [signed, other, [live, isDraftPath(path) ? { ...DRAFT, mine: false } : PROPOSAL] as const];
  const groups = useMemo(() => compareTheses(before, after, { answers: !isProposalPath(path) }), [before, after, path]);
  const against = isProposalPath(path) ? other.thesis.againstVersion : undefined;
  return (
    <Differences
      title={`${sides[0].noun} and ${sides[1].noun}`}
      of={signed}
      sides={sides}
      groups={groups}
      same="They say the same, from the same sources."
      back={{ to: notePath(dossierId, path), name: other.earlier !== undefined ? `Back to ${sides[0].noun}` : `Back to ${sides[1].noun.replace("your", "my")}` }}
    >
      {against !== undefined && signed.thesis.version !== undefined && signed.thesis.version > against && (
        <p className="mb-4 rounded border border-line bg-panel px-3 py-2">
          The agent drafted this against v{against}. What you changed in {live.noun} since then shows here as a difference too.
        </p>
      )}
    </Differences>
  );
}

function Differences({
  title,
  of,
  sides,
  groups,
  same,
  back,
  children,
}: {
  title: string;
  of: ThesisDocument;
  sides: readonly [Named, Named];
  groups: ReadonlyArray<CompareGroup>;
  /** What's said when nothing differs. */
  same: string;
  back: { readonly to: string; readonly name: string };
  children: ReactNode;
}) {
  useKey("Escape", () => !overlayOpen() && navigate(back.to));
  const differing = groups.reduce((n, g) => n + g.items.length, 0);
  const { mandate } = of.thesis;
  return (
    <Sides value={sides}>
      <div className="@container h-full overflow-auto">
        <article className="mx-auto max-w-6xl px-8 pt-5 pb-24">
          <div className={SMALL}>
            <div className="mb-4 flex flex-wrap items-baseline gap-x-3">
              <h2 className="text-[16px] font-semibold">{title}</h2>
              <span className="text-muted">
                {mandate && `For ${mandate.name} · `}
                {differing === 0 ? "nothing differs" : `${differing} ${differing === 1 ? "item differs" : "items differ"}`}
              </span>
              <button type="button" onClick={() => navigate(back.to)} className="ml-auto flex h-6 items-center gap-2 rounded border border-line bg-bg px-2 text-[12.5px] hover:bg-selected">
                {back.name} <Kbd>Esc</Kbd>
              </button>
            </div>
            {children}
          </div>
          {differing === 0 ? (
            <p className={`${SMALL} text-muted`}>{same}</p>
          ) : (
            <>
              <div className={`${SMALL} sticky top-0 z-10 hidden grid-cols-2 gap-x-8 border-b border-line bg-bg py-2 font-semibold @3xl:grid`}>
                {sides.map((side) => (
                  <span key={side.title} className={side.mine ? "text-analyst" : "text-accent"}>
                    {side.title}
                  </span>
                ))}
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
    </Sides>
  );
}

function Item({ item }: { item: CompareItem }) {
  const [mine, theirs] = useContext(Sides);
  return (
    <div className="border-b border-line py-4 last:border-b-0">
      <h4 className={`${SMALL} font-semibold`}>
        {item.name}
        {item.only && <span className="font-normal text-muted"> · only in {(item.only === "mine" ? mine : theirs).noun}</span>}
      </h4>
      {item.parts.map((part, i) => (
        <Part key={i} part={part} only={item.only !== undefined} />
      ))}
    </div>
  );
}

function Part({ part, only }: { part: ComparePart; only: boolean }) {
  const [mine, theirs] = useContext(Sides);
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
          <Sources whose={mine} titles={part.mine} more={part.same > 0} />
          <Sources whose={theirs} titles={part.theirs} more={part.same > 0} />
        </div>
      </div>
    );
  }
  return (
    <div className="mt-2">
      {part.name && <p className={`${SMALL} text-[12px] text-muted`}>{part.name}</p>}
      <div className="grid gap-x-8 gap-y-2 font-read text-[16.5px] leading-[1.5] @3xl:grid-cols-2">
        <Side whose={mine} spans={part.mine} only={only} />
        <Side whose={theirs} spans={part.theirs} only={only} />
      </div>
    </div>
  );
}

/** One side's own sources, one a line; those both cite are only counted. */
function Sources({ whose: { title, mine }, titles, more }: { whose: Named; titles: ReadonlyArray<string>; more: boolean }) {
  return (
    <div className="min-w-0 break-words">
      <span className={`text-[12px] @3xl:sr-only ${mine ? "text-analyst" : "text-accent"}`}>{title}</span>
      {titles.length === 0 ? (
        <p className="py-0.5 text-muted">{more ? "No others" : "–"}</p>
      ) : (
        <ul>
          {titles.map((source, i) => (
            <li key={i} className="py-0.5">
              {source}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function Side({ whose: { title, noun, mine }, spans, only }: { whose: Named; spans: ReadonlyArray<CompareSpan> | undefined; only: boolean }) {
  const tone = mine ? "bg-analyst/15" : "bg-accent/15";
  // Changed whole, it's plain that it is: no highlight on every word.
  const all = spans?.every((s) => s.changed);
  return (
    <div className="min-w-0 break-words">
      <span className={`${SMALL} text-[12px] @3xl:sr-only ${mine ? "text-analyst" : "text-accent"}`}>{title}</span>
      {spans === undefined ? (
        <p className={`${SMALL} py-0.5 text-muted`}>{only ? "–" : `Not in ${noun}`}</p>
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
