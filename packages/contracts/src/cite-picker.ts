import * as Schema from "effect/Schema";
import { commandPayload } from "./command.ts";
import { FoundSpot, NoteVersion } from "./note.ts";

/**
 * The cite picker (docs/ui/slice-2.md#6-the-cite-picker): it offers only
 * what's recorded, sources already in the Dossier, calcs, notes (Analyst notes
 * and Field Notes) and the optional My own statement, ranked by a figure.
 * Nobody types a source in: a pick names something recorded, and the Host
 * writes its source block.
 */

/**
 * What the analyst picked:
 * - `Source`: a source block recorded in one of the Dossier's notes or calc
 *   files, copied without its quote; `spot` when the figure is elsewhere in its document;
 * - `Calc`: a row of one of the Dossier's calc files;
 * - `Note`: an Analyst note or a Field Note;
 * - `OwnStatement`: an `analyst=` source with the analyst's name and the date.
 */
export const CitePick = Schema.Union([
  Schema.TaggedStruct("Source", {
    /** The note or calc file it's recorded in, from the Dossier's folder (`notes/…`, `calcs/…`). */
    path: Schema.String,
    citationId: Schema.String,
    spot: Schema.optional(FoundSpot),
  }),
  Schema.TaggedStruct("Calc", {
    /** The calc file, from the Dossier's folder (`calcs/…`). */
    path: Schema.String,
    id: Schema.String,
  }),
  Schema.TaggedStruct("Note", {
    /** From the research folder, not the Dossier's: `notes/…`, or `dossiers/<id>/field-notes/…`. */
    researchPath: Schema.String,
  }),
  Schema.TaggedStruct("OwnStatement", {}),
]);
export type CitePick = typeof CitePick.Type;

/**
 * Who asks, and for which figure: the one before the cursor in the editor
 * (`before`, the text before it in its sentence, after any citation already
 * there; the figure is the last one in it),
 * or a flagged citation being fixed (`fixing`, whose failing figures the Host
 * knows).
 */
export const CiteCandidatesPayload = Schema.Struct({
  dossierId: Schema.String,
  /** The note the citation goes into. */
  path: Schema.String,
  before: Schema.optional(Schema.String),
  fixing: Schema.optional(Schema.Struct({ citationId: Schema.String, marker: Schema.optional(Schema.String) })),
});
export type CiteCandidatesPayload = typeof CiteCandidatesPayload.Type;

export const CiteCandidate = Schema.Struct({
  pick: CitePick,
  group: Schema.Literals(["source", "calc", "note"]),
  /** What it is: a document's title, a calc's what, a note's title. */
  title: Schema.String,
  /** Where: the locator and the file it's recorded in, the calc row and value, the note's path. */
  detail: Schema.String,
  /** Which of the figures the candidates are ranked by it shows ("contains 617,636"). */
  contains: Schema.Array(Schema.String),
  /** Its citation health is verified where it's recorded. */
  verified: Schema.Boolean,
});
export type CiteCandidate = typeof CiteCandidate.Type;

export const CiteCandidates = Schema.Struct({
  /** The figures they're ranked by; none ranks the rest only. */
  figures: Schema.Array(Schema.String),
  /** Those that contain a figure first, then the rest, verified first. */
  candidates: Schema.Array(CiteCandidate),
  /** What My own statement writes: `analyst=<name>; as_of=<date>`. */
  ownStatement: Schema.Struct({ analyst: Schema.String, asOf: Schema.String }),
});
export type CiteCandidates = typeof CiteCandidates.Type;

/**
 * Adds a footnote to a note holding the picked source block (or naming the
 * picked calc or note), by the naming rules: the next label of its kind, a
 * calc row's id, an identical one reused. The Client puts the citation
 * `[^label]` at its cursor.
 */
export const AddCitationPayload = commandPayload({ dossierId: Schema.String, path: Schema.String, pick: CitePick });
export type AddCitationPayload = typeof AddCitationPayload.Type;

/** The label to cite it by, and the note's version once its footnote is in (unchanged when an identical one was reused). */
export const AddCitationResult = Schema.Struct({ label: Schema.String, version: NoteVersion });
export type AddCitationResult = typeof AddCitationResult.Type;

/**
 * - `notRecorded`: the pick names nothing recorded (any more);
 * - `notEditable`: the file isn't a note the analyst edits;
 * - `removed`: the note was deleted on disk.
 */
export class AddCitationRefused extends Schema.TaggedError<AddCitationRefused>()("AddCitationRefused", {
  dossierId: Schema.String,
  path: Schema.String,
  reason: Schema.Literals(["notRecorded", "notEditable", "removed"]),
}) {}
