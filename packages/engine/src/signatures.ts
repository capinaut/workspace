import { existsSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { type NoteAuthor, placeOf } from "@capinaut/contracts";
import type { ResearchFiles } from "./research-files.ts";
import type { Store } from "./store.ts";

// What was signed, and signing's writes (docs/ui/slice-3.md#5-sign). A signed file changes only through Sign, so what
// it said then is kept here to tell a change from, and to put back. Signing writes several files: they're listed in a
// journal first, so a Host that stops halfway finishes them at its next start, or puts back what they said.

/** One signed version of a file. */
export interface Signature {
  readonly version: number;
  readonly signedAt: string;
  readonly device: string;
  readonly text: string;
  /** What it rests on, by path from the research folder: the version of each (`Store.fileHeads`) when it was signed. */
  readonly restsOn: Readonly<Record<string, ReadonlyArray<string>>>;
  /** What was signed: the draft, the proposal, or the signed file changed since. */
  readonly from?: string;
  /** The request that signed it: a retry finds what it did. */
  readonly request?: string;
}

/** A file signing writes; none `before` is a new one, none `after` a deleted one. */
export interface FileChange {
  readonly path: string;
  readonly before?: string | undefined;
  readonly after?: string | undefined;
}

interface Journal {
  readonly dossierId: string;
  /** The signed file's. */
  readonly path: string;
  readonly changes: ReadonlyArray<FileChange>;
  readonly signature: Signature;
  readonly author: NoteAuthor;
  /** `written`: all of it is, but the store may not be on disk. `undoing`: it couldn't be written, and not all of it is put back. */
  readonly state: "writing" | "written" | "undoing";
}

export interface Signatures {
  /** A file's signed versions, oldest first. */
  readonly of: (dossierId: string, path: string) => ReadonlyArray<Signature>;
  /** Writes a signed version: every file, or none when one can't be (it throws). `ready` comes first. */
  readonly write: (input: Omit<Journal, "state">) => void;
  /**
   * Resolves once nothing is being written. What a Host that stopped was writing, or one that couldn't undo it, is
   * finished or undone: at the start, before the research folder is synced.
   */
  readonly ready: () => Promise<void>;
}

export const makeSignatures = ({ dataDir, files, store }: { readonly dataDir: string; readonly files: Pick<ResearchFiles, "read" | "set">; readonly store: Pick<Store, "flush" | "endVersionAt"> }): Signatures => {
  const [file, journalFile] = [join(dataDir, "signatures.json"), join(dataDir, "signing.json")];
  const readJson = <A>(path: string): A | undefined => (existsSync(path) ? (JSON.parse(readFileSync(path, "utf8")) as A) : undefined);
  const writeJson = (path: string, value: unknown) => {
    writeFileSync(`${path}.tmp`, `${JSON.stringify(value, null, 2)}\n`, { mode: 0o600 });
    renameSync(`${path}.tmp`, path);
  };
  const records = new Map(Object.entries(readJson<Record<string, ReadonlyArray<Signature>>>(file) ?? {}));
  /** What a version rests on stays in those files' History as it was. */
  const keep = ({ restsOn }: Signature) => {
    for (const [named, heads] of Object.entries(restsOn)) {
      const place = placeOf(named);
      store.endVersionAt(place.dossierId, place.path, heads);
    }
  };
  for (const signature of [...records.values()].flat()) keep(signature);
  const keyOf = ({ dossierId, path }: { readonly dossierId: string; readonly path: string }) => `${dossierId}/${path}`;
  /** Adds a version's record, or takes it out. */
  const record = (journal: Journal, signed: boolean) => {
    const key = keyOf(journal);
    const was = records.get(key);
    const others = (was ?? []).filter((s) => s.version !== journal.signature.version);
    if (!signed && others.length === (was ?? []).length) return;
    records.set(key, signed ? [...others, journal.signature] : others);
    try {
      writeJson(file, Object.fromEntries(records));
    } catch (error) {
      if (was === undefined) records.delete(key);
      else records.set(key, was);
      throw error;
    }
    if (signed) keep(journal.signature);
  };

  const undo = (journal: Journal) => {
    for (const { path, before, after } of [...journal.changes].reverse()) {
      if (files.read(journal.dossierId, path) === after) files.set(journal.dossierId, path, before, journal.author);
    }
    record(journal, false);
  };
  const apply = (journal: Journal) => {
    try {
      // First, so a signed file never shows as changed since.
      record(journal, true);
      for (const { path, after } of journal.changes) files.set(journal.dossierId, path, after, journal.author);
      writeJson(journalFile, { ...journal, state: "written" });
    } catch (error) {
      // What isn't undone now is at the next start, and only that.
      try {
        writeJson(journalFile, { ...journal, state: "undoing" });
      } catch {
        // The disk may be full: undone all the same, and if that fails too, the next start goes by the texts.
      }
      undo(journal);
      rmSync(journalFile, { force: true });
      throw error;
    }
  };
  /** The store's own writes, which come later than the files'. */
  let settling: Promise<void> | undefined;
  const settle = () => {
    settling = store
      .flush()
      .then(() => rmSync(journalFile, { force: true }))
      // The journal stays, and says it's written.
      .catch(() => {})
      .finally(() => (settling = undefined));
  };

  const recover = () => {
    const journal = readJson<Journal>(journalFile);
    if (journal === undefined) return;
    const now = journal.changes.map((change) => ({ ...change, now: files.read(journal.dossierId, change.path) }));
    if (journal.state === "undoing") undo(journal);
    else if (journal.state === "written") {
      // One changed since is left as it is. The store may have lost the rest: they come in as the analyst's.
      record(journal, true);
      for (const { path, after, now: says } of now) if (says === after) files.set(journal.dossierId, path, after, journal.author);
    } else if (now.every(({ before, after, now: says }) => says === before || says === after)) apply(journal);
    else undo(journal);
    settle();
  };

  return {
    of: (dossierId, path) => records.get(keyOf({ dossierId, path })) ?? [],
    write: (input) => {
      const journal: Journal = { ...input, state: "writing" };
      writeJson(journalFile, journal);
      apply(journal);
      settle();
    },
    ready: async () => {
      await settling;
      recover();
      await settling;
    },
  };
};
