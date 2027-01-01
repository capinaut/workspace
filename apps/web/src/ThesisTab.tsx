import { type ReactNode, useCallback, useMemo, useRef } from "react";
import Markdown from "react-markdown";
import remarkGfm from "remark-gfm";
import {
  convictionWord,
  draftState,
  type DraftState,
  fairValueUnit,
  fieldSaysAt,
  healthLine,
  oneField,
  passageOf,
  PROPOSAL_UNCHANGED,
  SIGNED_UNCHANGED,
  signedWith,
  thesisDate,
  expectedWords,
  thesisMarks,
  thesisPassages,
  valueBar,
  verdictWord,
  type TextRange,
} from "@capinaut/client-runtime";
import { type DossierView, type FieldCite, type FieldText, isProposalPath, type KillStatus, type SessionSummary, type Thesis, type ThesisDocument, type ThesisProposalSummary, type ThesisQuestion, type Valuation } from "@capinaut/contracts";
import { CitationMark, HealthStrip, useProse } from "./CitationMarks.tsx";
import { useWatch, useWatchIf } from "./connection.tsx";
import { DraftThesisButton } from "./DraftThesis.tsx";
import { formatTime } from "./format.ts";
import { KeptNotice, Link, RemovedBanner } from "./NoteBanners.tsx";
import { type Reading, useReading } from "./reading.ts";
import { ReadingPanel } from "./ReadingPanel.tsx";
import { dossierPath, notePath, sessionPath } from "./router.ts";
import { sectionLinks, sourceOffsets } from "./rehype.ts";
import { SelectionMenu } from "./SelectionMenu.tsx";
import { SplitView } from "./SplitView.tsx";

/**
 * A Dossier's Thesis tab (docs/ui/slice-3.md#1-read-a-signed-thesis): the
 * signed Thesis as one page, its structured fields and then its prose, read
 * as a note is: a mark opens its source beside it. `proposal`: one of the
 * agent's waiting, by its path, shown the same way in its place; with no
 * signed Thesis, the newest one shows by itself.
 */
export function ThesisTab({ dossier, proposal, onRun }: { dossier: DossierView; proposal: string | undefined; onRun: () => void }) {
  const signed = useWatch((c) => c.watchThesis(dossier.id), `thesis/${dossier.id}`).state.value;
  const shown = proposal ?? (signed !== undefined && signed.document === undefined ? signed.proposals[0]?.path : undefined);
  const proposed = useWatchIf(shown !== undefined, (c) => c.watchThesis(dossier.id, shown), `thesis/${dossier.id}/${shown}`).state.value;
  const sessions = useWatch((c) => c.watchSessions(), "sessions").state.value?.sessions ?? [];
  const view = shown === undefined ? signed : proposed;
  if (signed === undefined || view === undefined) return <div className="px-6 py-5 text-muted">Opening the Thesis…</div>;
  const session = sessions.find((s) => s.dossierId === dossier.id && s.kind._tag === "ThesisDraft" && s.kind.proposalPath === shown);
  const drafts = draftState(sessions, dossier.id, view.document?.updatedAt);
  const waiting = signed.proposals.filter((p) => p.path !== shown);
  const lines = <TabLines dossierId={dossier.id} drafts={drafts} waiting={waiting} signed={shown !== undefined && signed.document !== undefined} />;
  if (view.document !== undefined) return <ThesisPage key={view.document.path} document={view.document} session={session} signedVersion={signed.document?.thesis.version} lines={lines} />;
  if (proposal !== undefined) {
    return (
      <div className="max-w-xl px-6 py-6">
        <h2 className="text-[14px] font-semibold">This proposal isn’t waiting for you</h2>
        <p className="mt-1.5 mb-4 text-muted">
          It was accepted or dismissed, its file is gone, or the agent hasn’t finished it. {session && <Link to={sessionPath(session.id, "transcript")}>How it went</Link>}
        </p>
        {lines}
      </div>
    );
  }
  const hasEvidence = dossier.evidence.length > 0;
  return (
    <div className="max-w-xl px-6 py-6">
      {lines}
      <h2 className="text-[14px] font-semibold">No signed Thesis yet</h2>
      <p className="mt-1.5 mb-4 text-muted">
        The agent can draft one from your evidence notes, against one of your Mandates. It ends in a proposal you read here; nothing is signed without you.
      </p>
      <DraftThesisButton dossier={dossier} hasEvidence={hasEvidence} />
      {!hasEvidence && (
        <button type="button" onClick={onRun} className="mt-3 h-7 rounded border border-line bg-panel px-2.5 hover:bg-selected">
          Run a Method
        </button>
      )}
    </div>
  );
}

