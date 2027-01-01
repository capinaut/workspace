import { isMandatePath } from "./mandate.ts";
import * as Schema from "effect/Schema";
import { CitePick } from "./cite-picker.ts";
import { commandPayload } from "./command.ts";
import { fieldNoteFields, FieldNoteType, HealthCounts, TextChange } from "./note.ts";
import { subscriptionEvent } from "./subscription.ts";

/**
 * Field Notes (docs/ui/slice-2.md#9-field-note-capture) are what the analyst
 * writes down from meetings, calls and channel checks, in a Dossier's
 * `field-notes/`. They open, change and go back through their history with the
 * same operations as the Dossier's other notes.
 *
 * A Field Note's path is always `field-notes/<file>.md`, also while it's
 * private ("never send to the agent") and its file is in
 * `field-notes/private/`: making it private moves the file, not the note.
 */
export const FIELD_NOTES = "field-notes/";

/** Whether a path in a Dossier is a Field Note's. */
export const isFieldNote = (path: string): boolean => path.startsWith(FIELD_NOTES);

/** Whether a path, in a Dossier or among the Analyst notes, is a note's, or a Mandate's: text the analyst can edit, not a calc file. */
export const isNotePath = (path: string): boolean => path.startsWith("notes/") || isFieldNote(path) || isMandatePath(path);

/** A Field Note as lists show it. */
export const FieldNoteSummary = Schema.Struct({
  dossierId: Schema.String,
  dossierName: Schema.String,
  /** From the Dossier's folder, `field-notes/<file>.md`. */
  path: Schema.String,
  title: Schema.String,
  ...fieldNoteFields,
  writtenAt: Schema.String,
  updatedAt: Schema.String,
  /** Its markers of provider citations and calcs: what `health` counts. */
  citationCount: Schema.Number,
  health: HealthCounts,
});
export type FieldNoteSummary = typeof FieldNoteSummary.Type;

/** What the order of the analyst's own notes goes by: an Analyst note has no `date`. */
export type HappenedNote = Pick<FieldNoteSummary, "path" | "writtenAt"> & Partial<Pick<FieldNoteSummary, "date" | "happenedAt">>;
/** The analyst's own notes by when they happened, the latest first; one that doesn't say, by when it was written. */
export const latestFirst = (a: HappenedNote, b: HappenedNote): number => {
  const day = (n: HappenedNote) => n.date ?? n.writtenAt.slice(0, 10);
  const time = (n: HappenedNote) => n.happenedAt ?? n.writtenAt;
  return day(b).localeCompare(day(a)) || time(b).localeCompare(time(a)) || b.path.localeCompare(a.path);
};

export const FieldNotesView = Schema.Struct({
  /** Every Dossier's Field Notes, the latest to happen first. */
  notes: Schema.Array(FieldNoteSummary),
  /** Those deleted: ⌘K still finds them, to restore. */
  deleted: Schema.Array(FieldNoteSummary),
});
export type FieldNotesView = typeof FieldNotesView.Type;

export const FieldNotesEvent = subscriptionEvent(FieldNotesView);

const Day = Schema.String.check(Schema.isPattern(/^\d{4}-(?:0[1-9]|1[0-2])-(?:0[1-9]|[12]\d|3[01])$/));
const UtcTime = Schema.String.check(Schema.isPattern(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z$/));

/**
 * A Field Note as it's captured. The Host names its file. A company with no
 * Dossier gets one first. Sent again with the same request id, it's the same
 * note, also after the Host restarts.
 */
export const CaptureFieldNotePayload = commandPayload({
  company: Schema.Union([
    Schema.Struct({ dossierId: Schema.String }),
    Schema.Struct({
      issuerId: Schema.String,
      /** As in `dossier.create`. */
      listingId: Schema.optional(Schema.String),
    }),
  ]),
  /** The day it happened on the analyst's calendar, which the Host's time zone needn't share. */
  date: Day,
  /** When it happened, UTC. */
  happenedAt: Schema.optional(UtcTime),
  type: FieldNoteType,
  /** The note, with the footnotes of what it cites; not blank. */
  text: Schema.String.check(Schema.isPattern(/\S/)),
  private: Schema.Boolean,
});
export type CaptureFieldNotePayload = typeof CaptureFieldNotePayload.Type;

export const CaptureFieldNoteResult = Schema.Struct({ dossierId: Schema.String, path: Schema.String });
export type CaptureFieldNoteResult = typeof CaptureFieldNoteResult.Type;

/** Makes a Field Note private or not, by moving its file. Refused (`NoteEditRefused`, `removed`) while it's deleted. */
export const SetPrivatePayload = commandPayload({ dossierId: Schema.String, path: Schema.String, private: Schema.Boolean });

/** Deletes a Field Note's file. Its history stays, and `note.restore` puts it back where it was. */
export const DeleteFieldNotePayload = commandPayload({ dossierId: Schema.String, path: Schema.String });

/**
 * What a pick writes in a Field Note that isn't saved yet: its footnote as a
 * change to `text`, and the label to cite it by. Nothing is changed on the
 * Host.
 */
export const DraftCitationPayload = Schema.Struct({
  /** The company's Dossier; `ANALYST_NOTES` for a company that has none. */
  dossierId: Schema.String,
  text: Schema.String,
  pick: CitePick,
});
export type DraftCitationPayload = typeof DraftCitationPayload.Type;

export const DraftCitation = Schema.Struct({
  label: Schema.String,
  /** Absent when an identical footnote is there. */
  change: Schema.optional(TextChange),
});
export type DraftCitation = typeof DraftCitation.Type;
