import { type ReactNode, useCallback, useMemo, useRef, useState, useSyncExternalStore } from "react";
import Markdown from "react-markdown";
import remarkGfm from "remark-gfm";
import {
  convictionWord,
  draftProblem,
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
  isSignedVersionPath,
  isThesisPath,
  type MandateThesis,
  signedVersionOf,
  type SessionSummary,
  type SignedThesisSummary,
  type Thesis,
  THESIS_PATH,
  type ThesisDocument,
  type ThesisDraftSummary,
  type ThesisProposalSummary,
  type ThesisView,
} from "@capinaut/contracts";
import { HealthStrip, useProse } from "./CitationMarks.tsx";
import { Compare, CompareSigned } from "./Compare.tsx";
import { Kbd } from "./components/Kbd.tsx";
import { useConnection, useWatch, useWatchIf } from "./connection.tsx";
import { Desk } from "./Desk.tsx";
import { DraftThesisButton, NewDraftButton, WriteFromBlankButton } from "./DraftThesis.tsx";
import { formatTime } from "./format.ts";
import { historyQuery } from "./History.tsx";
import { overlayOpen, useKey } from "./keys.ts";
import { KeptNotice, Link, RemovedBanner } from "./NoteBanners.tsx";
import { useReading } from "./reading.ts";
import { ReadingPanel } from "./ReadingPanel.tsx";
import { comparesAt, compareSignedPath } from "./Redraft.tsx";
import { navigate, notePath, sessionPath, useSearch } from "./router.ts";
import { sectionLinks, sourceOffsets } from "./rehype.ts";
import { SelectionMenu } from "./SelectionMenu.tsx";
import { ChangedBanner, SignDialog, useSignKey } from "./Sign.tsx";
import { SplitView } from "./SplitView.tsx";
import { PastThesis, useThesisHistory } from "./ThesisHistory.tsx";
import { OtherFields, Problems, ProposalLine, SMALL, ThesisBody } from "./ThesisParts.tsx";

/**
 * A Dossier's Thesis tab (docs/ui/slice-3.md#1-read-a-signed-thesis), for one of its Mandates (`of`): the
 * signed Thesis as one page, its structured fields and then its prose, read
 * as a note is: a mark opens its source beside it. `proposal`: one of the
 * agent's waiting or one of the analyst's drafts, by its path, which opens at
 * the review desk in its place, or an earlier signed version, which reads the same; with no signed Thesis, one shows by itself.
 */
