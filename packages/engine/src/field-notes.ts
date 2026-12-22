import { FIELD_NOTES, FieldNoteType } from "@capinaut/contracts";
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

const FIELD_NOTE_FILE = /^field-notes\/(?:private\/)?[^/\\]+\.md$/;

/** Whether a file, from its Dossier's folder, is a Field Note's. */
export const isFieldNoteFile = (file: string) => FIELD_NOTE_FILE.test(file);
export const isPrivateFile = (file: string) => file.startsWith(PRIVATE);

/** The folders a Field Note's file can be in, from its Dossier's. */
export const FIELD_NOTE_FOLDERS = [FIELD_NOTES.slice(0, -1), PRIVATE.slice(0, -1)] as const;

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

/** What a Field Note's front matter says of it; without a date there, its file's name can say (FORMAT.md §2.3). */
export const aboutFieldNote = (path: string, text: string): { readonly date?: string; readonly happenedAt?: string; readonly type?: FieldNoteType } => {
  const fm = readFrontMatter(text);
  const date = stringField(fm, "date") ?? /^\d{4}-\d{2}-\d{2}(?=-)/.exec(nameOf(path))?.[0];
  const happenedAt = stringField(fm, "happened_at");
  const type = stringField(fm, "type");
  return {
    ...(date ? { date } : {}),
    ...(happenedAt && !Number.isNaN(Date.parse(happenedAt)) ? { happenedAt } : {}),
    ...(isType(type) ? { type } : {}),
  };
};
