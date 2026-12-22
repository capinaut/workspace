// A shell command's text as the commands in it: what's quoted, substituted,
// looped over and given as a here-document. It reads the parts of bash that
// sessions write. What it can't follow is said (`broken`), never guessed, so
// a check that must be sure can refuse it.

/** A part of a word. `quoted`: it's neither split into words nor a pattern. */
export type Piece =
  | { readonly kind: "text"; readonly text: string; readonly quoted: boolean }
  /** `$name`, or what's inside `${…}`; `inner` holds the commands in it. */
  | { readonly kind: "variable"; readonly name: string; readonly inner: ReadonlyArray<Piece>; readonly quoted: boolean }
  /** `$(…)` or backticks. */
  | { readonly kind: "run"; readonly body: ShellNode; readonly quoted: boolean }
  /** `$((…))`, whose value is a number. */
  | { readonly kind: "number"; readonly inner: ReadonlyArray<Piece> }
  /** `<(…)` or `>(…)`. */
  | { readonly kind: "process"; readonly body: ShellNode };

export interface ShellWord {
  readonly pieces: ReadonlyArray<Piece>;
  /** `NAME=(a b)`: the words in it. */
  readonly array?: ReadonlyArray<ShellWord>;
}

export interface Redirect {
  /** `<`, `>`, `>>`, `<<`, `<<<`, … without the number of the file it's for. */
  readonly op: string;
  /** The file; for `<<` and `<<<`, the text. */
  readonly to: ShellWord;
}

export type ShellNode =
  | { readonly kind: "command"; readonly words: ReadonlyArray<ShellWord>; readonly redirects: ReadonlyArray<Redirect> }
  | { readonly kind: "pipe"; readonly parts: ReadonlyArray<ShellNode> }
  /** One after another; `after` is what comes before it: `;`, `&&`, `||` or `&` (the one before runs on its own). */
  | { readonly kind: "list"; readonly items: ReadonlyArray<{ readonly after: string; readonly node: ShellNode }> }
  | { readonly kind: "not"; readonly body: ShellNode }
  | { readonly kind: "group"; readonly subshell: boolean; readonly body: ShellNode; readonly redirects: ReadonlyArray<Redirect> }
  | { readonly kind: "if"; readonly tests: ReadonlyArray<{ readonly test: ShellNode; readonly body: ShellNode }>; readonly otherwise?: ShellNode; readonly redirects: ReadonlyArray<Redirect> }
  | { readonly kind: "for"; readonly name: string; readonly words?: ReadonlyArray<ShellWord>; readonly body: ShellNode; readonly redirects: ReadonlyArray<Redirect> }
  | { readonly kind: "while"; readonly test: ShellNode; readonly body: ShellNode; readonly redirects: ReadonlyArray<Redirect> }
  | { readonly kind: "case"; readonly word: ShellWord; readonly bodies: ReadonlyArray<ShellNode>; readonly redirects: ReadonlyArray<Redirect> }
  | { readonly kind: "function"; readonly name: string; readonly body: ShellNode };

export interface ParsedShell {
  readonly body: ShellNode;
  /** Some of the text isn't shell this can read. */
  readonly broken: boolean;
}

const EMPTY: ShellNode = { kind: "list", items: [] };
const plain = (word: string): ShellWord => ({ pieces: [{ kind: "text", text: word, quoted: false }] });

/** `$'…'`: its escapes, as bash reads them. */
const ansi = (text: string) =>
  text.replace(/\\(x[0-9a-f]{1,2}|u[0-9a-f]{1,4}|U[0-9a-f]{1,8}|[0-7]{1,3}|[\s\S])/gi, (_, code: string) => {
    if (/^[xu]./i.test(code)) return String.fromCodePoint(Math.min(parseInt(code.slice(1), 16), 0x10ffff));
    if (/^[0-7]/.test(code)) return String.fromCharCode(parseInt(code, 8));
    return ({ n: "\n", t: "\t", r: "\r", a: "", b: "", e: "", f: "", v: "" } as Record<string, string>)[code] ?? code;
  });

