import { useEffect, useRef, useState } from "react";
import { historyFile, timeOfDay, versionLine, versionsByDay, versionTime } from "@capinaut/client-runtime";
import { type HistoryVersion, isDraftPath, isThesisPath, type NoteHistory, type SourceChange } from "@capinaut/contracts";
import { Kbd } from "./components/Kbd.tsx";
import { useConnection } from "./connection.tsx";

/**
 * History beside the note (docs/ui/slice-2.md#3-go-back-through-a-notes-changes):
 * the note's versions by day, newest first, one plain line each. A version
 * opens in the reading view with a bar to restore it or go back to now.
 * `?history` opens the tab and `?v=<id>` shows a version, so Back works.
 */
export const historyQuery = (version?: string) => `?history${version ? `&v=${encodeURIComponent(version)}` : ""}`;

export const parseHistoryQuery = (search: string): { readonly open: boolean; readonly version: string | undefined } => {
  const params = new URLSearchParams(search);
  const version = params.get("v") || undefined;
  return { open: params.has("history") || version !== undefined, version };
};

/** The writer's line beside a version: dotted for the agent, solid purple for you, dashed on disk. */
function Stroke({ kind }: { kind: string }) {
  return <span aria-hidden className="vh-stroke" data-mark={kind} />;
}

export function HistoryPanel({
  history,
  path,
  playbook,
  shown,
  onOpen,
}: {
  history: NoteHistory | undefined;
  path: string;
  playbook: string | undefined;
  /** The version on screen; undefined for now. */
  shown: string | undefined;
  onOpen: (version: string | undefined) => void;
}) {
  const thesis = isDraftPath(path) || isThesisPath(path);
  if (history === undefined) return <p className="text-[12.5px] text-muted">Reading the history…</p>;
  const latest = history.now ?? history.versions[0]?.id;
  return (
    <div>
      <h2 className="mb-3 text-[12.5px] font-semibold">History of this {thesis ? "Thesis" : historyFile(path)}</h2>
      {versionsByDay(history.versions).map(({ day, versions }, i) => (
        // A change on disk can carry an older time than the version before it: the same day can come twice.
        <section key={`${i}-${day}`} className="mb-4">
          <h3 className="mb-1 text-[11px] uppercase tracking-wide text-muted">{day}</h3>
          <ol className="space-y-0.5">
            {versions.map((version) => {
              const line = versionLine(version, { playbook, devices: history.devices, file: historyFile(version.path ?? path) });
              const signed = version.kind === "signed";
              const now = version.id === latest;
              const selected = now ? shown === undefined || shown === latest : shown === version.id;
              return (
                <li key={version.id}>
                  <button
                    type="button"
                    onClick={() => onOpen(now ? undefined : version.id)}
                    aria-current={selected ? "true" : undefined}
                    className={`flex w-full gap-2 rounded px-1.5 py-1 text-left text-[12.5px] leading-snug hover:bg-panel ${selected ? "bg-selected" : ""} ${signed ? "my-1 border border-line py-1.5" : ""}`}
                  >
                    {!signed && <Stroke kind={line.kind} />}
                    <span className="min-w-0 flex-1">
                      <span className={`font-semibold ${line.kind === "analyst" ? "text-analyst" : ""}`}>{line.who}</span> {signed ? <b className="font-semibold">{line.what}</b> : line.what}
                      <span className="block text-[11.5px] text-muted">
                        {timeOfDay(version.at)}
                        {line.device && <> · {line.device}</>}
                        {now && <> · now</>}
                      </span>
                    </span>
                  </button>
                </li>
              );
            })}
          </ol>
        </section>
      ))}
      <p className="mt-2 text-[11.5px] text-muted">
        <Kbd>[</Kbd> <Kbd>]</Kbd> step older and newer.{!thesis && " Click a margin mark to open the version that wrote it."}
      </p>
    </div>
  );
}

