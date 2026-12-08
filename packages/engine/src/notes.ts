import { basename } from "node:path";
import type { Citation, NoteStatus } from "@capinaut/contracts";
import { sourceFields } from "./citation-check.ts";
import { readFrontMatter, stringField } from "./front-matter.ts";

// Reading an evidence note (format v0 §2.2, §3): its front matter, its title
// and its citations. Footnotes are `[^label]` references with one
// definition line each, `[^label]: key=value; key=value`.

const definition = /^\[\^([A-Za-z0-9][A-Za-z0-9_-]*)\]:\s?(.*)$/;
const reference = /\[\^([A-Za-z0-9][A-Za-z0-9_-]*)\](?!:)/g;

/** The first key decides the kind (format v0 §4.2). */
const kindOf = (fields: Map<string, string>): Citation["kind"] => {
  const first = fields.keys().next().value;
  return first === "provider" || first === "calc" || first === "note" || first === "analyst" ? first : "other";
};

/** The note's citations in the order they're defined, numbered by first reference. */
export const parseCitations = (body: string): ReadonlyArray<Citation> => {
  const lines = body.split(/\r?\n/);
  const defined: Array<{ id: string; text: string }> = [];
  const order = new Map<string, number>();
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    const def = definition.exec(line);
    if (def) {
      let text = def[2]!.trim();
      // A long definition may continue on lines indented by four spaces (format v0 §4.2).
      while (i + 1 < lines.length && /^ {4}\S/.test(lines[i + 1]!)) text += ` ${lines[++i]!.trim()}`;
      defined.push({ id: def[1]!, text });
      continue;
    }
    for (const match of line.matchAll(reference)) {
      if (!order.has(match[1]!)) order.set(match[1]!, order.size + 1);
    }
  }
  return defined.map(({ id, text }) => {
    const fields = sourceFields(text);
    return { id, number: order.get(id) ?? 0, kind: kindOf(fields), fields: Object.fromEntries(fields), text };
  });
};

/** `notes/2026-12-08-profitability-quality.md` → `Profitability quality`. */
const titleFromPath = (path: string) => {
  const words = basename(path, ".md").replace(/^\d{4}-\d{2}-\d{2}-/, "").replace(/[-_]+/g, " ").trim();
  return words === "" ? basename(path) : words[0]!.toUpperCase() + words.slice(1);
};

export interface NoteDescription {
  readonly title: string;
  readonly playbook?: string;
  readonly method?: string;
  readonly status: NoteStatus;
  readonly bodyStart: number;
  readonly citations: ReadonlyArray<Citation>;
  readonly citationCount: number;
}

export const describeNote = (path: string, text: string): NoteDescription => {
  const fm = readFrontMatter(text);
  // The body starts after the closing `---` line of the front matter.
  const close = fm === undefined ? -1 : /^---\r?\n[\s\S]*?\r?\n---(?:\r?\n|$)/.exec(text.replace(/^﻿/, ""))?.[0].length ?? -1;
  const bodyStart = close < 0 ? 0 : close + (text.startsWith("﻿") ? 1 : 0);
  const body = text.slice(bodyStart);
  const heading = /^#\s+(.+?)\s*#*\s*$/m.exec(body)?.[1];
  const playbook = stringField(fm, "playbook");
  const method = stringField(fm, "method");
  const citations = parseCitations(body);
  return {
    title: heading ?? playbook ?? titleFromPath(path),
    ...(playbook ? { playbook } : {}),
    ...(method ? { method } : {}),
    status: stringField(fm, "status") === "reviewed" ? "reviewed" : "draft",
    bodyStart,
    citations,
    citationCount: citations.length,
  };
};
