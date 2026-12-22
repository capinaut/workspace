import { existsSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fieldNotesOver } from "../field-notes.ts";
import { hasWildcard, type HiddenFiles, inside, wildcard } from "./hidden-files.ts";
import { isUnknown } from "./shell-commands.ts";

// Which git commands print files' contents (`git show`, `git log -p`), and
// whether of private Field Notes. Git keeps every version, so a Field Note
// from before it was private is in it too, under the folder above: nothing in
// a Dossier's `field-notes/` can be told from it by its path.

/** These print no file's contents, nor copy any; those here with an option do with it. */
const QUIET = new Set(
  ("status branch tag add commit push fetch pull remote config init rev-parse rev-list ls-files ls-tree ls-remote describe shortlog reflog rm gc merge merge-base rebase switch reset " +
    "stash log whatchanged version help check-ignore check-attr count-objects cherry cherry-pick revert notes bisect for-each-ref show-ref symbolic-ref update-ref update-index name-rev clean prune fsck apply am mv var").split(" "),
);
const PATCH = /^(-p|-u|-c|-U\d*|--cc|--patch(-with-\w+)?|--unified(=.*)?|-L.*|--word-diff(=.*)?|--color-words(=.*)?|--binary|-W|--function-context)$/;
const PATCHES: Record<string, RegExp> = { log: PATCH, whatchanged: PATCH, reflog: PATCH, stash: PATCH, "rev-list": PATCH, add: /^(-p|--patch|-i|--interactive|-e|--edit)$/, commit: /^(-p|--patch|--interactive|-v|--verbose)$/ };
/** These say which files changed, not how. */
const NAMES_ONLY = /^(-s|--(no-patch|stat|name-only|name-status|shortstat|numstat|summary|dirstat|compact-summary|quiet)(=.*)?)$/;
const VALUED = /^(-[nSGOm]|--(format|pretty|since|until|author|grep|output|prefix|diff-filter|max-count))$/;

/** The top of the git folder a path is in. */
export const gitTop = (path: string): string | undefined => {
  if (isUnknown(path)) return undefined;
  for (let at = path; ; at = dirname(at)) {
    if (existsSync(join(at, ".git"))) return at;
    if (at === dirname(at)) return undefined;
  }
};

/** A git command past git's own options: the folder it's told to run in, and whether they make it another repository's or program's. */
export const gitCommand = (args: ReadonlyArray<string>) => {
  let folder = ".";
  let odd = false;
  let at = 0;
  for (; at < args.length && args[at]!.startsWith("-"); at++) {
    if (args[at] === "-C") folder = resolve("/", folder) === folder ? resolve(folder, args[++at] ?? ".") : join(folder, args[++at] ?? ".");
    else if (args[at] === "-c") odd ||= /^(alias|core\.(pager|fsmonitor)|diff\..*|pager\..*)/.test(args[++at] ?? "");
    else if (/^--(git-dir|work-tree|exec-path)/.test(args[at]!)) {
      odd = true;
      if (!args[at]!.includes("=")) at++;
    }
  }
  const [command = "", ...rest] = args.slice(at);
  return { folder, odd, command, rest };
};

/** Why a git command may print or copy private Field Notes, or once private ones; undefined when it can't. `git grep` is a search like others. */
export const gitReads = (hidden: HiddenFiles, args: ReadonlyArray<string>, cwd: string, elsewhere: boolean): string | undefined => {
  const { folder, command, rest, odd: oddly } = gitCommand(args);
  const here = resolve(cwd, folder);
  const odd = elsewhere || oddly;
  if (command === "" || command === "grep") return undefined;
  const has = (option: RegExp) => rest.some((a) => option.test(a));
  if (QUIET.has(command) && !(Object.hasOwn(PATCHES, command) && has(PATCHES[command]!)) && !(command === "stash" && rest[0] === "show" && has(PATCH))) return undefined;
  if (/^(show|diff|diff-tree|diff-index|diff-files)$/.test(command) && has(NAMES_ONLY) && !has(PATCH)) return undefined;
  if (command === "cat-file" && has(/^-[tse]$/)) return undefined;

  const dashes = rest.indexOf("--");
  const words = (dashes < 0 ? rest : rest.slice(0, dashes)).filter((a, i, all) => !a.startsWith("-") && !VALUED.test(all[i - 1] ?? ""));
  const after = dashes < 0 ? [] : rest.slice(dashes + 1);
  // From somewhere else: only a folder here can hold them.
  if (command === "clone" && /^([\w+-]+:\/\/|[\w.-]+@[\w.-]+:)/.test(words[0] ?? "")) return undefined;

  const why = "git prints or copies files' contents, those a Field Note had before it was private included";
  const top = gitTop(here);
  const near = isUnknown(here) || hidden.roots.some((root) => (top === undefined ? inside(root, here) ?? inside(here, root) : inside(top, root) ?? inside(root, top)) !== undefined);
  if (!near && !odd && command !== "clone") return undefined;
  if (odd || isUnknown(here) || [...words, ...after].some(isUnknown)) return why;

  /** Whether a path, from where it runs or from the top, is or has once been one of theirs, or is above it. */
  const reaches = (path: string) => {
    if (hidden.holds(path)) return true;
    const pattern = hasWildcard(path) ? wildcard(path, { across: true }) : undefined;
    return hidden.files.some((file) => {
      const folder = fieldNotesOver(file);
      return pattern ? pattern.test(file) || pattern.test(join(folder, file.slice(file.lastIndexOf("/") + 1))) || file.split("/").some((_, i, parts) => pattern.test(parts.slice(0, i + 1).join("/"))) : inside(path, file) !== undefined || inside(folder, path) !== undefined;
    });
  };
  /** `HEAD:dossiers/x.md`, from the top; `HEAD:./x.md`, from here. */
  const versioned = words.flatMap((word) => {
    const path = /^[^:]*:(?:\d:)?(.*)$/s.exec(word)?.[1];
    return path === undefined ? [] : [resolve(path.startsWith(".") ? here : (top ?? hidden.roots.find((root) => inside(root, here) !== undefined) ?? here), path)];
  });
  const named = [...after, ...(dashes < 0 ? words.filter((word) => !word.includes(":") && (hasWildcard(word) || existsSync(resolve(here, word)))) : [])];
  // `:!x`, `:(exclude)x`: what's left isn't told by them.
  const paths = [...versioned, ...named.filter((path) => !path.startsWith(":")).map((path) => resolve(here, path))];
  if (/^(checkout|restore)$/.test(command) && paths.length === 0) return undefined;
  return paths.length === 0 || /^(archive|bundle|worktree|format-patch|fast-export)$/.test(command) || paths.some(reaches) ? why : undefined;
};
