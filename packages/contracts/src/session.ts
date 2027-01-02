import * as Schema from "effect/Schema";
import { commandPayload } from "./command.ts";
import { DecisionAction } from "./decision.ts";
import { DossierId, NoteHomeId } from "./dossier.ts";
import { MandateRef } from "./mandate.ts";
import { NoteVersion, TextRange } from "./note.ts";
import { Resume, subscriptionEvent } from "./subscription.ts";

/**
 * A Harness session: one harness run on one company, on one Host: a Method,
 * or another kind (`SessionKind`). The Host spawns the harness itself (slice 1: the user's own `claude`
 * CLI with its existing sign-in) and Clients watch and steer it.
 */
export const SessionId = Schema.String.check(Schema.isPattern(/^s_[A-Za-z0-9_-]{8,40}$/));
export type SessionId = typeof SessionId.Type;

export const HarnessId = Schema.Literals(["claude-code"]);
export type HarnessId = typeof HarnessId.Type;

/**
 * What the Host knows about a harness on this machine. Only the vendor's
 * documented usage signals are shown; Capinaut never reads or keeps the
 * harness's sign-in, it only asks the harness whether it is signed in.
 */
export const HarnessState = Schema.Struct({
  harness: HarnessId,
  state: Schema.Literals(["ready", "not-installed", "not-signed-in", "limit"]),
  /** The harness's version, when it is installed. */
  version: Schema.optional(Schema.String),
  /** Set with `limit`: when the harness says the limit resets (ISO time). */
  resetsAt: Schema.optional(Schema.String),
  /** The busiest usage window the harness last reported, 0 to 1. */
  windowUsed: Schema.optional(Schema.Number),
  /** That window's name as the harness reports it, e.g. `five_hour`. */
  windowName: Schema.optional(Schema.String),
});
export type HarnessState = typeof HarnessState.Type;

export const PlaybookRef = Schema.Struct({
  /** Path in the research folder, e.g. `methods/playbooks/valuation.md`. */
  path: Schema.String,
  name: Schema.String,
});
export type PlaybookRef = typeof PlaybookRef.Type;

/** A Method in the research folder's `methods/`. */
export const MethodSummary = Schema.Struct({
  /** Path in the research folder, e.g. `methods/banks-research-v1.md`. */
  path: Schema.String,
  name: Schema.String,
  depth: Schema.optional(Schema.String),
  sector: Schema.optional(Schema.String),
  playbooks: Schema.Array(PlaybookRef),
});
export type MethodSummary = typeof MethodSummary.Type;

export const Slots = Schema.Struct({
  /** Harness sessions running now (subagents don't count). */
  used: Schema.Number,
  cap: Schema.Number,
  queued: Schema.Number,
});
export type Slots = typeof Slots.Type;

/** An evidence note a Thesis is drafted from: the latest of its Playbook. `date`: the day its research goes up to, else the day it was written. */
export const DraftEvidence = Schema.Struct({ path: Schema.String, title: Schema.String, playbook: Schema.optional(Schema.String), date: Schema.String });
export type DraftEvidence = typeof DraftEvidence.Type;

/** What the dialogs that start a session need, for one Dossier. */
export const SessionOptions = Schema.Struct({
  hostName: Schema.String,
  researchFolder: Schema.String,
  methods: Schema.Array(MethodSummary),
  mandates: Schema.Array(MandateRef),
  /** The Mandate to draft against unless the analyst picks another: its signed Thesis's, else `dossier.md`'s first. */
  mandate: Schema.optional(Schema.String),
  /** The names of the Harness Pack's example Mandates, offered when there are none. */
  exampleMandates: Schema.Array(Schema.String),
  evidence: Schema.Array(DraftEvidence),
  harness: HarnessState,
  slots: Slots,
});
export type SessionOptions = typeof SessionOptions.Type;

export const SessionStatus = Schema.Literals([
  /** Waiting for a free slot. */
  "queued",
  "running",
  /** The harness finished its work. */
  "finished",
  /** The analyst stopped it. */
  "stopped",
  /** The harness hit a usage limit; nothing resumes by itself. */
  "limit",
  /** The harness exited with an error. */
  "failed",
]);
export type SessionStatus = typeof SessionStatus.Type;

