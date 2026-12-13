import { existsSync, readdirSync, readFileSync, renameSync, rmSync, statSync, watch as watchFs, writeFileSync } from "node:fs";
import { join, relative, sep } from "node:path";
import type { NoteAuthor } from "@capinaut/contracts";
import { renderMarkers, stripMarkers } from "./analyst-markers.ts";
import { describeNote } from "./notes.ts";
import type { Store } from "./store.ts";

// What a harness writes in a Dossier's folder comes into the store as
// changes. The research folder stays the plain Markdown harnesses read and
// write; the store adds who wrote what, and when. Only evidence lives here
// in slice 1: `notes/` and `calcs/`. Analyst-only parts (thesis, decisions,
// Field Notes) aren't harness output and aren't read.
// Analyst edits write back with markers after a short pause or before tool
// calls; each file's last disk version is tracked so disk edits merge cleanly.

const KINDS = ["notes", "calcs"];

export interface ResearchFilesOptions {
  readonly researchFolder: string;
  readonly store: Store;
  /** Who made the change found in this file, last modified at `mtime`. */
  readonly attribute: (dossierId: string, path: string, mtime: Date) => NoteAuthor;
  readonly stateFile?: string;
  readonly writeDelayMs?: number;
  readonly onWriteError?: (path: string, error: unknown) => void;
}

export interface ResearchFiles {
  /** Brings the store up to date with the folder: every Dossier, or one. */
  readonly sync: (dossierId?: string) => void;
  /** Syncs a Dossier whenever its folder changes on disk; returns a stop function. */
  readonly watch: (options?: { readonly debounceMs?: number }) => () => void;
  readonly edited: (dossierId: string, path: string) => void;
  /** Writes pending edits now; false if some couldn't be written (they're retried). */
  readonly flush: (dossierId?: string) => boolean;
  /** Stops pending writes and retries; call after the last flush, before the store closes. */
  readonly close: () => void;
}

const sameHeads = (a: ReadonlyArray<string> | undefined, b: ReadonlyArray<string> | undefined) =>
  a !== undefined && b !== undefined && a.length === b.length && [...a].sort().join() === [...b].sort().join();

const TEMP = ".capinaut-write";
const tempOf = (full: string) => `${full}${TEMP}`;

