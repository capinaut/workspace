import { applyTextChanges, lineBreakOf, type TextChange, type ThesisEdit, type ThesisItems, type ThesisQuestion } from "@capinaut/contracts";
import { isMap, isScalar, isSeq, type Node, type Pair, parseDocument, type YAMLMap, type YAMLSeq } from "yaml";
import { frontMatterRange } from "./front-matter.ts";

// One change to the structured fields of a Thesis draft (docs/ui/slice-3.md#3-the-review-desk): where the field is
// written is found with the YAML parser, and only that is written over. Quotes, comments, the order of the keys and
// what the format doesn't know stay as the analyst, or the agent, wrote them.

/** Why a field can't be changed: the front matter can't be read, there's no such item, or the value isn't one it takes. */
export type EditProblem = "unreadable" | "notFound" | "badValue";
export type Edited<A> = ({ readonly ok: true } & A) | { readonly ok: false; readonly reason: EditProblem };
const refused = (reason: EditProblem) => ({ ok: false as const, reason });

export type Yaml = string | number | boolean | null | ReadonlyArray<Yaml> | { readonly [key: string]: Yaml };

/** The top level in the format's order (FORMAT.md §3.1): a key that isn't there yet goes after the ones before it. */
const ORDER = [
  "kind", "company", "issuer", "mandate", "status", "version", "from_proposal", "against_version", "verdict", "conviction", "valuation", "pillars", "catalysts",
  "kill_criteria", "objection", "questions", "based_on", "research_cutoff", "signed_by", "signed_at", "citations_at_signing", "written_by",
];
/** Each list: its key, the key of its items' text, and what its ids start with. */
const LISTS: Record<ThesisItems, { readonly key: string; readonly text: string; readonly prefix: string }> = {
  pillars: { key: "pillars", text: "claim", prefix: "p" },
  killCriteria: { key: "kill_criteria", text: "condition", prefix: "x" },
  catalysts: { key: "catalysts", text: "event", prefix: "k" },
};

// Words YAML readers take for something other than text.
const NOT_TEXT = new Set(["null", "true", "false", "yes", "no", "on", "off", "y", "n"]);
/** A double-quoted YAML text is written as JSON writes it. */
const scalar = (text: string) => (/^[A-Za-z][A-Za-z0-9_-]*$/.test(text) && !NOT_TEXT.has(text.toLowerCase()) ? text : JSON.stringify(text));
const written = (value: Yaml): string => {
  if (value === null || typeof value === "boolean" || typeof value === "number") return String(value);
  if (typeof value === "string") return scalar(value);
  if (Array.isArray(value)) return `[${value.map(written).join(", ")}]`;
  return `{ ${Object.entries(value).map(([key, v]) => `${key}: ${written(v as Yaml)}`).join(", ")} }`;
};
const oneLine = (text: string) => text.replace(/\s+/g, " ").trim();

interface Open {
  readonly text: string;
  readonly base: number;
  /** Where the front matter's closing line starts. */
  readonly end: number;
  readonly eol: string;
  readonly map: YAMLMap;
}

const open = (text: string): Open | undefined => {
  const inside = frontMatterRange(text);
  if (inside === undefined) return undefined;
  const doc = parseDocument(text.slice(inside.from, inside.to), { schema: "failsafe", prettyErrors: false });
  return doc.errors.length > 0 || !isMap(doc.contents) ? undefined : { text, base: inside.from, end: inside.to, eol: lineBreakOf(text), map: doc.contents };
};

const keyOf = (pair: Pair) => (isScalar(pair.key) ? String(pair.key.value) : "");
const pairAt = (map: YAMLMap, key: string) => map.items.find((pair) => keyOf(pair) === key);
const startOf = ({ base }: Open, node: unknown) => base + (node as Node).range![0];
/** Where a node's text ends: not the line breaks a block's range takes in. */
const endOf = ({ text, base }: Open, node: unknown) => {
  const [from, to] = (node as Node).range!;
  return base + from + text.slice(base + from, base + to).trimEnd().length;
};
const endOfPair = (file: Open, pair: Pair) => (pair.value == null ? endOf(file, pair.key) : Math.max(endOf(file, pair.key), endOf(file, pair.value)));
const lineStart = ({ text }: Open, at: number) => text.lastIndexOf("\n", at - 1) + 1;
/** The end of the line `at` is on, before its line break. */
const lineEnd = ({ text }: Open, at: number) => {
  const next = text.indexOf("\n", at);
  return next < 0 ? text.length : text[next - 1] === "\r" ? next - 1 : next;
};
const nextLine = ({ text }: Open, at: number) => text.indexOf("\n", at) + 1 || text.length;
const indentAt = (file: Open, at: number) => " ".repeat(at - lineStart(file, at));

