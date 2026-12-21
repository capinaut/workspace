import { resolve } from "node:path";

// Whether a shell command would write in a folder a session only reads (the
// analyst's `notes/`). Shell commands otherwise run without asking, so this
// reads the command: where output is redirected, and what programs that
// aren't known to only read are given. A command that names the folder in
// any way it can't tell is read-only counts as writing. It is a reading of
// the text, not a sandbox: a script that works the path out itself, in a
// file or from pieces, isn't seen.

export interface ProtectedFolder {
  /** Whether a path is in the folder, or is it. */
  readonly holds: (path: string) => boolean;
  /** Whether the folder is in a path: removing that removes it too. */
  readonly under: (path: string) => boolean;
  /** Whether a path with wildcards can match it or something in it. */
  readonly matches: (path: string) => boolean;
}

/** These only read their arguments (with the exceptions in `writesAnyway`). */
const READERS = new Set(
  "cat head tail less more ls tree wc grep egrep fgrep rg ag find fd sed awk gawk sort uniq cut tr diff cmp comm stat file du md5sum sha256sum shasum cksum jq yq echo printf test [ [[ basename dirname realpath readlink true false pwd nl tac fold column xxd od strings".split(" "),
);
/** These write only where they copy to. */
const COPIERS = new Set(["cp", "rsync", "scp", "install"]);
const REMOVERS = new Set(["rm", "mv", "rmdir", "unlink", "shred", "chmod", "chown"]);
/** These run the command that follows them. */
const WRAPPERS = new Set(["sudo", "env", "time", "nohup", "nice", "command", "exec", "builtin", "xargs", "timeout", "stdbuf", "then", "do", "else", "if", "while", "until", "!", "{"]);
const SHELLS = new Set(["bash", "sh", "zsh", "dash", "ksh", "eval"]);

type Token = { readonly word: string } | { readonly op: string };

