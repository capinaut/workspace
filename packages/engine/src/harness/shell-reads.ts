import { tmpdir } from "node:os";
import { basename, dirname, isAbsolute, join, resolve } from "node:path";
import { namesPrivate } from "../field-notes.ts";
import { findCommand } from "./find-command.ts";
import { gitCommand, gitReads, gitTop } from "./git-reads.ts";
import { hasWildcard, type HiddenFiles, keptByGlobs, real, type SearchFilter, wildcard } from "./hidden-files.ts";
import { filesIn, inlineCode, scriptCode, scriptReads } from "./inline-code.ts";
import { FOUND, type Input, isUnknown, NUMBER, type ShellCommand, someCommand, UNENDED, UNKNOWN } from "./shell-commands.ts";

// Whether a shell command reads files a session never does (private Field
// Notes, the Host's own files), so it can be refused before it runs.
//
// A command that names one is refused, whatever program it runs: nothing a
// session does needs them. So is one that searches, lists or copies a folder
// they're in (rg, grep -r, find, cp -r, tar, …), unless its options surely
// leave them out. Paths are read as in shell-commands.ts, with links followed.
//
// `sure`: while there are private Field Notes, a command is refused too when
// it could read them and what it reads can't be told: a path from a variable,
// a pipe or a file, a folder a `cd` can't be followed to, code that builds its
// paths, git's history. What simple commands print is followed (`outputOf`),
// so a loop over named files runs.
//
// It reads the command's text, and isn't a sandbox. It doesn't see what a
// script file does, or a program it doesn't know with no path in its words, or
// a server the session started. docs/ui/slice-2.md says so.

/** How a command reaches them: it names one, searches a folder they're in (`lists`: only for names), or may, for all that can be told. */
export type Reach = { readonly by: "name" } | { readonly by: "search"; readonly lists: boolean } | { readonly by: "unclear"; readonly why: string };

interface Search extends SearchFilter {
  /** Where it starts; none is where it runs. */
  readonly from: ReadonlyArray<string>;
  /** It shows files' names, not what's in them. */
  readonly lists?: boolean;
}

const words = (text: string) => new Set(text.split(" "));
/** These read no files' contents, whatever they're given. */
const HARMLESS = words(
  ": true false echo printf test [ [[ let cd pushd popd dirs pwd exit return break continue shift set unset export declare typeset local readonly read mapfile readarray getopts alias unalias hash type " +
    "which whereis command umask ulimit wait kill pkill pgrep trap jobs fg bg disown times shopt setopt sleep date cal seq basename dirname realpath readlink mktemp mkdir rmdir touch rm unlink chmod chown " +
    "uname whoami hostname id groups nproc arch tty stty clear reset tput sync df du free uptime ps top lsof printenv locale expr yes tr tee env sudo eval exec nohup",
);
/** What these read is the files they're given: not a folder with what's in it. */
const PLAIN = words(
  "cat head tail wc sed gsed awk gawk mawk grep egrep fgrep zgrep zcat gzcat bzcat xzcat less more bat batcat nl tac rev sort uniq cut paste join comm column fold fmt expand jq yq xq file stat diff cmp " +
    "strings xxd od hexdump base64 md5 md5sum shasum sha1sum sha256sum sha512sum cksum iconv split csplit gzip gunzip bzip2 xz bc dc cp mv ln install pdftotext pdfinfo xmllint html2text unzip ls",
);
const GREPS = words("grep egrep fgrep zgrep rgrep");
const FINDERS = words("rg ripgrep ag ack ugrep ug");
const COPIERS = words("cp mv ln install scp rsync");
/** What they're given to send is after an `@`, or in a file an option names. */
const SENDERS = words("curl wget http https xh");

