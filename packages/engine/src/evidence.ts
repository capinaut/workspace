import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { basename, join } from "node:path";
import type { Collected, PlaybookRef } from "@capinaut/contracts";
import { readFrontMatter, stringField } from "./front-matter.ts";

// What a session has collected so far, read from the Dossier's folder: one
// evidence note per Playbook (format v0 §2.2) and its calc file.

export interface PlaybookEvidence {
  readonly path: string;
  readonly notePath?: string;
  readonly citations: number;
}

export interface EvidenceScan {
  readonly playbooks: ReadonlyArray<PlaybookEvidence>;
  readonly collected: Collected;
}

const filesSince = (dir: string, since: Date) =>
  existsSync(dir)
    ? readdirSync(dir)
        .filter((file) => file.endsWith(".md"))
        .filter((file) => statSync(join(dir, file)).mtimeMs >= since.getTime())
        .sort()
    : [];

const footnoteDefinition = /^\[\^[A-Za-z0-9][A-Za-z0-9_-]*\]:/;

/** List items under a `## <heading>` section, up to the next heading or footnotes. */
const sectionItems = (body: string, heading: string) => {
  const lines = body.split(/\r?\n/);
  const start = lines.findIndex((line) => line.trim().toLowerCase() === `## ${heading}`);
  if (start < 0) return 0;
  let count = 0;
  for (const line of lines.slice(start + 1)) {
    if (/^#{1,2}\s/.test(line) || footnoteDefinition.test(line)) break;
    if (/^\s{0,3}(?:[-*+]|\d+[.)])\s+\S/.test(line)) count += 1;
  }
  return count;
};

const slug = (path: string) => basename(path, ".md");
const normal = (name: string) => name.trim().toLowerCase();

export const scanEvidence = (
  researchFolder: string,
  dossierId: string,
  playbooks: ReadonlyArray<PlaybookRef>,
  since: Date,
): EvidenceScan => {
  const notesDir = join(researchFolder, "dossiers", dossierId, "notes");
  const notes = filesSince(notesDir, since).map((file) => {
    const text = readFileSync(join(notesDir, file), "utf8");
    const fm = readFrontMatter(text);
    const body = fm?.body ?? text;
    return {
      file,
      playbook: stringField(fm, "playbook"),
      citations: body.split(/\r?\n/).filter((line) => footnoteDefinition.test(line)).length,
      openQuestions: sectionItems(body, "open questions"),
      contradictions: sectionItems(body, "contradictions"),
    };
  });

  const matches = (ref: PlaybookRef, note: (typeof notes)[number]) =>
    note.playbook !== undefined
      ? normal(note.playbook) === normal(ref.name)
      : note.file.replace(/^\d{4}-\d{2}-\d{2}-/, "").replace(/\.md$/, "") === slug(ref.path);

  return {
    playbooks: playbooks.map((ref) => {
      // The newest note wins when a Playbook was written twice.
      const note = notes.filter((n) => matches(ref, n)).at(-1);
      return note === undefined
        ? { path: ref.path, citations: 0 }
        : { path: ref.path, notePath: `dossiers/${dossierId}/notes/${note.file}`, citations: note.citations };
    }),
    collected: {
      notes: notes.length,
      calcs: filesSince(join(researchFolder, "dossiers", dossierId, "calcs"), since).length,
      citations: notes.reduce((sum, n) => sum + n.citations, 0),
      openQuestions: notes.reduce((sum, n) => sum + n.openQuestions, 0),
      contradictions: notes.reduce((sum, n) => sum + n.contradictions, 0),
    },
  };
};
