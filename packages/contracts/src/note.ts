import * as Schema from "effect/Schema";
import { Resume, subscriptionEvent } from "./subscription.ts";

/**
 * Files in a Dossier's research folder (notes and calcs) are kept on the Host
 * as operations: every change records who made it. What a harness writes is
 * attributed to its session; a change the Host didn't make (an editor, a
 * sync tool) is "on disk". Authorship in the reading view comes from this
 * record, never from markers in the file.
 */
export const NoteAuthor = Schema.Union([
  Schema.TaggedStruct("Agent", {
    harness: Schema.String,
    /** The Harness session that wrote it, when the Host knows which. */
    sessionId: Schema.optional(Schema.String),
  }),
  Schema.TaggedStruct("Analyst", { device: Schema.optional(Schema.String) }),
  Schema.TaggedStruct("Disk", {}),
]);
export type NoteAuthor = typeof NoteAuthor.Type;

/** A run of the note's text (UTF-16 offsets into `text`) and the change that wrote it. */
export const AuthorshipRange = Schema.Struct({
  from: Schema.Number,
  to: Schema.Number,
  author: NoteAuthor,
  at: Schema.String,
});
export type AuthorshipRange = typeof AuthorshipRange.Type;

/**
 * A footnote's source block (format v0 §3): `key=value` pairs separated by
 * `; `. `provider` cites a document, `calc` a calculation, `note` the
 * analyst's own note.
 */
export const Citation = Schema.Struct({
  /** The footnote label, e.g. `s1`. */
  id: Schema.String,
  /** The mark's number: the order of the first reference in the text; 0 when never referenced. */
  number: Schema.Number,
  kind: Schema.Literals(["provider", "calc", "note", "other"]),
  fields: Schema.Record(Schema.String, Schema.String),
  /** The block as written. */
  text: Schema.String,
});
export type Citation = typeof Citation.Type;

export const NoteStatus = Schema.Literals(["draft", "reviewed"]);
export type NoteStatus = typeof NoteStatus.Type;

/** A note as lists show it. `path` is relative to the Dossier's folder, e.g. `notes/2026-12-08-valuation.md`. */
export const NoteSummary = Schema.Struct({
  path: Schema.String,
  title: Schema.String,
  playbook: Schema.optional(Schema.String),
  status: NoteStatus,
  writtenBy: NoteAuthor,
  writtenAt: Schema.String,
  updatedAt: Schema.String,
  citationCount: Schema.Number,
});
export type NoteSummary = typeof NoteSummary.Type;

/** The latest evidence note for one Playbook, and the earlier runs it replaced. */
export const EvidenceGroup = Schema.Struct({
  playbook: Schema.String,
  latest: NoteSummary,
  earlier: Schema.Array(NoteSummary),
});
export type EvidenceGroup = typeof EvidenceGroup.Type;

export const NoteView = Schema.Struct({
  ...NoteSummary.fields,
  dossierId: Schema.String,
  dossierName: Schema.String,
  method: Schema.optional(Schema.String),
  /** The whole file, front matter included. */
  text: Schema.String,
  /** Where the body starts, after the front matter. */
  bodyStart: Schema.Number,
  authorship: Schema.Array(AuthorshipRange),
  citations: Schema.Array(Citation),
});
export type NoteView = typeof NoteView.Type;

export const NoteEvent = subscriptionEvent(NoteView);

export class NoteNotFound extends Schema.TaggedError<NoteNotFound>()("NoteNotFound", {
  dossierId: Schema.String,
  path: Schema.String,
}) {}

export const WatchNotePayload = Schema.Struct({
  dossierId: Schema.String,
  path: Schema.String,
  resume: Schema.optional(Resume),
});
