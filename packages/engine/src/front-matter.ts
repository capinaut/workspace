import { lineBreakOf, type TextRange } from "@capinaut/contracts";
// A small front matter reader: Methods, Playbooks and notes only need top-level
// keys and simple block lists. A Thesis nests, and is read as YAML (thesis-file.ts).

export interface FrontMatter {
  readonly fields: Readonly<Record<string, string | ReadonlyArray<string>>>;
  readonly body: string;
}

const unquote = (value: string) => {
  if (value.length >= 2 && (value.startsWith('"') || value.startsWith("'")) && value.endsWith(value[0]!)) {
    const inner = value.slice(1, -1);
    return value[0] === '"' ? inner.replace(/\\(["\\])/g, "$1") : inner.replace(/''/g, "'");
  }
  return value;
};

/** Drops a trailing ` # comment` that isn't inside quotes. */
const withoutComment = (value: string) => (/^["']/.test(value) ? value.replace(/(["'])\s+#.*$/, "$1") : value.replace(/\s+#.*$/, ""));

const PAIR = /^([A-Za-z_][A-Za-z0-9_-]*):(?:\s+(.*))?$/;
/** A block list's item, indented or not. */
export const LIST_ITEM = /^\s*-(?:\s+(.*))?$/;
const COMMENT_OR_BLANK = /^\s*(?:#.*)?$/;
/** A line of a `[...]` list, without its comment. */
const flowLine = (line: string) => /^(?:"[^"]*"|'[^']*'|[^"'#]|(?<=\S)#)*/.exec(line)![0].trim();

/** A list item's value, without its comment and quotes. */
export const listItem = (line: string): string | undefined => {
  const item = LIST_ITEM.exec(line);
  return item === null ? undefined : unquote(withoutComment((item[1] ?? "").trim()));
};

interface Field {
  readonly key: string;
  readonly value: string | ReadonlyArray<string>;
  /** Its first line, and the one after its last: its list items and other lines of its value are in it, a comment after them isn't. */
  readonly from: number;
  readonly to: number;
}

/** The front matter's top-level fields, and the line its closing `---` is on; undefined without front matter. */
const scan = (lines: ReadonlyArray<string>): { readonly fields: ReadonlyArray<Field>; readonly end: number } | undefined => {
  if (lines[0] !== "---") return undefined;
  const end = lines.indexOf("---", 1);
  if (end < 0) return undefined;
  const fields: Array<Field> = [];
  for (let i = 1; i < end; ) {
    const from = i;
    const pair = PAIR.exec(lines[i++]!);
    if (pair === null) continue;
    let value: string | Array<string> = unquote(withoutComment((pair[2] ?? "").trim()));
    let to = i;
    if (value.startsWith("[") && !value.includes("]")) {
      // `[...]` over several lines; one that never closes is only its own line.
      const parts = [flowLine(pair[2]!)];
      for (let j = i; j < end && !PAIR.test(lines[j]!); j++) {
        parts.push(flowLine(lines[j]!));
        if (!parts.at(-1)!.endsWith("]")) continue;
        value = parts.filter((part) => part !== "").join(" ");
        i = to = j + 1;
        break;
      }
    } else {
      const items: Array<string> = [];
      for (; i < end; i++) {
        const line = lines[i]!;
        if (COMMENT_OR_BLANK.test(line)) continue;
        const item = value === "" ? listItem(line) : undefined;
        if (item === undefined && !/^\s/.test(line)) break;
        if (item) items.push(item);
        to = i + 1;
      }
      if (items.length > 0) value = items;
    }
    fields.push({ key: pair[1]!, value, from, to });
  }
  return { fields, end };
};

export const readFrontMatter = (text: string): FrontMatter | undefined => {
  const lines = text.replace(/^\uFEFF/, "").split(/\r?\n/);
  const found = scan(lines);
  return found && { fields: Object.fromEntries(found.fields.map((f) => [f.key, f.value])), body: lines.slice(found.end + 1).join("\n") };
};

/** Where a top-level field is in `text`, with every line of its value (the last such field, as `readFrontMatter` reads it). */
export const fieldRange = (text: string, key: string): { readonly from: number; readonly to: number } | undefined => {
  const bom = text.startsWith("\uFEFF") ? 1 : 0;
  const lines = text.slice(bom).split("\n");
  const field = scan(lines.map((line) => line.replace(/\r$/, "")))?.fields.findLast((f) => f.key === key);
  if (field === undefined) return undefined;
  const start = (line: number) => bom + lines.slice(0, line).reduce((n, l) => n + l.length + 1, 0);
  // Up to its last line's break.
  return { from: start(field.from), to: start(field.to) - (lines[field.to - 1]!.endsWith("\r") ? 2 : 1) };
};

export const stringField = (fm: FrontMatter | undefined, key: string): string | undefined => {
  const value = fm?.fields[key];
  return typeof value === "string" && value !== "" ? value : undefined;
};

export const listField = (fm: FrontMatter | undefined, key: string): ReadonlyArray<string> => {
  const value = fm?.fields[key];
  return Array.isArray(value) ? value : [];
};

/** Where the body starts: after the closing `---` line of the front matter, or 0 without one. */
export const frontMatterEnd = (text: string): number => {
  const bom = text.startsWith("\uFEFF") ? 1 : 0;
  const block = /^---\r?\n(?:[\s\S]*?\r?\n)?---(?:\r?\n|$)/.exec(text.slice(bom));
  return block === null ? 0 : bom + block[0].length;
};

/** The lines between the `---` lines of the front matter: where they start and end, or undefined without one. */
export const frontMatterRange = (text: string): TextRange | undefined => {
  const end = frontMatterEnd(text);
  if (end === 0) return undefined;
  const from = text.indexOf("\n") + 1;
  return { from, to: text.slice(0, end).replace(/\r?\n$/, "").length - "---".length };
};

const escaped = (key: string) => key.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Where a top-level `key:` line's value is in `text` (the last such line, as `readFrontMatter` reads it). */
export const fieldValueRange = (text: string, key: string): { readonly from: number; readonly to: number } | undefined => {
  const end = frontMatterEnd(text);
  if (end === 0) return undefined;
  let found: RegExpExecArray | undefined;
  // As `readFrontMatter` reads a line: a value follows the colon after white space.
  for (const match of text.slice(0, end).matchAll(new RegExp(`^${escaped(key)}:(?:[ \\t]+([^\\r\\n]*))?$`, "gm"))) found = match;
  if (found === undefined) return undefined;
  const to = found.index + found[0].length;
  return { from: to - (found[1] ?? "").length, to };
};

/**
 * The change that gives `text` a top-level `key: value` in its front matter:
 * the whole of the key's line is replaced (the last one, as `readFrontMatter`
 * reads it), or a line is added before the closing `---`. A file without
 * front matter gains one. Line endings follow the file's.
 */
export const fieldChange = (text: string, key: string, value: string): { readonly from: number; readonly to: number; readonly insert: string } => {
  const bom = text.startsWith("\uFEFF") ? 1 : 0;
  const eol = lineBreakOf(text);
  const end = frontMatterEnd(text);
  if (end === 0) return { from: bom, to: bom, insert: `---${eol}${key}: ${value}${eol}---${eol}` };
  const line = `${key}: ${value}`;
  let found: RegExpExecArray | undefined;
  for (const match of text.slice(0, end).matchAll(new RegExp(`^${escaped(key)}:(?:[ \\t][^\\r\\n]*)?$`, "gm"))) found = match;
  if (found !== undefined) return { from: found.index, to: found.index + found[0].length, insert: line };
  // Before the closing `---` line, which ends at `end` less its line break.
  const lineBreak = text.slice(0, end).endsWith("\r\n") ? 2 : text.slice(0, end).endsWith("\n") ? 1 : 0;
  const close = end - lineBreak - 3;
  return { from: close, to: close, insert: `${line}${eol}` };
};

/** `text` with `fieldChange` applied. */
export const setStringField = (text: string, key: string, value: string): string => {
  const change = fieldChange(text, key, value);
  return text.slice(0, change.from) + change.insert + text.slice(change.to);
};
