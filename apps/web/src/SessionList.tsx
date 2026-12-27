import { quotedSelection, sideQuestionQuery } from "@capinaut/client-runtime";
import type { SessionSummary } from "@capinaut/contracts";
import { formatTime, harnessName, statusLabel } from "./format.ts";
import { navigate, notePath, sessionPath } from "./router.ts";

/**
 * Where a row opens: a session's own screen, or for a Side question, the
 * note it was asked about with it in the side panel and the passage, as it
 * was when asked, highlighted.
 */
export const sessionOpens = (s: SessionSummary) =>
  s.sideQuestion === undefined
    ? sessionPath(s.id)
    : notePath(s.sideQuestion.context.note.dossierId, s.sideQuestion.context.note.path) + sideQuestionQuery({ _tag: "Asked", sessionId: s.id });

/** Sessions as rows: the Sessions place, and a Dossier's Sessions tab. */
export function SessionList({ sessions, showCompany = true }: { sessions: ReadonlyArray<SessionSummary>; showCompany?: boolean }) {
  return (
    <ul className="divide-y divide-line rounded border border-line">
      {sessions.map((s) => (
        <li key={s.id}>
          <a
            href={sessionOpens(s)}
            onClick={(event) => {
              if (event.metaKey || event.ctrlKey || event.shiftKey) return;
              event.preventDefault();
              navigate(sessionOpens(s));
            }}
            className="flex items-center gap-3 px-3 py-2.5 hover:bg-selected"
            title={s.sideQuestion === undefined ? undefined : `“${s.sideQuestion.question}” about “${quotedSelection(s.sideQuestion.context.selection.text)}”`}
          >
            {showCompany && <span className="w-16 shrink-0 truncate font-mono text-[12px]">{s.ticker ?? s.dossierId}</span>}
            <span className="min-w-0 flex-1 truncate">
              {showCompany ? `${s.dossierName} · ` : ""}
              {s.methodName}
              {s.sideQuestion !== undefined && (
                <>
                  : “{s.sideQuestion.question}”{" "}
                  <span className="text-muted">about “{quotedSelection(s.sideQuestion.context.selection.text)}”</span>
                </>
              )}
            </span>
            {s.needsYou > 0 && <NeedsBadge count={s.needsYou} />}
            <span className="w-24 shrink-0 text-muted">{statusLabel[s.status]}</span>
            <span className="w-24 shrink-0 truncate text-right text-muted" title={s.sideQuestion?.context.note.title}>
              {s.sideQuestion !== undefined ? s.sideQuestion.context.note.title : `${s.playbooksDone} of ${s.playbooksTotal} notes`}
            </span>
            <span className="hidden w-40 shrink-0 truncate text-right text-[12px] text-muted md:block">
              {harnessName(s.harness)} · {formatTime(s.createdAt)}
            </span>
          </a>
        </li>
      ))}
    </ul>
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