/** Options whose value, the next word, isn't a file, by program. */
const VALUED: Record<string, RegExp> = {
  grep: /^(-[A-Za-z]*[emABCdD]|--(regexp|max-count|(after|before)-context|context|include|exclude|exclude-dir|directories))$/,
  rg: /^(-[A-Za-z]*[emABCgtTjMrEd]|--(regexp|max-count|(after|before)-context|context|glob|iglob|type|type-not|threads|max-columns|replace|encoding|max-depth|sort|sortr|color|ignore|ignore-dir))$/,
  fd: /^(-[detEc]|--(max-depth|extension|type|exclude|color))$/,
  tree: /^-[LIPo]$/,
  jq: /^(--indent|-L)$/,
  yq: /^(-[opI]|--(output-format|input-format|indent))$/,
  sed: /^(-[nErsuz]*[el]|--(expression|line-length))$/,
  awk: /^(-[Fv]|--(field-separator|assign))$/,
  head: /^(-[nc]|--(lines|bytes))$/,
  tail: /^(-[ncs]|--(lines|bytes|pid|sleep-interval))$/,
  sort: /^(-[ktoST]|--(key|field-separator|output|buffer-size))$/,
  uniq: /^-[fsw]$/,
  cut: /^(-[dfcb]|--(delimiter|fields|characters|bytes|output-delimiter))$/,
  paste: /^-d$/,
  join: /^-[t12oaev]$/,
  column: /^-[tscoN]$/,
  fold: /^-w$/,
  xxd: /^-[lsc]$/,
  od: /^-[AjNtw]$/,
  bat: /^(-[lrH]|--(language|line-range|style|theme|color|paging))$/,
  pdftotext: /^-[flrxyWH]$/,
  iconv: /^-[ft]$/,
  split: /^-[lbna]$/,
};
/** Who these are for that. */
const ALIKE: Record<string, string> = { egrep: "grep", fgrep: "grep", zgrep: "grep", rgrep: "grep", ripgrep: "rg", ag: "rg", ack: "rg", ugrep: "rg", ug: "rg", fdfind: "fd", gawk: "awk", mawk: "awk", gsed: "sed", batcat: "bat", xq: "yq" };
const valuedBy = (name: string) => VALUED[ALIKE[name] ?? name];
/** The first word these are given is a script or a pattern, unless an option holds it. */
const PATTERN_GIVEN = /^(-[A-Za-z]*[ef]|--(regexp|file|expression)(=.*)?|--files)$/;
const SCRIPTED = words("sed gsed awk gawk mawk jq yq xq");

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
const searched = (name: string, args: ReadonlyArray<string>) => operands(args, valuedBy(name)).slice(has(args, PATTERN_GIVEN) ? 0 : 1);

/** All but where it's copied to. */
const copied = (args: ReadonlyArray<string>) => {
  const paths = operands(args);
  return has(args, /^(-[A-Za-z]*t$|--target-directory)/) || paths.length === 1 ? paths : paths.slice(0, -1);
};

/** Keeps a path unless a folder or file in it has one of these names (`private`), as options that leave out names do. */
const besides = (names: ReadonlyArray<string>) => {
  const left = names.filter((name) => name !== "" && !name.includes("/") && !isUnknown(name)).map((name) => wildcard(name));
  return (path: string) => !path.split("/").some((part) => left.some((name) => name.test(part)));
};
/** `*\/private\/*` leaves out what `private` does, where patterns with folders are taken. */
const folderNames = (patterns: ReadonlyArray<string>) => patterns.map((pattern) => /^\*{1,2}\/([^/]+)(?:\/\*{1,2})?$/.exec(pattern)?.[1] ?? pattern);

