import { existsSync, readdirSync, readFileSync, renameSync, statSync, watch as watchFs, writeFileSync } from "node:fs";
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
//
// The analyst's edits go the other way: about a second after typing stops,
// and before a session's next tool call, the file is written with the
// analyst's passages marked. The Host remembers each file's disk version,
// the version it last read from or wrote to disk, and a change found on disk
// is made at that version: Automerge merges it with any edit not written yet,
// so neither side is lost. The Host's own write, read back, is no change.

const KINDS = ["notes", "calcs"];

export interface ResearchFilesOptions {
  readonly researchFolder: string;
  readonly store: Store;
  /** Who made the change found in this file, last modified at `mtime`. */
  readonly attribute: (dossierId: string, path: string, mtime: Date) => NoteAuthor;
  /** Where disk versions are kept across restarts. Without it, they're kept in memory. */
  readonly stateFile?: string;
  /**
   * How long after the last edit arrives the file is written. Default 700 ms:
   * with the Client's 300 ms of gathering, about 1 s after typing stops.
   */
  readonly writeDelayMs?: number;
  readonly onWriteError?: (path: string, error: unknown) => void;
}

export interface ResearchFiles {
  /** Brings the store up to date with the folder: every Dossier, or one. */
  readonly sync: (dossierId?: string) => void;
  /** Syncs a Dossier whenever its folder changes on disk; returns a stop function. */
  readonly watch: (options?: { readonly debounceMs?: number }) => () => void;
  /** The analyst edited the file: write it out once edits pause. */
  readonly edited: (dossierId: string, path: string) => void;
  /** Writes edits not on disk yet now: one Dossier's, or all. */
  readonly flush: (dossierId?: string) => void;
}

