import * as Schema from "effect/Schema";
import { commandPayload } from "./command.ts";
import { ANALYST_NOTES, AnalystNoteSummary } from "./analyst-notes.ts";
import { FieldNoteSummary } from "./field-notes.ts";
import { EvidenceGroup } from "./note.ts";
import { Resume, subscriptionEvent } from "./subscription.ts";
import { MandateThesis } from "./thesis.ts";

/**
 * A Dossier's id is its folder name in the research folder: the primary
 * ticker in capitals (`MICB`), with the MIC added when tickers clash
 * (`ABC-XWAR`). It never changes, even if the ticker does.
 */
export const DossierId = Schema.String.check(Schema.isPattern(/^[A-Z0-9][A-Z0-9._-]{0,39}$/));
export type DossierId = typeof DossierId.Type;

/** What a note is in: a Dossier, by its id, or the Analyst notes (`ANALYST_NOTES`). */
export const NoteHomeId = Schema.Union([DossierId, Schema.Literal(ANALYST_NOTES)]);
export type NoteHomeId = typeof NoteHomeId.Type;

/** One security on one exchange, with the gateway's (namespaced) listing id. */
export const Listing = Schema.Struct({
  listingId: Schema.String,
  mic: Schema.String,
  ticker: Schema.String,
  isin: Schema.optional(Schema.String),
  currency: Schema.optional(Schema.String),
});
export type Listing = typeof Listing.Type;

/** A company a Data Provider knows, as ⌘K shows it. */
export const CompanyMatch = Schema.Struct({
  /** The gateway's issuer id, `<provider>:<issuer_id>`. */
  issuerId: Schema.String,
  name: Schema.String,
  country: Schema.optional(Schema.String),
  provider: Schema.String,
  listings: Schema.Array(Listing),
  /** Set when a Dossier already exists for this company. */
  dossierId: Schema.optional(DossierId),
});
export type CompanyMatch = typeof CompanyMatch.Type;

export const ProviderProblem = Schema.Struct({ provider: Schema.String, message: Schema.String });
export type ProviderProblem = typeof ProviderProblem.Type;

export const FindCompanyResult = Schema.Struct({
  matches: Schema.Array(CompanyMatch),
  /** Providers that failed this time; the others' matches are still shown. */
  problems: Schema.Array(ProviderProblem),
});
export type FindCompanyResult = typeof FindCompanyResult.Type;

export const Price = Schema.Struct({
  /** A decimal as a string, as the provider sent it. */
  close: Schema.String,
  currency: Schema.optional(Schema.String),
  date: Schema.String,
  provider: Schema.String,
});
export type Price = typeof Price.Type;

export const CitationCounts = Schema.Struct({
  verified: Schema.Number,
  toCheck: Schema.Number,
  broken: Schema.Number,
});
export type CitationCounts = typeof CitationCounts.Type;

export const DossierView = Schema.Struct({
  id: DossierId,
  name: Schema.String,
  sector: Schema.optional(Schema.String),
  country: Schema.optional(Schema.String),
  primaryListing: Schema.optional(Listing),
  pinned: Schema.Boolean,
  /** The latest close, when the provider returns one. */
  price: Schema.NullOr(Price),
  citations: CitationCounts,
  /** Its Mandates, the primary one first, with the Thesis for each. */
  theses: Schema.Array(MandateThesis),
  /** The latest evidence note per Playbook, newest first. */
  evidence: Schema.Array(EvidenceGroup),
  /** The Analyst notes that name this company, newest first. */
  yourNotes: Schema.Array(AnalystNoteSummary),
  /** Its Field Notes, private ones too, the latest to happen first. */
  fieldNotes: Schema.Array(FieldNoteSummary),
  createdAt: Schema.String,
});
export type DossierView = typeof DossierView.Type;

export const PinnedDossier = Schema.Struct({
  dossierId: DossierId,
  name: Schema.String,
  ticker: Schema.optional(Schema.String),
});
export type PinnedDossier = typeof PinnedDossier.Type;

export const SidebarView = Schema.Struct({
  pinned: Schema.Array(PinnedDossier),
});
export type SidebarView = typeof SidebarView.Type;

export const SidebarEvent = subscriptionEvent(SidebarView);
export const DossierEvent = subscriptionEvent(DossierView);

// ---- Errors -------------------------------------------------------------

export class DataProvidersNotSetUp extends Schema.TaggedError<DataProvidersNotSetUp>()("DataProvidersNotSetUp", {
  /** Where the Host looked for the gateway configuration. */
  configPath: Schema.String,
}) {}

export class ProvidersFailed extends Schema.TaggedError<ProvidersFailed>()("ProvidersFailed", {
  problems: Schema.Array(ProviderProblem),
}) {}

export class DossierNotFound extends Schema.TaggedError<DossierNotFound>()("DossierNotFound", {
  dossierId: Schema.String,
}) {}

// ---- Payloads -----------------------------------------------------------

export const FindCompanyPayload = Schema.Struct({ query: Schema.String.check(Schema.isMinLength(1)) });

export const CreateDossierPayload = commandPayload({
  issuerId: Schema.String,
  /** The listing the analyst picked; the Host falls back to the first one. */
  listingId: Schema.optional(Schema.String),
});

export const SetPinnedPayload = commandPayload({ dossierId: DossierId, pinned: Schema.Boolean });

export const WatchDossierPayload = Schema.Struct({ dossierId: Schema.String, resume: Schema.optional(Resume) });
