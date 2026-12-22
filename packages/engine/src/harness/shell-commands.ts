import { readdirSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, resolve } from "node:path";
import { hasWildcard, wildcard } from "./hidden-files.ts";
import { parseShell, type Piece, type Redirect, type ShellNode, type ShellWord } from "./shell-parse.ts";

// The simple commands a shell command runs, as far as reading its text tells:
// after `cd`s and variables, past the programs that run others (`timeout`,
// `xargs`, `bash -c`), in substitutions, loops and functions. What a session's
// shell writes (shell-writes.ts) and reads (shell-reads.ts) is judged on them.
//
// A word that can't be told holds `UNKNOWN`. Without `follow` that's all of a
// loop's variable and of what a command prints, and each command runs once: it
// refuses only what it's sure of. With it, every way the text can go is
// followed, with what simple commands print, and what can't be is said
// (`lost`): for a check that must be sure of the opposite.

/** In a word: a part that can't be told. */
export const UNKNOWN = "\0";
/** A whole word: a path that a search which passes over the hidden files found. */
export const FOUND = "\x01";
/** At the end of a line that a command printed: the next command's goes on from it. */
export const UNENDED = "\x02";
/** A number, as a pattern. */
export const NUMBER = "[0-9]*";
/** Whether a word can't be told, or not whole. */
export const isUnknown = (word: string) => word.includes(UNKNOWN) || (word.includes(FOUND) && word !== FOUND);

/** What a command is given to read on its input. */
export interface Input {
  /** What its lines can be. */
  readonly lines: ReadonlyArray<string>;
  /** All of it, when the command holds it: a here-document. */
  readonly text?: string;
}

export interface ShellCommand {
  /** The program, without what runs it (`sudo`, `xargs`); "" for a redirection or an assignment on its own. */
  readonly name: string;
  /** The same as it's written, with its path. */
  readonly program: string;
  /** Its words after that, expanded. */
  readonly args: ReadonlyArray<string>;
  /** Where it runs. */
  readonly here: string;
  /** Files it's given to read (`<`), and those its output goes to. */
  readonly inputs: ReadonlyArray<string>;
  readonly outputs: ReadonlyArray<string>;
  /** Variables set for it, or by it. */
  readonly assigned: ReadonlyArray<readonly [name: string, value: string]>;
  /** Undefined when it's given nothing. */
  readonly input: Input | undefined;
  /** Runs another command from it, as `find -exec` does. */
  readonly run: (words: ReadonlyArray<string>, here?: string) => void;
}

export interface Follow {
  /** What a command's lines of output can be. */
  readonly outputOf: (command: ShellCommand) => ReadonlyArray<string>;
  /** Something the command runs can't be told, and why. */
  readonly lost: (why: string) => void;
}

/** These run the command that follows their options (`valued`: with a value of its own) and `skip` words more. */
const WRAPPERS: Record<string, { readonly valued?: RegExp; readonly skip?: number }> = {
  sudo: { valued: /^(-[ugpCDhrtTU]|--(user|group|chdir|host|prompt|role|type))$/ },
  doas: { valued: /^-[uC]$/ },
  env: { valued: /^(-[uCS]|--(unset|chdir|split-string))$/ },
  xargs: { valued: /^(-[InPLdsaE]|--(replace|max-args|max-procs|max-lines|delimiter|max-chars|arg-file))$/ },
  time: { valued: /^(-[fo]|--(format|output))$/ },
  timeout: { valued: /^(-[ks]|--(kill-after|signal))$/, skip: 1 },
  gtimeout: { valued: /^(-[ks]|--(kill-after|signal))$/, skip: 1 },
  stdbuf: { valued: /^(-[ioe]|--(input|output|error))$/ },
  nice: { valued: /^(-n|--adjustment)$/ },
  ionice: { valued: /^(-[cnp]|--(class|classdata))$/ },
  chrt: { skip: 1 },
  taskset: { skip: 1 },
  flock: { valued: /^(-[wE]|--(timeout|conflict-exit-code))$/, skip: 1 },
  strace: { valued: /^-[oepsEau]$/ },
  caffeinate: { valued: /^-[tw]$/ },
  exec: { valued: /^-a$/ },
};
for (const name of ["nohup", "setsid", "command", "builtin", "busybox", "chronic", "unbuffer", "coproc", "noglob", "nocorrect"]) WRAPPERS[name] = {};
/** Their `run` does. */
const RUNNERS = new Set(["uv", "poetry", "pipenv", "rye", "hatch", "conda", "mamba"]);
const SHELLS = new Set(["bash", "sh", "zsh", "dash", "ksh", "fish", "rbash"]);
/** These set the variables they're given as `NAME=value`. */
const DECLARES = new Set(["export", "declare", "typeset", "local", "readonly"]);
/** Variables that are always a number. */
const NUMBERS = new Set(["#", "?", "$", "!", "RANDOM", "SECONDS", "LINENO", "UID", "EUID", "PPID", "BASHPID", "EPOCHSECONDS", "COLUMNS", "LINES"]);

