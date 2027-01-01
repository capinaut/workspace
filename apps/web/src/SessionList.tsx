import { sideQuestionWords } from "@capinaut/client-runtime";
import { sessionName, type SessionSummary } from "@capinaut/contracts";
import { formatTime, harnessName, statusLabel } from "./format.ts";
import { askedAtPath, followLink, notePath, sessionPath } from "./router.ts";

/**
 * Where a row opens: a session's own screen, or for a Side question, the
 * note it was asked about with it in the side panel and the passage, as it
 * was when asked, highlighted. A finished Thesis draft opens its proposal.
 */
export const sessionOpens = (s: SessionSummary) =>
  s.kind._tag === "SideQuestion"
    ? askedAtPath(s.id, s.kind)
    : s.kind._tag === "ThesisDraft" && s.status === "finished" && s.proposal?.state === "ready"
      ? notePath(s.dossierId, s.kind.proposalPath)
      : sessionPath(s.id);

/** What came of a session, at the end of its row. */
const outcome = (s: SessionSummary): string => {
  switch (s.kind._tag) {
    case "SideQuestion":
      return s.kind.context.note.title;
    case "Method":
      return `${s.playbooksDone} of ${s.playbooksTotal} notes`;
    default:
      return s.status !== "finished" || s.proposal === undefined ? "" : s.proposal.state === "ready" ? "Proposal" : "Can’t be used";
  }
};

/** Sessions as rows: the Sessions place, and a Dossier's Sessions tab. */
export function SessionList({ sessions, showCompany = true }: { sessions: ReadonlyArray<SessionSummary>; showCompany?: boolean }) {
  return (
    <ul className="divide-y divide-line rounded border border-line">
      {sessions.map((s) => (
        <SessionRow key={s.id} s={s} showCompany={showCompany} />
      ))}
    </ul>
  );
}

function SessionRow({ s, showCompany }: { s: SessionSummary; showCompany: boolean }) {
  const asked = s.kind._tag === "SideQuestion" ? sideQuestionWords(s.kind) : undefined;
  return (
    <li>
      <a
        href={sessionOpens(s)}
        onClick={(event) => followLink(event, sessionOpens(s))}
        className="flex items-center gap-3 px-3 py-2.5 hover:bg-selected"
        title={asked?.line}
      >
        {showCompany && <span className="w-16 shrink-0 truncate font-mono text-[12px]">{s.ticker ?? s.dossierId}</span>}
        <span className="min-w-0 flex-1 truncate">
          {showCompany ? `${s.dossierName} · ` : ""}
          {sessionName(s.kind)}
          {asked !== undefined && (
            <>
              : {asked.question} <span className="text-muted">about {asked.selection}</span>
            </>
          )}
        </span>
        {s.needsYou > 0 && <NeedsBadge count={s.needsYou} />}
        <span className="w-24 shrink-0 text-muted">{statusLabel[s.status]}</span>
        <span className="w-24 shrink-0 truncate text-right text-muted" title={s.kind._tag === "SideQuestion" ? s.kind.context.note.title : undefined}>
          {outcome(s)}
        </span>
        <span className="hidden w-40 shrink-0 truncate text-right text-[12px] text-muted md:block">
          {harnessName(s.harness)} · {formatTime(s.createdAt)}
        </span>
      </a>
    </li>
  );
}

export function NeedsBadge({ count }: { count: number }) {
  return (
    <span
      className="flex h-4.5 min-w-4.5 shrink-0 items-center justify-center rounded-full bg-fg px-1 text-[10.5px] font-bold text-bg"
      title={`Needs you: ${count}`}
    >
      {count > 1 ? count : "!"}
    </span>
  );
}
