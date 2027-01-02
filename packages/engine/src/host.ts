import { randomUUID } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import * as Http from "node:http";
import { hostname } from "node:os";
import { join } from "node:path";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import { HttpRouter, HttpServer, HttpServerRequest, HttpServerResponse, HttpStaticServer } from "effect/http";
import { RpcSerialization, RpcServer } from "effect/rpc";
import * as NodeHttpServer from "@effect/platform-node/NodeHttpServer";
import {
  ANALYST_NOTES,
  CONTRACT_VERSION,
  HostRpcs,
  type HostStatus,
  SESSION_PATH,
  WS_PATH,
  sessionName,
  sessionSecretFromProtocols,
} from "@capinaut/contracts";
import { createGatewayFromFile } from "@capinaut/gateway";
import packageJson from "../package.json" with { type: "json" };
import { makeCitationHealth } from "./citation-health.ts";
import { makeCommandLog } from "./command-log.ts";
import { makeCandidateSources } from "./candidate-sources.ts";
import { makeCitationViewer } from "./citation-view.ts";
import { makeCitationFixer } from "./citation-fix-service.ts";
import { makeCitePicker } from "./cite-picker.ts";
import { providerReader } from "./document-reader.ts";
import { type DataProviders, gatewayDataProviders } from "./data-providers.ts";
import { type Device, openDeviceAuth } from "./device-auth.ts";
import { PRIVATE_FIELD_NOTES_GLOB } from "./field-notes.ts";
import { type ClaudeEffort, makeClaudeCode } from "./harness/claude-code.ts";
import { makeDeskMarks } from "./desk-marks.ts";
import { makeNoteNotices } from "./note-notices.ts";
import type { Harness } from "./harness/harness.ts";
import { makeResearchFiles } from "./research-files.ts";
import { suggestedNameOf } from "./analyst-name.ts";
import { makeSignatures } from "./signatures.ts";
import { makeSessions, type Sessions } from "./sessions.ts";
import { openStore } from "./store.ts";
import { makeSubscriptionHub } from "./subscription-hub.ts";
import { makeWorkspace, type Workspace } from "./workspace.ts";

export interface HostOptions {
  /** Where the Host keeps its identity and the devices allowed in. */
  readonly dataDir: string;
  /** 0 picks a free port. */
  readonly port: number;
  readonly hostName?: string;
  /** Who My own statement names (`analyst=`, FORMAT.md §4.3). Default: the analyst's git name, else their OS account's (`analystNameOf`). */
  readonly analystName?: string;
  /** The `apps/web` build to serve. Without one, only the API answers. */
  readonly webRoot?: string;
  /** The research folder (format v0): the readable copy on disk. */
  readonly researchFolder: string;
  /** The gateway configuration, naming the user's Data Providers. A missing file means none. */
  readonly gatewayConfigPath: string;
  /** Tests pass their own providers instead of a gateway configuration. */
  readonly dataProviders?: DataProviders | "none";
  /** The harness sessions run on. Default: the user's own `claude` CLI. */
  readonly harness?: Harness;
  /** Model passed to the default Claude Code harness. Default `"opus"`. */
  readonly claudeModel?: string;
  /** Effort level passed to the default Claude Code harness. Default `"medium"`. */
  readonly claudeEffort?: ClaudeEffort;
  /** Harness sessions running at once. Default 3. */
  readonly sessionCap?: number;
}

export interface RunningHost {
  readonly hostId: string;
  readonly hostName: string;
  readonly port: number;
  readonly origin: string;
  /** Whether ⌘K can look companies up. */
  readonly dataProvidersSetUp: boolean;
  /** Makes a new one-time sign-in link. */
  readonly issueLink: () => string;
  readonly stop: () => Promise<void>;
}

/** Slice 1 listens on loopback only. */
const LISTEN_HOST = "127.0.0.1";

export const HOST_FILE = "host.json";

interface HostFile {
  readonly hostId: string;
  readonly port?: number;
  readonly pid?: number;
}

export const readHostFile = (dataDir: string): HostFile | undefined => {
  const path = join(dataDir, HOST_FILE);
  return existsSync(path) ? (JSON.parse(readFileSync(path, "utf8")) as HostFile) : undefined;
};

