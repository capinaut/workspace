import * as Schema from "effect/Schema";
import { NoteView, TextRange } from "./note.ts";
import { Resume, subscriptionEvent } from "./subscription.ts";

/**
 * A Dossier's signed Thesis (GLOSSARY: Thesis; Harness Pack FORMAT.md §3.1): a
 * file of the Dossier's whose front matter holds the structured fields and
 * whose body is the prose. Both are read on the Host; what can't be read is
 * said (`problems`), never left out.
 */

/** The signed Thesis's file, from the Dossier's folder. */
export const THESIS_PATH = "thesis.md";
export const isThesisPath = (path: string): boolean => path === THESIS_PATH;

/** From the strongest yes to the strongest no. */
export const Verdict = Schema.Literals(["strong-buy", "buy", "accumulate", "hold", "trim", "sell", "avoid"]);
export type Verdict = typeof Verdict.Type;
export const Conviction = Schema.Literals(["low", "medium", "high"]);
export type Conviction = typeof Conviction.Type;
export const KillStatus = Schema.Literals(["clear", "watch", "triggered"]);
export type KillStatus = typeof KillStatus.Type;
export const QuestionStatus = Schema.Literals(["answered", "skipped", "open"]);
export type QuestionStatus = typeof QuestionStatus.Type;

/**
 * A field's text, and where it is in the file (UTF-16 offsets into `text`, `to` exclusive, without its
 * quotes). The two can read differently: YAML escapes a quote, and folds a text over several lines.
 */
export const FieldText = Schema.Struct({ text: Schema.String, ...TextRange.fields });
export type FieldText = typeof FieldText.Type;

/** A footnote label in a field's `cites`. `at` is where it's written, and its marker's `MarkerHealth.at`. */
export const FieldCite = Schema.Struct({ label: Schema.String, at: Schema.Number });
export type FieldCite = typeof FieldCite.Type;

const cites = Schema.Array(FieldCite);

export const FairValue = Schema.Struct({
  low: Schema.optional(FieldText),
  high: Schema.optional(FieldText),
  currency: Schema.optional(Schema.String),
  /** What it's the value of, e.g. `share`. */
  per: Schema.optional(Schema.String),
});
export type FairValue = typeof FairValue.Type;

/** The price the Thesis was written at, not today's. */
export const ThesisPrice = Schema.Struct({
  value: FieldText,
  currency: Schema.optional(Schema.String),
  date: Schema.optional(Schema.String),
  cites,
});
export type ThesisPrice = typeof ThesisPrice.Type;

export const Valuation = Schema.Struct({
  method: Schema.optional(FieldText),
  /** Null when the Thesis says it has none, with the reason in the prose. */
  fairValue: Schema.optional(Schema.NullOr(FairValue)),
  price: Schema.optional(ThesisPrice),
  /** Of the method and the fair value. */
  cites,
});
export type Valuation = typeof Valuation.Type;

export const Pillar = Schema.Struct({ id: Schema.String, text: FieldText, cites });
export type Pillar = typeof Pillar.Type;
export const KillCriterion = Schema.Struct({ id: Schema.String, text: FieldText, status: Schema.optional(KillStatus), cites });
export type KillCriterion = typeof KillCriterion.Type;
/** `expected` is a date (`2027-02-11`), a month (`2027-04`) or words. */
export const Catalyst = Schema.Struct({ id: Schema.String, text: FieldText, expected: Schema.optional(Schema.String), cites });
export type Catalyst = typeof Catalyst.Type;
export const Objection = Schema.Struct({ text: FieldText, cites });
export type Objection = typeof Objection.Type;

/** What the agent asked while drafting, and the analyst's answer. */
export const ThesisQuestion = Schema.Struct({
  id: Schema.String,
  question: FieldText,
  /** What the agent took as the answer. */
  assumed: Schema.optional(FieldText),
  /** Another answer could change the verdict. */
  changesVerdict: Schema.Boolean,
  answer: Schema.optional(FieldText),
  status: Schema.optional(QuestionStatus),
  answeredAt: Schema.optional(Schema.String),
});
export type ThesisQuestion = typeof ThesisQuestion.Type;

