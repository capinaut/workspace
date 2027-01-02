import { type ReactNode, useCallback, useMemo, useRef, useState } from "react";
import Markdown from "react-markdown";
import remarkGfm from "remark-gfm";
import {
  draftState,
  type DraftState,
  fieldSaysAt,
  healthLine,
  oneField,
  passageOf,
  PROPOSAL_UNCHANGED,
  SIGNED_UNCHANGED,
  signedWith,
  thesisDate,
  thesisMarks,
  thesisPassages,
  verdictWord,
  type TextRange,
} from "@capinaut/client-runtime";
import {
  type DossierView,
  isDraftPath,
  isProposalPath,
  type SessionSummary,
  type Thesis,
  type ThesisDocument,
  type ThesisDraftSummary,
  type ThesisProposalSummary,
  type ThesisView,
} from "@capinaut/contracts";
import { HealthStrip, useProse } from "./CitationMarks.tsx";
import { Compare } from "./Compare.tsx";
import { useWatch, useWatchIf } from "./connection.tsx";
import { Desk } from "./Desk.tsx";
import { DraftThesisButton, WriteFromBlankButton } from "./DraftThesis.tsx";
import { formatTime } from "./format.ts";
import { KeptNotice, Link, RemovedBanner } from "./NoteBanners.tsx";
import { useReading } from "./reading.ts";
import { ReadingPanel } from "./ReadingPanel.tsx";
import { comparesAt } from "./Redraft.tsx";
import { dossierPath, notePath, sessionPath, useSearch } from "./router.ts";
import { sectionLinks, sourceOffsets } from "./rehype.ts";
import { SelectionMenu } from "./SelectionMenu.tsx";
import { ChangedBanner, SignDialog, useSignKey } from "./Sign.tsx";
import { SplitView } from "./SplitView.tsx";
import { OtherFields, Problems, ProposalLine, SMALL, ThesisBody } from "./ThesisParts.tsx";

/**
 * A Dossier's Thesis tab (docs/ui/slice-3.md#1-read-a-signed-thesis): the
 * signed Thesis as one page, its structured fields and then its prose, read
 * as a note is: a mark opens its source beside it. `proposal`: one of the
 * agent's waiting or one of the analyst's drafts, by its path, which opens at
 * the review desk in its place; with no signed Thesis, one shows by itself.
 */
