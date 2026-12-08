import * as Schema from "effect/Schema";
import { commandPayload } from "./command.ts";
import { DossierId } from "./dossier.ts";
import { Resume, subscriptionEvent } from "./subscription.ts";

/**
 * A Harness session: one harness run of one Method on one company, on one
 * Host. The Host spawns the harness itself (slice 1: the user's own `claude`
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

/** What the new-session dialog needs, for one Dossier. */
export const SessionOptions = Schema.Struct({
  hostName: Schema.String,
  researchFolder: Schema.String,
  methods: Schema.Array(MethodSummary),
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

export const SessionSummary = Schema.Struct({
  id: SessionId,
  dossierId: DossierId,
  dossierName: Schema.String,
  ticker: Schema.optional(Schema.String),
  methodName: Schema.String,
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
  methodPath: Schema.String,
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

export const Answer = Schema.Union([
  Schema.TaggedStruct("Allow", {}),
  Schema.TaggedStruct("Deny", { reason: Schema.optional(Schema.String) }),
  /** Answers to a Question, keyed by question text, as the harness asks for them. */
  Schema.TaggedStruct("Answers", { answers: Schema.Record(Schema.String, Schema.String) }),
]);
export type Answer = typeof Answer.Type;

export const AnswerPayload = commandPayload({ sessionId: SessionId, needId: Schema.String, answer: Answer });
export const MessagePayload = commandPayload({ sessionId: SessionId, text: Schema.String.check(Schema.isMinLength(1)) });
export const StopSessionPayload = commandPayload({ sessionId: SessionId });
export const ResumeSessionPayload = commandPayload({
  sessionId: SessionId,
  /** `now`, or `reset` for Resume at <the harness's reset time>. */
  when: Schema.Literals(["now", "reset"]),
});

export const WatchSessionPayload = Schema.Struct({ sessionId: Schema.String, resume: Schema.optional(Resume) });