export const PlaybookProgress = Schema.Struct({
  name: Schema.String,
  path: Schema.String,
  /**
   * `written`: this session wrote its note. `kept`: the session kept a note
   * written earlier (a rerun reuses finished evidence notes).
   */
  state: Schema.Literals(["waiting", "writing", "written", "kept"]),
  /** The evidence note in the research folder, once it exists. */
  notePath: Schema.optional(Schema.String),
  /** Footnote definitions in the note; checking them arrives with citation health. */
  citations: Schema.Number,
});
export type PlaybookProgress = typeof PlaybookProgress.Type;

export const Collected = Schema.Struct({
  notes: Schema.Number,
  calcs: Schema.Number,
  citations: Schema.Number,
  openQuestions: Schema.Number,
  contradictions: Schema.Number,
});
export type Collected = typeof Collected.Type;

export const QuestionOption = Schema.Struct({
  label: Schema.String,
  description: Schema.optional(Schema.String),
});

export const Question = Schema.Struct({
  question: Schema.String,
  header: Schema.optional(Schema.String),
  options: Schema.Array(QuestionOption),
  multiSelect: Schema.Boolean,
});
export type Question = typeof Question.Type;

/** Something the session is waiting on the analyst for. */
export const NeedsYou = Schema.Union([
  Schema.TaggedStruct("Question", {
    id: Schema.String,
    /** The Playbook being written when it asked, if known. */
    playbook: Schema.optional(Schema.String),
    questions: Schema.Array(Question),
    askedAt: Schema.String,
  }),
  Schema.TaggedStruct("Approval", {
    id: Schema.String,
    playbook: Schema.optional(Schema.String),
    /** The harness's tool name, e.g. `Bash` or `WebFetch`. */
    tool: Schema.String,
    /** One line: what it wants to do. */
    summary: Schema.String,
    /** The command, URL or path in full. */
    detail: Schema.String,
    askedAt: Schema.String,
  }),
]);
export type NeedsYou = typeof NeedsYou.Type;

export const TranscriptEntry = Schema.Union([
  Schema.TaggedStruct("Text", { at: Schema.String, text: Schema.String }),
  Schema.TaggedStruct("Tool", {
    at: Schema.String,
    id: Schema.String,
    name: Schema.String,
    summary: Schema.String,
    status: Schema.Literals(["running", "ok", "error", "denied"]),
    /** The start of the tool's output, shortened for display. */
    output: Schema.optional(Schema.String),
  }),
  /** The analyst's message, answer or decision, stamped by the Host. */
  Schema.TaggedStruct("Analyst", { at: Schema.String, text: Schema.String, deviceId: Schema.String }),
  Schema.TaggedStruct("Notice", { at: Schema.String, text: Schema.String }),
]);
export type TranscriptEntry = typeof TranscriptEntry.Type;

/**
 * Where a Side question's selection came from (docs/ui/notes-and-citations.md#ask-a-side-question):
 * the passage as it was when asked, so the session list can link back to it after the note changes.
 */
export const SideQuestionContext = Schema.Struct({
  note: Schema.Struct({
    /** The note's Dossier, or `ANALYST_NOTES` for an Analyst note. */
    dossierId: NoteHomeId,
    /** From that Dossier's folder (from the research folder for an Analyst note), as `note.watch` takes it. */
    path: Schema.String,
    /** `thesis` for the signed Thesis, whose selection can be in a field of its front matter. */
    kind: Schema.Literals(["evidence", "analyst", "field", "thesis", "proposal", "draft"]),
    title: Schema.String,
    /** The note's version when asked. */
    version: Schema.optional(NoteVersion),
  }),
  /** The heading the selection is under, if any. */
  heading: Schema.optional(Schema.String),
  /** The selected text, and its UTF-16 range in the note's Markdown. */
  selection: Schema.Struct({ text: Schema.String.check(Schema.isMinLength(1)), ...TextRange.fields }),
  /** The paragraph around the selection. */
  paragraph: Schema.String,
  /** The footnote labels the selection cites, e.g. `s1`, `c2`; the Host resolves their source blocks and calcs. */
  cites: Schema.Array(Schema.String),
});
export type SideQuestionContext = typeof SideQuestionContext.Type;

/** A Side question: a short, read-only Harness session about what the analyst is looking at. */
export const SideQuestion = Schema.Struct({
  question: Schema.String,
  context: SideQuestionContext,
});
export type SideQuestion = typeof SideQuestion.Type;

/**
 * What a session is for. What it may write, what it's called and where it opens follow from it
 * (docs/ui/sessions.md). Paths are from the research folder for a Method, a Playbook and a Mandate, and
 * from the Dossier's folder for a Thesis and a proposal.
 */
