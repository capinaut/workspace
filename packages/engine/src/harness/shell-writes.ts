import { basename, join, resolve } from "node:path";

// Whether a shell command plainly writes in a folder a session only reads (the
// analyst's `notes/`), so it can be refused with the reason before it runs.
//
// It refuses only what it can tell writes there: output redirected to a path
// in the folder, and a few programs that change files (rm, mv, cp, touch, tee,
// sed -i, …) given one, after `cd`s, simple variables and `$(pwd)`. Anything
// else runs. It doesn't follow paths a command works out or is piped
// (`find notes | xargs rm`, `for f in notes/*`), read code (`python3 -c`, a
// script), or know every program (`git checkout notes/`, `tar -x`), and it
// shouldn't grow to: no reading of a command's text is complete. What
// protects the analyst's notes is the guard on what reaches the disk
// (research-files.ts), which holds whatever wrote it.

export interface ProtectedFolder {
  /** Whether a path is in the folder, or is it. */
  readonly holds: (path: string) => boolean;
  /** Whether the folder is in a path: removing that removes it too. */
  readonly under: (path: string) => boolean;
  /** Whether a path with wildcards can match it or something in it. */
  readonly matches: (path: string) => boolean;
}

/** These change every file they're given. */
const CHANGERS = new Set(["rm", "mv", "rmdir", "unlink", "shred", "touch", "truncate", "tee", "chmod", "chown"]);
/** These take a folder with what's in it. */
const TAKERS = new Set(["rm", "mv"]);
/** These write where they copy to. */
const COPIERS = new Set(["cp", "mv", "rsync", "install", "ln"]);
/** The option that makes these change the files they're given. */
const IN_PLACE = new Map<string, RegExp>([
  ["sed", /^(-[nErsuz]*i|--in-place)/],
  ["perl", /^-[acnpswlW0-9]*i/],
  ["yq", /^(-i|--inplace)$/],
  ["awk", /^inplace$/],
  ["gawk", /^inplace$/],
]);
/** These run the command that follows them. */
const WRAPPERS = new Set(["sudo", "env", "time", "nohup", "command", "exec", "xargs", "export", "if", "elif", "while", "until", "then", "do", "else", "!", "{"]);
/** Where a `cd` to a path that can't be told leads. */
const UNKNOWN = "/\0";
const SHELLS = new Set(["bash", "sh", "zsh"]);