/** Where a `cd` to a path that can't be told leads. */
const NOWHERE = `/${UNKNOWN}`;
/** More ways than this and a word can't be told, nor a loop's each go be followed. */
const MOST_WAYS = 64;
/** More names than this from braces (`{a,b}{c,d}…`), the same. */
const MOST_NAMES = 1024;
const MOST_GOES = 16;
/** More commands, or deeper in functions and `bash -c`, and it isn't followed further. */
const MOST_COMMANDS = 3000;
const DEEPEST = 12;

/** The words a wrapper runs, with the variables and the folder it runs them in; undefined when `words` isn't one's. */
const unwrap = (words: ReadonlyArray<string>) => {
  const name = basename(words[0] ?? "");
  const runner = RUNNERS.has(name) && words[1] === "run";
  const wrapper = runner ? {} : Object.hasOwn(WRAPPERS, name) ? WRAPPERS[name]! : undefined;
  if (wrapper === undefined) return undefined;
  const set: Array<readonly [string, string]> = [];
  const options: Array<readonly [string, string]> = [];
  let skip = wrapper.skip ?? 0;
  let at = runner ? 2 : 1;
  for (; at < words.length; at++) {
    const word = words[at]!;
    const value = /^(\w+)=(.*)$/s.exec(word);
    if (word === "--") {
      at++;
      break;
    } else if (word.startsWith("-") && word !== "-") options.push(wrapper.valued?.test(word) ? [word, words[++at] ?? ""] : /^--[\w-]+=/.test(word) ? [word.slice(0, word.indexOf("=")), word.slice(word.indexOf("=") + 1)] : [word, ""]);
    else if (name === "env" && value) set.push([value[1]!, value[2]!]);
    else if (skip-- <= 0) break;
  }
  const option = (pattern: RegExp) => options.find(([key]) => pattern.test(key))?.[1];
  return { name, words: words.slice(at), set, option };
};

/** The program a command's words run, past the variables it's given and what runs it. */
export const programIn = (words: ReadonlyArray<string>): Pick<ShellCommand, "name" | "args"> => {
  const own = words.slice(words.findIndex((word) => !/^\w+=/.test(word)));
  const inner = unwrap(own);
  return inner === undefined ? { name: basename(own[0] ?? ""), args: own.slice(1) } : programIn(inner.words);
};

const union = (...lists: ReadonlyArray<ReadonlyArray<string>>): ReadonlyArray<string> => {
  const all = [...new Set(lists.flat())];
  return all.length > MOST_WAYS ? [UNKNOWN] : all;
};
/** What two commands print, one after the other. */
const printing = (before: ReadonlyArray<string>, after: ReadonlyArray<string>) => (after.length > 0 && before.some((line) => line.endsWith(UNENDED)) ? [UNKNOWN] : union(before, after));
const ended = (lines: ReadonlyArray<string>) => lines.map((line) => line.replace(UNENDED, ""));
/** Every string made of one of each. */
const joined = (parts: ReadonlyArray<ReadonlyArray<string>>): ReadonlyArray<string> =>
  parts.reduce<ReadonlyArray<string>>((before, ways) => (before.length * ways.length > MOST_WAYS ? [UNKNOWN] : before.flatMap((b) => ways.map((w) => b + w))), [""]);

// While a word is put together: quoted braces, which make no alternatives, and where an unquoted value is split.
const BRACES = "{,}";
const QUOTED_BRACES = "\uE000\uE001\uE002";
const SPLIT = "\uE003";
const quoteBraces = (text: string) => text.replace(/[{,}]/g, (c) => QUOTED_BRACES[BRACES.indexOf(c)]!);
const unquoteBraces = (text: string) => text.replace(/[\uE000-\uE002]/g, (c) => BRACES[QUOTED_BRACES.indexOf(c)]!);