/** The citations that had a problem when the Thesis was signed. */
export const CitationsAtSigning = Schema.Struct({
  broken: Schema.Number,
  toCheck: Schema.Number,
  /** The provider didn't answer. */
  unreachable: Schema.Number,
  /** No passage to compare: a dataset, a web page. */
  cannotCheck: Schema.Number,
});
export type CitationsAtSigning = typeof CitationsAtSigning.Type;

/** The Mandate a Thesis is judged against: its file, and its name (the file's, when it isn't in the research folder). */
export const MandateRef = Schema.Struct({ path: Schema.String, name: Schema.String });
export type MandateRef = typeof MandateRef.Type;

/** What of a Thesis file couldn't be read, or is missing, in plain words. */
export const ThesisProblem = Schema.Struct({
  /** The field it's in, e.g. `pillars`; none for the front matter as a whole. */
  field: Schema.optional(Schema.String),
  message: Schema.String,
});
export type ThesisProblem = typeof ThesisProblem.Type;

/** A field the format doesn't have, as written. */
export const OtherField = Schema.Struct({ name: Schema.String, text: Schema.String });
export type OtherField = typeof OtherField.Type;

export const Thesis = Schema.Struct({
  /** Its front matter says `status: signed`. */
  signed: Schema.Boolean,
  version: Schema.optional(Schema.Number),
  signedAt: Schema.optional(Schema.String),
  citationsAtSigning: Schema.optional(CitationsAtSigning),
  mandate: Schema.optional(MandateRef),
  verdict: Schema.optional(Verdict),
  conviction: Schema.optional(Conviction),
  valuation: Schema.optional(Valuation),
  pillars: Schema.Array(Pillar),
  killCriteria: Schema.Array(KillCriterion),
  objection: Schema.optional(Objection),
  catalysts: Schema.Array(Catalyst),
  questions: Schema.Array(ThesisQuestion),
  problems: Schema.Array(ThesisProblem),
  other: Schema.Array(OtherField),
});
export type Thesis = typeof Thesis.Type;

const { dossierId, dossierName, path, title, writtenBy, writtenAt, updatedAt, citationCount, health, version, latestVersion, revision, text, bodyStart, authorship, citations, removed, removedBy, devices } =
  NoteView.fields;

/**
 * The Thesis's file, read as a note's is, with its fields. Its citations are the fields' as well as the prose's:
 * they're numbered in the order the page shows them, and a field's marker is at its label in `cites`.
 */
export const ThesisDocument = Schema.Struct({
  dossierId, dossierName, path, title, writtenBy, writtenAt, updatedAt, citationCount, health, version, latestVersion, revision, text, bodyStart,
  authorship, citations, removed, removedBy, devices,
  thesis: Thesis,
});
export type ThesisDocument = typeof ThesisDocument.Type;

/** A Dossier's Thesis tab. */
export const ThesisView = Schema.Struct({
  dossierId: Schema.String,
  /** None while the Dossier has no Thesis. */
  document: Schema.optional(ThesisDocument),
});
export type ThesisView = typeof ThesisView.Type;

export const ThesisEvent = subscriptionEvent(ThesisView);
export const WatchThesisPayload = Schema.Struct({ dossierId: Schema.String, resume: Schema.optional(Resume) });

/** The live Thesis as the Dossier's header and key facts show it. */
export const LiveThesisSummary = Schema.Struct({
  mandate: Schema.optional(MandateRef),
  verdict: Schema.optional(Verdict),
  conviction: Schema.optional(Conviction),
  /** As `Valuation.fairValue`. */
  fairValue: Schema.optional(Schema.NullOr(FairValue)),
  version: Schema.optional(Schema.Number),
  signedAt: Schema.optional(Schema.String),
});
export type LiveThesisSummary = typeof LiveThesisSummary.Type;