// A comment, an operator (with the number of the output it redirects), or a word with its quotes.
const TOKENS = /(?<![^\s;(&|])#[^\n]*|(\d*(?:>>|>\||>&|<>|>)|&>>?|\d*<<?<?[-&]?|[;\n()|&]+)|((?:\\[\s\S]|'[^']*'?|"(?:[^"\\]+|\\[\s\S])*"?|[^\s'"\\;()<>|&])+)/g;
const unquoted = (word: string) =>
  word.replace(/\\\n|\\([\s\S])|'([^']*)'?|"((?:[^"\\]+|\\[\s\S])*)"?/g, (_, escaped?: string, single?: string, double?: string) =>
    escaped ?? single ?? double?.replace(/\\(["\\$`])/g, "$1") ?? "",
  );

/** A command without the text of its here-documents. */
const withoutHeredocs = (command: string): string => {
  const kept: Array<string> = [];
  const lines = command.split("\n");
  for (let i = 0; i < lines.length; i++) {
    kept.push(lines[i]!);
    for (const [, dash, , end] of lines[i]!.matchAll(/(?<!<)<<(-?)\s*\\?(["']?)([A-Za-z_][\w-]*)\2/g)) {
      while (++i < lines.length && (dash ? lines[i]!.trimStart() : lines[i]) !== end);
    }
  }
  return kept.join("\n");
};

export const writesIn = (folder: ProtectedFolder, command: string, cwd: string): boolean => {
  const variables = new Map([["HOME", process.env["HOME"] ?? "/"]]);
  let here = cwd;
  const outer: Array<string> = [];
  const pushed: Array<string> = [];

  const expand = (word: string) =>
    word
      .replace(/^~(?=\/|$)/, "$HOME")
      .replace(/\$\(pwd\)|`pwd`|\$PWD\b|\$\{PWD\}/g, () => here)
      .replace(/\$(?:\{(\w+)\}|(\w+))/g, (whole, a?: string, b?: string) => variables.get(a ?? b!) ?? whole);
  const inFolder = (path: string) => {
    const full = resolve(here, path);
    return folder.holds(full) || (/[*?[{]/.test(path) && folder.matches(full));
  };

  /** Whether one command, its words expanded, writes in the folder. */
  const writes = (words: ReadonlyArray<string>): boolean => {
    let at = 0;
    for (; at < words.length; at++) {
      const assigned = /^(\w+)=(.*)$/s.exec(words[at]!);
      if (assigned) variables.set(assigned[1]!, assigned[2]!);
      else if (!WRAPPERS.has(words[at]!) && !(at > 0 && words[at]!.startsWith("-"))) break;
    }
    const name = basename(words[at] ?? "");
    const args = words.slice(at + 1);
    // Only read: the file `touch -r` takes the time of, `truncate -r` the size, `chmod --reference` the mode.
    const paths = args.filter((a, i) => !a.startsWith("-") && !(args[i - 1] === "--reference" || (args[i - 1] === "-r" && /^(touch|truncate)$/.test(name))));
    if (name === "cd" || name === "pushd") {
      if (name === "pushd") pushed.push(here);
      const to = paths[0] ?? variables.get("HOME")!;
      // Somewhere the command works out: paths from there can't be told, so they aren't the folder's.
      here = /[$`]/.test(to) ? UNKNOWN : resolve(here, to);
      return false;
    }
    if (name === "popd") {
      here = pushed.pop() ?? here;
      return false;
    }
    if (SHELLS.has(name)) return args.includes("-c") && writesIn(folder, args[args.indexOf("-c") + 1] ?? "", here);
    if (name === "find") {
      const run = args.findIndex((a) => /^-(exec|execdir|ok|okdir)$/.test(a));
      const from = paths.filter(inFolder);
      return from.length > 0 && (args.includes("-delete") || (run >= 0 && writes(args.slice(run + 1).flatMap((a) => (a === "{}" ? from : a)))));
    }
    if (CHANGERS.has(name) && paths.some((p) => inFolder(p) || (TAKERS.has(name) && folder.under(resolve(here, p))))) return true;
    if (COPIERS.has(name)) {
      const option = args.findIndex((a) => a === "-t" || a.startsWith("--target-directory"));
      // `ln` with one path puts the link where it runs.
      const target = option < 0 ? (name === "ln" && paths.length === 1 ? "." : paths.at(-1)) : args[option]!.includes("=") ? args[option]!.split("=")[1] : args[option + 1];
      // The folder itself, or a copy of one by its name put where it is.
      return target !== undefined && (inFolder(target) || paths.some((p) => p !== target && inFolder(join(target, basename(p)))));
    }
    const inPlace = IN_PLACE.get(name);
    return inPlace !== undefined && args.some((a) => inPlace.test(a)) && paths.some(inFolder);
  };

  let words: Array<string> = [];
  let redirect: string | undefined;
  // `$(pwd)` is put in later, by `expand`: here it mustn't end its word.
  const text = withoutHeredocs(command).replace(/\$\(\s*pwd\s*\)/g, "$${PWD}");
  for (const [, op, word] of [...text.matchAll(TOKENS), [undefined, ";", undefined] as const]) {
    if (word !== undefined) {
      if (redirect === undefined) words.push(expand(unquoted(word)));
      // `2>&1` goes to another output, not a file.
      else if (redirect.includes(">") && !(redirect.endsWith("&") && /^(\d+|-)$/.test(word)) && inFolder(expand(unquoted(word)))) return true;
      redirect = undefined;
    } else if (op !== undefined && /[<>]/.test(op)) redirect = op;
    else if (op !== undefined) {
      redirect = undefined;
      if (writes(words)) return true;
      words = [];
      // After the words before it: `cd $(…)` goes somewhere itself.
      if (op.includes("(")) outer.push(here);
      // A subshell's `cd` ends with it.
      if (op.includes(")")) here = outer.pop() ?? here;
    }
  }
  return false;
};
