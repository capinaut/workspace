import { ANALYST_NOTES, placeOf } from "@capinaut/contracts";
import { analystNoteTitle, isAnalystNoteFile } from "./analyst-notes.ts";
import { describeNote } from "./notes.ts";

// Notes and calcs are in a Dossier, or are the analyst's own at the top of the
// research folder, under `ANALYST_NOTES` in place of a Dossier's id. What
// differs between the two on disk, and how a note is called, is here.

export interface NoteHome {
  /** Where it is, from the research folder. */
  readonly directory: string;
  /** The kinds of files in it, each in a directory of that name. */
  readonly kinds: ReadonlyArray<string>;
  readonly isNoteFile: (name: string) => boolean;
  /** All of its text is the analyst's: files carry no analyst markers, and a session's write can't undo any of it. */
  readonly analystsOwn: boolean;
}

const analystNotes: NoteHome = { directory: "", kinds: ["notes"], isNoteFile: isAnalystNoteFile, analystsOwn: true };

export const noteHome = (dossierId: string): NoteHome =>
  dossierId === ANALYST_NOTES
    ? analystNotes
    : { directory: `dossiers/${dossierId}`, kinds: ["notes", "calcs"], isNoteFile: (name) => name.endsWith(".md"), analystsOwn: false };

/** What a note or calc file is called; an Analyst note may name a Dossier's file, by its path from the research folder. */
export const noteTitle = (dossierId: string, path: string, text: string): string =>
  dossierId === ANALYST_NOTES && placeOf(path).dossierId === ANALYST_NOTES ? analystNoteTitle(text) : describeNote(path, text).title;