/** What a command goes through whole; undefined when it does no such thing. `find` is read by its own tests. */
const searchOf = (name: string, args: ReadonlyArray<string>): Search | undefined => {
  if (GREPS.has(name)) {
    if (name !== "rgrep" && !has(args, /^(-[A-Za-z]*[rR]|--(rec|der)\w*|--dir\w*=recurse$)/) && !args.includes("recurse")) return undefined;
    const [includes, excludes, folders] = [valuesOf(args, "--include"), valuesOf(args, "--exclude"), valuesOf(args, "--exclude-dir")];
    return {
      from: searched(name, args),
      keeps: (path) => {
        const [file, above] = [basename(path), path.split("/").slice(0, -1)];
        const matches = (globs: ReadonlyArray<string>, name: string) => globs.some((glob) => wildcard(glob).test(name));
        return (includes.length === 0 || matches(includes, file)) && !matches(excludes, file) && !above.some((folder) => matches(folders, folder));
      },
    };
  }
  if (FINDERS.has(name)) {
    const globs = valuesOf(args, "-g", "--glob", "--iglob");
    const kept = besides(name === "rg" ? [] : valuesOf(args, "--ignore-dir", ...(name === "ag" ? ["--ignore"] : [])));
    return { from: searched(name, args), depth: numberOf(valuesOf(args, "-d", "--max-depth")), keeps: (path) => keptByGlobs(globs, path) && kept(path) };
  }
  switch (name) {
    case "git": {
      const { folder, command, rest } = gitCommand(args);
      if (command !== "grep") return undefined;
      const from = searched("grep", rest);
      return { from: (from.length === 0 ? ["."] : from).map((path) => (isAbsolute(path) ? path : join(folder, path))) };
    }
    case "fd":
    case "fdfind":
      return valuesOf(args, "-t", "--type").includes("d")
        ? undefined
        : { from: operands(args, VALUED["fd"]).slice(1), lists: !has(args, /^(-[xX]|--exec(-batch)?)$/), depth: numberOf(valuesOf(args, "-d", "--max-depth")), keeps: besides(folderNames(valuesOf(args, "-E", "--exclude"))) };
    case "tree":
      return args.includes("-d") ? undefined : { from: operands(args, VALUED["tree"]), lists: true, depth: numberOf(valuesOf(args, "-L")), keeps: besides(valuesOf(args, "-I").flatMap((names) => names.split("|"))) };
    case "ls":
      return has(args, /^(-[A-Za-z1]*R|--rec\w*)/) ? { from: operands(args), lists: true } : undefined;
    case "cp":
      return has(args, /^(-[A-Za-z]*[rRa]|--(rec|arc)\w*)/) ? { from: copied(args) } : undefined;
    case "scp":
    case "rsync":
      return has(args, /^(-[A-Za-z]*[ra]|--(rec|arc)\w*)/) ? { from: copied(args), keeps: besides(folderNames(valuesOf(args, "--exclude").map((path) => path.replace(/\/$/, "")))) } : undefined;
    // Moved or linked elsewhere, they could be read there.
    case "mv":
      return { from: copied(args) };
    case "ln":
      return { from: copied(args) };
    case "diff":
      return has(args, /^(-[A-Za-z]*r|--rec\w*)/) ? { from: operands(args), keeps: besides(valuesOf(args, "-x", "--exclude")) } : undefined;
    case "zip":
      return has(args, /^(-[A-Za-z]*r|--rec[\w-]*)/) ? { from: operands(args).slice(1) } : undefined;
    case "tar": {
      const valued = /^(-[A-Za-z]*[fCTXbg]|--(file|directory|exclude|files-from))$/;
      if (/^-?[A-Za-z]*[xt]/.test(args[0] ?? "") || has(args, /^--(extract|get|list)$/)) return undefined;
      const inside = valuesOf(args, "-C", "--directory");
      const paths = operands(/^-/.test(args[0] ?? "") ? args : args.slice(args[0]?.includes("f") ? 2 : 1), valued);
      return { from: [...inside, ...paths, ...inside.flatMap((folder) => paths.map((path) => join(folder, path)))], keeps: besides(folderNames(valuesOf(args, "--exclude"))) };
    }
    case "python":
    case "python3":
      return args[0] === "-m" && args[1] === "http.server" ? { from: valuesOf(args, "-d", "--directory") } : undefined;
    default:
      return undefined;
  }
};
/** These search where they run when they're given no path. */
const SEARCHES_HERE = new Set([...GREPS, ...FINDERS, "git", "fd", "fdfind", "tree", "ls", "python", "python3"]);

/** The options that leave files out or say which to take: their values aren't paths to read. */
const FILTERS = /^(-[gEIx]|--(exclude|exclude-dir|glob|iglob|ignore|ignore-dir|include))$/;
/** A file that lists what to read. */
const LISTS_OF_FILES = /^--(files-from|files0-from|from-file|input-file|arg-file)(=|$)/;

/** What a word names, read as a path: `--file=x`, `@x` and `file:///x` name x. */
const spelled = (word: string): ReadonlyArray<string> => {
  const value = /^-?-?[\w-]+=([\s\S]*)$/.exec(word)?.[1];
  return [word, ...(value === undefined ? [] : [value])].flatMap((path) => (/^[@<]/.test(path) ? [path, path.slice(1)] : path.startsWith("file:") ? [path, path.replace(/^file:(\/\/[^/]*)?/, "")] : [path]));
};

