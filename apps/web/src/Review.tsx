import { useCallback, useEffect, useRef, useState } from "react";
import { nextReviewStatus, reviewLine } from "@capinaut/client-runtime";
import { ANALYST_NOTES, type NoteSummary, type NoteView } from "@capinaut/contracts";
import { Kbd } from "./components/Kbd.tsx";
import { useConnection } from "./connection.tsx";
import { historyQuery } from "./History.tsx";
import { useShiftKey } from "./keys.ts";
import { navigate, notePath } from "./router.ts";

// Mark reviewed (docs/ui/slice-2.md#4-mark-reviewed): "I checked this", on
// evidence notes only. The Host decides who and which version; the Client
// sends what ⇧R asks for against the version it shows.

/** Only evidence notes are reviewed (not the analyst's own), and not while deleted on disk. */
export const reviewable = (note: NoteView) => note.dossierId !== ANALYST_NOTES && note.path.startsWith("notes/") && !note.removed;

/**
 * ⇧R on the note: marks it reviewed, marks the new version reviewed, or sets
 * it back to draft. `active`: ⇧R works here (where the button and its errors
 * show); `onMarked` runs after a mark goes through.
 */
export const useMarkReview = (note: NoteView, { active = true, onMarked }: { active?: boolean; onMarked?: () => void } = {}) => {
  const connection = useConnection();
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | undefined>(undefined);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const enabled = reviewable(note);
  // A problem is about the note as it was: it goes when the note changes.
  useEffect(() => setProblem(undefined), [note.status, note.review?.version, note.review?.changedSince, note.removed]);
  const mark = useCallback(async () => {
    if (!enabled || busy) return;
    setBusy(true);
    setProblem(undefined);
    try {
      const result = await connection.setReview({ dossierId: note.dossierId, path: note.path, base: note.version, status: nextReviewStatus(note) });
      if (mounted.current && result.ok) onMarked?.();
      if (mounted.current && !result.ok) {
        setProblem(
          result.error._tag === "Disconnected"
            ? "The Host isn’t connected."
            : result.error._tag === "NoteEditRefused" && result.error.reason === "removed"
              ? "The note was deleted on disk. Restore the file first."
              : "The Host couldn’t mark it.",
        );
      }
    } catch {
      if (mounted.current) setProblem("The Host couldn’t mark it.");
    } finally {
      if (mounted.current) setBusy(false);
    }
  }, [connection, note, enabled, busy, onMarked]);
  const run = useCallback(() => void mark(), [mark]);
  useShiftKey("r", run, enabled && active);
  return { mark: run, busy, problem, enabled };
};

/** Where "changed since you reviewed it" goes: History at the version the analyst marked. */
export const reviewedVersionPath = (dossierId: string, note: Pick<NoteSummary, "path" | "review">) =>
  notePath(dossierId, note.path) + historyQuery(note.review?.version);

/**
 * "changed since you reviewed it", opening History at the reviewed version.
 * `onOpen`: how the note's own screen opens a version (folding History away on a narrow screen).
 */
export function ChangedSince({
  dossierId,
  note,
  onOpen,
}: {
  dossierId: string;
  note: Pick<NoteSummary, "path" | "review">;
  onOpen?: ((version: string) => void) | undefined;
}) {
  const to = reviewedVersionPath(dossierId, note);
  return (
    <a
      href={to}
      onClick={(event) => {
        if (event.metaKey || event.ctrlKey || event.shiftKey) return;
        event.preventDefault();
        if (onOpen && note.review) onOpen(note.review.version);
        else navigate(to);
      }}
      className="text-to-check underline decoration-to-check/40 underline-offset-2 hover:decoration-to-check"
    >
      changed since you reviewed it
    </a>
  );
}

/** The meta line's status: "Draft", "Reviewed by you · Tue 2:02 PM", and what changed since. */
export function ReviewStatus({ note, onOpen }: { note: NoteView; onOpen?: ((version: string) => void) | undefined }) {
  const line = reviewLine(note);
  return (
    <span className="flex flex-wrap items-center gap-x-2">
      <span className="rounded border border-line px-1.5 py-px text-[11.5px]">{line.text}</span>
      {line.changedSince && (
        <span>
          · <ChangedSince dossierId={note.dossierId} note={note} onOpen={onOpen} />
        </span>
      )}
    </span>
  );
}

/** The meta line's button: what ⇧R does to this note. */
export function ReviewButton({ note, onMark, busy }: { note: NoteView; onMark: () => void; busy: boolean }) {
  const label = nextReviewStatus(note) === "reviewed" ? "Mark reviewed" : "Back to draft";
  return (
    <button
      type="button"
      onClick={onMark}
      disabled={busy}
      className="flex h-6 items-center gap-2 rounded border border-line bg-bg px-2 text-fg hover:bg-selected disabled:opacity-60"
    >
      {label} <Kbd>⇧R</Kbd>
    </button>
  );
}

/**
 * On the version the analyst reviewed, while the note changed since: what
 * this version is, and ⇧R to mark today's version reviewed.
 */
export function ReviewedHere({ onMark, busy }: { onMark: () => void; busy: boolean }) {
  return (
    <div className="mb-5 flex flex-wrap items-center gap-x-3 gap-y-2 rounded border border-line bg-panel px-3 py-2 text-[12.5px]">
      <span className="min-w-0 flex-1 text-muted">
        You reviewed this version. Since then, the note changed or a citation was flagged: <Kbd>]</Kbd> steps to what came after.
      </span>
      <button
        type="button"
        onClick={onMark}
        disabled={busy}
        className="flex h-6 shrink-0 items-center gap-2 rounded border border-line bg-bg px-2 hover:bg-selected disabled:opacity-60"
      >
        Mark today’s version reviewed <Kbd>⇧R</Kbd>
      </button>
    </div>
  );
}
