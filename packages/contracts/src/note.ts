import * as Schema from "effect/Schema";
import { commandPayload } from "./command.ts";
import { Resume, subscriptionEvent } from "./subscription.ts";

/**
 * Files in a Dossier's research folder (notes and calcs), and Analyst notes, are kept on the Host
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
  /** The version that wrote it (`HistoryVersion.id`). */
  version: Schema.String,
});
export type AuthorshipRange = typeof AuthorshipRange.Type;

/**
 * Where the check found a figure (or quote) that isn't at the cited locator:
 * what **Use this spot** writes. A page (the provider's page) when the
 * document has pages, else a character range counted from the start of the
 * whole document, as the locator keys `char_start`/`char_end`.
 */
export const FoundSpot = Schema.Struct({
  page: Schema.optional(Schema.Number),
  charStart: Schema.optional(Schema.Number),
  charEnd: Schema.optional(Schema.Number),
});
export type FoundSpot = typeof FoundSpot.Type;

/** "Doesn't match its calc": the figure next to the mark, and the result of the calc row it cites as written there. */
export const CalcMismatch = Schema.Struct({
  figure: Schema.String,
  result: Schema.String,
  unit: Schema.optional(Schema.String),
});
export type CalcMismatch = typeof CalcMismatch.Type;

/** A footnote of a note or calc file: the file, and the footnote's label. */
export const FootnoteRef = Schema.Struct({
  /** The note or calc file, e.g. `calcs/2026-12-08-valuation.md`. */
  path: Schema.String,
  citationId: Schema.String,
});
export type FootnoteRef = typeof FootnoteRef.Type;

/**
 * What the Host found when it checked a citation (notes-and-citations.md#states).
 * `checking` until the first check is done. Citations of the analyst's own
 * notes and statements aren't checked and carry no health.
 */
export const CitationHealth = Schema.Struct({
  state: Schema.Literals(["checking", "verified", "toCheck", "broken", "couldntCheck"]),
  detail: Schema.optional(Schema.String),
  /** For "not at this locator" (`toCheck`): where the figure is, when the check could place it. */
  found: Schema.optional(FoundSpot),
  /** Set for "doesn't match its calc", one of the ways a citation is `broken`. */
  mismatch: Schema.optional(CalcMismatch),
  /** For a calc: the calc file's footnote this state comes from (an input's source); `found` is in its document. */
  source: Schema.optional(FootnoteRef),
  checkedAt: Schema.optional(Schema.String),
});
export type CitationHealth = typeof CitationHealth.Type;

/** A range of a note's text: UTF-16 offsets into its Markdown, front matter included, `to` exclusive. */
export const TextRange = Schema.Struct({ from: Schema.Number, to: Schema.Number });
export type TextRange = typeof TextRange.Type;

/**
 * One marker `[^id]` in the note's text, judged on its own by the figures next
 * to it. Every footnote's markers are listed, so each mark can be opened and
 * stepped to; only those health counts (provider citations and calcs) are judged.
 */
export const MarkerHealth = Schema.Struct({
  /** Where the marker starts in the note's `text` (UTF-16 offset). */
  at: Schema.Number,
  /**
   * Which marker it is across edits elsewhere in the note: `<footnote>#<hash
   * of its passage>`, and `.n` for the n-th repeat of that passage. The viewer
   * opens a marker by it (`ReadCitationPayload.marker`).
   */
  key: Schema.String,
  /**
   * The text it vouches for (offsets into `text`, `to` exclusive): in running text, since the previous
   * stack of marks (or the line start) up to the end of its own `[^id]`; in a table, its row. A selection
   * that overlaps it touches the marker. None from a Host that doesn't send it.
   */
  stretch: Schema.optional(TextRange),
  /** None for a footnote health doesn't count (the analyst's note or statement), or on a Host that doesn't check. */
  health: Schema.optional(CitationHealth),
});
export type MarkerHealth = typeof MarkerHealth.Type;

/** A note's citation markers by health. Only markers of provider citations and calcs count. */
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
  /** The worst of its markers' health; a footnote no marker references is checked with no figure. */
  health: Schema.optional(CitationHealth),
  /** Each marker that references it, in the order they appear in the text, with its own health when it's counted. */
  markers: Schema.optional(Schema.Array(MarkerHealth)),
});
export type Citation = typeof Citation.Type;

