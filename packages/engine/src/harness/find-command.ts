import { basename, resolve } from "node:path";
import { hasWildcard, type HiddenFiles, inside, real, wildcard } from "./hidden-files.ts";

// What `find` does with the hidden files, and the folders above them, by its
// tests: `-name '*.md' -not -path '*/private/*'` leaves them out, `-type d
// -name .scratch -prune -o …` doesn't. A test it doesn't know may be true or
// not, so it leaves nothing out.

/** Whether a test holds; undefined when that can't be told. */
type Holds = boolean | undefined;
type Test =
  | { readonly kind: "and" | "or"; readonly of: ReadonlyArray<Test> }
  | { readonly kind: "not"; readonly of: Test }
  | { readonly kind: "is"; readonly holds: (path: Visited) => Holds }
  | { readonly kind: "prune" }
  | { readonly kind: "list" }
  | { readonly kind: "run"; readonly words: ReadonlyArray<string> };

interface Visited {
  /** As `find` writes it, from where it was told to start. */
  readonly path: string;
  readonly folder: boolean;
}

export interface FindCommand {
  readonly from: ReadonlyArray<string>;
  /** The commands `-exec` runs, with `{}` where the path goes. */
  readonly runs: ReadonlyArray<ReadonlyArray<string>>;
  /** It prints what it finds as it is, a path on each line. */
  readonly prints: boolean;
  /** Its hidden files, and the folders above them: those it lists, and those it runs a command on. */
  readonly reaches: (hidden: HiddenFiles, here: string) => { readonly listed: ReadonlyArray<string>; readonly run: ReadonlyArray<{ readonly words: ReadonlyArray<string>; readonly path: string }> };
}

const RUNS = /^-(exec|execdir|ok|okdir)$/;
const LISTS = /^-(print|print0|printf|ls|fprint|fprint0|fprintf|fls)$/;
/** Tests and actions with a value. */
const VALUED = /^-(i?name|i?path|i?wholename|i?regex|i?lname|x?type|size|perm|user|group|uid|gid|links|inum|[acm]time|[acm]min|newer\w*|[ac]newer|samefile|fstype|maxdepth|mindepth|used|context|regextype|printf|fprint|fprint0|fls|files0-from)$/;