/** A command's words and operators, quotes taken off; and the commands inside `$(…)` and backquotes. */
const tokensOf = (command: string): { readonly tokens: Array<Token>; readonly nested: Array<string> } => {
  const tokens: Array<Token> = [];
  const nested: Array<string> = [];
  let word: string | undefined;
  const end = () => {
    if (word !== undefined) tokens.push({ word });
    word = undefined;
  };
  /** Reads a `$(…)` or backquoted command from `i`; returns where it ends. */
  const substitution = (i: number): number => {
    if (command[i] === "`") {
      const close = command.indexOf("`", i + 1);
      nested.push(command.slice(i + 1, close < 0 ? undefined : close));
      return close < 0 ? command.length : close;
    }
    let depth = 0;
    let at = i + 1;
    for (; at < command.length; at++) {
      if (command[at] === "(") depth++;
      else if (command[at] === ")" && --depth === 0) break;
    }
    nested.push(command.slice(i + 2, at));
    return at;
  };
  for (let i = 0; i < command.length; i++) {
    const c = command[i]!;
    if (c === "\\") {
      if (command[i + 1] !== "\n") word = (word ?? "") + (command[i + 1] ?? "");
      i++;
    } else if (c === "'") {
      const close = command.indexOf("'", i + 1);
      word = (word ?? "") + command.slice(i + 1, close < 0 ? undefined : close);
      i = close < 0 ? command.length : close;
    } else if (c === '"') {
      word ??= "";
      for (i++; i < command.length && command[i] !== '"'; i++) {
        if (command[i] === "\\" && /["\\$`]/.test(command[i + 1] ?? "")) word += command[++i];
        else if (command[i] === "`" || (command[i] === "$" && command[i + 1] === "(")) i = substitution(i);
        else word += command[i];
      }
    } else if (c === "`" || (c === "$" && command[i + 1] === "(")) {
      word ??= "";
      i = substitution(i);
    } else if (c === "#" && word === undefined) {
      while (i + 1 < command.length && command[i + 1] !== "\n") i++;
    } else if (/[ \t]/.test(c)) end();
    else if (/[;\n()]/.test(c)) {
      end();
      tokens.push({ op: c });
    } else if (/[<>|&]/.test(c)) {
      const op = /^(?:&>>|&>|<<<|<<-|<<|<>|<&|>>|>\||>&|\|\||&&|\|&|[<>|&])/.exec(command.slice(i))![0];
      // `2>`: the number is which output, not a word.
      if (/^[<>]/.test(op) && word !== undefined && /^\d+$/.test(word)) word = undefined;
      end();
      tokens.push({ op });
      i += op.length - 1;
    } else word = (word ?? "") + c;
  }
  end();
  return { tokens, nested };
};

/** Takes each here-document's text out of a command, and gives them in order. */
const withoutHeredocs = (command: string): { readonly command: string; readonly texts: Array<string> } => {
  const texts: Array<string> = [];
  const kept: Array<string> = [];
  const lines = command.split("\n");
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    kept.push(line);
    for (const match of line.matchAll(/(?<!<)<<(-?)\s*(["']?)([A-Za-z_][\w-]*)\2/g)) {
      const text: Array<string> = [];
      while (i + 1 < lines.length && (match[1] ? lines[i + 1]!.trimStart() : lines[i + 1]) !== match[3]) text.push(lines[++i]!);
      i++;
      texts.push(text.join("\n"));
    }
  }
  return { command: kept.join("\n"), texts };
};

export const writesIn = (folder: ProtectedFolder, command: string, cwd: string, depth = 0): boolean => {
  if (depth > 5) return true;
  const { command: line, texts } = withoutHeredocs(command);
  const { tokens, nested } = tokensOf(line);
  const variables = new Map<string, string>([["HOME", process.env["HOME"] ?? "/"]]);
  const inFolder = (path: string, from: string) => {
    const full = resolve(from, path);
    return folder.holds(full) || (/[*?[{]/.test(path) && folder.matches(full));
  };
  const expand = (word: string, from: string) =>
    word
      .replace(/^~(?=\/|$)/, variables.get("HOME")!)
      .replace(/\$(?:\{(\w+)\}|(\w+))/g, (whole, a: string | undefined, b: string | undefined) => ((a ?? b) === "PWD" ? from : (variables.get((a ?? b)!) ?? whole)));
  /** Whether code or an option (`--out=notes/x`) names a path in the folder. */
  const mentions = (text: string, from: string) =>
    [text, ...text.split(/[\s'"`=,;:()[\]{}<>|]+/)].some((part) => part !== "" && !/^-/.test(part) && inFolder(expand(part, from), from));

  let here = cwd;
  const outer: Array<string> = [];
  let words: Array<string> = [];
  let usesHeredoc = false;

  /** The simple command read so far: whether it writes in the folder. */
  const writes = (): boolean => {
    let rest = words.map((w) => expand(w, here));
    const heredoc = usesHeredoc ? texts.join("\n") : "";
    words = [];
    usesHeredoc = false;
    // `for f in notes/*.md`: the variable is each of them.
    if (rest[0] === "for" && rest[2] === "in") {
      variables.set(rest[1]!, rest.slice(3).find((w) => inFolder(w, here)) ?? rest[3] ?? "");
      return false;
    }
    for (;;) {
      const assigned = /^(\w+)=(.*)$/s.exec(rest[0] ?? "");
      if (assigned) variables.set(assigned[1]!, assigned[2]!);
      else if (!WRAPPERS.has(rest[0] ?? "")) break;
      else while (/^(-|\d+[smh]?$)/.test(rest[1] ?? "")) rest = [rest[0]!, ...rest.slice(2)];
      rest = rest.slice(1);
    }
    const name = (rest[0] ?? "").split("/").at(-1)!;
    const args = rest.slice(1);
    const paths = args.filter((a) => !a.startsWith("-"));
    if (name === "") return false;
    if (name === "cd" || name === "pushd") {
      here = resolve(here, paths[0] ?? variables.get("HOME")!);
      return false;
    }
    if (SHELLS.has(name)) return [args.join(" "), ...args, heredoc].some((c) => c !== "" && writesIn(folder, c, here, depth + 1)) || paths.some((p) => inFolder(p, here));
    if (READERS.has(name)) {
      if (name === "sed" && args.some((a) => /^(-[a-zA-Z]*i|--in-place)/.test(a))) return paths.some((p) => inFolder(p, here));
      if (name === "sort" && args.some((a) => /^(-o|--output)/.test(a))) return args.some((a) => mentions(a.replace(/^-o/, ""), here));
      if ((name === "find" || name === "fd") && args.some((a) => /^(-delete|-exec|-execdir|-ok|-okdir|-fprint.*|-fls|-x|-X)$/.test(a)))
        return paths.some((p) => inFolder(p, here) || folder.under(resolve(here, p)));
      return (name === "awk" || name === "gawk") && args.some((a) => />/.test(a) && mentions(a, here));
    }
    if (COPIERS.has(name)) {
      const target = args.findIndex((a) => a === "-t" || a.startsWith("--target-directory"));
      if (target >= 0) return mentions(args[target]!.includes("=") ? args[target]! : (args[target + 1] ?? ""), here);
      return inFolder(paths.at(-1) ?? ".", here);
    }
    if (REMOVERS.has(name)) return paths.some((p) => inFolder(p, here) || folder.under(resolve(here, p)));
    return [...args, heredoc].some((a) => mentions(a, here));
  };

  for (let i = 0; i < tokens.length; i++) {
    const token = tokens[i]!;
    if ("word" in token) {
      words.push(token.word);
      continue;
    }
    if (/^(>|&>)/.test(token.op) || token.op === "<>") {
      const target = tokens[++i];
      if (target !== undefined && "word" in target && inFolder(expand(target.word, here), here)) return true;
    } else if (token.op.startsWith("<")) {
      i++;
      usesHeredoc ||= token.op === "<<" || token.op === "<<-";
    } else {
      if (token.op === "(") outer.push(here);
      if (writes()) return true;
      // A subshell's `cd` ends with it.
      if (token.op === ")") here = outer.pop() ?? here;
    }
  }
  if (writes()) return true;
  return nested.some((inner) => writesIn(folder, inner, here, depth + 1));
};
