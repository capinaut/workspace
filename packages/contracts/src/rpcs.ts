import * as Schema from "effect/Schema";
import { Rpc, RpcGroup } from "effect/rpc";
import {
  CreateDossierPayload,
  DataProvidersNotSetUp,
  DossierEvent,
  DossierId,
  DossierNotFound,
  FindCompanyPayload,
  FindCompanyResult,
  ProvidersFailed,
  SetPinnedPayload,
  SidebarEvent,
  WatchDossierPayload,
} from "./dossier.ts";
import {
  AnalystNotesEvent,
  CreateAnalystNotePayload,
  CreateAnalystNoteResult,
  DeleteAnalystNotePayload,
  SetNoteCompaniesPayload,
} from "./analyst-notes.ts";
import { HostInfo, HostStatusEvent } from "./host.ts";
import { CitationFixPreview, CitationFixRefused, FixCitationPayload, FixCitationResult, PreviewFixPayload } from "./citation-fix.ts";
import { CitationNotFound, CitationView, ReadCitationPayload } from "./citation-view.ts";
import { AddCitationPayload, AddCitationRefused, AddCitationResult, CiteCandidates, CiteCandidatesPayload } from "./cite-picker.ts";
import {
  EditNotePayload,
  EditNoteResult,
  NoteAtVersionEvent,
  NoteEditRefused,
  NoteEvent,
  NoteHistoryEvent,
  NoteNotFound,
  NoteVersionNotFound,
  RestoreNotePayload,
  RestoreVersionPayload,
  SetReviewPayload,
  WatchNoteHistoryPayload,
  WatchNotePayload,
  WatchNoteVersionPayload,
} from "./note.ts";
import {
  AnswerPayload,
  HarnessNotReady,
  MessagePayload,
  MethodNotFound,
  ResumeSessionPayload,
  SessionEvent,
  SessionId,
  SessionListEvent,
  SessionNotFound,
  SessionOptions,
  SessionOptionsPayload,
  SessionStateConflict,
  StartSessionPayload,
  StopSessionPayload,
  WatchSessionPayload,
} from "./session.ts";
import { SubscribePayload } from "./subscription.ts";

// Reads
export const HostInfoRpc = Rpc.make("host.info", { success: HostInfo });
export const FindCompanyRpc = Rpc.make("company.find", {
  payload: FindCompanyPayload,
  success: FindCompanyResult,
  error: Schema.Union([DataProvidersNotSetUp, ProvidersFailed]),
});

export const ReadCitationRpc = Rpc.make("citation.read", {
  payload: ReadCitationPayload,
  success: CitationView,
  error: Schema.Union([DossierNotFound, NoteNotFound, CitationNotFound]),
});
/** What fixing a flagged citation would change, before it's applied. */
export const PreviewFixRpc = Rpc.make("citation.previewFix", {
  payload: PreviewFixPayload,
  success: CitationFixPreview,
  error: Schema.Union([DossierNotFound, NoteNotFound, CitationNotFound, CitationFixRefused]),
});

/** The cite picker's candidates, ranked by a figure. */
export const CiteCandidatesRpc = Rpc.make("citation.candidates", {
  payload: CiteCandidatesPayload,
  success: CiteCandidates,
  error: Schema.Union([DossierNotFound, NoteNotFound, CitationNotFound]),
});

// Subscriptions: a snapshot, then numbered updates
export const HostStatusRpc = Rpc.make("host.status", {
  payload: SubscribePayload,
  success: HostStatusEvent,
  stream: true,
});
export const SidebarRpc = Rpc.make("sidebar.watch", {
  payload: SubscribePayload,
  success: SidebarEvent,
  stream: true,
});
export const DossierRpc = Rpc.make("dossier.watch", {
  payload: WatchDossierPayload,
  success: DossierEvent,
  error: DossierNotFound,
  stream: true,
});

/** The Library's Notes: every Analyst note, newest first. */
export const AnalystNotesRpc = Rpc.make("analystNote.list", {
  payload: SubscribePayload,
  success: AnalystNotesEvent,
  stream: true,
});

export const NoteRpc = Rpc.make("note.watch", {
  payload: WatchNotePayload,
  success: NoteEvent,
  error: Schema.Union([DossierNotFound, NoteNotFound]),
  stream: true,
});

export const NoteHistoryRpc = Rpc.make("note.history", {
  payload: WatchNoteHistoryPayload,
  success: NoteHistoryEvent,
  error: Schema.Union([DossierNotFound, NoteNotFound]),
  stream: true,
});
export const NoteAtVersionRpc = Rpc.make("note.atVersion", {
  payload: WatchNoteVersionPayload,
  success: NoteAtVersionEvent,
  error: Schema.Union([DossierNotFound, NoteNotFound, NoteVersionNotFound]),
  stream: true,
});