/** What's going on beside what the tab shows: drafts under way or come to nothing, and proposals waiting. */
function TabLines({ dossierId, drafts, waiting, signed }: { dossierId: string; drafts: ReadonlyArray<DraftState>; waiting: ReadonlyArray<ThesisProposalSummary>; signed: boolean }) {
  if (drafts.length === 0 && waiting.length === 0 && !signed) return null;
  return (
    <div className="mb-5 space-y-2 font-ui text-[13px] leading-normal">
      {drafts.map((draft) => (
        <DraftLine key={draft.session.id} draft={draft} />
      ))}
      {waiting.map((p) => (
        <p key={p.path} className="rounded border border-line bg-panel px-3 py-2">
          <Link to={notePath(dossierId, p.path)}>
            {p.verdict ? `The agent proposes ${verdictWord(p.verdict)}` : "A proposal by the agent"}
            {p.mandate && ` for ${p.mandate.name}`}
          </Link>{" "}
          <span className="text-muted">· {formatTime(p.writtenAt)}</span>
        </p>
      ))}
      {signed && (
        <p>
          <Link to={dossierPath(dossierId, "thesis")}>Back to the signed Thesis</Link>
        </p>
      )}
    </div>
  );
}

function DraftLine({ draft: { session, state } }: { draft: DraftState }) {
  const mandate = session.kind.mandate.name;
  if (state === "drafting") {
    return (
      <p role="status" className="rounded border border-line bg-panel px-3 py-2">
        {session.status === "queued" ? `A draft for ${mandate} waits for a free slot.` : `The agent is drafting a Thesis for ${mandate}…`} <Link to={sessionPath(session.id)}>Open the session</Link>
      </p>
    );
  }
  const problems = session.proposal?.problems ?? [];
  return (
    <div role="status" className="viewer-banner rounded border px-3 py-2" data-tone="to-check">
      <p>
        <span className="font-semibold">
          {state === "unusable" ? `The agent’s proposal for ${mandate} can’t be used.` : `The draft for ${mandate} ended before its proposal was ready.`}
        </span>{" "}
        <Link to={sessionPath(session.id)}>Open the session</Link>
      </p>
      {problems.length > 0 && (
        <ul className="mt-1 space-y-0.5 text-muted">
          {problems.map((problem, i) => (
            <li key={i}>{problem}</li>
          ))}
        </ul>
      )}
    </div>
  );
}

const KILL_STATUS: Record<KillStatus, { readonly word: string; readonly tone: string }> = {
  clear: { word: "Clear", tone: "text-muted" },
  watch: { word: "Watch", tone: "text-to-check" },
  triggered: { word: "Triggered", tone: "text-broken" },
};

const SMALL = "font-ui text-[13px] leading-normal";
const LABEL = "font-ui text-[11px] font-medium uppercase tracking-wide text-muted";

