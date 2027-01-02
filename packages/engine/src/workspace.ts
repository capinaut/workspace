import { createHash, randomUUID } from "node:crypto";
import * as Effect from "effect/Effect";
import * as Stream from "effect/Stream";
import {
  AddCitationRefused,
  ANALYST_NOTES,
  type AnalystNoteSummary,
  type AnalystNotesView,
  type CreateAnalystNotePayload,
  type CreateAnalystNoteResult,
  type DraftEvidence,
  type AddCitationResult,
  type CiteCandidates,
  type CiteCandidatesPayload,
  type CitationPick,
  type CaptureFieldNotePayload,
  type CaptureFieldNoteResult,
  DataProvidersNotSetUp,
  DossierNotFound,
  type DossierView,
  type DraftCitation,
  type DraftCitationPayload,
  type FieldNoteInfo,
  type FieldNotesView,
  type FieldNoteSummary,
  type Citation,
  CitationNotFound,
  type CandidateSources,
  NoCompanyToSearch,
  type CitationView,
  type PassageView,
  type ReadPassagePayload,
  type SearchDocumentsPayload,
  type CitationFixPreview,
  CitationFixRefused,
  type PreviewFixPayload,
  type FixCitationResult,
  type CitationHealth,
  type EvidenceGroup,
  type EditNoteResult,
  type HealthCounts,
  type HistoryVersion,
  NoteEditRefused,
  type NoteHistory,
  NoteVersionNotFound,
  type SourceChange,
  NoteNotFound,
  type NoteAuthor,
  type NoteReview,
  type NoteStatus,
  type NoteSummary,
  type NoteView,
  type FindCompanyResult,
  type FileAtVersion,
  isDraftPath,
  isEditablePath,
  isFieldNote,
  isNotePath,
  isProposalPath,
  isSignedVersionPath,
  type MandateThesis,
  signedVersionOf,
  AddDossierMandateRefused,
  MandateNotFound,
  isThesisPath,
  latestFirst,
  lineBreakOf,
  placeOf,
  researchPathOf,
  type Price,
  quoteOfSelection,
  ProvidersFailed,
  type Resume,
  type SidebarView,
  type SubscriptionEvent,
  type TextChange,
  type LiveThesisSummary,
  SignThesisRefused,
  type Thesis,
  THESIS_PATH,
  type ThesisDocument,
  type ThesisDraftSummary,
  type ThesisProposalSummary,
  type ThesisView,
} from "@capinaut/contracts";
import {
  companiesChange, companiesIn, companiesOf as companiesOfNote, dossiersOf, isAnalystNote, isAnalystsFile, isCalcFile, isReadablePath, mergeCompanies, newNotePath, newNoteText,
} from "./analyst-notes.ts";
import { type DataProviders, ProvidersError } from "./data-providers.ts";
import { chooseDossierId } from "./dossier-id.ts";
import { type Marker, markersIn } from "./citation-check.ts";
import { type CitationHealthService, FLAGGED, healthOf, markerResult } from "./citation-health.ts";
import { type CitationFixer, type FixPlanned, makeCitationFixer, type PlannedFix } from "./citation-fix-service.ts";
import type { CandidateSearch } from "./candidate-sources.ts";
import type { CitationViewer, FilesAt } from "./citation-view.ts";
import { addDefinition, type CitePicker, labelFor, makeCitePicker, ownCalcsOf } from "./cite-picker.ts";
import type { NoteNotices } from "./note-notices.ts";
import { aboutFieldNote, fieldNoteFileOf, isPrivateFile, keepsWords, newFieldNotePath, newFieldNoteText, numbered } from "./field-notes.ts";
import { makeMandateTheses } from "./mandate-theses.ts";
import { exampleMandates, newMandatePath, newMandateText } from "./mandates.ts";
import { mandateRef } from "./thesis.ts";
import { readThesis } from "./thesis-file.ts";
import { draftPath, makeThesisDrafts, type ThesisDrafts } from "./thesis-drafts.ts";
import { deskItems, draftOfSigned, withoutConfirmed } from "./thesis-desk.ts";
import { isOpenProposal } from "./thesis-proposal.ts";
import { makeThesisVersions, type SignedVersion } from "./thesis-versions.ts";
import { makeThesisSigning, type ThesisSigning, type ThesisSigningOptions } from "./thesis-signing.ts";
import { type DeskMarks, makeDeskMarks } from "./desk-marks.ts";
import { countPassages, type FileVersion } from "./file-versions.ts";
import { fieldChange, readFrontMatter, stringField } from "./front-matter.ts";
import { noteNamed, noteTitle } from "./note-home.ts";
import { describeNote, type NoteDescription, parseCitations } from "./notes.ts";
import type { CreateOptions } from "./research-files.ts";
import { writeDossierFile } from "./research-folder.ts";
import type { DossierRecord, FileReview, Stamp, Store } from "./store.ts";
import { makeSubscriptionHub, type SubscriptionHub } from "./subscription-hub.ts";

/**
 * The Host's workspace: Dossiers and what Clients watch of them. It knows
 * nothing about connections; the caller passes who is acting.
 */
export interface Workspace {
  readonly findCompany: (query: string) => Effect.Effect<FindCompanyResult, DataProvidersNotSetUp | ProvidersFailed>;
  readonly createDossier: (
    input: { readonly issuerId: string; readonly listingId?: string | undefined },
    stamp: Stamp,
  ) => Effect.Effect<{ readonly dossierId: string }, DataProvidersNotSetUp | ProvidersFailed>;
  readonly setPinned: (dossierId: string, pinned: boolean, stamp: Stamp) => Effect.Effect<void, DossierNotFound>;
  readonly watchSidebar: (resume?: Resume) => Stream.Stream<SubscriptionEvent<SidebarView>>;
  readonly watchDossier: (dossierId: string, resume?: Resume) => Stream.Stream<SubscriptionEvent<DossierView>, DossierNotFound>;
  /** A Dossier's Thesis tab: its signed Thesis, or that it has none, the analyst's drafts and the proposals waiting. `path`: one of those to show in its place. */
  readonly watchThesis: (dossierId: string, path?: string, resume?: Resume) => Stream.Stream<SubscriptionEvent<ThesisView>, DossierNotFound>;
  /** The analyst's drafts of a Thesis, and going through one, or a proposal, at the review desk. */
  readonly drafts: Pick<ThesisDrafts, "start" | "replace" | "arrived" | "edit" | "mark" | "discard" | "dismiss">;
  /** Signs a Thesis, and puts one changed outside Sign back; refused when the Host can't (`WorkspaceOptions.signing`). */
  readonly signing: Pick<ThesisSigning, "sign" | "restore">;
  /** A Mandate's file changed, or a session's proposal can be shown now or no longer: the Theses are looked at again. */
  readonly refreshTheses: () => void;
  /** What a Thesis is drafted from: the latest evidence note of each Playbook, newest first. */
  readonly evidenceNotes: (dossierId: string) => ReadonlyArray<DraftEvidence>;
  /** Makes an empty Mandate, in a file named after it. */
  readonly createMandate: (input: { readonly name: string }, stamp: Stamp) => Effect.Effect<{ readonly path: string }>;
  /** Writes a Mandate in the Dossier's `dossier.md`, when it isn't there. */
  readonly addDossierMandate: (input: { readonly dossierId: string; readonly mandatePath: string }) => Effect.Effect<void, DossierNotFound | MandateNotFound | AddDossierMandateRefused>;
  /** Copies the Harness Pack's example Mandates in; one that's there stays as it is. */
  readonly addExampleMandates: (stamp: Stamp) => Effect.Effect<void>;
  /** `deviceId`: who is watching; when a device's last watch of a note ends, it has left the note, which ends its sitting. */
  readonly watchNote: (
    dossierId: string,
    path: string,
    resume?: Resume,
    deviceId?: string,
  ) => Stream.Stream<SubscriptionEvent<NoteView>, DossierNotFound | NoteNotFound>;
  /** The note's or calc file's versions, newest first. */
  readonly watchHistory: (
    dossierId: string,
    path: string,
    resume?: Resume,
  ) => Stream.Stream<SubscriptionEvent<NoteHistory>, DossierNotFound | NoteNotFound>;
  /** The note or calc file as it was at a version, with what that version changed. */
  readonly watchVersion: (
    dossierId: string,
    path: string,
    version: string,
    resume?: Resume,
  ) => Stream.Stream<SubscriptionEvent<FileAtVersion>, DossierNotFound | NoteNotFound | NoteVersionNotFound>;
  /** Puts a version's text back as a new version, the analyst's. */
  readonly restoreVersion: (
    input: { readonly dossierId: string; readonly path: string; readonly version: string },
    stamp: Stamp,
  ) => Effect.Effect<void, DossierNotFound | NoteNotFound | NoteVersionNotFound | NoteEditRefused>;
  /** What the document viewer shows for a citation in a note or calc file. */
  readonly readCitation: (input: {
    readonly dossierId: string;
    readonly path: string;
    readonly citationId: string;
    readonly figure?: string | undefined;
    readonly marker?: string | undefined;
    readonly asSigned?: string | undefined;
  }) => Effect.Effect<CitationView, DossierNotFound | NoteNotFound | CitationNotFound>;
  /** Navigate to source on uncited text: candidate sources in the Dossier Issuer's documents, those `path` cites first. */
  readonly searchDocuments: (
    input: SearchDocumentsPayload,
  ) => Effect.Effect<CandidateSources, DossierNotFound | NoteNotFound | NoCompanyToSearch | DataProvidersNotSetUp>;
  /** A provider document at a search passage, with no citation. */
  readonly readPassage: (input: ReadPassagePayload) => Effect.Effect<PassageView, DataProvidersNotSetUp>;
  /** What fixing a flagged citation would change, before it's applied. */
  readonly previewFix: (
    input: PreviewFixPayload,
  ) => Effect.Effect<CitationFixPreview, DossierNotFound | NoteNotFound | CitationNotFound | CitationFixRefused>;
  /**
   * Fixes a flagged citation as the preview at `base` showed it (`fingerprint`), as the analyst's
   * change to the file as it is: a version of its own.
   */
  readonly fixCitation: (
    input: PreviewFixPayload & { readonly base: ReadonlyArray<string>; readonly fingerprint: string },
    stamp: Stamp,
  ) => Effect.Effect<FixCitationResult, DossierNotFound | NoteNotFound | CitationNotFound | CitationFixRefused>;
  /** The cite picker's candidates for a note, ranked by the figure before the cursor or the one a fix fails on. */
  readonly citeCandidates: (input: CiteCandidatesPayload) => Effect.Effect<CiteCandidates, DossierNotFound | NoteNotFound | CitationNotFound>;
  /**
   * Adds a footnote holding the picked source block (or naming the picked calc or note) to a note
   * as the analyst's change, by the naming rules; an identical one already there is reused, and
   * nothing is written.
   */
  readonly addCitation: (
    input: { readonly dossierId: string; readonly path: string; readonly pick: CitationPick },
    stamp: Stamp,
  ) => Effect.Effect<AddCitationResult, DossierNotFound | NoteNotFound | AddCitationRefused>;
  readonly editNote: (
    input: { readonly dossierId: string; readonly path: string; readonly base: ReadonlyArray<string>; readonly changes: ReadonlyArray<TextChange> },
    stamp: Stamp,
  ) => Effect.Effect<EditNoteResult, DossierNotFound | NoteNotFound | NoteEditRefused>;
  /** Marks an evidence note reviewed or sets it back to draft, as the analyst saw it at `base`. */
  readonly setReview: (
    input: { readonly dossierId: string; readonly path: string; readonly base: ReadonlyArray<string>; readonly status: NoteStatus },
    stamp: Stamp,
  ) => Effect.Effect<void, DossierNotFound | NoteNotFound | NoteEditRefused>;
  /** Puts a note deleted on disk back; nothing to do when it's there. */
  readonly restoreNote: (
    input: { readonly dossierId: string; readonly path: string },
    stamp: Stamp,
  ) => Effect.Effect<void, DossierNotFound | NoteNotFound>;
  /** The Library's Notes: every Analyst note, newest first, and those deleted. */
  readonly watchAnalystNotes: (resume?: Resume) => Stream.Stream<SubscriptionEvent<AnalystNotesView>>;
  /** Writes a new Analyst note, in a file the Host names; with a passage, it starts by quoting and citing it. */
  readonly createAnalystNote: (
    input: Omit<CreateAnalystNotePayload, "requestId">,
    stamp: Stamp,
  ) => Effect.Effect<CreateAnalystNoteResult, DossierNotFound | AddCitationRefused>;
  /** The companies an Analyst note names, changed from those at `base`; changes made since stay. */
  readonly setNoteCompanies: (
    input: { readonly path: string; readonly base: ReadonlyArray<string>; readonly companies: ReadonlyArray<string> },
    stamp: Stamp,
  ) => Effect.Effect<void, DossierNotFound | NoteNotFound | NoteEditRefused>;
  /** Deletes an Analyst note; `restoreNote` puts it back. Nothing to do when it's deleted already. */
  readonly deleteAnalystNote: (input: { readonly path: string }, stamp: Stamp) => Effect.Effect<void, NoteNotFound>;
  /** Every Dossier's Field Notes, the latest to happen first, and those deleted. */
  readonly watchFieldNotes: (resume?: Resume) => Stream.Stream<SubscriptionEvent<FieldNotesView>>;
  /** Writes a Field Note in its company's Dossier, created first when there's none; again for the same request, it's the note made then. */
  readonly captureFieldNote: (
    input: Omit<CaptureFieldNotePayload, "requestId">,
    stamp: Stamp,
  ) => Effect.Effect<CaptureFieldNoteResult, DossierNotFound | DataProvidersNotSetUp | ProvidersFailed>;
  /** Makes a Field Note private, or no longer, by moving its file. */
  readonly setPrivate: (
    input: { readonly dossierId: string; readonly path: string; readonly private: boolean },
    stamp: Stamp,
  ) => Effect.Effect<void, DossierNotFound | NoteNotFound | NoteEditRefused>;
  /** Deletes a Field Note; `restoreNote` puts it back. Nothing to do when it's deleted already. */
  readonly deleteFieldNote: (
    input: { readonly dossierId: string; readonly path: string },
    stamp: Stamp,
  ) => Effect.Effect<void, DossierNotFound | NoteNotFound>;
  /** What a pick writes in a Field Note that isn't saved yet. */
  readonly draftCitation: (input: DraftCitationPayload) => Effect.Effect<DraftCitation, DossierNotFound | AddCitationRefused>;
}

