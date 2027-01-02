import * as Schema from "effect/Schema";
import { commandPayload } from "./command.ts";
import { isNotePath } from "./field-notes.ts";
import { MandateRef } from "./mandate.ts";
import { NoteAtVersion, NoteView, TextRange } from "./note.ts";
import { Resume, subscriptionEvent } from "./subscription.ts";

/**
 * A Dossier's signed Thesis (GLOSSARY: Thesis; Harness Pack FORMAT.md §3.1): a
 * file of the Dossier's whose front matter holds the structured fields and
 * whose body is the prose. Both are read on the Host; what can't be read is
 * said (`problems`), never left out.
 */

/** The primary Mandate's signed Thesis, from the Dossier's folder. */
export const THESIS_PATH = "thesis.md";
/** Another Mandate's, by the Mandate's file name without `.md`. */
export const mandateThesisPath = (slug: string): string => `thesis-${slug}.md`;
/** A signed Thesis's file, whichever Mandate it's for. */
export const isThesisPath = (path: string): boolean => /^thesis(-[^/\\]+)?\.md$/.test(path);
/** A file in the Dossier's `proposals/`, as the agent wrote it: a Thesis proposal opens as the signed Thesis does. */
export const isProposalPath = (path: string): boolean => /^proposals\/[^/\\]+\.md$/.test(path);

/** The analyst's draft of a Thesis, one for each Mandate: theirs to change until it's signed. */
export const isDraftPath = (path: string): boolean => /^drafts\/thesis-[^/\\]+\.md$/.test(path);
const SIGNED_VERSION = /^history\/(thesis(?:-[^/\\]+)?)-v(\d+)\.md$/;
/** An earlier signed version's file, unchanged since the next was signed: `history/thesis-v1.md` of `thesis.md`. */
export const signedVersionPath = (thesisPath: string, version: number): string => `history/${thesisPath.replace(/\.md$/, "")}-v${version}.md`;
/** The signed file an earlier version's file is of, and which version. */
export const signedVersionOf = (path: string): { readonly thesisPath: string; readonly version: number } | undefined => {
  const found = SIGNED_VERSION.exec(path);
  return found === null ? undefined : { thesisPath: `${found[1]}.md`, version: Number(found[2]) };
};
export const isSignedVersionPath = (path: string): boolean => SIGNED_VERSION.test(path);
/** A file whose text the analyst edits: a note, or a Thesis draft. */
export const isEditablePath = (path: string): boolean => isNotePath(path) || isDraftPath(path);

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

/** The agent chose its threshold itself, and the analyst hasn't said it's right. */
const suggested = Schema.optional(Schema.Boolean);

export const Pillar = Schema.Struct({ id: Schema.String, text: FieldText, cites, suggested });
export type Pillar = typeof Pillar.Type;
export const KillCriterion = Schema.Struct({ id: Schema.String, text: FieldText, status: Schema.optional(KillStatus), cites, suggested });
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
  /** On a proposal or a draft: the signed version it would replace. */
  againstVersion: Schema.optional(Schema.Number),
  /** On a draft: the proposal it was made from, by its path. */
  fromProposal: Schema.optional(Schema.String),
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

/** A note's that a Thesis doesn't have: its `status` is signed, or it isn't one. */
const { status: _status, review: _review, playbook: _playbook, method: _method, companies: _companies, fieldNote: _fieldNote, ...fileFields } = NoteView.fields;

/**
 * What the analyst goes through at the review desk (docs/ui/slice-3.md#3), one at a time. `key` names it while the
 * desk is open: `pillar:p1`, `section:main risks`.
 */
