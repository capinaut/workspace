import { createHash } from "node:crypto";
import { existsSync, linkSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, sep } from "node:path";
import { ANALYST_NOTES, type NoteAuthor, placeOf } from "@capinaut/contracts";
import { applyChanges, guardAnalystNote, guardSessionWrite, type Version } from "./analyst-guard.ts";
import { renderMarkers, stripMarkers } from "./analyst-markers.ts";
import { backoff } from "./backoff.ts";
import { watchFolder } from "./folder-watch.ts";
import { noteHome } from "./note-home.ts";
import { describeNote } from "./notes.ts";
import type { Store } from "./store.ts";

// What a harness writes in a Dossier's folder comes into the store as
// changes. The research folder stays the plain Markdown harnesses read and
// write; the store adds who wrote what, and when. Only evidence lives here
// in slice 1: `notes/` and `calcs/`. Analyst-only parts (thesis, decisions,
// Field Notes) aren't harness output and aren't read.
// Analyst edits write back with markers after a short pause or before tool
// calls; each file's last disk version is tracked so disk edits merge cleanly.
// A session's write can't undo the analyst's text: it is kept, and the file is
// written again with it.

// Analyst notes (the research folder's top-level `notes/`) come in the same way,
// under `ANALYST_NOTES` in place of a Dossier's id. All of one is the
// analyst's, so its file carries no authorship markers, and whatever a session
// gets into the folder is guarded: their text is kept in an edit, a deleted
// note is put back, and any write there is told (`onKept`). This holds when a
// change is attributed to a session; one that can't be is a change on disk.

export interface ResearchFilesOptions {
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
   * For an Analyst note, any session's write there: `kept` is 0 when it only added text, or a file.
   */
  readonly onKept?: (dossierId: string, path: string, author: NoteAuthor, kept: number) => void;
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
  readonly create: (dossierId: string, path: string, text: string, author: NoteAuthor) => boolean;
  /** Deletes a file, as `author`'s change; what's on disk comes in first, so its last text is kept. */
  readonly remove: (dossierId: string, path: string, author: NoteAuthor) => void;
  /** Stops pending writes and retries; call after the last flush, before the store closes. */
  readonly close: () => void;
}

const sameHeads = (a: ReadonlyArray<string> | undefined, b: ReadonlyArray<string> | undefined) =>
  a !== undefined && b !== undefined && a.length === b.length && [...a].sort().join() === [...b].sort().join();

const digest = (text: string) => createHash("sha256").update(text).digest("hex");

const TEMP = ".capinaut-write";
const tempOf = (full: string) => `${full}${TEMP}`;