const validChanges = (changes: ReadonlyArray<TextChange>, from: number, to: number) =>
  changes.every(
    (c, i) =>
      Number.isInteger(c.from) && Number.isInteger(c.to) && c.from >= from && c.from <= c.to && c.to <= to &&
      (i === 0 || (c.from >= changes[i - 1]!.to && c.from > changes[i - 1]!.from)),
  );

export interface WorkspaceOptions {
  readonly store: Store;
  /** Undefined when the Host has no gateway configuration. */
  readonly dataProviders: DataProviders | undefined;
  /** Where the Host looked for the gateway configuration, to say so. */
  readonly gatewayConfigPath: string;
  readonly researchFolder: string;
  readonly now?: () => Date;
  /** How long a fetched price is shown before it's fetched again. */
  readonly priceTtlMs?: number;
  /** Citation health; without it, citations carry none. */
  readonly health?: CitationHealthService;
  /** Reads cited documents for the viewer. */
  readonly citations?: CitationViewer;
  /** Searches documents for candidate sources, and opens them; without one, nothing is found. */
  readonly candidates?: CandidateSearch;
  /** Works out what fixing a flagged citation writes; without one, re-checks at a new spot can't read documents. */
  readonly fixer?: CitationFixer;
  /** The cite picker's candidates and what a pick writes; without one, sources aren't checked for the figure. */
  readonly picker?: CitePicker;
  /** Called once a Dossier is made, to read what its folder already holds. */
  readonly onDossierCreated?: (dossierId: string) => void;
  /** Called after the analyst edits a note, to write it out. */
  readonly onNoteEdited?: (dossierId: string, path: string) => void;
  /** Writes a note deleted on disk back, as `author`'s change; false if there's nothing to restore. */
  readonly restoreFile?: (dossierId: string, path: string, author: NoteAuthor) => boolean;
  /** Writes a new file, as `author`'s change; false when there's one by that name. */
  readonly createFile?: (dossierId: string, path: string, text: string, author: NoteAuthor, options?: CreateOptions) => boolean;
  /** Moves a Field Note's file in or out of `field-notes/private/`, as `author`'s change; false when it's deleted. */
  readonly moveFile?: (dossierId: string, path: string, isPrivate: boolean, author: NoteAuthor, requestId?: string) => boolean;
  /** Deletes a file, as `author`'s change. */
  readonly removeFile?: (dossierId: string, path: string, author: NoteAuthor) => void;
  /** What signing a Thesis writes with; without it, nothing can be signed. */
  readonly signing?: Pick<ThesisSigningOptions, "files" | "signatures" | "suggestedSigner">;
  /** What notes say about session writes that kept the analyst's text. */
  readonly notices?: NoteNotices;
  /** What was marked right at the review desk; without one, it's kept in memory. */
  readonly marks?: DeskMarks;
  /** What a device is called. */
  readonly deviceLabel?: (deviceId: string) => string | undefined;
  /** What a Harness session is called in a note's history: its Method. */
  readonly sessionName?: (sessionId: string) => string | undefined;
  /** Whether an open proposal can be shown yet (`Sessions.offers`); without it, all are. */
  readonly proposalOffered?: (dossierId: string, path: string) => boolean;
  /** The session that wrote a proposal (`Sessions.draftedBy`). */
  readonly draftedBy?: (dossierId: string, path: string) => { readonly sessionId: string; readonly proposalPath: string } | undefined;
}

/** A sitting of the analyst's ends after this long without an edit. */
const SITTING_PAUSE_MS = 10 * 60 * 1000;
/** A watch that comes back this soon after the last one ended is a reconnect, not a return to the note. */
const RECONNECT_MS = 30 * 1000;

const COUNTED = new Set(["provider", "calc"]);
/** Evidence notes are reviewed; calc files and the analyst's own notes aren't. */
const reviewable = (dossierId: string, path: string) => dossierId !== ANALYST_NOTES && path.startsWith("notes/");
const noHealth = (): { -readonly [K in keyof HealthCounts]: number } => ({ verified: 0, toCheck: 0, broken: 0, couldntCheck: 0, checking: 0 });

/** Each footnote's markers in a text, in the order they appear, each with its key (`Marker.key`), counted or not. */
const markersOf = (text: string, citations: ReadonlyArray<Citation>): ReadonlyMap<string, ReadonlyArray<Marker>> =>
  new Map(citations.map((c) => [c.id, markersIn(text, c.id)] as const));
type Markers = ReturnType<typeof markersOf>;

/**
 * The analyst's review mark, with each source block as it read in the version
 * they reviewed, and the markers that version had.
 */
type Mark = FileReview & { readonly sources: ReadonlyMap<string, string>; readonly markers: ReadonlySet<string> };

const toProvidersFailed = (error: unknown) =>
  error instanceof ProvidersError
    ? new ProvidersFailed({ problems: [...error.problems] })
    : new ProvidersFailed({ problems: [{ provider: "gateway", message: String(error) }] });