export const DeskItem = Schema.Struct({
  key: Schema.String,
  kind: Schema.Literals(["question", "verdict", "valuation", "objection", "pillar", "killCriterion", "catalyst", "section"]),
  /** A question's, Pillar's, Kill criterion's or Catalyst's. */
  id: Schema.optional(Schema.String),
  /** A section's heading; none for text before the first. */
  title: Schema.optional(Schema.String),
  /** Where a section is in the file, its heading with it and the file's footnotes not. */
  range: Schema.optional(TextRange),
  /** Nothing is written in it yet. */
  empty: Schema.Boolean,
  /**
   * The analyst changed it from the proposal (in a draft from blank: wrote it), or said it's right as it is. A
   * question is answered or skipped, before this draft too. `signed`: a draft's says what the signed version it
   * started from says.
   */
  state: Schema.optional(Schema.Literals(["right", "edited", "answered", "skipped", "signed"])),
});
export type DeskItem = typeof DeskItem.Type;

/** Of a proposal waiting for the analyst, and of their draft. */
export const Desk = Schema.Struct({
  items: Schema.Array(DeskItem),
  /** On a proposal: the analyst's draft for the same Mandate, when it wasn't made from this one. There's one for each Mandate, so this is only read. */
  otherDraft: Schema.optional(Schema.String),
  /**
   * On a draft: the session that can draft again with the analyst's answers, and how many of them its last proposal
   * doesn't have. `edited`: the analyst changed more than answers, so a redraft comes beside the draft.
   */
  redraft: Schema.optional(Schema.Struct({ sessionId: Schema.String, answers: Schema.Number, edited: Schema.Boolean })),
  /** On a draft made from a signed version: which one, and how many items the analyst has changed, added or taken out since. */
  revises: Schema.optional(Schema.Struct({ version: Schema.Number, changed: Schema.Number })),
});
export type Desk = typeof Desk.Type;

/** A citation the analyst has to confirm to sign with it: one marker, in a field or the prose. */
export const SignProblem = Schema.Struct({
  citationId: Schema.String,
  /** Its `MarkerHealth.at`. */
  at: Schema.Number,
  /** `unreachable`: the provider didn't answer, so it isn't known. */
  state: Schema.Literals(["broken", "toCheck", "unreachable"]),
  detail: Schema.optional(Schema.String),
});
export type SignProblem = typeof SignProblem.Type;

/** What the analyst is told before signing, which doesn't stop them. */
export const SignWarning = Schema.Union([
  Schema.TaggedStruct("NoObjection", {}),
  /** `version` was signed after the draft began, from `against` when it says. */
  Schema.TaggedStruct("SignedSince", { version: Schema.Number, against: Schema.optional(Schema.Number) }),
  /** The signed file was changed outside Sign, and what's being signed doesn't have that change. */
  Schema.TaggedStruct("SignedFileChanged", { version: Schema.Number }),
  /** There's a file where it's signed that isn't signed: it's replaced, and kept in the file's history only. */
  Schema.TaggedStruct("UnsignedFileReplaced", {}),
  /** The prose states `says`; the field has `field`. */
  Schema.TaggedStruct("ProseVerdict", { says: Verdict, field: Verdict }),
  Schema.TaggedStruct("ProseConviction", { says: Conviction, field: Schema.optional(Conviction) }),
  /** What the format asks of a signed Thesis that this one won't have, in plain words. */
  Schema.TaggedStruct("Lacks", { message: Schema.String }),
]);
export type SignWarning = typeof SignWarning.Type;

/** What Sign would do with a draft, a proposal, or a signed file changed since (docs/ui/slice-3.md#5-sign). */
export const SignCheck = Schema.Struct({
  /** The file it's signed as, and the version it becomes. */
  file: Schema.String,
  version: Schema.Number,
  /** What keeps it from being signed, in plain words; `key` is the desk's item it's in (`DeskItem.key`). */
  missing: Schema.Array(Schema.Struct({ message: Schema.String, key: Schema.optional(Schema.String) })),
  /** The file it would be signed as is another Mandate's, named like this one's by hand. */
  otherMandate: Schema.optional(MandateRef),
  problems: Schema.Array(SignProblem),
  /** Citations are being checked, so there may be more problems: it can't be signed until they are. */
  checking: Schema.Boolean,
  /** Citations with no passage to compare: a dataset, a web page. */
  cannotCheck: Schema.Number,
  warnings: Schema.Array(SignWarning),
  /** Who signs: `analyst` in `capinaut.yaml`. Until that's `set`, the name to suggest. */
  signer: Schema.Struct({ name: Schema.String, set: Schema.Boolean }),
  /** What the analyst has seen: signing names it, and is refused once it's something else. */
  seen: Schema.String,
});
export type SignCheck = typeof SignCheck.Type;

