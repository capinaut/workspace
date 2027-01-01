import { isThesisPath, type AddCitationRefused, type AnalystNotesView, type AnalystNoteSummary, type AnalystTextKept, type NoteView } from "@capinaut/contracts";
import { addCitationProblem } from "./cite-picker.ts";

// Analyst notes on a Client (docs/ui/slice-2.md#8-analyst-notes-and-the-librarys-notes-list):
// what ⌘K finds, and what a deletion or a refusal says.

export interface FoundAnalystNote {
  readonly note: AnalystNoteSummary;
  readonly deleted: boolean;
}

/** The notes with every word typed in what `named` gives of them: those there, then deleted ones. Nothing typed: those there, as listed. */
export const notesFound = <Note>(
  view: { readonly notes: ReadonlyArray<Note>; readonly deleted: ReadonlyArray<Note> } | undefined,
  query: string,
  named: (note: Note) => ReadonlyArray<string>,
): ReadonlyArray<{ readonly note: Note; readonly deleted: boolean }> => {
  if (view === undefined) return [];
  const words = query.toLowerCase().split(/\s+/).filter((w) => w !== "");
  const holds = (note: Note) => {
    const text = named(note).join("\n").toLowerCase();
    return words.every((w) => text.includes(w));
  };
  return [
    ...view.notes.filter(holds).map((note) => ({ note, deleted: false })),
    ...(words.length === 0 ? [] : view.deleted.filter(holds).map((note) => ({ note, deleted: true }))),
  ];
};

/** Analyst notes by their title, companies or file name. */
export const findAnalystNotes = (view: AnalystNotesView | undefined, query: string): ReadonlyArray<FoundAnalystNote> =>
  notesFound(view, query, (note) => [note.title, note.path, ...note.companies.flatMap((c) => [c.dossierId, c.name])]);

/** The red banner on a deleted note: who deleted it. */
export const removedHeading = (note: Pick<NoteView, "path" | "removedBy">): string => {
  const file = isThesisPath(note.path) ? "Thesis" : "note";
  return note.removedBy?._tag === "Analyst" ? `You deleted this ${file}` : `This ${file} was deleted on disk, outside Capinaut`;
};

/** Whose change it was goes by when it was made, so it can have been the analyst's own, and is told so. */
const undoneHeading = (path: string, savedAs: string | undefined): string => {
  const file = isThesisPath(path) ? "thesis.md" : "This note";
  return savedAs === undefined
    ? `${file} was deleted while a session that may not change it was running, so it was put back.`
    : `${file} was changed while a session that may not change it was running, so it was put back as it was. What was written is in ${savedAs}. If the change was yours, save it again once the session has finished.`;
};

/** The notice on a note about a session's write that touched the analyst's text, or wrote in an Analyst note. */
export const keptHeading = (kept: AnalystTextKept, path: string): string =>
  kept.undone !== undefined
    ? undoneHeading(path, kept.undone.savedAs)
    : kept.characters === 0 ? "A session wrote in this note, which is yours alone to write." : "A session tried to change your text; it was kept.";

/** ⌘K shows this many notes at first. */
const NOTES_SHOWN = 6;
/** The notes ⌘K lists, and how many more there are to show: none is left out without saying so. */
export const paletteNotes = <Found>(found: ReadonlyArray<Found>, all: boolean): { readonly shown: ReadonlyArray<Found>; readonly more: number } => {
  const shown = all ? found : found.slice(0, NOTES_SHOWN);
  return { shown, more: found.length - shown.length };
};

/** Why the Host didn't make, change or delete one of the analyst's own notes: an Analyst note or a Field Note. */
export const ownNoteProblem = (error: { readonly _tag: string; readonly reason?: string }): string => {
  switch (error._tag) {
    case "Disconnected":
      return "The Host isn’t connected.";
    case "DossierNotFound":
      return "That company has no Dossier on this Host.";
    case "NoteNotFound":
      return "The note isn’t on this Host any more.";
    case "NoteEditRefused":
      return error.reason === "removed" ? "The note was deleted. Restore the file first." : "The Host couldn’t change the note.";
    case "AddCitationRefused":
      return addCitationProblem({ _tag: "AddCitationRefused", reason: error.reason as AddCitationRefused["reason"] });
    default:
      return "The Host couldn’t do it.";
  }
};
