import { createHash } from "node:crypto";
import { existsSync, linkSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, sep } from "node:path";
import { applyTextChanges, ANALYST_NOTES, isFieldNote, type NoteAuthor, placeOf } from "@capinaut/contracts";
import { guardAnalystNote, guardSessionWrite, type Version } from "./analyst-guard.ts";
import { renderMarkers, stripMarkers } from "./analyst-markers.ts";
import { backoff } from "./backoff.ts";
import { fieldNoteFileOf, fieldNotePathOf, isFieldNoteFile, isPrivateFile, numbered } from "./field-notes.ts";
import { watchFolder } from "./folder-watch.ts";
import { type NoteHome, noteHome } from "./note-home.ts";
import { describeNote } from "./notes.ts";
import { isSignedOrDraft } from "./session-kinds.ts";
import type { Store } from "./store.ts";

// What a harness writes in a Dossier's folder comes into the store as
// changes. The research folder stays the plain Markdown harnesses read and
// write; the store adds who wrote what, and when. What comes in is evidence
// (`notes/` and `calcs/`), Field Notes, and the analyst's signed files and
// drafts (Theses, earlier versions, Decisions).
// Analyst edits write back with markers after a short pause or before tool
// calls; each file's last disk version is tracked so disk edits merge cleanly.
// A session's write can't undo the analyst's text: it is kept, and the file is
// written again with it. What a session may not write at all, which follows
// from its kind (session-kinds.ts), is undone whole: the file is as it was, and
// what was written is put in the Dossier's `.scratch/undone/`, in case it was
// the analyst's own, made while the session's command ran.

// Analyst notes (the research folder's top-level `notes/`) come in the same way,
// under `ANALYST_NOTES` in place of a Dossier's id, and so do Field Notes (a
// Dossier's `field-notes/`). All of one is the analyst's, so its file carries no authorship markers, and whatever a session
// gets into the folder is guarded: their text is kept in an edit, a deleted
// note is put back, and any write there is told (`onKept`). This holds when a
// change is attributed to a session; one that can't be is a change on disk.

// A Field Note's file moves between `field-notes/` and `field-notes/private/`
// (never sent to the agent), while its path here stays (field-notes.ts). It's
// moved by one rename, so its text is never in both, and before the store
// records it: stopped in between, the next sync finds it where it went.

export interface ResearchFilesOptions {
  /** A file in the research folder's `mandates/`, or a Dossier's `dossier.md`, changed on disk; called once the store has it. */
  readonly onMandatesChanged?: () => void;
  readonly researchFolder: string;
  readonly store: Store;
  /** Who made the change found in this file, last modified at `mtime`, to `text` (as on disk, with markers; none when removed). */
  readonly attribute: (dossierId: string, path: string, mtime: Date, text?: string) => NoteAuthor;
  readonly stateFile?: string;
  readonly writeDelayMs?: number;
  /** A file or folder couldn't be written, read or watched; it's tried again. */
  readonly onWriteError?: (path: string, error: unknown) => void;
  /**
   * A session's write would have deleted or changed `kept` characters of the analyst's text; they were kept.
   * For an Analyst note or a Field Note, any session's write there: `kept` is 0 when it only added text, or a file.
   */
  readonly onKept?: (dossierId: string, path: string, author: NoteAuthor, kept: number) => void;
  /** Whether a session may write a file of its Dossier's. Without it, every one but the analyst's own. */
  readonly mayWrite?: (sessionId: string, path: string) => boolean;
  /** A session's change to a file it may not write was undone. `savedAs`: where what it wrote is, from the Dossier's folder; none for a deletion. */
  readonly onUndone?: (dossierId: string, path: string, author: NoteAuthor, savedAs?: string) => void;
}

export interface CreateOptions {
  /** Where the file goes, from its Dossier's folder, when not at its path: a private Field Note. */
  readonly place?: string;
  /** Kept with the change, so a retry finds what it made. */
  readonly requestId?: string | undefined;
  /** A deleted file can have the name: this is its next version. */
  readonly again?: boolean;
}

export interface ResearchFiles {
  /** Brings the store up to date with the folder: every Dossier, or one. */
  readonly sync: (dossierId?: string) => void;
  /** Syncs a Dossier whenever its folder changes on disk; returns a stop function. */
  readonly watch: (options?: { readonly debounceMs?: number }) => () => void;
  readonly edited: (dossierId: string, path: string) => void;
  /** Writes pending edits now; false if some couldn't be written (they're retried). */
  readonly flush: (dossierId?: string) => boolean;
  /** Puts a file removed on disk back, with its last text, as `author`'s change; false if there's nothing to restore. */
  readonly restore: (dossierId: string, path: string, author: NoteAuthor) => boolean;
  /** Writes a new file, as `author`'s change; false when there's a file (or was one) by that name. */
  readonly create: (dossierId: string, path: string, text: string, author: NoteAuthor, options?: CreateOptions) => boolean;
  /**
   * Makes a Field Note private, or no longer, by moving its file, as `author`'s change; its edits not on disk yet
   * follow it there. False when it's deleted; throws, with nothing moved, when it can't be.
   */
  readonly move: (dossierId: string, path: string, isPrivate: boolean, author: NoteAuthor, requestId?: string) => boolean;
  /** Deletes a file, as `author`'s change; what's on disk comes in first, so its last text is kept. */
  readonly remove: (dossierId: string, path: string, author: NoteAuthor) => void;
  /** What a file on disk says, without the Host's marks; undefined when there's none. Throws when it can't be read. */
  readonly read: (dossierId: string, path: string) => string | undefined;
  /**
   * Makes a file say `text`, or with undefined deletes it, on disk and in the store before it returns, as `author`'s
   * change; one that says so on disk already comes in as theirs. Throws when it couldn't be.
   */
  readonly set: (dossierId: string, path: string, text: string | undefined, author: NoteAuthor) => void;
  /** Stops pending writes and retries; call after the last flush, before the store closes. */
  readonly close: () => void;
}