/** `inQuotes`: the text is read as if in double quotes, and its parts are in `pieces`. */
const read = (source: string, inQuotes: boolean): ParsedShell & { readonly pieces: ReadonlyArray<Piece> } => {
  const s = source.replace(/\r\n/g, "\n");
  let i = 0;
  let broken = false;
  /** Here-documents named on this line, whose text starts on the next. */
  let waiting: Array<{ readonly end: string; readonly tabs: boolean; readonly raw: boolean; readonly fill: (pieces: ReadonlyArray<Piece>) => void }> = [];

  const at = (text: string) => s.startsWith(text, i);
  const match = (pattern: RegExp) => {
    pattern.lastIndex = i;
    return pattern.exec(s);
  };

  /** The text in quotes, or a here-document: only `$` and backticks mean something. */
  const quotedIn = (text: string): ReadonlyArray<Piece> => {
    const inner = read(text, true);
    if (inner.broken) broken = true;
    return inner.pieces;
  };

  const readHeredocs = () => {
    for (const { end, tabs, raw, fill } of waiting) {
      const lines: Array<string> = [];
      while (i < s.length) {
        const stop = s.indexOf("\n", i);
        const line = s.slice(i, stop < 0 ? undefined : stop);
        i = stop < 0 ? s.length : stop + 1;
        if ((tabs ? line.replace(/^\t+/, "") : line) === end) break;
        lines.push(tabs ? line.replace(/^\t+/, "") : line);
      }
      const text = lines.map((line) => `${line}\n`).join("");
      fill(raw ? [{ kind: "text", text, quoted: true }] : quotedIn(text));
    }
    waiting = [];
  };

  /** Past spaces and comments; `lines`: past line ends too. */
  const skip = (lines: boolean) => {
    for (;;) {
      if (at("\\\n")) i += 2;
      else if (s[i] === " " || s[i] === "\t") i++;
      else if (s[i] === "#") i = (s.indexOf("\n", i) + 1 || s.length + 1) - 1;
      else if (lines && s[i] === "\n") {
        i++;
        readHeredocs();
      } else return;
    }
  };

  /** Past the closing bracket of one just opened, over quotes and brackets in it; its text. */
  const balanced = (open: string, close: string): string => {
    const from = i;
    for (let deep = 1; i < s.length; i++) {
      const c = s[i]!;
      if (c === "\\") i++;
      else if (c === "'" && open !== "((") i = s.indexOf("'", i + 1) < 0 ? s.length : s.indexOf("'", i + 1);
      else if (c === '"') for (i++; i < s.length && s[i] !== '"'; i++) i += s[i] === "\\" ? 1 : 0;
      else if (c === open[0]) deep++;
      else if (c === close[0] && --deep === 0) return s.slice(from, i++);
    }
    broken = true;
    return s.slice(from);
  };

  const dollar = (quoted: boolean): Piece => {
    i++;
    if (at("((")) {
      const start = i;
      i += 2;
      const text = balanced("((", "))");
      if (s[i] === ")") {
        i++;
        return { kind: "number", inner: quotedIn(text) };
      }
      // `$((a) | b)`: commands after all.
      i = start;
    }
    if (at("(")) {
      i++;
      return { kind: "run", body: untilClosed(), quoted };
    }
    if (at("{")) {
      i++;
      const name = balanced("{", "}");
      return { kind: "variable", name, inner: quotedIn(name.replace(/^\w+/, "")), quoted };
    }
    const name = match(/\w+|[@*#?$!-]/y)?.[0];
    if (name === undefined) return { kind: "text", text: "$", quoted };
    const taken = /^\d/.test(name) ? name[0]! : name;
    i += taken.length;
    return { kind: "variable", name: taken, inner: [], quoted };
  };

  const backticks = (quoted: boolean): Piece => {
    let text = "";
    for (i++; i < s.length && s[i] !== "`"; i++) {
      if (s[i] === "\\" && /[`\\$]/.test(s[i + 1] ?? "")) i++;
      text += s[i];
    }
    if (i >= s.length) broken = true;
    i++;
    const inner = parseShell(text);
    if (inner.broken) broken = true;
    return { kind: "run", body: inner.body, quoted };
  };

  /** What follows an opening `(` up to its `)`. */
  const untilClosed = (): ShellNode => {
    const body = list([]);
    skip(true);
    if (at(")")) i++;
    else broken = true;
    return body;
  };

  /** Up to the closing `"`, past it; or, `toEnd`, all there is. */
  const doubleQuoted = (pieces: Array<Piece>, toEnd = false) => {
    let text = "";
    const flush = () => {
      if (text !== "") pieces.push({ kind: "text", text, quoted: true });
      text = "";
    };
    // Empty quotes are a word all the same.
    pieces.push({ kind: "text", text: "", quoted: true });
    for (i += toEnd ? 0 : 1; toEnd || s[i] !== '"'; ) {
      if (i >= s.length) {
        if (!toEnd) broken = true;
        break;
      }
      if (s[i] === "\\") {
        const next = s[i + 1] ?? "";
        text += next === "\n" ? "" : /[\\$`]/.test(next) || (next === '"' && !toEnd) ? next : `\\${next}`;
        i += 2;
      } else if (s[i] === "$" || s[i] === "`") {
        flush();
        pieces.push(s[i] === "$" ? dollar(true) : backticks(true));
      } else text += s[i++];
    }
    flush();
    i++;
  };

  /** The word here; undefined when none starts. */
  const word = (): ShellWord | undefined => {
    const pieces: Array<Piece> = [];
    let text = "";
    const flush = () => {
      if (text !== "") pieces.push({ kind: "text", text, quoted: false });
      text = "";
    };
    const from = i;
    for (; i < s.length; ) {
      const c = s[i]!;
      if ((c === "<" || c === ">") && s[i + 1] === "(") {
        flush();
        i += 2;
        pieces.push({ kind: "process", body: untilClosed() });
      } else if (c === "(" && pieces.length === 0 && /^\w+\+?=$/.test(text)) {
        i++;
        const array: Array<ShellWord> = [];
        for (skip(true); i < s.length && s[i] !== ")"; skip(true)) {
          const item = word();
          if (item === undefined) {
            broken = true;
            i++;
          } else array.push(item);
        }
        if (s[i] !== ")") broken = true;
        i++;
        return { ...plain(text), array };
      } else if (/[\s;|&()<>]/.test(c)) break;
      else if (c === "\\") {
        flush();
        if (s[i + 1] !== "\n") pieces.push({ kind: "text", text: s[i + 1] ?? "", quoted: true });
        i += 2;
      } else if (c === "'") {
        flush();
        const end = s.indexOf("'", i + 1);
        if (end < 0) broken = true;
        pieces.push({ kind: "text", text: s.slice(i + 1, end < 0 ? undefined : end), quoted: true });
        i = end < 0 ? s.length : end + 1;
      } else if (at("$'")) {
        flush();
        const found = match(/\$'((?:[^'\\]|\\[\s\S])*)'/y);
        if (found === null) broken = true;
        pieces.push({ kind: "text", text: ansi(found?.[1] ?? ""), quoted: true });
        i = found === null ? s.length : i + found[0].length;
      } else if (c === '"' || at('$"')) {
        flush();
        if (c === "$") i++;
        doubleQuoted(pieces);
      } else if (c === "$") {
        flush();
        pieces.push(dollar(false));
      } else if (c === "`") {
        flush();
        pieces.push(backticks(false));
      } else {
        text += c;
        i++;
      }
    }
    flush();
    return i === from ? undefined : { pieces };
  };

  const REDIRECT = /(?:\d+|\{\w+\})?(&>>?|<<<|<<-?|<>|<&|>&|>>|>\||<(?!\()|>(?!\())/y;
  /** A redirection here, onto `redirects`; false when there's none. */
  const redirect = (redirects: Array<Redirect>): boolean => {
    const found = match(REDIRECT);
    if (found === null) return false;
    i += found[0].length;
    const op = found[1]!;
    skip(false);
    const from = i;
    const to = word();
    if (to === undefined) {
      broken = true;
      return true;
    }
    if (!/^<<-?$/.test(op)) redirects.push({ op, to });
    else {
      const slot = redirects.push({ op: "<<", to: { pieces: [] } }) - 1;
      waiting.push({
        end: to.pieces.map((p) => (p.kind === "text" ? p.text : "")).join(""),
        tabs: op === "<<-",
        raw: /["'\\]/.test(s.slice(from, i)),
        fill: (pieces) => (redirects[slot] = { op: "<<", to: { pieces } }),
      });
    }
    return true;
  };
  const redirectsHere = (): ReadonlyArray<Redirect> => {
    const redirects: Array<Redirect> = [];
    for (skip(false); redirect(redirects); skip(false));
    return redirects;
  };

  /** The reserved word here, where a command could start. */
  const reserved = () => match(/(?:if|then|elif|else|fi|for|select|while|until|do|done|case|esac|function|time|\[\[|[{}!])(?=[\s;|&()<>]|$)/y)?.[0];
  const take = (wanted: string) => {
    skip(true);
    if (reserved() === wanted) i += wanted.length;
    else broken = true;
  };
  const nameHere = () => {
    skip(false);
    const name = match(/[^\s;|&()<>]+/y)?.[0] ?? "";
    i += name.length;
    return name;
  };

  const loopBody = (): ShellNode => {
    skip(false);
    if (at(";")) i++;
    skip(true);
    if (reserved() === "{") {
      take("{");
      const body = list(["}"]);
      take("}");
      return body;
    }
    take("do");
    const body = list(["done"]);
    take("done");
    return body;
  };

  /** `[[ … ]]`: the words in it, whatever joins them. */
  const test = (): ShellNode => {
    i += 2;
    const words = [plain("[[")];
    for (skip(true); i < s.length; skip(true)) {
      const next = word();
      if (next === undefined) i++;
      else if (next.pieces.length === 1 && next.pieces[0]!.kind === "text" && next.pieces[0]!.text === "]]") return { kind: "command", words, redirects: redirectsHere() };
      else words.push(next);
    }
    broken = true;
    return { kind: "command", words, redirects: [] };
  };

  const compound = (start: string): ShellNode | undefined => {
    switch (start) {
      case "[[":
        return test();
      case "{": {
        i++;
        const body = list(["}"]);
        take("}");
        return { kind: "group", subshell: false, body, redirects: redirectsHere() };
      }
      case "if": {
        const tests: Array<{ test: ShellNode; body: ShellNode }> = [];
        let otherwise: ShellNode | undefined;
        for (i += 2; ; ) {
          const test = list(["then"]);
          take("then");
          tests.push({ test, body: list(["elif", "else", "fi"]) });
          const next = reserved();
          if (next !== "elif") {
            if (next === "else") {
              i += 4;
              otherwise = list(["fi"]);
            }
            take("fi");
            return { kind: "if", tests, ...(otherwise ? { otherwise } : {}), redirects: redirectsHere() };
          }
          i += 4;
        }
      }
      case "while":
      case "until": {
        i += 5;
        const test = list(["do"]);
        return { kind: "while", test, body: loopBody(), redirects: redirectsHere() };
      }
      case "for":
      case "select": {
        i += start.length;
        skip(false);
        if (at("((")) {
          i += 2;
          const text = balanced("((", "))");
          if (s[i] === ")") i++;
          else broken = true;
          const count: ShellNode = { kind: "command", words: [plain("let"), { pieces: [{ kind: "number", inner: quotedIn(text) }] }], redirects: [] };
          return { kind: "while", test: count, body: loopBody(), redirects: redirectsHere() };
        }
        const name = nameHere();
        skip(true);
        let words: Array<ShellWord> | undefined;
        if (match(/in(?=\s|;)/y)) {
          i += 2;
          words = [];
          for (skip(false); ; skip(false)) {
            const next = word();
            if (next === undefined) break;
            words.push(next);
          }
        }
        return { kind: "for", name, ...(words ? { words } : {}), body: loopBody(), redirects: redirectsHere() };
      }
      case "case": {
        i += 4;
        skip(false);
        const subject = word() ?? plain("");
        skip(true);
        if (match(/in(?=\s)/y)) i += 2;
        else broken = true;
        const bodies: Array<ShellNode> = [];
        for (skip(true); i < s.length && reserved() !== "esac"; skip(true)) {
          if (at("(")) i++;
          for (skip(false); i < s.length && !at(")"); skip(false)) if (word() === undefined) i++;
          i++;
          bodies.push(list(["esac"], true));
          const end = match(/;;&|;;|;&/y)?.[0];
          if (end !== undefined) i += end.length;
        }
        take("esac");
        return { kind: "case", word: subject, bodies, redirects: redirectsHere() };
      }
      case "function": {
        i += 8;
        const name = nameHere();
        skip(false);
        if (at("()")) i += 2;
        skip(true);
        return { kind: "function", name, body: command() };
      }
      default:
        return undefined;
    }
  };

  const command = (): ShellNode => {
    skip(false);
    const start = reserved();
    if (start === "!" || start === "time") {
      i += start.length;
      skip(false);
      if (start === "time" && match(/-p(?=\s)/y)) i += 2;
      const body = command();
      return start === "!" ? { kind: "not", body } : body;
    }
    const structure = start === undefined ? undefined : compound(start);
    if (structure !== undefined) return structure;
    if (at("((")) {
      const from = i;
      i += 2;
      const text = balanced("((", "))");
      if (s[i] === ")") {
        i++;
        return { kind: "command", words: [plain("let"), { pieces: [{ kind: "number", inner: quotedIn(text) }] }], redirects: redirectsHere() };
      }
      i = from;
    }
    if (at("(")) {
      i++;
      return { kind: "group", subshell: true, body: untilClosed(), redirects: redirectsHere() };
    }
    const words: Array<ShellWord> = [];
    const redirects: Array<Redirect> = [];
    for (skip(false); i < s.length; skip(false)) {
      if (redirect(redirects)) continue;
      const next = word();
      if (next === undefined) break;
      words.push(next);
      const [only] = next.pieces;
      const define = words.length === 1 && next.pieces.length === 1 && only?.kind === "text" && !only.quoted ? match(/[ \t]*\([ \t]*\)/y) : null;
      if (define !== null && only?.kind === "text") {
        i += define[0].length;
        skip(true);
        return { kind: "function", name: only.text, body: command() };
      }
    }
    return { kind: "command", words, redirects };
  };

  const pipeline = (): ShellNode => {
    const parts = [command()];
    for (skip(false); match(/\|&?(?!\|)/y); skip(false)) {
      i += at("|&") ? 2 : 1;
      skip(true);
      parts.push(command());
    }
    return parts.length === 1 ? parts[0]! : { kind: "pipe", parts };
  };

  /** Commands up to one of these words, a `)` or the end. `cases`: up to `;;` too. */
  const list = (until: ReadonlyArray<string>, cases = false): ShellNode => {
    const items: Array<{ after: string; node: ShellNode }> = [];
    let after = ";";
    for (;;) {
      skip(true);
      if (i >= s.length || at(")") || until.includes(reserved() ?? "") || (cases && match(/;;|;&/y))) return items.length === 0 ? EMPTY : { kind: "list", items };
      const from = i;
      const node = pipeline();
      if (i === from) {
        // Nothing starts here: an operator with nothing before it, or a word out of its place.
        broken = true;
        i++;
        continue;
      }
      items.push({ after, node });
      skip(false);
      const op = match(/&&|\|\||&(?!>)|;(?![;&])/y)?.[0];
      if (op !== undefined) i += op.length;
      // Two commands with nothing between them: `x@(a|b)`, a pattern this doesn't read.
      else if (i < s.length && !/[\n);]/.test(s[i]!) && !until.includes(reserved() ?? "")) broken = true;
      after = op ?? ";";
    }
  };

  if (inQuotes) {
    const pieces: Array<Piece> = [];
    doubleQuoted(pieces, true);
    return { body: EMPTY, pieces, broken };
  }
  let body = list([]);
  while (i < s.length) {
    // A `)` nothing opened.
    broken = true;
    i++;
    body = { kind: "list", items: [{ after: ";", node: body }, { after: ";", node: list([]) }] };
  }
  return { body, pieces: [], broken };
};

export const parseShell = (source: string): ParsedShell => read(source, false);
