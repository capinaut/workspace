import { type FSWatcher, lstatSync, readdirSync, type Stats, watch } from "node:fs";
import { join, relative, sep } from "node:path";

/**
 * Calls `onChange` with the path, from `root`, of what changed anywhere under it; returns a stop function.
 *
 * macOS and Windows watch a whole tree themselves. Elsewhere Node imitates that, and one entry it
 * can't watch, such as a link to itself, makes it throw from its own callback (Node 26) or report an
 * error for the whole tree (Node 22). So each folder is watched here on its own, and an entry that
 * can't be watched is left out until something about it changes.
 */
export const watchFolder = (root: string, onChange: (path: string) => void): (() => void) => {
  if (process.platform === "darwin" || process.platform === "win32") {
    try {
      const watcher = watch(root, { recursive: true }, (_event, filename) => {
        if (filename !== null) onChange(String(filename));
      });
      watcher.on("error", () => watcher.close());
      return () => watcher.close();
    } catch {
      return () => {}; // no such folder yet
    }
  }

  const watchers = new Map<string, FSWatcher>();
  const forget = (path: string) => {
    for (const [watched, watcher] of watchers) {
      if (watched !== path && !watched.startsWith(path + sep)) continue;
      watchers.delete(watched);
      watcher.close();
    }
  };
  const open = (path: string, listener: (event: string, filename: string | null) => void): boolean => {
    try {
      const watcher = watch(path, listener);
      watcher.on("error", () => {
        if (watchers.get(path) === watcher) forget(path);
      });
      watchers.set(path, watcher);
      return true;
    } catch {
      return false;
    }
  };
  const report = (path: string) => onChange(relative(root, path));

  const watchDirectory = (dir: string, initial: boolean) => {
    const opened = open(dir, (event, filename) => {
      if (filename === null) return;
      const path = join(dir, filename);
      // Made, moved or removed: what was watched under this name may be something else now.
      if (event === "rename") forget(path);
      report(path);
      watchEntry(path, false);
    });
    if (!opened) return;
    let names: Array<string>;
    try {
      names = readdirSync(dir);
    } catch {
      return forget(dir); // tried again when its permissions change
    }
    for (const name of names) {
      const path = join(dir, name);
      if (!initial) report(path); // it may have been there before the folder was watched
      watchEntry(path, initial);
    }
  };
  const watchEntry = (path: string, initial: boolean) => {
    if (watchers.has(path)) return;
    let stats: Stats | undefined;
    try {
      stats = lstatSync(path, { throwIfNoEntry: false });
    } catch {
      return;
    }
    if (stats?.isDirectory()) watchDirectory(path, initial);
    // What a link leads to is watched too, but not the folders inside it: links can go in circles.
    else if (stats?.isSymbolicLink()) {
      open(path, (event) => {
        if (event === "rename") forget(path);
        report(path);
        watchEntry(path, false);
      });
    }
  };

  watchDirectory(root, true);
  return () => {
    for (const watcher of watchers.values()) watcher.close();
    watchers.clear();
  };
};
