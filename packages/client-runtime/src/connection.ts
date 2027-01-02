import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Stream from "effect/Stream";
import { RpcClient, type RpcClientError, RpcSerialization } from "effect/rpc";
import { Socket } from "effect/socket";
import {
  type AddCitationRefused,
  type AddCitationResult,
  type AnalystNotesView,
  type CreateAnalystNotePayload,
  type CreateAnalystNoteResult,
  type CiteCandidates,
  type CiteCandidatesPayload,
  type CitationPick,
  type CaptureFieldNotePayload,
  type CaptureFieldNoteResult,
  type DraftCitation,
  type DraftCitationPayload,
  type FieldNotesView,
  type DossierNotFound,
  type CitationNotFound,
  type CandidateSources,
  type CitationView,
  type PassageView,
  type ReadPassagePayload,
  type SearchDocumentsPayload,
  type CitationFixPreview,
  type CitationFixRefused,
  type FixCitationResult,
  type EditNoteResult,
  type NoteEditRefused,
  type NoteNotFound,
  type NoteStatus,
  type NoteVersion,
  type PreviewFixPayload,
  type FileAtVersion,
  type NoteHistory,
  type NoteVersionNotFound,
  type NoteView,
  type DismissProposalPayload,
  type EditThesisDraftResult,
  type MarkDeskItemPayload,
  type SignThesisPayload,
  type SignThesisRefused,
  type SignThesisResult,
  type StartThesisDraftPayload,
  type ThesisDraftEditRefused,
  type ThesisDraftRefused,
  type ThesisEdit,
  type ThesisView,
  type RequestId,
  type TextChange,
  type DossierView,
  type FindCompanyResult,
  HostRpcs,
  type HostInfo,
  type HostStatus,
  type DataProvidersNotSetUp,
  type NoCompanyToSearch,
  type ProvidersFailed,
  type Answer,
  type HarnessId,
  type HarnessNotReady,
  type MandateNotFound,
  type AddDossierMandateRefused,
  type MethodNotFound,
  type SessionListView,
  type SessionNotFound,
  type SessionOptions,
  type SessionStateConflict,
  type SessionView,
  type SideQuestion,
  type SideQuestionRefused,
  type Resume,
  type SidebarView,
  type SubscriptionEvent,
  WS_PATH,
  sessionProtocols,
} from "@capinaut/contracts";
import { sendCommand } from "./command.ts";
import { checkSession } from "./sign-in.ts";
import { applyEvent, emptySubscription, resumeFrom, type SubscriptionState } from "./subscription-state.ts";

/**
 * - `connecting`: the first connection is being made.
 * - `connected`: the contract is live.
 * - `disconnected`: it dropped; the Client keeps trying and resumes when back.
 * - `refused`: the Host no longer knows this device; sign in again.
 */
export type ConnectionStatus = "connecting" | "connected" | "disconnected" | "refused";

export interface ConnectionSnapshot {
  readonly status: ConnectionStatus;
  /** The Host last connected to; kept while disconnected so the UI can name it. */
  readonly host: HostInfo | undefined;
  readonly hostStatus: SubscriptionState<HostStatus>;
}

/** What a watch shows: the subscription's state, or why it can't be watched. */
export interface WatchSnapshot<A, E> {
  readonly state: SubscriptionState<A>;
  readonly error: E | undefined;
}

/** A subscription on the Host, for `useSyncExternalStore`. It runs while it has listeners. */
export interface Watch<A, E> {
  readonly getSnapshot: () => WatchSnapshot<A, E>;
  readonly subscribe: (listener: () => void) => () => void;
}

/** Not connected for long enough that waiting longer would only stall the screen. */
export interface Disconnected {
  readonly _tag: "Disconnected";
}

export type Result<A, E> = { readonly ok: true; readonly value: A } | { readonly ok: false; readonly error: E };