// Lists are keyed by place: an id can be missing or there twice, which the page says, until the analyst fixes it.
function ThesisPage({ document, session, signedVersion, lines }: {
  document: ThesisDocument;
  /** The session that drafted it, for a proposal of one here. */
  session: SessionSummary | undefined;
  signedVersion: number | undefined;
  /** What's shown over it: other drafts and proposals. */
  lines: ReactNode;
}) {
  const { thesis, text, bodyStart } = document;
  const proposal = isProposalPath(document.path);
  const passages = useMemo(() => thesisPassages(thesis), [thesis]);
  const file = useMemo(() => ({ ...document, passages }), [document, passages]);
  const order = useMemo(() => thesisMarks(document), [document]);
  const page = useRef<HTMLDivElement>(null);
  const reading = useReading(file, { order, text: page });
  const { currentMark, navigation, sideQuestion } = reading;
  const prose = text.slice(bodyStart);
  const components = useProse(reading, { numbered: true });
  const rehypePlugins = useMemo(() => [sourceOffsets(bodyStart), sectionLinks], [bodyStart]);

  const canAsk = useCallback((range: TextRange) => (sideQuestion.under.ok ? oneField(passages, bodyStart, range) : sideQuestion.under), [sideQuestion.under, passages, bodyStart]);
  const canNavigate = useCallback(
    (range: TextRange) => {
      const within = oneField(passages, bodyStart, range);
      return within.ok ? navigation.canNavigate(range) : within;
    },
    [navigation.canNavigate, passages, bodyStart],
  );

  /** What the Thesis says where the open mark is, for the document page's rail. */
  const passage =
    currentMark === undefined
      ? undefined
      : currentMark.at >= bodyStart
        ? passageOf(prose, currentMark.citation.id, currentMark.ordinal)
        : fieldSaysAt(thesis, currentMark.at);

  const shared = { text, reading };
  const line = healthLine(document.health);
  return (
    <>
      {reading.calcWatchers}
      <SplitView
        file="Thesis"
        panel={
          reading.panelOpen
            ? (controls) => <ReadingPanel reading={reading} controls={controls} citePassage={undefined} notFixedHere={proposal ? PROPOSAL_UNCHANGED : SIGNED_UNCHANGED} passage={passage} />
            : undefined
        }
        onBack={reading.onBack}
        onClose={reading.close}
      >
        <article className="mx-auto max-w-[44rem] px-10 pt-7 pb-24 font-read text-[18px] leading-[1.55]">
          <div className={SMALL}>
            <RemovedBanner note={document} />
            <KeptNotice note={document} />
            {lines}
            {proposal ? <ProposalLine thesis={thesis} writtenAt={document.updatedAt} session={session} signedVersion={signedVersion} /> : <SignedLine thesis={thesis} />}
            {line.flagged ? <HealthStrip counts={document.health} text={line.text} onReview={reading.reviewNext} /> : <p className="mb-5 text-muted">{line.text}</p>}
            <Problems thesis={thesis} file={document.path} />
          </div>
          <div className="relative">
            <div ref={page}>
              <h1 className="flex flex-wrap items-baseline gap-x-2.5 text-[34px] leading-tight font-semibold tracking-tight">
                {thesis.verdict ? verdictWord(thesis.verdict) : "No verdict"}
                {thesis.conviction && <span className="text-[20px] font-normal text-muted">with {convictionWord(thesis.conviction)}</span>}
              </h1>
              {thesis.valuation && <ValuationFields valuation={thesis.valuation} {...shared} />}

              <Section title="Pillars" show={thesis.pillars.length > 0}>
                {thesis.pillars.map((pillar, i) => (
                  <Item key={i} id={pillar.id} meta={pillar.suggested && <Suggested />}>
                    <Field field={pillar.text} cites={pillar.cites} {...shared} />
                  </Item>
                ))}
              </Section>
              <Section title="Kill criteria" show={thesis.killCriteria.length > 0}>
                {thesis.killCriteria.map((criterion, i) => (
                  <Item
                    key={i}
                    id={criterion.id}
                    meta={
                      <>
                        {criterion.status === undefined ? (
                          <span className="text-muted">No status</span>
                        ) : (
                          <span className={KILL_STATUS[criterion.status].tone}>{KILL_STATUS[criterion.status].word}</span>
                        )}
                        {criterion.suggested && <Suggested />}
                      </>
                    }
                  >
                    <Field field={criterion.text} cites={criterion.cites} {...shared} />
                  </Item>
                ))}
              </Section>
              <Section title="The strongest objection">
                {thesis.objection ? (
                  <p data-block className="italic">
                    <Field field={thesis.objection.text} cites={thesis.objection.cites} {...shared} />
                  </p>
                ) : (
                  <p className={`${SMALL} text-muted`}>None is written in this Thesis.</p>
                )}
              </Section>
              <Section title="Catalysts" show={thesis.catalysts.length > 0}>
                {thesis.catalysts.map((catalyst, i) => (
                  <Item key={i} id={catalyst.id} meta={catalyst.expected && <span className="text-muted">{expectedWords(catalyst.expected)}</span>}>
                    <Field field={catalyst.text} cites={catalyst.cites} {...shared} />
                  </Item>
                ))}
              </Section>

              <section className="mt-10 border-t border-line pt-6">
                <h2 className={`${LABEL} mb-3`}>The full case</h2>
                {prose.trim() === "" ? (
                  <p className={`${SMALL} text-muted`}>No prose is written in this Thesis.</p>
                ) : (
                  <div className="note-body">
                    <Markdown remarkPlugins={[remarkGfm]} rehypePlugins={rehypePlugins} components={components}>
                      {prose}
                    </Markdown>
                  </div>
                )}
              </section>

              {thesis.questions.length > 0 && (
                <section className={`mt-10 border-t border-line pt-6 ${SMALL}`}>
                  <h2 className={LABEL}>{proposal ? "What the agent asks you" : "What the agent asked, and your answers"}</h2>
                  <div className="mt-1 divide-y divide-line">
                    {thesis.questions.map((question, i) => (
                      <Question key={i} question={question} {...shared} />
                    ))}
                  </div>
                </section>
              )}
            </div>
            <SelectionMenu body={page} canAsk={canAsk} onAsk={sideQuestion.askAbout} canNavigate={canNavigate} onNavigate={navigation.navigateToSource} />
          </div>
          {thesis.other.length > 0 && <OtherFields thesis={thesis} />}
        </article>
      </SplitView>
    </>
  );
}