/** Writes `value` over what a key has; `value` starts with its own white space when it starts a line. */
const replaceValue = (file: Open, pair: Pair, value: string): TextChange => {
  const { text, base } = file;
  const colon = text.indexOf(":", endOf(file, pair.key)) + 1;
  const node = pair.value as Node | null;
  const own = /^\s/.test(value);
  const empty = node?.range == null || node.range[0] === node.range[1];
  if (empty) return { from: colon, to: colon, insert: own ? value : ` ${value}` };
  const sameLine = !text.slice(colon, base + node.range![0]).includes("\n");
  const inline = sameLine && !((isSeq(node) || isMap(node)) && node.flow !== true);
  return inline && !own ? { from: startOf(file, node), to: endOf(file, node), insert: value } : { from: colon, to: endOf(file, node), insert: own ? value : ` ${value}` };
};

/** Adds `key: value` to a map: after `after`, else as its last. */
const addPair = (file: Open, map: YAMLMap, key: string, value: string, after = map.items.at(-1)): TextChange => {
  const line = `${key}:${/^\s/.test(value) ? "" : " "}${value}`;
  if (map.flow === true) {
    const at = after === undefined ? startOf(file, map) + 1 : endOfPair(file, after);
    return { from: at, to: at, insert: after === undefined ? ` ${line} ` : `, ${line}` };
  }
  if (after === undefined) {
    const at = startOf(file, map);
    return { from: at, to: at, insert: `${line}${file.eol}${indentAt(file, at)}` };
  }
  const at = lineEnd(file, endOfPair(file, after));
  return { from: at, to: at, insert: `${file.eol}${indentAt(file, startOf(file, map.items[0]!.key))}${line}` };
};

const removePair = (file: Open, map: YAMLMap, pair: Pair): TextChange => {
  const i = map.items.indexOf(pair);
  const [from, to] = [startOf(file, pair.key), endOfPair(file, pair)];
  const next = map.items[i + 1];
  if (map.flow === true) return i > 0 ? { from: endOfPair(file, map.items[i - 1]!), to, insert: "" } : { from, to: next ? startOf(file, next.key) : to, insert: "" };
  // The first key of a list's item is on the item's own line: the next one takes its place there.
  const ownLine = file.text.slice(lineStart(file, from), from).trim() === "";
  return ownLine ? { from: lineStart(file, from), to: nextLine(file, to), insert: "" } : { from, to: next ? startOf(file, next.key) : to, insert: "" };
};

/** Sets a key under `path`, making the maps on the way that aren't there. */
const setIn = (file: Open, map: YAMLMap, path: ReadonlyArray<string>, value: Yaml): TextChange => {
  const [key, ...rest] = path as [string, ...Array<string>];
  const pair = pairAt(map, key);
  if (rest.length > 0 && isMap(pair?.value)) return setIn(file, pair.value, rest, value);
  const wrapped = rest.reduceRight<Yaml>((inner, k) => ({ [k]: inner }), value);
  if (pair !== undefined) return replaceValue(file, pair, written(wrapped));
  const before = map === file.map ? map.items.findLast((p) => ORDER.indexOf(keyOf(p)) >= 0 && ORDER.indexOf(keyOf(p)) < ORDER.indexOf(key)) : undefined;
  return addPair(file, map, key, written(wrapped), before);
};

const seqAt = (map: YAMLMap, key: string): YAMLSeq | undefined => {
  const node = pairAt(map, key)?.value;
  return isSeq(node) ? node : undefined;
};
const itemsOf = (map: YAMLMap, list: ThesisItems) => seqAt(map, LISTS[list].key);
const idOf = (item: unknown): string | undefined => {
  const id = isMap(item) ? pairAt(item, "id")?.value : undefined;
  return isScalar(id) ? oneLine(String(id.value)) : undefined;
};
const itemAt = (map: YAMLMap, list: ThesisItems, id: string): YAMLMap | undefined => itemsOf(map, list)?.items.find((item) => idOf(item) === id) as YAMLMap | undefined;

