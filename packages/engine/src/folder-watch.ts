import { type FSWatcher, lstatSync, readdirSync, type Stats, watch } from "node:fs";
import { join, relative, sep } from "node:path";
import { backoff } from "./backoff.ts";

export interface FolderWatchOptions {
  /** Something can't be watched, so changes there go unnoticed for now. Told once, until it can be again. */
  readonly onError?: (path: string, error: unknown) => void;
  /** The first wait before trying again; each one after is longer. */
  readonly retryMs?: number;
}

/**
 * Calls `onChange` with the path, from `root`, of what changed anywhere under it; returns a stop
 * function. The path is empty when anything under `root` may have changed: it is watched again
 * after it couldn't be. What can't be watched is tried again until it can.
 *
 * macOS and Windows watch a whole tree themselves. Elsewhere Node imitates that, and one entry it
 * can't watch, such as a link to itself, makes it throw from its own callback (Node 26) or report an
 * error for the whole tree (Node 22). So each folder is watched here on its own, and such an entry
 * is left out.
 *
 * A whole-tree watch doesn't follow links, so there too each link is watched on its own.
 */
export const watchFolder = (root: string, onChange: (path: string) => void, options: FolderWatchOptions = {}): (() => void) => {
  const wholeTree = process.platform === "darwin" || process.platform === "win32";
  const watchers = new Map<string, FSWatcher>();
  const failed = new Set<string>();
  const wait = backoff(options.retryMs ?? 700);
  let retry: ReturnType<typeof setTimeout> | undefined;
  let stopped = false;

  const isUnder = (path: string, folder: string) => path === folder || path.startsWith(folder + sep);
  const forget = (path: string) => {
    for (const [watched, watcher] of watchers) {
      if (!isUnder(watched, path)) continue;
      watchers.delete(watched);
      watcher.close();
    }
  };
  const fail = (path: string, error: unknown) => {
    forget(path);
    // Gone, or a link to nothing or to itself: its folder tells when that changes. Nothing does for the root.
    if (path !== root && ["ENOENT", "ENOTDIR", "ELOOP"].includes((error as NodeJS.ErrnoException).code ?? "")) {
      failed.delete(path);
      return;
    }
    if (!failed.has(path)) {
      failed.add(path);
      wait.reset();
      clearTimeout(retry);
      retry = undefined;
      options.onError?.(path, error);
    }
    scheduleRetry();
  };
  const scheduleRetry = () => {
    if (stopped || retry !== undefined) return;
    retry = setTimeout(() => {
      retry = undefined;
      for (const path of [...failed]) {
        watchEntry(path, false);
        if (!watchers.has(path)) continue;
        failed.delete(path);
        report(path); // what changed meanwhile
      }
      if (failed.size > 0) scheduleRetry();
    }, wait.next());
    retry.unref?.();
  };
  const open = (path: string, listener: (event: string, filename: string | null) => void): boolean => {
    try {
      const watcher = watch(path, { recursive: wholeTree && path === root }, listener);
      watcher.on("error", (error) => {
        if (watchers.get(path) === watcher) fail(path, error);
      });
      watchers.set(path, watcher);
      return true;
    } catch (error) {
      fail(path, error);
      return false;
    }
  };
  const report = (path: string) => onChange(relative(root, path));

  const watchDirectory = (dir: string, initial: boolean) => {
    // The root's watcher covers the folders in a whole tree; they are only searched for links.
    const covered = wholeTree && dir !== root;
    const opened = covered || open(dir, (event, filename) => {
      if (filename === null) return;
      const path = join(dir, filename);
      if (path === root) return report(path);
      // Made, moved or removed: what was watched under this name may be something else now.
      if (event === "rename") forget(path);
      report(path);
      watchEntry(path, false);
    });
    if (!opened) return;
    let names: Array<string>;
    try {
      names = readdirSync(dir);
    } catch (error) {
      if (covered) return; // searched again when the root's watcher tells it changed
      return fail(dir, error);
    }
    for (const name of names) {
      const path = join(dir, name);
      if (!initial && !covered) report(path); // it may have been there before the folder was watched
      watchEntry(path, initial);
    }
  };
  const watchEntry = (path: string, initial: boolean) => {
    if (stopped || watchers.has(path)) return;
    if (path === root) return watchDirectory(root, initial);
    let stats: Stats | undefined;
    try {
      stats = lstatSync(path, { throwIfNoEntry: false });
    } catch (error) {
      return fail(path, error);
    }
    if (stats?.isDirectory()) watchDirectory(path, initial);
    // What a link leads to is watched too, but not the folders inside it: links can go in circles.
    else if (stats?.isSymbolicLink()) {
      open(path, (event) => {
        if (event === "rename") forget(path);
        report(path);
        watchEntry(path, false);
      });
    } else failed.delete(path); // gone, or a file, which its folder's watcher covers
  };

  watchEntry(root, true);
  return () => {
    stopped = true;
    clearTimeout(retry);
    for (const watcher of watchers.values()) watcher.close();
    watchers.clear();
  };
};