export interface HostConnection {
  readonly getSnapshot: () => ConnectionSnapshot;
  readonly subscribe: (listener: () => void) => () => void;
  readonly close: () => void;
  readonly findCompany: (
    query: string,
  ) => Promise<Result<FindCompanyResult, DataProvidersNotSetUp | ProvidersFailed | Disconnected>>;
  /** What the document viewer shows for a footnote of a note or calc file, or a calc row (`#c3`). */
  readonly readCitation: (input: {
    readonly dossierId: string;
    readonly path: string;
    readonly citationId: string;
    readonly figure?: string | undefined;
    /** The marker opened, by its key (`MarkerHealth.key`): the view carries its own health and found spot. */
    readonly marker?: string | undefined;
    /** Read for an earlier signed Thesis version, by its path: as it was when that was signed. */
    readonly asSigned?: string | undefined;
  }) => Promise<Result<CitationView, DossierNotFound | NoteNotFound | CitationNotFound | Disconnected>>;
  /** Navigate to source on uncited text: candidate sources in the Dossier Issuer's documents, those the note cites first. */
  readonly searchDocuments: (
    input: SearchDocumentsPayload,
  ) => Promise<Result<CandidateSources, DossierNotFound | NoteNotFound | NoCompanyToSearch | DataProvidersNotSetUp | Disconnected>>;
  /** A provider document at a search passage (a candidate source), with no citation. */
  readonly readPassage: (input: ReadPassagePayload) => Promise<Result<PassageView, DataProvidersNotSetUp | Disconnected>>;
  /** What fixing the opened flagged citation would change (the footnote lines, and a calc file's reach), before it's applied. */
  readonly previewFix: (input: PreviewFixPayload) => Promise<Result<CitationFixPreview, DossierNotFound | NoteNotFound | CitationNotFound | CitationFixRefused | Disconnected>>;
  /** Applies the fix a preview showed, at its `base`, as the analyst's change to the note or calc file. */
  readonly fixCitation: (
    input: PreviewFixPayload & {
      /** `CitationFixPreview.base`: the version of the file the preview showed. */
      readonly base: NoteVersion;
      /** `CitationFixPreview.fingerprint`: the fix it showed. */
      readonly fingerprint: string;
    },
  ) => Promise<Result<FixCitationResult, DossierNotFound | NoteNotFound | CitationNotFound | CitationFixRefused | Disconnected>>;
  /** The cite picker's candidates for a note, ranked by the figure before the cursor (`before`) or the one a fix fails on (`fixing`). */
  readonly citeCandidates: (input: CiteCandidatesPayload) => Promise<Result<CiteCandidates, DossierNotFound | NoteNotFound | CitationNotFound | Disconnected>>;
  /** Adds a picked source's footnote, or one quoting a passage of a document, to a note; the label to mark with comes back. */
  readonly addCitation: (input: {
    readonly dossierId: string;
    readonly path: string;
    readonly pick: CitationPick;
  }) => Promise<Result<AddCitationResult, DossierNotFound | NoteNotFound | AddCitationRefused | Disconnected>>;
  /** What a pick writes in a Field Note that isn't saved yet; nothing changes on the Host. */
  readonly draftCitation: (input: DraftCitationPayload) => Promise<Result<DraftCitation, DossierNotFound | AddCitationRefused | Disconnected>>;
  readonly createDossier: (input: {
    readonly issuerId: string;
    readonly listingId?: string | undefined;
  }) => Promise<Result<{ readonly dossierId: string }, DataProvidersNotSetUp | ProvidersFailed | Disconnected>>;
  readonly setPinned: (dossierId: string, pinned: boolean) => Promise<Result<void, DossierNotFound | Disconnected>>;
  readonly watchSidebar: () => Watch<SidebarView, never>;
  readonly watchDossier: (dossierId: string) => Watch<DossierView, DossierNotFound>;
  /** The Library's Notes: every Analyst note, newest first, and those deleted. */
  readonly watchAnalystNotes: () => Watch<AnalystNotesView, never>;
  /** A new Analyst note about these companies (Dossier ids); with a passage, quoting and citing it. The Host names its file. */
  readonly createAnalystNote: (
    input: Omit<CreateAnalystNotePayload, "requestId">,
  ) => Promise<Result<CreateAnalystNoteResult, DossierNotFound | AddCitationRefused | Disconnected>>;
  /** The companies an Analyst note names, changed from those at the version seen (`base`); another Client's changes since stay. */
  readonly setNoteCompanies: (
    input: { readonly path: string; readonly base: ReadonlyArray<string>; readonly companies: ReadonlyArray<string> },
  ) => Promise<Result<void, DossierNotFound | NoteNotFound | NoteEditRefused | Disconnected>>;
  /** Deletes an Analyst note; `restoreNote` puts it back. */
  readonly deleteAnalystNote: (path: string) => Promise<Result<void, NoteNotFound | Disconnected>>;
  /** Every Dossier's Field Notes, the latest to happen first, and those deleted. */
  readonly watchFieldNotes: () => Watch<FieldNotesView, never>;
  /** Writes a Field Note, creating its company's Dossier when it has none. The same request id again gives the same note. */
  readonly captureFieldNote: (
    input: CaptureFieldNotePayload,
  ) => Promise<Result<CaptureFieldNoteResult, DossierNotFound | DataProvidersNotSetUp | ProvidersFailed | Disconnected>>;
  /** Makes a Field Note private (never sent to the agent), or no longer. */
  readonly setPrivate: (dossierId: string, path: string, isPrivate: boolean) => Promise<Result<void, DossierNotFound | NoteNotFound | NoteEditRefused | Disconnected>>;
  /** Deletes a Field Note; `restoreNote` puts it back. */
  readonly deleteFieldNote: (dossierId: string, path: string) => Promise<Result<void, DossierNotFound | NoteNotFound | Disconnected>>;
  readonly sessionOptions: (dossierId: string) => Promise<Result<SessionOptions, DossierNotFound | Disconnected>>;
  readonly startSession: (input: {
    readonly dossierId: string;
    readonly methodPath: string;
    readonly harness: HarnessId;
  }) => Promise<Result<{ readonly sessionId: string }, DossierNotFound | MethodNotFound | HarnessNotReady | Disconnected>>;
  /** Starts a read-only Side question on the Host's default harness. */
  readonly askSideQuestion: (
    input: SideQuestion & { readonly dossierId: string; readonly thesis?: string },
  ) => Promise<Result<{ readonly sessionId: string }, DossierNotFound | NoteNotFound | SideQuestionRefused | HarnessNotReady | Disconnected>>;
  /** Starts a session on the Host's default harness that drafts a Thesis and ends in a proposal. */
  readonly draftThesis: (input: {
    readonly dossierId: string;
    readonly mandatePath: string;
    readonly instructions?: string;
    readonly buildOnDraft?: boolean;
  }) => Promise<Result<{ readonly sessionId: string }, DossierNotFound | MandateNotFound | ThesisDraftRefused | HarnessNotReady | Disconnected>>;
  /** Asks the session a draft came from for a new proposal, with the analyst's answers in the draft (`path`). */
  readonly redraftThesis: (dossierId: string, path: string) => Promise<Result<{ readonly sessionId: string }, DossierNotFound | ThesisDraftRefused | HarnessNotReady | Disconnected>>;
  /** Puts a proposal (`path`) in the place of the draft for its Mandate; the analyst's answers stay. */
  readonly replaceThesisDraft: (dossierId: string, path: string) => Promise<Result<{ readonly path: string }, DossierNotFound | ThesisDraftEditRefused | Disconnected>>;
  /** Makes the analyst's draft of a Thesis from a proposal, from the signed version, or from blank; the one made from that already is given back. */
  readonly startThesisDraft: (
    dossierId: string,
    from: (typeof StartThesisDraftPayload.Type)["from"],
  ) => Promise<Result<{ readonly path: string }, DossierNotFound | MandateNotFound | ThesisDraftEditRefused | Disconnected>>;
  /** Changes one field of a draft; its prose is changed with `editNote`. */
  readonly editThesisDraft: (input: {
    readonly requestId?: RequestId; readonly dossierId: string; readonly path: string; readonly edit: ThesisEdit;
  }) => Promise<Result<EditThesisDraftResult, DossierNotFound | ThesisDraftEditRefused | Disconnected>>;
  /** Says an item of a proposal or a draft is right, or takes that back. */
  readonly markDeskItem: (input: Omit<typeof MarkDeskItemPayload.Type, "requestId">) => Promise<Result<void, DossierNotFound | ThesisDraftEditRefused | Disconnected>>;
  readonly discardThesisDraft: (dossierId: string, path: string) => Promise<Result<void, DossierNotFound | ThesisDraftEditRefused | Disconnected>>;
  /** Signs a draft, a proposal or a signed Thesis changed since, as the analyst saw it (`SignCheck.seen`). */
  readonly signThesis: (input: Omit<typeof SignThesisPayload.Type, "requestId">) => Promise<Result<SignThesisResult, DossierNotFound | SignThesisRefused | Disconnected>>;
  /** Puts a signed Thesis changed outside Sign back as it was signed. */
  readonly restoreSignedThesis: (dossierId: string, path: string) => Promise<Result<void, DossierNotFound | SignThesisRefused | Disconnected>>;
  readonly dismissProposal: (input: Omit<typeof DismissProposalPayload.Type, "requestId">) => Promise<Result<void, DossierNotFound | ThesisDraftEditRefused | Disconnected>>;
  /** Makes an empty Mandate; its file is opened in the note editor. */
  readonly createMandate: (name: string) => Promise<Result<{ readonly path: string }, Disconnected>>;
  /** Writes a Mandate in the Dossier's `mandates`. */
  readonly addDossierMandate: (dossierId: string, mandatePath: string) => Promise<Result<void, DossierNotFound | MandateNotFound | AddDossierMandateRefused | Disconnected>>;
  /** Copies the Harness Pack's example Mandates into the research folder. */
  readonly addExampleMandates: () => Promise<Result<void, Disconnected>>;
  readonly answer: (
    sessionId: string,
    needId: string,
    answer: Answer,
  ) => Promise<Result<void, SessionNotFound | SessionStateConflict | Disconnected>>;
  readonly message: (
    sessionId: string,
    text: string,
  ) => Promise<Result<void, SessionNotFound | SessionStateConflict | HarnessNotReady | Disconnected>>;
  readonly stopSession: (sessionId: string) => Promise<Result<void, SessionNotFound | Disconnected>>;
  readonly resumeSession: (
    sessionId: string,
    when: "now" | "reset",
  ) => Promise<Result<void, SessionNotFound | SessionStateConflict | HarnessNotReady | Disconnected>>;
  readonly watchSessions: () => Watch<SessionListView, never>;
  readonly watchSession: (sessionId: string) => Watch<SessionView, SessionNotFound>;
  readonly editNote: (input: {
    readonly requestId?: RequestId; readonly dossierId: string; readonly path: string;
    readonly base: NoteVersion; readonly changes: ReadonlyArray<TextChange>;
  }) => Promise<Result<EditNoteResult, DossierNotFound | NoteNotFound | NoteEditRefused | Disconnected>>;
  /** Marks an evidence note reviewed, or sets it back to draft, as the analyst saw it at `base`. */
  readonly setReview: (input: {
    readonly dossierId: string; readonly path: string; readonly base: NoteVersion; readonly status: NoteStatus;
  }) => Promise<Result<void, DossierNotFound | NoteNotFound | NoteEditRefused | Disconnected>>;
  /** Puts a deleted note back, with its last text. */
  readonly restoreNote: (dossierId: string, path: string) => Promise<Result<void, DossierNotFound | NoteNotFound | Disconnected>>;
  /** A note or calc file in a Dossier, by its path in the Dossier's folder. */
  readonly watchNote: (dossierId: string, path: string) => Watch<NoteView, DossierNotFound | NoteNotFound>;
  /** A Dossier's signed Thesis, or the draft at `path`, or the proposal there while it waits (the draft made from it, once there is one); a view without one while there is none. */
  readonly watchThesis: (dossierId: string, path?: string) => Watch<ThesisView, DossierNotFound>;
  /** A note's or calc file's versions, newest first. */
  readonly watchNoteHistory: (dossierId: string, path: string) => Watch<NoteHistory, DossierNotFound | NoteNotFound>;
  /** A note, a calc file or a Thesis draft as it was at a version. */
  readonly watchNoteVersion: (
    dossierId: string,
    path: string,
    version: string,
  ) => Watch<FileAtVersion, DossierNotFound | NoteNotFound | NoteVersionNotFound>;
  /** Puts a version's text back as a new version. */
  readonly restoreVersion: (
    dossierId: string,
    path: string,
    version: string,
  ) => Promise<Result<void, DossierNotFound | NoteNotFound | NoteVersionNotFound | NoteEditRefused | Disconnected>>;
}

