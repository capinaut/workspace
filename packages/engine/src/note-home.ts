import { ANALYST_NOTES, isMandatePath, placeOf } from "@capinaut/contracts";
import { isAnalystNoteFile, ownNoteTitle } from "./analyst-notes.ts";
import { FIELD_NOTE_FOLDERS, fieldNoteFileOf, fieldNotePathOf, isFieldNoteFile, isPrivateFile } from "./field-notes.ts";
import { mandateName } from "./mandates.ts";
import { describeNote } from "./notes.ts";
import { isAnalystOnly, isSignedOrDraft } from "./session-kinds.ts";
import type { Store } from "./store.ts";

// Notes, calcs and proposals are in a Dossier, or are the analyst's own (their
// notes and Mandates) at the top of the research folder, under `ANALYST_NOTES` in place of a Dossier's id. What
// differs between the two on disk, and how a note is called, is here.

export interface NoteHome {
  /** Where it is, from the research folder. */
  readonly directory: string;
  /** The folders its files are in, from there. */
  readonly folders: ReadonlyArray<string>;
  /** Whether a file directly there, in none of them, is one of its own. */
  readonly isOwnFile: (name: string) => boolean;
  readonly isNoteFile: (name: string) => boolean;
  /** Files whose text is all the analyst's: they carry no analyst markers, and a session's write can't undo any of it. */
  readonly analystsOwn: (path: string) => boolean;
}

const analystNotes: NoteHome = { directory: "", folders: ["notes", "mandates"], isOwnFile: () => false, isNoteFile: isAnalystNoteFile, analystsOwn: () => true };

export const noteHome = (dossierId: string): NoteHome =>
  dossierId === ANALYST_NOTES
    ? analystNotes
    : {
        directory: `dossiers/${dossierId}`,
        folders: ["notes", "calcs", "proposals", "drafts", "history", "decisions", ...FIELD_NOTE_FOLDERS],
        isOwnFile: (name) => name.endsWith(".md") && isSignedOrDraft(name),
        isNoteFile: (name) => name.endsWith(".md"),
        analystsOwn: isAnalystOnly,
      };

/**
 * The note a `note=` footnote names, by its path from the research folder. A Field Note's file can have
 * moved since it was cited (made private, or no longer): it's the note that was there. Undefined when more
 * than one was, by someone's own file taking the name: which of them was meant can't be told.
 */
export const noteNamed = (store: Store, researchPath: string): { readonly dossierId: string; readonly path: string } | undefined => {
  const { dossierId, path } = placeOf(researchPath);
  if (dossierId === ANALYST_NOTES || !isFieldNoteFile(path)) return { dossierId, path };
  for (const place of [path, fieldNoteFileOf(path, !isPrivateFile(path))]) {
    const [note, ...others] = store.pathsEverAt(dossierId, place);
    if (note !== undefined) return others.length > 0 ? undefined : { dossierId, path: note };
  }
  return { dossierId, path: fieldNotePathOf(path) };
};

/** What a note or calc file is called: the analyst's own by what they wrote. An Analyst note may name a Dossier's file, by its path from the research folder. */
export const noteTitle = (dossierId: string, path: string, text: string): string => {
  const place = dossierId === ANALYST_NOTES ? placeOf(path) : { dossierId, path };
  if (place.dossierId === ANALYST_NOTES && isMandatePath(place.path)) return mandateName(place.path, text);
  return noteHome(place.dossierId).analystsOwn(place.path) && !isSignedOrDraft(place.path) ? ownNoteTitle(text) : describeNote(path, text).title;
};
