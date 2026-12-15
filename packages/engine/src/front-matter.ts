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

/**
 * `text` with a top-level `key: value` in its front matter: the key's line is
 * replaced, or added before the closing `---`. A file without front matter
 * gains one. Line endings follow the file's.
 */
export const setStringField = (text: string, key: string, value: string): string => {
  const bom = text.startsWith("﻿") ? "﻿" : "";
  const rest = text.slice(bom.length);
  const eol = rest.includes("\r\n") ? "\r\n" : "\n";
  const block = /^---\r?\n([\s\S]*?\r?\n)?---(?=\r?\n|$)/.exec(rest);
  if (block === null) return `${bom}---${eol}${key}: ${value}${eol}---${eol}${rest}`;
  const open = /^---\r?\n/.exec(rest)![0].length;
  const inner = block[1] ?? "";
  const line = new RegExp(`^${key.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}:(?:[ \\t][^\\r\\n]*)?$`, "m").exec(inner);
  const next =
    line === null
      ? `${inner}${key}: ${value}${eol}`
      : `${inner.slice(0, line.index)}${key}: ${value}${inner.slice(line.index + line[0].length)}`;
  return `${bom}---${rest.slice(3, open)}${next}${rest.slice(open + inner.length)}`;
};
