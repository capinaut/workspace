import { type ReactNode, useCallback, useMemo, useRef } from "react";
import Markdown from "react-markdown";
import remarkGfm from "remark-gfm";
import {
  convictionWord,
  fairValueUnit,
  fieldSaysAt,
  healthLine,
  oneField,
  passageOf,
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
import type { FieldCite, FieldText, KillStatus, Thesis, ThesisDocument, ThesisQuestion, Valuation } from "@capinaut/contracts";
import { CitationMark, HealthStrip, useProse } from "./CitationMarks.tsx";
import { useWatch } from "./connection.tsx";
import { KeptNotice, RemovedBanner } from "./NoteBanners.tsx";
import { type Reading, useReading } from "./reading.ts";
import { ReadingPanel } from "./ReadingPanel.tsx";
import { sectionLinks, sourceOffsets } from "./rehype.ts";
import { SelectionMenu } from "./SelectionMenu.tsx";
import { SplitView } from "./SplitView.tsx";

/**
 * A Dossier's Thesis tab (docs/ui/slice-3.md#1-read-a-signed-thesis): the
 * signed Thesis as one page, its structured fields and then its prose, read
 * as a note is: a mark opens its source beside it.
 */
export function ThesisTab({ dossierId }: { dossierId: string }) {
  const view = useWatch((c) => c.watchThesis(dossierId), `thesis/${dossierId}`).state.value;
  if (view === undefined) return <div className="px-6 py-5 text-muted">Opening the Thesis…</div>;
  if (view.document === undefined) {
    return (
      <div className="max-w-md px-6 py-6">
        <h2 className="text-[14px] font-semibold">No signed Thesis yet</h2>
        <p className="mt-1.5 text-muted">
          A signed Thesis is <code className="font-mono text-[12px]">thesis.md</code> in this Dossier’s folder. It opens here as one page.
        </p>
      </div>
    );
  }
  return <ThesisPage document={view.document} />;
}

const KILL_STATUS: Record<KillStatus, { readonly word: string; readonly tone: string }> = {
  clear: { word: "Clear", tone: "text-muted" },
  watch: { word: "Watch", tone: "text-to-check" },
  triggered: { word: "Triggered", tone: "text-broken" },
};

const SMALL = "font-ui text-[13px] leading-normal";
const LABEL = "font-ui text-[11px] font-medium uppercase tracking-wide text-muted";

// Lists are keyed by place: an id can be missing or there twice, which the page says, until the analyst fixes it.
function ThesisPage({ document }: { document: ThesisDocument }) {
  const { thesis, text, bodyStart } = document;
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
            ? (controls) => <ReadingPanel reading={reading} controls={controls} citePassage={undefined} notFixedHere={SIGNED_UNCHANGED} passage={passage} />
            : undefined
        }
        onBack={reading.onBack}
        onClose={reading.close}
      >
        <article className="mx-auto max-w-[44rem] px-10 pt-7 pb-24 font-read text-[18px] leading-[1.55]">
          <div className={SMALL}>
            <RemovedBanner note={document} />
            <KeptNotice note={document} />
            <SignedLine thesis={thesis} />
            {line.flagged ? <HealthStrip counts={document.health} text={line.text} onReview={reading.reviewNext} /> : <p className="mb-5 text-muted">{line.text}</p>}
            <Problems thesis={thesis} />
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
                  <Item key={i} id={pillar.id}>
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
                      criterion.status === undefined ? (
                        <span className="text-muted">No status</span>
                      ) : (
                        <span className={KILL_STATUS[criterion.status].tone}>{KILL_STATUS[criterion.status].word}</span>
                      )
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
                  <h2 className={LABEL}>What the agent asked, and your answers</h2>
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

/** What of the file couldn't be read, or is missing. */
function Problems({ thesis }: { thesis: Thesis }) {
  if (thesis.problems.length === 0) return null;
  return (
    <div role="alert" className="viewer-banner mb-6 rounded border px-3 py-2" data-tone="to-check">
      <p className="font-semibold">{thesis.problems.length === 1 ? "1 thing to fix in thesis.md" : `${thesis.problems.length} things to fix in thesis.md`}</p>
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