export const findCommand = (args: ReadonlyArray<string>): FindCommand => {
  let at = 0;
  while (/^(-[LHP]|-O\d*|-D)$/.test(args[at] ?? "")) at += args[at] === "-D" ? 2 : 1;
  const from: Array<string> = [];
  for (; at < args.length && !/^(-.|[(!,)]$)/.test(args[at]!); at++) from.push(args[at]!);

  const runs: Array<ReadonlyArray<string>> = [];
  let [most, least, acts, keepsGoing, plain] = [Infinity, 0, false, false, true];

  const primary = (): Test => {
    const word = args[at++]!;
    if (word === "!" || word === "-not") return { kind: "not", of: primary() };
    if (word === "(") {
      const inner = either();
      at++;
      return inner;
    }
    if (RUNS.test(word)) {
      const end = args.findIndex((a, i) => i >= at && (a === ";" || (a === "+" && args[i - 1] === "{}")));
      const words = args.slice(at, end < 0 ? undefined : end);
      at = end < 0 ? args.length : end + 1;
      acts = true;
      runs.push(words);
      return { kind: "run", words };
    }
    const value = VALUED.test(word) || word === "-fprintf" ? (args[at++] ?? "") : "";
    if (word === "-fprintf") at++;
    if (LISTS.test(word)) {
      acts = true;
      if (word !== "-print") plain = false;
      return { kind: "list" };
    }
    const is = (holds: (path: Visited) => Holds): Test => ({ kind: "is", holds });
    const matches = (what: (path: string) => string, across: boolean) => {
      if (/[\0\x01]/.test(value)) return is(() => undefined);
      const { source } = wildcard(value, { across });
      const pattern = new RegExp(source, /^-i/.test(word) ? "i" : "");
      return is(({ path }) => pattern.test(what(path)));
    };
    switch (word) {
      case "-name":
      case "-iname":
        return matches((path) => basename(path), false);
      case "-path":
      case "-ipath":
      case "-wholename":
      case "-iwholename":
        return matches((path) => path, true);
      case "-type":
        return is(({ folder }) => (/^[a-z,]+$/i.test(value) ? value.split(",").includes(folder ? "d" : "f") : undefined));
      case "-maxdepth":
        if (/^\d+$/.test(value)) most = Number(value);
        return is(() => true);
      case "-mindepth":
        if (/^\d+$/.test(value)) least = Number(value);
        return is(() => true);
      case "-true":
        return is(() => true);
      case "-false":
        return is(() => false);
      case "-prune":
        return { kind: "prune" };
      case "-depth":
      case "-d":
      case "-delete":
        // What's in a folder comes before it, so it can't be left out.
        keepsGoing = true;
        if (word === "-delete") acts = true;
        return is(() => true);
      default:
        return is(() => undefined);
    }
  };
  const both = (): Test => {
    const of = [];
    while (at < args.length && !/^(-o|-or|,|\))$/.test(args[at]!)) {
      if (/^(-a|-and)$/.test(args[at]!)) at++;
      else of.push(primary());
    }
    return { kind: "and", of };
  };
  const either = (): Test => {
    const of = [both()];
    while (/^(-o|-or|,)$/.test(args[at] ?? "")) {
      // After a comma it goes on whatever came of it.
      const comma = args[at++] === ",";
      const next = both();
      if (comma) of.push({ kind: "and", of: [{ kind: "is", holds: () => undefined }, next] });
      else of.push(next);
    }
    return { kind: "or", of };
  };
  const tests = at < args.length ? either() : ({ kind: "and", of: [] } as const);

  return {
    from: from.length === 0 ? ["."] : from,
    runs,
    prints: plain && runs.length === 0,
    reaches: (hidden, here) => {
      const listed = new Set<string>();
      const run: Array<{ words: ReadonlyArray<string>; path: string }> = [];

      /** Goes to one path; whether what's in it is passed over. */
      const visit = (visited: Visited, full: string): boolean => {
        let pruned = false;
        const judge = (test: Test, sure: boolean): Holds => {
          switch (test.kind) {
            case "is":
              return test.holds(visited);
            case "not": {
              const holds = judge(test.of, sure);
              return holds === undefined ? undefined : !holds;
            }
            case "and": {
              let so: Holds = true;
              for (const one of test.of) {
                const holds = judge(one, sure && so === true);
                if (holds === false) return so === undefined ? undefined : false;
                if (holds === undefined) so = undefined;
              }
              return so;
            }
            case "or": {
              let so: Holds = false;
              for (const one of test.of) {
                const holds = judge(one, sure && so === false);
                if (holds === true && so === false) return true;
                if (holds !== false) so = undefined;
              }
              return so;
            }
            case "prune":
              if (sure) pruned = true;
              return true;
            case "list":
              listed.add(full);
              return true;
            case "run":
              run.push({ words: test.words, path: full });
              return undefined;
          }
        };
        const holds = judge(tests, true);
        if (!acts && holds !== false) listed.add(full);
        return pruned && !keepsGoing;
      };

      for (const start of from.length === 0 ? ["."] : from) {
        const full = resolve(here, start);
        for (const file of hidden.files) {
          // Where the file is under it: for a pattern, under one of the folders it matches.
          const starts = hasWildcard(full)
            ? file.split("/").map((_, i, parts) => parts.slice(0, i + 1).join("/")).filter((above) => wildcard(full, { deep: true }).test(above)).map((above) => [above, inside(here, above) ?? above] as const)
            : [full, real(full)].filter((above) => inside(above, file) !== undefined).slice(0, 1).map((above) => [above, start.replace(/(?<=.)\/+$/, "")] as const);
          for (const [above, typed] of starts) {
            const parts = inside(above, file)!.split("/").filter((part) => part !== "");
            for (let depth = 0; depth <= Math.min(parts.length, most); depth++) {
              const tail = parts.slice(0, depth).map((part) => `/${part}`).join("");
              if (depth >= least && visit({ path: typed + tail, folder: depth < parts.length }, above + tail)) break;
            }
          }
        }
      }
      return { listed: [...listed], run };
    },
  };
};
