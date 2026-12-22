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
  /** The note the citation goes into; absent for a Field Note that isn't saved yet (`ANALYST_NOTES` in place of the id of a company with no Dossier). */
  path: Schema.optional(Schema.String),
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
 * Cite from a document (docs/ui/slice-2.md#7-cite-from-a-document): how many
 * characters a quoted passage holds at most. A starting value, to change if
 * it proves wrong (workspace#54 rule 15).
 */
export const QUOTE_LIMIT = 500;

/** A passage as it's quoted: the selection with its spacing and line breaks made one space. */
export const quoteOfSelection = (selection: string): string => selection.replace(/\s+/g, " ").trim();

/** How many characters a quote holds, as the analyst counts them (a letter with its accent is one). */
export const quoteLength = (quote: string): number => [...quote.normalize("NFC")].length;

/**
 * A passage selected in the document viewer's original column, in the
 * document a recorded source points to (`path`, `citationId`: the footnote the
 * viewer opened). The Host writes that source with its locator replaced by
 * where the passage is (`page`, the provider's page it was selected on, with
 * `page_end` when it runs onto the next; else the character offsets the Host
 * finds it at, from the start of the whole document) and the passage as `x_quote`.
 */
export const CitedPassage = Schema.TaggedStruct("Passage", {
  /** The note or calc file the opened source is recorded in, from the Dossier's folder. */
  path: Schema.String,
  citationId: Schema.String,
  /** In the document's original language, at most `QUOTE_LIMIT` characters. */
  quote: Schema.String,
  /** Absent when the document has no pages. */
  page: Schema.optional(Schema.Number),
  /** The last page, when the passage runs past `page`. */
  pageEnd: Schema.optional(Schema.Number),
  /**
   * In a document without pages: where the text the passage was selected in
   * starts (`DocumentPage.start`), and how many times the quote is in that
   * text before the selection. The Host cites the next one from there.
   */
  shownFrom: Schema.optional(Schema.Number),
  /** Instead of `shownFrom`, when the viewer didn't know it: the locator the text was read at (`DocumentPage.at`). */
  shownAt: Schema.optional(Schema.Record(Schema.String, Schema.Union([Schema.String, Schema.Number]))),
  occurrence: Schema.optional(Schema.Number),
});
export type CitedPassage = typeof CitedPassage.Type;

/** What Add citation adds: a source the cite picker offers, or a passage cited from a document. */
export const CitationPick = Schema.Union([CitePick, CitedPassage]);
export type CitationPick = typeof CitationPick.Type;

/**
 * Adds a footnote to a note holding the picked source block (or naming the
 * picked calc or note, or quoting a passage of a document), by the naming
 * rules: the next label of its kind, a calc row's id, an identical one
 * reused. The Client puts the citation `[^label]` at its cursor.
 */
export const AddCitationPayload = commandPayload({ dossierId: Schema.String, path: Schema.String, pick: CitationPick });
export type AddCitationPayload = typeof AddCitationPayload.Type;

/** The label to cite it by, and the note's version once its footnote is in (unchanged when an identical one was reused). */
export const AddCitationResult = Schema.Struct({ label: Schema.String, version: NoteVersion });
export type AddCitationResult = typeof AddCitationResult.Type;

/**
 * - `notRecorded`: the pick names nothing recorded (any more);
 * - `notEditable`: the file isn't a note the analyst edits;
 * - `removed`: the note was deleted on disk;
 * - `tooLong`: a passage over `QUOTE_LIMIT` characters;
 * - `notInDocument`: the passage isn't in the document where it was selected;
 * - `unreachable`: the Host couldn't read the document to find the passage;
 * - `repeated`: the passage is in the document more than once, and the Host can't tell which was selected.
 */
export class AddCitationRefused extends Schema.TaggedError<AddCitationRefused>()("AddCitationRefused", {
  dossierId: Schema.String,
  path: Schema.String,
  reason: Schema.Literals(["notRecorded", "notEditable", "removed", "tooLong", "notInDocument", "unreachable", "repeated"]),
}) {}
