import * as Schema from "effect/Schema";
import { CitePick } from "./cite-picker.ts";
import { commandPayload } from "./command.ts";
import { FoundSpot, NoteVersion } from "./note.ts";

/**
 * Fixing a flagged citation from the viewer's banner
 * (docs/ui/slice-2.md#5-fix-a-flagged-citation). The Client asks for a
 * preview (a read), shows the change, and sends the fix (a command) at the
 * version the preview showed. A fix re-anchors a source: it never changes a
 * number, and changes only the locator keys it replaces.
 */

/**
 * How to fix it. `UseSpot`: re-anchor to where the check found the figure
 * (`CitationHealth.found`). `Pick`: another source, from the cite picker.
 */
export const FixCitationHow = Schema.Union([Schema.TaggedStruct("UseSpot", {}), Schema.TaggedStruct("Pick", { pick: CitePick })]);
export type FixCitationHow = typeof FixCitationHow.Type;

/**
 * The flagged citation, as the viewer opened it: a footnote of a note, and
 * the marker by its key (`MarkerHealth.key`). For a calc mark the fix changes
 * the calc file's footnote its health comes from (`CitationHealth.source`).
 */
const fixTarget = {
  dossierId: Schema.String,
  /** The note opened in the viewer. */
  path: Schema.String,
  citationId: Schema.String,
  /** The marker opened; a footnote opened from Sources has none, and is judged as a whole. */
  marker: Schema.optional(Schema.String),
  how: FixCitationHow,
};

export const PreviewFixPayload = Schema.Struct(fixTarget);
export type PreviewFixPayload = typeof PreviewFixPayload.Type;

/** A calc a calc-file fix changes: one resting, directly or through other calcs, on the inputs that move. */
export const FixReachCalc = Schema.Struct({ id: Schema.String, what: Schema.String });
export type FixReachCalc = typeof FixReachCalc.Type;

/** A note citing those calcs, and how many of its marks do. */
export const FixReachNote = Schema.Struct({ path: Schema.String, title: Schema.String, marks: Schema.Number });
export type FixReachNote = typeof FixReachNote.Type;

/** What a fix in a calc file changes, shown before it's applied: "Fixing it changes 12 calcs in 1 note". */
export const FixReach = Schema.Struct({
  calcs: Schema.Array(FixReachCalc),
  notes: Schema.Array(FixReachNote),
});
export type FixReach = typeof FixReach.Type;

/** The markers (or a calc file's input rows) that fail at the old spot and move to a new footnote label. */
export const FixMoves = Schema.Struct({
  from: Schema.String,
  to: Schema.String,
  count: Schema.Number,
});
export type FixMoves = typeof FixMoves.Type;

/** The change a fix would make, before it's applied. */
export const CitationFixPreview = Schema.Struct({
  /** The file it changes: the note, or for a calc mark the calc file. */
  file: Schema.String,
  /** That file's version the change is computed at: the fix command's `base`. */
  base: NoteVersion,
  /** Footnote lines taken out, as written in the file. */
  removed: Schema.Array(Schema.String),
  /** Footnote lines put in, wrapped in analyst markers as the file on disk will have them. */
  added: Schema.Array(Schema.String),
  /** Set when some markers still verify at the old spot: only the failing ones move to a new label. */
  moves: Schema.optional(FixMoves),
  /** None still verify: the footnote itself is changed, and no marker moves. */
  inPlace: Schema.Boolean,
  /** Use this spot: where the fix re-anchors the source. */
  spot: Schema.optional(FoundSpot),
  /** A pick: what the markers now cite, as the picker names it. */
  picked: Schema.optional(Schema.String),
  /** For a fix in a calc file. */
  reach: Schema.optional(FixReach),
  /** The fix shown (its lines, moves and spot), as the fix command echoes it: one that would write anything else is `stale`. */
  fingerprint: Schema.String,
});
export type CitationFixPreview = typeof CitationFixPreview.Type;

/**
 * Applies the fix the preview showed (`CitationFixPreview.base` and
 * `.fingerprint`) as the analyst's change, to `file` as it is now: an edit
 * elsewhere since still lets it apply, a different fix doesn't.
 */
export const FixCitationPayload = commandPayload({ ...fixTarget, base: NoteVersion, fingerprint: Schema.String });
export type FixCitationPayload = typeof FixCitationPayload.Type;

/** The file the fix changed (the note, or a calc file) and its new version. */
export const FixCitationResult = Schema.Struct({ path: Schema.String, version: NoteVersion });
export type FixCitationResult = typeof FixCitationResult.Type;

/**
 * - `noSpot`: the check found no spot to use;
 * - `notRecorded`: the picked source isn't recorded (any more), or can't go in that file;
 * - `mismatch`: it doesn't match its calc, which only the analyst's own edit corrects;
 * - `notFlagged`: the citation isn't flagged (any more);
 * - `stale`: the citation, or what fixing it writes, changed since the preview: preview it again;
 * - `unknownVersion`: the file never had `base`;
 * - `removed`: the file was deleted on disk;
 * - `signed`: it was opened from a signed Thesis, which doesn't change: a fix goes in the next draft;
 * - `proposal`: it was opened from a proposal, which stays as the agent wrote it.
 */
export class CitationFixRefused extends Schema.TaggedError<CitationFixRefused>()("CitationFixRefused", {
  dossierId: Schema.String,
  path: Schema.String,
  citationId: Schema.String,
  reason: Schema.Literals(["noSpot", "notRecorded", "mismatch", "notFlagged", "stale", "unknownVersion", "removed", "signed", "proposal"]),
}) {}
