import { readdirSync, readlinkSync, realpathSync } from "node:fs";
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { FIELD_NOTE_FOLDERS, inPrivateFieldNotes } from "../field-notes.ts";

// Files a session never reads, and which paths and searches reach them: one
// named, by whatever path or link; one a pattern matches; one in a folder
// searched whole.

/** The path relative to `root`, with `/` separators, or undefined when it's outside. */
export const inside = (root: string, path: string): string | undefined => {
  const rel = relative(root, resolve(root, path));
  if (rel === "") return "";
  if (rel.startsWith("..") || isAbsolute(rel)) return undefined;
  return rel.split(sep).join("/");
};

/** What a link names; undefined for anything else. */
const linkAt = (path: string): string | undefined => {
  try {
    return readlinkSync(path);
  } catch {
    return undefined;
  }
};

/** Where a path really is, its links followed as far as it exists: one to a file not there yet too, which writing to it makes. */
export const real = (path: string, links = 40): string => {
  try {
    return realpathSync(path);
  } catch {
    const parent = dirname(path);
    if (parent === path) return path;
    const target = links > 0 ? linkAt(path) : undefined;
    if (target !== undefined) return real(resolve(real(parent), target), links - 1);
    return join(real(parent, links), basename(path));
  }
};

export const hasWildcard = (path: string) => /[*?[{]/.test(path);

/**
 * A shell pattern (`*`, `?`, `[a-z]`, `{a,b}`) as a regular expression. `deep`: `**` matches folders too.
 * `across`: every `*` does, as in `find -path` and git's paths.
 */
export const wildcard = (pattern: string, { deep = false, across = false } = {}): RegExp => {
  const star = (found: string) => {
    if (found === "?") return "[^/]";
    const tail = found.endsWith("/") ? "/" : "";
    if (across) return `.*${tail}`;
    return deep && found === "**/" ? "(?:.*/)?" : deep && found.length > 1 ? ".*" : `[^/]*${tail}`;
  };
  const source = pattern
    // A class (`[[:alpha:]]`) is taken for any letter.
    .replace(/\[(?:[^\][]|\[:\w+:\])*\[:\w+:\](?:[^\][]|\[:\w+:\])*\]/g, "?")
    .replace(/[.+^$()|\\]/g, "\\$&")
    .replace(/\[(?:!|\\\^)/g, "[^")
    .replace(/\*\*\/|\*+|\?/g, star)
    .replace(/\{([^{}]*)\}/g, (_, options: string) => `(?:${options.split(",").join("|")})`);
  try {
    return new RegExp(`^${source}$`);
  } catch {
    // Not a pattern after all: the name as it is.
    return new RegExp(`^${pattern.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`);
  }
};

/** What a search leaves out: how deep it goes, and the files it takes by their path from where it starts. */
export interface SearchFilter {
  readonly depth?: number | undefined;
  readonly keeps?: (path: string) => boolean;
}

export interface HiddenFiles {
  /** Each of them there now, under every name its folder has. */
  readonly files: ReadonlyArray<string>;
  /** The folders searched for them: the research folder, say. */
  readonly roots: ReadonlyArray<string>;
  /** Whether a path is one of them, or is (or is in) their folder, its links followed. */
  readonly holds: (path: string) => boolean;
  /** Whether a pattern matches one of them. */
  readonly matches: (pattern: string) => boolean;
  /** Whether a pattern matches their folder itself. */
  readonly matchesFolder: (pattern: string) => boolean;
  /** Whether a search of a folder, or of those a pattern matches, finds one of them. */
  readonly under: (folder: string, filter?: SearchFilter) => boolean;
}

/** `named`: whether a path names one of them, whether it's there or not. */
const hiddenFiles = (roots: ReadonlyArray<string>, named: (path: string) => boolean, folders: ReadonlyArray<string>, files: ReadonlyArray<string>): HiddenFiles => {
  // Each as it's named, and where it really is: a link can lead to either.
  const spelled = (paths: ReadonlyArray<string>) => [...new Set(paths.flatMap((path) => [path, real(path)]))];
  const [allFolders, allFiles] = [spelled(folders), spelled(files)];
  return {
    files: allFiles,
    roots,
    holds: (path) => {
      const followed = real(path);
      return named(path) || named(followed) || allFolders.some((folder) => inside(folder, path) !== undefined || inside(folder, followed) !== undefined);
    },
    matches: (pattern) => {
      const found = wildcard(pattern, { deep: true });
      return allFiles.some((file) => found.test(file));
    },
    matchesFolder: (pattern) => {
      const found = wildcard(pattern, { deep: true });
      return allFolders.some((folder) => found.test(folder));
    },
    under: (folder, { depth = Infinity, keeps = () => true } = {}) => {
      const pattern = hasWildcard(folder) ? wildcard(folder, { deep: true }) : undefined;
      const followed = pattern ? folder : real(folder);
      const from = (file: string): string | undefined => {
        if (pattern === undefined) return inside(folder, file) ?? inside(followed, file);
        for (let above = dirname(file); above !== dirname(above); above = dirname(above)) if (pattern.test(above)) return inside(above, file);
        return undefined;
      };
      return allFiles.some((file) => {
        const path = from(file);
        return path !== undefined && path.split("/").length <= depth && keeps(path);
      });
    },
  };
};

/** The names in a folder; none when it isn't there. */
const listed = (folder: string) => {
  try {
    return readdirSync(folder, { withFileTypes: true });
  } catch {
    return [];
  }
};

/** The links in a folder and those in it; not into what they lead to, nor a program's own files. */
const linksIn = (folder: string): Array<string> =>
  listed(folder).flatMap((entry) => {
    const path = join(folder, entry.name);
    return entry.isSymbolicLink() ? [path] : entry.isDirectory() && entry.name !== ".git" && entry.name !== "node_modules" ? linksIn(path) : [];
  });

/** Every Dossier's private Field Notes, as they are on disk now, and by any link in the research folder that leads to them. */
export const privateFieldNotes = (researchFolder: string): HiddenFiles => {
  const roots = [...new Set([researchFolder, real(researchFolder)])];
  const folders = listed(join(researchFolder, "dossiers")).flatMap(({ name }) => roots.map((root) => join(root, "dossiers", name, FIELD_NOTE_FOLDERS[1])));
  const filesIn = (folder: string, deep = 8): Array<string> =>
    listed(folder).flatMap((entry) => (entry.isDirectory() && deep > 0 ? filesIn(join(folder, entry.name), deep - 1) : [join(folder, entry.name)]));
  const files = folders.map((folder) => filesIn(folder));
  const linked = files.every((found) => found.length === 0)
    ? []
    : linksIn(researchFolder).flatMap((link) => {
        const to = real(link);
        return files.flat().flatMap((file) => {
          const path = inside(to, real(file));
          return path === undefined ? [] : [path === "" ? link : join(link, path)];
        });
      });
  return hiddenFiles(
    roots,
    (path) => roots.some((root) => inPrivateFieldNotes(inside(root, path) ?? "")),
    folders.filter((_, i) => files[i]!.length > 0),
    [...files.flat(), ...linked],
  );
};

/** A Dossier's drafts: the analyst's, which a session reads only when they asked it to build on one. */
export const draftFiles = (researchFolder: string, dossierId: string): HiddenFiles => {
  const roots = [...new Set([researchFolder, real(researchFolder)])];
  const folders = roots.map((root) => join(root, "dossiers", dossierId, "drafts"));
  return hiddenFiles(roots, () => false, folders, folders.flatMap((folder) => listed(folder).map(({ name }) => join(folder, name))));
};

/** The Host's own files: its store holds the text of every note, private or not. Not the research folder, wherever that is. */
export const hostFiles = (dataDir: string, researchFolder: string): HiddenFiles => {
  const files = hiddenFiles([dataDir], () => false, [dataDir], [join(dataDir, "workspace.json")]);
  const research = [...new Set([researchFolder, real(researchFolder)])];
  const inResearch = (path: string) => research.some((root) => inside(root, path) !== undefined || inside(root, real(path)) !== undefined);
  return { ...files, holds: (path) => files.holds(path) && !inResearch(path), under: (folder, filter) => files.under(folder, filter) && !inResearch(folder) };
};

/**
 * Whether a search given these globs, in order (`*.md`, `!**\/private/**`), takes the file at `path`,
 * from where it starts. The last that matches decides. One that leaves files out counts only when it
 * surely does.
 */
export const keptByGlobs = (globs: ReadonlyArray<string>, path: string): boolean => {
  const parts = path.split("/");
  const above = parts.map((_, i) => parts.slice(0, i + 1).join("/"));
  let kept = globs.every((glob) => glob.startsWith("!"));
  for (const glob of globs) {
    const leavesOut = glob.startsWith("!");
    const pattern = (leavesOut ? glob.slice(1) : glob).replace(/\/$/, "");
    const matches = !pattern.includes("/")
      ? parts.some((part) => wildcard(pattern).test(part))
      : // From where it runs, which isn't told apart here: only `**/` leaves out wherever it is.
        above.some((p) => wildcard(leavesOut ? pattern : `**/${pattern.replace(/^\//, "")}`, { deep: true }).test(p) && (!leavesOut || pattern.startsWith("**/")));
    if (matches) kept = !leavesOut;
  }
  return kept;
};
