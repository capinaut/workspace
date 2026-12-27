import * as Schema from "effect/Schema";
import { CitedPassage } from "./cite-picker.ts";
import { commandPayload } from "./command.ts";
import { HealthCounts, NoteCompany, NoteVersion } from "./note.ts";
import { subscriptionEvent } from "./subscription.ts";

/**
 * Analyst notes (docs/ui/slice-2.md#8-analyst-notes) are the analyst's own
 * notes, in the research folder's top-level `notes/`. They open, change and
 * go back through their history with the same operations as a Dossier's notes,
 * under this id in place of a Dossier's. A Dossier's id is in capitals, so
 * none can be the same.
 *
 * Paths under it start at the research folder: `notes/…` is an Analyst note,
 * and `dossiers/<id>/notes/…` (or `calcs/…`, `field-notes/…`) a Dossier's
 * file an Analyst note cites (read only from here).
 */
export const ANALYST_NOTES = "analyst-notes";

/** A Dossier's file as the Analyst notes' paths name it. */
export const researchPathOf = (dossierId: string, path: string): string =>
  dossierId === ANALYST_NOTES ? path : `dossiers/${dossierId}/${path}`;

/** The Dossier (or Analyst notes) a path from the research folder is in, and the path there. */
export const placeOf = (researchPath: string): { readonly dossierId: string; readonly path: string } => {
  const match = /^dossiers\/([^/]+)\/(.+)$/.exec(researchPath);
  return match === null ? { dossierId: ANALYST_NOTES, path: researchPath } : { dossierId: match[1]!, path: match[2]! };
};

/**
 * The calc a footnote cites, `calcs/x.md#c1`. A `calc=` path starts at its
 * Dossier's folder; an Analyst note is in none, so its footnotes name the
 * Dossier in `x_dossier` (FORMAT.md's extension keys), and the path given
 * here then starts at the research folder.
 */
export const calcRefOf = (get: (key: string) => string | undefined): string | undefined => {
  const calc = get("calc");
  const dossier = get("x_dossier");
  return calc === undefined || dossier === undefined ? calc : researchPathOf(dossier, calc);
};

/**
 * The Dossiers a note is about: its own; for an Analyst note, which is in
 * none, each company it names that has a Dossier on this Host, in the order
 * named. What a Side question is asked under, and whose documents Navigate to
 * source searches (docs/ui/notes-and-citations.md#selecting-text-in-a-note).
 */
export const dossiersOfNote = (note: { readonly dossierId: string; readonly companies?: ReadonlyArray<NoteCompany> | undefined }): ReadonlyArray<string> =>
  note.dossierId !== ANALYST_NOTES ? [note.dossierId] : (note.companies ?? []).filter((c) => c.noDossier !== true).map((c) => c.dossierId);

/** An Analyst note as lists show it. */
export const AnalystNoteSummary = Schema.Struct({
  /** From the research folder, `notes/<file>.md`. */
  path: Schema.String,
  title: Schema.String,
  /** The companies it names; none is allowed. */
  companies: Schema.Array(NoteCompany),
  writtenAt: Schema.String,
  updatedAt: Schema.String,
  /** Its markers of provider citations and calcs: what `health` counts. */
  citationCount: Schema.Number,
  health: HealthCounts,
});
export type AnalystNoteSummary = typeof AnalystNoteSummary.Type;

export const AnalystNotesView = Schema.Struct({
  /** Every Analyst note, newest first. */
  notes: Schema.Array(AnalystNoteSummary),
  /** Those deleted, newest first: ⌘K still finds them, to restore. */
  deleted: Schema.Array(AnalystNoteSummary),
  /** Every company with a Dossier, by name: what a note can name. */
  companies: Schema.Array(NoteCompany),
});
export type AnalystNotesView = typeof AnalystNotesView.Type;

export const AnalystNotesEvent = subscriptionEvent(AnalystNotesView);

/**
 * A new Analyst note. The Host names its file. With a `passage` (Cite this
 * passage's New Analyst note), the note starts by quoting and citing it.
 */
export const CreateAnalystNotePayload = commandPayload({
  /** Dossier ids. */
  companies: Schema.Array(Schema.String),
  passage: Schema.optional(
    Schema.Struct({
      ...CitedPassage.fields,
      /** The Dossier (or `ANALYST_NOTES`) the opened source's file is in. */
      dossierId: Schema.String,
    }),
  ),
});
export type CreateAnalystNotePayload = typeof CreateAnalystNotePayload.Type;

export const CreateAnalystNoteResult = Schema.Struct({ path: Schema.String });
export type CreateAnalystNoteResult = typeof CreateAnalystNoteResult.Type;

/**
 * The companies an Analyst note names, as the analyst's change to the version
 * at `base`: what they added or took out there is done to the note as it is
 * now, so another Client's changes since stay. Refused (`NoteEditRefused`) at
 * a version the note never had (`unknownVersion`), and when it's deleted.
 */
export const SetNoteCompaniesPayload = commandPayload({ path: Schema.String, base: NoteVersion, companies: Schema.Array(Schema.String) });

/** Deletes an Analyst note's file. Its history stays, and `note.restore` puts it back. */
export const DeleteAnalystNotePayload = commandPayload({ path: Schema.String });