export const SessionKind = Schema.Union([
  /** Runs a Method's Playbooks, each into an evidence note. */
  Schema.TaggedStruct("Method", { path: Schema.String, name: Schema.String, playbooks: Schema.Array(PlaybookRef) }),
  /** Drafts a Thesis for one Mandate from the evidence, into a proposal. */
  Schema.TaggedStruct("ThesisDraft", {
    mandate: MandateRef,
    /** The signed version it's drafted against, when there is one. */
    against: Schema.optional(Schema.Number),
    /** Whether the analyst let it read their draft; else its view is its own. */
    readsDraft: Schema.Boolean,
    proposalPath: Schema.String,
  }),
  /** Tests a Decision against a signed Thesis and writes its reasons, into a proposal. */
  Schema.TaggedStruct("DecisionProposal", {
    action: DecisionAction,
    thesis: Schema.Struct({ path: Schema.String, version: Schema.Number }),
    proposalPath: Schema.String,
  }),
  /** Answers a question about what the analyst is looking at; only reads. */
  Schema.TaggedStruct("SideQuestion", SideQuestion.fields),
]);
export type SessionKind = typeof SessionKind.Type;

/** What a session is called in lists, headers and a note's authorship. */
export const sessionName = (kind: SessionKind): string => {
  switch (kind._tag) {
    case "Method":
      return kind.name;
    case "ThesisDraft":
      return `Draft a Thesis · ${kind.mandate.name}`;
    case "DecisionProposal":
      return `Propose a Decision · ${kind.action[0]!.toUpperCase()}${kind.action.slice(1)}`;
    case "SideQuestion":
      return "Side question";
  }
};

export const SessionSummary = Schema.Struct({
  id: SessionId,
  dossierId: DossierId,
  dossierName: Schema.String,
  ticker: Schema.optional(Schema.String),
  kind: SessionKind,
  /** What the Host found in a finished Thesis draft's proposal. `problems`: why it can't be used, in plain words. */
  proposal: Schema.optional(Schema.Struct({ state: Schema.Literals(["ready", "unusable"]), problems: Schema.Array(Schema.String) })),
  /**
   * A session with a proposal was asked something more, from which a new one may come (`asked`: for the analyst's
   * answers, or in a message), at `at`. It's here until that arrives. With `problems` it came to nothing, at `at`.
   */
  redraft: Schema.optional(
    Schema.Struct({ asked: Schema.Literals(["answers", "message"]), at: Schema.String, problems: Schema.optional(Schema.Array(Schema.String)) }),
  ),
  /** When its last redraft arrived. */
  redraftedAt: Schema.optional(Schema.String),
  harness: HarnessId,
  hostName: Schema.String,
  status: SessionStatus,
  needsYou: Schema.Number,
  playbooksDone: Schema.Number,
  playbooksTotal: Schema.Number,
  createdAt: Schema.String,
  /** Set with `limit`: when the harness says the limit resets. */
  resetsAt: Schema.optional(Schema.String),
  /** Set when the analyst chose Resume at <time>. */
  resumeAt: Schema.optional(Schema.String),
});
export type SessionSummary = typeof SessionSummary.Type;

export const SessionView = Schema.Struct({
  ...SessionSummary.fields,
  /** Why it stopped, failed or hit a limit, in the harness's words when it gave them. */
  statusDetail: Schema.optional(Schema.String),
  playbooks: Schema.Array(PlaybookProgress),
  collected: Collected,
  needs: Schema.Array(NeedsYou),
  transcript: Schema.Array(TranscriptEntry),
  /** Entries left out at the start of a long transcript. */
  transcriptOmitted: Schema.Number,
  /** What the harness reported spending; usage counts, not a bill. */
  usage: Schema.Struct({
    inputTokens: Schema.Number,
    outputTokens: Schema.Number,
    costUsd: Schema.optional(Schema.Number),
  }),
});
export type SessionView = typeof SessionView.Type;

export const SessionListView = Schema.Struct({
  sessions: Schema.Array(SessionSummary),
  slots: Slots,
  /** Set when a limit paused the queue; it starts again when the analyst resumes. */
  queuePaused: Schema.Boolean,
});
export type SessionListView = typeof SessionListView.Type;

export const SessionEvent = subscriptionEvent(SessionView);
export const SessionListEvent = subscriptionEvent(SessionListView);