export const makeResearchFiles = (options: ResearchFilesOptions): ResearchFiles => {
  const { researchFolder, store } = options;
  const dossiersDir = join(researchFolder, "dossiers");

  const onDisk = (dossierId: string) => {
    const found: Array<string> = [];
    for (const kind of KINDS) {
      const dir = join(dossiersDir, dossierId, kind);
      if (!existsSync(dir)) continue;
      for (const file of readdirSync(dir)) {
        if (file.endsWith(".md") && statSync(join(dir, file)).isFile()) found.push(`${kind}/${file}`);
      }
    }
    return found.sort();
  };

  type DiskState = { readonly version: ReadonlyArray<string>; readonly writing?: ReadonlyArray<string> };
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
  const setDiskVersion = (key: string, heads: ReadonlyArray<string> | undefined) => {
    const entry = diskVersions.get(key);
    if (entry === undefined && heads === undefined) return;
    if (!entry?.writing && sameHeads(entry?.version, heads)) return;
    if (heads === undefined) diskVersions.delete(key);
    else diskVersions.set(key, { version: heads });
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

  const syncFile = (dossierId: string, path: string, allowSchedule = true): boolean => {
    const full = join(dossiersDir, dossierId, path);
    const key = `${dossierId}/${path}`;
    if (unsaved) saveState();
    let text: string;
    let mtime: Date;
    try {
      text = stripMarkers(readFileSync(full, "utf8"));
      mtime = statSync(full).mtime;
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
      if (!lost) setDiskVersion(key, renamed ? entry.writing : entry.version);
    }
    // Only once `writing` is resolved: before that, the temp file is the evidence.
    if (!lost) removeTemp(full);
    const known = lost ? undefined : diskVersions.get(key)?.version;
    const current = store.fileText(dossierId, path);
    const heads = store.fileHeads(dossierId, path);
    const atDisk = known === undefined ? undefined : sameHeads(known, heads) ? current : store.fileTextAt(dossierId, path, known);
    if (current === undefined || atDisk === undefined) {
      if (current !== text) {
        checkState();
        store.writeFile(dossierId, path, text, options.attribute(dossierId, path, mtime), mtime);
      }
      setDiskVersion(key, store.fileHeads(dossierId, path));
      return true;
    }
    if (atDisk !== text) {
      // Already in the store (merged before a state save failed, or the same text written on both sides).
      if (current === text) setDiskVersion(key, heads);
      else {
        // A state file that can't be saved stops the merge here, so it can't be merged twice.
        checkState();
        setDiskVersion(key, store.writeFileAt(dossierId, path, known!, text, options.attribute(dossierId, path, mtime), mtime));
      }
    }
    // Marker-only disk changes aren't rewritten immediately (to avoid breaking a running session's Edit); pending edits go out.
    if (allowSchedule && !sameHeads(diskVersions.get(key)?.version, store.fileHeads(dossierId, path)) && !writes.has(key)) {
      schedule(dossierId, path);
    }
    return true;
  };

  const writeOut = (dossierId: string, path: string): boolean => {
    const key = `${dossierId}/${path}`;
    cancelWrite(key);
    const full = join(dossiersDir, dossierId, path);
    const temp = tempOf(full);
    try {
      // Not readable: written later. Gone: the sync removes it, and there's nothing stale to read.
      if (!syncFile(dossierId, path, false)) {
        if (!existsSync(full)) return true;
        options.onWriteError?.(full, new Error("The note can't be read, so the analyst's edits wait to be written"));
        schedule(dossierId, path);
        return false;
      }
      const text = store.fileText(dossierId, path);
      const heads = store.fileHeads(dossierId, path);
      const known = diskVersions.get(key)?.version;
      if (text === undefined || !heads || !known || sameHeads(heads, known)) return true;
      writeFileSync(temp, renderMarkers(text, store.authorship(dossierId, path), describeNote(path, text).bodyStart));
      // Recovery reads `writing` from the state file, so it's only kept once saved there.
      diskVersions.set(key, { version: known, writing: heads });
      try {
        saveState();
      } catch (error) {
        diskVersions.set(key, { version: known });
        unsaved = false; // memory is back to what the file has
        throw error;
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

  // A Dossier with a file that failed to sync is synced again later, so a disk change isn't left out.
  const resyncs = new Map<string, ReturnType<typeof setTimeout>>();
  const resync = (dossierId: string) => {
    if (closed || resyncs.has(dossierId)) return;
    const timer = setTimeout(() => {
      resyncs.delete(dossierId);
      try {
        syncDossier(dossierId);
      } catch (error) {
        options.onWriteError?.(join(dossiersDir, dossierId), error);
      }
    }, options.writeDelayMs ?? 700);
    timer.unref?.();
    resyncs.set(dossierId, timer);
  };
  const syncDossier = (dossierId: string) => {
    if (store.dossier(dossierId) === undefined) return;
    const present = onDisk(dossierId);
    for (const path of present) {
      try {
        syncFile(dossierId, path);
      } catch (error) {
        options.onWriteError?.(join(dossiersDir, dossierId, path), error);
        resync(dossierId);
      }
    }
    for (const path of store.files(dossierId)) {
      if (present.includes(path)) continue;
      const key = `${dossierId}/${path}`;
      cancelWrite(key);
      removeTemp(join(dossiersDir, dossierId, path));
      try {
        checkState();
        store.removeFile(dossierId, path, options.attribute(dossierId, path, new Date()));
        setDiskVersion(key, undefined);
      } catch (error) {
        options.onWriteError?.(join(dossiersDir, dossierId, path), error);
        resync(dossierId);
      }
    }
  };

  const sync = (dossierId?: string) => {
    for (const id of dossierId === undefined ? store.dossierIds() : [dossierId]) syncDossier(id);
  };

  const watch = ({ debounceMs = 200 } = {}) => {
    const pending = new Set<string>();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const flush = () => {
      timer = undefined;
      const ids = [...pending];
      pending.clear();
      for (const id of ids) {
        try {
          syncDossier(id);
        } catch (error) {
          options.onWriteError?.(join(dossiersDir, id), error);
        }
      }
    };
    let watcher: ReturnType<typeof watchFs> | undefined;
    try {
      watcher = watchFs(researchFolder, { recursive: true }, (_event, filename) => {
        if (filename === null) return;
        const parts = relative(".", String(filename)).split(sep);
        if (parts[0] !== "dossiers" || parts[1] === undefined) return;
        if (parts.length > 2 && !KINDS.includes(parts[2]!)) return;
        if (parts.at(-1)!.endsWith(TEMP)) return;
        pending.add(parts[1]);
        timer ??= setTimeout(flush, debounceMs);
      });
      watcher.on("error", () => watcher?.close());
    } catch {
      // No research folder yet, or no recursive watching here: sessions still sync when they write.
    }
    return () => {
      if (timer !== undefined) clearTimeout(timer);
      watcher?.close();
    };
  };

  const close = () => {
    closed = true;
    for (const key of [...writes.keys()]) cancelWrite(key);
    for (const timer of resyncs.values()) clearTimeout(timer);
    resyncs.clear();
  };

  return { sync, watch, edited: schedule, flush: flushWrites, close };
};