export interface ConnectOptions {
  /** The Host's origin, e.g. `http://127.0.0.1:7317`. */
  readonly origin: string;
  readonly sessionSecret: string;
  readonly reconnectDelayMs?: { readonly min: number; readonly max: number };
  /** How often to ping; a Host silent for this long counts as dropped. */
  readonly pingIntervalMs?: number;
  /** How long a read or command waits for a connection before giving up. */
  readonly waitForConnectionMs?: number;
}

type HostClient = RpcClient.FromGroup<typeof HostRpcs, RpcClientError.RpcClientError>;

const isTransport = (error: unknown) =>
  typeof error === "object" && error !== null && (error as { _tag?: unknown })._tag === "RpcClientError";

class Gap {
  readonly _tag = "Gap";
}

interface WatchEntry {
  snapshot: WatchSnapshot<any, any>;
  readonly listeners: Set<() => void>;
  readonly open: (client: HostClient, resume: Resume | undefined) => Stream.Stream<SubscriptionEvent<any>, any>;
  fiber: Fiber.Fiber<unknown, unknown> | undefined;
}

export const connectToHost = (options: ConnectOptions): HostConnection => {
  const listeners = new Set<() => void>();
  let snapshot: ConnectionSnapshot = { status: "connecting", host: undefined, hostStatus: emptySubscription() };
  const set = (patch: Partial<ConnectionSnapshot>) => {
    snapshot = { ...snapshot, ...patch };
    for (const listener of listeners) listener();
  };

  // The live client, while connected. Reads and commands wait for the next one.
  let current: HostClient | undefined;
  let nextClient = Deferred.makeUnsafe<HostClient>();
  const watches = new Map<string, WatchEntry>();

  const setWatch = (entry: WatchEntry, patch: Partial<WatchSnapshot<any, any>>) => {
    entry.snapshot = { ...entry.snapshot, ...patch };
    for (const listener of entry.listeners) listener();
  };

  // Runs one watch on one connection. A missing update restarts it from a
  // snapshot; a dropped connection ends it, and the next connection resumes it.
  const runWatch = (entry: WatchEntry, client: HostClient) => {
    const once = Effect.suspend(() =>
      entry.open(client, resumeFrom(entry.snapshot.state)).pipe(
        Stream.runForEach((event) => {
          const next = applyEvent(entry.snapshot.state, event);
          if (next === "gap") return Effect.fail(new Gap());
          setWatch(entry, { state: next, error: undefined });
          return Effect.void;
        }),
      ),
    );
    const loop: Effect.Effect<void> = once.pipe(
      Effect.catch((error: unknown) => {
        if (error instanceof Gap) {
          setWatch(entry, { state: { ...entry.snapshot.state, position: undefined } });
          return loop;
        }
        if (isTransport(error)) return Effect.void;
        setWatch(entry, { error });
        return Effect.void;
      }),
    );
    entry.fiber = Effect.runFork(loop);
  };

  const startWatch = (entry: WatchEntry) => {
    if (current !== undefined && entry.fiber === undefined) runWatch(entry, current);
  };
  const stopWatch = (entry: WatchEntry) => {
    if (entry.fiber !== undefined) Effect.runFork(Fiber.interrupt(entry.fiber));
    entry.fiber = undefined;
  };

  const watch = <A, E>(
    key: string,
    open: (client: HostClient, resume: Resume | undefined) => Stream.Stream<SubscriptionEvent<A>, E | RpcClientError.RpcClientError>,
  ): Watch<A, E> => ({
    getSnapshot: () => watches.get(key)?.snapshot ?? EMPTY_WATCH,
    subscribe: (listener) => {
      let entry = watches.get(key);
      if (entry === undefined) {
        entry = { snapshot: EMPTY_WATCH, listeners: new Set(), open, fiber: undefined };
        watches.set(key, entry);
      }
      entry.listeners.add(listener);
      startWatch(entry);
      return () => {
        entry.listeners.delete(listener);
        if (entry.listeners.size === 0) {
          stopWatch(entry);
          watches.delete(key);
        }
      };
    },
  });

  const awaitClient = Effect.suspend(() =>
    current !== undefined ? Effect.succeed(current) : Deferred.await(nextClient),
  ).pipe(
    Effect.timeoutOrElse({
      duration: options.waitForConnectionMs ?? 10_000,
      orElse: () => Effect.fail<Disconnected>({ _tag: "Disconnected" }),
    }),
  );

  const toResult = <A, E>(effect: Effect.Effect<A, E>): Promise<Result<A, E>> =>
    Effect.runPromiseExit(effect).then((exit) => {
      if (Exit.isSuccess(exit)) return { ok: true, value: exit.value };
      const failure = exit.cause.reasons.find((r) => r._tag === "Fail");
      if (failure !== undefined && failure._tag === "Fail") return { ok: false, error: failure.error };
      throw new Error(`Unexpected failure: ${String(exit.cause)}`);
    });

  /** A read: one try, on the current or next connection. */
  const read = <A, E>(f: (client: HostClient) => Effect.Effect<A, E | RpcClientError.RpcClientError>) =>
    toResult(
      awaitClient.pipe(
        Effect.flatMap(f),
        Effect.mapError((e) => (isTransport(e) ? ({ _tag: "Disconnected" } as Disconnected) : (e as E | Disconnected))),
      ),
    );

  /** A command: one request id, retried on the next connection until it gets an answer. */
  const command = <P extends object, A, E>(
    f: (client: HostClient, payload: P & { readonly requestId: any }) => Effect.Effect<A, E | RpcClientError.RpcClientError>,
    payload: P,
    requestId?: RequestId,
  ) =>
    toResult(
      sendCommand(
        (withId: P & { readonly requestId: any }) =>
          awaitClient.pipe(Effect.flatMap((client) => f(client, withId))),
        payload,
        { isRetryable: isTransport, retries: 10, ...(requestId !== undefined ? { requestId } : {}) },
      ).pipe(
        Effect.mapError((e) => (isTransport(e) ? ({ _tag: "Disconnected" } as Disconnected) : (e as Exclude<E, RpcClientError.RpcClientError> | Disconnected))),
      ),
    );

  const wsUrl = `${options.origin.replace(/^http/, "ws")}${WS_PATH}`;
  const protocolLayer = RpcClient.layerProtocolSocket({
    retryTransientErrors: false,
    pingInterval: options.pingIntervalMs ?? 5000,
  }).pipe(
    Layer.provide(Socket.layerWebSocket(wsUrl, { protocols: sessionProtocols(options.sessionSecret) })),
    Layer.provide(Socket.layerWebSocketConstructorGlobal),
    Layer.provide(RpcSerialization.layerJson),
  );

  // One connection, from open to drop. The Host's status is always watched,
  // so a drop shows even when nothing else is open.
  const connection = Effect.gen(function* () {
    const client = yield* RpcClient.make(HostRpcs);
    const host = yield* client["host.info"]();
    current = client;
    yield* Deferred.succeed(nextClient, client);
    set({ status: "connected", host });
    for (const entry of watches.values()) startWatch(entry);
    yield* client["host.status"]({ resume: resumeFrom(snapshot.hostStatus) }).pipe(
      Stream.runForEach((event) => {
        const next = applyEvent(snapshot.hostStatus, event);
        if (next === "gap") return Effect.fail(new Gap());
        set({ hostStatus: next });
        return Effect.void;
      }),
    );
  }).pipe(
    Effect.ensuring(
      Effect.sync(() => {
        current = undefined;
        nextClient = Deferred.makeUnsafe<HostClient>();
        for (const entry of watches.values()) stopWatch(entry);
      }),
    ),
    Effect.provide(protocolLayer),
    Effect.scoped,
  );

  const min = options.reconnectDelayMs?.min ?? 250;
  const max = options.reconnectDelayMs?.max ?? 5000;
  const loop = Effect.gen(function* () {
    let delay = min;
    for (;;) {
      const exit = yield* Effect.exit(connection);
      const wasConnected = snapshot.status === "connected";
      if (exit._tag === "Failure" && exit.cause.reasons.some((r) => r._tag === "Fail" && r.error instanceof Gap)) {
        set({ hostStatus: { ...snapshot.hostStatus, position: undefined } });
      }
      const session = yield* Effect.promise(() => checkSession(options.origin, options.sessionSecret));
      if (session === "refused") {
        set({ status: "refused" });
        return;
      }
      if (snapshot.status !== "connecting") set({ status: "disconnected" });
      delay = wasConnected ? min : Math.min(delay * 2, max);
      yield* Effect.sleep(delay);
    }
  });

  const fiber = Effect.runFork(loop);

  return {
    getSnapshot: () => snapshot,
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    close: () => {
      Effect.runFork(Fiber.interrupt(fiber));
    },
    findCompany: (query) => read((client) => client["company.find"]({ query })),
    readCitation: ({ dossierId, path, citationId, figure, marker, asSigned }) =>
      read((client) =>
        client["citation.read"]({ dossierId, path, citationId, ...(figure !== undefined ? { figure } : {}), ...(marker !== undefined ? { marker } : {}), ...(asSigned !== undefined ? { asSigned } : {}) }),
      ),
    searchDocuments: ({ dossierId, path, query }) => read((client) => client["document.search"]({ dossierId, path, query })),
    readPassage: ({ documentId, locator, passage }) => read((client) => client["document.read"]({ documentId, locator, passage })),
    previewFix: ({ dossierId, path, citationId, marker, how }) =>
      read((client) => client["citation.previewFix"]({ dossierId, path, citationId, how, ...(marker !== undefined ? { marker } : {}) })),
    fixCitation: ({ dossierId, path, citationId, marker, how, base, fingerprint }) =>
      command((client, payload) => client["citation.fix"](payload), {
        dossierId,
        path,
        citationId,
        how,
        base: [...base],
        fingerprint,
        ...(marker !== undefined ? { marker } : {}),
      }),
    citeCandidates: ({ dossierId, path, before, fixing }) =>
      read((client) =>
        client["citation.candidates"]({
          dossierId,
          ...(path !== undefined ? { path } : {}),
          ...(before !== undefined ? { before } : {}),
          ...(fixing !== undefined ? { fixing: { citationId: fixing.citationId, ...(fixing.marker !== undefined ? { marker: fixing.marker } : {}) } } : {}),
        }),
      ),
    addCitation: ({ dossierId, path, pick }) => command((client, payload) => client["citation.add"](payload), { dossierId, path, pick }),
    draftCitation: (input) => read((client) => client["citation.draft"](input)),
    createDossier: (input) =>
      command((client, payload) => client["dossier.create"](payload), {
        issuerId: input.issuerId,
        ...(input.listingId ? { listingId: input.listingId } : {}),
      }),
    setPinned: (dossierId, pinned) =>
      command((client, payload) => client["dossier.setPinned"](payload), { dossierId, pinned }),
    watchSidebar: () => watch<SidebarView, never>("sidebar", (client, resume) => client["sidebar.watch"]({ resume })),
    watchDossier: (dossierId) =>
      watch<DossierView, DossierNotFound>(`dossier/${dossierId}`, (client, resume) => client["dossier.watch"]({ dossierId, resume })),
    watchAnalystNotes: () => watch<AnalystNotesView, never>("analyst-notes", (client, resume) => client["analystNote.list"]({ resume })),
    createAnalystNote: ({ companies, passage }) =>
      command((client, payload) => client["analystNote.create"](payload), { companies: [...companies], ...(passage !== undefined ? { passage } : {}) }),
    setNoteCompanies: ({ path, base, companies }) =>
      command((client, payload) => client["analystNote.setCompanies"](payload), { path, base: [...base], companies: [...companies] }),
    deleteAnalystNote: (path) => command((client, payload) => client["analystNote.delete"](payload), { path }),
    watchFieldNotes: () => watch<FieldNotesView, never>("field-notes", (client, resume) => client["fieldNote.list"]({ resume })),
    captureFieldNote: ({ requestId, ...note }) => command((client, payload) => client["fieldNote.capture"](payload), note, requestId),
    setPrivate: (dossierId, path, isPrivate) => command((client, payload) => client["fieldNote.setPrivate"](payload), { dossierId, path, private: isPrivate }),
    deleteFieldNote: (dossierId, path) => command((client, payload) => client["fieldNote.delete"](payload), { dossierId, path }),
    sessionOptions: (dossierId) => read((client) => client["session.options"]({ dossierId })),
    startSession: (input) => command((client, payload) => client["session.start"](payload), { ...input }),
    askSideQuestion: (input) => command((client, payload) => client["session.askSideQuestion"](payload), { ...input }),
    draftThesis: (input) => command((client, payload) => client["session.draftThesis"](payload), { ...input }),
    redraftThesis: (dossierId, path) => command((client, payload) => client["session.redraftThesis"](payload), { dossierId, path }),
    replaceThesisDraft: (dossierId, path) => command((client, payload) => client["thesisDraft.replace"](payload), { dossierId, path }),
    startThesisDraft: (dossierId, from) => command((client, payload) => client["thesisDraft.start"](payload), { dossierId, from }),
    editThesisDraft: ({ requestId, ...edit }) => command((client, payload) => client["thesisDraft.edit"](payload), edit, requestId),
    markDeskItem: (input) => command((client, payload) => client["thesisDraft.mark"](payload), { ...input }),
    discardThesisDraft: (dossierId, path) => command((client, payload) => client["thesisDraft.discard"](payload), { dossierId, path }),
    dismissProposal: (input) => command((client, payload) => client["proposal.dismiss"](payload), { ...input }),
    createMandate: (name) => command((client, payload) => client["mandate.create"](payload), { name }),
    addDossierMandate: (dossierId, mandatePath) => command((client, payload) => client["dossier.addMandate"](payload), { dossierId, mandatePath }),
    addExampleMandates: () => command((client, payload) => client["mandate.addExamples"](payload), {}),
    answer: (sessionId, needId, answer) =>
      command((client, payload) => client["session.answer"](payload), { sessionId, needId, answer }),
    message: (sessionId, text) => command((client, payload) => client["session.message"](payload), { sessionId, text }),
    stopSession: (sessionId) => command((client, payload) => client["session.stop"](payload), { sessionId }),
    resumeSession: (sessionId, when) =>
      command((client, payload) => client["session.resume"](payload), { sessionId, when }),
    watchSessions: () => watch<SessionListView, never>("sessions", (client, resume) => client["session.list"]({ resume })),
    watchSession: (sessionId) =>
      watch<SessionView, SessionNotFound>(`session/${sessionId}`, (client, resume) => client["session.watch"]({ sessionId, resume })),
    editNote: ({ requestId, ...edit }) =>
      command((client, payload) => client["note.edit"](payload), { ...edit, changes: [...edit.changes] }, requestId),
    setReview: (input) => command((client, payload) => client["note.setReview"](payload), { ...input, base: [...input.base] }),
    restoreNote: (dossierId, path) => command((client, payload) => client["note.restore"](payload), { dossierId, path }),
    watchNote: (dossierId, path) =>
      watch<NoteView, DossierNotFound | NoteNotFound>(`note/${dossierId}/${path}`, (client, resume) =>
        client["note.watch"]({ dossierId, path, resume }),
      ),
    signThesis: (input) => command((client, payload) => client["thesis.sign"](payload), { ...input }),
    restoreSignedThesis: (dossierId, path) => command((client, payload) => client["thesis.restoreSigned"](payload), { dossierId, path }),
    watchThesis: (dossierId, path) =>
      watch<ThesisView, DossierNotFound>(`thesis/${dossierId}/${path ?? ""}`, (client, resume) => client["thesis.watch"]({ dossierId, ...(path === undefined ? {} : { path }), resume })),
    watchNoteHistory: (dossierId, path) =>
      watch<NoteHistory, DossierNotFound | NoteNotFound>(`history/${dossierId}/${path}`, (client, resume) =>
        client["note.history"]({ dossierId, path, resume }),
      ),
    watchNoteVersion: (dossierId, path, version) =>
      watch<FileAtVersion, DossierNotFound | NoteNotFound | NoteVersionNotFound>(`version/${dossierId}/${path}/${version}`, (client, resume) =>
        client["note.atVersion"]({ dossierId, path, version, resume }),
      ),
    restoreVersion: (dossierId, path, version) =>
      command((client, payload) => client["note.restoreVersion"](payload), { dossierId, path, version }),
  };
};

const EMPTY_WATCH: WatchSnapshot<never, never> = { state: emptySubscription(), error: undefined };
