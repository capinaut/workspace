import { existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import type { AnalystTextKept } from "@capinaut/contracts";

// What a note says about the last session write that would have undone the
// analyst's text. It stays until the analyst next edits the note having seen it, and is
// kept in a file so a restart doesn't lose it.

/** `version`: the note's version when the text was kept; an edit made on an older one didn't see the notice. */
export type KeptNotice = AnalystTextKept & { readonly version?: ReadonlyArray<string> };

export interface NoteNotices {
  readonly kept: (dossierId: string, path: string) => KeptNotice | undefined;
  readonly setKept: (dossierId: string, path: string, notice: KeptNotice) => void;
  readonly clear: (dossierId: string, path: string) => void;
  /** Called after any notice changes. */
  readonly subscribe: (listener: () => void) => () => void;
}

export const makeNoteNotices = (file?: string): NoteNotices => {
  const notices = new Map<string, KeptNotice>(
    file && existsSync(file) ? Object.entries(JSON.parse(readFileSync(file, "utf8")) as Record<string, KeptNotice>) : [],
  );
  const listeners = new Set<() => void>();
  // The note shows the change even when the file can't be saved (the error still reaches the caller).
  const changed = () => {
    try {
      if (file) {
        writeFileSync(`${file}.tmp`, `${JSON.stringify(Object.fromEntries(notices), null, 2)}\n`, { mode: 0o600 });
        renameSync(`${file}.tmp`, file);
      }
    } finally {
      for (const listener of listeners) listener();
    }
  };
  const key = (dossierId: string, path: string) => `${dossierId}/${path}`;
  return {
    kept: (dossierId, path) => notices.get(key(dossierId, path)),
    setKept: (dossierId, path, notice) => {
      notices.set(key(dossierId, path), notice);
      changed();
    },
    clear: (dossierId, path) => {
      if (notices.delete(key(dossierId, path))) changed();
    },
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
};