export const linkUrl = (origin: string, token: string) => `${origin}/#token=${token}`;

const json = (body: unknown, status = 200) => HttpServerResponse.jsonUnsafe(body, { status });

export const startHost = async (options: HostOptions): Promise<RunningHost> => {
  const auth = openDeviceAuth(options.dataDir);
  const hostId = readHostFile(options.dataDir)?.hostId ?? randomUUID();
  const hostName = options.hostName ?? hostname();
  const listening = Deferred.makeUnsafe<number>();
  const dataProviders =
    options.dataProviders === "none"
      ? undefined
      : (options.dataProviders ??
        (existsSync(options.gatewayConfigPath)
          ? gatewayDataProviders(createGatewayFromFile(options.gatewayConfigPath, { ignoreLimits: true }).gateway)
          : undefined));
  const store = await openStore(options.dataDir);
  const commands = makeCommandLog();
  // Notes and calcs written in the research folder come in as changes: a
  // session's writes are credited to it, anything else to "on disk". A
  // session's write that would undo the analyst's text keeps it, and says so
  // on the note and in the session.
  let sessionsRef: Sessions | undefined;
  const notices = makeNoteNotices(join(options.dataDir, "note-notices.json"));
  let refreshTheses = () => {};
  let listMandate = (_dossierId: string, _mandatePath: string) => {};
  let evidenceNotes: Workspace["evidenceNotes"] = () => [];
  let drafts: Workspace["drafts"] | undefined;
  const researchFiles = makeResearchFiles({
    onMandatesChanged: () => refreshTheses(),
    researchFolder: options.researchFolder,
    store,
    attribute: (dossierId, path, mtime, text) => sessionsRef?.authorOf(dossierId, path, mtime, text) ?? { _tag: "Disk" },
    stateFile: join(options.dataDir, "disk-versions.json"),
    onWriteError: (path, error) => Effect.runFork(Effect.logWarning(`Couldn't sync ${path}, will try again: ${String(error)}`)),
    onKept: (dossierId, path, author, characters) => {
      const sessionId = author._tag === "Agent" ? author.sessionId : undefined;
      try {
        const version = store.fileHeads(dossierId, path);
        notices.setKept(dossierId, path, { ...(sessionId ? { sessionId } : {}), at: new Date().toISOString(), characters, ...(version ? { version } : {}) });
      } finally {
        // The session hears of it even if the note's notice couldn't be saved.
        if (sessionId) {
          sessionsRef?.notice(
            sessionId,
            characters === 0
              ? `This session wrote to ${path}, which only the analyst writes. The analyst is told; write in the notes/ folder of this session's Dossier instead.`
              : `This session's write to ${path} would have deleted or changed the analyst's text. The Host kept the analyst's text and applied the rest of the write; read the file again before editing it.`,
          );
        }
      }
    },
    mayWrite: (sessionId, path) => sessionsRef?.mayWrite(sessionId, path) ?? true,
    onUndone: (dossierId, path, author, savedAs) => {
      const sessionId = author._tag === "Agent" ? author.sessionId : undefined;
      const version = store.fileHeads(dossierId, path);
      const text = store.fileText(dossierId, path);
      try {
        // A file that wasn't there has no page to say it on.
        if (text !== undefined) {
          notices.setKept(dossierId, path, {
            ...(sessionId ? { sessionId } : {}), at: new Date().toISOString(), characters: text.length,
            undone: savedAs === undefined ? {} : { savedAs }, ...(version ? { version } : {}),
          });
        }
      } finally {
        if (sessionId) {
          sessionsRef?.notice(
            sessionId,
            savedAs === undefined
              ? `This session deleted ${path}, which it may not change. The Host put it back.`
              : `This session wrote to ${path}, which it may not change. The Host undid it: ${text === undefined ? "the file is gone again" : "the file is as it was"}. What was written is in dossiers/${dossierId}/${savedAs}.`,
          );
        }
      }
    },
  });
  const sessions = await makeSessions({
    dataDir: options.dataDir,
    researchFolder: options.researchFolder,
    hostName,
    store,
    // Private Field Notes never reach the agent (format v0 §2.3).
    harness:
      options.harness ??
      makeClaudeCode({
        disallowedTools: [`Read(${PRIVATE_FIELD_NOTES_GLOB})`],
        ...(options.claudeModel !== undefined ? { model: options.claudeModel } : {}),
        ...(options.claudeEffort !== undefined ? { effort: options.claudeEffort } : {}),
      }),
    gatewayConfigPath: options.gatewayConfigPath,
    ...(options.sessionCap !== undefined ? { cap: options.sessionCap } : {}),
    // Its shell can reach the Analyst notes too: they're put right before its next tool call.
    onFilesWritten: (dossierId) => [dossierId, ANALYST_NOTES].forEach((id) => researchFiles.sync(id)),
    evidence: (dossierId) => evidenceNotes(dossierId),
    onProposal: (input) => drafts?.arrived(input) ?? input.path,
    onDraftChanged: () => refreshTheses(),
    onMandateDrafted: (dossierId, mandatePath) => listMandate(dossierId, mandatePath),
    // Sessions read Analyst notes too: both are written first.
    beforeTool: (dossierId) => [dossierId, ANALYST_NOTES].every((id) => researchFiles.flush(id)),
  });
  sessionsRef = sessions;
  // What the Host was signing when it stopped, before anything else is read from disk.
  const signatures = makeSignatures({ dataDir: options.dataDir, files: researchFiles, store });
  await signatures.ready().catch((error: unknown) => Effect.runFork(Effect.logWarning(`Couldn't finish or undo what was being signed when the Host stopped: ${String(error)}`)));
  researchFiles.sync();
  const stopWatching = researchFiles.watch();
  // Every evidence note's citations are checked through the gateway, again whenever it changes.
  // One reader for both, so the viewer opens a page the check just read without another call.
  const reader = dataProviders === undefined ? undefined : providerReader(dataProviders);
  const health = makeCitationHealth({ store, reader, dataDir: options.dataDir, settleMs: 1000 });
  const citations = makeCitationViewer({ store, reader, health });
  const candidates = makeCandidateSources({ store, providers: dataProviders, reader });
  const picker = makeCitePicker({ store, reader, health, researchFolder: options.researchFolder, analyst: options.analystName });
  const fixer = makeCitationFixer({ store, reader, health, picker });

  let name: string | undefined;
  const suggestedSigner = () => (name ??= suggestedNameOf(options.analystName));

  const program = Effect.gen(function* () {
    const status = yield* makeSubscriptionHub<HostStatus>({
      startedAt: new Date().toISOString(),
      clients: 0,
    });
    const workspace = yield* makeWorkspace({
      store,
      dataProviders,
      gatewayConfigPath: options.gatewayConfigPath,
      researchFolder: options.researchFolder,
      health,
      citations,
      candidates,
      fixer,
      picker,
      onDossierCreated: (dossierId) => researchFiles.sync(dossierId),
      onNoteEdited: (dossierId, path) => researchFiles.edited(dossierId, path),
      createFile: (dossierId, path, text, author, how) => researchFiles.create(dossierId, path, text, author, how),
      moveFile: (dossierId, path, isPrivate, author, requestId) => researchFiles.move(dossierId, path, isPrivate, author, requestId),
      removeFile: (dossierId, path, author) => researchFiles.remove(dossierId, path, author),
      restoreFile: (dossierId, path, author) => researchFiles.restore(dossierId, path, author),
      deviceLabel: (deviceId) => auth.label(deviceId),
      sessionName: (sessionId) => {
        const session = sessions.list().sessions.find((s) => s.id === sessionId);
        return session && sessionName(session.kind);
      },
      proposalOffered: sessions.offers,
      draftedBy: sessions.draftedBy,
      signing: { files: researchFiles, signatures, suggestedSigner },
      notices,
      marks: makeDeskMarks(join(options.dataDir, "desk-marks.json")),
    });
    refreshTheses = workspace.refreshTheses;
    // A Mandate that can't be written there is drafted for all the same.
    listMandate = (dossierId, mandatePath) => Effect.runFork(Effect.ignore(workspace.addDossierMandate({ dossierId, mandatePath })));
    evidenceNotes = workspace.evidenceNotes;
    drafts = workspace.drafts;
    let port = 0;

    // A page on another site can point its own hostname at 127.0.0.1 (DNS
    // rebinding). Answering only requests addressed to loopback stops it.
    const addressedToUs = (request: HttpServerRequest.HttpServerRequest) => {
      const host = request.headers["host"];
      return host === `${LISTEN_HOST}:${port}` || host === `localhost:${port}`;
    };
    const guarded = <E, R>(
      handler: Effect.Effect<HttpServerResponse.HttpServerResponse, E, R>,
    ): Effect.Effect<HttpServerResponse.HttpServerResponse, E, R | HttpServerRequest.HttpServerRequest> =>
      Effect.gen(function* () {
        const request = yield* HttpServerRequest.HttpServerRequest;
        return addressedToUs(request) ? yield* handler : json({ error: "wrong_host" }, 421);
      });

    const deviceFromBearer = (request: HttpServerRequest.HttpServerRequest): Device | undefined => {
      const header = request.headers["authorization"] ?? "";
      return header.startsWith("Bearer ") ? auth.verify(header.slice("Bearer ".length)) : undefined;
    };

    const signIn = HttpRouter.add(
      "POST",
      SESSION_PATH,
      guarded(
        Effect.gen(function* () {
          const request = yield* HttpServerRequest.HttpServerRequest;
          const body = yield* request.json.pipe(Effect.orElseSucceed(() => ({})));
          const token = typeof (body as { token?: unknown }).token === "string" ? (body as { token: string }).token : "";
          const grant = auth.exchange(token);
          return grant === undefined ? json({ error: "link_refused" }, 401) : json(grant);
        }),
      ),
    );

    const checkSession = HttpRouter.add(
      "GET",
      SESSION_PATH,
      guarded(
        Effect.gen(function* () {
          const device = deviceFromBearer(yield* HttpServerRequest.HttpServerRequest);
          return device === undefined ? json({ error: "session_refused" }, 401) : json({ deviceId: device.id });
        }),
      ),
    );

    const rpc = HttpRouter.add(
      "GET",
      WS_PATH,
      guarded(
        Effect.gen(function* () {
          const request = yield* HttpServerRequest.HttpServerRequest;
          const secret = sessionSecretFromProtocols(request.headers["sec-websocket-protocol"]);
          const device = secret === undefined ? undefined : auth.verify(secret);
          if (device === undefined) return json({ error: "session_refused" }, 401);

          // Commands never say who is acting: it's this connection's device.
          const stamp = (requestId: string) => ({ deviceId: device.id, requestId });
          const once = <A, E>(requestId: string, command: Effect.Effect<A, E>) =>
            commands.run(`${device.id}/${requestId}`, command);
          const handlers = HostRpcs.toLayer({
            "host.info": () =>
              Effect.succeed({
                hostId,
                hostName,
                engineVersion: packageJson.version,
                contractVersion: CONTRACT_VERSION,
                connection: { deviceId: device.id, onHost: device.onHost },
              }),
            "host.status": ({ resume }) => status.subscribe(resume),
            "company.find": ({ query }) => workspace.findCompany(query),
            "citation.read": (payload) => workspace.readCitation(payload),
            "document.search": (payload) => workspace.searchDocuments(payload),
            "document.read": (payload) => workspace.readPassage(payload),
            "citation.previewFix": (payload) => workspace.previewFix(payload),
            "citation.candidates": (payload) => workspace.citeCandidates(payload),
            "citation.draft": (payload) => workspace.draftCitation(payload),
            "sidebar.watch": ({ resume }) => workspace.watchSidebar(resume),
            "dossier.watch": ({ dossierId, resume }) => workspace.watchDossier(dossierId, resume),
            "analystNote.list": ({ resume }) => workspace.watchAnalystNotes(resume),
            "fieldNote.list": ({ resume }) => workspace.watchFieldNotes(resume),
            "note.watch": ({ dossierId, path, resume }) => workspace.watchNote(dossierId, path, resume, device.id),
            "thesis.watch": ({ dossierId, path, resume }) => workspace.watchThesis(dossierId, path, resume),
            "note.history": ({ dossierId, path, resume }) => workspace.watchHistory(dossierId, path, resume),
            "note.atVersion": ({ dossierId, path, version, resume }) => workspace.watchVersion(dossierId, path, version, resume),
            "dossier.create": ({ requestId, issuerId, listingId }) =>
              once(requestId, workspace.createDossier({ issuerId, listingId }, stamp(requestId))),
            "dossier.setPinned": ({ requestId, dossierId, pinned }) =>
              once(requestId, workspace.setPinned(dossierId, pinned, stamp(requestId))),
            "note.edit": ({ requestId, dossierId, path, base, changes }) =>
              once(requestId, workspace.editNote({ dossierId, path, base, changes }, stamp(requestId))),
            "note.restore": ({ requestId, dossierId, path }) =>
              once(requestId, workspace.restoreNote({ dossierId, path }, stamp(requestId))),
            "note.restoreVersion": ({ requestId, dossierId, path, version }) =>
              once(requestId, workspace.restoreVersion({ dossierId, path, version }, stamp(requestId))),
            "note.setReview": ({ requestId, dossierId, path, base, status }) =>
              once(requestId, workspace.setReview({ dossierId, path, base, status }, stamp(requestId))),
            "analystNote.create": ({ requestId, ...input }) => once(requestId, workspace.createAnalystNote(input, stamp(requestId))),
            "analystNote.setCompanies": ({ requestId, path, base, companies }) =>
              once(requestId, workspace.setNoteCompanies({ path, base, companies }, stamp(requestId))),
            "analystNote.delete": ({ requestId, path }) => once(requestId, workspace.deleteAnalystNote({ path }, stamp(requestId))),
            "mandate.create": ({ requestId, name }) => once(requestId, workspace.createMandate({ name }, stamp(requestId))),
            "dossier.addMandate": ({ requestId, ...input }) => once(requestId, workspace.addDossierMandate(input)),
            "mandate.addExamples": ({ requestId }) => once(requestId, workspace.addExampleMandates(stamp(requestId))),
            "fieldNote.capture": ({ requestId, ...input }) => once(requestId, workspace.captureFieldNote(input, stamp(requestId))),
            "fieldNote.setPrivate": ({ requestId, ...input }) => once(requestId, workspace.setPrivate(input, stamp(requestId))),
            "fieldNote.delete": ({ requestId, ...input }) => once(requestId, workspace.deleteFieldNote(input, stamp(requestId))),
            "citation.fix": ({ requestId, ...fix }) => once(requestId, workspace.fixCitation(fix, stamp(requestId))),
            "citation.add": ({ requestId, dossierId, path, pick }) =>
              once(requestId, workspace.addCitation({ dossierId, path, pick }, stamp(requestId))),
            "session.options": ({ dossierId }) => sessions.options(dossierId),
            "session.list": ({ resume }) => sessions.watchList(resume),
            "session.watch": ({ sessionId, resume }) => sessions.watch(sessionId, resume),
            "session.start": ({ requestId, dossierId, methodPath, harness }) =>
              once(requestId, sessions.start({ dossierId, methodPath, harness }, stamp(requestId))),
            "session.askSideQuestion": ({ requestId, ...input }) =>
              once(requestId, sessions.askSideQuestion(input, stamp(requestId))),
            "session.draftThesis": ({ requestId, ...input }) => once(requestId, sessions.draftThesis(input, stamp(requestId))),
            "session.redraftThesis": ({ requestId, ...input }) => once(requestId, sessions.redraftThesis(input, stamp(requestId))),
            "thesisDraft.start": ({ requestId, ...input }) => once(requestId, workspace.drafts.start(input, stamp(requestId))),
            "thesisDraft.replace": ({ requestId, ...input }) => once(requestId, workspace.drafts.replace(input, stamp(requestId))),
            "thesisDraft.edit": ({ requestId, ...input }) => once(requestId, workspace.drafts.edit(input, stamp(requestId))),
            "thesisDraft.mark": ({ requestId, ...input }) => once(requestId, workspace.drafts.mark(input, stamp(requestId))),
            "thesisDraft.discard": ({ requestId, ...input }) => once(requestId, workspace.drafts.discard(input, stamp(requestId))),
            "thesis.sign": ({ requestId, ...input }) => once(requestId, workspace.signing.sign(input, stamp(requestId))),
            "thesis.restoreSigned": ({ requestId, ...input }) => once(requestId, workspace.signing.restore(input, stamp(requestId))),
            "proposal.dismiss": ({ requestId, ...input }) => once(requestId, workspace.drafts.dismiss(input, stamp(requestId))),
            "session.answer": ({ requestId, sessionId, needId, answer }) =>
              once(requestId, sessions.answer(sessionId, needId, answer, stamp(requestId))),
            "session.message": ({ requestId, sessionId, text }) =>
              once(requestId, sessions.message(sessionId, text, stamp(requestId))),
            "session.stop": ({ requestId, sessionId }) => once(requestId, sessions.stop(sessionId, stamp(requestId))),
            "session.resume": ({ requestId, sessionId, when }) =>
              once(requestId, sessions.resume(sessionId, when, stamp(requestId))),
          });
          const { protocol, httpEffect } = yield* RpcServer.makeProtocolWithHttpEffectWebsocket;
          yield* RpcServer.make(HostRpcs, { disableTracing: true, disableFatalDefects: true }).pipe(
            Effect.provideService(RpcServer.Protocol, protocol),
            Effect.provide(handlers),
            Effect.forkScoped,
          );
          yield* status.update((s) => ({ ...s, clients: s.clients + 1 }));
          yield* Effect.addFinalizer(() => status.update((s) => ({ ...s, clients: s.clients - 1 })));
          return yield* httpEffect;
        }).pipe(Effect.provide(RpcSerialization.layerJson)),
      ),
    );

    const web =
      options.webRoot !== undefined && existsSync(join(options.webRoot, "index.html"))
        ? HttpRouter.use((router) =>
            Effect.gen(function* () {
              const serveFile = yield* HttpStaticServer.make({ root: options.webRoot!, spa: true });
              // The app's own routes, including note URLs that end in `.md`, which the
              // static server would take for a missing file.
              const app = guarded(HttpServerResponse.file(join(options.webRoot!, "index.html")).pipe(Effect.orDie));
              yield* router.add("GET", "/dossiers/*", app);
              yield* router.add("GET", "/sessions/*", app);
              yield* router.add("GET", "/notes/*", app);
              yield* router.add("GET", "/mandates/*", app);
              yield* router.add("GET", "/*", guarded(serveFile));
            }),
          )
        : HttpRouter.add(
            "GET",
            "/*",
            guarded(Effect.succeed(HttpServerResponse.text("The web build is missing: npm run build", { status: 404 }))),
          );

    const routes = Layer.mergeAll(signIn, checkSession, rpc, web);
    const server = HttpRouter.serve(routes, { disableListenLog: true, disableLogger: true }).pipe(
      Layer.provideMerge(NodeHttpServer.layer(() => Http.createServer(), { host: LISTEN_HOST, port: options.port })),
    );

    yield* Effect.gen(function* () {
      const address = (yield* HttpServer.HttpServer).address;
      port = "port" in address ? address.port : 0;
      yield* Deferred.succeed(listening, port);
      return yield* Effect.never;
    }).pipe(Effect.provide(server));
  }).pipe(Effect.scoped);

  const fiber = Effect.runFork(program);
  const port = await Promise.race([
    Effect.runPromise(Deferred.await(listening)),
    Effect.runPromise(Fiber.join(fiber)).then(() => {
      throw new Error("The Host stopped while starting");
    }),
  ]);
  const origin = `http://${LISTEN_HOST}:${port}`;
  writeFileSync(join(options.dataDir, HOST_FILE), `${JSON.stringify({ hostId, port, pid: process.pid }, null, 2)}\n`, {
    mode: 0o600,
  });

  return {
    hostId,
    hostName,
    port,
    origin,
    dataProvidersSetUp: dataProviders !== undefined,
    issueLink: () => linkUrl(origin, auth.issueLinkToken()),
    stop: async () => {
      await Effect.runPromise(Fiber.interrupt(fiber));
      stopWatching();
      researchFiles.flush();
      health.close();
      await sessions.close();
      // A session's last write may have merged with edits not on disk yet.
      researchFiles.flush();
      researchFiles.close();
      await store.close();
      await dataProviders?.close();
    },
  };
};
