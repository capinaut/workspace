import { existsSync, readdirSync, readFileSync, statSync, watch as watchFs } from "node:fs";
import { join, relative, sep } from "node:path";
import type { NoteAuthor } from "@capinaut/contracts";
import type { Store } from "./store.ts";

// What a harness writes in a Dossier's folder comes into the store as
// changes. The research folder stays the plain Markdown harnesses read and
// write; the store adds who wrote what, and when. Only evidence lives here
// in slice 1: `notes/` and `calcs/`. Analyst-only parts (thesis, decisions,
// Field Notes) aren't harness output and aren't read.

const KINDS = ["notes", "calcs"];

export interface ResearchFilesOptions {
  readonly researchFolder: string;
  readonly store: Store;
  /** Who made the change found in this file, last modified at `mtime`. */
  readonly attribute: (dossierId: string, path: string, mtime: Date) => NoteAuthor;
}

export interface ResearchFiles {
  /** Brings the store up to date with the folder: every Dossier, or one. */
  readonly sync: (dossierId?: string) => void;
  /** Syncs a Dossier whenever its folder changes on disk; returns a stop function. */
  readonly watch: (options?: { readonly debounceMs?: number }) => () => void;
}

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

  const syncDossier = (dossierId: string) => {
    if (store.dossier(dossierId) === undefined) return;
    const present = onDisk(dossierId);
    for (const path of present) {
      const full = join(dossiersDir, dossierId, path);
      let text: string;
      let mtime: Date;
      try {
        text = readFileSync(full, "utf8");
        mtime = statSync(full).mtime;
      } catch {
        continue; // Removed between listing and reading; the next sync sees it.
      }
      if (store.fileText(dossierId, path) === text) continue;
      store.writeFile(dossierId, path, text, options.attribute(dossierId, path, mtime), mtime);
    }
    for (const path of store.files(dossierId)) {
      if (!present.includes(path)) store.removeFile(dossierId, path, options.attribute(dossierId, path, new Date()));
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
      for (const id of ids) syncDossier(id);
    };
    let watcher: ReturnType<typeof watchFs> | undefined;
    try {
      watcher = watchFs(researchFolder, { recursive: true }, (_event, filename) => {
        if (filename === null) return;
        const parts = relative(".", String(filename)).split(sep);
        if (parts[0] !== "dossiers" || parts[1] === undefined) return;
        if (parts.length > 2 && !KINDS.includes(parts[2]!)) return;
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

  return { sync, watch };
};
