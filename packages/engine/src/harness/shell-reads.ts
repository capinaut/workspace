import { basename, resolve } from "node:path";
import { type HiddenFiles, hasWildcard, keptByGlobs, type SearchFilter, wildcard } from "./hidden-files.ts";
import { type ShellCommand, someCommand } from "./shell-commands.ts";

// Whether a shell command plainly reads files a session never does (private
// Field Notes, the Host's own files), so it can be refused before it runs.
//
// A command that names one is refused, whatever program it runs: nothing a
// session does needs them. So is one that searches, lists or copies a folder
// they're in, by the programs that do that (rg, grep -r, find, cp -r, tar, …),
// unless its options surely leave them out. Paths are read as in
// shell-commands.ts, with links followed.
//
// It isn't a sandbox. It doesn't see what a script or `python3` reads by a
// path it works out (`os.walk("dossiers")`), what other programs read (`git
// diff` in a research folder kept in git), or what a server the session
// started would. docs/ui/sessions.md says so.

/** How a command reaches them: it names one, or searches a folder they're in (`lists`: only for names). */
export type Reach = { readonly by: "name" } | { readonly by: "search"; readonly lists: boolean };

interface Search extends SearchFilter {
  /** Where it starts; none is where it runs. */
  readonly from: ReadonlyArray<string>;
  /** It shows files' names, not what's in them. */
  readonly lists?: boolean;
}

/** These don't go into a folder a pattern of theirs matches. */
const PLAIN = new Set([
  "cat", "head", "tail", "wc", "sed", "awk", "gawk", "grep", "egrep", "fgrep", "less", "more", "nl", "tac", "sort", "uniq", "cut", "jq", "file", "stat", "diff", "cp",
  "echo", "printf", "test", "[", "md5sum", "sha256sum",
]);
const GREPS = new Set(["grep", "egrep", "fgrep", "zgrep"]);
const FINDERS = new Set(["rg", "ag", "ack"]);

/** Options whose value is the next word, by program. */
const VALUED: Record<string, RegExp> = {
  grep: /^(-[A-Za-z]*[efmABCdD]|--(regexp|file|max-count|(after|before)-context|context|include|exclude|exclude-dir|directories))$/,
  rg: /^(-[A-Za-z]*[efmABCgtTjMrEd]|--(regexp|file|max-count|(after|before)-context|context|glob|iglob|type|type-not|threads|max-columns|replace|encoding|max-depth|sort|sortr|color))$/,
  fd: /^(-[detExXc]|--(max-depth|extension|type|exclude|exec|color))$/,
  tree: /^-[LIPo]$/,
};

/** The words that aren't options or their values. */
const operands = (args: ReadonlyArray<string>, valued?: RegExp): Array<string> => {
  const found: Array<string> = [];
  for (let i = 0; i < args.length; i++) {
    const word = args[i]!;
    if (word === "--") return [...found, ...args.slice(i + 1)];
    if (!word.startsWith("-") || word === "-") found.push(word);
    else if (valued?.test(word)) i++;
  }
  return found;
};

/** The values given to an option: `-g x`, `-gx`, `--glob x`, `--glob=x`. */
const valuesOf = (args: ReadonlyArray<string>, ...names: ReadonlyArray<string>): Array<string> =>
  args.flatMap((word, i) => {
    for (const name of names) {
      if (word === name) return args.slice(i + 1, i + 2);
      if (name.startsWith("--") ? word.startsWith(`${name}=`) : word.startsWith(name) && !word.startsWith("--")) return [word.slice(name.length + (name.startsWith("--") ? 1 : 0))];
    }
    return [];
  });
const numberOf = (values: ReadonlyArray<string>) => (values.length > 0 && /^\d+$/.test(values[0]!) ? Number(values[0]) : undefined);
const has = (args: ReadonlyArray<string>, option: RegExp) => args.some((a) => option.test(a));

/** What grep, rg and the like search: their files, past the pattern. */
const searched = (args: ReadonlyArray<string>, valued: RegExp | undefined, given: RegExp) => operands(args, valued).slice(has(args, given) ? 0 : 1);
const PATTERN_GIVEN = /^(-[A-Za-z]*[ef]|--(regexp|file)(=.*)?|--files)$/;

/** All but where it's copied to. */
const copied = (args: ReadonlyArray<string>) => {
  const paths = operands(args);
  return has(args, /^(-t|--target-directory)/) ? paths : paths.slice(0, -1);
};