/** `a{b,c}` → `ab`, `ac`; `a{1..5}` as a pattern. */
const braces = (word: string): ReadonlyArray<string> => {
  const made = bracesIn(word, { left: MOST_NAMES });
  return made.length > MOST_NAMES ? [UNKNOWN] : made;
};
const bracesIn = (word: string, names: { left: number }): ReadonlyArray<string> => {
  if (names.left < 0) return [];
  for (let open = word.indexOf("{"); open >= 0; open = word.indexOf("{", open + 1)) {
    const parts: Array<string> = [];
    let [deep, from, close] = [0, open + 1, -1];
    for (let i = open + 1; i < word.length && close < 0; i++) {
      if (word[i] === "{") deep++;
      else if (word[i] === "}" && deep-- === 0) close = i;
      else if (word[i] === "," && deep === 0) {
        parts.push(word.slice(from, i));
        from = i + 1;
      }
    }
    if (close < 0) continue;
    const [before, last, after] = [word.slice(0, open), word.slice(from, close), word.slice(close + 1)];
    if (parts.length > 0) return [...parts, last].flatMap((part) => bracesIn(before + part + after, names));
    if (/^-?\d+\.\.-?\d+(\.\.-?\d+)?$/.test(last)) return bracesIn(before + NUMBER + after, names);
    if (/^[A-Za-z]\.\.[A-Za-z]$/.test(last)) return bracesIn(`${before}?${after}`, names);
  }
  names.left--;
  return [word];
};

interface Variable {
  /** What it can be; an array's items, all of them. */
  readonly values: ReadonlyArray<string>;
  readonly array?: boolean;
}
/** What the commands so far leave the shell with. */
interface State {
  /** The folders it can be in. */
  readonly here: ReadonlyArray<string>;
  readonly before: ReadonlyArray<string>;
  readonly pushed: ReadonlyArray<ReadonlyArray<string>>;
  readonly variables: ReadonlyMap<string, Variable>;
  readonly functions: ReadonlyMap<string, ShellNode>;
  /** Folders made on the way. */
  readonly made: ReadonlySet<string>;
  /** Only if a `cd` to a folder that's there fails. */
  readonly unlikely?: boolean;
}
/** Where a command that worked leaves the shell, and one that failed; undefined when it can't be, as after `exit`. */
interface Result {
  readonly ok: State | undefined;
  readonly failed: State | undefined;
  readonly out: ReadonlyArray<string>;
}

/** Thrown out of a command that's found. */
const STOP = Symbol("found");
/** Thrown out of one that isn't followed further. */
const ENOUGH = Symbol("enough");

const isFolder = (path: string): boolean => {
  try {
    if (!hasWildcard(path)) return statSync(path).isDirectory();
    const name = wildcard(basename(path));
    return !hasWildcard(dirname(path)) && readdirSync(dirname(path), { withFileTypes: true }).some((e) => e.isDirectory() && name.test(e.name));
  } catch {
    return false;
  }
};

