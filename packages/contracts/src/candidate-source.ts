import * as Schema from "effect/Schema";
import { DocumentPage, TextOrigin } from "./citation-view.ts";
import { NoteHomeId } from "./dossier.ts";

/**
 * Navigate to source when the selection touches no citation
 * (docs/ui/notes-and-citations.md#navigate-to-source, step 3): the Dossier
 * Issuer's documents are searched, and each passage found is a **candidate
 * source**: found by search, not checked, never a citation.
 */

const Locator = Schema.Record(Schema.String, Schema.Union([Schema.String, Schema.Number]));

/** A document passage a search found for a claim, which no one has checked supports it. */
export const CandidateSource = Schema.Struct({
  provider: Schema.String,
  /** The gateway's document id, `<provider>:<id>`. */
  documentId: Schema.String,
  title: Schema.String,
  /** Where in the document the passage is, as the provider's search gave it. */
  locator: Locator,
  /** The locator for people: `p. 42`, `section “Risk”`. */
  where: Schema.String,
  /** The passage as the search returned it. */
  passage: Schema.String,
  language: Schema.optional(Schema.String),
  filedAt: Schema.optional(Schema.String),
  /** The provider's page for the document. */
  url: Schema.optional(Schema.String),
  /** The note already cites this document: such candidate sources are ranked first. */
  citedInNote: Schema.Boolean,
});
export type CandidateSource = typeof CandidateSource.Type;

/** A provider whose search failed; the other providers' candidate sources are still shown. */
export const SearchProblem = Schema.Struct({
  provider: Schema.String,
  message: Schema.String,
  /** It refused with `rate_limited`: when its credits reset (ISO date-time), when it says. */
  resetsAt: Schema.optional(Schema.String),
});
export type SearchProblem = typeof SearchProblem.Type;

export const CandidateSources = Schema.Struct({
  /** What was searched for: the selection as plain text. */
  query: Schema.String,
  /** Best first: in the documents the note cites, then the rest as the providers ranked them. */
  candidates: Schema.Array(CandidateSource),
  problems: Schema.Array(SearchProblem),
});
export type CandidateSources = typeof CandidateSources.Type;

export const SearchDocumentsPayload = Schema.Struct({
  /** The note's Dossier, or `ANALYST_NOTES` for an Analyst note: the companies it names are searched. */
  dossierId: NoteHomeId,
  /** The note the selection is in: the documents it cites are ranked first. */
  path: Schema.String,
  query: Schema.String.check(Schema.isMinLength(1)),
});
export type SearchDocumentsPayload = typeof SearchDocumentsPayload.Type;

/** An Analyst note that names no company with a Dossier on this Host: there are no documents to search. */
export class NoCompanyToSearch extends Schema.TaggedError<NoCompanyToSearch>()("NoCompanyToSearch", {
  path: Schema.String,
}) {}

/** Opens a provider document at a search passage, with no citation: a candidate source in the viewer. */
export const ReadPassagePayload = Schema.Struct({
  documentId: Schema.String,
  locator: Locator,
  /** The passage to highlight. */
  passage: Schema.String,
});
export type ReadPassagePayload = typeof ReadPassagePayload.Type;

export const PassageView = Schema.Union([
  Schema.TaggedStruct("Document", {
    provider: Schema.String,
    documentId: Schema.String,
    title: Schema.String,
    where: Schema.String,
    url: Schema.optional(Schema.String),
    language: Schema.optional(Schema.String),
    origin: Schema.optional(TextOrigin),
    translationOrigin: Schema.optional(TextOrigin),
    asOf: Schema.optional(Schema.String),
    /** The text at the passage's locator, the passage highlighted. */
    pages: Schema.Array(DocumentPage),
  }),
  /** A provider that can't be reached, doesn't know the document, or won't open it. */
  Schema.TaggedStruct("Unavailable", {
    documentId: Schema.String,
    reason: Schema.Literals(["unreachable", "refused", "notFound"]),
    message: Schema.String,
  }),
]);
export type PassageView = typeof PassageView.Type;