/**
 * The Thesis's file, read as a note's is, with its fields. Its citations are the fields' as well as the prose's:
 * they're numbered in the order the page shows them, and a field's marker is at its label in `cites`.
 */
export const ThesisDocument = Schema.Struct({
  ...fileFields,
  thesis: Thesis,
  desk: Schema.optional(Desk),
  /** On a draft or a proposal the analyst can sign, and on a signed Thesis changed since. */
  sign: Schema.optional(SignCheck),
  /** On a signed Thesis: the version that was signed, when its file says something else now. */
  changedSinceSigning: Schema.optional(Schema.Struct({ version: Schema.Number })),
  /**
   * An earlier signed version, to read as it was signed. `kept`: what it cites is too (`ReadCitationPayload.asSigned`);
   * not for one that wasn't signed on this Host.
   */
  earlier: Schema.optional(Schema.Struct({ version: Schema.Number, kept: Schema.Boolean })),
  /** On a signed version: what it's made of, to compare it with a draft, a proposal or another version. */
  parts: Schema.optional(Schema.Array(DeskItem)),
});
export type ThesisDocument = typeof ThesisDocument.Type;

/** A Thesis proposal waiting for the analyst, as the Thesis tab offers it. */
export const ThesisProposalSummary = Schema.Struct({
  path: Schema.String,
  mandate: Schema.optional(MandateRef),
  verdict: Schema.optional(Verdict),
  writtenAt: Schema.String,
});
export type ThesisProposalSummary = typeof ThesisProposalSummary.Type;

/** The analyst's draft, as the Thesis tab offers it. */
export const ThesisDraftSummary = Schema.Struct({
  path: Schema.String,
  mandate: Schema.optional(MandateRef),
  verdict: Schema.optional(Verdict),
  fromProposal: Schema.optional(Schema.String),
  updatedAt: Schema.String,
});
export type ThesisDraftSummary = typeof ThesisDraftSummary.Type;

/** A signed version, as the Thesis tab lists it. */
export const SignedThesisSummary = Schema.Struct({
  version: Schema.Number,
  /** What opens it: the signed file for the live one. */
  path: Schema.String,
  signedAt: Schema.optional(Schema.String),
  verdict: Schema.optional(Verdict),
  conviction: Schema.optional(Conviction),
});
export type SignedThesisSummary = typeof SignedThesisSummary.Type;

/** A Dossier's Thesis tab, for one Mandate. */
export const ThesisView = Schema.Struct({
  dossierId: Schema.String,
  /** The file the Mandate's Thesis is signed as, there or not yet. */
  file: Schema.String,
  /**
   * The signed Thesis, or the draft, proposal or earlier version asked for; for a proposal the analyst has a draft from, that
   * draft. None while there isn't one, or the proposal isn't waiting (any more).
   */
  document: Schema.optional(ThesisDocument),
  /** The Mandate's proposals waiting, newest first. One whose session hasn't finished it, or couldn't, isn't among them. */
  proposals: Schema.Array(ThesisProposalSummary),
  /** The analyst's draft for the Mandate. */
  drafts: Schema.Array(ThesisDraftSummary),
  /** Each of the Mandate's signed versions, newest first. */
  versions: Schema.Array(SignedThesisSummary),
});
export type ThesisView = typeof ThesisView.Type;

export const ThesisEvent = subscriptionEvent(ThesisView);
/** `path`: a Mandate's signed file, there or not yet, or a proposal, a draft or an earlier signed version to show in its place. Without it, the Dossier's first Mandate. */
export const WatchThesisPayload = Schema.Struct({ dossierId: Schema.String, path: Schema.optional(Schema.String), resume: Schema.optional(Resume) });

