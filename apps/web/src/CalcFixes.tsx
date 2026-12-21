import { useCallback, useEffect, useState, type ReactNode } from "react";
import { calcFixes, type CalcFixes } from "@capinaut/client-runtime";
import { useWatch } from "./connection.tsx";

/**
 * What the analyst fixed in each calc file a note cites, watched while the
 * note shows: a calc file's fix changes no note, so the purple dot on its calc
 * marks comes from the calc file (`calcFixes`). Render `watchers` anywhere.
 */
export const useCalcFixes = (
  dossierId: string,
  paths: ReadonlyArray<string>,
): { readonly calcFiles: ReadonlyMap<string, CalcFixes>; readonly watchers: ReactNode } => {
  const [calcFiles, setCalcFiles] = useState<ReadonlyMap<string, CalcFixes>>(() => new Map());
  const report = useCallback((path: string, fixes: CalcFixes | undefined) => {
    setCalcFiles((before) => {
      if (before.get(path) === fixes) return before;
      const next = new Map(before);
      if (fixes === undefined) next.delete(path);
      else next.set(path, fixes);
      return next;
    });
  }, []);
  const watchers = paths.map((path) => <CalcFileWatch key={path} dossierId={dossierId} path={path} report={report} />);
  return { calcFiles, watchers };
};

function CalcFileWatch({
  dossierId,
  path,
  report,
}: {
  dossierId: string;
  path: string;
  report: (path: string, fixes: CalcFixes | undefined) => void;
}) {
  const file = useWatch((c) => c.watchNote(dossierId, path), `note/${dossierId}/${path}`).state.value;
  const text = file?.text;
  const authorship = file?.authorship;
  useEffect(() => {
    report(path, text === undefined || authorship === undefined ? undefined : calcFixes(text, authorship));
    return () => report(path, undefined);
  }, [path, text, authorship, report]);
  return null;
}