const questionAt = (map: YAMLMap, id: string): YAMLMap | undefined => seqAt(map, "questions")?.items.find((item) => idOf(item) === id) as YAMLMap | undefined;

const addItem = (file: Open, list: ThesisItems, id: string): TextChange => {
  const { key, text } = LISTS[list];
  return append(file, key, { id, [text]: "", ...(list === "killCriteria" ? { status: "clear" } : list === "catalysts" ? { expected: "" } : {}), cites: [] });
};
/** Adds an item at the end of the list under a top-level key. */
const append = (file: Open, key: string, value: Yaml): TextChange => {
  const item = written(value);
  const items = seqAt(file.map, key);
  const last = items?.items.at(-1);
  if (items === undefined || last === undefined) {
    const started = `${file.eol}  - ${item}`;
    const pair = pairAt(file.map, key);
    if (pair !== undefined) return replaceValue(file, pair, started);
    const before = file.map.items.findLast((p) => ORDER.indexOf(keyOf(p)) >= 0 && ORDER.indexOf(keyOf(p)) < ORDER.indexOf(key));
    return addPair(file, file.map, key, started, before);
  }
  if (items.flow === true) return { from: endOf(file, last), to: endOf(file, last), insert: `, ${item}` };
  const at = lineEnd(file, endOf(file, last));
  return { from: at, to: at, insert: `${file.eol}${indentAt(file, dashOf(file, items.items[0]))}- ${item}` };
};
/** Where a block list's item starts, its `-`. */
const dashOf = (file: Open, item: unknown) => file.text.lastIndexOf("-", startOf(file, item) - 1);

const removeItem = (file: Open, list: ThesisItems, item: YAMLMap): TextChange => {
  const items = itemsOf(file.map, list)!;
  const i = items.items.indexOf(item);
  if (items.items.length === 1) return replaceValue(file, pairAt(file.map, LISTS[list].key)!, "[]");
  if (items.flow === true) {
    return i > 0
      ? { from: endOf(file, items.items[i - 1]), to: endOf(file, item), insert: "" }
      : { from: startOf(file, item), to: startOf(file, items.items[1]), insert: "" };
  }
  return { from: lineStart(file, dashOf(file, item)), to: nextLine(file, endOf(file, item)), insert: "" };
};

/** The flag goes once the analyst has changed an item, or said it's right (FORMAT.md §3.2). */
const unsuggest = (file: Open, item: YAMLMap): ReadonlyArray<TextChange> => {
  const flag = pairAt(item, "suggested");
  return flag === undefined ? [] : [removePair(file, item, flag)];
};

const FIELDS: Record<Extract<ThesisEdit, { readonly _tag: "SetField" }>["field"], ReadonlyArray<string>> = {
  verdict: ["verdict"],
  conviction: ["conviction"],
  method: ["valuation", "method"],
  low: ["valuation", "fair_value", "low"],
  high: ["valuation", "fair_value", "high"],
  currency: ["valuation", "fair_value", "currency"],
  per: ["valuation", "fair_value", "per"],
  price: ["valuation", "price", "value"],
  priceCurrency: ["valuation", "price", "currency"],
  priceDate: ["valuation", "price", "date"],
  objection: ["objection", "text"],
};
const VERDICTS = new Set(["strong-buy", "buy", "accumulate", "hold", "trim", "sell", "avoid"]);
const CONVICTIONS = new Set(["low", "medium", "high"]);
const KILL_STATUSES = new Set(["clear", "watch", "triggered"]);
const LABEL = /^[A-Za-z0-9][A-Za-z0-9_-]*$/;

/** Sets or takes out an item's keys, in its text. */
const setAll = (file: Open, item: YAMLMap, keys: Readonly<Record<string, string | undefined>>): ReadonlyArray<TextChange> =>
  Object.entries(keys).flatMap(([key, value]) => {
    const pair = pairAt(item, key);
    return value !== undefined ? [setIn(file, item, [key], value)] : pair === undefined ? [] : [removePair(file, item, pair)];
  });

