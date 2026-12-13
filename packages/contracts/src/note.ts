import * as Schema from "effect/Schema";
import { commandPayload } from "./command.ts";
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
 * What the Host found when it checked a citation (notes-and-citations.md#states).
 * `checking` until the first check is done. Citations of the analyst's own
 * notes and statements aren't checked and carry no health.
 */
export const CitationHealth = Schema.Struct({
  state: Schema.Literals(["checking", "verified", "toCheck", "broken", "couldntCheck"]),
  detail: Schema.optional(Schema.String),
  /** For "not at this locator": the page where the figure is. */
  suggestedPage: Schema.optional(Schema.Number),
  checkedAt: Schema.optional(Schema.String),
});
export type CitationHealth = typeof CitationHealth.Type;

/** A note's citations by health. Only provider citations and calcs count. */
export const HealthCounts = Schema.Struct({
  verified: Schema.Number,
  toCheck: Schema.Number,
  broken: Schema.Number,
  couldntCheck: Schema.Number,
  checking: Schema.Number,
});
export type HealthCounts = typeof HealthCounts.Type;

/**
 * A footnote's source block (format v0 §3): `key=value` pairs separated by
 * `; `. `provider` cites a document, `calc` a calculation, `note` and
 * `analyst` the analyst's own note or statement.
 */
export const Citation = Schema.Struct({
  /** The footnote label, e.g. `s1`. */
  id: Schema.String,
  /** The mark's number: the order of the first reference in the text; 0 when never referenced. */
  number: Schema.Number,
  kind: Schema.Literals(["provider", "calc", "note", "analyst", "other"]),
  fields: Schema.Record(Schema.String, Schema.String),
  /** The block as written. */
  text: Schema.String,
  health: Schema.optional(CitationHealth),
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
  health: HealthCounts,
});
export type NoteSummary = typeof NoteSummary.Type;

/** The latest evidence note for one Playbook, and the earlier runs it replaced. */
export const EvidenceGroup = Schema.Struct({
  playbook: Schema.String,
  latest: NoteSummary,
  earlier: Schema.Array(NoteSummary),
});
export type EvidenceGroup = typeof EvidenceGroup.Type;

/** A version of a note or calc file: its Automerge heads. */
export const NoteVersion = Schema.Array(Schema.String);
export type NoteVersion = typeof NoteVersion.Type;

export const NoteView = Schema.Struct({
  ...NoteSummary.fields,
  version: NoteVersion,
  /**
   * How many changes the file has had. It only grows, so a Client can tell
   * a view older than its last edit from a newer one.
   */
  revision: Schema.Number,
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

/** Replace `from`–`to` (UTF-16 offsets) with `insert`. */
export const TextChange = Schema.Struct({
  from: Schema.Number,
  to: Schema.Number,
  insert: Schema.String,
});
export type TextChange = typeof TextChange.Type;

/**
 * The analyst's edits to a note's body, made against the version the Client
 * last had: `changes` are sorted, don't overlap, and are offsets into the
 * text at `base`. The Host merges them with anything newer.
 */
export const EditNotePayload = commandPayload({
  dossierId: Schema.String,
  path: Schema.String,
  base: NoteVersion,
  changes: Schema.Array(TextChange),
});

/** `version` is `base` plus these changes; `revision` the file's revision right after them. */
export const EditNoteResult = Schema.Struct({
  version: NoteVersion,
  revision: Schema.Number,
});
export type EditNoteResult = typeof EditNoteResult.Type;

/**
 * - `notEditable`: only evidence notes (`notes/*.md`) are edited here, and only their body.
 * - `unknownVersion`: the note never had `base`.
 * - `badChanges`: the changes overlap, aren't sorted, or fall outside the body.
 */
export class NoteEditRefused extends Schema.TaggedError<NoteEditRefused>()("NoteEditRefused", {
  dossierId: Schema.String,
  path: Schema.String,
  reason: Schema.Literals(["notEditable", "unknownVersion", "badChanges"]),
}) {}