/** A live Thesis as the Dossier's header and key facts show it. */
export const LiveThesisSummary = Schema.Struct({
  verdict: Schema.optional(Verdict),
  conviction: Schema.optional(Conviction),
  /** As `Valuation.fairValue`. */
  fairValue: Schema.optional(Schema.NullOr(FairValue)),
  version: Schema.optional(Schema.Number),
  signedAt: Schema.optional(Schema.String),
});
export type LiveThesisSummary = typeof LiveThesisSummary.Type;

/** One of a Dossier's Mandates, and the Thesis for it. */
export const MandateThesis = Schema.Struct({
  /** The file it's signed as, there or not yet (`ThesisView.file`). */
  file: Schema.String,
  /** None for a `thesis.md` that doesn't say which Mandate it's for. */
  mandate: Schema.optional(MandateRef),
  /** Signed, and there. */
  live: Schema.optional(LiveThesisSummary),
  /** The analyst's draft of it, or of its next version. */
  draft: Schema.optional(Schema.String),
  /** The agent's proposals waiting, newest first. */
  proposals: Schema.Array(Schema.String),
});
export type MandateThesis = typeof MandateThesis.Type;

/** `NoteAtVersion`, with the fields of a Thesis or a draft of one, as they were then. */
export const FileAtVersion = Schema.Struct({ ...NoteAtVersion.fields, thesis: Schema.optional(Thesis) });
export type FileAtVersion = typeof FileAtVersion.Type;
export const FileAtVersionEvent = subscriptionEvent(FileAtVersion);

// ---- The analyst's draft ---------------------------------------------------------

/** The lists an item can be added to and removed from. */
export const ThesisItems = Schema.Literals(["pillars", "killCriteria", "catalysts"]);
export type ThesisItems = typeof ThesisItems.Type;

const FIELD = Schema.String.check(Schema.isMaxLength(4000));
/**
 * One change to a draft's structured fields. It names the field, not a place in the text, and it's made on the draft
 * as it is: two changes to different fields both stay. An empty text empties the field. The prose is changed with
 * `note.edit`.
 */
export const ThesisEdit = Schema.Union([
  Schema.TaggedStruct("SetField", {
    /** `low`, `high`, `currency` and `per` are the fair value's. */
    field: Schema.Literals(["verdict", "conviction", "method", "low", "high", "currency", "per", "price", "priceCurrency", "priceDate", "objection"]),
    value: FIELD,
  }),
  /** Says the Thesis has no fair value, or that it will have one. */
  Schema.TaggedStruct("SetNoFairValue", { none: Schema.Boolean }),
  /** `status` is a Kill criterion's, `expected` a Catalyst's. */
  Schema.TaggedStruct("SetItem", { list: ThesisItems, id: Schema.String, field: Schema.Literals(["text", "status", "expected"]), value: FIELD }),
  /** What a field cites, by footnote label. The price takes one. */
  Schema.TaggedStruct("SetCites", {
    of: Schema.Union([Schema.Literals(["valuation", "price", "objection"]), Schema.Struct({ list: ThesisItems, id: Schema.String })]),
    labels: Schema.Array(Schema.String),
  }),
  /** An empty one, with an id no other has had. */
  Schema.TaggedStruct("AddItem", { list: ThesisItems }),
  Schema.TaggedStruct("RemoveItem", { list: ThesisItems, id: Schema.String }),
  /** Answers one of the agent's questions, today; with no text it's open again. */
  Schema.TaggedStruct("SetAnswer", { id: Schema.String, answer: FIELD }),
  /** Skips a question, which leaves what the agent assumed, or takes that back. */
  Schema.TaggedStruct("SkipQuestion", { id: Schema.String, skip: Schema.Boolean }),
]);
export type ThesisEdit = typeof ThesisEdit.Type;