export function ThesisTab({ dossier, proposal, onRun }: { dossier: DossierView; proposal: string | undefined; onRun: () => void }) {
  const signed = useWatch((c) => c.watchThesis(dossier.id), `thesis/${dossier.id}`).state.value;
  const shown = proposal ?? (signed !== undefined && signed.document === undefined ? firstOpen(signed) : undefined);
  const opened = useWatchIf(shown !== undefined, (c) => c.watchThesis(dossier.id, shown), `thesis/${dossier.id}/${shown}`).state.value;
  const sessions = useWatch((c) => c.watchSessions(), "sessions").state.value?.sessions ?? [];
  const comparing = comparesAt(useSearch());
  const view = shown === undefined ? signed : opened;
  if (signed === undefined || view === undefined) return <div className="px-6 py-5 text-muted">Opening the Thesis…</div>;
  const { document } = view;
  const proposedAs = document?.thesis.fromProposal ?? shown;
  const redrafts = document?.desk?.redraft?.sessionId;
  const session = sessions.find((s) => (redrafts === undefined ? s.dossierId === dossier.id && s.kind._tag === "ThesisDraft" && s.kind.proposalPath === proposedAs : s.id === redrafts));
  const drafts = draftState(sessions, dossier.id, document?.updatedAt);
  const mandate = document?.thesis.mandate?.path;
  // For the draft on the page: what the agent proposes instead of it.
  const arrived = document !== undefined && isDraftPath(document.path) ? signed.proposals.filter((p) => p.mandate?.path === mandate && p.path !== document.thesis.fromProposal) : [];
  const lines = (
    <TabLines
      dossierId={dossier.id}
      drafts={drafts}
      // A proposal the analyst has a draft from is under that draft.
      waiting={signed.proposals.filter((p) => p.path !== shown && !arrived.includes(p) && !signed.drafts.some((d) => d.fromProposal === p.path))}
      // Nor is the draft a proposal is beside, which its own banner names.
      yours={signed.drafts.filter((d) => d.path !== document?.path && d.path !== document?.desk?.otherDraft)}
      signed={shown !== undefined && signed.document !== undefined}
    />
  );
  const shared = { session, signedVersion: signed.document?.thesis.version, lines };
  if (document !== undefined) {
    // At one address throughout: the draft the first change makes takes the proposal's place under the analyst's hands.
    const address = proposal === undefined ? dossierPath(dossier.id, "thesis") : notePath(dossier.id, proposal);
    if (comparing && document.desk?.otherDraft !== undefined) return <Compare key={document.path} proposal={document} draftPath={document.desk.otherDraft} />;
    return document.desk !== undefined && document.desk.items.length > 0 ? (
      <Desk
        key={shown}
        document={document}
        address={address}
        dossier={dossier}
        arrived={arrived}
        drafts={signed.drafts}
        drafting={drafts.some((d) => d.state === "drafting" && d.session.kind.mandate.path === mandate)}
        {...shared}
      />
    ) : (
      <ThesisPage key={document.path} document={document} {...shared} />
    );
  }
  if (proposal !== undefined) {
    return (
      <div className="max-w-xl px-6 py-6">
        <h2 className="text-[14px] font-semibold">{isDraftPath(proposal) ? "This draft isn’t here any more" : "This proposal isn’t waiting for you"}</h2>
        <p className="mt-1.5 mb-4 text-muted">
          {isDraftPath(proposal) ? "You signed or discarded it, or its file is gone." : "It was signed or dismissed, its file is gone, or the agent hasn’t finished it."}{" "}
          {session && <Link to={sessionPath(session.id, "transcript")}>How it went</Link>}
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
      <div className="flex flex-wrap items-start gap-3">
        <div>
          <DraftThesisButton dossier={dossier} hasEvidence={hasEvidence} />
        </div>
        <WriteFromBlankButton dossier={dossier} />
      </div>
      {!hasEvidence && (
        <button type="button" onClick={onRun} className="mt-3 h-7 rounded border border-line bg-panel px-2.5 hover:bg-selected">
          Run a Method
        </button>
      )}
    </div>
  );
}

/** With no signed Thesis: the analyst's last changed draft (by the proposal it's from, whose address it shows at), else the newest proposal. */
const firstOpen = ({ drafts: [draft], proposals }: ThesisView): string | undefined =>
  draft === undefined ? proposals[0]?.path : (proposals.find((p) => p.path === draft.fromProposal)?.path ?? draft.path);

/** What's going on beside what the tab shows: the agent's drafts under way or come to nothing, proposals waiting, and the analyst's other drafts. */
function TabLines({
  dossierId,
  drafts,
  waiting,
  yours,
  signed,
}: {
  dossierId: string;
  drafts: ReadonlyArray<DraftState>;
  waiting: ReadonlyArray<ThesisProposalSummary>;
  yours: ReadonlyArray<ThesisDraftSummary>;
  signed: boolean;
}) {
  if (drafts.length === 0 && waiting.length === 0 && yours.length === 0 && !signed) return null;
  return (
    <div className="mb-5 space-y-2 font-ui text-[13px] leading-normal">
      {drafts.map((draft) => (
        <DraftLine key={draft.session.id} draft={draft} />
      ))}
      {yours.map((d) => (
        <p key={d.path} className="rounded border border-line bg-panel px-3 py-2">
          <Link to={notePath(dossierId, d.path)}>
            {d.verdict ? `Your draft says ${verdictWord(d.verdict)}` : "Your draft"}
            {d.mandate && ` for ${d.mandate.name}`}
          </Link>{" "}
          <span className="text-muted">· changed {formatTime(d.updatedAt)}</span>
        </p>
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

const redraftWords = {
  answers: (mandate: string) => `The agent is redrafting the Thesis for ${mandate} with your answers…`,
  message: (mandate: string) => `The agent is working on your message about the Thesis for ${mandate}…`,
};

function DraftLine({ draft: { session, state, redraft, problems } }: { draft: DraftState }) {
  const mandate = session.kind.mandate.name;
  if (state === "drafting") {
    return (
      <p role="status" className="rounded border border-line bg-panel px-3 py-2">
        {session.status === "queued"
          ? `A ${redraft ? "redraft" : "draft"} for ${mandate} waits for a free slot.`
          : redraft
            ? redraftWords[redraft](mandate)
            : `The agent is drafting a Thesis for ${mandate}…`}{" "}
        <Link to={sessionPath(session.id)}>Open the session</Link>
      </p>
    );
  }
  return (
    <div role="status" className="viewer-banner rounded border px-3 py-2" data-tone="to-check">
      <p>
        <span className="font-semibold">
          {state === "unusable"
            ? `The agent’s ${redraft ? "new " : ""}proposal for ${mandate} can’t be used.`
            : redraft
              ? `The redraft for ${mandate} stopped before it was ready.`
              : `The draft for ${mandate} ended before its proposal was ready.`}
        </span>{" "}
        {redraft && "What you have hasn’t changed. "}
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

  const [signing, setSigning] = useState(false);
  const openSign = useCallback(() => setSigning(true), []);
  const closeSign = useCallback(() => setSigning(false), []);
  useSignKey(openSign, document.sign !== undefined);

  const line = healthLine(document.health);
  return (
    <>
      {reading.calcWatchers}
      {signing && document.sign && (
        <SignDialog
          document={document}
          order={order}
          onFix={(mark) => {
            closeSign();
            reading.marks.openMarker(mark);
          }}
          onClose={closeSign}
        />
      )}
      <SplitView
        file="Thesis"
        panel={
          reading.panelOpen
            ? (controls) => <ReadingPanel reading={reading} controls={controls} citePassage={undefined} notFixedHere={proposal ? PROPOSAL_UNCHANGED : isDraftPath(document.path) ? undefined : SIGNED_UNCHANGED} passage={passage} />
            : undefined
        }
        onBack={reading.onBack}
        onClose={reading.close}
      >
        <article className="mx-auto max-w-[44rem] px-10 pt-7 pb-24 font-read text-[18px] leading-[1.55]">
          <div className={SMALL}>
            <RemovedBanner note={document} />
            <KeptNotice note={document} />
            <ChangedBanner document={document} onSign={openSign} />
            {lines}
            {proposal ? (
              <ProposalLine thesis={thesis} writtenAt={document.updatedAt} session={session} signedVersion={signedVersion} />
            ) : isDraftPath(document.path) ? (
              <p className="mb-4 text-analyst">Your draft · not signed</p>
            ) : (
              <SignedLine thesis={thesis} changed={document.changedSinceSigning !== undefined} />
            )}
            {line.flagged ? <HealthStrip counts={document.health} text={line.text} onReview={reading.reviewNext} /> : <p className="mb-5 text-muted">{line.text}</p>}
            <Problems thesis={thesis} file={document.path} />
          </div>
          <div className="relative">
            <div ref={page}>
              <ThesisBody
                thesis={thesis}
                text={text}
                reading={reading}
                asked={proposal ? "What the agent asks you" : "What the agent asked, and your answers"}
                prose={
                  prose.trim() === "" ? (
                    <p className={`${SMALL} text-muted`}>No prose is written in this Thesis.</p>
                  ) : (
                    <div className="note-body">
                      <Markdown remarkPlugins={[remarkGfm]} rehypePlugins={rehypePlugins} components={components}>
                        {prose}
                      </Markdown>
                    </div>
                  )
                }
              />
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
function SignedLine({ thesis, changed }: { thesis: Thesis; changed: boolean }) {
  // A file changed after signing isn't what was signed, whatever it says about itself.
  const broken = changed ? undefined : signedWith(thesis.citationsAtSigning);
  return (
    <p className="mb-4 flex flex-wrap items-center gap-x-3 gap-y-2">
      <span className="rounded-full border border-line px-2.5 py-0.5">
        {thesis.version !== undefined && !changed && <b className="font-semibold">v{thesis.version} </b>}
        {changed || !thesis.signed ? "not signed" : thesis.signedAt ? `signed ${thesisDate(thesis.signedAt)}` : "signed"}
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
