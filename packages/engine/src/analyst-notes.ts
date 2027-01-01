import { ANALYST_NOTES, dossiersOfNote, isDraftPath, isMandatePath, isThesisPath, lineBreakOf, type NoteCompany, placeOf, type TextChange } from "@capinaut/contracts";
import { isFieldNoteFile, isPrivateFile } from "./field-notes.ts";
import { fieldChange, fieldRange, frontMatterEnd, LIST_ITEM, listField, listItem, readFrontMatter, stringField } from "./front-matter.ts";
import type { Store } from "./store.ts";

// Analyst notes on disk (docs/ui/slice-2.md#8-analyst-notes): plain Markdown in
// the research folder's top-level `notes/`. FORMAT.md §5 says who writes them
// (the analyst, never the agent) and leaves their front matter and names open:
//
//   notes/2026-12-21-duh.md
//   ---
//   kind: analyst-note
//   companies:
//     - DUH
//   date: 2026-12-21
//   written_by: analyst
//   ---
//
// A note written in another editor may have none of it: then it names no company.

/** The installer's own file about the folder isn't a note, nor is a hidden file (an editor's own). */
export const isAnalystNoteFile = (name: string) => name.endsWith(".md") && !name.startsWith(".") && name.toLowerCase() !== "readme.md";

const ANALYST_NOTE = /^notes\/[^/\\]+\.md$/;
const isDossierFile = (path: string) => /^(notes|calcs|proposals)\/[^/\\]+\.md$/.test(path) || isThesisPath(path) || isDraftPath(path) || (isFieldNoteFile(path) && !isPrivateFile(path));

/** Whether a path names an Analyst note's file (not one of a Dossier's). */
export const isAnalystNote = (dossierId: string, path: string) => dossierId === ANALYST_NOTES && ANALYST_NOTE.test(path);
/** Whether a path is a file of the analyst's own at the top of the research folder: an Analyst note, or a Mandate. */
export const isAnalystsFile = (dossierId: string, path: string) => isAnalystNote(dossierId, path) || (dossierId === ANALYST_NOTES && isMandatePath(path));

/**
 * What a Client may name in a Dossier, or under `ANALYST_NOTES`: its signed Thesis, a draft of one, or a note, calc
 * file, proposal or Field Note directly in its folder (a private one by the same path). From the Analyst notes, a Mandate, or a
 * Dossier's file by its path from the research folder, too. The store then holds it or not:
 * no path from a Client reaches the disk.
 */
export const isReadablePath = (dossierId: string, path: string): boolean => {
  if (dossierId !== ANALYST_NOTES) return isDossierFile(path);
  const place = placeOf(path);
  return place.dossierId === ANALYST_NOTES ? isAnalystsFile(dossierId, path) : isDossierFile(place.path);
};

/** Whether a path, from a Dossier's folder or the research folder, is a calc file. */
export const isCalcFile = (path: string) => placeOf(path).path.startsWith("calcs/");

