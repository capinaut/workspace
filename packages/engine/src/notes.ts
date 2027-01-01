import { basename } from "node:path";
import type { Citation, NoteStatus } from "@capinaut/contracts";
import { sourceFields } from "./citation-check.ts";
import { frontMatterEnd, readFrontMatter, stringField } from "./front-matter.ts";
import { readThesis } from "./thesis-file.ts";

// Reading an evidence note (format v0 §2.2, §3): its front matter, its title
// and its citations. Footnotes are `[^label]` references with one
// definition line each, `[^label]: key=value; key=value`.

const definition = /^\[\^([A-Za-z0-9][A-Za-z0-9_-]*)\]:\s?(.*)$/;
const reference = /\[\^([A-Za-z0-9][A-Za-z0-9_-]*)\](?!:)/g;

/** The first key decides the kind (format v0 §4.2). */
const kindOf = (fields: ReadonlyMap<string, string>): Citation["kind"] => {
  const first = fields.keys().next().value;
  return first === "provider" || first === "calc" || first === "note" || first === "analyst" ? first : "other";
};

/** The note's citations in the order they're defined, numbered by first reference: those `first` names, then the body's. A label without a footnote takes no number. */
export const parseCitations = (body: string, first: ReadonlyArray<string> = []): ReadonlyArray<Citation> => {
  const lines = body.split(/\r?\n/);
  const defined: Array<{ id: string; text: string }> = [];
  const referenced = new Set(first);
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
    for (const match of line.matchAll(reference)) referenced.add(match[1]!);
  }
  const ids = new Set(defined.map((d) => d.id));
  const order = new Map([...referenced].filter((id) => ids.has(id)).map((id, i) => [id, i + 1]));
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
}

export const describeNote = (path: string, text: string): NoteDescription => {
  const fm = readFrontMatter(text);
  // The body starts after the closing `---` line of the front matter.
  const bodyStart = fm === undefined ? 0 : frontMatterEnd(text);
  const body = text.slice(bodyStart);
  const heading = /^#\s+(.+?)\s*#*\s*$/m.exec(body)?.[1];
  const playbook = stringField(fm, "playbook");
  const method = stringField(fm, "method");
  // A Thesis's page shows its fields before the prose.
  const citations = parseCitations(body, readThesis(text)?.cited.flatMap((field) => field.cites.map((c) => c.label)));
  return {
    title: heading ?? playbook ?? titleFromPath(path),
    ...(playbook ? { playbook } : {}),
    ...(method ? { method } : {}),
    status: stringField(fm, "status") === "reviewed" ? "reviewed" : "draft",
    bodyStart,
    citations,
  };
};