/** What a command goes through whole; undefined when it does no such thing. */
const searchOf = (name: string, args: ReadonlyArray<string>): Search | undefined => {
  if (GREPS.has(name)) {
    if (!has(args, /^(-[A-Za-z]*[rR]|--(dereference-)?recursive$|--directories=recurse$)/) && !valuesOf(args, "-d").includes("recurse")) return undefined;
    const [includes, excludes, folders] = [valuesOf(args, "--include"), valuesOf(args, "--exclude"), valuesOf(args, "--exclude-dir")];
    return {
      from: searched(args, VALUED["grep"], PATTERN_GIVEN),
      keeps: (path) => {
        const [file, above] = [basename(path), path.split("/").slice(0, -1)];
        const matches = (globs: ReadonlyArray<string>, name: string) => globs.some((glob) => wildcard(glob).test(name));
        return (includes.length === 0 || matches(includes, file)) && !matches(excludes, file) && !above.some((folder) => matches(folders, folder));
      },
    };
  }
  if (FINDERS.has(name)) {
    const globs = valuesOf(args, "-g", "--glob", "--iglob");
    return { from: searched(args, VALUED["rg"], PATTERN_GIVEN), depth: numberOf(valuesOf(args, "-d", "--max-depth")), keeps: (path) => keptByGlobs(globs, path) };
  }
  switch (name) {
    case "git":
      return args[0] === "grep" ? { from: searched(args.slice(1), VALUED["grep"], PATTERN_GIVEN) } : undefined;
    case "find": {
      const given = args.filter((a) => !/^-[LHP]$/.test(a));
      const start = given.findIndex((a) => /^[-(!]/.test(a));
      const tests = start < 0 ? [] : given.slice(start);
      if (tests.includes("-type") && tests[tests.indexOf("-type") + 1] === "d") return undefined;
      // Read only when they all must hold.
      const names = has(tests, /^(-o|-or|,|!|-not)$/) ? [] : valuesOf(tests, "-name", "-iname").filter((value) => value !== "");
      return {
        from: start < 0 ? given : given.slice(0, start), lists: true, depth: numberOf(valuesOf(tests, "-maxdepth")),
        keeps: (path) => names.every((glob) => new RegExp(wildcard(glob).source, "i").test(basename(path))),
      };
    }
    case "fd":
    case "fdfind":
      return valuesOf(args, "-t", "--type").includes("d") ? undefined : { from: operands(args, VALUED["fd"]).slice(1), lists: true, depth: numberOf(valuesOf(args, "-d", "--max-depth")) };
    case "tree":
      return args.includes("-d") ? undefined : { from: operands(args, VALUED["tree"]), lists: true, depth: numberOf(valuesOf(args, "-L")) };
    case "ls":
      return has(args, /^(-[A-Za-z1]*R|--recursive$)/) ? { from: operands(args), lists: true } : undefined;
    case "cp":
      return has(args, /^(-[A-Za-z]*[rRa]|--(recursive|archive)$)/) ? { from: copied(args) } : undefined;
    case "scp":
    case "rsync":
      return has(args, /^(-[A-Za-z]*[ra]|--(recursive|archive)$)/) ? { from: copied(args) } : undefined;
    // Moved elsewhere, they could be read there.
    case "mv":
      return { from: copied(args) };
    case "diff":
      return has(args, /^(-[A-Za-z]*r|--recursive$)/) ? { from: operands(args) } : undefined;
    case "zip":
      return has(args, /^(-[A-Za-z]*r|--recurse-paths$)/) ? { from: operands(args).slice(1) } : undefined;
    case "tar":
      return /^-?[A-Za-z]*[xt]/.test(args[0] ?? "") || has(args, /^--(extract|get|list)$/) ? undefined : { from: operands(args.slice(1)) };
    default:
      return undefined;
  }
};
/** These search where they run when they're given no path. */
const SEARCHES_HERE = new Set([...GREPS, ...FINDERS, "git", "find", "fd", "fdfind", "tree", "ls"]);

/** How a shell command plainly reaches the hidden files; undefined when it doesn't, as far as its text tells. */
export const readsIn = (hidden: HiddenFiles, command: string, cwd: string): Reach | undefined => {
  let reach: Reach | undefined;
  someCommand(command, cwd, ({ name, args, here, inputs, assigned, piped }: ShellCommand) => {
    const isGrep = GREPS.has(name) || FINDERS.has(name);
    // The first word of a grep is what it looks for, not a file.
    const pattern = isGrep && !has(args, PATTERN_GIVEN) ? operands(args, GREPS.has(name) ? VALUED["grep"] : VALUED["rg"])[0] : undefined;
    // `--file=x` names x.
    const words = [name, ...args.filter((a) => a !== pattern).flatMap((a) => (/^-?-?[\w-]+=/.test(a) ? [a, a.slice(a.indexOf("=") + 1)] : [a])), ...inputs, ...assigned];
    const names = words.some((word) => {
      // Text, not a path.
      if (word === "" || word.length > 1000 || word.includes("\n")) return false;
      const path = resolve(here, word);
      return hidden.holds(path) || (hasWildcard(word) && (hidden.matches(path) || (!PLAIN.has(name) && !searchOf(name, args) && hidden.matchesFolder(path))));
    });
    if (names) {
      reach = { by: "name" };
      return true;
    }
    const search = searchOf(name, args);
    if (search === undefined) return false;
    // Given another command's output and no path, rg searches that.
    const from = search.from.length === 0 && SEARCHES_HERE.has(name) && !(piped && FINDERS.has(name)) ? ["."] : search.from;
    if (!from.some((path) => hidden.under(resolve(here, path), search))) return false;
    reach = { by: "search", lists: search.lists === true };
    return true;
  });
  return reach;
};