const changesOf = (file: Open, edit: ThesisEdit, { newId, today }: Given): ReadonlyArray<TextChange> | EditProblem => {
  switch (edit._tag) {
    case "SetField": {
      const value = oneLine(edit.value);
      const one = edit.field === "verdict" ? VERDICTS : edit.field === "conviction" ? CONVICTIONS : undefined;
      if (one !== undefined && value === "") {
        const pair = pairAt(file.map, edit.field);
        return pair === undefined ? [] : [removePair(file, file.map, pair)];
      }
      return one?.has(value) === false ? "badValue" : [setIn(file, file.map, FIELDS[edit.field], value)];
    }
    case "SetNoFairValue":
      return [setIn(file, file.map, ["valuation", "fair_value"], edit.none ? null : { low: "", high: "" })];
    case "SetItem": {
      const item = itemAt(file.map, edit.list, edit.id);
      if (item === undefined) return "notFound";
      const value = oneLine(edit.value);
      const wrong = edit.field === "status" ? edit.list !== "killCriteria" || !KILL_STATUSES.has(value) : edit.field === "expected" && edit.list !== "catalysts";
      return wrong ? "badValue" : [setIn(file, item, [edit.field === "text" ? LISTS[edit.list].text : edit.field], value), ...unsuggest(file, item)];
    }
    case "SetCites": {
      const { of, labels } = edit;
      if (!labels.every((label) => LABEL.test(label)) || (of === "price" && labels.length > 1)) return "badValue";
      if (of === "price") return [setIn(file, file.map, ["valuation", "price", "cite"], labels[0] ?? "")];
      if (of === "valuation" || of === "objection") return [setIn(file, file.map, [of, "cites"], labels)];
      const item = itemAt(file.map, of.list, of.id);
      return item === undefined ? "notFound" : [setIn(file, item, ["cites"], labels), ...unsuggest(file, item)];
    }
    case "AddItem":
      return [addItem(file, edit.list, newId)];
    case "RemoveItem": {
      const item = itemAt(file.map, edit.list, edit.id);
      return item === undefined ? "notFound" : [removeItem(file, edit.list, item)];
    }
    case "SetAnswer": {
      const item = questionAt(file.map, edit.id);
      if (item === undefined) return "notFound";
      const answer = oneLine(edit.answer) || undefined;
      return setAll(file, item, { status: answer === undefined ? "open" : "answered", answer, answered_at: answer === undefined ? undefined : today });
    }
    case "SkipQuestion": {
      const item = questionAt(file.map, edit.id);
      return item === undefined ? "notFound" : setAll(file, item, { status: edit.skip ? "skipped" : "open", answer: undefined, answered_at: undefined });
    }
  }
};

const inOrder = (text: string, changes: ReadonlyArray<TextChange>) =>
  changes.filter((c) => text.slice(c.from, c.to) !== c.insert).sort((a, b) => a.from - b.from || a.to - b.to);

/** The changes as the file takes them; refused when the front matter couldn't be read after them. */
const checked = (text: string, changes: ReadonlyArray<TextChange>): Edited<{ readonly changes: ReadonlyArray<TextChange> }> => {
  const made = inOrder(text, changes);
  return made.length > 0 && open(applyTextChanges(text, made)) === undefined ? refused("unreadable") : { ok: true, changes: made };
};

interface Given {
  /** The id an added item takes (`nextItemId`). */
  readonly newId: string;
  /** The day a question is answered. */
  readonly today: string;
}

/** What an edit changes in a draft's text. */
export const editThesis = (text: string, edit: ThesisEdit, { newId = "", today = "" }: Partial<Given> = {}): Edited<{ readonly changes: ReadonlyArray<TextChange> }> => {
  const file = open(text);
  if (file === undefined) return refused("unreadable");
  const changes = changesOf(file, edit, { newId, today });
  return typeof changes === "string" ? refused(changes) : checked(text, changes);
};

/** What takes the agent's `suggested` flag off these items. */
export const confirmItems = (text: string, items: ReadonlyArray<{ readonly list: ThesisItems; readonly id: string }>): ReadonlyArray<TextChange> => {
  const file = open(text);
  if (file === undefined) return [];
  const result = checked(text, items.flatMap(({ list, id }) => {
    const item = itemAt(file.map, list, id);
    return item === undefined ? [] : unsuggest(file, item);
  }));
  return result.ok ? result.changes : [];
};

