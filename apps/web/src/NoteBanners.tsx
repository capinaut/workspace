import { type ReactNode, useEffect, useState } from "react";
import { keptHeading, removedHeading } from "@capinaut/client-runtime";
import { isThesisPath, type NoteView } from "@capinaut/contracts";
import { useConnection, useWatch } from "./connection.tsx";
import { followLink, sessionPath } from "./router.ts";

/** An in-app link, underlined quietly. */
export function Link({ to, children }: { to: string; children: ReactNode }) {
  return (
    <a
      href={to}
      onClick={(event) => followLink(event, to)}
      className="text-fg underline decoration-line underline-offset-2 hover:decoration-fg"
    >
      {children}
    </a>
  );
}

/** True while a Harness session runs on the Dossier: editing stays open, and its changes land live. */
export const useSessionWorking = (dossierId: string): boolean =>
  useWatch((c) => c.watchSessions(), "sessions").state.value?.sessions.some((s) => s.dossierId === dossierId && s.status === "running") ?? false;

/** A deleted note, or Thesis: editing waits, the last text stays, and Restore the file puts it back. */
export function RemovedBanner({ note }: { note: Pick<NoteView, "dossierId" | "path" | "removed" | "removedBy"> }) {
  const connection = useConnection();
  const [problem, setProblem] = useState<string | undefined>(undefined);
  const [restoring, setRestoring] = useState(false);
  useEffect(() => {
    if (!note.removed) setProblem(undefined);
  }, [note.removed]);
  if (!note.removed) return null;
  const restore = async () => {
    setRestoring(true);
    setProblem(undefined);
    try {
      const result = await connection.restoreNote(note.dossierId, note.path);
      if (!result.ok) setProblem(result.error._tag === "Disconnected" ? "The Host isn’t connected." : "The Host couldn’t restore it.");
    } catch {
      setProblem("The Host couldn’t restore it.");
    } finally {
      setRestoring(false);
    }
  };
  return (
    <div role="alert" className="viewer-banner mb-5 flex flex-wrap items-center gap-x-4 gap-y-2 rounded border px-3 py-2 text-[12.5px]" data-tone="broken">
      <p className="min-w-0 flex-1 font-medium">{removedHeading(note)}</p>
      <span className="text-muted">{problem ?? (isThesisPath(note.path) ? "The last text stays here." : "Editing is paused. The last text stays here.")}</span>
      <button
        type="button"
        onClick={restore}
        disabled={restoring}
        className="flex h-6 shrink-0 items-center rounded border border-line bg-bg px-2 text-fg hover:bg-selected disabled:opacity-60"
      >
        {restoring ? "Restoring…" : "Restore the file"}
      </button>
    </div>
  );
}

/** A session's write would have undone the analyst's text, which the Host kept, or was in an Analyst note. Shown until the analyst next edits. */
export function KeptNotice({ note }: { note: Pick<NoteView, "path" | "analystTextKept"> }) {
  const kept = note.analystTextKept;
  if (kept === undefined) return null;
  return (
    <p className="mb-5 rounded border border-line bg-panel px-3 py-2 text-[12.5px] text-muted">
      <span className="text-analyst">{keptHeading(kept, note.path)}</span>{" "}
      {kept.sessionId ? (
        <>
          See <Link to={sessionPath(kept.sessionId)}>the session</Link>.
        </>
      ) : null}
    </p>
  );
}
