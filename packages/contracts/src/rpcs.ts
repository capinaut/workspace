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
import {
  CaptureFieldNotePayload,
  CaptureFieldNoteResult,
  DeleteFieldNotePayload,
  DraftCitation,
  DraftCitationPayload,
  FieldNotesEvent,
  SetPrivatePayload,
} from "./field-notes.ts";
import { AddDossierMandatePayload, AddDossierMandateRefused, AddExampleMandatesPayload, CreateMandatePayload, CreateMandateResult } from "./mandate.ts";
import { HostInfo, HostStatusEvent } from "./host.ts";
import { CitationFixPreview, CitationFixRefused, FixCitationPayload, FixCitationResult, PreviewFixPayload } from "./citation-fix.ts";
import { CandidateSources, NoCompanyToSearch, PassageView, ReadPassagePayload, SearchDocumentsPayload } from "./candidate-source.ts";
import { CitationNotFound, CitationView, ReadCitationPayload } from "./citation-view.ts";
import { AddCitationPayload, AddCitationRefused, AddCitationResult, CiteCandidates, CiteCandidatesPayload } from "./cite-picker.ts";
import {
  EditNotePayload,
  EditNoteResult,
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
  AskSideQuestionPayload,
  DraftThesisPayload,
  RedraftThesisPayload,
  HarnessNotReady,
  MessagePayload,
  MandateNotFound,
  MethodNotFound,
  ResumeSessionPayload,
  SessionEvent,
  SessionId,
  SessionListEvent,
  SessionNotFound,
  SessionOptions,
  SessionOptionsPayload,
  SessionStateConflict,
  SideQuestionRefused,
  StartSessionPayload,
  StopSessionPayload,
  ThesisDraftRefused,
  WatchSessionPayload,
} from "./session.ts";
import { SubscribePayload } from "./subscription.ts";
import {
  DiscardThesisDraftPayload,
  DismissProposalPayload,
  EditThesisDraftPayload,
  EditThesisDraftResult,
  FileAtVersionEvent,
  MarkDeskItemPayload,
  ReplaceThesisDraftPayload,
  RestoreSignedThesisPayload,
  SignThesisPayload,
  SignThesisRefused,
  SignThesisResult,
  StartThesisDraftPayload,
  StartThesisDraftResult,
  ThesisDraftEditRefused,
  ThesisEvent,
  WatchThesisPayload,
} from "./thesis.ts";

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
/** Navigate to source on uncited text: the Dossier Issuer's documents searched for candidate sources. */
export const SearchDocumentsRpc = Rpc.make("document.search", {
  payload: SearchDocumentsPayload,
  success: CandidateSources,
  error: Schema.Union([DossierNotFound, NoteNotFound, NoCompanyToSearch, DataProvidersNotSetUp]),
});
/** A provider document opened at a search passage, with no citation: a candidate source in the viewer. */
export const ReadPassageRpc = Rpc.make("document.read", {
  payload: ReadPassagePayload,
  success: PassageView,
  error: DataProvidersNotSetUp,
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

/** What a pick writes in a Field Note that isn't saved yet. */
export const DraftCitationRpc = Rpc.make("citation.draft", {
  payload: DraftCitationPayload,
  success: DraftCitation,
  error: Schema.Union([DossierNotFound, AddCitationRefused]),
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

/** Every Dossier's Field Notes, for ⌘K. */
export const FieldNotesRpc = Rpc.make("fieldNote.list", {
  payload: SubscribePayload,
  success: FieldNotesEvent,
  stream: true,
});

export const NoteRpc = Rpc.make("note.watch", {
  payload: WatchNotePayload,
  success: NoteEvent,
  error: Schema.Union([DossierNotFound, NoteNotFound]),
  stream: true,
});

/** A Dossier's Thesis tab. */
export const ThesisRpc = Rpc.make("thesis.watch", {
  payload: WatchThesisPayload,
  success: ThesisEvent,
  error: DossierNotFound,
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
  success: FileAtVersionEvent,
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
export const CreateMandateRpc = Rpc.make("mandate.create", { payload: CreateMandatePayload, success: CreateMandateResult });
export const AddDossierMandateRpc = Rpc.make("dossier.addMandate", {
  payload: AddDossierMandatePayload,
  success: Schema.Void,
  error: Schema.Union([DossierNotFound, MandateNotFound, AddDossierMandateRefused]),
});
export const AddExampleMandatesRpc = Rpc.make("mandate.addExamples", { payload: AddExampleMandatesPayload, success: Schema.Void });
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

/** Writes a Field Note, creating its company's Dossier when it has none. */
export const CaptureFieldNoteRpc = Rpc.make("fieldNote.capture", {
  payload: CaptureFieldNotePayload,
  success: CaptureFieldNoteResult,
  error: Schema.Union([DossierNotFound, DataProvidersNotSetUp, ProvidersFailed]),
});
export const SetPrivateRpc = Rpc.make("fieldNote.setPrivate", {
  payload: SetPrivatePayload,
  success: Schema.Void,
  error: Schema.Union([DossierNotFound, NoteNotFound, NoteEditRefused]),
});
export const DeleteFieldNoteRpc = Rpc.make("fieldNote.delete", {
  payload: DeleteFieldNotePayload,
  success: Schema.Void,
  error: Schema.Union([DossierNotFound, NoteNotFound]),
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
export const AskSideQuestionRpc = Rpc.make("session.askSideQuestion", {
  payload: AskSideQuestionPayload,
  success: Schema.Struct({ sessionId: SessionId }),
  error: Schema.Union([DossierNotFound, NoteNotFound, SideQuestionRefused, HarnessNotReady]),
});
export const DraftThesisRpc = Rpc.make("session.draftThesis", {
  payload: DraftThesisPayload,
  success: Schema.Struct({ sessionId: SessionId }),
  error: Schema.Union([DossierNotFound, MandateNotFound, ThesisDraftRefused, HarnessNotReady]),
});

export const RedraftThesisRpc = Rpc.make("session.redraftThesis", {
  payload: RedraftThesisPayload,
  success: Schema.Struct({ sessionId: SessionId }),
  error: Schema.Union([DossierNotFound, ThesisDraftRefused, HarnessNotReady]),
});

export const StartThesisDraftRpc = Rpc.make("thesisDraft.start", {
  payload: StartThesisDraftPayload,
  success: StartThesisDraftResult,
  error: Schema.Union([DossierNotFound, MandateNotFound, ThesisDraftEditRefused]),
});
export const EditThesisDraftRpc = Rpc.make("thesisDraft.edit", {
  payload: EditThesisDraftPayload,
  success: EditThesisDraftResult,
  error: Schema.Union([DossierNotFound, ThesisDraftEditRefused]),
});
export const ReplaceThesisDraftRpc = Rpc.make("thesisDraft.replace", {
  payload: ReplaceThesisDraftPayload,
  success: StartThesisDraftResult,
  error: Schema.Union([DossierNotFound, ThesisDraftEditRefused]),
});
export const MarkDeskItemRpc = Rpc.make("thesisDraft.mark", {
  payload: MarkDeskItemPayload,
  success: Schema.Void,
  error: Schema.Union([DossierNotFound, ThesisDraftEditRefused]),
});
/** Signs a Thesis: all of what that writes, or nothing. */
export const SignThesisRpc = Rpc.make("thesis.sign", {
  payload: SignThesisPayload,
  success: SignThesisResult,
  error: Schema.Union([DossierNotFound, SignThesisRefused]),
});
export const RestoreSignedThesisRpc = Rpc.make("thesis.restoreSigned", {
  payload: RestoreSignedThesisPayload,
  success: Schema.Void,
  error: Schema.Union([DossierNotFound, SignThesisRefused]),
});
export const DiscardThesisDraftRpc = Rpc.make("thesisDraft.discard", {
  payload: DiscardThesisDraftPayload,
  success: Schema.Void,
  error: Schema.Union([DossierNotFound, ThesisDraftEditRefused]),
});
export const DismissProposalRpc = Rpc.make("proposal.dismiss", {
  payload: DismissProposalPayload,
  success: Schema.Void,
  error: Schema.Union([DossierNotFound, ThesisDraftEditRefused]),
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
  SearchDocumentsRpc,
  ReadPassageRpc,
  PreviewFixRpc,
  CiteCandidatesRpc,
  DraftCitationRpc,
  HostStatusRpc,
  SidebarRpc,
  DossierRpc,
  AnalystNotesRpc,
  FieldNotesRpc,
  NoteRpc,
  ThesisRpc,
  NoteHistoryRpc,
  NoteAtVersionRpc,
  CreateDossierRpc,
  SetPinnedRpc,
  EditNoteRpc,
  RestoreNoteRpc,
  RestoreVersionRpc,
  SetReviewRpc,
  CreateMandateRpc,
  AddExampleMandatesRpc,
  AddDossierMandateRpc,
  CreateAnalystNoteRpc,
  SetNoteCompaniesRpc,
  DeleteAnalystNoteRpc,
  CaptureFieldNoteRpc,
  SetPrivateRpc,
  DeleteFieldNoteRpc,
  FixCitationRpc,
  AddCitationRpc,
  SessionOptionsRpc,
  SessionListRpc,
  SessionRpc,
  StartSessionRpc,
  AskSideQuestionRpc,
  DraftThesisRpc,
  RedraftThesisRpc,
  StartThesisDraftRpc,
  ReplaceThesisDraftRpc,
  EditThesisDraftRpc,
  MarkDeskItemRpc,
  DiscardThesisDraftRpc,
  SignThesisRpc,
  RestoreSignedThesisRpc,
  DismissProposalRpc,
  AnswerRpc,
  MessageRpc,
  StopSessionRpc,
  ResumeSessionRpc,
) {}
