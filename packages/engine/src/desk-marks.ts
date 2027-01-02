import { existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import type { HighestIds } from "./thesis-edit.ts";

// What the Host keeps about a proposal or a draft at the review desk that isn't in its file (docs/ui/slice-3.md#3-the-review-desk):
// which items the analyst marked right, and the highest id each list of a draft has had, so a removed item's isn't
// used again. Kept in a file, so a restart doesn't lose it.

export interface DeskRecord {
  /** By item, what it said when it was marked (`deskPrint`). */
  readonly right: Readonly<Record<string, string>>;
  readonly highest?: HighestIds;
}

export interface DeskMarks {
  readonly of: (dossierId: string, path: string) => DeskRecord;
  /** Undefined forgets it. */
  readonly set: (dossierId: string, path: string, record: DeskRecord | undefined) => void;
  /** Called after any change. */
  readonly subscribe: (listener: () => void) => () => void;
}

const NONE: DeskRecord = { right: {} };

/** Without a file, it's kept in memory. */
export const makeDeskMarks = (file?: string): DeskMarks => {
  const records = new Map<string, DeskRecord>(file && existsSync(file) ? Object.entries(JSON.parse(readFileSync(file, "utf8")) as Record<string, DeskRecord>) : []);
  const listeners = new Set<() => void>();
  const key = (dossierId: string, path: string) => `${dossierId}/${path}`;
  return {
    of: (dossierId, path) => records.get(key(dossierId, path)) ?? NONE,
    set: (dossierId, path, record) => {
      if (record === undefined) records.delete(key(dossierId, path));
      else records.set(key(dossierId, path), record);
      // Shown even when the file can't be saved (the error still reaches the caller).
      try {
        if (file) {
          writeFileSync(`${file}.tmp`, `${JSON.stringify(Object.fromEntries(records), null, 2)}\n`, { mode: 0o600 });
          renameSync(`${file}.tmp`, file);
        }
      } finally {
        for (const listener of listeners) listener();
      }
    },
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
};