/** A question as the analyst left it. */
export type Answered = Pick<ThesisQuestion, "id" | "changesVerdict" | "status" | "answeredAt"> & { readonly question: string; readonly assumed?: string | undefined; readonly answer?: string | undefined };

/** The analyst's answers in another text with the same questions; one it doesn't ask is added, with an id it hasn't used. */
export const withAnswers = (text: string, answered: ReadonlyArray<Answered>): string => {
  let now = text;
  for (const { question, assumed, changesVerdict, answer, status = "answered", answeredAt } of answered) {
    const file = open(now);
    if (file === undefined) return text;
    const questions = seqAt(file.map, "questions")?.items ?? [];
    const textOf = (item: unknown) => {
      const node = isMap(item) ? pairAt(item, "question")?.value : undefined;
      return isScalar(node) ? oneLine(String(node.value)) : undefined;
    };
    const same = questions.find((item) => textOf(item) === question) as YAMLMap | undefined;
    const said = { status, answer, answered_at: answeredAt };
    if (same !== undefined) {
      now = applyTextChanges(now, inOrder(now, setAll(file, same, said)));
      continue;
    }
    const highest = Math.max(0, ...questions.map((item) => Number(/^q(\d{1,9})$/.exec(idOf(item) ?? "")?.[1] ?? 0)));
    const added = { id: `q${highest + 1}`, question, assumed, changes_verdict: changesVerdict, ...said };
    now = applyTextChanges(now, [append(file, "questions", Object.fromEntries(Object.entries(added).filter((e): e is [string, string | boolean] => e[1] !== undefined)))]);
  }
  return now;
};

/** Sets top-level keys, or with undefined takes them out. */
export const setKeys = (text: string, keys: Readonly<Record<string, Yaml | undefined>>): string => {
  let now = text;
  for (const [key, value] of Object.entries(keys)) {
    const file = open(now);
    if (file === undefined) return now;
    const pair = pairAt(file.map, key);
    if (value === undefined && pair === undefined) continue;
    now = applyTextChanges(now, [value === undefined ? removePair(file, file.map, pair!) : setIn(file, file.map, [key], value)]);
  }
  return now;
};

/** Sets a key inside top-level ones. */
export const setAt = (text: string, path: ReadonlyArray<string>, value: Yaml): string => {
  const file = open(text);
  return file === undefined ? text : applyTextChanges(text, [setIn(file, file.map, path, value)]);
};
/** Whether a key is there, whatever it holds. */
export const hasAt = (text: string, path: ReadonlyArray<string>): boolean => {
  let map: unknown = open(text)?.map;
  for (const key of path.slice(0, -1)) map = isMap(map) ? pairAt(map, key)?.value : undefined;
  return isMap(map) && pairAt(map, path.at(-1)!) !== undefined;
};
/** Adds what a top-level list doesn't have yet at its end, making the list when there's none. */
export const addTo = (text: string, key: string, values: ReadonlyArray<string>): string => {
  let now = text;
  for (const value of values) {
    const file = open(now);
    if (file === undefined) return now;
    if (seqAt(file.map, key)?.items.some((item) => isScalar(item) && String(item.value) === value)) continue;
    now = applyTextChanges(now, [append(file, key, value)]);
  }
  return now;
};

/** The highest number an id of each list has in a text: `p7` is 7. */
export type HighestIds = Readonly<Record<ThesisItems, number>>;
export const NO_IDS: HighestIds = { pillars: 0, killCriteria: 0, catalysts: 0 };
export const highestIds = (texts: ReadonlyArray<string>, from: HighestIds = NO_IDS): HighestIds => {
  const highest: Record<ThesisItems, number> = { ...from };
  for (const text of texts) {
    const map = open(text)?.map;
    if (map === undefined) continue;
    for (const list of Object.keys(LISTS) as Array<ThesisItems>) {
      for (const item of itemsOf(map, list)?.items ?? []) {
        const number = new RegExp(`^${LISTS[list].prefix}(\\d{1,9})$`).exec(idOf(item) ?? "")?.[1];
        highest[list] = Math.max(highest[list], Number(number ?? 0));
      }
    }
  }
  return highest;
};
export const nextItemId = (list: ThesisItems, highest: HighestIds): string => `${LISTS[list].prefix}${highest[list] + 1}`;