/** The files a program is given to read, as far as its options are known. */
const filesOf = (name: string, args: ReadonlyArray<string>): ReadonlyArray<string> => {
  if (GREPS.has(name)) return [...searched(name, args), ...valuesOf(args, "-f", "--file")];
  if (COPIERS.has(name)) return copied(args);
  // `--arg name value` has two.
  const given = name === "jq" ? args.flatMap((a, i) => (/^--(arg|argjson)$/.test(args[i - 2] ?? "") || /^--(arg|argjson|slurpfile|rawfile)$/.test(args[i - 1] ?? "") ? [] : [a])) : args;
  const paths = operands(given, valuedBy(name));
  return SCRIPTED.has(name) && !has(args, PATTERN_GIVEN) ? paths.slice(1) : paths;
};

/** How a shell command reaches the hidden files; undefined when it doesn't, as far as can be told. `sure`: also when it can't be told that it doesn't. */
export const readsIn = (hidden: HiddenFiles, command: string, cwd: string, sure = false): Reach | undefined => {
  let unclear: Reach | undefined;
  const lost = (why: string) => {
    unclear ??= { by: "unclear", why };
    return undefined;
  };

  /** Files this command writes, and what in them, when its text says: a script it then runs. */
  const written = new Map<string, Input | undefined>();
  const isShell = /^(bash|sh|zsh|dash|ksh|fish|source|\.)$/;

  /** How one command does. */
  const reachOf = (command: ShellCommand): Reach | undefined => {
    const { name, args, here, inputs, assigned, run } = command;
    const at = (path: string) => resolve(here, path);
    /** Whether where a word leads can't be told. */
    const untold = (word: string) => word !== FOUND && isUnknown(word.startsWith("-") ? word : at(word));
    /** Whether a word names them. Text isn't a path. */
    const namesOne = (word: string, folders = false) =>
      word !== "" && word.length <= 1000 && !word.includes("\n") && (hidden.holds(at(word)) || (hasWildcard(word) && (hidden.matches(at(word)) || (folders && hidden.matchesFolder(at(word))))));
    const values = [...inputs, ...assigned.map(([, value]) => value)];
    if (values.some((word) => namesOne(word))) return { by: "name" };
    if (sure && isUnknown(name)) return lost("the program it runs");
    if (sure && inputs.some(untold)) return lost("the file given to it");

    if (name === "find" || name === "gfind") {
      const { from, runs, reaches } = findCommand(args);
      if (from.some((path) => namesOne(path))) return { by: "name" };
      if (sure && from.some(untold)) return lost("where find starts");
      const { listed, run: reached } = reaches(hidden, here);
      for (const { words, path } of reached) run(words.map((word) => word.replaceAll("{}", path)));
      if (listed.some((path) => hidden.files.includes(path))) return { by: "search", lists: true };
      for (const words of runs) run(words.map((word) => word.replaceAll("{}", FOUND)));
      return undefined;
    }

    // The first word of a grep is what it looks for, not a file; nor are what its options leave out.
    const isGrep = GREPS.has(name) || FINDERS.has(name);
    const pattern = isGrep && !has(args, PATTERN_GIVEN) ? operands(args, valuedBy(name))[0] : undefined;
    const search = searchOf(name, args);
    const paths = args.filter((a, i) => a !== pattern && !(search !== undefined && (FILTERS.test(args[i - 1] ?? "") || FILTERS.test(a.replace(/=.*$/s, "")))));
    const known = PLAIN.has(name) || HARMLESS.has(name) || search !== undefined || name === "for" || name === "";
    if ([name, ...paths.flatMap(spelled)].some((word) => namesOne(word, !known || name === "ls"))) return { by: "name" };

    for (const path of [...command.outputs, ...(name === "tee" ? operands(args) : [])]) {
      const lines = sure ? ended(outputOf(hidden, command)) : [];
      const text = name === "cat" || name === "tee" ? command.input?.text : undefined;
      written.set(at(path), text !== undefined ? { lines, text } : lines.length > 0 && !lines.some(isUnknown) ? { lines } : undefined);
    }
    /** The script it runs: a file, unless its text is in the command. */
    const script = isShell.test(name) ? operands(args)[0] : scriptCode(name, args, "") !== undefined ? operands(args)[0] : name.includes(".") ? command.program : undefined;
    const own = script !== undefined && written.has(at(script)) ? { text: written.get(at(script)) } : undefined;
    const ownText = own?.text?.text ?? own?.text?.lines.join("\n");
    const code = inlineCode(name, args, command.input) ?? (own === undefined ? undefined : scriptCode(name, args, ownText));
    if (code?.code !== undefined && namesPrivate(code.code)) return { by: "name" };
    const isOther = !known && code === undefined && name !== "git";
    if (isOther && args.some(namesPrivate)) return { by: "name" };

    if (search !== undefined) {
      // Given another command's output and no path, rg searches that.
      const from = search.from.length === 0 && SEARCHES_HERE.has(name) && !(command.input !== undefined && FINDERS.has(name)) ? ["."] : search.from;
      if (from.some((path) => hidden.under(at(path), search))) return { by: "search", lists: search.lists === true };
      if (sure && from.some(untold)) return lost(`where ${name} looks`);
    }
    if (!sure) return undefined;

    // ---- What it reads must be told ----
    if (has(args, LISTS_OF_FILES) || (name === "tar" && has(args, /^-[A-Za-z]*T/)) || /^(cpio|pax|parallel)$/.test(name)) return lost("the list of files it's given");
    if (name === "git") {
      const why = gitReads(hidden, args, here, assigned.some(([variable]) => variable.startsWith("GIT_")));
      return why === undefined ? undefined : lost(why);
    }
    if (HARMLESS.has(name) || name === "" || name === "for") return undefined;
    if (SENDERS.has(name)) {
      const sends = args.some((a, i) => isUnknown(a) && (/^(-T|-K|-i|--(upload-file|config|input-file|post-file|body-file))$/.test(args[i - 1] ?? "") || /^(@|file:|[^=\s]*=[@<]|--(upload-file|config|input-file|post-file|body-file)=)/.test(a)));
      return sends ? lost("the file it sends") : undefined;
    }
    if (own !== undefined && code === undefined) {
      // Another program's script, by its first line, or the shell's.
      if (ownText === undefined || /^#!(?!.*\b(ba|z|da|k)?sh\b)/.test(ownText)) return lost("the script it writes and runs");
      run(["sh", "-c", ownText, script!, ...args]);
      return undefined;
    }
    if (!PLAIN.has(name) && operands(args).some((a) => /^\/dev\/(stdin|fd\/)/.test(a))) return lost("the text it runs");
    if (/awk$|sed$/.test(name) && valuesOf(args, "-f", "--file").some((a) => a.startsWith("/dev/"))) return lost(`the files ${name}'s script reads`);
    if (code !== undefined) {
      const read = filesIn(code);
      if ("why" in read) return lost(read.why);
      if (read.files.some(untold)) return lost("a file its code opens");
      if (read.files.some((file) => namesOne(file))) return { by: "name" };
    }
    if (/^(g|m)?awk$|^g?sed$/.test(name)) {
      const scripts = has(args, PATTERN_GIVEN) ? valuesOf(args, "-e", "--expression") : operands(args, valuedBy(name)).slice(0, 1);
      for (const script of scripts) {
        const { reads, runs } = scriptReads(name, script);
        if (reads) return lost(`the files ${name}'s script reads`);
        for (const command of runs) run(["sh", "-c", command]);
      }
    }
    if ((search !== undefined && !COPIERS.has(name)) || (name === "tar" && search === undefined)) return undefined;
    const files = PLAIN.has(name) ? filesOf(name, args) : code !== undefined ? code.args : args;
    if (files.some((file) => spelled(file).some(untold))) return lost(`the files ${name} is given`);
    if (PLAIN.has(name)) return undefined;

    // A program this doesn't know may go through a folder it's given, or run the text it's given.
    if (files.some((file) => !/\s/.test(file) && spelled(file).some((path) => path !== "" && !path.startsWith("-") && hidden.under(at(path))))) return { by: "search", lists: false };
    if (files.some((file) => /[\s(]/.test(file) && /\b(dossiers|field-notes)\b/.test(file))) return lost(`what ${name} does with text that names Dossiers`);
    return undefined;
  };

  let reach: Reach | undefined;
  const refused = someCommand(command, cwd, (one) => (reach = reachOf(one)) !== undefined, sure ? { outputOf: (one) => outputOf(hidden, one), lost } : undefined);
  return refused ? reach : unclear;
};

/** What a command's lines of output can be: only what's plain from its words. */
const ended = (lines: ReadonlyArray<string>) => lines.map((line) => line.replace(UNENDED, ""));
const outputOf = (hidden: HiddenFiles, { name, args, here, input }: ShellCommand): ReadonlyArray<string> => {
  const unknown = [UNKNOWN];
  const paths = operands(args, valuedBy(name));
  const flags = args.filter((a) => /^-./.test(a));
  /** Each of the values an operand can have, or that it can't be told. */
  const each = (to: (path: string) => string) => (paths.length === 0 ? unknown : paths.map((path) => (isUnknown(path) || path === FOUND ? UNKNOWN : to(path))));
  switch (name) {
    case "echo":
      return [args.filter((a, i) => !(i === 0 && /^-[neE]+$/.test(a))).join(" ") + (/^-[eE]*n/.test(args[0] ?? "") ? UNENDED : "")];
    case "printf":
      if (/^%s\\[n0]$/.test(args[0] ?? "")) return args.slice(1);
      if (args[0] === "%s" && args.length === 2) return [args[1]! + UNENDED];
      return /^[^%\\]*(\\n)?$/.test(args[0] ?? "") ? [args[0]!.endsWith("\\n") ? args[0]!.slice(0, -2) : args[0]! + UNENDED] : unknown;
    case "pwd":
      return [here];
    case "date":
      return args.length > 0 && args.filter((a) => a !== "-u").every((a) => /^\+%[-YmdHMSFTsjyNVuUkIlG%_:TZ0-9 ]*$/.test(a)) ? [NUMBER] : unknown;
    case "seq":
      return args.every((a) => /^-?[\d.]+$/.test(a)) ? [NUMBER] : unknown;
    case "wc":
      return paths.length === 0 ? [NUMBER] : unknown;
    case "basename":
      return flags.length > 0 ? unknown : args.slice(0, 1).map((path) => (isUnknown(path) || path === FOUND ? UNKNOWN : basename(path, isUnknown(args[1] ?? "") ? "" : args[1])));
    case "dirname":
      return each(dirname);
    case "realpath":
    case "readlink":
      return each((path) => real(resolve(here, path)));
    case "mktemp":
      return paths.length === 0 && flags.every((a) => a === "-d") ? [join(tmpdir(), "tmp.[0-9A-Za-z]*")] : unknown;
    case "git": {
      const top = args.join(" ") === "rev-parse --show-toplevel" ? gitTop(here) : undefined;
      return top === undefined ? unknown : [top];
    }
    case "ls":
      // The names in a folder, and files as they're given.
      if (!flags.every((a) => /^-[1tSrhcUFAd]+$/.test(a)) || has(flags, /F/)) return unknown;
      return has(flags, /d/) ? each((path) => path) : paths.length === 0 ? ["*"] : ["*", ...each((path) => path)];
    case "find": {
      const { from, prints, reaches } = findCommand(args);
      if (!prints || from.some((path) => isUnknown(resolve(here, path)))) return unknown;
      // Its folders above the hidden files are told apart: a search of one would find them.
      return [FOUND, ...reaches(hidden, here).listed];
    }
    case "rg":
    case "grep":
      if (has(flags, /^(-[A-Za-z]*l|--files|--files-with-matches)$/)) return [FOUND];
      if (has(flags, /^-[A-Za-z]*c$/) && input !== undefined) return [NUMBER];
      return input !== undefined && filesOf(name, args).length === 0 && flags.every((a) => /^(-[EFGPiwvxqe]+|--line-buffered)$/.test(a)) ? input.lines : unknown;
    case "head":
    case "tail":
    case "sort":
    case "uniq":
    case "tac":
    case "cat":
      return input !== undefined && paths.length === 0 && !has(flags, /^(-[A-Za-z]*[cbfn]|--bytes.*|--count)$/) ? input.lines : input !== undefined && paths.length === 0 && /^(head|tail|sort)$/.test(name) && !has(flags, /^(-c|--bytes)/) ? input.lines : unknown;
    case "tee":
      return input?.lines ?? unknown;
    default:
      return name === "" || name === "for" || SILENT.has(name) ? [] : unknown;
  }
};
/** These print nothing. */
const SILENT = words(": true false test [ [[ let cd pushd popd exit return break continue shift set unset export declare typeset local readonly read mapfile readarray getopts trap wait sleep mkdir rmdir touch rm chmod cp mv ln");