/** Whether `found` is true of one of the commands a shell command runs, in order. */
export const someCommand = (command: string, cwd: string, found: (command: ShellCommand) => boolean, follow?: Follow): boolean => {
  let ran = 0;
  let deep = 0;

  // ---- What the shell is left with ----
  const merge = (a: State | undefined, b: State | undefined): State | undefined => {
    if (a === undefined || b === undefined || a === b) return a ?? b;
    if (follow === undefined || b.unlikely) return a;
    if (a.unlikely) return b;
    const variables = new Map<string, Variable>();
    for (const name of new Set([...a.variables.keys(), ...b.variables.keys()])) {
      const [one, two] = [a.variables.get(name), b.variables.get(name)];
      variables.set(name, one === two ? one! : { values: union(one?.values ?? [UNKNOWN], two?.values ?? [UNKNOWN]), ...(one?.array || two?.array ? { array: true } : {}) });
    }
    const { unlikely: _, ...rest } = a;
    return {
      ...rest, variables, here: union(a.here, b.here), before: union(a.before, b.before),
      pushed: a.pushed.length === b.pushed.length ? a.pushed.map((p, i) => union(p, b.pushed[i]!)) : [],
      functions: new Map([...a.functions, ...b.functions]), made: new Set([...a.made].filter((path) => b.made.has(path))),
    };
  };
  const after = ({ ok, failed }: Result) => merge(ok, failed);
  const both = (state: State | undefined, out: ReadonlyArray<string> = []): Result => ({ ok: state, failed: state, out });
  const setting = (state: State, set: ReadonlyArray<readonly [string, Variable]>): State =>
    set.length === 0 ? state : { ...state, variables: new Map([...state.variables, ...set]) };
  const same = (a: State | undefined, b: State | undefined) =>
    a === b || (a !== undefined && b !== undefined && JSON.stringify([a.here, [...a.variables]]) === JSON.stringify([b.here, [...b.variables]]));

  // ---- Words ----
  const variableIn = (written: string, inner: ReadonlyArray<Piece>, state: State): { readonly values: ReadonlyArray<string>; readonly all?: boolean } => {
    // What's in it runs, whatever comes of it.
    const operand = joined(inner.map((piece) => waysOf(piece, state)));
    const [, length, name = "", index = "", operator = ""] = /^(#(?=[\w@*])|!)?(\w+|[@*#?$!-])(\[[^\]]*\])?([\s\S]*)$/.exec(written) ?? [];
    if (length === "#" || (NUMBERS.has(name) && operator === "")) return { values: [NUMBER] };
    if (length === "!" || name === "") return { values: [UNKNOWN] };
    const variable = name === "PWD" ? { values: state.here } : name === "OLDPWD" ? { values: state.before } : name === "*" ? state.variables.get("@") : state.variables.get(name);
    const values = variable?.values ?? [UNKNOWN];
    const all = name === "@" || name === "*" || /^\[[@*]\]$/.test(index);
    if (operator === "") return { values, all };
    const change = (to: (value: string) => string) => ({ values: values.map((value) => (isUnknown(value) || value === FOUND ? UNKNOWN : to(value))), all });
    const given = operand.map((text) => text.slice(index.length)).map((text) => text.replace(/^(:?[-=+?]|%%?|##?)/, ""));
    if (/^:?[-=]/.test(operator)) return { values: union(values, given) };
    if (/^:?\+/.test(operator)) return { values: union([""], given) };
    if (/^:?\?/.test(operator)) return { values, all };
    if (/^##?\*\/$/.test(operator)) return change((value) => basename(value));
    if (/^%%?\/\*?$/.test(operator)) return change((value) => (operator.endsWith("*") ? dirname(value) : value.replace(/\/$/, "")));
    const [cut = ""] = given;
    if (/^[%#]/.test(operator) && given.length === 1 && !hasWildcard(cut) && !isUnknown(cut)) {
      return change((value) => (operator.startsWith("%") ? (value.endsWith(cut) ? value.slice(0, value.length - cut.length) : value) : value.startsWith(cut) ? value.slice(cut.length) : value));
    }
    return { values: [UNKNOWN] };
  };

  /** What a part of a word can be. */
  const waysOf = (piece: Piece, state: State): ReadonlyArray<string> => {
    // Unquoted, a value is split where it has spaces.
    const put = (values: ReadonlyArray<string>, quoted: boolean) => values.map((value) => quoteBraces(quoted ? value : value.replace(/\s+/g, SPLIT)));
    switch (piece.kind) {
      case "text":
        return [piece.quoted ? quoteBraces(piece.text) : piece.text];
      case "number":
        for (const inner of piece.inner) waysOf(inner, state);
        return [NUMBER];
      case "process":
        run(piece.body, state, undefined);
        return ["/dev/fd/63"];
      case "variable": {
        const { values, all } = variableIn(piece.name, piece.inner, state);
        return all ? [put(values, piece.quoted).join(SPLIT)] : put(values, piece.quoted);
      }
      case "run": {
        const lines = printed(piece.body, state);
        return piece.quoted ? put(lines, true) : [put(lines, false).join(SPLIT)];
      }
    }
  };

  /** What `$(…)` gives. */
  const printed = (body: ShellNode, state: State): ReadonlyArray<string> => {
    const { out } = run(body, state, undefined);
    const only = body.kind === "list" && body.items.length === 1 ? body.items[0]!.node : undefined;
    const isPwd = only?.kind === "command" && only.words.length === 1 && only.redirects.length === 0 && only.words[0]!.pieces.map((p) => (p.kind === "text" ? p.text : UNKNOWN)).join("") === "pwd";
    return isPwd ? state.here : follow === undefined ? [UNKNOWN] : ended(out);
  };

  /** What a word stands for: the words it makes, each way it can go. */
  const expand = (word: ShellWord, state: State): ReadonlyArray<string> => {
    const ways = joined(word.pieces.map((piece) => waysOf(piece, state)));
    const quoted = word.pieces.some((p) => p.kind === "text" && p.quoted);
    const [first] = word.pieces;
    const home = first?.kind === "text" && !first.quoted && /^~/.test(first.text);
    return ways.flatMap((way) =>
      way
        .split(SPLIT)
        .filter((field) => field !== "" || (quoted && !way.includes(SPLIT)))
        .flatMap(braces)
        .map(unquoteBraces)
        .flatMap((field) => (home && /^~(\/|$)/.test(field) ? (state.variables.get("HOME")?.values ?? [UNKNOWN]).map((at) => at + field.slice(1)) : home && /^~/.test(field) ? [UNKNOWN] : [field])),
    );
  };

  /** `NAME=value`, `NAME+=value`, `NAME=(a b)`; undefined for any other word. */
  const assignment = (word: ShellWord, state: State): readonly [string, Variable] | undefined => {
    const [first, ...rest] = word.pieces;
    const written = first?.kind === "text" && !first.quoted ? /^(\w+)(\[[^\]]*\])?(\+?)=/.exec(first.text) : null;
    if (written === null || first?.kind !== "text") return undefined;
    const [start, name = "", index, plus] = written;
    const was = state.variables.get(name);
    if (word.array !== undefined || index !== undefined) {
      const items = word.array?.flatMap((item) => expand(item, state)) ?? [UNKNOWN];
      return [name, { values: plus ? [...(was?.values ?? [UNKNOWN]), ...items] : items, array: true }];
    }
    const value = [{ ...first, text: first.text.slice(start.length).replace(/^~(?=\/|$)/, state.variables.get("HOME")?.values[0] ?? UNKNOWN) }, ...rest];
    // Not split, and no braces.
    const values = joined(value.map((piece) => waysOf(piece, state))).map((way) => unquoteBraces(way.replaceAll(SPLIT, " ")));
    return [name, { values: plus ? joined([was?.values ?? [UNKNOWN], values]) : values }];
  };

  // ---- Commands ----
  interface Io {
    readonly input: Input | undefined;
    readonly inputs: ReadonlyArray<string>;
    readonly outputs: ReadonlyArray<string>;
    readonly assigned: ReadonlyArray<readonly [string, string]>;
  }
  const redirected = (redirects: ReadonlyArray<Redirect>, state: State, given: Input | undefined): Io => {
    let input = given;
    const [inputs, outputs]: [Array<string>, Array<string>] = [[], []];
    for (const { op, to } of redirects) {
      if (op === "<<" || op === "<<<") {
        const text = joined(to.pieces.map((piece) => waysOf(piece, state))).map((way) => unquoteBraces(way.replaceAll(SPLIT, " ")));
        input = { lines: text.flatMap((t) => t.replace(/\n$/, "").split("\n")), ...(text.length === 1 ? { text: text[0]! } : {}) };
        continue;
      }
      const [only] = to.pieces;
      // `< <(…)`: what that prints.
      if (op === "<" && to.pieces.length === 1 && only?.kind === "process") {
        input = { lines: ended(run(only.body, state, undefined).out) };
        continue;
      }
      const paths = expand(to, state);
      // `2>&1` goes to another output, not a file.
      if (op.endsWith("&") && paths.every((path) => /^(\d+-?|-)$/.test(path))) continue;
      if (op.includes(">")) outputs.push(...paths);
      if (op.startsWith("<") && op !== "<&") {
        inputs.push(...paths);
        input = { lines: [UNKNOWN] };
      }
    }
    return { input, inputs, outputs, assigned: [] };
  };

  /** Tells of one command; what it prints. */
  const tell = (program: string, args: ReadonlyArray<string>, state: State, io: Io): ReadonlyArray<string> => {
    if (++ran > MOST_COMMANDS) throw ENOUGH;
    let out: ReadonlyArray<string> = [];
    for (const here of state.here) {
      const told: ShellCommand = {
        name: basename(program), program, args, here, inputs: io.inputs, outputs: io.outputs, assigned: io.assigned, input: io.input,
        run: (words, at = here) => void execute(words, { ...state, here: [at] }, { input: undefined, inputs: [], outputs: [], assigned: [] }),
      };
      if (found(told)) throw STOP;
      out = union(out, follow?.outputOf(told) ?? [UNKNOWN]);
    }
    return out;
  };

  /** Runs a shell command's text; `as`: its `$0`, `$1`, …; without, it's this shell's own (`eval`). */
  const runText = (text: string, state: State, input: Input | undefined, as?: ReadonlyArray<string>): Result => {
    const { body, broken } = parseShell(text);
    if (broken) follow?.lost("some of it isn't shell this can follow");
    return deeper(() => run(body, as === undefined ? state : setting(state, positional(as)), input));
  };
  const positional = (as: ReadonlyArray<string>): Array<readonly [string, Variable]> => [
    ...as.slice(0, 10).map((value, i) => [String(i), { values: [value] }] as const),
    ["@", { values: as.slice(1), array: true }],
  ];
  const deeper = (go: () => Result): Result => {
    if (deep >= DEEPEST) {
      follow?.lost("it calls itself");
      return both(undefined, [UNKNOWN]);
    }
    deep++;
    try {
      return go();
    } finally {
      deep--;
    }
  };

  const changeFolder = (name: string, args: ReadonlyArray<string>, state: State): Result => {
    const [to, ...more] = args.filter((a) => a === "-" || !/^-[PLe@]*-?$/.test(a));
    const targets = to === undefined ? (state.variables.get("HOME")?.values ?? [UNKNOWN]) : [to, ...more];
    const here = union(
      targets.flatMap((target) => (target === "-" ? state.before : state.here.map((from) => resolve(from, target)))).map((path) => (isUnknown(path) || path.includes(FOUND) ? NOWHERE : path)),
    );
    // One that isn't there leaves the shell where it was.
    const sure = follow === undefined || here.every((path) => state.made.has(path) || isFolder(path));
    return {
      ok: { ...state, here, before: state.here, ...(name === "pushd" ? { pushed: [...state.pushed, state.here] } : {}) },
      failed: { ...state, ...(sure ? { unlikely: true } : {}) },
      out: [],
    };
  };

  const execute = (words: ReadonlyArray<string>, state: State, io: Io): Result => {
    const [first = "", ...args] = words;
    const name = basename(first);
    const defined = state.functions.get(first);
    if (defined !== undefined) return deeper(() => run(defined, setting(state, positional([first, ...args])), io.input));

    const inner = name === "command" && /^-[vV]/.test(args[0] ?? "") ? undefined : unwrap(words);
    if (inner !== undefined) {
      const at = inner.option(name === "env" ? /^(-C|--chdir)/ : name === "sudo" ? /^(-D|--chdir)/ : /^$/);
      const within: State = setting(at === undefined ? state : { ...state, here: state.here.map((from) => (isUnknown(at) ? NOWHERE : resolve(from, at))) }, inner.set.map(([key, value]) => [key, { values: [value] }]));
      const given = { ...io, assigned: [...io.assigned, ...inner.set] };
      const split = name === "env" ? inner.option(/^(-S|--split-string)/) : undefined;
      if (split !== undefined) return { ...both(state), out: runText([split, ...inner.words].join(" "), within, io.input).out };
      const text = name === "flock" ? inner.option(/^(-c|--command)$/) : undefined;
      if (text !== undefined) return { ...both(state), out: runText(inner.words.join(" "), within, io.input).out };
      if (inner.words.length === 0) return both(state, tell(first, args, state, given));
      if (name !== "xargs" || follow === undefined) {
        const done = execute(inner.words, within, given);
        return at === undefined && inner.set.length === 0 ? done : both(state, done.out);
      }
      const listed = inner.option(/^(-a|--arg-file)/) !== undefined || io.input === undefined ? [UNKNOWN] : io.input.lines;
      const marker = args.find((a) => /^-[Ii]./.test(a))?.slice(2) ?? inner.option(/^(-I|-i|--replace)$/);
      const own = { ...given, input: undefined };
      if (marker === undefined) {
        const items = listed.flatMap((line) => (args.some((a) => /^(-0|--null|-d|--delimiter)/.test(a)) ? [line] : line.split(/\s+/))).filter((item) => item !== "");
        return both(state, execute([...inner.words, ...items], state, own).out);
      }
      const lines = listed.length > MOST_GOES ? [UNKNOWN] : listed;
      return both(state, union(...lines.map((line) => execute(inner.words.map((word) => word.replaceAll(marker || "{}", line)), state, own).out)));
    }

    if (SHELLS.has(name)) {
      let at = 0;
      let isText = false;
      for (; /^[-+]/.test(args[at] ?? "") && args[at] !== "--"; at++) {
        if (/^-[A-Za-z]*c[A-Za-z]*$/.test(args[at]!)) isText = true;
        if (/^([-+][A-Za-z]*[oO]|--(rcfile|init-file))$/.test(args[at]!)) at++;
      }
      if (args[at] === "--") at++;
      const rest = args.slice(at);
      if (rest[0] === "/dev/stdin" && !isText) rest.shift();
      if (isText) return both(state, union(tell("", [], state, io), runText(rest[0] ?? "", state, io.input, rest.length > 1 ? rest.slice(1) : [name]).out));
      if (rest.length === 0 && io.input !== undefined) {
        tell("", [], state, io);
        return both(state, runText(io.input.text ?? io.input.lines.join("\n"), state, undefined, [name]).out);
      }
    }

    const declared = DECLARES.has(name) ? args.flatMap((a) => /^(\w+)=(.*)$/s.exec(a)?.slice(1, 3) ?? []) : [];
    const assigned = [...io.assigned, ...declared.flatMap((_, i) => (i % 2 === 0 ? [[declared[i]!, declared[i + 1]!] as const] : []))];
    const out = tell(first, args, state, { ...io, assigned });
    const texts = (text: string, own = false): Result => {
      const result = runText(text, state, io.input, own ? undefined : [name]);
      return own ? result : both(state, result.out);
    };
    switch (name) {
      case "cd":
      case "pushd":
        return changeFolder(name, args, state);
      case "popd":
        return both({ ...state, here: state.pushed.at(-1) ?? (follow ? [NOWHERE] : state.here), before: state.here, pushed: state.pushed.slice(0, -1) });
      case "mkdir":
        return both({ ...state, made: new Set([...state.made, ...state.here.flatMap((from) => args.filter((a) => !a.startsWith("-") && !isUnknown(a)).map((a) => resolve(from, a)))]) });
      case "exit":
      case "return":
        return both(undefined);
      case "eval":
        return texts(args.join(" "), true);
      case "trap":
        return args.length > 1 && !/^-/.test(args[0]!) ? texts(args[0]!) : both(state);
      case "watch":
        return texts(args.slice(args.findIndex((a, i) => !a.startsWith("-") && !/^(-n|--interval)$/.test(args[i - 1] ?? ""))).join(" "));
      case "su":
      case "script":
        return args.some((a) => /^-[a-z]*c$/.test(a)) ? texts(args[args.findIndex((a) => /^-[a-z]*c$/.test(a)) + 1] ?? "") : both(state, out);
      case "alias":
        return both(state, union(...args.map((a) => texts(a.slice(a.indexOf("=") + 1)).out)));
      case "set": {
        const from = args.indexOf("--");
        return both(from < 0 && args.every((a) => /^[-+]/.test(a)) ? state : setting(state, positional([name, ...args.slice(from + 1)])));
      }
      case "shift":
        return both(setting(state, [["@", { values: [UNKNOWN], array: true }], ...["1", "2", "3", "4", "5", "6", "7", "8", "9"].map((n) => [n, { values: [UNKNOWN] }] as const)]));
      case "unset":
        return both(setting(state, args.map((a) => [a, { values: [""] }])));
      case "read":
      case "mapfile":
      case "readarray":
      case "getopts": {
        const names = args.filter((a, i) => /^\w+$/.test(a) && !/^-[A-Za-z]*[dptnuisNOC]$/.test(args[i - 1] ?? ""));
        const known = follow !== undefined && io.input !== undefined && !args.some((a) => /^-[A-Za-z]*u/.test(a)) && (name !== "read" || names.length === 1);
        const values = known ? io.input!.lines.map((line) => line.trim()) : [UNKNOWN];
        return both(setting(state, (names.length === 0 ? ["REPLY", "MAPFILE"] : names).map((a) => [a, { values, array: name !== "read" }])));
      }
      case "printf":
        return both(args[0] === "-v" ? setting(state, [[args[1] ?? "", { values: [UNKNOWN] }]]) : state, out);
      default:
        return both(setting(state, assigned.slice(io.assigned.length).map(([key, value]) => [key, { values: [value] }])), out);
    }
  };

  const simple = (node: Extract<ShellNode, { kind: "command" }>, state: State, given: Input | undefined): Result => {
    const set: Array<readonly [string, Variable]> = [];
    let at = 0;
    for (; at < node.words.length; at++) {
      const variable = assignment(node.words[at]!, setting(state, set));
      if (variable === undefined) break;
      set.push(variable);
    }
    const assigned = set.flatMap(([name, { values }]) => values.map((value) => [name, value] as const));
    const io = { ...redirected(node.redirects, state, given), assigned };
    const rest = node.words.slice(at);
    // `local x=(a b)`.
    const arrays = rest.flatMap((word) => (word.array === undefined ? [] : [assignment(word, state)!]));
    const fields = rest.map((word) => (word.array === undefined ? expand(word, state) : []));
    const words = fields.flat();
    if (words.length === 0) return both(setting(state, [...set, ...arrays]), rest.length === 0 ? tell("", [], state, io) : (tell("", [], state, io), []));
    // Which of its words are options and which are text to run isn't sure when one can be several.
    if (follow !== undefined && fields.some((f, i) => i > 0 && f.length > 1 && rest[i]!.pieces.some((p) => p.kind === "variable" || p.kind === "run")) && (words[0] === "eval" || (words.some((w) => SHELLS.has(basename(w))) && words.some((w) => /^-[a-z]*c$/.test(w))))) {
      follow.lost("the text it runs can't be told");
    }
    const result = execute(words, state, io);
    return arrays.length === 0 ? result : { ...result, ok: result.ok && setting(result.ok, arrays), failed: result.failed && setting(result.failed, arrays) };
  };

  /** Runs a loop's body until going again changes nothing. */
  const loop = (state: State, once: (state: State) => { readonly next: State | undefined; readonly out: ReadonlyArray<string> }): Result => {
    let now = state;
    let out: ReadonlyArray<string> = [];
    for (let goes = 0; goes < (follow === undefined ? 1 : 4); goes++) {
      const went = once(now);
      out = printing(out, went.out);
      const next = follow === undefined ? (went.next ?? now) : merge(now, went.next)!;
      if (same(next, now)) return both(next, out);
      now = next;
    }
    if (follow === undefined) return both(now, out);
    // Still changing: it could be anywhere by the end.
    const lost: State = { ...now, here: [NOWHERE], variables: new Map([...now.variables].map(([name, v]) => [name, name === "HOME" ? v : { ...v, values: [UNKNOWN] }])) };
    return both(lost, union(out, once(lost).out));
  };

  const run = (node: ShellNode, state: State, input: Input | undefined): Result => {
    /** A structure's own redirections: its input, once they're told of. */
    const redirectedTo = (redirects: ReadonlyArray<Redirect>): Input | undefined => {
      if (redirects.length === 0) return input;
      const io = redirected(redirects, state, input);
      tell("", [], state, io);
      return io.input;
    };
    switch (node.kind) {
      case "command":
        return simple(node, state, input);
      case "not": {
        const { ok, failed, out } = run(node.body, state, input);
        return { ok: failed, failed: ok, out };
      }
      case "pipe": {
        let given = input;
        for (const part of node.parts) given = { lines: ended(run(part, state, given).out) };
        return both(state, given!.lines);
      }
      case "list": {
        let result = both(state);
        for (const { after: op, node: next } of node.items) {
          const from = op === "&&" ? result.ok : op === "||" ? result.failed : after(result);
          if (from === undefined) {
            if (op === ";" || op === "&") break;
            continue;
          }
          const went = run(next, from, input);
          const out = printing(result.out, went.out);
          result =
            op === "&&" ? { ok: went.ok, failed: merge(went.failed, result.failed), out } : op === "||" ? { ok: merge(result.ok, went.ok), failed: went.failed, out } : { ...went, out };
        }
        return result;
      }
      case "group": {
        const result = run(node.body, state, redirectedTo(node.redirects));
        // A subshell's `cd` ends with it.
        return node.subshell ? both(state, result.out) : result;
      }
      case "if": {
        const given = redirectedTo(node.redirects);
        let from: State | undefined = state;
        let end: State | undefined;
        let out: ReadonlyArray<string> = [];
        for (const { test, body } of node.tests) {
          if (from === undefined) break;
          const tested = run(test, from, given);
          if (tested.ok !== undefined) {
            const went = run(body, tested.ok, given);
            end = merge(end, after(went));
            out = union(out, tested.out, went.out);
          }
          from = tested.failed;
        }
        if (from !== undefined && node.otherwise !== undefined) {
          const went = run(node.otherwise, from, given);
          from = after(went);
          out = union(out, went.out);
        }
        return both(merge(end, from), out);
      }
      case "while": {
        const given = redirectedTo(node.redirects);
        return loop(state, (now) => {
          const tested = run(node.test, now, given);
          const went = tested.ok === undefined ? both(undefined) : run(node.body, tested.ok, given);
          return { next: merge(tested.failed, after(went)), out: union(tested.out, went.out) };
        });
      }
      case "for": {
        const given = redirectedTo(node.redirects);
        const values = node.words?.flatMap((word) => expand(word, state)) ?? state.variables.get("@")?.values ?? [UNKNOWN];
        tell("for", values, state, { input: undefined, inputs: [], outputs: [], assigned: [] });
        const go = (values: ReadonlyArray<string>) => (now: State) => {
          const went = run(node.body, setting(now, [[node.name, { values }]]), given);
          return { next: after(went), out: went.out };
        };
        if (follow === undefined) return loop(state, go([UNKNOWN]));
        if (values.length > MOST_GOES || values.some(isUnknown)) return loop(state, go(values));
        let result = both(state);
        for (const value of values) {
          // A pattern stands for many, so its body goes again and again.
          const went = hasWildcard(value) ? loop(result.ok!, go([value])) : go([value])(result.ok!);
          result = both(("next" in went ? went.next : went.ok) ?? result.ok, printing(result.out, went.out));
        }
        return result;
      }
      case "case": {
        const given = redirectedTo(node.redirects);
        expand(node.word, state);
        const went = node.bodies.map((body) => run(body, state, given));
        return both(went.reduce<State | undefined>((end, one) => merge(end, after(one)), state), union(...went.map(({ out }) => out)));
      }
      case "function":
        return both({ ...state, functions: new Map([...state.functions, [node.name, node.body]]) });
    }
  };

  const variables = new Map<string, Variable>([["HOME", { values: [process.env["HOME"] ?? "/"] }], ["TMPDIR", { values: [tmpdir()] }]]);
  try {
    runText(command, { here: [cwd], before: [NOWHERE], pushed: [], variables, functions: new Map(), made: new Set() }, undefined);
    return false;
  } catch (error) {
    if (error === STOP) return true;
    // Nested deeper than this can go, too.
    if (error !== ENOUGH && !(error instanceof RangeError)) throw error;
    follow?.lost("it runs too many commands to follow");
    return false;
  }
};