const sameHeads = (a: ReadonlyArray<string> | undefined, b: ReadonlyArray<string> | undefined) =>
  a !== undefined && b !== undefined && a.length === b.length && [...a].sort().join() === [...b].sort().join();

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

  // Each file's disk version, and while the Host writes it, the version being written.
  const diskVersions = new Map<string, { readonly version: ReadonlyArray<string>; readonly writing?: ReadonlyArray<string> }>(
    options.stateFile !== undefined && existsSync(options.stateFile)
      ? Object.entries(JSON.parse(readFileSync(options.stateFile, "utf8")) as Record<string, { version: Array<string>; writing?: Array<string> }>)
      : [],
  );
  const saveState = () => {
    if (options.stateFile === undefined) return;
    const temp = `${options.stateFile}.tmp`;
    writeFileSync(temp, `${JSON.stringify(Object.fromEntries(diskVersions), null, 2)}\n`, { mode: 0o600 });
    renameSync(temp, options.stateFile);
  };
  const setDiskVersion = (key: string, heads: ReadonlyArray<string> | undefined) => {
    const entry = diskVersions.get(key);
    if (entry?.writing === undefined && sameHeads(entry?.version, heads)) return;
    if (heads === undefined) diskVersions.delete(key);
    else diskVersions.set(key, { version: heads });
    saveState();
  };

  const pending = new Map<string, { readonly dossierId: string; readonly path: string; timer: ReturnType<typeof setTimeout> }>();
  const writeDelayMs = options.writeDelayMs ?? 700;
  const schedule = (dossierId: string, path: string) => {
    const key = `${dossierId}/${path}`;
    const entry = pending.get(key);
    if (entry !== undefined) clearTimeout(entry.timer);
    const timer = setTimeout(() => writeOut(dossierId, path), writeDelayMs);
    // The Host writes what's pending when it stops; a timer doesn't hold the process.
    timer.unref?.();
    pending.set(key, { dossierId, path, timer });
  };

  /** Brings one file on disk into the store. False when it isn't on disk. */
  const syncFile = (dossierId: string, path: string): boolean => {
    const full = join(dossiersDir, dossierId, path);
    const key = `${dossierId}/${path}`;
    let text: string;
    let mtime: Date;
    try {
      text = stripMarkers(readFileSync(full, "utf8"));
      mtime = statSync(full).mtime;
    } catch {
      return false; // Removed between listing and reading; the next sync sees it.
    }
    const entry = diskVersions.get(key);
    // The Host stopped mid-write: the file holds the version being written, or the one before.
    if (entry?.writing !== undefined && store.fileTextAt(dossierId, path, entry.writing) === text) setDiskVersion(key, entry.writing);
    // The store saves a moment after an edit: a version written just before a crash may not be in it.
    // Then the file may hold edits the store lost, and is compared with the store's text as it is.
    // (A file still at its disk version wasn't written at all: nothing is lost.)
    const lost =
      entry?.writing !== undefined &&
      store.fileTextAt(dossierId, path, entry.writing) === undefined &&
      store.fileTextAt(dossierId, path, entry.version) !== text;
    const known = lost ? undefined : diskVersions.get(key)?.version;
    const heads = store.fileHeads(dossierId, path);
    const atDisk =
      known === undefined ? undefined : sameHeads(known, heads) ? store.fileText(dossierId, path) : store.fileTextAt(dossierId, path, known);
    if (store.fileText(dossierId, path) === undefined || atDisk === undefined) {
      // New to the store, back after a removal, or read before the Host kept disk versions.
      if (store.fileText(dossierId, path) !== text) store.writeFile(dossierId, path, text, options.attribute(dossierId, path, mtime), mtime);
      setDiskVersion(key, store.fileHeads(dossierId, path));
      return true;
    }
    if (atDisk !== text) {
      setDiskVersion(key, store.writeFileAt(dossierId, path, known!, text, options.attribute(dossierId, path, mtime), mtime));
    }
    // A change on disk that drops the analyst's markers but keeps the text isn't
    // written back now: rewriting under a running session would make its next
    // Edit fail. The markers come back with the next write.
    // Edits not written yet, from before a restart or merged just now, go out.
    if (!sameHeads(diskVersions.get(key)?.version, store.fileHeads(dossierId, path)) && !pending.has(key)) schedule(dossierId, path);
    return true;
  };

  /** Writes the file with the analyst's passages marked, unless the disk has it already. */
  const writeOut = (dossierId: string, path: string) => {
    const key = `${dossierId}/${path}`;
    const entry = pending.get(key);
    if (entry !== undefined) clearTimeout(entry.timer);
    pending.delete(key);
    // Whatever changed on disk since is merged first, never overwritten. A file
    // deleted on disk isn't written back; the edits stay in version history.
    if (!syncFile(dossierId, path)) return;
    // Syncing may have scheduled this very write; it happens now.
    const again = pending.get(key);
    if (again !== undefined) clearTimeout(again.timer);
    pending.delete(key);
    const text = store.fileText(dossierId, path);
    const heads = store.fileHeads(dossierId, path);
    const known = diskVersions.get(key)?.version;
    if (text === undefined || heads === undefined || known === undefined || sameHeads(heads, known)) return;
    const full = join(dossiersDir, dossierId, path);
    const temp = `${full}.capinaut-write`;
    try {
      writeFileSync(temp, renderMarkers(text, store.authorship(dossierId, path), describeNote(path, text).bodyStart));
      diskVersions.set(key, { version: known, writing: heads });
      saveState();
      // A save by another program between the merge above and this rename is overwritten;
      // the window is the time a write takes, and the edits stay in version history.
      renameSync(temp, full);
      setDiskVersion(key, heads);
    } catch (error) {
      options.onWriteError?.(full, error);
      schedule(dossierId, path);
    }
  };

  const flush = (dossierId?: string) => {
    for (const entry of [...pending.values()]) {
      if (dossierId === undefined || entry.dossierId === dossierId) writeOut(entry.dossierId, entry.path);
    }
  };

  const syncDossier = (dossierId: string) => {
    if (store.dossier(dossierId) === undefined) return;
    const present = onDisk(dossierId);
    for (const path of present) syncFile(dossierId, path);
    for (const path of store.files(dossierId)) {
      if (present.includes(path)) continue;
      const key = `${dossierId}/${path}`;
      const entry = pending.get(key);
      if (entry !== undefined) clearTimeout(entry.timer);
      pending.delete(key);
      store.removeFile(dossierId, path, options.attribute(dossierId, path, new Date()));
      setDiskVersion(key, undefined);
    }
  };

  const sync = (dossierId?: string) => {
    for (const id of dossierId === undefined ? store.dossierIds() : [dossierId]) syncDossier(id);
  };

  const watch = ({ debounceMs = 200 } = {}) => {
    const changed = new Set<string>();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const syncChanged = () => {
      timer = undefined;
      const ids = [...changed];
      changed.clear();
      for (const id of ids) syncDossier(id);
    };
    let watcher: ReturnType<typeof watchFs> | undefined;
    try {
      watcher = watchFs(researchFolder, { recursive: true }, (_event, filename) => {
        if (filename === null) return;
        const parts = relative(".", String(filename)).split(sep);
        if (parts[0] !== "dossiers" || parts[1] === undefined) return;
        if (parts.length > 2 && !KINDS.includes(parts[2]!)) return;
        changed.add(parts[1]);
        timer ??= setTimeout(syncChanged, debounceMs);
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

  return { sync, watch, edited: schedule, flush };
};