export const NoteStatus = Schema.Literals(["draft", "reviewed"]);
export type NoteStatus = typeof NoteStatus.Type;

/**
 * The analyst's review of an evidence note (docs/ui/slice-2.md#4-mark-reviewed),
 * on a note whose status is reviewed because the analyst marked it so.
 */
export const NoteReview = Schema.Struct({
  /** The device the analyst marked it from. */
  device: Schema.optional(Schema.String),
  at: Schema.String,
  /** The version the analyst marked (`HistoryVersion.id`). */
  version: Schema.String,
  /**
   * A session or a change on disk changed the note since, or a citation has
   * become flagged since. The analyst's own edits don't count.
   */
  changedSince: Schema.Boolean,
});
export type NoteReview = typeof NoteReview.Type;

/** A note as lists show it. `path` is relative to the Dossier's folder, e.g. `notes/2026-12-08-valuation.md`. */
export const NoteSummary = Schema.Struct({
  path: Schema.String,
  title: Schema.String,
  playbook: Schema.optional(Schema.String),
  status: NoteStatus,
  /** Only when the analyst marked it reviewed; a note written as reviewed by someone else has none. */
  review: Schema.optional(NoteReview),
  writtenBy: NoteAuthor,
  writtenAt: Schema.String,
  updatedAt: Schema.String,
  /** Its markers of provider citations and calcs: what `health` counts. */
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

/** A company an Analyst note names. With no Dossier on this Host (`noDossier`), `name` is the id. */
export const NoteCompany = Schema.Struct({ dossierId: Schema.String, name: Schema.String, noDossier: Schema.optional(Schema.Literal(true)) });
export type NoteCompany = typeof NoteCompany.Type;

/** What kind of conversation or visit it was (FORMAT.md §2.3). */
export const FieldNoteType = Schema.Literals(["meeting", "call", "channel-check", "site-visit", "other"]);
export type FieldNoteType = typeof FieldNoteType.Type;
/** What each is called. */
export const FIELD_NOTE_TYPES: Record<FieldNoteType, string> = { meeting: "Meeting", call: "Call", "channel-check": "Channel check", "site-visit": "Site visit", other: "Other" };

/** What a Field Note says of itself. One written in another editor may leave out its date or type. */
export const fieldNoteFields = {
  /** The day it happened, on the analyst's calendar: `2026-12-21`. */
  date: Schema.optional(Schema.String),
  /** The time it happened, UTC. */
  happenedAt: Schema.optional(Schema.String),
  type: Schema.optional(FieldNoteType),
  /** Never sent to the agent: its file is in `field-notes/private/`. */
  private: Schema.Boolean,
};

/** On an open Field Note. */
export const FieldNoteInfo = Schema.Struct({
  ...fieldNoteFields,
  /**
   * The notes that cite it. Their footnotes stay as written when it's made private, and a session can
   * read them. The Host's say only its kind and day; `keepsWords`: one says more, as its own title, so
   * someone else wrote it.
   */
  citedBy: Schema.Array(Schema.Struct({ dossierId: Schema.String, path: Schema.String, title: Schema.String, keepsWords: Schema.Boolean })),
});
export type FieldNoteInfo = typeof FieldNoteInfo.Type;

/** A note or calc version (Automerge heads). */
export const NoteVersion = Schema.Array(Schema.String);
export type NoteVersion = typeof NoteVersion.Type;

/**
 * A session's write would have deleted or changed the analyst's text, so the Host kept that text; or it wrote in an
 * Analyst note or a Field Note at all; or it may not write the file, and all it changed was undone.
 */
export const AnalystTextKept = Schema.Struct({
  sessionId: Schema.optional(Schema.String),
  at: Schema.String,
  /** How many of the analyst's characters were kept; 0 when the session only added text, to an Analyst note or a Field Note, or moved it. */
  characters: Schema.Number,
  /** Set when the whole change was undone. `savedAs`: where what was written is, from the Dossier's folder; none when the file was deleted. */
  undone: Schema.optional(Schema.Struct({ savedAs: Schema.optional(Schema.String) })),
});
export type AnalystTextKept = typeof AnalystTextKept.Type;

export const NoteView = Schema.Struct({
  ...NoteSummary.fields,
  version: NoteVersion,
  /** The id of its newest version in History (`HistoryVersion.id`): the note as it is now. */
  latestVersion: Schema.String,
  /** Monotonic change count so Clients can order views against edits. */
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
  /** Deleted, on disk outside Capinaut or by the analyst (an Analyst note, a Field Note): `text` is its last text, and editing waits for Restore. */
  removed: Schema.Boolean,
  /** Who deleted it, while it's deleted. */
  removedBy: Schema.optional(NoteAuthor),
  /** On an Analyst note only: the companies it names. */
  companies: Schema.optional(Schema.Array(NoteCompany)),
  /** On a Field Note only: when it happened, what kind it is, and whether it's private. */
  fieldNote: Schema.optional(FieldNoteInfo),
  /** Shown on the note until the analyst next edits it; on a Thesis, until its file next changes. */
  analystTextKept: Schema.optional(AnalystTextKept),
  /** What the devices in `authorship` are called, by id. */
  devices: Schema.Record(Schema.String, Schema.String),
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
export const TextChange = Schema.Struct({ from: Schema.Number, to: Schema.Number, insert: Schema.String });
export type TextChange = typeof TextChange.Type;

/** Analyst edits to a note's body against `base`; `changes` are sorted and non-overlapping. */
export const EditNotePayload = commandPayload({
  dossierId: Schema.String,
  path: Schema.String,
  base: NoteVersion,
  changes: Schema.Array(TextChange),
});

export const EditNoteResult = Schema.Struct({ version: NoteVersion, revision: Schema.Number });
export type EditNoteResult = typeof EditNoteResult.Type;

/**
 * - `notEditable`: only notes (`notes/*.md`, `field-notes/*.md`) and Thesis drafts are edited here, not calc files.
 * - `unknownVersion`: the note never had `base`.
 * - `badChanges`: changes overlap, aren't sorted, or fall outside the body.
 * - `removed`: the note was deleted on disk; restore it first.
 */
export class NoteEditRefused extends Schema.TaggedError<NoteEditRefused>()("NoteEditRefused", {
  dossierId: Schema.String,
  path: Schema.String,
  reason: Schema.Literals(["notEditable", "unknownVersion", "badChanges", "removed"]),
}) {}

/**
 * Marks an evidence note reviewed, or sets it back to draft, as the analyst
 * saw it at `base`. Marking a reviewed note that changed since marks the new
 * version. Refused (`NoteEditRefused`) on a calc file (`notEditable`), on a
 * note deleted on disk (`removed`) and at a version the note never had
 * (`unknownVersion`).
 */
export const SetReviewPayload = commandPayload({
  dossierId: Schema.String,
  path: Schema.String,
  base: NoteVersion,
  status: NoteStatus,
});

/** Puts a note deleted on disk back, with its last text, as the analyst's change. */
export const RestoreNotePayload = commandPayload({
  dossierId: Schema.String,
  path: Schema.String,
});

// ---- Version history (docs/ui/slice-2.md#3-go-back-through-a-notes-changes) ----

/** How many passages (stretches between blank lines) of the body a version touched. */
export const PassageCounts = Schema.Struct({
  /** Passages with new text where old text was. */
  changed: Schema.Number,
  /** Passages with only new text. */
  added: Schema.Number,
  /** Passages with only text taken out. */
  removed: Schema.Number,
});
export type PassageCounts = typeof PassageCounts.Type;

/**
 * One version of a note or calc file: one sitting of the analyst's (a
 * device's edits until a 10-minute pause or leaving the note), one Harness
 * session's writing, one change on disk, or one restore.
 */
export const HistoryVersion = Schema.Struct({
  /** Stays the same while a sitting grows. */
  id: Schema.String,
  author: NoteAuthor,
  /** For a session's version: its Method. */
  sessionName: Schema.optional(Schema.String),
  startedAt: Schema.String,
  /** Its last change. */
  at: Schema.String,
  /**
   * - `created`: the first version, which wrote the file;
   * - `deleted`: the file was deleted, on disk or by the analyst (an Analyst note, a Field Note); `putBack`: a deleted file came back;
   * - `restored`: the analyst put an earlier version's text back;
   * - `reviewed`, `markedDraft`: the analyst marked the note reviewed, or set it back to draft;
   * - `madePrivate`, `noLongerPrivate`: a Field Note was made private, or isn't any more;
   * - `signed`: a Thesis version was signed (`signed`).
   */
  kind: Schema.Literals(["created", "edited", "deleted", "putBack", "restored", "reviewed", "markedDraft", "madePrivate", "noLongerPrivate", "signed"]),
  passages: PassageCounts,
  /** For a restore: the version it put back, and when that version was. */
  restoredFrom: Schema.optional(Schema.Struct({ id: Schema.String, at: Schema.String })),
  /** For a signed Thesis version: its number, and the path that opens it. */
  signed: Schema.optional(Schema.Struct({ version: Schema.Number, path: Schema.String })),
  /** In a Thesis's history, which has its draft's and its signed file's: the file, when it isn't the history's own. */
  path: Schema.optional(Schema.String),
});
export type HistoryVersion = typeof HistoryVersion.Type;

export const NoteHistory = Schema.Struct({
  dossierId: Schema.String,
  path: Schema.String,
  /** Newest first: the first is the note as it is now, unless `now` says which. */
  versions: Schema.Array(HistoryVersion),
  /** A Thesis's or a draft's own newest version: the other's can be newer. */
  now: Schema.optional(Schema.String),
  /** What the devices in `versions` are called, by id. */
  devices: Schema.Record(Schema.String, Schema.String),
  /** Restore is offered: on notes, not calc files, and not while the note is deleted on disk. */
  restorable: Schema.Boolean,
});
export type NoteHistory = typeof NoteHistory.Type;

export const NoteHistoryEvent = subscriptionEvent(NoteHistory);

export const WatchNoteHistoryPayload = Schema.Struct({
  dossierId: Schema.String,
  path: Schema.String,
  resume: Schema.optional(Resume),
});

/**
 * What a version changed: `from`–`to` (UTF-16 offsets into the version's
 * text) is its new text, and `removed` the older text that stood there. A
 * removal has `from === to`.
 */
export const VersionChange = Schema.Struct({ from: Schema.Number, to: Schema.Number, removed: Schema.String });
export type VersionChange = typeof VersionChange.Type;

/** A footnote's source block before and after a version; one side is missing when it was added or taken out. */
export const SourceChange = Schema.Struct({
  id: Schema.String,
  /** The mark's number in the version. */
  number: Schema.Number,
  before: Schema.optional(Schema.String),
  after: Schema.optional(Schema.String),
});
export type SourceChange = typeof SourceChange.Type;

/** A note or calc file as it was at a version. Its citations aren't checked, so they carry no health. */
export const NoteAtVersion = Schema.Struct({
  dossierId: Schema.String,
  dossierName: Schema.String,
  path: Schema.String,
  title: Schema.String,
  version: HistoryVersion,
  /** This is the note as it is now. */
  latest: Schema.Boolean,
  text: Schema.String,
  bodyStart: Schema.Number,
  authorship: Schema.Array(AuthorshipRange),
  citations: Schema.Array(Citation),
  changes: Schema.Array(VersionChange),
  sourcesChanged: Schema.Array(SourceChange),
  devices: Schema.Record(Schema.String, Schema.String),
});
export type NoteAtVersion = typeof NoteAtVersion.Type;

export const WatchNoteVersionPayload = Schema.Struct({
  dossierId: Schema.String,
  path: Schema.String,
  version: Schema.String,
  resume: Schema.optional(Resume),
});

export class NoteVersionNotFound extends Schema.TaggedError<NoteVersionNotFound>()("NoteVersionNotFound", {
  dossierId: Schema.String,
  path: Schema.String,
  version: Schema.String,
}) {}

/**
 * Puts a version's text back as a new version, the analyst's; today's text
 * stays in the history. Refused (`NoteEditRefused`) on a calc file
 * (`notEditable`) and on a note deleted on disk (`removed`).
 */
export const RestoreVersionPayload = commandPayload({
  dossierId: Schema.String,
  path: Schema.String,
  version: Schema.String,
});
