import type { AddCitationRefused, AnalystNotesView, AnalystNoteSummary, NoteView } from "@capinaut/contracts";
import { addCitationProblem } from "./cite-picker.ts";

// Analyst notes on a Client (docs/ui/slice-2.md#8-analyst-notes-and-the-librarys-notes-list):
// what ⌘K finds, and what a deletion or a refusal says.

export interface FoundAnalystNote {
  readonly note: AnalystNoteSummary;
  readonly deleted: boolean;
}

/** The notes with every word typed in their title, companies or file name: those there, then deleted ones. Nothing typed: the newest. */
export const findAnalystNotes = (view: AnalystNotesView | undefined, query: string): ReadonlyArray<FoundAnalystNote> => {
  if (view === undefined) return [];
  const words = query.toLowerCase().split(/\s+/).filter((w) => w !== "");
  const holds = (note: AnalystNoteSummary) => {
    const text = [note.title, note.path, ...note.companies.flatMap((c) => [c.dossierId, c.name])].join("\n").toLowerCase();
    return words.every((w) => text.includes(w));
  };
  return [
    ...view.notes.filter(holds).map((note) => ({ note, deleted: false })),
    ...(words.length === 0 ? [] : view.deleted.filter(holds).map((note) => ({ note, deleted: true }))),
  ];
};

/** The red banner on a deleted note: who deleted it. */
export const removedHeading = (note: Pick<NoteView, "removedBy">): string =>
  note.removedBy?._tag === "Analyst" ? "You deleted this note" : "This note was deleted on disk, outside Capinaut";

/** Why the Host didn't make, change or delete an Analyst note. */
export const analystNoteProblem = (error: { readonly _tag: string; readonly reason?: string }): string => {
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