/** Its version, the day it was signed, what it was signed with, and the Mandate it's judged against. */
function SignedLine({ thesis }: { thesis: Thesis }) {
  const broken = signedWith(thesis.citationsAtSigning);
  return (
    <p className="mb-4 flex flex-wrap items-center gap-x-3 gap-y-2">
      <span className="rounded-full border border-line px-2.5 py-0.5">
        {thesis.version !== undefined && <b className="font-semibold">v{thesis.version} </b>}
        {!thesis.signed ? "not signed" : thesis.signedAt ? `signed ${thesisDate(thesis.signedAt)}` : "signed"}
      </span>
      {broken && <span className="text-broken">{broken}</span>}
      {thesis.mandate && (
        <span className="text-muted" title={thesis.mandate.path}>
          Judged against {thesis.mandate.name}
        </span>
      )}
    </p>
  );
}

/** That it's the agent's and not signed, when it was written and by which session, the Mandate it's judged against, and the version it would replace. */
function ProposalLine({ thesis, writtenAt, session, signedVersion }: { thesis: Thesis; writtenAt: string; session: SessionSummary | undefined; signedVersion: number | undefined }) {
  const against = thesis.againstVersion;
  return (
    <p className="mb-4 flex flex-wrap items-center gap-x-3 gap-y-2">
      <span className="rounded-full border border-accent px-2.5 py-0.5 text-accent">
        <b className="font-semibold">The agent’s proposal</b> · not signed
      </span>
      <span className="text-muted">
        {formatTime(writtenAt)}
        {session && (
          <>
            {" · "}
            <Link to={sessionPath(session.id, "transcript")}>How it was drafted</Link>
          </>
        )}
      </span>
      {thesis.mandate && (
        <span className="text-muted" title={thesis.mandate.path}>
          Judged against {thesis.mandate.name}
        </span>
      )}
      {against !== undefined && (
        <span className="text-muted">
          Drafted against v{against}
          {signedVersion !== undefined && signedVersion > against && `, you’ve since signed v${signedVersion}`}
        </span>
      )}
    </p>
  );
}

/** On a Pillar or Kill criterion whose threshold is the agent's own. */
const Suggested = () => (
  <span className="text-accent" title="The agent chose this threshold itself: it isn’t from your Mandate">
    Suggested by the agent
  </span>
);

/** What of the file couldn't be read, or is missing. */
function Problems({ thesis, file }: { thesis: Thesis; file: string }) {
  if (thesis.problems.length === 0) return null;
  return (
    <div role="alert" className="viewer-banner mb-6 rounded border px-3 py-2" data-tone="to-check">
      <p className="font-semibold">{thesis.problems.length === 1 ? "1 thing" : `${thesis.problems.length} things`} to fix in {file}</p>
      <ul className="mt-1 space-y-0.5 text-muted">
        {thesis.problems.map((problem, i) => (
          <li key={i}>{problem.message}</li>
        ))}
      </ul>
    </div>
  );
}

/** Fields the format doesn't have, as written. */
function OtherFields({ thesis }: { thesis: Thesis }) {
  return (
    <section className={`mt-10 border-t border-line pt-6 ${SMALL}`}>
      <h2 className={LABEL}>Also in the file</h2>
      <dl className="mt-2 space-y-2">
        {thesis.other.map((field, i) => (
          <div key={i}>
            <dt className="text-muted">{field.name}</dt>
            <dd className="font-mono text-[12px] break-words whitespace-pre-wrap">{field.text}</dd>
          </div>
        ))}
      </dl>
    </section>
  );
}

function Section({ title, show = true, children }: { title: string; show?: boolean; children: ReactNode }) {
  if (!show) return null;
  return (
    <section className="mt-9">
      <h2 className="text-[21px] font-semibold">{title}</h2>
      <div className="mt-2 space-y-3">{children}</div>
    </section>
  );
}

function Item({ id, meta, children }: { id: string; meta?: ReactNode; children: ReactNode }) {
  return (
    <div data-block>
      <p>{children}</p>
      <p className={`flex gap-2 ${SMALL}`}>
        <span className="font-mono text-[11.5px] leading-[1.7] text-muted">{id}</span>
        {meta}
      </p>
    </div>
  );
}

interface FieldsProps {
  /** The whole file. */
  readonly text: string;
  readonly reading: Reading;
}

