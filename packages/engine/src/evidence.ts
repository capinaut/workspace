import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { basename, join } from "node:path";
import type { Collected, PlaybookRef } from "@capinaut/contracts";
import { readFrontMatter, stringField } from "./front-matter.ts";

// What a session's Method has in the Dossier's folder: one evidence note per
// Playbook (format v0 §2.2) and its calc file, which shares the note's file
// name. A rerun may keep a note written earlier rather than rewrite it, so
// every note counts; `fresh` says whether this session wrote it.

export interface PlaybookEvidence {
  readonly path: string;
  readonly notePath?: string;
  readonly citations: number;
  /** Written since the session started, rather than kept from earlier. */
  readonly fresh?: boolean;
}

export interface EvidenceScan {
  readonly playbooks: ReadonlyArray<PlaybookEvidence>;
  readonly collected: Collected;
}

const markdownFiles = (dir: string) => (existsSync(dir) ? readdirSync(dir).filter((file) => file.endsWith(".md")) : []);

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
  const dossierDir = join(researchFolder, "dossiers", dossierId);
  const notesDir = join(dossierDir, "notes");
  const notes = markdownFiles(notesDir)
    .map((file) => {
      const path = join(notesDir, file);
      const text = readFileSync(path, "utf8");
      const fm = readFrontMatter(text);
      const body = fm?.body ?? text;
      return {
        file,
        mtime: statSync(path).mtimeMs,
        playbook: stringField(fm, "playbook"),
        citations: body.split(/\r?\n/).filter((line) => footnoteDefinition.test(line)).length,
        openQuestions: sectionItems(body, "open questions"),
        contradictions: sectionItems(body, "contradictions"),
      };
    })
    // Oldest first, so the newest note for a Playbook wins.
    .sort((a, b) => a.mtime - b.mtime || a.file.localeCompare(b.file));

  const matches = (ref: PlaybookRef, note: (typeof notes)[number]) =>
    note.playbook !== undefined
      ? normal(note.playbook) === normal(ref.name)
      : note.file.replace(/^\d{4}-\d{2}-\d{2}-/, "").replace(/\.md$/, "") === slug(ref.path);

  const chosen = playbooks.map((ref) => notes.filter((n) => matches(ref, n)).at(-1));
  const found = chosen.filter((n) => n !== undefined);
  const calcs = new Set(markdownFiles(join(dossierDir, "calcs")));

  return {
    playbooks: playbooks.map((ref, index) => {
      const note = chosen[index];
      return note === undefined
        ? { path: ref.path, citations: 0 }
        : {
            path: ref.path,
            notePath: `dossiers/${dossierId}/notes/${note.file}`,
            citations: note.citations,
            fresh: note.mtime >= since.getTime(),
          };
    }),
    collected: {
      notes: found.length,
      calcs: found.filter((n) => calcs.has(n.file)).length,
      citations: found.reduce((sum, n) => sum + n.citations, 0),
      openQuestions: found.reduce((sum, n) => sum + n.openQuestions, 0),
      contradictions: found.reduce((sum, n) => sum + n.contradictions, 0),
    },
  };
};