// ---- Errors -------------------------------------------------------------

export class SessionNotFound extends Schema.TaggedError<SessionNotFound>()("SessionNotFound", {
  sessionId: Schema.String,
}) {}

export class MethodNotFound extends Schema.TaggedError<MethodNotFound>()("MethodNotFound", {
  methodPath: Schema.String,
}) {}

export class HarnessNotReady extends Schema.TaggedError<HarnessNotReady>()("HarnessNotReady", {
  state: HarnessState,
}) {}

/** Why a Side question can't be asked about a private Field Note: the Host refuses it with this, and Clients don't offer it. */
export const PRIVATE_FIELD_NOTE_REFUSED = "This Field Note is private: it is never sent to the agent, so it can’t be asked about.";

/** A Side question that can't be asked, e.g. about a private Field Note, which is never sent to the agent. */
export class SideQuestionRefused extends Schema.TaggedError<SideQuestionRefused>()("SideQuestionRefused", {
  message: Schema.String,
}) {}

/**
 * A Thesis can't be drafted now:
 * - `noEvidence`: there are no evidence notes to draft from.
 * - `running`: a session (`sessionId`) is drafting one for the same Mandate.
 * - `noSession`: the draft isn't from a session on this Host, which could draft it again.
 * - `noAnswers`: the analyst has answered nothing its last proposal doesn't have.
 */
export class ThesisDraftRefused extends Schema.TaggedError<ThesisDraftRefused>()("ThesisDraftRefused", {
  reason: Schema.Literals(["noEvidence", "running", "noSession", "noAnswers"]),
  sessionId: Schema.optional(Schema.String),
}) {}

export class MandateNotFound extends Schema.TaggedError<MandateNotFound>()("MandateNotFound", { mandatePath: Schema.String }) {}

/** The command doesn't fit the session's state, e.g. answering a question already answered. */
export class SessionStateConflict extends Schema.TaggedError<SessionStateConflict>()("SessionStateConflict", {
  sessionId: Schema.String,
  status: SessionStatus,
  message: Schema.String,
}) {}

// ---- Payloads -----------------------------------------------------------

export const SessionOptionsPayload = Schema.Struct({ dossierId: Schema.String });

export const StartSessionPayload = commandPayload({
  dossierId: DossierId,
  methodPath: Schema.String,
  harness: HarnessId,
});

/** Starts a Thesis draft on the Host's default harness. */
export const DraftThesisPayload = commandPayload({
  dossierId: DossierId,
  mandatePath: Schema.String,
  /** What the analyst asks of this draft. */
  instructions: Schema.optional(Schema.String),
  /** The agent reads the analyst's draft for the Mandate and builds on it. Without, it's told not to look at it. */
  buildOnDraft: Schema.optional(Schema.Boolean),
});

/** Has the session that wrote the proposal a draft (`path`) was made from draft again, with the analyst's answers in the draft. */
export const RedraftThesisPayload = commandPayload({ dossierId: DossierId, path: Schema.String });

export const Answer = Schema.Union([
  Schema.TaggedStruct("Allow", {}),
  Schema.TaggedStruct("Deny", { reason: Schema.optional(Schema.String) }),
  /** Answers to a Question, keyed by question text, as the harness asks for them. */
  Schema.TaggedStruct("Answers", { answers: Schema.Record(Schema.String, Schema.String) }),
]);
export type Answer = typeof Answer.Type;

/** Starts a Side question on the Host's default harness. */
export const AskSideQuestionPayload = commandPayload({
  dossierId: DossierId,
  question: Schema.String.check(Schema.isMinLength(1)),
  context: SideQuestionContext,
  /** The signed file of the Mandate the analyst has picked (`MandateThesis.file`): what the session starts with. */
  thesis: Schema.optional(Schema.String),
});

export const AnswerPayload = commandPayload({ sessionId: SessionId, needId: Schema.String, answer: Answer });
export const MessagePayload = commandPayload({ sessionId: SessionId, text: Schema.String.check(Schema.isMinLength(1)) });
export const StopSessionPayload = commandPayload({ sessionId: SessionId });
export const ResumeSessionPayload = commandPayload({
  sessionId: SessionId,
  /** `now`, or `reset` for Resume at <the harness's reset time>. */
  when: Schema.Literals(["now", "reset"]),
});

export const WatchSessionPayload = Schema.Struct({ sessionId: Schema.String, resume: Schema.optional(Resume) });