/** A field's text, kept selectable as its place in the file, with its marks after it. */
function Field({ field, cites = [], text, reading }: FieldsProps & { field: FieldText; cites?: ReadonlyArray<FieldCite> }) {
  // Where YAML wrote it another way (an escaped quote, a folded line), a selection in it is taken as the whole field (`data-whole`).
  const asWritten = text.slice(field.from, field.to) === field.text;
  return (
    <>
      <span data-from={field.from} data-to={field.to} data-text={asWritten || undefined} data-whole={!asWritten || undefined}>
        {field.text}
      </span>
      <FieldMarks cites={cites} reading={reading} />
    </>
  );
}

function FieldMarks({ cites, reading: { file, marks } }: { cites: ReadonlyArray<FieldCite>; reading: Reading }) {
  if (cites.length === 0) return null;
  return (
    <span className="field-marks">
      {/* A word joiner: the marks stay on the line of the word before them. */}
      {"\u2060"}
      {cites.map(({ label, at }) => {
        const citation = file.citations.find((c) => c.id === label);
        return (
          <sup key={at}>
            <CitationMark marks={marks} citation={citation} mark={marks.order.find((m) => m.at === at)} label={citation === undefined ? label : String(citation.number)} />
          </sup>
        );
      })}
    </span>
  );
}

/** The fair value range against the price the Thesis was written at, and how it was worked out. */
function ValuationFields({ valuation, ...shared }: FieldsProps & { valuation: Valuation }) {
  const { fairValue, price, method, cites } = valuation;
  const { low, high } = fairValue ?? {};
  return (
    <div data-block className="mt-1 flow-root">
      <Bar valuation={valuation} />
      <p className="mt-4 text-[16px]">
        {low || high ? (
          <>
            Fair value {low && <Field field={low} {...shared} />}
            {low && high && " to "}
            {high && <Field field={high} {...shared} />} {fairValue && fairValueUnit(fairValue)}
          </>
        ) : (
          "No fair value"
        )}
        <FieldMarks cites={cites} reading={shared.reading} />
        {price && (
          <>
            , against a price of <Field field={price.value} {...shared} /> {price.currency}
            {price.date && ` on ${thesisDate(price.date)}`}
            <FieldMarks cites={price.cites} reading={shared.reading} />
          </>
        )}
      </p>
      {fairValue === null && <p className="text-[15px] text-muted">The reason is in the full case.</p>}
      {method && (
        <p className="mt-1 text-[15px] text-muted">
          <Field field={method} {...shared} />
        </p>
      )}
    </div>
  );
}

function Bar({ valuation }: { valuation: Valuation }) {
  const bar = valueBar(valuation);
  if (bar === undefined) return null;
  const at = (share: number) => `${share * 100}%`;
  const [low, high, price] = [valuation.fairValue?.low?.text, valuation.fairValue?.high?.text, valuation.price?.value.text];
  return (
    <div className="relative mt-9 mb-9 h-2 rounded bg-panel-2 font-ui text-[11px] select-none" role="img" aria-label={`Price ${price}, fair value ${low} to ${high}`}>
      <div className="absolute inset-y-0 rounded bg-accent/40" style={{ left: at(bar.low), right: at(1 - bar.high) }} />
      <span className="absolute top-3 -translate-x-1/2 font-mono" style={{ left: at(bar.low) }}>
        {low}
      </span>
      <span className="absolute top-3 -translate-x-1/2 font-mono" style={{ left: at(bar.high) }}>
        {high}
      </span>
      <span className="absolute -top-1 h-4 w-0.5 bg-fg" style={{ left: at(bar.price) }} />
      <span className="absolute -top-5.5 -translate-x-1/2 whitespace-nowrap" style={{ left: at(bar.price) }}>
        price <span className="font-mono">{price}</span>
      </span>
    </div>
  );
}

function Question({ question, ...shared }: FieldsProps & { question: ThesisQuestion }) {
  return (
    <div className="py-2.5">
      <p className="font-medium">
        <Field field={question.question} {...shared} />
        {question.changesVerdict && <span className="ml-2 rounded bg-panel-2 px-1.5 py-px text-[11px] font-normal text-to-check">could change the verdict</span>}
      </p>
      {question.assumed && (
        <p className="mt-0.5 text-muted">
          The agent assumed: <Field field={question.assumed} {...shared} />
        </p>
      )}
      <p className="mt-1">
        {question.answer ? (
          <span className="block border-l-2 border-analyst pl-2">
            <Field field={question.answer} {...shared} />
          </span>
        ) : (
          <span className="text-muted">{question.status === "skipped" ? "Skipped" : "Not answered"}</span>
        )}
      </p>
    </div>
  );
}