/** The Dossier ids a note's front matter names, each once: a list, `[DUH, MICB]` or a single one. */
export const companiesIn = (text: string): ReadonlyArray<string> => {
  const fm = readFrontMatter(text);
  const single = stringField(fm, "companies");
  // `[DUH, MICB]`; one that never closes names none.
  const inline = single?.startsWith("[") ? (/^\[(.*)\]$/.exec(single)?.[1] ?? "") : undefined;
  const named = inline !== undefined ? inline.split(",").map((id) => id.trim().replace(/^(["'])(.*)\1$/, "$2")) : single !== undefined ? [single] : listField(fm, "companies");
  return [...new Set(named.filter((id) => id !== ""))];
};

const companiesLines = (ids: ReadonlyArray<string>, eol: string) =>
  ids.length === 0 ? "companies: []" : ["companies:", ...ids.map((id) => `  - ${id}`)].join(eol);

/**
 * The change that makes a note name these companies. The rest of its front matter stays as written,
 * and so do the comments in the list and the items of companies that stay.
 */
export const companiesChange = (text: string, ids: ReadonlyArray<string>): TextChange => {
  const eol = lineBreakOf(text);
  const range = fieldRange(text, "companies");
  if (range === undefined) {
    const added = fieldChange(text, "companies", "");
    return { ...added, insert: added.insert.replace("companies: ", companiesLines(ids, eol)) };
  }
  const [first, ...rest] = text.slice(range.from, range.to).split(/\r?\n/) as [string, ...Array<string>];
  const left = new Set(ids);
  // `delete`: a company listed twice stays once.
  const kept = rest.filter((line) => /^\s*#/.test(line) || (LIST_ITEM.test(line) && left.delete(listItem(line)!)));
  const indent = /^\s*/.exec(rest.find((line) => LIST_ITEM.test(line)) ?? "  ")![0];
  const key = ids.length === 0 ? "companies: []" : /^companies:\s*(?:#.*)?$/.test(first) ? first : "companies:";
  return { ...range, insert: [key, ...kept, ...[...left].map((id) => `${indent}- ${id}`)].join(eol) };
};

/** `current` with what a Client did to `base` (added, took out) done to it: another Client's changes since stay. */
export const mergeCompanies = (base: ReadonlyArray<string>, wanted: ReadonlyArray<string>, current: ReadonlyArray<string>): ReadonlyArray<string> => [
  ...new Set([...current.filter((id) => wanted.includes(id) || !base.includes(id)), ...wanted.filter((id) => !base.includes(id))]),
];

/** The companies an Analyst note names. One without a Dossier here is named by its id. */
export const companiesOf = (store: Store, text: string): Array<NoteCompany> =>
  companiesIn(text).map((dossierId) => {
    const name = store.dossier(dossierId)?.name;
    return name === undefined ? { dossierId, name: dossierId, noDossier: true } : { dossierId, name };
  });

/** The Dossiers a note is about (`dossiersOfNote`): its own, or those an Analyst note names that are here. */
export const dossiersOf = (store: Store, note: { readonly dossierId: string; readonly path: string }): ReadonlyArray<string> =>
  dossiersOfNote({ dossierId: note.dossierId, companies: note.dossierId === ANALYST_NOTES ? companiesOf(store, store.fileText(note.dossierId, note.path) ?? "") : [] });

/** What a new note's file holds. */
export const newNoteText = (companies: ReadonlyArray<string>, date: string, body: string): string =>
  `${["---", "kind: analyst-note", companiesLines(companies, "\n"), `date: ${date}`, "written_by: analyst", "---"].join("\n")}\n\n${body}`;

/** A new note's file, the `n`th try: the day and the companies it's about, `notes/2026-12-21-duh-2.md`. It never changes, as citations name it. */
export const newNotePath = (companies: ReadonlyArray<string>, date: string, n: number): string => {
  const slug = companies.slice(0, 3).join("-").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "") || "note";
  return `notes/${date}-${slug}${n === 1 ? "" : `-${n}`}.md`;
};

const TITLE_LENGTH = 80;

/** An Analyst note's or Field Note's title: its first heading, else its first line in plain words. The file's name says nothing the analyst wrote. */
export const ownNoteTitle = (text: string): string => {
  const own = stringField(readFrontMatter(text), "title");
  if (own !== undefined) return own;
  const body = text.slice(frontMatterEnd(text));
  const heading = /^#\s+(.+?)\s*#*\s*$/m.exec(body)?.[1];
  const line =
    heading ??
    body
      .split(/\r?\n/)
      .filter((l) => !/^\[\^[^\]]+\]:/.test(l))
      .map((l) => l.replace(/^\s*(?:>\s*|#{1,6}\s+|[-*+]\s+|\d+[.)]\s+)+/, ""))
      .find((l) => /[\p{L}\p{N}]/u.test(l));
  if (line === undefined) return "Untitled note";
  const plain = line.replace(/\[\^[^\]]+\]/g, "").replace(/\[([^\]]+)\]\([^)]*\)/g, "$1").replace(/[*_`]{1,3}(?=\S)|(?<=\S)[*_`]{1,3}/g, "").trim();
  return plain.length <= TITLE_LENGTH ? plain : `${plain.slice(0, TITLE_LENGTH).replace(/\s+\S*$/, "")}…`;
};