/** At the top of a past version: which one it is, Restore this version and Back to now. */
export function VersionBar({
  dossierId,
  path,
  version,
  playbook,
  devices,
  latest,
  restorable,
  onRestored,
  onBack,
  onHistory,
}: {
  dossierId: string;
  path: string;
  version: HistoryVersion;
  playbook: string | undefined;
  devices: Readonly<Record<string, string>>;
  /** This is the note as it is now: nothing to restore. */
  latest: boolean;
  restorable: boolean;
  onRestored: () => void;
  onBack: () => void;
  /** On a narrow screen, shows the History list again over the note. */
  onHistory: () => void;
}) {
  const connection = useConnection();
  const [asking, setAsking] = useState(false);
  const [restoring, setRestoring] = useState(false);
  const [problem, setProblem] = useState<string | undefined>(undefined);
  // A restore that answers after the analyst has moved on doesn't take them back.
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const line = versionLine(version, { playbook, devices, file: historyFile(version.path ?? path) });
  // Esc cancels the question before it leaves the version (the note's Esc listens after this one).
  useEffect(() => {
    if (!asking) return;
    const onKey = (event: KeyboardEvent) => {
      // ⌘K's own Esc, opened over the question.
      if (event.key !== "Escape" || (event.target instanceof Element && event.target.closest('[aria-modal="true"]'))) return;
      event.stopImmediatePropagation();
      setAsking(false);
    };
    window.addEventListener("keydown", onKey, { capture: true });
    return () => window.removeEventListener("keydown", onKey, { capture: true });
  }, [asking]);
  const restore = async () => {
    setRestoring(true);
    setProblem(undefined);
    try {
      const result = await connection.restoreVersion(dossierId, path, version.id);
      if (!mounted.current) return;
      if (result.ok) onRestored();
      else
        setProblem(
          result.error._tag === "Disconnected"
            ? "The Host isn’t connected."
            : result.error._tag === "NoteEditRefused" && result.error.reason === "removed"
              ? `The ${historyFile(path)} was deleted on disk. Restore the file first.`
              : "The Host couldn’t restore it.",
        );
    } catch {
      if (mounted.current) setProblem("The Host couldn’t restore it.");
    } finally {
      if (mounted.current) {
        setRestoring(false);
        setAsking(false);
      }
    }
  };
  return (
    <div className="sticky top-0 z-10 -mx-3 mb-5 rounded border border-line bg-panel px-3 py-2 text-[12.5px] shadow-sm">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <Stroke kind={line.kind} />
        <p className="min-w-0 flex-1">
          <span className="text-muted">{latest && version.path === undefined ? "Latest version" : `Version of ${versionTime(version.at)}`} · </span>
          <span className={`font-semibold ${line.kind === "analyst" ? "text-analyst" : ""}`}>{line.who}</span> {line.what}
          {line.device && <span className="text-muted"> · {line.device}</span>}
        </p>
        <button
          type="button"
          onClick={onHistory}
          className="flex h-6 shrink-0 items-center gap-2 rounded border border-line bg-bg px-2 hover:bg-selected xl:hidden"
        >
          History <Kbd>H</Kbd>
        </button>
        {/* A deletion's text is the version before it: nothing of its own to restore. */}
        {restorable && !latest && version.kind !== "deleted" && !asking && (
          <button type="button" onClick={() => setAsking(true)} className="flex h-6 shrink-0 items-center rounded border border-line bg-bg px-2 hover:bg-selected">
            Restore this version
          </button>
        )}
        <button type="button" onClick={onBack} className="flex h-6 shrink-0 items-center gap-2 rounded border border-line bg-bg px-2 hover:bg-selected">
          Back to now <Kbd>Esc</Kbd>
        </button>
      </div>
      {asking && (
        <div role="alertdialog" aria-label="Restore this version" className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-2 border-t border-line pt-2">
          <span className="min-w-0 flex-1">Put this text back as a new version? Today’s text stays in the history.</span>
          <button
            type="button"
            onClick={restore}
            disabled={restoring}
            autoFocus
            className="flex h-6 shrink-0 items-center rounded border border-accent bg-accent-bg px-2 font-medium hover:bg-selected disabled:opacity-60"
          >
            {restoring ? "Restoring…" : "Restore"}
          </button>
          <button type="button" onClick={() => setAsking(false)} className="flex h-6 shrink-0 items-center rounded border border-line bg-bg px-2 hover:bg-selected">
            Cancel
          </button>
        </div>
      )}
      {problem && <p className="mt-1 text-broken">{problem}</p>}
    </div>
  );
}

/** Above a past version: footnotes whose source the version added, took out or changed. */
export function SourcesChanged({ changes }: { changes: ReadonlyArray<SourceChange> }) {
  if (changes.length === 0) return null;
  return (
    <section aria-label="Sources changed in this version" className="mb-5 rounded border border-line px-3 py-2 text-[12.5px]">
      <h2 className="mb-1 font-semibold">Sources changed in this version</h2>
      <ul className="space-y-1">
        {changes.map((change) => (
          <li key={change.id} className="break-words">
            <span className="mr-1.5 font-mono font-semibold">{change.number || "–"}</span>
            {change.before !== undefined && change.after === undefined && <span className="text-muted">Taken out: </span>}
            {change.before === undefined && <span className="text-muted">Added: </span>}
            {change.before !== undefined && <del className="text-muted">{change.before}</del>}
            {change.before !== undefined && change.after !== undefined && <span className="text-muted"> → </span>}
            {change.after !== undefined && <span>{change.after}</span>}
          </li>
        ))}
      </ul>
    </section>
  );
}
