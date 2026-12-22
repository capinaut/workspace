import { FIELD_NOTE_TYPES, FIELD_NOTES, FieldNoteType } from "@capinaut/contracts";
import * as Schema from "effect/Schema";
import { readFrontMatter, stringField } from "./front-matter.ts";

// Field Notes on disk (docs/ui/slice-2.md#9-field-note-capture, FORMAT.md §2.3):
//
//   dossiers/MICB/field-notes/2026-12-21-call.md
//   ---
//   kind: field-note
//   company: MICB
//   date: 2026-12-21
//   type: call
//   source: typed
//   happened_at: 2026-12-21T09:30:00Z
//   ---
//
// `date` is the day on the analyst's calendar. `happened_at` is ours: the
// format's dates have no time, and it keeps keys it doesn't know. One that's
// never to be sent to the agent is in `field-notes/private/`; only the folder
// says so, so moving the file is all it takes.
//
// The Host knows a Field Note by one path, `field-notes/<file>.md`, wherever
// its file is: a move leaves its history, its URL and an open editor as they are.

const PRIVATE = `${FIELD_NOTES}private/`;

// Every way their paths are told is here: a file's, from its Dossier's folder;
// from the research folder, as sessions and searches name them; and in code.
const FIELD_NOTE_FILE = /^field-notes\/(?:private\/)?[^/\\]+\.md$/;
const IN_FIELD_NOTES = /^dossiers\/[^/]+\/field-notes(\/|$)/;
const IN_PRIVATE = /^dossiers\/[^/]+\/field-notes\/private(\/|$)/i;
/** `field-notes/private`, and as code joins it: `"field-notes", "private"`. */
const NAMES_PRIVATE = /field-notes(?:["'\s]*[/,+]["'\s./]*)+private\b/i;

/** Whether a file, from its Dossier's folder, is a Field Note's. */
export const isFieldNoteFile = (file: string) => FIELD_NOTE_FILE.test(file);
export const isPrivateFile = (file: string) => file.startsWith(PRIVATE);

/** The folders a Field Note's file can be in, from its Dossier's: any, and the private ones'. */
export const FIELD_NOTE_FOLDERS = [FIELD_NOTES.slice(0, -1), PRIVATE.slice(0, -1)] as const;

/** Whether a path from the research folder is a Dossier's `field-notes/` or in it, and whether it's the private folder or in that. */
export const inFieldNotes = (researchPath: string) => IN_FIELD_NOTES.test(researchPath);
export const inPrivateFieldNotes = (researchPath: string) => IN_PRIVATE.test(researchPath);
/** Whether code or a command's text names private Field Notes; `!glob`s, which leave them out, don't. */
export const namesPrivate = (text: string): boolean => NAMES_PRIVATE.test(text.replace(/![^\s'"]*/g, ""));
/** The `field-notes/` folder over a private one's file; for a file elsewhere (a link to one), its own. */
export const fieldNotesOver = (file: string) => {
  const at = file.lastIndexOf(`/${PRIVATE}`);
  return file.slice(0, at < 0 ? file.lastIndexOf("/") : at + FIELD_NOTES.length);
};
/** Every Dossier's private ones, as the harness's own rules for its tools take it. */
export const PRIVATE_FIELD_NOTES_GLOB = `./dossiers/*/${PRIVATE}**`;

const nameOf = (file: string) => file.slice(file.lastIndexOf("/") + 1);

/** The path a Field Note's file gives it. */
export const fieldNotePathOf = (file: string) => `${FIELD_NOTES}${nameOf(file)}`;
/** Where a Field Note's file goes, private or not. */
export const fieldNoteFileOf = (path: string, isPrivate: boolean) => `${isPrivate ? PRIVATE : FIELD_NOTES}${nameOf(path)}`;

/** `field-notes/x.md` → `field-notes/x-2.md`, for the `n`th try at a free name. */
export const numbered = (path: string, n: number) => (n === 1 ? path : path.replace(/\.md$/, `-${n}.md`));

/** A new Field Note's path: the day and the kind, so its name says nothing the analyst wrote. */
export const newFieldNotePath = (date: string, type: FieldNoteType) => `${FIELD_NOTES}${date}-${type}.md`;

export const newFieldNoteText = (
  dossierId: string,
  { date, happenedAt, type, text }: { readonly date: string; readonly happenedAt?: string | undefined; readonly type: FieldNoteType; readonly text: string },
): string =>
  [
    "---",
    "kind: field-note",
    `company: ${dossierId}`,
    `date: ${date}`,
    `type: ${type}`,
    "source: typed",
    // Whole seconds, as the format writes times.
    ...(happenedAt === undefined ? [] : [`happened_at: ${happenedAt.replace(/\.\d+Z$/, "Z")}`]),
    "---",
    "",
    `${text.trimEnd()}\n`,
  ].join("\n");

const isType = Schema.is(FieldNoteType);

/** A day, as front matter should write it: in another editor it can say anything. */
const isDay = (value: string | undefined): value is string => value !== undefined && /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(Date.parse(value));
const dayInName = (path: string) => /^\d{4}-\d{2}-\d{2}(?=-)/.exec(nameOf(path))?.[0];

/** What a Field Note's front matter says of it; without a date there, its file's name can say (FORMAT.md §2.3). */
export const aboutFieldNote = (path: string, text: string): { readonly date?: string; readonly happenedAt?: string; readonly type?: FieldNoteType } => {
  const fm = readFrontMatter(text);
  const date = [stringField(fm, "date"), dayInName(path)].find(isDay);
  const happenedAt = stringField(fm, "happened_at");
  const type = stringField(fm, "type");
  return {
    ...(date ? { date } : {}),
    ...(happenedAt && !Number.isNaN(Date.parse(happenedAt)) ? { happenedAt } : {}),
    ...(isType(type) ? { type } : {}),
  };
};

/**
 * What a footnote says of a Field Note: its kind and day, and when it last changed. None of the analyst's
 * words, which sessions would read there after the note is made private. `changed`: the day, as the Host knows it.
 */
export const fieldNoteFootnote = (path: string, text: string, changed: string | undefined): Array<[key: string, value: string]> => {
  const { type, date } = aboutFieldNote(path, text);
  const updated = [stringField(readFrontMatter(text), "updated"), changed].find(isDay);
  const kind = type === undefined || type === "other" ? "Field Note" : FIELD_NOTE_TYPES[type];
  return [["title", date === undefined ? kind : `${kind}, ${date}`], ...(updated ? [["updated", updated] as [string, string]] : []), ["origin", "as_filed"]];
};

const OWN_TITLE = new RegExp(`^(?:Field Note|${Object.values(FIELD_NOTE_TYPES).join("|")})(?:, \\d{4}-\\d{2}-\\d{2})?$`);

/** Whether a footnote that names a Field Note says more than `fieldNoteFootnote` does: it may hold the note's words. */
export const keepsWords = (fields: Readonly<Record<string, string>>): boolean =>
  Object.entries(fields).some(([key, value]) => {
    if (key === "note") return false;
    if (key === "title") return !OWN_TITLE.test(value);
    return key === "updated" ? !isDay(value) : key !== "origin" || value !== "as_filed";
  });