const sameHeads = (a: ReadonlyArray<string> | undefined, b: ReadonlyArray<string> | undefined) =>
  a !== undefined && b !== undefined && a.length === b.length && [...a].sort().join() === [...b].sort().join();

const digest = (text: string) => createHash("sha256").update(text).digest("hex");

/** Where what a session wrote in a file it may not write is put, from its Dossier's folder. */
const UNDONE = ".scratch/undone";

const TEMP = ".capinaut-write";
const tempOf = (full: string) => `${full}${TEMP}`;

export const makeResearchFiles = (options: ResearchFilesOptions): ResearchFiles => {
  const { researchFolder, store } = options;
  const directoryOf = (dossierId: string) => join(researchFolder, noteHome(dossierId).directory);
  const exists = (dossierId: string) => dossierId === ANALYST_NOTES || store.dossier(dossierId) !== undefined;
  const ownedByAnalyst = (dossierId: string, path: string) => noteHome(dossierId).analystsOwn(path);
  /** Whether a change by `author` is undone whole. Analyst notes and Field Notes are guarded instead: what's added to them stays. */
  const undoes = (dossierId: string, path: string, author: NoteAuthor) =>
    author._tag === "Agent" &&
    dossierId !== ANALYST_NOTES &&
    !isFieldNote(path) &&
    (isSignedOrDraft(path) || (author.sessionId !== undefined && options.mayWrite?.(author.sessionId, path) === false));
  /** Where files the store doesn't have yet are, when not at their paths. */
  const newPlaces = new Map<string, string>();
  /** Where a file is on disk, from its Dossier's folder. */
  const placeOfFile = (dossierId: string, path: string) =>
    store.fileHeads(dossierId, path) === undefined ? (newPlaces.get(`${dossierId}/${path}`) ?? path) : store.fileAt(dossierId, path);
  const fullOf = (dossierId: string, path: string) => join(directoryOf(dossierId), placeOfFile(dossierId, path));
  /** A file's text as it's written: with the analyst's passages marked, for sessions to leave alone. */
  const written = (dossierId: string, path: string, text: string) =>
    ownedByAnalyst(dossierId, path) ? text : renderMarkers(text, store.authorship(dossierId, path), describeNote(path, text).bodyStart);

  /**
   * What's at a path; undefined when nothing is, or a link to nothing (an editor's lock) or to itself.
   * Any other error is thrown: what can't be looked at now is still there, and taken for gone, its
   * notes would be deleted.
   */
  const statOf = (full: string) => {
    try {
      return statSync(full);
    } catch (error) {
      if (["ENOENT", "ENOTDIR", "ELOOP"].includes((error as NodeJS.ErrnoException).code ?? "")) return undefined;
      throw error;
    }
  };
  const isGone = (full: string) => {
    try {
      return statOf(full) === undefined;
    } catch {
      return false;
    }
  };
  const isNote = (full: string) => {
    try {
      return statOf(full)?.isFile() === true;
    } catch {
      return true; // not readable now: left as it is
    }
  };
  const onDisk = (dossierId: string) => {
    const found: Array<string> = [];
    const home = noteHome(dossierId);
    for (const folder of home.folders) {
      const dir = join(directoryOf(dossierId), folder);
      // One that can't be looked at stops the sync, which is tried again.
      if (statOf(dir) === undefined) continue;
      for (const file of readdirSync(dir)) {
        if (home.isNoteFile(file) && isNote(join(dir, file))) found.push(`${folder}/${file}`);
      }
    }
    for (const file of statOf(directoryOf(dossierId)) === undefined ? [] : readdirSync(directoryOf(dossierId))) {
      if (home.isOwnFile(file) && isNote(join(directoryOf(dossierId), file))) found.push(file);
    }
    return found.sort();
  };

  // `merged`: the disk holds a session's write whose analyst text was kept (the digest of that text).
  // It's already in the store at `version`, so it isn't merged again; the file is written over.
  // `guarding`: a session's write (the digest of the disk text) was being merged, keeping the
  // analyst's text, when the state was last saved. Found on disk at the next sync, it is merged
  // again as that session's write: against the note as it is, so it is kept again, not undone.
  // `restoring`: a removed note was being put back on disk, as this author's change; found there
  // with its last text after a crash, it comes in as theirs. So does a new file; `request`: the one that made it.
  // `moving`: a Field Note's file was being moved there, as this author's change.
  type DiskState = {
    readonly version: ReadonlyArray<string>;
    readonly writing?: ReadonlyArray<string>;
    readonly merged?: string;
    readonly guarding?: { readonly digest: string; readonly author: NoteAuthor; readonly kept?: number };
    readonly restoring?: NoteAuthor;
    readonly request?: string;
    readonly moving?: { readonly to: string; readonly author: NoteAuthor; readonly request?: string };
  };
  const diskVersions = new Map<string, DiskState>(
    options.stateFile && existsSync(options.stateFile)
      ? Object.entries(JSON.parse(readFileSync(options.stateFile, "utf8")) as Record<string, DiskState>)
      : [],
  );
  // Memory is what this process knows about the disk. A failed save leaves the state file behind
  // (`unsaved`); it is saved again before the next sync, and so before any write.
  let unsaved = false;
  let closed = false;
  const saveState = () => {
    if (!options.stateFile) return;
    unsaved = true;
    writeFileSync(`${options.stateFile}.tmp`, `${JSON.stringify(Object.fromEntries(diskVersions), null, 2)}\n`, { mode: 0o600 });
    renameSync(`${options.stateFile}.tmp`, options.stateFile);
    unsaved = false;
  };
  // Before the store changes: throws if the state file can't be saved, so nothing comes in that
  // couldn't be recorded. Memory hasn't changed, so a failure here leaves nothing unsaved.
  const checkState = () => {
    const was = unsaved;
    try {
      saveState();
    } catch (error) {
      unsaved = was;
      throw error;
    }
  };
  const setDiskVersion = (key: string, heads: ReadonlyArray<string> | undefined, merged?: string) => {
    const entry = diskVersions.get(key);
    if (entry === undefined && heads === undefined) return;
    if (!entry?.writing && !entry?.guarding && !entry?.restoring && !entry?.moving && entry?.merged === merged && sameHeads(entry?.version, heads)) return;
    if (heads === undefined) diskVersions.delete(key);
    else {
      diskVersions.set(key, { version: heads, ...(merged ? { merged } : {}) });
    }
    saveState();
  };
  const removeTemp = (full: string) => {
    try {
      rmSync(tempOf(full), { force: true });
    } catch {
      // Left for the next sync: with `writing` resolved, a temp file means nothing.
    }
  };
  const writes = new Map<string, { readonly dossierId: string; readonly path: string; timer: ReturnType<typeof setTimeout> }>();
  const cancelWrite = (key: string) => {
    clearTimeout(writes.get(key)?.timer);
    writes.delete(key);
  };
  const schedule = (dossierId: string, path: string) => {
    if (closed) return;
    const key = `${dossierId}/${path}`;
    cancelWrite(key);
    const timer = setTimeout(() => writeOut(dossierId, path), options.writeDelayMs ?? 700);
    timer.unref?.();
    writes.set(key, { dossierId, path, timer });
  };

  const tellKept = (dossierId: string, path: string, author: NoteAuthor, kept: number) => {
    try {
      options.onKept?.(dossierId, path, author, kept);
    } catch (error) {
      options.onWriteError?.(join(directoryOf(dossierId), path), error);
    }
  };

  const tellUndone = (dossierId: string, path: string, author: NoteAuthor, savedAs?: string) => {
    try {
      options.onUndone?.(dossierId, path, author, savedAs);
    } catch (error) {
      options.onWriteError?.(join(directoryOf(dossierId), path), error);
    }
  };
  /** Puts what was written in a file, before it's undone, in the Dossier's `.scratch/undone/`; returns where. */
  const saveUndone = (dossierId: string, path: string, raw: string): string => {
    const name = path.replaceAll("/", "-");
    mkdirSync(join(directoryOf(dossierId), UNDONE), { recursive: true });
    for (let n = 1; ; n++) {
      const file = `${UNDONE}/${numbered(name, n)}`;
      const full = join(directoryOf(dossierId), file);
      if (!existsSync(full)) writeFileSync(full, raw);
      // The same text, undone before: as good.
      else if (readFileSync(full, "utf8") !== raw) continue;
      return file;
    }
  };

  /**
   * Crash recovery: `writing` is saved once the temp file is complete, and the rename removes it.
   * A temp file left over means the disk is still at `version`. Without one, the disk got
   * `writing`, unless the store lost it (false): then the file is taken as it is.
   */
  const settleWrite = (dossierId: string, path: string, full: string): boolean => {
    const key = `${dossierId}/${path}`;
    const entry = diskVersions.get(key);
    if (entry?.writing) {
      const renamed = !existsSync(tempOf(full));
      if (renamed && store.fileTextAt(dossierId, path, entry.writing) === undefined) return false;
      // Resolved now, so a later disk change isn't mistaken for this crash.
      setDiskVersion(key, renamed ? entry.writing : entry.version, renamed ? undefined : entry.merged);
    }
    // Only once `writing` is resolved: before that, the temp file is the evidence.
    removeTemp(full);
    return true;
  };

  /** `by`: whose a change found is, when that's known. */
  const syncFile = (dossierId: string, path: string, allowSchedule = true, by?: NoteAuthor): boolean => {
    const analystsOwn = ownedByAnalyst(dossierId, path);
    const full = fullOf(dossierId, path);
    const key = `${dossierId}/${path}`;
    if (unsaved) saveState();
    let raw: string;
    let text: string;
    let mtime: Date;
    let changedAt: Date;
    let ctime: Date;
    try {
      raw = readFileSync(full, "utf8");
      // An Analyst note has no markers of ours: any in it are the analyst's text.
      text = analystsOwn ? raw : stripMarkers(raw);
      const stat = statSync(full);
      mtime = stat.mtime;
      ctime = stat.ctime;
      // A file moved or copied in can keep its old time, which would hide whose change it is.
      changedAt = analystsOwn && stat.ctime > mtime ? stat.ctime : mtime;
    } catch {
      return false;
    }
    const lost = !settleWrite(dossierId, path, full);
    const known = lost ? undefined : diskVersions.get(key)?.version;
    const current = store.fileText(dossierId, path);
    const heads = store.fileHeads(dossierId, path);
    const atDisk = known === undefined ? undefined : sameHeads(known, heads) ? current : store.fileTextAt(dossierId, path, known);
    const textDigest = digest(text);
    const resumed = diskVersions.get(key)?.guarding;
    const authorOf = (): NoteAuthor => {
      if (resumed?.digest === textDigest) return resumed.author;
      if (by !== undefined) return by;
      const author = options.attribute(dossierId, path, changedAt, raw);
      // One put there with its old time is still a change now, when it's by a session that may not make it.
      const moved = author._tag === "Agent" || ctime <= changedAt ? author : options.attribute(dossierId, path, ctime, raw);
      return undoes(dossierId, path, moved) ? moved : author;
    };
    // The file is left as the Host has it: written over, or gone when there's none.
    const undo = (author: NoteAuthor): true => {
      const savedAs = saveUndone(dossierId, path, raw);
      if (current === undefined) rmSync(full, { force: true });
      else setDiskVersion(key, heads, textDigest);
      tellUndone(dossierId, path, author, savedAs);
      if (current !== undefined && allowSchedule) writeOut(dossierId, path);
      return true;
    };
    // Who wrote what in a version is only worked out if the guard needs it.
    const lazy = (at: ReadonlyArray<string>, atText: string): Version => {
      let authorship: Version["authorship"] | undefined;
      return {
        text: atText,
        get authorship() {
          return (authorship ??= store.authorshipAt(dossierId, path, at));
        },
      };
    };
    // A session's write is guarded: applied to the note as the Host has it (`now`, at `heads`),
    // keeping the analyst's text. `seen`: the version on disk the session could have read, at
    // `seenAt`. True when the file was written over at once.
    const guarded = (now: Version, author: NoteAuthor, seen: Version = now, seenAt: ReadonlyArray<string> = heads!): boolean => {
      // Saved before the store changes, so a crash before the outcome is saved doesn't leave the
      // session's text to come in as a disk change that undoes the analyst's.
      const guard = (analystsOwn ? guardAnalystNote : guardSessionWrite)(now, text, seen);
      // Resumed after a crash: what the session was told is what it was first found to be.
      const kept = resumed?.digest === textDigest && resumed.kept !== undefined ? resumed.kept : guard.kept;
      const was = diskVersions.get(key);
      const wasUnsaved = unsaved;
      diskVersions.set(key, { ...(was ?? { version: heads! }), guarding: { digest: textDigest, author, kept } });
      try {
        saveState();
      } catch (error) {
        if (was) diskVersions.set(key, was);
        else diskVersions.delete(key);
        unsaved = wasUnsaved;
        throw error;
      }
      const merged = store.editFile(dossierId, path, guard.onSeen ? seenAt : heads!, guard.changes, author, { at: mtime });
      // The disk holds `text`; when the store's version differs, the file is written over now.
      const differs = applyTextChanges(guard.onSeen ? seen.text : now.text, guard.changes) !== text;
      setDiskVersion(key, merged, differs ? textDigest : undefined);
      if (kept || analystsOwn) tellKept(dossierId, path, author, kept);
      if (allowSchedule && store.fileText(dossierId, path) !== text) {
        writeOut(dossierId, path);
        return true;
      }
      return false;
    };
    // A merge left from a crash whose text is no longer on disk is over.
    if (resumed !== undefined && resumed.digest !== textDigest && known !== undefined) setDiskVersion(key, known, diskVersions.get(key)?.merged);
    if (current === undefined || atDisk === undefined) {
      // The note as the Host has it, also when it was removed on disk or the disk version is unknown.
      const existing = current ?? store.removedText(dossierId, path);
      const restoring = diskVersions.get(key)?.restoring;
      const restored = restoring !== undefined && (existing ?? text) === text;
      const author = current === text ? undefined : restored ? restoring : authorOf();
      if (author !== undefined && !restored && undoes(dossierId, path, author)) return undo(author);
      // A session's write with nothing known of the version it came from: read against that note.
      if (existing !== undefined && heads && author?._tag === "Agent") {
        if (guarded(lazy(heads, existing), author)) return true;
      } else {
        if (author) {
          checkState();
          const request = restoring === author ? diskVersions.get(key)?.request : undefined;
          store.writeFile(dossierId, path, text, author, mtime, { place: placeOfFile(dossierId, path), ...(request ? { requestId: request } : {}) });
          if (analystsOwn && author._tag === "Agent") tellKept(dossierId, path, author, 0);
        }
        setDiskVersion(key, store.fileHeads(dossierId, path));
        return true;
      }
    } else if (atDisk !== text && diskVersions.get(key)?.merged !== textDigest) {
      // Already in the store (merged before a state save failed, or the same text written on both sides).
      if (current === text) setDiskVersion(key, heads);
      else {
        const author = authorOf();
        if (undoes(dossierId, path, author)) return undo(author);
        if (author._tag === "Agent") {
          // The session read the file as last written, unless this is a merge resumed after a crash:
          // then the analyst's text is kept again, though the session's own text can come out a
          // little differently.
          const now = lazy(heads!, current);
          const fresh = resumed?.digest === textDigest || sameHeads(known, heads);
          if (fresh ? guarded(now, author) : guarded(now, author, lazy(known!, atDisk), known!)) return true;
        } else {
          // A state file that can't be saved stops the merge here, so it can't be merged twice.
          checkState();
          setDiskVersion(key, store.writeFileAt(dossierId, path, known!, text, author, mtime));
        }
      }
    }
    // Marker-only disk changes aren't rewritten immediately (to avoid breaking a running session's Edit); pending edits go out.
    const disk = diskVersions.get(key);
    if (allowSchedule && (disk?.merged || !sameHeads(disk?.version, store.fileHeads(dossierId, path))) && !writes.has(key)) {
      schedule(dossierId, path);
    }
    return true;
  };

  const writeOut = (dossierId: string, path: string, tries = 3): boolean => {
    const key = `${dossierId}/${path}`;
    cancelWrite(key);
    const full = fullOf(dossierId, path);
    const temp = tempOf(full);
    const onDisk = () => {
      try {
        return readFileSync(full, "utf8");
      } catch {
        return undefined;
      }
    };
    try {
      // Not readable: written later. Gone: the sync removes it, and there's nothing stale to read.
      if (!syncFile(dossierId, path, false)) {
        if (isGone(full)) {
          // Put back now, when a session took it: a tool call may be waiting to read it.
          if (ownedByAnalyst(dossierId, path)) syncDossier(dossierId);
          return true;
        }
        options.onWriteError?.(full, new Error("The note can't be read, so the analyst's edits wait to be written"));
        schedule(dossierId, path);
        return false;
      }
      const synced = onDisk();
      const text = store.fileText(dossierId, path);
      const heads = store.fileHeads(dossierId, path);
      const entry = diskVersions.get(key);
      const known = entry?.version;
      if (text === undefined || !heads || !known || (sameHeads(heads, known) && !entry?.merged)) return true;
      writeFileSync(temp, written(dossierId, path, text));
      // Recovery reads `writing` from the state file, so it's only kept once saved there.
      const kept = entry?.merged ? { merged: entry.merged } : {};
      diskVersions.set(key, { version: known, writing: heads, ...kept });
      try {
        saveState();
      } catch (error) {
        diskVersions.set(key, { version: known, ...kept });
        unsaved = false; // memory is back to what the file has
        throw error;
      }
      // Changed since the sync (a session's call writing it): not written over. It's synced, and
      // the analyst's edits written again on top.
      if (onDisk() !== synced) {
        diskVersions.set(key, { version: known, ...kept });
        try {
          saveState();
          removeTemp(full);
        } catch {
          // `unsaved` stays set, and so does the temp file: to recovery, the disk is still at `version`.
        }
        if (tries > 1) return writeOut(dossierId, path, tries - 1);
        schedule(dossierId, path);
        return false;
      }
      renameSync(temp, full);
      setDiskVersion(key, heads);
      return true;
    } catch (error) {
      // Until `writing` is saved, a temp file is only litter; after, recovery needs it.
      if (!diskVersions.get(key)?.writing) removeTemp(full);
      options.onWriteError?.(full, error);
      schedule(dossierId, path);
      return false;
    }
  };

  const flushWrites = (dossierId?: string): boolean => {
    const pending = [...writes.values()].filter((e) => dossierId === undefined || e.dossierId === dossierId);
    let ok = true;
    if (unsaved && (dossierId === undefined || pending.length > 0)) {
      try {
        saveState();
      } catch (error) {
        options.onWriteError?.(options.stateFile!, error);
        return false; // each write would fail the same way; their timers retry them
      }
    }
    for (const e of pending) ok = writeOut(e.dossierId, e.path) && ok;
    return ok;
  };

  // A Dossier that failed to sync, or a file in it, is synced again until it works, so a disk change isn't left out.
  const resyncs = new Map<string, { readonly wait: ReturnType<typeof backoff>; timer?: ReturnType<typeof setTimeout> | undefined }>();
  const resync = (dossierId: string) => {
    const entry = resyncs.get(dossierId) ?? { wait: backoff(options.writeDelayMs ?? 700) };
    if (closed || entry.timer !== undefined) return;
    entry.timer = setTimeout(() => {
      entry.timer = undefined;
      sync(dossierId);
      if (entry.timer === undefined) resyncs.delete(dossierId);
    }, entry.wait.next());
    entry.timer.unref?.();
    resyncs.set(dossierId, entry);
  };
  /** Some of a file isn't a session's: it's put back when a session takes it away. */
  const notOnlySessions = (dossierId: string, path: string) => store.authorship(dossierId, path).some((r) => r.author._tag !== "Agent");

  /**
   * The Field Note that isn't private whose text, to the letter, is in this private file: moved or copied there.
   * `gone`: only one whose own file isn't there.
   */
  const madePrivate = (dossierId: string, file: string, gone?: ReadonlyArray<string>): string | undefined => {
    if (dossierId === ANALYST_NOTES || !isPrivateFile(file)) return undefined;
    let text: string;
    try {
      text = readFileSync(join(directoryOf(dossierId), file), "utf8");
    } catch {
      return undefined;
    }
    return store.files(dossierId).find((path) => {
      if (!isFieldNoteFile(path) || isPrivateFile(store.fileAt(dossierId, path)) || gone?.includes(store.fileAt(dossierId, path))) return false;
      const version = diskVersions.get(`${dossierId}/${path}`)?.version;
      return store.fileText(dossierId, path) === text || (version !== undefined && store.fileTextAt(dossierId, path, version) === text);
    });
  };

  /**
   * A Field Note's file someone moved into `field-notes/private/`, or out of it: to `file`. A session's move out is
   * undone. One in always stands: sessions are refused it, so it's the analyst's, found while a session's call runs.
   */
  const movedTo = (dossierId: string, path: string, file: string) => {
    const key = `${dossierId}/${path}`;
    const from = fullOf(dossierId, path);
    const to = join(directoryOf(dossierId), file);
    settleWrite(dossierId, path, from);
    const moving = diskVersions.get(key)?.moving;
    const own = moving?.to === file ? moving : undefined;
    const author: NoteAuthor = own?.author ?? (isPrivateFile(file) ? { _tag: "Disk" } : options.attribute(dossierId, path, statOf(to)?.ctime ?? new Date()));
    if (author._tag === "Agent" && notOnlySessions(dossierId, path)) {
      mkdirSync(dirname(from), { recursive: true });
      renameSync(to, from);
      tellKept(dossierId, path, author, store.fileText(dossierId, path)?.length ?? 0);
      return;
    }
    recordMove(dossierId, path, file, author, own?.request);
  };

  /** Records in the store that a file moved, and that the disk is still at the text it was. */
  const recordMove = (dossierId: string, path: string, file: string, author: NoteAuthor, requestId?: string) => {
    store.moveFile(dossierId, path, file, author, { ...(requestId ? { requestId } : {}) });
    const key = `${dossierId}/${path}`;
    const { moving: _, ...entry } = diskVersions.get(key) ?? { version: [] };
    const heads = store.fileHeads(dossierId, path)!;
    const same = !entry.merged && store.fileTextAt(dossierId, path, entry.version) === store.fileText(dossierId, path);
    diskVersions.set(key, same ? { ...entry, version: heads } : entry);
    try {
      saveState();
    } catch {
      // `unsaved` stays set: saved again before the next sync. The file has moved, whatever the state file says.
    }
  };

  /** The path of a file found on disk: its own, unless it's a Field Note's, which can be elsewhere. */
  const pathOfFile = (dossierId: string, file: string, present: ReadonlyArray<string>): string => {
    const known = store.pathAt(dossierId, file);
    if (known !== undefined || dossierId === ANALYST_NOTES || !isFieldNoteFile(file)) return known ?? file;
    // One that was there and isn't any more moved here: as the Host moved it, to the same name in the other folder,
    // or made private by another name.
    const moving = [...diskVersions].find(([key, entry]) => key.startsWith(`${dossierId}/`) && entry.moving?.to === file)?.[0].slice(dossierId.length + 1);
    const other = store.pathAt(dossierId, fieldNoteFileOf(file, !isPrivateFile(file)));
    const moved = [moving, other, madePrivate(dossierId, file, present)].find((path) => path !== undefined && store.fileText(dossierId, path) !== undefined && !present.includes(store.fileAt(dossierId, path)));
    if (moved !== undefined) {
      movedTo(dossierId, moved, file);
      return moved;
    }
    // A new one. Another Field Note can have its name, in the other folder or deleted.
    for (let n = 1; ; n++) {
      const path = numbered(fieldNotePathOf(file), n);
      const key = `${dossierId}/${path}`;
      if (store.fileHeads(dossierId, path) !== undefined || (newPlaces.get(key) ?? file) !== file) continue;
      newPlaces.set(key, file);
      return path;
    }
  };

  const syncDossier = (dossierId: string) => {
    if (!exists(dossierId)) return;
    if (unsaved) saveState();
    newPlaces.clear();
    const found = onDisk(dossierId);
    const present = found.map((file) => pathOfFile(dossierId, file, found));
    // Before these files are written over with what's kept in them.
    const copied = new Map<string, string>();
    found.forEach((file, i) => {
      const from = madePrivate(dossierId, file);
      if (from !== undefined) copied.set(present[i]!, from);
    });
    for (const path of present) {
      try {
        syncFile(dossierId, path, true, copied.has(path) ? { _tag: "Disk" } : undefined);
      } catch (error) {
        options.onWriteError?.(join(directoryOf(dossierId), path), error);
        resync(dossierId);
      }
    }
    for (const path of store.files(dossierId)) {
      if (present.includes(path)) continue;
      const key = `${dossierId}/${path}`;
      const full = fullOf(dossierId, path);
      if (isFieldNoteFile(path)) {
        // Moved since the folders were listed: found there next time.
        const other = fieldNoteFileOf(path, !isPrivateFile(store.fileAt(dossierId, path)));
        if (!isGone(full) || (store.pathAt(dossierId, other) === undefined && !isGone(join(directoryOf(dossierId), other)))) {
          resync(dossierId);
          continue;
        }
      }
      cancelWrite(key);
      removeTemp(full);
      try {
        // Its text is in a private file: put back, it would be there for sessions to read.
        const author: NoteAuthor = [...copied.values()].includes(path) ? { _tag: "Disk" } : options.attribute(dossierId, path, new Date());
        const text = store.fileText(dossierId, path);
        const undone = undoes(dossierId, path, author);
        if (text !== undefined && (undone || (ownedByAnalyst(dossierId, path) && author._tag === "Agent" && notOnlySessions(dossierId, path)))) {
          // The session may not delete it, or some of it isn't a session's, so it's put back. Not a deletion in its history: the note never went.
          if (!place(dossierId, path, text, author)) continue;
          if (undone) tellUndone(dossierId, path, author);
          else tellKept(dossierId, path, author, text.length);
          continue;
        }
        checkState();
        store.removeFile(dossierId, path, author);
        setDiskVersion(key, undefined);
      } catch (error) {
        options.onWriteError?.(join(directoryOf(dossierId), path), error);
        resync(dossierId);
      }
    }
  };

  const sync = (dossierId?: string) => {
    for (const id of dossierId === undefined ? [...store.dossierIds(), ANALYST_NOTES] : [dossierId]) {
      // One that can't be read is tried again; it stops neither the Host nor the others.
      try {
        syncDossier(id);
      } catch (error) {
        options.onWriteError?.(directoryOf(id), error);
        resync(id);
      }
    }
  };

  /** Whether what's called `name` in a Dossier's folder is one of its files, or a folder of them. */
  const holds = (home: NoteHome, name: string) => home.folders.includes(name) || home.isOwnFile(name);

  const watch = ({ debounceMs = 200 } = {}) => {
    const pending = new Set<string>();
    let mandates = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const flush = () => {
      timer = undefined;
      const ids = [...pending];
      pending.clear();
      for (const id of ids) sync(id);
      if (mandates) {
        mandates = false;
        options.onMandatesChanged?.();
      }
    };
    const stop = watchFolder(
      researchFolder,
      (path) => {
        const parts = path.split(sep);
        if (parts.at(-1)!.endsWith(TEMP)) return;
        if (path === "" || path === "dossiers") {
          // Any Dossier may have changed. With the whole folder gone, none is taken for emptied.
          if (isGone(join(researchFolder, "dossiers"))) return;
          for (const id of store.dossierIds()) pending.add(id);
          if (path === "") pending.add(ANALYST_NOTES);
          if (path === "") mandates = true;
        } else if (noteHome(ANALYST_NOTES).folders.includes(parts[0]!)) {
          pending.add(ANALYST_NOTES);
          if (parts[0] === "mandates") mandates = true;
        } else if (parts[0] === "dossiers" && parts.length === 3 && parts[2] === "dossier.md") {
          // It lists the Dossier's Mandates.
          mandates = true;
        } else if (parts[0] !== "dossiers" || (parts.length > 2 && !holds(noteHome(parts[1]!), parts[2]!))) return;
        else pending.add(parts[1]!);
        timer ??= setTimeout(flush, debounceMs);
      },
      { onError: (path, error) => options.onWriteError?.(path, error), ...(options.writeDelayMs ? { retryMs: options.writeDelayMs } : {}) },
    );
    return () => {
      if (timer !== undefined) clearTimeout(timer);
      stop();
    };
  };

  const restore = (dossierId: string, path: string, author: NoteAuthor): boolean => {
    const text = store.removedText(dossierId, path);
    return text !== undefined && place(dossierId, path, text, author);
  };

  const create: ResearchFiles["create"] = (dossierId, path, text, author, { place: file, requestId, again } = {}) => {
    if (store.fileHeads(dossierId, path) !== undefined && !(again && store.fileText(dossierId, path) === undefined)) return false;
    if (file === undefined) return place(dossierId, path, text, author, requestId);
    const key = `${dossierId}/${path}`;
    // Someone's file in either place has the name, or another note had it.
    if (store.pathsEverAt(dossierId, path).length > 0 || store.pathsEverAt(dossierId, file).length > 0) return false;
    if (existsSync(join(directoryOf(dossierId), path)) || existsSync(join(directoryOf(dossierId), file))) return false;
    newPlaces.set(key, file);
    try {
      return place(dossierId, path, text, author, requestId);
    } finally {
      newPlaces.delete(key);
    }
  };

  const move: ResearchFiles["move"] = (dossierId, path, isPrivate, author, requestId) => {
    const key = `${dossierId}/${path}`;
    // What's on disk comes in first. Not there: deleted, or moved by someone else, which the sync finds.
    if (!syncFile(dossierId, path, false)) {
      syncDossier(dossierId);
      if (store.fileText(dossierId, path) === undefined) return false;
      if (!syncFile(dossierId, path, false)) throw new Error(`Couldn't read ${path}`);
    }
    if (isPrivateFile(store.fileAt(dossierId, path)) === isPrivate) return true;
    const from = fullOf(dossierId, path);
    // Nor where another was: what cites that one by its place would open this.
    const free = (file: string) => store.pathsEverAt(dossierId, file).every((p) => p === path) && !existsSync(join(directoryOf(dossierId), file));
    // Back where it was, when that's free.
    let place = store.placesOf(dossierId, path).find((file) => isPrivateFile(file) === isPrivate && free(file));
    for (let n = 1; place === undefined; n++) {
      const file = numbered(fieldNoteFileOf(path, isPrivate), n);
      if (free(file)) place = file;
    }
    const to = join(directoryOf(dossierId), place);
    removeTemp(from);
    mkdirSync(dirname(to), { recursive: true });
    // Recorded first, so a crash after the file moved still brings it in as `author`'s.
    const { moving: _, ...was } = diskVersions.get(key) ?? { version: store.fileHeads(dossierId, path)! };
    const wasUnsaved = unsaved;
    diskVersions.set(key, { ...was, moving: { to: place, author, ...(requestId ? { request: requestId } : {}) } });
    try {
      saveState();
    } catch (error) {
      diskVersions.set(key, was);
      unsaved = wasUnsaved;
      throw error;
    }
    try {
      renameSync(from, to);
    } catch (error) {
      diskVersions.set(key, was);
      try {
        saveState();
      } catch {
        // `unsaved` stays set.
      }
      throw error;
    }
    recordMove(dossierId, path, place, author, requestId);
    if (was.merged || !sameHeads(diskVersions.get(key)?.version, store.fileHeads(dossierId, path))) schedule(dossierId, path);
    return true;
  };

  const remove = (dossierId: string, path: string, author: NoteAuthor) => {
    const full = fullOf(dossierId, path);
    const key = `${dossierId}/${path}`;
    // Something else may have changed it since the last sync: that text is what Restore brings back.
    syncFile(dossierId, path, false);
    cancelWrite(key);
    checkState();
    // The file first, then the store: stopped in between, the next sync finds it gone.
    rmSync(full, { force: true });
    removeTemp(full);
    store.removeFile(dossierId, path, author);
    setDiskVersion(key, undefined);
  };

  /** Puts a file on disk where there's none, and in the store as `author`'s change; false if something is there. */
  const place = (dossierId: string, path: string, text: string, author: NoteAuthor, requestId?: string): boolean => {
    const full = fullOf(dossierId, path);
    // Something put a file there since: that's the note now, not the old text.
    if (existsSync(full)) {
      syncFile(dossierId, path);
      return false;
    }
    // Recorded first, so a crash after the file is back still brings it in as `author`'s.
    const key = `${dossierId}/${path}`;
    const was = diskVersions.get(key);
    const wasUnsaved = unsaved;
    diskVersions.set(key, { version: store.fileHeads(dossierId, path) ?? [], restoring: author, ...(requestId ? { request: requestId } : {}) });
    try {
      saveState();
    } catch (error) {
      // A state file that can't be saved stops the restore before anything changes.
      if (was) diskVersions.set(key, was);
      else diskVersions.delete(key);
      unsaved = wasUnsaved;
      throw error;
    }
    // Not restored: the record goes (saved again before the next sync if this save fails).
    const forget = () => {
      if (!diskVersions.get(key)?.restoring) return;
      if (was) diskVersions.set(key, was);
      else diskVersions.delete(key);
      try {
        saveState();
      } catch {
        // `unsaved` stays set.
      }
    };
    // The file first, then the store: a change that only one of them got is found by the next sync.
    try {
      mkdirSync(dirname(full), { recursive: true });
      writeFileSync(tempOf(full), written(dossierId, path, text));
      // A link, unlike a rename, fails if a file was put there meanwhile.
      const placed = (() => {
        try {
          linkSync(tempOf(full), full);
          return true;
        } catch (error) {
          const code = (error as NodeJS.ErrnoException).code;
          if (code === "EEXIST") return false;
          // A file system without hard links.
          if (code !== "EPERM" && code !== "ENOTSUP" && code !== "EXDEV" && code !== "ENOSYS") throw error;
          if (existsSync(full)) return false;
          renameSync(tempOf(full), full);
          return true;
        }
      })();
      removeTemp(full);
      if (!placed) {
        // Someone else's file: not the restore's.
        forget();
        syncFile(dossierId, path);
        return false;
      }
    } catch (error) {
      removeTemp(full);
      forget();
      throw error;
    }
    store.writeFile(dossierId, path, text, author, undefined, { place: placeOfFile(dossierId, path), ...(requestId ? { requestId } : {}) });
    try {
      setDiskVersion(key, store.fileHeads(dossierId, path));
    } catch {
      // `unsaved` stays set. The file is there, so it isn't told as a failure: asked again, there'd be two.
    }
    return true;
  };

  const read = (dossierId: string, path: string): string | undefined => {
    const full = fullOf(dossierId, path);
    if (statOf(full) === undefined) return undefined;
    const raw = readFileSync(full, "utf8");
    return ownedByAnalyst(dossierId, path) ? raw : stripMarkers(raw);
  };

  const set: ResearchFiles["set"] = (dossierId, path, text, author) => {
    const now = read(dossierId, path);
    if (now !== undefined) syncFile(dossierId, path, false, author);
    if (text === undefined) {
      // Gone from disk already, the store takes it as gone too.
      if (now !== undefined || store.fileText(dossierId, path) !== undefined) remove(dossierId, path, author);
    } else if (now === undefined) {
      place(dossierId, path, text, author);
    } else if (now !== text) {
      if (store.fileText(dossierId, path) !== text) store.writeFileAt(dossierId, path, store.fileHeads(dossierId, path)!, text, author, undefined, { own: true });
      writeOut(dossierId, path);
    }
    if (read(dossierId, path) !== text || store.fileText(dossierId, path) !== text) throw new Error(`Couldn't write ${path}`);
  };

  const close = () => {
    closed = true;
    for (const key of [...writes.keys()]) cancelWrite(key);
    for (const { timer } of resyncs.values()) clearTimeout(timer);
    resyncs.clear();
  };

  const edited = (dossierId: string, path: string) => {
    // A Dossier's calc file fixed from an Analyst note is that Dossier's file.
    const at = dossierId === ANALYST_NOTES ? placeOf(path) : { dossierId, path };
    schedule(at.dossierId, at.path);
  };

  return { sync, watch, edited, flush: flushWrites, restore, create, move, remove, read, set, close };
};
