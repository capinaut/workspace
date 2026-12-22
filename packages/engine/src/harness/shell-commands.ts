import { basename, resolve } from "node:path";

// The simple commands in a shell command, as far as reading its text tells:
// after `cd`s, simple variables and `$(pwd)`, in subshells and `bash -c` too.
// What a session's shell writes (shell-writes.ts) and reads (shell-reads.ts)
// is judged on them. No reading of a command's text is complete.

export interface ShellCommand {
  /** The program, without what runs it (`sudo`, `xargs`). */
  readonly name: string;
  /** Its words after that, expanded. */
  readonly args: ReadonlyArray<string>;
  /** Where it runs. */
  readonly here: string;
  /** Files it's given to read (`<`), and those its output goes to. */
  readonly inputs: ReadonlyArray<string>;
  readonly outputs: ReadonlyArray<string>;
  /** Values given to variables before it. */
  readonly assigned: ReadonlyArray<string>;
  /** It's given what another command wrote. */
  readonly piped: boolean;
}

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

/** The program a command's words run, past the variables it's given and what runs it. */
export const programIn = (words: ReadonlyArray<string>): Pick<ShellCommand, "name" | "args"> & { readonly set: ReadonlyArray<readonly [string, string]> } => {
  const set: Array<readonly [string, string]> = [];
  let at = 0;
  for (; at < words.length; at++) {
    const value = /^(\w+)=(.*)$/s.exec(words[at]!);
    if (value) set.push([value[1]!, value[2]!]);
    else if (!WRAPPERS.has(words[at]!) && !(at > 0 && words[at]!.startsWith("-"))) break;
  }
  return { name: basename(words[at] ?? ""), args: words.slice(at + 1), set };
};

/** Whether `found` is true of one of the commands, in order. */
export const someCommand = (command: string, cwd: string, found: (command: ShellCommand) => boolean): boolean => {
  const variables = new Map([["HOME", process.env["HOME"] ?? "/"]]);
  let here = cwd;
  const outer: Array<string> = [];
  const pushed: Array<string> = [];

  const expand = (word: string) =>
    word
      .replace(/^~(?=\/|$)/, "$HOME")
      .replace(/\$\(pwd\)|`pwd`|\$PWD\b|\$\{PWD\}/g, () => here)
      .replace(/\$(?:\{(\w+)\}|(\w+))/g, (whole, a?: string, b?: string) => variables.get(a ?? b!) ?? whole);

  let words: Array<string> = [];
  let inputs: Array<string> = [];
  let outputs: Array<string> = [];
  let piped = false;
  const run = (): boolean => {
    const { name, args, set } = programIn(words);
    for (const [variable, value] of set) variables.set(variable, value);
    if (found({ name, args, here, inputs, outputs, assigned: set.map(([, value]) => value), piped })) return true;
    if (name === "cd" || name === "pushd") {
      if (name === "pushd") pushed.push(here);
      const to = args.find((a) => !a.startsWith("-")) ?? variables.get("HOME")!;
      // Somewhere the command works out: paths from there can't be told, so they aren't a folder's.
      here = /[$`]/.test(to) ? UNKNOWN : resolve(here, to);
    } else if (name === "popd") here = pushed.pop() ?? here;
    return SHELLS.has(name) && args.includes("-c") && someCommand(args[args.indexOf("-c") + 1] ?? "", here, found);
  };

  let redirect: string | undefined;
  // `$(pwd)` is put in later, by `expand`: here it mustn't end its word.
  const text = withoutHeredocs(command).replace(/\$\(\s*pwd\s*\)/g, "$${PWD}");
  for (const [, op, word] of [...text.matchAll(TOKENS), [undefined, ";", undefined] as const]) {
    if (word !== undefined) {
      if (redirect === undefined) words.push(expand(unquoted(word)));
      // `2>&1` goes to another output, not a file.
      else if (redirect.includes(">")) {
        if (!(redirect.endsWith("&") && /^(\d+|-)$/.test(word))) outputs.push(expand(unquoted(word)));
      }
      // Not a here-document, nor text given as it is (`<<<`).
      else if (/^\d*<$/.test(redirect)) inputs.push(expand(unquoted(word)));
      redirect = undefined;
    } else if (op !== undefined && /[<>]/.test(op)) redirect = op;
    else if (op !== undefined) {
      redirect = undefined;
      if (run()) return true;
      words = [];
      inputs = [];
      outputs = [];
      piped = /^\|&?$/.test(op.trim());
      // After the words before it: `cd $(…)` goes somewhere itself.
      if (op.includes("(")) outer.push(here);
      // A subshell's `cd` ends with it.
      if (op.includes(")")) here = outer.pop() ?? here;
    }
  }
  return false;
};