/** Makes the analyst's draft: from a proposal, as it's written, from a signed Thesis, to revise it, or from blank for a Mandate. The one made from the same already is opened. */
export const StartThesisDraftPayload = commandPayload({
  dossierId: Schema.String,
  from: Schema.Union([Schema.TaggedStruct("Proposal", { path: Schema.String }), Schema.TaggedStruct("Signed", { path: Schema.String }), Schema.TaggedStruct("Blank", { mandatePath: Schema.String })]),
});
export const StartThesisDraftResult = Schema.Struct({ path: Schema.String });

export const EditThesisDraftPayload = commandPayload({ dossierId: Schema.String, path: Schema.String, edit: ThesisEdit });
/** `id`: the added item's. */
export const EditThesisDraftResult = Schema.Struct({ id: Schema.optional(Schema.String) });
export type EditThesisDraftResult = typeof EditThesisDraftResult.Type;

/**
 * Puts a proposal in the place of the analyst's draft for its Mandate. Their answers stay, their other changes are in
 * the draft's history, and the proposal the draft was made from is dismissed.
 */
export const ReplaceThesisDraftPayload = commandPayload({ dossierId: Schema.String, path: Schema.String });

/** Says an item of a proposal or a draft, but not a question, is right as the analyst sees it, or takes that back. It holds until the item changes. */
export const MarkDeskItemPayload = commandPayload({ dossierId: Schema.String, path: Schema.String, key: Schema.String, right: Schema.Boolean });
/** Deletes the draft; the proposal it came from stays open. */
export const DiscardThesisDraftPayload = commandPayload({ dossierId: Schema.String, path: Schema.String });
export const DismissProposalPayload = commandPayload({ dossierId: Schema.String, path: Schema.String, reason: Schema.optional(FIELD) });

/**
 * - `draftExists`: the Mandate has a draft (`draftPath`) that wasn't made from this.
 * - `notOpen`: the proposal was accepted, dismissed or deleted, the draft discarded, or nothing is signed.
 * - `unreadable`: the front matter isn't YAML the Host can change; it's fixed in a text editor first.
 * - `notFound`: there's no such item (any more).
 * - `badValue`: the field doesn't take this value.
 */
export class ThesisDraftEditRefused extends Schema.TaggedError<ThesisDraftEditRefused>()("ThesisDraftEditRefused", {
  reason: Schema.Literals(["draftExists", "notOpen", "unreadable", "notFound", "badValue"]),
  draftPath: Schema.optional(Schema.String),
}) {}

// ---- Sign ------------------------------------------------------------------------

/**
 * Signs a draft, a proposal as it is, or a signed Thesis changed since, as the next version. `seen` is `SignCheck.seen`.
 * `withProblems`: how many problem citations the analyst confirmed. `signer`: their name, the first time.
 */
export const SignThesisPayload = commandPayload({
  dossierId: Schema.String,
  path: Schema.String,
  seen: Schema.String,
  withProblems: Schema.Number,
  signer: Schema.optional(Schema.String.check(Schema.isMaxLength(200))),
});
/** `path`: the signed file's. */
export const SignThesisResult = Schema.Struct({ path: Schema.String, version: Schema.Number });
export type SignThesisResult = typeof SignThesisResult.Type;

/** Puts a signed Thesis changed outside Sign back as it was signed. */
export const RestoreSignedThesisPayload = commandPayload({ dossierId: Schema.String, path: Schema.String });

/**
 * - `notOpen`: there's nothing to sign at this path (any more), or nothing to put back.
 * - `changed`: the draft, its problem citations or the signed version isn't what the analyst saw.
 * - `checking`: its citations are being checked.
 * - `incomplete`: something required is missing (`SignCheck.missing`).
 * - `unconfirmed`: it has problem citations the analyst didn't confirm.
 * - `otherMandate`: the file it would be signed as is another Mandate's (`SignCheck.otherMandate`).
 * - `noSigner`: nobody has said who signs.
 * - `notWritten`: a file couldn't be written, so nothing was changed.
 */
export class SignThesisRefused extends Schema.TaggedError<SignThesisRefused>()("SignThesisRefused", {
  reason: Schema.Literals(["notOpen", "changed", "checking", "incomplete", "unconfirmed", "otherMandate", "noSigner", "notWritten"]),
}) {}