export function ThesisTab({ dossier, of, proposal, onRun }: { dossier: DossierView; of: MandateThesis | undefined; proposal: string | undefined; onRun: () => void }) {
  const file = of?.file ?? THESIS_PATH;
  const signed = useWatch((c) => c.watchThesis(dossier.id, file), `thesis/${dossier.id}/${file}`).state.value;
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
  const earlier = proposal !== undefined && isSignedVersionPath(proposal);
  // The other Mandates' are at their badges.
  const drafts = draftState(sessions, dossier.id, document?.updatedAt).filter((d) => of?.mandate === undefined || d.session.kind.mandate.path === of.mandate.path);
  const mandate = document?.thesis.mandate?.path;
  // For the draft on the page: what the agent proposes instead of it.
  const arrived = document !== undefined && isDraftPath(document.path) ? signed.proposals.filter((p) => p.mandate?.path === mandate && p.path !== document.thesis.fromProposal) : [];
  const lines = (
    <TabLines
      home={notePath(dossier.id, file)}
      dossierId={dossier.id}
      drafts={drafts}
      // A proposal the analyst has a draft from is under that draft.
      waiting={signed.proposals.filter((p) => p.path !== shown && !arrived.includes(p) && !signed.drafts.some((d) => d.fromProposal === p.path))}
      // Nor is the draft a proposal is beside, which its own banner names.
      yours={signed.drafts.filter((d) => d.path !== document?.path && d.path !== document?.desk?.otherDraft)}
      signed={shown !== undefined && signed.document !== undefined}
    />
  );
  // What's signed for the same Mandate, when its file says what was signed.
  const live = signed.document?.thesis.signed === true && !signed.document.removed && signed.document.changedSinceSigning === undefined ? signed.document : undefined;
  const signedVersion = live?.thesis.mandate?.path === mandate ? live?.thesis.version : undefined;
  const drafting = drafts.some((d) => d.state === "drafting" && d.session.kind.mandate.path === mandate);
  const shared = { session, signedVersion, lines };
  if (document !== undefined) {
    // At one address throughout: the draft the first change makes takes the proposal's place under the analyst's hands.
    const address = notePath(dossier.id, proposal ?? file);
    if (comparing === "signed" && live !== undefined && signedVersion !== undefined && !isThesisPath(document.path)) return <CompareSigned key={document.path} signed={live} other={document} />;
    if (comparing === "draft" && document.desk?.otherDraft !== undefined) return <Compare key={document.path} proposal={document} draftPath={document.desk.otherDraft} />;
    return document.desk !== undefined && document.desk.items.length > 0 ? (
      <Desk
        key={shown}
        document={document}
        address={address}
        file={file}
        dossier={dossier}
        arrived={arrived}
        drafts={signed.drafts}
        drafting={drafting}
        {...shared}
      />
    ) : (
      <ThesisPage
        key={document.path}
        document={document}
        {...shared}
        versions={signed.versions}
        revising={live !== undefined && isThesisPath(document.path) ? <ReviseActions document={document} dossier={dossier} drafts={signed.drafts} drafting={drafting} /> : undefined}
      />
    );
  }
  if (proposal !== undefined) {
    return (
      <div className="max-w-xl px-6 py-6">
        <h2 className="text-[14px] font-semibold">{earlier ? "This version isn’t here" : isDraftPath(proposal) ? "This draft isn’t here any more" : "This proposal isn’t waiting for you"}</h2>
        <p className="mt-1.5 mb-4 text-muted">
          {earlier ? "No Thesis was signed as this version, or its file in the Dossier’s history folder is gone." : isDraftPath(proposal) ? "You signed or discarded it, or its file is gone." : "It was signed or dismissed, its file is gone, or the agent hasn’t finished it."}{" "}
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
      <h2 className="text-[14px] font-semibold">No signed Thesis yet{of?.mandate && ` for ${of.mandate.name}`}</h2>
      <p className="mt-1.5 mb-4 text-muted">
        The agent can draft one from your evidence notes, against {of?.mandate ? "this Mandate" : "one of your Mandates"}. It ends in a proposal you read here; nothing is signed without you.
      </p>
      <div className="flex flex-wrap items-start gap-3">
        <div>
          <DraftThesisButton dossier={dossier} mandatePath={of?.mandate?.path} hasEvidence={hasEvidence} />
        </div>
        <WriteFromBlankButton dossier={dossier} mandatePath={of?.mandate?.path} />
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
  home,
  dossierId,
  drafts,
  waiting,
  yours,
  signed,
}: {
  /** The signed Thesis's address. */
  home: string;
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
          <Link to={home}>Back to the signed Thesis</Link>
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

function ThesisPage({ document, session, signedVersion, lines, versions, revising }: {
  document: ThesisDocument;
  /** The session that drafted it, for a proposal of one here. */
  session: SessionSummary | undefined;
  signedVersion: number | undefined;
  /** What's shown over it: other drafts and proposals. */
  lines: ReactNode;
  /** The Dossier's signed versions, newest first. */
  versions: ReadonlyArray<SignedThesisSummary>;
  /** On the signed version, as it was signed: how its next one is begun. */
  revising: ReactNode;
}) {
  const { thesis, text, bodyStart, dossierId, earlier } = document;
  const signedPage = earlier !== undefined || isThesisPath(document.path);
  const signedFile = signedFileOf(document);
  const home = notePath(dossierId, signedFile);
  const proposal = isProposalPath(document.path);
  const passages = useMemo(() => thesisPassages(thesis), [thesis]);
  const file = useMemo(() => ({ ...document, passages }), [document, passages]);
  const order = useMemo(() => thesisMarks(document), [document]);
  const page = useRef<HTMLDivElement>(null);
  const history = useThesisHistory({
    dossierId, path: signedFile, home, address: notePath(dossierId, document.path), enabled: signedPage, at: earlier && `signed-v${earlier.version}`,
  });
  const { past } = history;
  const reading = useReading(file, { order, text: page, stepping: past === undefined });
  useKey("Escape", () => !overlayOpen() && (earlier !== undefined && !history.open ? navigate(home) : reading.close()), (history.open || earlier !== undefined) && !reading.panelOpen);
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
        aside={history.aside}
      >
        {past !== undefined ? (
          <PastThesis document={document} version={past} history={history.history} onBack={reading.close} onRestored={() => history.openVersion(undefined)} onHistory={() => navigate(home + historyQuery())} />
        ) : (
        <article className="mx-auto max-w-[44rem] px-10 pt-7 pb-24 font-read text-[18px] leading-[1.55]">
          <div className={SMALL}>
            <RemovedBanner note={document} />
            <KeptNotice note={document} />
            <ChangedBanner document={document} onSign={openSign} />
            {earlier === undefined ? lines : <EarlierBar document={document} versions={versions} compares={signedVersion !== undefined} />}
            {proposal ? (
              <ProposalLine thesis={thesis} writtenAt={document.updatedAt} session={session} signedVersion={signedVersion} />
            ) : isDraftPath(document.path) ? (
              <p className="mb-4 text-analyst">Your draft · not signed</p>
            ) : (
              <div className="flex flex-wrap items-start gap-x-3">
                <SignedLine thesis={thesis} changed={document.changedSinceSigning !== undefined} />
                <span className="mb-4 ml-auto flex flex-wrap justify-end gap-2 text-[12.5px]">
                  {revising}
                  <button type="button" onClick={history.toggle} aria-pressed={history.open} className={`${BUTTON} ${history.open ? "bg-selected" : ""}`}>
                    History <Kbd>H</Kbd>
                  </button>
                </span>
              </div>
            )}
            {signedPage && versions.length > 1 && <Versions dossierId={dossierId} versions={versions} shown={document.path} />}
            {earlier !== undefined ? <p className="mb-5 text-muted">{earlier.kept ? "What it cites opens as it was when this was signed. Its citations aren’t checked again." : "It wasn’t signed on this Host: what it cites opens as it is now, and its citations aren’t checked."}</p> : line.flagged ? <HealthStrip counts={document.health} text={line.text} onReview={reading.reviewNext} /> : <p className="mb-5 text-muted">{line.text}</p>}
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
            {earlier === undefined && <SelectionMenu body={page} canAsk={canAsk} onAsk={sideQuestion.askAbout} canNavigate={canNavigate} onNavigate={navigation.navigateToSource} />}
          </div>
          {thesis.other.length > 0 && <OtherFields thesis={thesis} />}
        </article>
        )}
      </SplitView>
    </>
  );
}

const BUTTON = "flex h-6 items-center gap-2 rounded border border-line bg-bg px-2 hover:bg-selected disabled:opacity-60";

/** How the next version is begun: a draft made from this one (`E`), or a session of the agent's. This one stays live until the next is signed. */
function ReviseActions({ document, dossier, drafts, drafting }: { document: ThesisDocument; dossier: DossierView; drafts: ReadonlyArray<ThesisDraftSummary>; drafting: boolean }) {
  const connection = useConnection();
  const connected = useSyncExternalStore(connection.subscribe, connection.getSnapshot).status === "connected";
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | undefined>();
  const { dossierId, thesis } = document;
  const own = drafts.find((d) => d.mandate !== undefined && d.mandate.path === thesis.mandate?.path);
  const next = `v${(thesis.version ?? 1) + 1}`;
  const edit = async () => {
    if (own !== undefined) return navigate(notePath(dossierId, own.path));
    if (!connected || busy) return;
    setBusy(true);
    setProblem(undefined);
    const made = await connection.startThesisDraft(dossierId, { _tag: "Signed", path: document.path });
    setBusy(false);
    if (made.ok) navigate(notePath(dossierId, made.value.path));
    else setProblem(draftProblem(made.error));
  };
  useKey("e", () => !overlayOpen() && void edit());
  return (
    <>
      {problem !== undefined && <span role="alert" className="text-broken">{problem}</span>}
      <button type="button" onClick={() => void edit()} disabled={busy || (own === undefined && !connected)} className={`${BUTTON} font-medium`}>
        {own !== undefined ? "Open your draft" : `Edit as ${next}`} <Kbd>E</Kbd>
      </button>
      {dossier.evidence.length > 0 && (
        <NewDraftButton dossier={dossier} mandatePath={thesis.mandate?.path} drafts={drafts} drafting={drafting}>
          Revise with the agent
        </NewDraftButton>
      )}
    </>
  );
}

/** The signed file a signed version's page is of: an earlier one's, too. */
const signedFileOf = ({ path }: ThesisDocument) => signedVersionOf(path)?.thesisPath ?? path;

const versionSays = ({ verdict, conviction, signedAt }: SignedThesisSummary) =>
  [verdict && [verdictWord(verdict), conviction && convictionWord(conviction)].filter(Boolean).join(", "), signedAt && `signed ${thesisDate(signedAt)}`].filter(Boolean).join(" · ");

/** The signed versions, newest first; each opens as it was signed. */
function Versions({ dossierId, versions, shown }: { dossierId: string; versions: ReadonlyArray<SignedThesisSummary>; shown: string }) {
  return (
    <ul className="mb-4 flex flex-wrap gap-x-4 gap-y-1 text-[12.5px]" aria-label="Signed versions">
      {versions.map((v) => (
        <li key={v.version} className={v.path === shown ? "text-fg" : "text-muted"} aria-current={v.path === shown || undefined}>
          {v.path === shown ? <b className="font-semibold">v{v.version}</b> : <Link to={notePath(dossierId, v.path)}>v{v.version}</Link>} {versionSays(v)}
        </li>
      ))}
    </ul>
  );
}

/** Over an earlier version: which one it is, what took its place, and the way back. */
function EarlierBar({ document, versions, compares }: { document: ThesisDocument; versions: ReadonlyArray<SignedThesisSummary>; compares: boolean }) {
  const { dossierId, path, earlier } = document;
  const live = versions.find((v) => isThesisPath(v.path));
  const after = [...versions].reverse().find((v) => v.version > (earlier?.version ?? 0));
  return (
    <div className="sticky top-0 z-10 -mx-3 mb-5 flex flex-wrap items-center gap-x-3 gap-y-2 rounded border border-line bg-panel px-3 py-2 text-[12.5px] shadow-sm">
      <p className="min-w-40 flex-1">
        <b className="font-semibold">v{earlier?.version}</b>, an earlier version{after && ` · v${after.version} took its place${after.signedAt ? ` on ${thesisDate(after.signedAt)}` : ""}`}
      </p>
      {compares && live && (
        <button type="button" onClick={() => navigate(compareSignedPath(dossierId, path))} className={BUTTON}>
          Compare with v{live.version}
        </button>
      )}
      <button type="button" onClick={() => navigate(notePath(dossierId, signedFileOf(document)))} className={BUTTON}>
        {live ? `Back to v${live.version}` : "Back to the Thesis"} <Kbd>Esc</Kbd>
      </button>
    </div>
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
