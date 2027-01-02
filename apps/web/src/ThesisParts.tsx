import { type ReactNode } from "react";
import { convictionWord, expectedWords, fairValueUnit, thesisDate, valueBar, verdictWord } from "@capinaut/client-runtime";
import type { FieldCite, FieldText, KillStatus, SessionSummary, Thesis, ThesisQuestion, Valuation } from "@capinaut/contracts";
import { CitationMark } from "./CitationMarks.tsx";
import { formatTime } from "./format.ts";
import { Link } from "./NoteBanners.tsx";
import type { Reading } from "./reading.ts";
import { sessionPath } from "./router.ts";

// The pieces a Thesis is drawn with: the page it's read on (ThesisTab.tsx), and the review desk (Desk.tsx).

export const KILL_STATUS: Record<KillStatus, { readonly word: string; readonly tone: string }> = {
  clear: { word: "Clear", tone: "text-muted" },
  watch: { word: "Watch", tone: "text-to-check" },
  triggered: { word: "Triggered", tone: "text-broken" },
};

export const SMALL = "font-ui text-[13px] leading-normal";
export const LABEL = "font-ui text-[11px] font-medium uppercase tracking-wide text-muted";

/**
 * A Thesis as one page: its fields, then `prose`, then what the agent asked. Without a `reading` (a past version) its
 * marks are only its footnotes' names.
 */
// Lists are keyed by place: an id can be missing or there twice, which the page says, until the analyst fixes it.
export function ThesisBody({ thesis, prose, asked, text, reading }: FieldsProps & { thesis: Thesis; prose: ReactNode; asked: string }) {
  const shared = { text, reading };
  return (
    <>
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
        {prose}
      </section>

      {thesis.questions.length > 0 && (
        <section className={`mt-10 border-t border-line pt-6 ${SMALL}`}>
          <h2 className={LABEL}>{asked}</h2>
          <div className="mt-1 divide-y divide-line">
            {thesis.questions.map((question, i) => (
              <Question key={i} question={question} {...shared} />
            ))}
          </div>
        </section>
      )}
    </>
  );
}

/** That it's the agent's and not signed, when it was written and by which session, the Mandate it's judged against, and the version it would replace. */
export function ProposalLine({ thesis, writtenAt, session, signedVersion }: { thesis: Thesis; writtenAt: string; session: SessionSummary | undefined; signedVersion: number | undefined }) {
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
        <span className={signedVersion !== undefined && signedVersion > against ? "text-to-check" : "text-muted"}>
          Drafted against v{against}
          {signedVersion !== undefined && signedVersion > against && `, you’ve since signed v${signedVersion}`}
        </span>
      )}
    </p>
  );
}

/** On a Pillar or Kill criterion whose threshold is the agent's own. */
export const Suggested = () => (
  <span className="text-accent" title="The agent chose this threshold itself: it isn’t from your Mandate">
    Suggested by the agent
  </span>
);

/** What of the file couldn't be read, or is missing. */
export function Problems({ thesis, file }: { thesis: Thesis; file: string }) {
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
export function OtherFields({ thesis }: { thesis: Thesis }) {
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

export interface FieldsProps {
  /** The whole file. */
  readonly text: string;
  readonly reading: Reading | undefined;
}

/** A field's text, kept selectable as its place in the file, with its marks after it. */
export function Field({ field, cites = [], text, reading }: FieldsProps & { field: FieldText; cites?: ReadonlyArray<FieldCite> }) {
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

function FieldMarks({ cites, reading }: { cites: ReadonlyArray<FieldCite>; reading: Reading | undefined }) {
  if (cites.length === 0) return null;
  return (
    <span className="field-marks">
      {/* A word joiner: the marks stay on the line of the word before them. */}
      {"\u2060"}
      {cites.map(({ label, at }, i) => {
        if (reading === undefined) {
          return (
            <sup key={i}>
              <span className="citation-mark" data-state="past">
                {label}
              </span>
            </sup>
          );
        }
        const { file, marks } = reading;
        const citation = file.citations.find((c) => c.id === label);
        return (
          <sup key={i}>
            <CitationMark marks={marks} citation={citation} mark={marks.order.find((m) => m.at === at && m.citation.id === label)} label={citation === undefined ? label : String(citation.number)} />
          </sup>
        );
      })}
    </span>
  );
}

/** The fair value range against the price the Thesis was written at, and how it was worked out. */
export function ValuationFields({ valuation, ...shared }: FieldsProps & { valuation: Valuation }) {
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

/** `answering`: its answer is being written under it. */
export function Question({ question, answering = false, ...shared }: FieldsProps & { question: ThesisQuestion; answering?: boolean }) {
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
      {!answering && (
        <p className="mt-1">
          {question.answer ? (
            <span className="block border-l-2 border-analyst pl-2">
              <Field field={question.answer} {...shared} />
            </span>
          ) : (
            <span className="text-muted">{question.status === "skipped" ? "Skipped" : "Not answered"}</span>
          )}
        </p>
      )}
    </div>
  );
}