export const makeResearchFiles = (options: ResearchFilesOptions): ResearchFiles => {
  const { researchFolder, store } = options;
  const directoryOf = (dossierId: string) => join(researchFolder, noteHome(dossierId).directory);
  const exists = (dossierId: string) => dossierId === ANALYST_NOTES || store.dossier(dossierId) !== undefined;
  /** A file's text as it's written: with the analyst's passages marked, for sessions to leave alone. */
  const written = (dossierId: string, path: string, text: string) =>
    noteHome(dossierId).analystsOwn ? text : renderMarkers(text, store.authorship(dossierId, path), describeNote(path, text).bodyStart);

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
    for (const kind of home.kinds) {
      const dir = join(directoryOf(dossierId), kind);
      // One that can't be looked at stops the sync, which is tried again.
      if (statOf(dir) === undefined) continue;
      for (const file of readdirSync(dir)) {
        if (home.isNoteFile(file) && isNote(join(dir, file))) found.push(`${kind}/${file}`);
      }
    }
    return found.sort();
  };

  // `merged`: the disk holds a session's write whose analyst text was kept (the digest of that text).
  // It's already in the store at `version`, so it isn't merged again; the file is written over.
  // `guarding`: a session's write (the digest of the disk text) was being merged, keeping the
  // analyst's text, when the state was last saved. Found on disk at the next sync, it is merged
  // again as that session's write: against the note as it is, so it is kept again, not undone.
  // `restoring`: a removed note was being put back on disk, as this author's change; found there
  // with its last text after a crash, it comes in as theirs.
  type DiskState = {
    readonly version: ReadonlyArray<string>;
    readonly writing?: ReadonlyArray<string>;
    readonly merged?: string;
    readonly guarding?: { readonly digest: string; readonly author: NoteAuthor; readonly kept?: number };
    readonly restoring?: NoteAuthor;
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
    if (!entry?.writing && !entry?.guarding && !entry?.restoring && entry?.merged === merged && sameHeads(entry?.version, heads)) return;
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

  const syncFile = (dossierId: string, path: string, allowSchedule = true): boolean => {
    const { analystsOwn } = noteHome(dossierId);
    const full = join(directoryOf(dossierId), path);
    const key = `${dossierId}/${path}`;
    if (unsaved) saveState();
    let raw: string;
    let text: string;
    let mtime: Date;
    let changedAt: Date;
    try {
      raw = readFileSync(full, "utf8");
      // An Analyst note has no markers of ours: any in it are the analyst's text.
      text = analystsOwn ? raw : stripMarkers(raw);
      const stat = statSync(full);
      mtime = stat.mtime;
      // A file moved or copied in can keep its old time, which would hide whose change it is.
      changedAt = analystsOwn && stat.ctime > mtime ? stat.ctime : mtime;
    } catch {
      return false;
    }
    // Crash recovery: `writing` is saved once the temp file is complete, and the rename removes it.
    // A temp file left over means the disk is still at `version`. Without one, the disk got
    // `writing`, unless the store lost it: then the file is taken as it is.
    const entry = diskVersions.get(key);
    let lost = false;
    if (entry?.writing) {
      const renamed = !existsSync(tempOf(full));
      lost = renamed && store.fileTextAt(dossierId, path, entry.writing) === undefined;
      // Resolved now, so a later disk change isn't mistaken for this crash.
      if (!lost) setDiskVersion(key, renamed ? entry.writing : entry.version, renamed ? undefined : entry.merged);
    }
    // Only once `writing` is resolved: before that, the temp file is the evidence.
    if (!lost) removeTemp(full);
    const known = lost ? undefined : diskVersions.get(key)?.version;
    const current = store.fileText(dossierId, path);
    const heads = store.fileHeads(dossierId, path);
    const atDisk = known === undefined ? undefined : sameHeads(known, heads) ? current : store.fileTextAt(dossierId, path, known);
    const textDigest = digest(text);
    const resumed = diskVersions.get(key)?.guarding;
    const authorOf = () => (resumed?.digest === textDigest ? resumed.author : options.attribute(dossierId, path, changedAt, raw));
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
      const differs = applyChanges(guard.onSeen ? seen.text : now.text, guard.changes) !== text;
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
      const author = current === text ? undefined : restoring && (existing ?? text) === text ? restoring : authorOf();
      // A session's write with nothing known of the version it came from: read against that note.
      if (existing !== undefined && heads && author?._tag === "Agent") {
        if (guarded(lazy(heads, existing), author)) return true;
      } else {
        if (author) {
          checkState();
          store.writeFile(dossierId, path, text, author, mtime);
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
    const full = join(directoryOf(dossierId), path);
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
          if (noteHome(dossierId).analystsOwn) syncDossier(dossierId);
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
  const syncDossier = (dossierId: string) => {
    if (!exists(dossierId)) return;
    const present = onDisk(dossierId);
    for (const path of present) {
      try {
        syncFile(dossierId, path);
      } catch (error) {
        options.onWriteError?.(join(directoryOf(dossierId), path), error);
        resync(dossierId);
      }
    }
    for (const path of store.files(dossierId)) {
      if (present.includes(path)) continue;
      const key = `${dossierId}/${path}`;
      cancelWrite(key);
      removeTemp(join(directoryOf(dossierId), path));
      try {
        const author = options.attribute(dossierId, path, new Date());
        const text = store.fileText(dossierId, path);
        if (noteHome(dossierId).analystsOwn && author._tag === "Agent" && text !== undefined && store.authorship(dossierId, path).some((r) => r.author._tag !== "Agent")) {
          // Some of it isn't a session's, so it's put back. Not a deletion in its history: the note never went.
          if (place(dossierId, path, text, author)) tellKept(dossierId, path, author, text.length);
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

  const watch = ({ debounceMs = 200 } = {}) => {
    const pending = new Set<string>();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const flush = () => {
      timer = undefined;
      const ids = [...pending];
      pending.clear();
      for (const id of ids) sync(id);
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
        } else if (noteHome(ANALYST_NOTES).kinds.includes(parts[0]!)) pending.add(ANALYST_NOTES);
        else if (parts[0] !== "dossiers" || (parts.length > 2 && !noteHome(parts[1]!).kinds.includes(parts[2]!))) return;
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

  const create = (dossierId: string, path: string, text: string, author: NoteAuthor): boolean =>
    store.fileText(dossierId, path) === undefined && store.removedText(dossierId, path) === undefined && place(dossierId, path, text, author);

  const remove = (dossierId: string, path: string, author: NoteAuthor) => {
    const full = join(directoryOf(dossierId), path);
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
  const place = (dossierId: string, path: string, text: string, author: NoteAuthor): boolean => {
    const full = join(directoryOf(dossierId), path);
    // Something put a file there since: that's the note now, not the old text.
    if (existsSync(full)) {
      syncFile(dossierId, path);
      return false;
    }
    // Recorded first, so a crash after the file is back still brings it in as `author`'s.
    const key = `${dossierId}/${path}`;
    const was = diskVersions.get(key);
    const wasUnsaved = unsaved;
    diskVersions.set(key, { version: store.fileHeads(dossierId, path) ?? [], restoring: author });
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
    store.writeFile(dossierId, path, text, author);
    setDiskVersion(key, store.fileHeads(dossierId, path));
    return true;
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

  return { sync, watch, edited, flush: flushWrites, restore, create, remove, close };
};
