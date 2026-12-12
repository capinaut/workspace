import { realpathSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from "node:path";

// Where a reboot or a routine cleanup can wipe files. `tmpdir()` follows $TMPDIR, which can
// point elsewhere while /tmp is still temporary, so the usual places are listed as well.
// On macOS, /tmp and /var are links into /private; resolving every path covers both spellings.
const defaultRoots = (): Array<string> => [
  tmpdir(),
  "/tmp",
  "/var/tmp",
  ...(process.platform === "darwin" ? ["/private/tmp", "/private/var/folders"] : []),
];

/** The path with links resolved; for a path that doesn't exist yet, its nearest existing parent's. */
const realPath = (path: string): string => {
  const absolute = resolve(path);
  try {
    return realpathSync(absolute);
  } catch {
    const parent = dirname(absolute);
    return parent === absolute ? absolute : join(realPath(parent), basename(absolute));
  }
};

const isInside = (path: string, folder: string) => {
  const rel = relative(folder, path);
  return rel === "" || (rel !== ".." && !rel.startsWith(`..${sep}`) && !isAbsolute(rel));
};

/** The temporary directory `path` sits in (as given in `roots`), or undefined when it's somewhere lasting. */
export const temporaryRootOf = (path: string, roots: ReadonlyArray<string> = defaultRoots()): string | undefined => {
  const real = realPath(path);
  return roots.find((root) => isInside(real, realPath(root)));
};
