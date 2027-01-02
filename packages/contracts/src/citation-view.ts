import * as Schema from "effect/Schema";
import { Citation } from "./note.ts";

/**
 * What the document viewer shows for one citation
 * (docs/ui/notes-and-citations.md#the-document-viewer). The Host reads the
 * cited spot from the Data Provider when asked; slice 1 keeps no copy of
 * document text, so a provider that can't be reached means nothing to show.
 */

/** How a text was produced (protocol §4 origin): `as_filed`, `extracted`, `computed` or `translated`. */
export const TextOrigin = Schema.Struct({
  kind: Schema.String,
  method: Schema.optional(Schema.String),
  fromLanguage: Schema.optional(Schema.String),
  toLanguage: Schema.optional(Schema.String),
});
export type TextOrigin = typeof TextOrigin.Type;

/** One page of provider text, with the strings to highlight as the text writes them. */
export const DocumentPage = Schema.Struct({
  /** Absent when the provider doesn't mark pages. */
  page: Schema.optional(Schema.Number),
  /** A read of pages `page` to `pageEnd` whose text has no page marks: the text is somewhere on them. */
  pageEnd: Schema.optional(Schema.Number),
  /** Without a page: where `text` starts, in characters from the start of the whole document, when the Host knows. */
  start: Schema.optional(Schema.Number),
  /**
   * Without a page or a start: the locator `text` was read at (a chunk, a
   * section). A passage cited from it says so (`CitedPassage.shownAt`), and
   * the Host finds where the text starts then.
   */
  at: Schema.optional(Schema.Record(Schema.String, Schema.Union([Schema.String, Schema.Number]))),
  text: Schema.String,
  highlights: Schema.Array(Schema.String),
  /** The provider's translation of this page, when it returns one. */
  translation: Schema.optional(Schema.String),
  translationHighlights: Schema.optional(Schema.Array(Schema.String)),
});
export type DocumentPage = typeof DocumentPage.Type;

/** A row a calc rests on: an input with its sources, or another calc row. */
export const CalcInput = Schema.Struct({
  id: Schema.String,
  kind: Schema.Literals(["input", "calc"]),
  label: Schema.String,
  /** The input's value, or the calc row's result. */
  value: Schema.String,
  unit: Schema.optional(Schema.String),
  period: Schema.optional(Schema.String),
  /** A calc row's formula. */
  formula: Schema.optional(Schema.String),
  /** An input's sources: footnote labels in the calc file, each opening in the viewer. */
  sources: Schema.Array(Schema.Struct({ id: Schema.String, title: Schema.String })),
  /** An input the analyst or agent stated, with no source to check. */
  assumption: Schema.Boolean,
});
export type CalcInput = typeof CalcInput.Type;

export const CalcView = Schema.Struct({
  /** The calc file, e.g. `calcs/2026-12-08-valuation.md`. */
  path: Schema.String,
  id: Schema.String,
  what: Schema.String,
  formula: Schema.String,
  result: Schema.String,
  unit: Schema.optional(Schema.String),
  inputs: Schema.Array(CalcInput),
  /** Read as it was when a Thesis was signed, and changed since: the calc file's version then (`HistoryVersion.id`). */
  version: Schema.optional(Schema.String),
});
export type CalcView = typeof CalcView.Type;

export const CitationView = Schema.Union([
  Schema.TaggedStruct("Document", {
    citation: Citation,
    provider: Schema.String,
    title: Schema.String,
    /** Where the citation points, for people: `p. 107`, `pp. 4–5`, `table “Debt”`. */
    where: Schema.String,
    /** The provider's page for the document. */
    url: Schema.optional(Schema.String),
    language: Schema.optional(Schema.String),
    origin: Schema.optional(TextOrigin),
    translationOrigin: Schema.optional(TextOrigin),
    asOf: Schema.optional(Schema.String),
    /** The text at the cited spot. */
    pages: Schema.Array(DocumentPage),
    /**
     * For a citation not at its locator: the found spot (`CitationHealth.found`,
     * a page or a character range) read from the provider, with the figure or
     * quote to highlight.
     */
    found: Schema.optional(DocumentPage),
  }),
  Schema.TaggedStruct("Calc", { citation: Citation, calc: CalcView }),
  /** Nothing to read: a dataset, a web page, or a provider that can't be reached, or won't open it (`refused`). */
  Schema.TaggedStruct("Unavailable", {
    citation: Citation,
    reason: Schema.Literals(["dataset", "web", "unreachable", "refused", "notFound"]),
    message: Schema.String,
    url: Schema.optional(Schema.String),
  }),
  /** The analyst's own note or statement: judgement, not a document. */
  Schema.TaggedStruct("Analyst", {
    citation: Citation,
    /** For a `note=` citation, the note it points to, by its path from the research folder (a Field Note's is the same while it's private). None when it can't be told. */
    notePath: Schema.optional(Schema.String),
    /** As `CalcView.version`, for the note. */
    version: Schema.optional(Schema.String),
  }),
]);
export type CitationView = typeof CitationView.Type;

export class CitationNotFound extends Schema.TaggedError<CitationNotFound>()("CitationNotFound", {
  dossierId: Schema.String,
  path: Schema.String,
  citationId: Schema.String,
}) {}

export const ReadCitationPayload = Schema.Struct({
  dossierId: Schema.String,
  /** The note or calc file whose footnote it is. */
  path: Schema.String,
  citationId: Schema.String,
  /**
   * The figure to highlight. A calc file's footnote is shared by many inputs,
   * so a calc input passes its value; otherwise the figures next to the mark.
   */
  figure: Schema.optional(Schema.String),
  /**
   * The marker opened, by its key (`MarkerHealth.key`), which edits elsewhere
   * in the file don't change. The view then carries that marker's own health,
   * figures and found spot; without it, the footnote's as a whole.
   */
  marker: Schema.optional(Schema.String),
  /** An earlier signed Thesis version, by its path (`isSignedVersionPath`): `path`, and what it cites, are read as they were when it was signed. */
  asSigned: Schema.optional(Schema.String),
});