export const makeWorkspace = (options: WorkspaceOptions): Effect.Effect<Workspace> =>
  Effect.gen(function* () {
    const { store, dataProviders } = options;
    const now = options.now ?? (() => new Date());
    const priceTtlMs = options.priceTtlMs ?? 15 * 60 * 1000;
    const notSetUp = new DataProvidersNotSetUp({ configPath: options.gatewayConfigPath });

    const picker =
      options.picker ?? makeCitePicker({ store, reader: undefined, health: options.health, researchFolder: options.researchFolder, now });
    const fixer = options.fixer ?? makeCitationFixer({ store, reader: undefined, health: options.health, now, picker });
    const marks = options.marks ?? makeDeskMarks();
    const signatures = options.signing?.signatures;
    const versions = makeThesisVersions({ store, signatures });
    const mandateTheses = makeMandateTheses({ store, signatures, researchFolder: options.researchFolder });
    const drafts = makeThesisDrafts({
      versions,
      theses: mandateTheses,
      store,
      marks,
      health: options.health,
      researchFolder: options.researchFolder,
      create: (dossierId, path, text, stamp, by) => {
        const author: NoteAuthor = by ?? { _tag: "Analyst", device: stamp.deviceId };
        if (options.createFile) return options.createFile(dossierId, path, text, author, { requestId: stamp.requestId, again: true });
        store.writeFile(dossierId, path, text, author, now(), stamp.requestId ? { requestId: stamp.requestId } : {});
        return true;
      },
      change: (dossierId, path, changes, stamp) => {
        const heads = store.fileHeads(dossierId, path)!;
        store.editFile(
          dossierId, path, heads, changes, { _tag: "Analyst", device: stamp.deviceId },
          { at: now(), sitting: sittingFor(`${dossierId}/${path}/${stamp.deviceId}`), ...(stamp.requestId ? { requestId: stamp.requestId } : {}) },
        );
        options.onNoteEdited?.(dossierId, path);
        clearNotice(dossierId, path, heads);
      },
      rewrite: (dossierId, path, text, by, stamp) => {
        store.writeFileAt(dossierId, path, store.fileHeads(dossierId, path)!, text, by, now(), stamp?.requestId ? { requestId: stamp.requestId } : {});
        // The analyst's next edit is a version of its own.
        for (const key of sittings.keys()) if (key.startsWith(`${dossierId}/${path}/`)) sittings.delete(key);
        options.onNoteEdited?.(dossierId, path);
      },
      remove: (dossierId, path, by) => remove(dossierId, path, by),
      offered: (dossierId, path) => options.proposalOffered?.(dossierId, path) !== false,
      draftedBy: (dossierId, path) => options.draftedBy?.(dossierId, path),
      today: () => now().toISOString().slice(0, 10),
    });
    const signing = options.signing === undefined ? undefined : makeThesisSigning({
      ...options.signing,
      store,
      theses: mandateTheses,
      marks,
      health: options.health,
      researchFolder: options.researchFolder,
      checked: (dossierId, path) => {
        const entry = describe(dossierId, path);
        const results = options.health?.results(dossierId, path)?.byId;
        return options.health === undefined ? [] : (entry?.description.citations ?? []).filter((c) => COUNTED.has(c.kind)).flatMap(({ id }) =>
          (entry!.markers.get(id) ?? []).map(({ at, key }) => ({ citationId: id, at, result: markerResult(results?.get(id), key) })),
        );
      },
      problemsOf: (text) => thesisOf(text)?.problems.map((p) => p.message) ?? [],
      now,
    });
    const prices = new Map<string, { readonly price: Price | null; readonly at: number }>();
    const fetching = new Set<string>();

    const primaryListing = (record: DossierRecord) =>
      record.listings.find((l) => l.listingId === record.primaryListingId) ?? record.listings[0];

    const sidebarView = (): SidebarView => ({
      pinned: store.pinned().flatMap((dossierId) => {
        const record = store.dossier(dossierId);
        if (record === undefined) return [];
        const ticker = primaryListing(record)?.ticker;
        return [{ dossierId, name: record.name, ...(ticker ? { ticker } : {}) }];
      }),
    });

    /** What a file is in: a Dossier, or the Analyst notes; undefined when there's no such Dossier. */
    type Home = { readonly id: string; readonly name: string };
    const analystNotes: Home = { id: ANALYST_NOTES, name: "Notes" };
    const homeOf = (dossierId: string): Home | undefined => (dossierId === ANALYST_NOTES ? analystNotes : store.dossier(dossierId));

    const companiesOf = (text: string) => companiesOfNote(store, text);

    const isPrivate = (dossierId: string, path: string) => isPrivateFile(store.fileAt(dossierId, path));

    /** A note's text; a note deleted on disk keeps its last text. */
    const textOf = (dossierId: string, path: string) => store.fileText(dossierId, path) ?? store.removedText(dossierId, path);

    /** The file a Client names, and what it's in. `text`: none when it was deleted, though its last text can be opened. */
    const fileAt = (dossierId: string, path: string) =>
      Effect.gen(function* () {
        const home = homeOf(dossierId);
        if (home === undefined) return yield* new DossierNotFound({ dossierId });
        if (!isReadablePath(dossierId, path) || textOf(dossierId, path) === undefined) return yield* new NoteNotFound({ dossierId, path });
        return { home, text: store.fileText(dossierId, path) };
      });
    /** The same, to change: a Dossier's note is only read from the Analyst notes (its calc files a fix can change). */
    const ownFileAt = (dossierId: string, path: string) =>
      dossierId === ANALYST_NOTES && !isAnalystsFile(dossierId, path) ? Effect.fail(new NoteNotFound({ dossierId, path })) : fileAt(dossierId, path);

    /** Writes a new file of the analyst's own; false when one on disk the Host hasn't read yet has the name. */
    const createOwn = (path: string, text: string, author: NoteAuthor): boolean => {
      if (options.createFile) return options.createFile(ANALYST_NOTES, path, text, author);
      store.writeFile(ANALYST_NOTES, path, text, author, now());
      return true;
    };

    /** Deletes one of the analyst's own notes; nothing when it's deleted already. */
    const deleteOwn = (dossierId: string, path: string, stamp: Stamp) => remove(dossierId, path, { _tag: "Analyst", device: stamp.deviceId });
    const remove = (dossierId: string, path: string, author: NoteAuthor) => {
      if (store.fileText(dossierId, path) === undefined) return;
      if (options.removeFile) options.removeFile(dossierId, path, author);
      else store.removeFile(dossierId, path, author, now());
    };

    // Parsing a note and reading its history is cached until the file changes.
    const described = new Map<
      string,
      { version: string; summary: Omit<NoteSummary, "health" | "review">; description: NoteDescription; markers: Markers; mark: Mark | undefined }
    >();
    const describe = (dossierId: string, path: string) => {
      const key = `${dossierId}/${path}`;
      const version = store.fileVersion(dossierId, path);
      const text = textOf(dossierId, path);
      if (version === undefined || text === undefined) return undefined;
      const cached = described.get(key);
      if (cached?.version === version) return cached;
      const description = describeNote(path, text);
      const markers = markersOf(text, description.citations);
      const history = store.fileHistory(dossierId, path);
      const summary: Omit<NoteSummary, "health" | "review"> = {
        path,
        title: noteTitle(dossierId, path, text),
        ...(description.playbook ? { playbook: description.playbook } : {}),
        status: description.status,
        writtenBy: history[0]?.author ?? { _tag: "Disk" },
        writtenAt: history[0]?.at ?? new Date(0).toISOString(),
        updatedAt: history.at(-1)?.at ?? new Date(0).toISOString(),
        // The markers health counts, so the Evidence tab and the Dossier's counts agree.
        citationCount: description.citations.filter((c) => COUNTED.has(c.kind)).reduce((n, c) => n + (markers.get(c.id)?.length ?? 0), 0),
      };
      // The analyst's mark counts while the note still says reviewed: a change on disk that set it to draft has
      // undone it (a session's write keeps the status the analyst set: analyst-guard.ts).
      const last = reviewable(dossierId, path) && description.status === "reviewed" ? store.fileReview(dossierId, path) : undefined;
      const reviewedText = last?.status === "reviewed" && last.author._tag === "Analyst" ? store.fileTextAt(dossierId, path, last.seen) : undefined;
      const reviewed = reviewedText === undefined ? undefined : describeNote(path, reviewedText).citations;
      const mark =
        last !== undefined && reviewedText !== undefined && reviewed !== undefined
          ? {
              ...last,
              sources: new Map(reviewed.map((c) => [c.id, c.text])),
              markers: new Set([...markersOf(reviewedText, reviewed).values()].flatMap((markers) => markers.map((m) => m.key))),
            }
          : undefined;
      const entry = { version, summary, description, markers, mark };
      described.set(key, entry);
      return entry;
    };

    /**
     * Each counted citation's health, and each of its markers' own; citations of the
     * analyst's own notes carry none. Until the recheck after a change, each marker keeps
     * its result from before by its key; one with none (added, or its passage changed) is "checking".
     */
    /** Every footnote's markers, with their keys so each mark can be opened; health for those it counts. */
    // `live`: one without a result is being checked; else it isn't known.
    const withHealth = (dossierId: string, path: string, citations: ReadonlyArray<Citation>, markers: Markers, live = true): Array<Citation> => {
      const results = options.health?.results(dossierId, path);
      const checking: CitationHealth = { state: "checking" };
      return citations.map((citation) => {
        if (options.health === undefined || !COUNTED.has(citation.kind)) {
          return { ...citation, markers: (markers.get(citation.id) ?? []).map(({ at, key, stretch }) => ({ at, key, stretch })) };
        }
        const result = results?.byId.get(citation.id);
        const unknown = live ? { health: checking } : {};
        return {
          ...citation,
          ...(result === undefined ? unknown : { health: healthOf(result) }),
          markers: (markers.get(citation.id) ?? []).map(({ at, key, stretch }) => {
            const own = markerResult(result, key);
            return { at, key, stretch, ...(own === undefined ? unknown : { health: healthOf(own) }) };
          }),
        };
      });
    };

    /** Markers count, each once; a footnote nothing references isn't counted. */
    const countsOf = (citations: ReadonlyArray<Citation>): HealthCounts => {
      const counts = noHealth();
      for (const citation of citations) for (const marker of citation.markers ?? []) if (marker.health) counts[marker.health.state] += 1;
      return counts;
    };

    /** A footnote flagged as marks from before markers were judged one by one saw it: none of its markers verify. */
    const footnoteFlagged = (c: Citation) =>
      (c.markers ?? []).length === 0
        ? c.health !== undefined && FLAGGED.has(c.health.state)
        : c.markers!.some((m) => FLAGGED.has(m.health?.state ?? "")) && !c.markers!.some((m) => m.health?.state === "verified");

    /** The flagged markers, by key. */
    const flaggedMarkers = (citations: ReadonlyArray<Citation>) =>
      citations.flatMap((c) => (c.markers ?? []).flatMap((m) => (FLAGGED.has(m.health?.state ?? "") ? [m.key] : [])));

    /**
     * The analyst's review, changed since when a session or the disk changed the note, or a
     * marker became flagged on a recheck: one the version they reviewed had, with its source
     * reading as it did then. A marker or source the analyst added or changed since is their own
     * edit, which keeps it. A mark from before markers were judged one by one lists footnotes, and
     * is read as it was made: a footnote was flagged only when none of its markers verified.
     */
    const reviewOf = (mark: Mark | undefined, citations: ReadonlyArray<Citation>): NoteReview | undefined => {
      if (mark === undefined) return undefined;
      const flaggedThen = new Set(mark.flagged);
      const device = mark.author._tag === "Analyst" ? mark.author.device : undefined;
      const flaggedSince = citations.some(
        (c) =>
          mark.sources.get(c.id) === c.text &&
          !flaggedThen.has(c.id) &&
          (mark.byMarker
            ? (c.markers ?? []).some((m) => FLAGGED.has(m.health?.state ?? "") && mark.markers.has(m.key) && !flaggedThen.has(m.key))
            : footnoteFlagged(c)),
      );
      return {
        ...(device ? { device } : {}),
        at: mark.at,
        version: mark.version,
        changedSince: mark.changedSince || flaggedSince,
      };
    };

    const summaryOf = (dossierId: string, path: string): NoteSummary | undefined => {
      const entry = describe(dossierId, path);
      if (entry === undefined) return undefined;
      const citations = withHealth(dossierId, path, entry.description.citations, entry.markers);
      const review = reviewOf(entry.mark, citations);
      return { ...entry.summary, ...(review ? { review } : {}), health: countsOf(citations) };
    };

    /** The latest note per Playbook (or per title, for a note without one), newest first. */
    const evidenceOf = (dossierId: string): Array<EvidenceGroup> => {
      const groups = new Map<string, Array<NoteSummary>>();
      for (const path of store.files(dossierId)) {
        if (!path.startsWith("notes/")) continue;
        const summary = summaryOf(dossierId, path);
        if (summary === undefined) continue;
        const key = summary.playbook ?? summary.title;
        groups.set(key, [...(groups.get(key) ?? []), summary]);
      }
      const newestFirst = (a: NoteSummary, b: NoteSummary) => b.writtenAt.localeCompare(a.writtenAt) || b.path.localeCompare(a.path);
      return [...groups.entries()]
        .map(([playbook, notes]) => {
          const [latest, ...earlier] = notes.sort(newestFirst);
          return { playbook, latest: latest!, earlier };
        })
        .sort((a, b) => newestFirst(a.latest, b.latest));
    };

    /** The Analyst notes, newest first: those there, or those deleted. */
    const analystNotesWhere = (deleted: boolean): Array<AnalystNoteSummary> =>
      store
        .files(ANALYST_NOTES, { removed: true })
        .filter((path) => isAnalystNote(ANALYST_NOTES, path) && (store.fileText(ANALYST_NOTES, path) === undefined) === deleted)
        .flatMap((path) => {
          const summary = summaryOf(ANALYST_NOTES, path);
          const text = textOf(ANALYST_NOTES, path);
          if (summary === undefined || text === undefined) return [];
          const { title, writtenAt, updatedAt, citationCount, health } = summary;
          return [{ path, title, companies: companiesOf(text), writtenAt, updatedAt, citationCount, health }];
        })
        .sort(latestFirst);
    const analystNotesView = (): AnalystNotesView => ({
      notes: analystNotesWhere(false),
      deleted: analystNotesWhere(true),
      companies: store
        .dossierIds()
        .flatMap((id) => store.dossier(id) ?? [])
        .map(({ id, name }) => ({ dossierId: id, name }))
        .sort((a, b) => a.name.localeCompare(b.name)),
    });

    /** A Dossier's Field Notes: those there, or those deleted. */
    const fieldNotesWhere = (record: DossierRecord, deleted: boolean): Array<FieldNoteSummary> =>
      store.files(record.id, { removed: true }).flatMap((path) => {
        if (!isFieldNote(path) || (store.fileText(record.id, path) === undefined) !== deleted) return [];
        const summary = summaryOf(record.id, path);
        const text = textOf(record.id, path);
        if (summary === undefined || text === undefined) return [];
        const { title, writtenAt, updatedAt, citationCount, health } = summary;
        return [{
          dossierId: record.id, dossierName: record.name, path, title, ...aboutFieldNote(path, text), private: isPrivate(record.id, path),
          writtenAt, updatedAt, citationCount, health,
        }];
      });
    const fieldNotesView = (): FieldNotesView => {
      const records = store.dossierIds().flatMap((id) => store.dossier(id) ?? []);
      const where = (deleted: boolean) => records.flatMap((record) => fieldNotesWhere(record, deleted)).sort(latestFirst);
      return { notes: where(false), deleted: where(true) };
    };

    /** The notes that cite a Field Note, wherever its file was then. */
    const citedBy = (dossierId: string, path: string): FieldNoteInfo["citedBy"] =>
      [dossierId, ANALYST_NOTES].flatMap((id) =>
        store.files(id).flatMap((p) => {
          if (!isNotePath(p)) return [];
          const entry = describe(id, p);
          const cites = (entry?.description.citations ?? []).filter((c) => {
            if (c.kind !== "note") return false;
            const named = noteNamed(store, c.fields["note"] ?? "");
            return named?.dossierId === dossierId && named.path === path;
          });
          return cites.length > 0 ? [{ dossierId: id, path: p, title: entry!.summary.title, keepsWords: cites.some((c) => keepsWords(c.fields)) }] : [];
        }),
      );

    const noteView = (home: Home, path: string): NoteView | undefined => {
      const entry = describe(home.id, path);
      const text = textOf(home.id, path);
      if (entry === undefined || text === undefined) return undefined;
      const notice = options.notices?.kept(home.id, path);
      // A Thesis or a proposal isn't edited here, which is what clears a note's: its own goes once the file changes again.
      const kept = notice && (isThesisPath(path) || isProposalPath(path)) && notice.version?.join() !== store.fileHeads(home.id, path)?.join() ? undefined : notice;
      const authorship = store.authorship(home.id, path);
      const devices = labelsOf(authorship.map((r) => r.author));
      const citations = withHealth(home.id, path, entry.description.citations, entry.markers);
      const review = reviewOf(entry.mark, citations);
      const removed = store.fileText(home.id, path) === undefined;
      const removedBy = removed ? store.fileVersions(home.id, path).at(-1)?.author : undefined;
      return {
        ...entry.summary,
        ...(review ? { review } : {}),
        health: countsOf(citations),
        dossierId: home.id,
        dossierName: home.name,
        version: [...(store.fileHeads(home.id, path) ?? [])],
        latestVersion: store.fileVersions(home.id, path).at(-1)?.id ?? "",
        revision: store.fileRevision(home.id, path) ?? 0,
        ...(entry.description.method ? { method: entry.description.method } : {}),
        text,
        bodyStart: entry.description.bodyStart,
        authorship: [...authorship],
        citations,
        devices,
        ...(isAnalystNote(home.id, path) ? { companies: companiesOf(text) } : {}),
        ...(home.id !== ANALYST_NOTES && isFieldNote(path)
          ? { fieldNote: { ...aboutFieldNote(path, text), private: isPrivate(home.id, path), citedBy: citedBy(home.id, path) } }
          : {}),
        removed,
        ...(removedBy ? { removedBy } : {}),
        ...(kept ? { analystTextKept: { ...(kept.sessionId ? { sessionId: kept.sessionId } : {}), at: kept.at, characters: kept.characters, ...(kept.undone ? { undone: kept.undone } : {}) } } : {}),
      };
    };

    /** A Thesis's fields, with its Mandate looked up; undefined when the file isn't a Thesis. `expected`: what its file should be. */
    const thesisOf = (text: string, expected: "thesis" | "thesis-proposal" | "thesis-draft" = "thesis"): Thesis | undefined => {
      const fields = readThesis(text);
      if (fields === undefined) return undefined;
      const { cited: _, kind, mandatePath, problems: found, ...rest } = fields;
      const problems: Thesis["problems"] =
        kind === undefined || kind === expected ? found : [{ field: "kind", message: `Its kind is “${kind}”. ${expected === "thesis-draft" ? "A draft says “kind: thesis-draft” and “status: draft”" : "A signed Thesis says “kind: thesis” and “status: signed”"}.` }, ...found];
      if (mandatePath === undefined) return { ...rest, problems };
      const { found: there, ...mandate } = mandateRef(options.researchFolder, mandatePath);
      return { ...rest, mandate, problems: there ? problems : [...problems, { field: "mandate", message: `Its Mandate, ${mandatePath}, isn’t in the research folder.` }] };
    };
    const kindAt = (path: string) => (isProposalPath(path) ? "thesis-proposal" : isDraftPath(path) ? "thesis-draft" : "thesis");
    /** A `thesis.md` that doesn't say it's a Thesis: its front matter, when it has any, is shown as written. */
    const noFields = (frontMatter: string): Thesis => ({
      signed: false, pillars: [], killCriteria: [], catalysts: [], questions: [],
      other: frontMatter === "" ? [] : [{ name: "Front matter", text: frontMatter }],
      problems: [{
        message: `Its fields can’t be read: the file doesn’t start with front matter that says “kind: thesis”. ${frontMatter === "" ? "The text below is the whole file." : "What it starts with is at the end of this page, as written."}`,
      }],
    });

    const thesisDocument = (record: DossierRecord, path: string): ThesisDocument | undefined => {
      const view = noteView(record, path);
      if (view === undefined) return undefined;
      const { status: _status, review: _review, playbook: _playbook, method: _method, companies: _companies, fieldNote: _fieldNote, ...file } = view;
      const thesis = thesisOf(file.text, kindAt(path)) ?? noFields(file.text.slice(0, file.bodyStart).trim());
      if (isThesisPath(path)) {
        const changed = file.removed ? undefined : signing?.changedSince(record.id, path);
        const sign = changed && signing?.check(record.id, path);
        return { ...file, thesis, parts: deskItems(file.text, undefined, {}), ...(changed ? { changedSinceSigning: { version: changed.version } } : {}), ...(sign ? { sign } : {}) };
      }
      const desk = drafts.desk(record.id, path, file.text);
      // One beside another draft is only read.
      const sign = desk.otherDraft === undefined ? signing?.check(record.id, path) : undefined;
      return { ...file, thesis: withoutConfirmed(thesis, desk.items), desk, ...(sign ? { sign } : {}) };
    };
    /** An earlier signed version, as it was signed. Its citations say what was found of them then: they aren't checked again. */
    const earlierDocument = (record: DossierRecord, path: string): ThesisDocument | undefined => {
      const signed = versions.at(record.id, path);
      const thesis = signed && thesisOf(signed.text);
      if (signed === undefined || thesis === undefined) return undefined;
      const { text } = signed;
      const description = describeNote(path, text);
      const markers = markersOf(text, description.citations);
      const citations = withHealth(record.id, path, description.citations, markers, false);
      const at = signed.signedAt ?? "";
      return {
        path, title: noteTitle(record.id, path, text), writtenBy: { _tag: "Analyst" }, writtenAt: at, updatedAt: at,
        citationCount: description.citations.filter((c) => COUNTED.has(c.kind)).reduce((n, c) => n + (markers.get(c.id)?.length ?? 0), 0),
        health: countsOf(citations), dossierId: record.id, dossierName: record.name, version: [], latestVersion: "", revision: 0,
        text, bodyStart: description.bodyStart, authorship: [], citations, devices: {}, removed: false, thesis,
        earlier: { version: signed.version, kept: signed.signature !== undefined }, parts: deskItems(text, undefined, {}),
      };
    };
    /** The analyst's drafts, the last changed first. */
    const draftsOf = (dossierId: string): Array<ThesisDraftSummary> =>
      store
        .files(dossierId)
        .flatMap((path) => {
          const text = isDraftPath(path) ? store.fileText(dossierId, path) : undefined;
          if (text === undefined) return [];
          const thesis = thesisOf(text, "thesis-draft");
          return [{
            path, updatedAt: describe(dossierId, path)?.summary.updatedAt ?? "",
            ...(thesis?.mandate ? { mandate: thesis.mandate } : {}), ...(thesis?.verdict ? { verdict: thesis.verdict } : {}), ...(thesis?.fromProposal ? { fromProposal: thesis.fromProposal } : {}),
          }];
        })
        .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt) || a.path.localeCompare(b.path));
    /** A Dossier's Thesis proposals waiting for the analyst, newest first. */
    const proposalsOf = (dossierId: string): Array<ThesisProposalSummary> =>
      store
        .files(dossierId)
        .flatMap((path) => {
          const text = isProposalPath(path) ? store.fileText(dossierId, path) : undefined;
          if (text === undefined || !isOpenProposal(text) || options.proposalOffered?.(dossierId, path) === false) return [];
          const thesis = thesisOf(text, "thesis-proposal");
          const writtenAt = describe(dossierId, path)?.summary.updatedAt ?? "";
          return [{ path, ...(thesis?.mandate ? { mandate: thesis.mandate } : {}), ...(thesis?.verdict ? { verdict: thesis.verdict } : {}), writtenAt }];
        })
        .sort((a, b) => b.writtenAt.localeCompare(a.writtenAt) || b.path.localeCompare(a.path));
    /** The signed file of the Mandate a Thesis tab is for: what's at `path` is its Thesis, or that isn't there. */
    const thesisFileAt = (dossierId: string, path: string | undefined): string => {
      const there = mandateTheses.of(dossierId);
      const named = path === undefined ? undefined : (signedVersionOf(path)?.thesisPath ?? (isThesisPath(path) ? path : undefined));
      if (path !== undefined && named === undefined) return mandateTheses.fileFor(dossierId, readThesis(textOf(dossierId, path) ?? "")?.mandatePath);
      return there.find((t) => t.path === named)?.path ?? there[0]?.path ?? THESIS_PATH;
    };
    /** What's for a Mandate, of drafts or proposals; what names none is with the Dossier's first. */
    const forFile = <A extends { readonly mandate?: { readonly path: string } | undefined }>(dossierId: string, file: string, all: ReadonlyArray<A>): ReadonlyArray<A> => {
      const there = mandateTheses.of(dossierId);
      const at = there.findIndex((t) => t.path === file);
      return all.filter((x) => (x.mandate === undefined ? at <= 0 : x.mandate.path === there[at]?.mandatePath));
    };
    /** A Mandate's signed Thesis, or what's at `path`: a draft, or a proposal while it waits. One the analyst has a draft from opens as that draft. */
    const thesisView = (record: DossierRecord, path?: string): ThesisView => {
      const proposals = proposalsOf(record.id);
      const made = draftsOf(record.id);
      const file = thesisFileAt(record.id, path);
      const signed = versions.of(record.id, file);
      const shown = path === undefined || isThesisPath(path) ? file : (made.find((d) => d.path === path || d.fromProposal === path)?.path ?? proposals.find((p) => p.path === path)?.path);
      const document = path !== undefined && isSignedVersionPath(path) ? earlierDocument(record, path) : shown === undefined ? undefined : thesisDocument(record, shown);
      return {
        dossierId: record.id, file, ...(document ? { document } : {}), proposals: forFile(record.id, file, proposals), drafts: forFile(record.id, file, made),
        versions: signed.map(({ version, path, text, signedAt }) => {
          const { verdict, conviction } = readThesis(text)!;
          return { version, path, ...(signedAt ? { signedAt } : {}), ...(verdict ? { verdict } : {}), ...(conviction ? { conviction } : {}) };
        }),
      };
    };

    /** The Dossier's files as a signed version has them: its own text, and what it cites as it was then; as they are now where that isn't known. */
    const filesAsSigned = (signed: SignedVersion): FilesAt => (dossierId, path) =>
      path === signed.path ? { text: signed.text } : (versions.fileAsSigned(signed, dossierId, path) ?? { text: store.fileText(dossierId, path) });

    /** A live Thesis for the Dossier's header: signed, and there. As it was signed: a change outside Sign isn't the analyst's call. */
    const liveThesisOf = (dossierId: string, file: string): LiveThesisSummary | undefined => {
      const text = signing?.changedSince(dossierId, file)?.text ?? store.fileText(dossierId, file);
      const thesis = text === undefined ? undefined : thesisOf(text);
      if (thesis?.signed !== true) return undefined;
      const { verdict, conviction, valuation, version, signedAt } = thesis;
      return {
        ...(verdict ? { verdict } : {}), ...(conviction ? { conviction } : {}), ...(valuation?.fairValue !== undefined ? { fairValue: valuation.fairValue } : {}),
        ...(version !== undefined ? { version } : {}), ...(signedAt ? { signedAt } : {}),
      };
    };
    /** The Dossier's Mandates, each with its Thesis and what's waiting to be its next version. */
    const thesesOf = (dossierId: string): Array<MandateThesis> => {
      const [drafts, proposals] = [draftsOf(dossierId), proposalsOf(dossierId)];
      return mandateTheses.of(dossierId).map(({ mandatePath, path: file }) => {
        const live = liveThesisOf(dossierId, file);
        const draft = forFile(dossierId, file, drafts)[0]?.path;
        const named = mandatePath === undefined ? undefined : mandateRef(options.researchFolder, mandatePath);
        return {
          file, ...(named ? { mandate: { path: named.path, name: named.name } } : {}), ...(live ? { live } : {}), ...(draft ? { draft } : {}),
          proposals: forFile(dossierId, file, proposals).map((p) => p.path),
        };
      });
    };

    const labelsOf = (authors: Iterable<NoteAuthor>) => {
      const devices: Record<string, string> = {};
      for (const author of authors) {
        const id = author._tag === "Analyst" ? author.device : undefined;
        if (id === undefined || id in devices) continue;
        const label = options.deviceLabel?.(id);
        if (label !== undefined) devices[id] = label;
      }
      return devices;
    };

    // A version's line only changes while the version grows: kept by its heads, so a change to
    // the file works out only the newest line again.
    const historyLines = new Map<string, { readonly signature: string; readonly line: HistoryVersion }>();

    /** One version's line in History; undefined when the file has no such version. */
    const historyVersion = (dossierId: string, path: string, version: FileVersion, first: boolean, versions: ReadonlyArray<FileVersion>): HistoryVersion | undefined => {
      const restored = version.restored === undefined ? undefined : versions.find((v) => v.id === version.restored);
      const cacheKey = `${dossierId}/${path}\n${version.id}`;
      const sessionName = version.author._tag === "Agent" && version.author.sessionId ? options.sessionName?.(version.author.sessionId) : undefined;
      const signature = `${version.heads.join(",")}|${first}|${restored?.at ?? ""}|${sessionName ?? ""}`;
      const cached = historyLines.get(cacheKey);
      if (cached?.signature === signature) return cached.line;
      const diff = store.versionDiff(dossierId, path, version.id);
      if (diff === undefined) return undefined;
      const line: HistoryVersion = {
        id: version.id,
        author: version.author,
        ...(sessionName ? { sessionName } : {}),
        startedAt: version.startedAt,
        at: version.at,
        kind: first
          ? "created"
          : version.restored !== undefined
            ? "restored"
            : version.review !== undefined
              ? version.review === "reviewed" ? "reviewed" : "markedDraft"
              : version.moved !== undefined
              ? isPrivateFile(version.moved) ? "madePrivate" : "noLongerPrivate"
              : diff.removed && !diff.removedBefore
                ? "deleted"
                : diff.removedBefore && !diff.removed
                  ? "putBack"
                  : "edited",
        passages: countPassages(diff.text, describeNote(path, diff.text).bodyStart, diff.hunks),
        ...(version.restored !== undefined ? { restoredFrom: { id: version.restored, at: restored?.at ?? version.at } } : {}),
      };
      historyLines.set(cacheKey, { signature, line });
      return line;
    };

    const historyView = (dossierId: string, path: string): NoteHistory => {
      const files = thesisFiles(dossierId, path);
      if (files !== undefined) return thesisHistory(dossierId, path, files);
      const versions = store.fileVersions(dossierId, path);
      return {
        dossierId,
        path,
        versions: versions.flatMap((v, i) => historyVersion(dossierId, path, v, i === 0, versions) ?? []).reverse(),
        devices: labelsOf(versions.map((v) => v.author)),
        restorable: isEditablePath(path) && store.fileText(dossierId, path) !== undefined,
      };
    };

    /** The files a Thesis's history is made of: its signed file and the draft for its Mandate, whichever is asked for; undefined for another file. */
    const thesisFiles = (dossierId: string, path: string): { readonly file: string; readonly draft: string | undefined; readonly signed: ReadonlyArray<SignedVersion> } | undefined => {
      if (!isThesisPath(path) && !isDraftPath(path)) return undefined;
      const drafted = isDraftPath(path) ? readThesis(textOf(dossierId, path) ?? "")?.mandatePath : undefined;
      const file = isDraftPath(path) ? mandateTheses.fileFor(dossierId, drafted) : path;
      const all = versions.of(dossierId, file);
      const mandatePath = isDraftPath(path) ? drafted : all[0]?.mandatePath;
      return { file, draft: isDraftPath(path) ? path : mandatePath === undefined ? undefined : draftPath(mandatePath), signed: all.filter((v) => v.mandatePath === mandatePath) };
    };
    /** A Thesis's history: each signed version, with its draft's sittings between them and what was changed outside Sign. */
    const thesisHistory = (dossierId: string, path: string, { file: signedFile, draft, signed }: NonNullable<ReturnType<typeof thesisFiles>>): NoteHistory => {
      const oldestFirst = [...signed].reverse();
      const since = (version: FileVersion, { signedAt }: SignedVersion) => signedAt !== undefined && Date.parse(version.at) >= Math.floor(Date.parse(signedAt) / 1000) * 1000;
      /** `rank`: where a line goes among those of the same second, after the versions signed before it. */
      const linesOf = (file: string): Array<{ readonly line: HistoryVersion; readonly rank: number }> => {
        const all = store.fileVersions(dossierId, file);
        const lines = all.map((v, i) => historyVersion(dossierId, file, v, i === 0, all));
        // What signing did to the file is its milestone's.
        const bySigning = new Map<FileVersion, number>();
        for (const [i, version] of oldestFirst.entries()) {
          if (version.signature === undefined || (file !== signedFile && version.signature.from !== file)) continue;
          const made = all.find((v, at) =>
            !bySigning.has(v) && since(v, version) && (file === signedFile ? store.versionDiff(dossierId, file, v.id)?.text === version.text : lines[at]?.kind === "deleted"));
          if (made !== undefined) bySigning.set(made, i);
        }
        let rank = 0;
        const ranked = (line: HistoryVersion) => [{ line, rank }];
        return all.flatMap((v, i) => {
          const signing = bySigning.get(v);
          if (signing !== undefined) rank = 2 * signing + 2;
          const line = signing !== undefined ? undefined : lines[i];
          if (line === undefined) return [];
          const own = file === path ? line : { ...line, path: file };
          // Kept lines make this quick: only what these say more of is worked out again.
          const says = file === signedFile ? line.author._tag === "Analyst" : line.kind === "created" || line.kind === "putBack";
          const diff = says ? store.versionDiff(dossierId, file, v.id) : undefined;
          if (diff === undefined) return ranked(own);
          if (file === signedFile) {
            const back = signed.find((s) => s.text === diff.text);
            return ranked(back === undefined ? own : { ...own, kind: "restored", signed: { version: back.version, path: back.path } });
          }
          // A draft's file is used again for the next one.
          const from = signed.find((s) => draftOfSigned(s.text, s.version) === diff.text);
          if (line.kind === "putBack" && from === undefined && diff.beforeText === diff.text) return ranked(own);
          return ranked({ ...own, kind: "created", ...(from === undefined ? {} : { signed: { version: from.version, path: from.path } }) });
        });
      };
      const milestones = oldestFirst.flatMap(({ version, path: at, signedAt, signature }, i): ReturnType<typeof linesOf> =>
        signedAt === undefined ? [] : [{ rank: 2 * i + 1, line: {
          id: `signed-v${version}`, author: { _tag: "Analyst", ...(signature ? { device: signature.device } : {}) }, startedAt: signedAt, at: signedAt,
          kind: "signed", passages: { changed: 0, added: 0, removed: 0 }, signed: { version, path: at },
        } }]);
      const ofDraft = draft === undefined ? [] : linesOf(draft);
      const ofSigned = linesOf(signedFile);
      const live = signed.find((v) => v.path === signedFile);
      const now = isDraftPath(path) ? ofDraft.at(-1)?.line.id : live !== undefined && live.text === store.fileText(dossierId, signedFile) ? `signed-v${live.version}` : ofSigned.at(-1)?.line.id;
      const second = ({ line }: { readonly line: HistoryVersion }) => Math.floor(Date.parse(line.at) / 1000);
      const inOrder = [...ofDraft, ...milestones, ...ofSigned].sort((a, b) => second(a) - second(b) || a.rank - b.rank).map(({ line }) => line);
      return {
        dossierId, path, versions: inOrder.reverse(), ...(now ? { now } : {}), devices: labelsOf(inOrder.map((v) => v.author)),
        restorable: isDraftPath(path) && store.fileText(dossierId, path) !== undefined,
      };
    };
    /** The file a version in a history is of: a Thesis's has those of two. */
    const fileOfVersion = (dossierId: string, path: string, versionId: string): string => {
      const { file, draft } = thesisFiles(dossierId, path) ?? {};
      return [path, ...(file === undefined ? [] : [file]), ...(draft === undefined ? [] : [draft])].find((p) => store.fileVersions(dossierId, p).some((v) => v.id === versionId)) ?? path;
    };

    /** The footnotes whose source block the version added, took out or changed. */
    const sourcesChanged = (path: string, before: string, after: string): Array<SourceChange> => {
      const body = (text: string) => text.slice(describeNote(path, text).bodyStart);
      const old = new Map(parseCitations(body(before)).map((c) => [c.id, c]));
      const changed: Array<SourceChange> = [];
      for (const citation of parseCitations(body(after))) {
        const was = old.get(citation.id);
        old.delete(citation.id);
        if (was?.text === citation.text) continue;
        changed.push({ id: citation.id, number: citation.number, ...(was ? { before: was.text } : {}), after: citation.text });
      }
      for (const was of old.values()) changed.push({ id: was.id, number: 0, before: was.text });
      return changed;
    };

    const versionView = (home: Home, path: string, versionId: string): FileAtVersion | undefined => {
      const versions = store.fileVersions(home.id, path);
      const index = versions.findIndex((v) => v.id === versionId);
      const diff = index < 0 ? undefined : store.versionDiff(home.id, path, versionId);
      const version = diff && historyVersion(home.id, path, versions[index]!, index === 0, versions);
      if (diff === undefined || version === undefined) return undefined;
      const description = describeNote(path, diff.text);
      const authorship = store.authorshipAt(home.id, path, diff.version.heads);
      return {
        dossierId: home.id,
        dossierName: home.name,
        path,
        title: noteTitle(home.id, path, diff.text),
        version,
        latest: index === versions.length - 1,
        text: diff.text,
        bodyStart: description.bodyStart,
        authorship: [...authorship],
        citations: [...description.citations],
        // The first version wrote everything: nothing to tint.
        changes: index === 0 ? [] : diff.hunks.map((h) => ({ from: h.from, to: h.to, removed: h.removed })),
        sourcesChanged: index === 0 ? [] : sourcesChanged(path, diff.beforeText, diff.text),
        // The version's own author too: a version that only took text out has no ranges.
        devices: labelsOf([...authorship.map((r) => r.author), versions[index]!.author]),
        ...(isDraftPath(path) || isThesisPath(path) ? { thesis: thesisOf(diff.text, kindAt(path)) ?? noFields(diff.text.slice(0, description.bodyStart).trim()) } : {}),
      };
    };

    const dossierView = (record: DossierRecord): DossierView => {
      const listing = primaryListing(record);
      const evidence = evidenceOf(record.id);
      // The Dossier's counts cover each Playbook's latest note.
      const citations = { verified: 0, toCheck: 0, broken: 0 };
      for (const group of evidence) {
        citations.verified += group.latest.health.verified;
        citations.toCheck += group.latest.health.toCheck;
        citations.broken += group.latest.health.broken;
      }
      return {
        id: record.id,
        name: record.name,
        ...(record.sector ? { sector: record.sector } : {}),
        ...(record.country ? { country: record.country } : {}),
        ...(listing ? { primaryListing: listing } : {}),
        pinned: store.pinned().includes(record.id),
        price: prices.get(record.id)?.price ?? null,
        citations,
        theses: thesesOf(record.id),
        evidence,
        yourNotes: analystNotesWhere(false).filter((note) => note.companies.some((c) => c.dossierId === record.id)),
        fieldNotes: fieldNotesWhere(record, false).sort(latestFirst),
        createdAt: record.createdAt,
      };
    };

    const sidebar = yield* makeSubscriptionHub(sidebarView());
    const library = yield* makeSubscriptionHub(analystNotesView());
    const fieldNotes = yield* makeSubscriptionHub(fieldNotesView());
    const dossierHubs = new Map<string, SubscriptionHub<DossierView>>();

    const refreshDossier = (id: string) => {
      const hub = dossierHubs.get(id);
      const record = store.dossier(id);
      if (hub !== undefined && record !== undefined) Effect.runSync(hub.update(() => dossierView(record)));
    };

    // By Dossier and the draft or proposal shown, if any.
    const thesisHubs = new Map<string, { readonly dossierId: string; readonly path: string | undefined; readonly hub: SubscriptionHub<ThesisView> }>();
    const noteHubs = new Map<string, { readonly dossierId: string; readonly path: string; readonly hub: SubscriptionHub<NoteView> }>();

    // History and past versions are watched while History is open; each hub
    // goes when its last watcher does, and is only worked out again when its file changes.
    interface Watched<A> {
      readonly dossierId: string;
      readonly path: string;
      readonly hub: SubscriptionHub<A>;
      watchers: number;
      /** What the value was made from; it's made again only when this changes. */
      signature: string | undefined;
      readonly sign: () => string | undefined;
      readonly make: () => A | undefined;
    }
    const historyHubs = new Map<string, Watched<NoteHistory>>();
    const versionHubs = new Map<string, Watched<FileAtVersion>>();
    const refreshWatched = <A>(hubs: Map<string, Watched<A>>) => {
      for (const entry of hubs.values()) {
        const signature = entry.sign();
        if (signature === entry.signature) continue;
        entry.signature = signature;
        const value = entry.make();
        if (value !== undefined) Effect.runSync(entry.hub.update(() => value));
      }
    };
    const watchedStream = <A, E>(
      hubs: Map<string, Watched<A>>, key: string, file: { readonly dossierId: string; readonly path: string },
      sign: () => string | undefined, make: () => A | undefined, notFound: E, resume?: Resume,
    ): Stream.Stream<SubscriptionEvent<A>, E> =>
      Stream.unwrap(
        Effect.sync(() => {
          let watched = hubs.get(key);
          if (watched === undefined) {
            const signature = sign();
            const value = make();
            if (value === undefined) return Stream.fail(notFound);
            watched = { ...file, hub: Effect.runSync(makeSubscriptionHub<A>(value, { bufferSize: 16 })), watchers: 0, signature, sign, make };
            hubs.set(key, watched);
          }
          const entry = watched;
          entry.watchers += 1;
          return entry.hub.subscribe(resume).pipe(
            Stream.ensuring(
              Effect.sync(() => {
                entry.watchers -= 1;
                if (entry.watchers === 0 && hubs.get(key) === entry) hubs.delete(key);
              }),
            ),
          );
        }),
      );

    const refreshTheses = () => {
      for (const id of dossierHubs.keys()) refreshDossier(id);
      for (const { dossierId, path, hub } of thesisHubs.values()) {
        const record = store.dossier(dossierId);
        if (record !== undefined) Effect.runSync(hub.update(() => thesisView(record, path)));
      }
    };
    const refreshAll = () => {
      Effect.runSync(sidebar.update(sidebarView));
      Effect.runSync(library.update(analystNotesView));
      Effect.runSync(fieldNotes.update(fieldNotesView));
      refreshTheses();
      for (const { dossierId, path, hub } of noteHubs.values()) {
        const home = homeOf(dossierId);
        const view = home === undefined ? undefined : noteView(home, path);
        // A note deleted on disk shows as removed, with its last text; the Evidence tab no longer lists it.
        if (view !== undefined) Effect.runSync(hub.update(() => view));
      }
      refreshWatched(historyHubs);
      refreshWatched(versionHubs);
    };

    // A sitting of the analyst's: a device's edits to a note until a
    // 10-minute pause or leaving the note. Kept in memory: after a restart,
    // the next edit starts a new one.
    const sittings = new Map<string, { id: string; last: number; leftAt?: number }>();
    const viewers = new Map<string, number>();
    const sittingFor = (key: string) => {
      const at = now().getTime();
      const current = sittings.get(key);
      // An edit just after the watch ended (the editor's last save on the way out, or a retry
      // before a reconnected watch) is still in the sitting.
      const continues =
        current !== undefined && at - current.last <= SITTING_PAUSE_MS && (current.leftAt === undefined || at - current.leftAt < RECONNECT_MS);
      const id = continues ? current.id : randomUUID().slice(0, 8);
      // Still away: the next edit after the grace starts a new sitting.
      const away = continues && current.leftAt !== undefined && (viewers.get(key) ?? 0) === 0;
      sittings.set(key, { id, last: at, ...(away ? { leftAt: current.leftAt! } : {}) });
      return id;
    };
    const viewing = (key: string) => {
      viewers.set(key, (viewers.get(key) ?? 0) + 1);
      const sitting = sittings.get(key);
      if (sitting?.leftAt === undefined) return;
      // Back within the grace: the same sitting. Later: the next edit starts a new one.
      if (now().getTime() - sitting.leftAt < RECONNECT_MS) delete sitting.leftAt;
      else sittings.delete(key);
    };
    const stoppedViewing = (key: string) => {
      const left = (viewers.get(key) ?? 1) - 1;
      if (left > 0) {
        viewers.set(key, left);
        return;
      }
      viewers.delete(key);
      const sitting = sittings.get(key);
      if (sitting !== undefined) sitting.leftAt = now().getTime();
    };
    store.subscribe(refreshAll);
    options.health?.subscribe(refreshAll);
    options.notices?.subscribe(refreshAll);
    marks.subscribe(refreshTheses);

    // The price is provider data, shown, not stored: fetched when someone
    // looks at the Dossier, and again once it's older than the TTL.
    const fetchPrice = (record: DossierRecord) => {
      const listing = primaryListing(record);
      const cached = prices.get(record.id);
      if (dataProviders === undefined || listing === undefined || fetching.has(record.id)) return;
      if (cached !== undefined && now().getTime() - cached.at < priceTtlMs) return;
      fetching.add(record.id);
      dataProviders
        .latestPrice(listing.listingId)
        .catch(() => undefined)
        .then((price) => {
          prices.set(record.id, { price: price ?? null, at: now().getTime() });
          fetching.delete(record.id);
          refreshDossier(record.id);
        });
    };

    /** A notice about kept text has been seen once the analyst edits the note as it was with it, not by an edit typed before it showed. */
    const clearNotice = (dossierId: string, path: string, base: ReadonlyArray<string>) => {
      try {
        const notice = options.notices?.kept(dossierId, path);
        if (notice && (!notice.version || store.fileIncludes(dossierId, path, base, notice.version))) options.notices?.clear(dossierId, path);
      } catch (error) {
        // The edit is in; only the notice stays.
        Effect.runFork(Effect.logWarning(`Couldn't clear the notice on ${path}: ${String(error)}`));
      }
    };

    /** The note a citation to fix is in: there, and not deleted on disk. */
    const fixable = ({ dossierId, path, citationId }: PreviewFixPayload) =>
      Effect.gen(function* () {
        const { text } = yield* isCalcFile(path) ? fileAt(dossierId, path) : ownFileAt(dossierId, path);
        if (text === undefined) return yield* new CitationFixRefused({ dossierId, path, citationId, reason: "removed" });
        if (isThesisPath(path)) return yield* new CitationFixRefused({ dossierId, path, citationId, reason: "signed" });
        if (isProposalPath(path)) return yield* new CitationFixRefused({ dossierId, path, citationId, reason: "proposal" });
      });

    const planned = (target: PreviewFixPayload) =>
      Effect.gen(function* () {
        const result: FixPlanned = yield* Effect.promise(() => fixer.plan(target));
        if (result.ok) return result.fix;
        const { dossierId, path, citationId } = target;
        return yield* result.reason === "citationNotFound"
          ? new CitationNotFound({ dossierId, path, citationId })
          : new CitationFixRefused({ dossierId, path, citationId, reason: result.reason });
      });

    /**
     * The fix a preview shows, as the fix command echoes it: the same footnote,
     * the same lines out and in (the analyst markers' day aside), the same
     * markers moving, to the same spot or picked source, reaching the same calcs and notes.
     */
    const fingerprintOf = ({ preview: fix, footnote, moving }: PlannedFix) =>
      createHash("sha256")
        .update(
          JSON.stringify([
            fix.file, footnote, fix.removed, fix.added.filter((line) => !/^<!-- \/?analyst\b/.test(line)),
            fix.moves ?? null, moving, fix.inPlace, fix.spot ?? null, fix.picked ?? null, fix.reach ?? null,
          ]),
        )
        .digest("hex")
        .slice(0, 32);

    const hubFor = (record: DossierRecord) => {
      let hub = dossierHubs.get(record.id);
      if (hub === undefined) {
        hub = Effect.runSync(makeSubscriptionHub(dossierView(record)));
        dossierHubs.set(record.id, hub);
      }
      return hub;
    };

    const workspace: Workspace = {
      findCompany: (query) =>
        dataProviders === undefined
          ? Effect.fail(notSetUp)
          : Effect.tryPromise({ try: () => dataProviders.findCompany(query), catch: toProvidersFailed }).pipe(
              Effect.map(({ matches, problems }) => ({
                matches: matches.map((m) => {
                  const dossierId = store.dossierForIssuer(m.issuerId);
                  return dossierId === undefined ? m : { ...m, dossierId };
                }),
                problems,
              })),
            ),

      createDossier: (input, stamp) =>
        Effect.gen(function* () {
          if (dataProviders === undefined) return yield* Effect.fail(notSetUp);
          const existing = store.dossierForIssuer(input.issuerId);
          if (existing !== undefined) return { dossierId: existing };
          // The Host fills the Dossier from the provider, not from the Client.
          const issuer = yield* Effect.tryPromise({ try: () => dataProviders.issuer(input.issuerId), catch: toProvidersFailed });
          const raced = store.dossierForIssuer(input.issuerId);
          if (raced !== undefined) return { dossierId: raced };
          const listing = issuer.listings.find((l) => l.listingId === input.listingId) ?? issuer.listings[0];
          const id = chooseDossierId(listing, issuer.name, (candidate) => store.dossierIds().includes(candidate));
          const record: DossierRecord = {
            id,
            name: issuer.name,
            ...(issuer.legalName ? { legalName: issuer.legalName } : {}),
            ...(issuer.sector ? { sector: issuer.sector } : {}),
            ...(issuer.country ? { country: issuer.country } : {}),
            ...(issuer.lei ? { lei: issuer.lei } : {}),
            issuerIds: [input.issuerId],
            listings: issuer.listings,
            ...(listing ? { primaryListingId: listing.listingId } : {}),
            createdAt: now().toISOString(),
          };
          store.createDossier(record, stamp);
          // The store is the record; the file is a readable copy.
          yield* Effect.try(() => writeDossierFile(options.researchFolder, record)).pipe(
            Effect.catch((error) => Effect.logWarning(`Couldn't write ${id}/dossier.md: ${String(error)}`)),
          );
          options.onDossierCreated?.(id);
          return { dossierId: id };
        }),

      setPinned: (dossierId, pinned, stamp) =>
        store.dossier(dossierId) === undefined
          ? Effect.fail(new DossierNotFound({ dossierId }))
          : Effect.sync(() => store.setPinned(dossierId, pinned, stamp)),

      watchSidebar: (resume) => sidebar.subscribe(resume),

      watchDossier: (dossierId, resume) => {
        const record = store.dossier(dossierId);
        if (record === undefined) return Stream.fail(new DossierNotFound({ dossierId }));
        const hub = hubFor(record);
        fetchPrice(record);
        return hub.subscribe(resume);
      },

      watchThesis: (dossierId, path, resume) => {
        const record = store.dossier(dossierId);
        if (record === undefined) return Stream.fail(new DossierNotFound({ dossierId }));
        const key = `${dossierId}\n${path ?? ""}`;
        let entry = thesisHubs.get(key);
        if (entry === undefined) {
          // Its whole text is in each update, as a note's is: fewer are kept for resuming.
          entry = { dossierId, path, hub: Effect.runSync(makeSubscriptionHub(thesisView(record, path), { bufferSize: 16 })) };
          thesisHubs.set(key, entry);
        }
        return entry.hub.subscribe(resume);
      },

      drafts,

      signing: signing ?? {
        sign: () => Effect.fail(new SignThesisRefused({ reason: "notWritten" })),
        restore: () => Effect.fail(new SignThesisRefused({ reason: "notWritten" })),
      },

      refreshTheses,

      evidenceNotes: (dossierId) =>
        evidenceOf(dossierId).map(({ latest: { path, title, playbook, writtenAt } }) => {
          // A note copied in was written before the Host first read it.
          const cutoff = stringField(readFrontMatter(store.fileText(dossierId, path) ?? ""), "research_cutoff");
          const date = cutoff !== undefined && /^\d{4}-\d{2}-\d{2}$/.test(cutoff) ? cutoff : writtenAt.slice(0, 10);
          return { path, title, ...(playbook ? { playbook } : {}), date };
        }),

      createMandate: ({ name }, stamp) =>
        Effect.sync(() => {
          const author: NoteAuthor = { _tag: "Analyst", device: stamp.deviceId };
          const taken = new Set(store.files(ANALYST_NOTES, { removed: true }));
          for (let n = 1; ; n++) {
            const path = newMandatePath(name, n);
            if (taken.has(path) || !createOwn(path, newMandateText(name), author)) continue;
            return { path };
          }
        }),

      addDossierMandate: ({ dossierId, mandatePath }) =>
        Effect.gen(function* () {
          if (store.dossier(dossierId) === undefined) return yield* new DossierNotFound({ dossierId });
          if (!mandateRef(options.researchFolder, mandatePath).found) return yield* new MandateNotFound({ mandatePath });
          if (!mandateTheses.add(dossierId, mandatePath)) return yield* new AddDossierMandateRefused({ dossierId });
          refreshTheses();
        }),

      addExampleMandates: (stamp) =>
        Effect.sync(() => {
          const author: NoteAuthor = { _tag: "Analyst", device: stamp.deviceId };
          for (const { path, text } of exampleMandates()) {
            if (store.fileText(ANALYST_NOTES, path) !== undefined) continue;
            // One deleted before comes back as the analyst left it.
            if (store.removedText(ANALYST_NOTES, path) !== undefined && options.restoreFile) options.restoreFile(ANALYST_NOTES, path, author);
            else createOwn(path, text, author);
          }
        }),

      readCitation: ({ dossierId, path, citationId, figure, marker, asSigned }) =>
        Effect.gen(function* () {
          const signed = asSigned === undefined ? undefined : versions.at(dossierId, asSigned);
          if (asSigned !== undefined && signed === undefined) return yield* new NoteNotFound({ dossierId, path: asSigned });
          if (signed !== undefined) {
            const view = options.citations === undefined ? undefined : yield* Effect.promise(() => options.citations!.read(dossierId, path, citationId, { figure, marker, filesAt: filesAsSigned(signed) }));
            return view ?? (yield* new CitationNotFound({ dossierId, path, citationId }));
          }
          const { text } = yield* fileAt(dossierId, path);
          if (text === undefined) return yield* new NoteNotFound({ dossierId, path });
          const viewer = options.citations;
          const view = viewer === undefined ? undefined : yield* Effect.promise(() => viewer.read(dossierId, path, citationId, { figure, marker }));
          if (view === undefined) return yield* new CitationNotFound({ dossierId, path, citationId });
          return view;
        }),

      searchDocuments: ({ dossierId, path, query }) =>
        Effect.gen(function* () {
          yield* fileAt(dossierId, path);
          if (dataProviders === undefined) return yield* Effect.fail(notSetUp);
          // An Analyst note is in no Dossier: the companies it names are searched.
          const dossierIds = dossiersOf(store, { dossierId, path });
          if (dossierIds.length === 0) return yield* Effect.fail(new NoCompanyToSearch({ path }));
          const search = options.candidates;
          if (search === undefined) return { query, candidates: [], problems: [] };
          return yield* Effect.promise(() => search.search({ dossierId, path }, dossierIds, query));
        }),

      readPassage: ({ documentId, locator, passage }) =>
        Effect.gen(function* () {
          const search = options.candidates;
          if (dataProviders === undefined || search === undefined) return yield* Effect.fail(notSetUp);
          return yield* Effect.promise(() => search.read(documentId, locator, passage));
        }),

      previewFix: (target) =>
        Effect.gen(function* () {
          yield* fixable(target);
          // Planned at the version read before the live reads: `base` is the text it shows.
          const fix = yield* planned(target);
          const { preview, heads } = fix;
          if (store.fileText(target.dossierId, preview.file) === undefined)
            return yield* new CitationFixRefused({ dossierId: target.dossierId, path: target.path, citationId: target.citationId, reason: "removed" });
          return { ...preview, base: [...heads], fingerprint: fingerprintOf(fix) };
        }),

      fixCitation: ({ base, fingerprint, ...target }, stamp) =>
        Effect.gen(function* () {
          const { dossierId, path } = target;
          yield* fixable(target);
          const refuse = (reason: CitationFixRefused["reason"]) => new CitationFixRefused({ dossierId, path, citationId: target.citationId, reason });
          // `base` is a version of the file the fix changes: the note, or one of the Dossier's calc files (deleted since, too).
          const calcDossiers = dossierId === ANALYST_NOTES ? store.dossierIds() : [dossierId];
          const calcFiles = calcDossiers.flatMap((id) =>
            store.files(id, { removed: true }).filter((p) => p.startsWith("calcs/")).map((p) => (dossierId === ANALYST_NOTES ? researchPathOf(id, p) : p)),
          );
          const file = [path, ...calcFiles].find(
            (p) => store.fileTextAt(dossierId, p, base) !== undefined,
          );
          if (file === undefined) return yield* refuse("unknownVersion");
          // A retry of a fix already made.
          const made = stamp.requestId ? store.madeFor(dossierId, file, base, stamp.requestId) : undefined;
          if (made !== undefined) return { path: file, version: [...made] };
          // Planned now: an edit elsewhere since the preview still lets it apply, a different fix is stale.
          const current = yield* planned(target);
          if (current.preview.file !== file || fingerprintOf(current) !== fingerprint) return yield* refuse("stale");
          // Nothing changed the file while it read (an edit, another tab's fix): applied to the text it was planned on.
          if (store.fileText(dossierId, file) === undefined) return yield* refuse("removed");
          if (store.fileHeads(dossierId, file)?.join() !== current.heads.join()) return yield* refuse("stale");
          const version = store.editFile(dossierId, file, current.heads, current.changes, { _tag: "Analyst", device: stamp.deviceId }, {
            at: now(),
            // A fix is a version of its own: a sitting of its own, and edits after it start another.
            sitting: randomUUID().slice(0, 8),
            ...(stamp.requestId ? { requestId: stamp.requestId } : {}),
          });
          sittings.delete(`${dossierId}/${file}/${stamp.deviceId}`);
          options.onNoteEdited?.(dossierId, file);
          return { path: file, version: [...version] };
        }),

      citeCandidates: (input) =>
        Effect.gen(function* () {
          const { dossierId, path = "" } = input;
          if (input.path === undefined) {
            if (homeOf(dossierId) === undefined) return yield* new DossierNotFound({ dossierId });
          } else if ((yield* fileAt(dossierId, path)).text === undefined) return yield* new NoteNotFound({ dossierId, path });
          const found = yield* Effect.promise(() => picker.candidates(input));
          if (found === undefined) return yield* new CitationNotFound({ dossierId, path, citationId: input.fixing?.citationId ?? "" });
          return found;
        }),

      addCitation: ({ dossierId, path, pick }, stamp) =>
        Effect.gen(function* () {
          const file = yield* fileAt(dossierId, path);
          const refuse = (reason: AddCitationRefused["reason"]) => new AddCitationRefused({ dossierId, path, reason });
          if (!isEditablePath(path)) return yield* refuse("notEditable");
          // No base version from the Client, unlike citation.fix and note.edit (ADRs 0009, 0010): this change
          // rests on nothing the analyst saw. It only puts a line in after the last footnote, worked out here
          // from the note as it is now, and the label is numbered from that same text; the editor's unsent
          // typing rebases over it like any other change from the Host. A base would only refuse the pick
          // whenever the analyst had typed since the last save.
          if (file.text === undefined) return yield* refuse("removed");
          // A passage is found in its document first: the note is read as it is once that's done.
          const picked = yield* Effect.promise(() => picker.toAdd(dossierId, pick, path));
          if (!picked.ok) return yield* refuse(picked.reason);
          const { source } = picked;
          const text = store.fileText(dossierId, path);
          const heads = store.fileHeads(dossierId, path);
          if (text === undefined || heads === undefined) return yield* refuse("removed");
          // A retry finds its footnote in, identical, and reuses it.
          const { label, reused } = labelFor(text, source, ownCalcsOf(store, dossierId, path));
          if (reused) return { label, version: [...heads] };
          const version = store.editFile(
            dossierId, path, heads, [addDefinition(text, label, source.body)],
            { _tag: "Analyst", device: stamp.deviceId },
            { at: now(), sitting: sittingFor(`${dossierId}/${path}/${stamp.deviceId}`), ...(stamp.requestId ? { requestId: stamp.requestId } : {}) },
          );
          options.onNoteEdited?.(dossierId, path);
          return { label, version: [...version] };
        }),

      editNote: ({ dossierId, path, base, changes }, stamp) =>
        Effect.gen(function* () {
          const file = yield* fileAt(dossierId, path);
          const refuse = (reason: NoteEditRefused["reason"]) => new NoteEditRefused({ dossierId, path, reason });
          if (!isEditablePath(path)) return yield* refuse("notEditable");
          if (file.text === undefined) return yield* refuse("removed");
          const text = store.fileTextAt(dossierId, path, base);
          if (text === undefined) return yield* refuse("unknownVersion");
          if (!validChanges(changes, describeNote(path, text).bodyStart, text.length)) return yield* refuse("badChanges");
          const version = store.editFile(
            dossierId, path, base, changes,
            { _tag: "Analyst", device: stamp.deviceId },
            { at: now(), sitting: sittingFor(`${dossierId}/${path}/${stamp.deviceId}`), ...(stamp.requestId ? { requestId: stamp.requestId } : {}) },
          );
          // Typed at the start of a note as front matter was added to it (its first company): the front
          // matter goes back first. It moves, not the typing, so more typing on its way stays in order.
          const head = file.text.slice(0, describeNote(path, file.text).bodyStart);
          const at = head === "" ? 0 : store.fileText(dossierId, path)!.indexOf(head);
          if (at > 0) {
            store.editFile(
              dossierId, path, store.fileHeads(dossierId, path)!, [{ from: 0, to: 0, insert: head }, { from: at, to: at + head.length, insert: "" }],
              { _tag: "Analyst", device: stamp.deviceId }, { at: now(), sitting: sittingFor(`${dossierId}/${path}/${stamp.deviceId}`) },
            );
          }
          options.onNoteEdited?.(dossierId, path);
          clearNotice(dossierId, path, base);
          return { version: [...version], revision: store.fileRevision(dossierId, path) ?? 0 };
        }),

      setReview: ({ dossierId, path, base, status }, stamp) =>
        Effect.gen(function* () {
          const { text } = yield* fileAt(dossierId, path);
          const refuse = (reason: NoteEditRefused["reason"]) => new NoteEditRefused({ dossierId, path, reason });
          if (!reviewable(dossierId, path)) return yield* refuse("notEditable");
          if (text === undefined) return yield* refuse("removed");
          if (store.fileTextAt(dossierId, path, base) === undefined) return yield* refuse("unknownVersion");
          const entry = describe(dossierId, path)!;
          const citations = withHealth(dossierId, path, entry.description.citations, entry.markers);
          const review = reviewOf(entry.mark, citations);
          // Already so: a draft stays a draft, and a reviewed note that hasn't changed since stays as marked.
          if (status === "draft" ? entry.description.status === "draft" : review !== undefined && !review.changedSince) return;
          // The status line is written on today's text; `base` is what the analyst reviewed.
          const change = fieldChange(text, "status", status);
          store.markReview(dossierId, path, base, change, { _tag: "Analyst", device: stamp.deviceId }, {
            review: status,
            // What's flagged now was seen when marking: only citations flagged after this say "changed since".
            ...(status === "reviewed" ? { flagged: flaggedMarkers(citations), byMarker: true } : {}),
            at: now(),
            ...(stamp.requestId ? { requestId: stamp.requestId } : {}),
          });
          options.onNoteEdited?.(dossierId, path);
        }),

      watchAnalystNotes: (resume) => library.subscribe(resume),

      createAnalystNote: ({ companies, passage }, stamp) =>
        Effect.gen(function* () {
          const ids = [...new Set(companies)];
          for (const dossierId of ids) if (store.dossier(dossierId) === undefined) return yield* new DossierNotFound({ dossierId });
          let body = "";
          if (passage !== undefined) {
            const { dossierId, ...pick } = passage;
            if (!homeOf(dossierId)) return yield* new DossierNotFound({ dossierId });
            const picked = yield* Effect.promise(() => picker.toAdd(dossierId, pick, pick.path));
            if (!picked.ok) return yield* new AddCitationRefused({ dossierId, path: pick.path, reason: picked.reason });
            const { label } = labelFor("", picked.source, []);
            // An empty line between the quote and its source, for what the analyst writes about it.
            const quoted = `> ${quoteOfSelection(pick.quote)}[^${label}]\n\n\n\n`;
            const added = addDefinition(quoted, label, picked.source.body);
            body = quoted.slice(0, added.from) + added.insert + quoted.slice(added.to);
          }
          const date = now().toISOString().slice(0, 10);
          const text = newNoteText(ids, date, body);
          const author: NoteAuthor = { _tag: "Analyst", device: stamp.deviceId };
          const taken = new Set(store.files(ANALYST_NOTES, { removed: true }));
          for (let n = 1; ; n++) {
            const path = newNotePath(ids, date, n);
            // A deleted note keeps its name, so Restore can put it back.
            if (taken.has(path)) continue;
            if (createOwn(path, text, author)) return { path };
          }
        }),

      setNoteCompanies: ({ path, base, companies }, stamp) =>
        Effect.gen(function* () {
          const dossierId = ANALYST_NOTES;
          // A Mandate names no company.
          if (!isAnalystNote(dossierId, path)) return yield* new NoteNotFound({ dossierId, path });
          const { text } = yield* ownFileAt(dossierId, path).pipe(Effect.catchTag("DossierNotFound", Effect.die));
          const refuse = (reason: NoteEditRefused["reason"]) => new NoteEditRefused({ dossierId, path, reason });
          const heads = store.fileHeads(dossierId, path);
          if (text === undefined || heads === undefined) return yield* refuse("removed");
          const seen = store.fileTextAt(dossierId, path, base);
          if (seen === undefined) return yield* refuse("unknownVersion");
          // A retry of a change already made: made again, it could undo another Client's since.
          if (stamp.requestId && store.madeFor(dossierId, path, base, stamp.requestId) !== undefined) return;
          const before = companiesIn(text);
          // Merged by company, not as text: two lists changed at the same place wouldn't merge into one.
          const ids = mergeCompanies(companiesIn(seen), companies, before);
          // One the note names already may have no Dossier here: it stays unless it's taken out.
          for (const id of ids) if (store.dossier(id) === undefined && !before.includes(id)) return yield* new DossierNotFound({ dossierId: id });
          if (ids.join("\n") === before.join("\n")) return;
          store.editFile(
            dossierId, path, heads, [companiesChange(text, ids)],
            { _tag: "Analyst", device: stamp.deviceId },
            { at: now(), sitting: sittingFor(`${dossierId}/${path}/${stamp.deviceId}`), ...(stamp.requestId ? { requestId: stamp.requestId } : {}) },
          );
          options.onNoteEdited?.(dossierId, path);
        }),

      deleteAnalystNote: ({ path }, stamp) =>
        Effect.gen(function* () {
          if (!isAnalystNote(ANALYST_NOTES, path) || textOf(ANALYST_NOTES, path) === undefined) return yield* new NoteNotFound({ dossierId: ANALYST_NOTES, path });
          deleteOwn(ANALYST_NOTES, path, stamp);
        }),

      watchFieldNotes: (resume) => fieldNotes.subscribe(resume),

      captureFieldNote: ({ company, private: hidden, ...note }, stamp) =>
        Effect.gen(function* () {
          const { dossierId } = "dossierId" in company ? company : yield* workspace.createDossier(company, stamp);
          if (store.dossier(dossierId) === undefined) return yield* new DossierNotFound({ dossierId });
          const { requestId } = stamp;
          const taken = store.files(dossierId, { removed: true }).filter(isFieldNote);
          // A retry finds the note it made, also after the Host restarted.
          const made = requestId === undefined ? undefined : taken.find((path) => store.madeFor(dossierId, path, [], requestId) !== undefined);
          if (made !== undefined) return { dossierId, path: made };
          const text = newFieldNoteText(dossierId, note);
          const author: NoteAuthor = { _tag: "Analyst", device: stamp.deviceId };
          for (let n = 1; ; n++) {
            const path = numbered(newFieldNotePath(note.date, note.type), n);
            // As for Analyst notes: neither a deleted note's name nor one a file on disk has.
            if (taken.includes(path)) continue;
            const place = fieldNoteFileOf(path, hidden);
            if (options.createFile?.(dossierId, path, text, author, { place, requestId }) === false) continue;
            if (!options.createFile) store.writeFile(dossierId, path, text, author, now(), { place, ...(requestId ? { requestId } : {}) });
            return { dossierId, path };
          }
        }),

      setPrivate: ({ dossierId, path, private: hidden }, stamp) =>
        Effect.gen(function* () {
          if (!isFieldNote(path)) return yield* new NoteNotFound({ dossierId, path });
          const { text } = yield* fileAt(dossierId, path);
          const removed = new NoteEditRefused({ dossierId, path, reason: "removed" });
          if (text === undefined) return yield* removed;
          // A retry of a switch already made: made again, it could undo another Client's since.
          if (stamp.requestId && store.madeFor(dossierId, path, [], stamp.requestId) !== undefined) return;
          const author: NoteAuthor = { _tag: "Analyst", device: stamp.deviceId };
          if (options.moveFile === undefined) store.moveFile(dossierId, path, fieldNoteFileOf(path, hidden), author, { at: now(), ...stamp });
          else if (!options.moveFile(dossierId, path, hidden, author, stamp.requestId)) return yield* removed;
        }),

      deleteFieldNote: ({ dossierId, path }, stamp) =>
        Effect.gen(function* () {
          if (!isFieldNote(path)) return yield* new NoteNotFound({ dossierId, path });
          yield* fileAt(dossierId, path);
          deleteOwn(dossierId, path, stamp);
        }),

      draftCitation: ({ dossierId, text, pick }) =>
        Effect.gen(function* () {
          if (homeOf(dossierId) === undefined) return yield* new DossierNotFound({ dossierId });
          const source = picker.source(dossierId, pick);
          if (source === undefined) return yield* new AddCitationRefused({ dossierId, path: "", reason: "notRecorded" });
          const { label, reused } = labelFor(text, source, []);
          return { label, ...(reused ? {} : { change: addDefinition(text, label, source.body) }) };
        }),

      restoreNote: ({ dossierId, path }, stamp) =>
        Effect.gen(function* () {
          const { text } = yield* ownFileAt(dossierId, path);
          if (text !== undefined) return;
          const author: NoteAuthor = { _tag: "Analyst", device: stamp.deviceId };
          if (options.restoreFile) options.restoreFile(dossierId, path, author);
          else store.writeFile(dossierId, path, store.removedText(dossierId, path)!, author);
        }),

      restoreVersion: ({ dossierId, path, version }, stamp) =>
        Effect.gen(function* () {
          const { text: current } = yield* fileAt(dossierId, path);
          const refuse = (reason: NoteEditRefused["reason"]) => new NoteEditRefused({ dossierId, path, reason });
          // Calc files change only by fixing a citation in them (slice 2), so their history is read-only.
          if (!isEditablePath(path)) return yield* refuse("notEditable");
          if (current === undefined) return yield* refuse("removed");
          const diff = store.versionDiff(dossierId, path, version);
          if (diff === undefined) return yield* new NoteVersionNotFound({ dossierId, path, version });
          // The body comes back; today's front matter (its status, say) stays, as editing never changes it here either.
          const head = current.slice(0, describeNote(path, current).bodyStart);
          const body = diff.text.slice(describeNote(path, diff.text).bodyStart);
          // Front matter ending at the end of the file has no line break after it yet.
          // All of a draft does: its fields are in the front matter.
          const text = isDraftPath(path) ? diff.text : head + (head !== "" && body !== "" && !head.endsWith("\n") ? lineBreakOf(current) : "") + body;
          if (text === current) return;
          store.writeFileAt(
            dossierId, path, store.fileHeads(dossierId, path)!, text,
            { _tag: "Analyst", device: stamp.deviceId }, now(), { restored: version, ...(stamp.requestId ? { requestId: stamp.requestId } : {}) },
          );
          // Edits after a restore are a new sitting.
          sittings.delete(`${dossierId}/${path}/${stamp.deviceId}`);
          options.onNoteEdited?.(dossierId, path);
          try {
            // The analyst has acted on the note: a notice about kept text has been seen.
            options.notices?.clear(dossierId, path);
          } catch (error) {
            // The restore is in; only the notice stays.
            yield* Effect.logWarning(`Couldn't clear the notice on ${path}: ${String(error)}`);
          }
        }),

      watchHistory: (dossierId, path, resume) =>
        Stream.unwrap(
          Effect.map(fileAt(dossierId, path), () =>
            watchedStream(
              historyHubs, `${dossierId}/${path}`, { dossierId, path },
              // Restore is offered while the note is there: a deletion changes the file too.
              () => {
                const files = thesisFiles(dossierId, path);
                return files === undefined ? store.fileVersion(dossierId, path) : [files.draft ?? "", files.file].map((p) => store.fileVersion(dossierId, p)).concat(files.signed.map((v) => v.path + v.version)).join("|");
              },
              () => historyView(dossierId, path), new NoteNotFound({ dossierId, path }), resume,
            ),
          ),
        ),

      watchVersion: (dossierId, path, version, resume) =>
        Stream.unwrap(
          Effect.map(fileAt(dossierId, path), () =>
            watchedStream(
              versionHubs, `${dossierId}/${path}\n${version}`, { dossierId, path },
              // A past version doesn't change: only the newest grows, or stops being the newest.
              () => {
                const versions = store.fileVersions(dossierId, fileOfVersion(dossierId, path, version));
                const found = versions.find((v) => v.id === version);
                return found && `${found.heads.join(",")}|${versions.at(-1) === found}`;
              },
              () => {
                const home = homeOf(dossierId);
                return home === undefined ? undefined : versionView(home, fileOfVersion(dossierId, path, version), version);
              },
              new NoteVersionNotFound({ dossierId, path, version }), resume,
            ),
          ),
        ),

      watchNote: (dossierId, path, resume, deviceId) =>
        Stream.unwrap(
          Effect.gen(function* () {
            const { home } = yield* fileAt(dossierId, path);
            const key = `${dossierId}/${path}`;
            let entry = noteHubs.get(key);
            if (entry === undefined) {
              const view = noteView(home, path);
              if (view === undefined) return yield* new NoteNotFound({ dossierId, path });
              // Note text is large; keep fewer updates for resuming.
              entry = { dossierId, path, hub: Effect.runSync(makeSubscriptionHub(view, { bufferSize: 16 })) };
              noteHubs.set(key, entry);
            }
            if (deviceId === undefined) return entry.hub.subscribe(resume);
            const viewer = `${key}/${deviceId}`;
            viewing(viewer);
            return entry.hub.subscribe(resume).pipe(Stream.ensuring(Effect.sync(() => stoppedViewing(viewer))));
          }),
        ),
    };
    return workspace;
  });