// Commands: each carries a request id; the Host stamps who and which device
export const CreateDossierRpc = Rpc.make("dossier.create", {
  payload: CreateDossierPayload,
  success: Schema.Struct({ dossierId: DossierId }),
  error: Schema.Union([DataProvidersNotSetUp, ProvidersFailed]),
});
export const SetPinnedRpc = Rpc.make("dossier.setPinned", {
  payload: SetPinnedPayload,
  success: Schema.Void,
  error: DossierNotFound,
});

export const EditNoteRpc = Rpc.make("note.edit", {
  payload: EditNotePayload,
  success: EditNoteResult,
  error: Schema.Union([DossierNotFound, NoteNotFound, NoteEditRefused]),
});
export const RestoreNoteRpc = Rpc.make("note.restore", {
  payload: RestoreNotePayload,
  success: Schema.Void,
  error: Schema.Union([DossierNotFound, NoteNotFound]),
});

export const RestoreVersionRpc = Rpc.make("note.restoreVersion", {
  payload: RestoreVersionPayload,
  success: Schema.Void,
  error: Schema.Union([DossierNotFound, NoteNotFound, NoteVersionNotFound, NoteEditRefused]),
});

export const SetReviewRpc = Rpc.make("note.setReview", {
  payload: SetReviewPayload,
  success: Schema.Void,
  error: Schema.Union([DossierNotFound, NoteNotFound, NoteEditRefused]),
});

export const CreateAnalystNoteRpc = Rpc.make("analystNote.create", {
  payload: CreateAnalystNotePayload,
  success: CreateAnalystNoteResult,
  error: Schema.Union([DossierNotFound, AddCitationRefused]),
});
export const SetNoteCompaniesRpc = Rpc.make("analystNote.setCompanies", {
  payload: SetNoteCompaniesPayload,
  success: Schema.Void,
  error: Schema.Union([DossierNotFound, NoteNotFound, NoteEditRefused]),
});
export const DeleteAnalystNoteRpc = Rpc.make("analystNote.delete", {
  payload: DeleteAnalystNotePayload,
  success: Schema.Void,
  error: NoteNotFound,
});

export const FixCitationRpc = Rpc.make("citation.fix", {
  payload: FixCitationPayload,
  success: FixCitationResult,
  error: Schema.Union([DossierNotFound, NoteNotFound, CitationNotFound, CitationFixRefused]),
});

export const AddCitationRpc = Rpc.make("citation.add", {
  payload: AddCitationPayload,
  success: AddCitationResult,
  error: Schema.Union([DossierNotFound, NoteNotFound, AddCitationRefused]),
});

// Harness sessions
export const SessionOptionsRpc = Rpc.make("session.options", {
  payload: SessionOptionsPayload,
  success: SessionOptions,
  error: DossierNotFound,
});
export const SessionListRpc = Rpc.make("session.list", {
  payload: SubscribePayload,
  success: SessionListEvent,
  stream: true,
});
export const SessionRpc = Rpc.make("session.watch", {
  payload: WatchSessionPayload,
  success: SessionEvent,
  error: SessionNotFound,
  stream: true,
});
export const StartSessionRpc = Rpc.make("session.start", {
  payload: StartSessionPayload,
  success: Schema.Struct({ sessionId: SessionId }),
  error: Schema.Union([DossierNotFound, MethodNotFound, HarnessNotReady]),
});
export const AnswerRpc = Rpc.make("session.answer", {
  payload: AnswerPayload,
  success: Schema.Void,
  error: Schema.Union([SessionNotFound, SessionStateConflict]),
});
export const MessageRpc = Rpc.make("session.message", {
  payload: MessagePayload,
  success: Schema.Void,
  error: Schema.Union([SessionNotFound, SessionStateConflict, HarnessNotReady]),
});
export const StopSessionRpc = Rpc.make("session.stop", {
  payload: StopSessionPayload,
  success: Schema.Void,
  error: SessionNotFound,
});
export const ResumeSessionRpc = Rpc.make("session.resume", {
  payload: ResumeSessionPayload,
  success: Schema.Void,
  error: Schema.Union([SessionNotFound, SessionStateConflict, HarnessNotReady]),
});

/** Everything a Client can ask of a Host, over one WebSocket. */
export class HostRpcs extends RpcGroup.make(
  HostInfoRpc,
  FindCompanyRpc,
  ReadCitationRpc,
  PreviewFixRpc,
  CiteCandidatesRpc,
  HostStatusRpc,
  SidebarRpc,
  DossierRpc,
  AnalystNotesRpc,
  NoteRpc,
  NoteHistoryRpc,
  NoteAtVersionRpc,
  CreateDossierRpc,
  SetPinnedRpc,
  EditNoteRpc,
  RestoreNoteRpc,
  RestoreVersionRpc,
  SetReviewRpc,
  CreateAnalystNoteRpc,
  SetNoteCompaniesRpc,
  DeleteAnalystNoteRpc,
  FixCitationRpc,
  AddCitationRpc,
  SessionOptionsRpc,
  SessionListRpc,
  SessionRpc,
  StartSessionRpc,
  AnswerRpc,
  MessageRpc,
  StopSessionRpc,
  ResumeSessionRpc,
) {}
