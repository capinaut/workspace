import { lineBreakOf } from "@capinaut/contracts";
// A small front matter reader. Methods, Playbooks and notes only need
// top-level keys and simple block lists, so no YAML dependency.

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

export const readFrontMatter = (text: string): FrontMatter | undefined => {
  const lines = text.replace(/^\uFEFF/, "").split(/\r?\n/);
  if (lines[0] !== "---") return undefined;
  const fields: Record<string, string | string[]> = {};
  let listKey: string | undefined;
  for (let i = 1; i < lines.length; i++) {
    const line = lines[i]!;
    if (line === "---") return { fields, body: lines.slice(i + 1).join("\n") };
    const item = /^\s+-\s+(.*)$/.exec(line);
    if (item && listKey !== undefined) {
      const current = fields[listKey];
      const value = unquote(withoutComment(item[1]!.trim()));
      fields[listKey] = Array.isArray(current) ? [...current, value] : [value];
      continue;
    }
    const pair = /^([A-Za-z_][A-Za-z0-9_-]*):(?:\s+(.*))?$/.exec(line);
    if (pair) {
      const value = unquote(withoutComment((pair[2] ?? "").trim()));
      fields[pair[1]!] = value;
      listKey = value === "" ? pair[1] : undefined;
    } else if (!/^\s/.test(line)) {
      listKey = undefined;
    }
  }
  return undefined;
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
