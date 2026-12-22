import { basename } from "node:path";
import { type Input, UNKNOWN } from "./shell-commands.ts";

// Code a shell command gives an interpreter (`python3 -c`, `node -e`, a
// here-document), and which files it opens. Code that opens nothing, or files
// it names in full, can be told. For any other the answer is why not: what it
// builds a path from, walks or runs isn't worked out here.

/** Whether code or a command's text names private Field Notes: `field-notes/private`, `"field-notes", "private"`. */
export const namesPrivate = (text: string): boolean => /field-notes(?:["'\s]*[/,+]["'\s./]*)+private\b/i.test(text.replace(/![^\s'"]*/g, ""));

type Language = "python" | "javascript" | "perl" | "other";

const LANGUAGES: ReadonlyArray<{ readonly program: RegExp; readonly language: Language; /** The option its code follows. */ readonly option: RegExp }> = [
  { program: /^(i?python[\d.]*|pypy3?)$/, language: "python", option: /^-[bBdEhiIOqsSuvVx]*c/ },
  { program: /^(node|nodejs|bun|deno|tsx|ts-node)$/, language: "javascript", option: /^(-e|-p|-pe|--eval|--print|eval)$/ },
  { program: /^perl[\d.]*$/, language: "perl", option: /^-[a-zA-Z0-9]*[eE]$/ },
  { program: /^(ruby|php|Rscript|R|osascript|lua|julia|scala|ghci|tclsh)$/, language: "other", option: /^(-[a-z]*e|-r|-E)$/ },
];

export interface InlineCode {
  readonly language: Language;
  /** Undefined when it can't be told. */
  readonly code: string | undefined;
  /** What the code is given: its arguments. */
  readonly args: ReadonlyArray<string>;
}

/** The code in a script an interpreter runs; undefined when `name` isn't one's. */
export const scriptCode = (name: string, args: ReadonlyArray<string>, code: string | undefined): InlineCode | undefined => {
  const found = LANGUAGES.find(({ program }) => program.test(basename(name)));
  return found && { language: found.language, code, args: args.slice(args.findIndex((a) => !a.startsWith("-")) + 1) };
};

/** The code a command gives an interpreter; undefined when it runs a script, a module, or no code. */
export const inlineCode = (name: string, args: ReadonlyArray<string>, input: Input | undefined): InlineCode | undefined => {
  const found = LANGUAGES.find(({ program }) => program.test(basename(name)));
  if (found === undefined) return undefined;
  const { language, option } = found;
  const at = args.findIndex((a) => option.test(a));
  const isInput = (a: string | undefined) => a === "-" || a === "/dev/stdin";
  const script = args.findIndex((a) => !a.startsWith("-") || a === "-" || a === "-m");
  if (at >= 0 && (script < 0 || at <= script || language === "perl")) {
    // Python's can be in the same word: `-cprint(1)`.
    const attached = language === "python" ? args[at]!.replace(option, "") : "";
    const code = attached !== "" ? attached : args[at + 1];
    // Perl's modules are code too.
    const modules = language === "perl" ? args.filter((a) => /^-[mM]/.test(a)).map((a) => `use ${a.slice(2).replace("=", " ")};\n`).join("") : "";
    return { language, code: code === undefined ? undefined : modules + code, args: args.slice(at + (attached !== "" ? 1 : 2)) };
  }
  if (input === undefined || (script >= 0 && !isInput(args[script])) || args.some((a) => /^(-V|-v|--version|-h|--help)$/.test(a))) return undefined;
  const code = input.text ?? (input.lines.includes(UNKNOWN) ? undefined : input.lines.join("\n"));
  return { language, code, args: args.slice(script < 0 ? args.length : script + 1) };
};

/** Python's modules that open no files by themselves. */
const PYTHON_MODULES = new Set(
  ("math cmath json sys re datetime decimal statistics fractions itertools functools collections random textwrap string csv operator calendar time typing dataclasses enum " +
    "html base64 hashlib unicodedata numbers bisect heapq copy pprint zoneinfo struct secrets difflib io numpy pandas pathlib __future__").split(" "),
);
/** The names those are given, when not their own. */
const PYTHON_NAMES: Record<string, string> = { np: "numpy", pd: "pandas", dt: "datetime" };
const SYS = /^(argv|stdin|stdout|stderr|exit|maxsize|version|version_info|float_info|byteorder)$/;

const NODE_MODULES =
  "assert|async_hooks|buffer|child_process|cluster|crypto|dgram|diagnostics_channel|dns|domain|events|fs|http|http2|https|inspector|module|net|os|path|perf_hooks|punycode|querystring|readline|repl|sqlite|stream|test|tls|tty|url|util|v8|vm|wasi|worker_threads|zlib";

/** Text in quotes, taken out: words in it aren't code. Python's `f"…"` and JavaScript's templates hold code, and stay. */
const withoutStrings = (code: string, language: Language) =>
  code
    .replace(language === "python" ? /(?<!\w)(?:[rRbBuU]{0,2})("""|''')[\s\S]*?\1/g : /$^/g, "''")
    .replace(/(?<!\w)(?:[rRbBuU]{0,2})(["'])(?:\\[\s\S]|(?!\1)[^\\\n])*\1/g, "''")
    .replace(language === "python" ? /#[^\n]*/g : /(?<!:)\/\/[^\n]*|\/\*[\s\S]*?\*\//g, "");

/** A file named in full: the first of a call's values, and nothing added to it. */
const NAMED = `\\(\\s*[rR]?(["'])([^"'\\\\\\n]*)\\1\\s*(?=[,)])`;

/** Python code with each path it names once and for all put where it's used: `p = "a.md"` … `open(p)`. A name set again, or used in any other way, stays a name. */
const withPathsPut = (code: string): string => {
  let put = code;
  for (const [line, name, path, , file] of code.matchAll(/^(\w+)[ \t]*=[ \t]*((?:pathlib\.)?Path\(["'][\w./~ -]+["']\)|(["'])([\w./~ -]+)\3)[ \t]*$/gm)) {
    const uses = file === undefined ? "" : String.raw`|(?<!\b(?:for|as|in|def|class|lambda|case|with|del)\s*)(?<=\w\()${name}(?=\s*[,)])`;
    const known = new RegExp(String.raw`^${name}(?=[ \t]*=[ \t]*["'P\w])|(?<=\{)${name}(?=\})|(?<=\b(?:open|print|str)\()${name}(?=\s*[,)])|(?<![\w.])${name}(?=\.(?:read_text|write_text|read_bytes|write_bytes|exists|is_file|name|stem|suffix)\b)${uses}`, "gm");
    const plain = withoutStrings(code, "python");
    const all = plain.match(new RegExp(String.raw`\b${name}\b`, "g"))?.length;
    if (plain.match(new RegExp(String.raw`^${name}\s*=(?!=)`, "gm"))?.length !== 1 || plain.match(known)?.length !== all) continue;
    put = put.replace(line, "").replace(known, (found) => (found === name ? path! : found));
  }
  return put;
};

/** The files a program's code opens; `why` when that can't be told. */
export const filesIn = ({ language, code }: InlineCode): { readonly files: ReadonlyArray<string> } | { readonly why: string } => {
  const lost = { why: "the code it runs opens files, or runs programs, that can't be told from its text" };
  if (code === undefined) return { why: "the code it runs isn't in the command" };
  // Python reads letters of other alphabets' forms as the plain ones.
  let rest = code.normalize("NFKC");
  const files: Array<string> = [];
  const named = (pattern: string) => {
    rest = rest.replace(new RegExp(pattern + NAMED, "g"), (_, _quote, file: string) => {
      files.push(file);
      return "named(''";
    });
  };
  switch (language) {
    case "python": {
      rest = withPathsPut(rest);
      named(String.raw`(?<![\w.])(?:io\.)?open`);
      rest = rest.replace(/(?<![\w.])open\(\s*(?:sys\.argv\[\d+\]|0)\s*(?=[,)])/g, "named(''");
      named(String.raw`\b(?:pd|pandas)\.read_\w+`);
      rest = rest.replace(/(?<![\w.])(?:pathlib\.)?Path\(\s*(["'])([^"'\\\n]*)\1\s*\)\s*\.(?:read_text|read_bytes|write_text|write_bytes|exists|is_file|open|stat|name|stem|suffix)\b/g, (_, _quote, file: string) => {
        files.push(file);
        return "named('').x";
      });
      rest = withoutStrings(rest, language);
      for (const [, , module, names, modules] of rest.matchAll(/(^|[\n;:])\s*(?:from\s+([\w.]+)\s+import\s+([^\n;]*)|import\s+([^\n;]+))/g)) {
        const taken = module !== undefined ? [[module, module]] : modules!.split(",").map((m) => m.trim().split(/\s+as\s+/) as [string, string?]).map(([m, as]) => [m, as ?? m] as const);
        for (const [from, as] of taken) {
          const root = from!.split(".")[0]!;
          if (!PYTHON_MODULES.has(root) || (as !== from && PYTHON_NAMES[as!] !== root)) return lost;
        }
        if (module === "sys" && names!.split(",").some((n) => !SYS.test(n.trim()))) return lost;
        if (/^(io|numpy|pandas|pathlib)\b/.test(module ?? "") && !/^\s*(StringIO|BytesIO|Path|DataFrame|Series)\s*$/.test(names!)) return lost;
      }
      rest = rest.replace(/(^|[\n;:])\s*(?:from\s+[\w.]+\s+)?import\s+[^\n;]*/g, "$1");
      if (/\b(import|open|exec|eval|compile|getattr|globals|locals|vars|breakpoint|builtins|Path|pathlib|os|subprocess|shutil|glob|FileIO|ExcelFile|HDFStore|memmap|genfromtxt|fromfile|loadtxt)\b|\b__(?!name__)\w+|\._\w|\bread_\w+|\b(?:np|numpy)\.(?:load|lib|DataSource)\b/.test(rest)) return lost;
      if ([...rest.matchAll(/\bsys\b(?:\.(\w+))?/g)].some(([, part]) => !SYS.test(part ?? ""))) return lost;
      return { files };
    }
    case "javascript": {
      const fs = String.raw`\brequire\(\s*["'](?:node:)?fs["']\s*\)`;
      rest = rest.replace(new RegExp(String.raw`\b(?:const|let|var)\s+(?:fs|\{\s*readFileSync\s*\})\s*=\s*${fs}`, "g"), "").replace(/\bimport\s+fs\s+from\s+["'](?:node:)?fs["']/g, "");
      named(String.raw`(?:(?:${fs}|\bfs)\s*\.\s*|(?<![\w.]))(?:readFileSync|writeFileSync|existsSync)`);
      rest = rest.replace(new RegExp(String.raw`(?:(?:${fs}|\bfs)\s*\.\s*|(?<![\w.]))readFileSync\(\s*(?:0|process\.argv\[\d+\]|["']/dev/stdin["'])\s*(?=[,)])`, "g"), "named(''");
      named(String.raw`(?<![\w.])require(?=\(\s*["'][./][^"']*\.json["'])`);
      rest = withoutStrings(rest, language);
      if (new RegExp(String.raw`\b(?:require|import|readFileSync|writeFileSync|eval|Function|constructor|global|globalThis|Deno|Bun|WebAssembly|${NODE_MODULES})\b(?!\s*:)|\bprocess\b(?!\.(?:argv|stdout|stderr|stdin|exit|env|hrtime)\b)`).test(rest)) return lost;
      return { files };
    }
    case "perl": {
      rest = rest.replace(/\buse\s+(strict|warnings|utf8|List::Util|POSIX|Time::Local|JSON::PP|Encode)\b[^;]*;/g, "");
      // What a match looks for isn't code, unless it holds some.
      rest = rest.replace(/(?<=(?:\bif|\bunless|\band|\bor|~|\(|!|&&|\|\|)\s*)m?\/(?:\\.|[^/\\\n])*\/[a-z]*/g, (found) => (/\?\??\{|[@$]\{/.test(found) ? found : "1"));
      if (/\b(?:use|no|require|do|open|sysopen|opendir|readdir|glob|eval|system|exec|qx|fork|syscall|link|symlink|rename|ARGV|IO|File)\b|`|<(?!STDIN>|>|<)[^<>=;\n]*>/.test(rest)) return lost;
      return { files };
    }
    default: {
      // Sums and printing them; not enough of these languages is known to say more.
      const words = withoutStrings(rest, language).match(/[A-Za-z_]\w*/g) ?? [];
      const known = /^(puts|print|println|p|echo|printf|cat|c|round|sum|mean|sqrt|log|exp|floor|ceil|ceiling|abs|min|max|format|to_f|to_i|to_s|e\d*)$/;
      return /[`]|#\{/.test(rest) || words.some((word) => !known.test(word)) ? lost : { files };
    }
  }
};

/** Whether an awk or sed program reads files besides those it's given; the shell commands awk pipes to are in `runs`. */
export const scriptReads = (name: string, script: string): { readonly reads: boolean; readonly runs: ReadonlyArray<string> } => {
  if (/awk$/.test(name)) {
    const code = script.replace(/(?<=(?:^|[~(,!{};&|\n])\s*)\/(?:\\.|[^/\\\n])*\//g, "0");
    const runs = [...code.matchAll(/(?<!\|)\|&?\s*"((?:[^"\\]|\\.)*)"/g)].map(([, command]) => command!.replace(/\\(.)/g, "$1"));
    const outside = code.replace(/"(?:[^"\\]|\\.)*"/g, '""');
    return { reads: /\bgetline\b|\bsystem\s*\(|\bARGV\b|@(include|load)\b|(?<!\|)\|&?(?!\|)\s*(?!["\s])/.test(outside), runs };
  }
  if (name !== "sed" && name !== "gsed") return { reads: false, runs: [] };
  // Its commands, past what they match and put: `r file` reads one, `e` runs a command.
  const commands = script
    .replace(/([sy])([^\w\s\\])(?:\\[\s\S]|(?!\2)[^\\])*\2(?:\\[\s\S]|(?!\2)[^\\])*\2([gIimpM0-9]*)(e?)/g, (_, _kind, _mark, _flags, runs: string) => (runs ? " e " : ""))
    .replace(/\/(?:\\[\s\S]|[^/\\])*\//g, "0");
  return { reads: /(?:^|[;{}\n\d$!])\s*[rRe]/.test(commands), runs: [] };
};
