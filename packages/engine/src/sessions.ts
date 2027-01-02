import { createHash, randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, renameSync, writeFileSync } from "node:fs";
import { isAbsolute, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import * as Effect from "effect/Effect";
import * as Stream from "effect/Stream";
import {
  ANALYST_NOTES,
  isDraftPath,
  isFieldNote,
  type Answer,
  DossierNotFound,
  type DraftEvidence,
  type HarnessId,
  HarnessNotReady,
  type HarnessState,
  MandateNotFound,
  MethodNotFound,
  type MandateRef,
  type NeedsYou,
  type NoteAuthor,
  NoteNotFound,
  type PlaybookRef,
  PRIVATE_FIELD_NOTE_REFUSED,
  researchPathOf,
  type Resume,
  SessionNotFound,
  type SessionKind,
  type SessionListView,
  type SessionOptions,
  SessionStateConflict,
  type SessionStatus,
  type SessionSummary,
  type SessionView,
  type SideQuestion,
  SideQuestionRefused,
  type SubscriptionEvent,
  THESIS_PATH,
  isThesisPath,
  ThesisDraftRefused,
  type TranscriptEntry,
} from "@capinaut/contracts";
import { stripMarkers } from "./analyst-markers.ts";
import { type EvidenceScan, scanEvidence } from "./evidence.ts";
import { deepDivePrompt, resumePrompt } from "./harness/deep-dive-prompt.ts";
import type { Harness, HarnessEvent, HarnessRun } from "./harness/harness.ts";
import { inFieldNotes, isPrivateFile } from "./field-notes.ts";
import { liveThesis } from "./thesis.ts";
import { citedIn, sideQuestionPrompt, sideQuestionResumePrompt } from "./harness/side-question-prompt.ts";
import { decidePermission, shellCommandOf } from "./harness/permission-policy.ts";
import { fixProposalPrompt, proposalResumePrompt, redraftNote, redraftPrompt, thesisDraftPrompt } from "./harness/proposal-prompt.ts";
import { exampleMandates, listMandates, mandateSlug, primaryMandate } from "./mandates.ts";
import { listMethods, readMethod } from "./methods.ts";
import { mayWrite, withKind } from "./session-kinds.ts";
import type { Stamp, Store } from "./store.ts";
import { answersIn, answersMissing } from "./thesis-desk.ts";
import type { Answered } from "./thesis-edit.ts";
import { readThesis } from "./thesis-file.ts";
import { proposalProblems } from "./thesis-proposal.ts";
import { makeSubscriptionHub, type SubscriptionHub } from "./subscription-hub.ts";

// Harness sessions on this Host (docs/ui/sessions.md): one session runs one
// Method on one company, drafts a proposal, or answers one Side question,
// read-only. Its kind says which. The Host spawns the harness, answers what the
// policy allows, holds what needs the analyst as Needs you cards, and keeps
// at most `cap` sessions running; the rest queue. A usage limit stops the
// session with the harness's reset time and pauses the queue: nothing
// resumes until the analyst says so.

/** The MCP server name the Host gives its gateway inside a session. */
export const DATA_PROVIDER_SERVER = "capinaut";

export interface SessionsOptions {
  /** Sessions are kept under `<dataDir>/sessions/`. */
  readonly dataDir: string;
  readonly researchFolder: string;
  readonly hostName: string;
  readonly store: Store;
  readonly harness: Harness;
  /** The gateway configuration; when the file exists, sessions get the Data Providers through it. */
  readonly gatewayConfigPath?: string | undefined;
  /** How to run the gateway over stdio; `serve --config <path> --research-folder <researchFolder> --stdio` is added. */
  readonly gatewayCommand?: ReadonlyArray<string>;
  /** Harness sessions running at once on this Host. Default 3. */
  readonly cap?: number;
  /** How long the harness must be idle, with nothing in the background, before its input is closed. */
  readonly idleEndMs?: number;
  /** Called after the harness may have written files in a Dossier's folder. */
  readonly onFilesWritten?: (dossierId: string) => void;
  /** Writes the analyst's pending edits to disk; false if some couldn't be written. */
  readonly beforeTool?: (dossierId: string) => boolean;
  /** The evidence notes a Thesis is drafted from: the latest of each Playbook, newest first. */
  readonly evidence?: (dossierId: string) => ReadonlyArray<DraftEvidence>;
  /**
   * Called when a new proposal passed the Host's check, before it's offered: puts it where it belongs and says where
   * that is (`ThesisDrafts.arrived`). `previous`: this session's one before. Without, it stays where it was written.
   */
  readonly onProposal?: (input: { readonly dossierId: string; readonly path: string; readonly previous?: string | undefined; readonly answers?: ReadonlyArray<Answered>; readonly by: NoteAuthor }) => string;
  /** Called when a Thesis draft's proposal may be offered now, or no longer. */
  readonly onDraftChanged?: (dossierId: string) => void;
  /** Called when a Thesis is to be drafted for a Mandate, which the Dossier may not list yet. */
  readonly onMandateDrafted?: (dossierId: string, mandatePath: string) => void;
  readonly now?: () => Date;
}

/**
 * A change is a session's only when that session wrote the file: a Write or Edit call names it and
 * the file changed during the call, or it changed during a shell command or this long after it.
 * Chosen while building slice 2.
 */
export const WRITE_WINDOW_MS = 5_000;
/** File times can trail the clock a little, and some file systems keep whole seconds. */
const CLOCK_SKEW_MS = 1_000;
const FILE_WRITES = new Set(["Write", "Edit", "MultiEdit", "NotebookEdit"]);

// What a Write or Edit leaves in its file, as the file is read (without markers): a Write's whole
// text; an Edit's new text, or for a deletion, its old text gone (an Edit's old text is unique in
// the file, or replaced everywhere). A change to the file without that, such as a text editor's
// save while the call waits, isn't the call's. A MultiEdit's later edits can rewrite its earlier
// ones, so one of them showing is enough. Line endings and curly quotes don't count.
const plainText = (text: string) => text.replace(/\r\n/g, "\n").replace(/[\u2018\u2019]/g, "'").replace(/[\u201c\u201d]/g, '"');
const wroteIn = (wrote: Wrote | undefined, raw: string): boolean => {
  if (wrote === undefined) return true;
  const file = plainText(stripMarkers(raw));
  if (wrote.whole !== undefined) return file === wrote.whole;
  // An Edit's old text is unique in the file as it is on disk, markers and all.
  const disk = plainText(raw);
  const shows = [...wrote.has.map((t) => file.includes(t)), ...wrote.gone.map((t) => !disk.includes(t))];
  return shows.length === 0 || shows.some(Boolean);
};
type Wrote = { readonly whole?: string; readonly has: ReadonlyArray<string>; readonly gone: ReadonlyArray<string> };
const wroteBy = (name: string, input: Record<string, unknown>): Wrote => {
  const edits: Array<Record<string, unknown>> =
    name === "Edit" ? [input] : name === "MultiEdit" && Array.isArray(input["edits"]) ? (input["edits"] as Array<Record<string, unknown>>) : [];
  const text = (value: unknown) => (typeof value === "string" && stripMarkers(value).length > 0 ? [plainText(stripMarkers(value))] : []);
  const asOnDisk = (value: unknown) => (typeof value === "string" && value.length > 0 ? [plainText(value)] : []);
  if (name === "Write") return { ...(typeof input["content"] === "string" ? { whole: plainText(stripMarkers(input["content"])) } : {}), has: [], gone: [] };
  return {
    has: edits.flatMap((e) => text(e["new_string"])),
    gone: edits.flatMap((e) => (text(e["new_string"]).length ? [] : asOnDisk(e["old_string"]))),
  };
};

export interface Sessions {
  readonly options: (dossierId: string) => Effect.Effect<SessionOptions, DossierNotFound>;
  readonly start: (
    input: { readonly dossierId: string; readonly methodPath: string; readonly harness: HarnessId },
    stamp: Stamp,
  ) => Effect.Effect<{ readonly sessionId: string }, DossierNotFound | MethodNotFound | HarnessNotReady>;
  readonly answer: (
    sessionId: string,
    needId: string,
    answer: Answer,
    stamp: Stamp,
  ) => Effect.Effect<void, SessionNotFound | SessionStateConflict>;
  readonly message: (
    sessionId: string,
    text: string,
    stamp: Stamp,
  ) => Effect.Effect<void, SessionNotFound | SessionStateConflict | HarnessNotReady>;
  readonly stop: (sessionId: string, stamp: Stamp) => Effect.Effect<void, SessionNotFound>;
  /** Starts a Side question on the Host's harness: no Method, and every write refused. */
  readonly askSideQuestion: (
    input: SideQuestion & { readonly dossierId: string; readonly thesis?: string | undefined },
    stamp: Stamp,
  ) => Effect.Effect<{ readonly sessionId: string }, DossierNotFound | NoteNotFound | SideQuestionRefused | HarnessNotReady>;
  /** Starts a session that drafts a Thesis against a Mandate and ends in a proposal. */
  readonly draftThesis: (
    input: { readonly dossierId: string; readonly mandatePath: string; readonly instructions?: string | undefined; readonly buildOnDraft?: boolean | undefined },
    stamp: Stamp,
  ) => Effect.Effect<{ readonly sessionId: string }, DossierNotFound | MandateNotFound | ThesisDraftRefused | HarnessNotReady>;
  /** Asks the session a draft's proposal came from for a new one, with the analyst's answers in the draft. */
  readonly redraftThesis: (
    input: { readonly dossierId: string; readonly path: string },
    stamp: Stamp,
  ) => Effect.Effect<{ readonly sessionId: string }, DossierNotFound | ThesisDraftRefused | HarnessNotReady>;
  readonly resume: (
    sessionId: string,
    when: "now" | "reset",
    stamp: Stamp,
  ) => Effect.Effect<void, SessionNotFound | SessionStateConflict | HarnessNotReady>;
  readonly watchList: (resume?: Resume) => Stream.Stream<SubscriptionEvent<SessionListView>>;
  readonly watch: (sessionId: string, resume?: Resume) => Stream.Stream<SubscriptionEvent<SessionView>, SessionNotFound>;
  readonly list: () => SessionListView;
  readonly view: (sessionId: string) => SessionView | undefined;
  /**
   * The running session that wrote `path` (relative to the Dossier's folder; under `ANALYST_NOTES`, or for a Field Note, any session's), changed at `at` to
   * `text` (as on disk, with markers) when known; none for any other change.
   */
  readonly authorOf: (dossierId: string, path: string, at: Date, text?: string) => NoteAuthor | undefined;
  /** Whether a session may write a file of its Dossier's: by its kind, and not a proposal of its the analyst has. True for one that isn't known. */
  readonly mayWrite: (sessionId: string, path: string) => boolean;
  /**
   * Whether a proposal's file can be shown: not while a session is still writing it, nor one that failed the Host's
   * check or whose session was stopped first. True for a file no session here wrote.
   */
  readonly offers: (dossierId: string, path: string) => boolean;
  /** The session a proposal the analyst has is from (the last to write it, when a new one took its place), and its last proposal. */
  readonly draftedBy: (dossierId: string, path: string) => { readonly sessionId: string; readonly proposalPath: string } | undefined;
  /** Adds a notice to a session's transcript. */
  readonly notice: (sessionId: string, text: string) => void;
  /** Ends every run (the sessions show as stopped next time) and saves. */
  readonly close: () => Promise<void>;
}

/** A Needs you card plus what the Host must send back to the harness. */
type PendingNeed = NeedsYou & {
  readonly requestId: string;
  readonly input: Record<string, unknown>;
  readonly toolUseId?: string;
};

interface SessionRecord {
  readonly id: string;
  readonly dossierId: string;
  readonly dossierName: string;
  readonly ticker?: string;
  kind: SessionKind;
  readonly harness: HarnessId;
  readonly createdAt: string;
  status: SessionStatus;
  statusDetail?: string;
  resetsAt?: string;
  resumeAt?: string;
  harnessSessionId?: string;
  /** What to send when the session next starts (queued, or a message after it ended). */
  nextPrompt?: string;
  transcript: TranscriptEntry[];
  usage: { inputTokens: number; outputTokens: number; costUsd?: number };
  /** A Thesis draft's last finished check: of the text with this digest, and what was wrong with it. */
  proposal?: { state: "ready" | "unusable"; digest?: string; problems: ReadonlyArray<string>; at?: string };
  /** Proposals of its the analyst has besides the one its kind names. */
  earlier?: string[];
  /**
   * It was asked something more with its proposal ready (`SessionSummary.redraft`): a new one goes in a file of its own
   * (`path`), and the one the analyst has isn't touched. `answers`: what it was given.
   */
  redraft?: { readonly path: string; readonly asked: "answers" | "message"; readonly at: string; readonly answers?: ReadonlyArray<Answered>; readonly problems?: ReadonlyArray<string> };
  redraftedAt?: string;
}

interface Live {
  readonly run: HarnessRun;
  /** Messages sent that the harness hasn't finished yet. */
  pendingTurns: number;
  /** Between a turn's start and its result. */
  inTurn: boolean;
  /**
   * Subagents or shells the harness runs in the background. The main turn
   * can end while they work; the harness starts a new turn when they report.
   */
  background: number;
  idleTimer?: ReturnType<typeof setTimeout>;
  /** Input closed: the harness exits once it's done. */
  ending: boolean;
  stopping: boolean;
  limit?: { readonly resetsAt?: string };
  readonly needs: PendingNeed[];
  readonly denied: Set<string>;
  /** Messages that came while the harness was ending; they start the next run. */
  readonly later: string[];
  /** The run's file-writing tool calls: the file a Write or Edit names (from the research folder; none for a shell command), and when it ran. */
  // `wrote`: for a Write or Edit, what it leaves in the file.
  readonly writes: Array<{ readonly id: string; readonly path?: string; readonly wrote?: Wrote; readonly start: number; end?: number }>;
  /**
   * Writing the analyst's edits before a tool call (`flushingFor`, if known): what's found on disk
   * then isn't that call's, or another's not yet let through.
   */
  flushing: boolean;
  flushingFor?: string;
  /** Tool calls let through after the analyst's edits were written; they may be writing now. */
  readonly allowed: Set<string>;
  /** Tool calls the Host stopped before they ran (the analyst's edits couldn't be written first). */
  readonly notRun: Set<string>;
  /** Where the harness's shell was as each tool call came. */
  readonly cwds: Map<string, string>;
  /** The session was told what's wrong with its proposal: it's asked once a run. */
  askedToFix?: boolean;
  killTimer?: ReturnType<typeof setTimeout>;
}

const TRANSCRIPT_IN_VIEW = 300;
const TRANSCRIPT_KEPT = 5000;
const STOP_GRACE_MS = 5000;
const HARNESS_STATE_TTL_MS = 30_000;

/** What a Method's session writes its evidence notes from; other kinds run none. */
const playbooksOf = ({ kind }: Pick<SessionRecord, "kind">): ReadonlyArray<PlaybookRef> => (kind._tag === "Method" ? kind.playbooks : []);

const newSessionId = () => `s_${randomBytes(12).toString("base64url")}`;
const newNeedId = () => `n_${randomBytes(9).toString("base64url")}`;

const digestOf = (text: string) => createHash("sha256").update(stripMarkers(text)).digest("hex").slice(0, 32);

const str = (value: unknown) => (typeof value === "string" ? value : "");

/** Why a tool call doesn't run: it would read a file without the analyst's newest edits. */
const UNWRITTEN = "The analyst's newest edits couldn't be written to disk yet, so this tool call didn't run. Try it again shortly.";

export const makeSessions = async (options: SessionsOptions): Promise<Sessions> => {
  const { store, harness, researchFolder } = options;
  const now = options.now ?? (() => new Date());
  const cap = options.cap ?? 3;
  const idleEndMs = options.idleEndMs ?? 3000;
  const dir = join(options.dataDir, "sessions");
  mkdirSync(dir, { recursive: true });

  // ---- The gateway inside sessions ---------------------------------------
  const mcpConfigPath =
    options.gatewayConfigPath !== undefined && existsSync(options.gatewayConfigPath)
      ? (() => {
          const command = options.gatewayCommand ?? [
            process.execPath,
            fileURLToPath(new URL("../../gateway/src/cli.ts", import.meta.url)),
          ];
          const path = join(dir, "mcp.json");
          const config = {
            mcpServers: {
              [DATA_PROVIDER_SERVER]: {
                type: "stdio",
                command: command[0],
                // The Host's research folder wins over the configuration's, so calcs land beside the notes. Paths are
                // absolute, as the gateway runs inside the research folder.
                args: [...command.slice(1), "serve", "--config", resolve(options.gatewayConfigPath), "--research-folder", resolve(researchFolder), "--stdio"],
              },
            },
          };
          writeFileSync(path, `${JSON.stringify(config, null, 2)}\n`, { mode: 0o600 });
          return path;
        })()
      : undefined;

  // ---- State ---------------------------------------------------------------
  const records = new Map<string, SessionRecord>();
  /** The session whose files are being read now, as a call of its ended. */
  let readingFor: string | undefined;
  const filesWritten = (record: SessionRecord) => {
    readingFor = record.id;
    try {
      options.onFilesWritten?.(record.dossierId);
    } finally {
      readingFor = undefined;
    }
  };
  const live = new Map<string, Live>();
  const evidence = new Map<string, EvidenceScan>();
  const hubs = new Map<string, SubscriptionHub<SessionView>>();
  const resumeTimers = new Map<string, ReturnType<typeof setTimeout>>();
  let queuePaused = false;
  let closing = false;

  let harnessBase: { readonly state: HarnessState; readonly at: number } | undefined;
  let usageWindow: { used?: number; windowName?: string } = {};
  let limitUntil: string | undefined;

  // ---- Persistence -----------------------------------------------------------
  const fileOf = (id: string) => join(dir, `${id}.json`);
  const dirty = new Set<string>();
  let saveTimer: ReturnType<typeof setTimeout> | undefined;
  const saveNow = (id: string) => {
    const record = records.get(id);
    if (record === undefined) return;
    const tmp = `${fileOf(id)}.tmp`;
    writeFileSync(tmp, JSON.stringify(record), { mode: 0o600 });
    renameSync(tmp, fileOf(id));
    dirty.delete(id);
  };
  const flush = () => {
    if (saveTimer !== undefined) clearTimeout(saveTimer);
    saveTimer = undefined;
    for (const id of [...dirty]) saveNow(id);
  };
  const save = (id: string) => {
    dirty.add(id);
    saveTimer ??= setTimeout(flush, 300);
  };

  // ---- Views -------------------------------------------------------------------
  const scanFor = (record: SessionRecord) => {
    const scan = scanEvidence(researchFolder, record.dossierId, playbooksOf(record), new Date(record.createdAt));
    evidence.set(record.id, scan);
    return scan;
  };

  const currentPlaybook = (record: SessionRecord) => {
    const scan = evidence.get(record.id) ?? scanFor(record);
    const index = scan.playbooks.findIndex((p) => p.notePath === undefined);
    return index < 0 ? undefined : playbooksOf(record)[index]?.name;
  };

  const publicNeed = (need: PendingNeed): NeedsYou => {
    const { requestId: _r, input: _i, toolUseId: _t, ...rest } = need;
    return rest as NeedsYou;
  };

  const summary = (record: SessionRecord): SessionSummary => {
    const scan = evidence.get(record.id) ?? scanFor(record);
    return {
      id: record.id,
      dossierId: record.dossierId,
      dossierName: record.dossierName,
      ...(record.ticker ? { ticker: record.ticker } : {}),
      kind: record.kind,
      ...(record.proposal ? { proposal: { state: record.proposal.state, problems: record.proposal.problems } } : {}),
      ...(record.redraft ? { redraft: { asked: record.redraft.asked, at: record.redraft.at, ...(record.redraft.problems ? { problems: record.redraft.problems } : {}) } } : {}),
      ...(record.redraftedAt ? { redraftedAt: record.redraftedAt } : {}),
      harness: record.harness,
      hostName: options.hostName,
      status: record.status,
      needsYou: live.get(record.id)?.needs.length ?? 0,
      playbooksDone: scan.playbooks.filter((p) => p.notePath !== undefined).length,
      playbooksTotal: playbooksOf(record).length,
      createdAt: record.createdAt,
      ...(record.resetsAt ? { resetsAt: record.resetsAt } : {}),
      ...(record.resumeAt ? { resumeAt: record.resumeAt } : {}),
    };
  };

  const sessionView = (record: SessionRecord): SessionView => {
    const scan = evidence.get(record.id) ?? scanFor(record);
    const writing = record.status === "running" ? scan.playbooks.findIndex((p) => p.notePath === undefined) : -1;
    const omitted = Math.max(0, record.transcript.length - TRANSCRIPT_IN_VIEW);
    return {
      ...summary(record),
      ...(record.statusDetail ? { statusDetail: record.statusDetail } : {}),
      playbooks: playbooksOf(record).map((ref, index) => {
        const found = scan.playbooks[index];
        return {
          name: ref.name,
          path: ref.path,
          state: found?.notePath !== undefined ? (found.fresh ? "written" : "kept") : index === writing ? "writing" : "waiting",
          ...(found?.notePath !== undefined ? { notePath: found.notePath } : {}),
          citations: found?.citations ?? 0,
        };
      }),
      collected: scan.collected,
      needs: (live.get(record.id)?.needs ?? []).map(publicNeed),
      transcript: record.transcript.slice(omitted),
      transcriptOmitted: omitted,
      usage: record.usage,
    };
  };

  const slots = () => ({
    used: live.size,
    cap,
    queued: [...records.values()].filter((r) => r.status === "queued").length,
  });

  const listView = (): SessionListView => ({
    sessions: [...records.values()].sort((a, b) => b.createdAt.localeCompare(a.createdAt)).map(summary),
    slots: slots(),
    queuePaused,
  });

  const listHub = Effect.runSync(makeSubscriptionHub(listView()));

  const changed = (id: string) => {
    const record = records.get(id);
    if (record === undefined) return;
    save(id);
    const hub = hubs.get(id);
    if (hub !== undefined) Effect.runSync(hub.update(() => sessionView(record)));
    Effect.runSync(listHub.update(listView));
    if (record.kind._tag !== "ThesisDraft") return;
    const offered = `${record.status} ${record.proposal?.state ?? ""} ${record.proposal?.digest ?? ""} ${record.kind.proposalPath} ${record.redraft?.path ?? ""}`;
    if (drafts.get(id) === offered) return;
    drafts.set(id, offered);
    options.onDraftChanged?.(record.dossierId);
  };
  /** What each Thesis draft's proposal was last offered by. */
  const drafts = new Map<string, string>();

  const add = (record: SessionRecord, entry: TranscriptEntry) => {
    record.transcript.push(entry);
    if (record.transcript.length > TRANSCRIPT_KEPT) record.transcript.splice(0, record.transcript.length - TRANSCRIPT_KEPT);
  };
  const at = () => now().toISOString();

  // ---- Harness state ---------------------------------------------------------
  const harnessState = async (): Promise<HarnessState> => {
    if (harnessBase === undefined || now().getTime() - harnessBase.at > HARNESS_STATE_TTL_MS) {
      harnessBase = { state: await harness.state(), at: now().getTime() };
    }
    const base = harnessBase.state;
    const limited = limitUntil !== undefined && new Date(limitUntil).getTime() > now().getTime();
    return {
      ...base,
      ...(base.state === "ready" && limited ? { state: "limit" as const, resetsAt: limitUntil } : {}),
      ...(usageWindow.used !== undefined ? { windowUsed: usageWindow.used } : {}),
      ...(usageWindow.windowName !== undefined ? { windowName: usageWindow.windowName } : {}),
    };
  };

  // ---- Who wrote a file ---------------------------------------------------------
  const realResearchFolder = (() => {
    try {
      return realpathSync(researchFolder);
    } catch {
      return researchFolder;
    }
  })();
  /** `path` from the research folder, with `/`, when it's in the Dossier, the analyst's notes or any Dossier's Field Notes. Either spelling of a linked folder counts. */
  const researchPathIn = (dossierId: string, path: string): string | undefined => {
    if (path === "") return undefined;
    for (const root of new Set([researchFolder, realResearchFolder])) {
      const rel = relative(root, resolve(researchFolder, path)).split(sep).join("/");
      if (rel.startsWith(`dossiers/${dossierId}/`) || rel.startsWith("notes/") || rel.startsWith("mandates/") || inFieldNotes(rel)) return rel;
    }
    return undefined;
  };

  const requireReady = Effect.promise(harnessState).pipe(
    Effect.flatMap((state) => (state.state === "ready" ? Effect.void : Effect.fail(new HarnessNotReady({ state })))),
  );

  // ---- Runs ----------------------------------------------------------------------
  const toolSummary = (name: string, input: Record<string, unknown>) => {
    const path = str(input["file_path"] ?? input["notebook_path"] ?? input["path"]);
    const shown = path === "" ? "" : relative(researchFolder, path).startsWith("..") ? path : relative(researchFolder, path) || path;
    if (name.startsWith(`mcp__${DATA_PROVIDER_SERVER}__`)) {
      const args = Object.entries(input)
        .filter(([, v]) => typeof v === "string" || typeof v === "number")
        .slice(0, 3)
        .map(([k, v]) => `${k}=${String(v)}`)
        .join(" ");
      return `${name.slice(`mcp__${DATA_PROVIDER_SERVER}__`.length)}${args ? ` ${args}` : ""}`;
    }
    const command = shellCommandOf(name, input);
    if (command !== undefined) return `Shell: ${command}`;
    switch (name) {
      case "Read":
      case "Write":
      case "Edit":
      case "MultiEdit":
      case "NotebookEdit":
        return `${name} ${shown}`;
      case "WebFetch":
        return `Fetch ${str(input["url"])}`;
      case "WebSearch":
        return `Search the web: ${str(input["query"])}`;
      case "Grep":
        return `Search files for ${str(input["pattern"])}`;
      case "Glob":
        return `Find files ${str(input["pattern"])}`;
      case "Task":
      case "Agent":
        return `Subagent: ${str(input["description"]) || "a Playbook"}`;
      case "TodoWrite":
        return "Update the plan";
      case "AskUserQuestion":
        return "Ask the analyst";
      default:
        return name;
    }
  };

  const approvalText = (tool: string, input: Record<string, unknown>) => {
    const path = str(input["file_path"] ?? input["notebook_path"] ?? input["path"]);
    const command = shellCommandOf(tool, input);
    if (command !== undefined) return { summary: "Run a shell command", detail: command };
    switch (tool) {
      case "WebFetch":
        return { summary: "Fetch a web page", detail: str(input["url"]) };
      case "WebSearch":
        return { summary: "Search the web", detail: str(input["query"]) };
      case "Write":
      case "Edit":
      case "MultiEdit":
      case "NotebookEdit":
        return { summary: "Write a file outside this Dossier", detail: path };
      case "Read":
      case "Glob":
      case "Grep":
        return { summary: "Read files outside the research folder", detail: path || str(input["pattern"]) };
      default:
        return { summary: `Use ${tool}`, detail: JSON.stringify(input).slice(0, 2000) };
    }
  };

  /**
   * Closes the harness's input once it's done: no turn running, nothing in
   * the background, no message waiting, and quiet for a moment (a turn the
   * harness starts by itself, when background work reports, comes quickly).
   * Closing it earlier would cut off subagents still asking for tools.
   */
  // The analyst's edits are written before a tool call reads the files. While they are, a write of
  // the session's still under way isn't what changed a file.
  const flushBeforeTool = (state: Live, dossierId: string, id: string | undefined): boolean => {
    state.flushing = true;
    state.flushingFor = id;
    try {
      const written = options.beforeTool?.(dossierId) !== false;
      if (written && id !== undefined) state.allowed.add(id);
      return written;
    } finally {
      state.flushing = false;
      state.flushingFor = undefined;
    }
  };
  const redrafting = (record: SessionRecord) => (record.redraft?.problems === undefined ? record.redraft : undefined);
  /** The proposals of a session's that the analyst has. */
  const keptOf = (record: SessionRecord): ReadonlyArray<string> => [
    ...(record.earlier ?? []),
    ...(record.kind._tag === "ThesisDraft" && record.proposal?.state === "ready" ? [record.kind.proposalPath] : []),
  ];
  /** What a Thesis draft's session wrote, as it's on disk, and what's wrong with it; undefined for another kind, and when a message asked for no new proposal. */
  const checkProposal = (record: SessionRecord): { readonly path: string; readonly digest?: string; readonly problems: ReadonlyArray<string> } | undefined => {
    if (record.kind._tag !== "ThesisDraft") return undefined;
    const redraft = redrafting(record);
    const path = redraft?.path ?? record.kind.proposalPath;
    let text: string | undefined;
    try {
      text = stripMarkers(readFileSync(join(researchFolder, "dossiers", record.dossierId, path), "utf8"));
    } catch {
      // None was written.
    }
    if (text === undefined && (redraft?.asked === "message" || (redraft === undefined && record.proposal?.state === "ready"))) return undefined;
    return { path, ...(text === undefined ? {} : { digest: digestOf(text) }), problems: proposalProblems(text, record.kind.mandate.path) };
  };
  /** Takes up what a Thesis draft's session wrote, once it's done; says what's wrong with it. */
  const takeProposal = (record: SessionRecord): ReadonlyArray<string> => {
    const checked = checkProposal(record);
    const redraft = redrafting(record);
    const { kind } = record;
    if (checked === undefined || kind._tag !== "ThesisDraft") {
      if (redraft !== undefined) delete record.redraft;
      return [];
    }
    const { path, problems, digest } = checked;
    if (problems.length > 0) {
      if (redraft === undefined) record.proposal = { state: "unusable", ...(digest ? { digest } : {}), problems };
      else record.redraft = { ...redraft, problems, at: at() };
      return problems;
    }
    const previous = redraft === undefined ? undefined : kind.proposalPath;
    const now = options.onProposal?.({
      dossierId: record.dossierId, path, previous, ...(redraft?.answers ? { answers: redraft.answers } : {}), by: { _tag: "Agent", harness: record.harness, sessionId: record.id },
    }) ?? path;
    const earlier = [...new Set([...(record.earlier ?? []), ...(previous === undefined ? [] : [previous])])].filter((p) => p !== now);
    if (earlier.length > 0) record.earlier = earlier;
    else delete record.earlier;
    record.kind = { ...kind, proposalPath: now };
    record.proposal = { state: "ready", ...(digest ? { digest } : {}), problems, at: at() };
    if (redraft !== undefined) {
      delete record.redraft;
      record.redraftedAt = at();
    }
    return [];
  };
  /** Whether a finished Thesis draft is sent back, once, to put its proposal right. */
  const askToFix = (record: SessionRecord, state: Live): boolean => {
    const checked = state.askedToFix ? undefined : checkProposal(record);
    if (checked === undefined || checked.problems.length === 0) return false;
    const { path, problems } = checked;
    state.askedToFix = true;
    state.pendingTurns += 1;
    add(record, { _tag: "Notice", at: at(), text: `The Host checked the proposal and asked the agent to fix it:\n${problems.map((p) => `- ${p}`).join("\n")}` });
    state.run.send(fixProposalPrompt(`dossiers/${record.dossierId}/${path}`, problems));
    changed(record.id);
    return true;
  };
  const endWhenIdle = (record: SessionRecord, state: Live) => {
    if (state.idleTimer !== undefined) clearTimeout(state.idleTimer);
    state.idleTimer = undefined;
    if (state.ending || state.inTurn || state.background > 0 || state.pendingTurns > 0) return;
    state.idleTimer = setTimeout(() => {
      state.idleTimer = undefined;
      if (state.ending || state.inTurn || state.background > 0 || state.pendingTurns > 0) return;
      if (askToFix(record, state)) return;
      state.ending = true;
      state.run.end();
    }, idleEndMs);
  };

  const policyOf = (record: SessionRecord) => ({
    researchFolder,
    dataDir: options.dataDir,
    dossierId: record.dossierId,
    dataProviderServer: DATA_PROVIDER_SERVER,
    kind: record.kind._tag,
    keep: keptOf(record),
    noDrafts: record.kind._tag === "ThesisDraft" && !record.kind.readsDraft,
  });
  const redraftPaths = ({ kind, dossierId }: SessionRecord, path: string) => ({ from: `dossiers/${dossierId}/${"proposalPath" in kind ? kind.proposalPath : ""}`, to: `dossiers/${dossierId}/${path}` });
  /** What a session is sent when it starts again with nothing from the analyst: what it wasn't sent yet, or to go on. */
  const continuePrompt = (record: SessionRecord) => {
    const { kind, dossierId, nextPrompt } = record;
    if (nextPrompt !== undefined) return nextPrompt;
    if (kind._tag === "SideQuestion") return sideQuestionResumePrompt;
    if (kind._tag === "Method") return resumePrompt(dossierId);
    const redraft = redrafting(record);
    if (redraft?.asked === "message") return `Continue where you stopped.\n\n${redraftNote(redraftPaths(record, redraft.path))}`;
    return proposalResumePrompt(kind, dossierId, redraft?.path);
  };
  /**
   * From here, a new proposal of a session whose proposal is ready goes in a file of its own: the one a redraft that
   * stopped or came to nothing was writing, if any.
   */
  const startRedraft = (record: SessionRecord, asked: "answers" | "message", answers?: ReadonlyArray<Answered>) => {
    if (record.kind._tag !== "ThesisDraft" || record.proposal?.state !== "ready") return undefined;
    const before = redrafting(record);
    const given = answers ?? before?.answers;
    record.redraft = { path: record.redraft?.path ?? newProposalPath(record.dossierId, record.kind.mandate), asked: before?.asked === "answers" ? "answers" : asked, at: at(), ...(given ? { answers: given } : {}) };
    return redraftPaths(record, record.redraft.path);
  };
  /** A message as a session that isn't running is sent it. */
  const messagePrompt = (record: SessionRecord, text: string) => {
    const paths = startRedraft(record, "message");
    return [...(record.nextPrompt === undefined ? [] : [record.nextPrompt]), text, ...(paths === undefined ? [] : [redraftNote(paths)])].join("\n\n");
  };

  const onEvent = (record: SessionRecord, state: Live, event: HarnessEvent) => {
    // Any sign of life postpones closing the input.
    if (state.idleTimer !== undefined && event.type !== "usage") {
      clearTimeout(state.idleTimer);
      state.idleTimer = undefined;
    }
    switch (event.type) {
      case "started":
        record.harnessSessionId = event.harnessSessionId;
        state.inTurn = true;
        break;
      case "background":
        state.background = event.running;
        endWhenIdle(record, state);
        break;
      case "text":
        add(record, { _tag: "Text", at: at(), text: event.text });
        break;
      case "before-tool":
        if (event.id !== undefined && event.cwd !== undefined) state.cwds.set(event.id, event.cwd);
        if (event.tool !== undefined) {
          const decision = decidePermission(
            { tool: event.tool, input: event.input ?? {} },
            { ...policyOf(record), cwd: event.cwd },
          );
          if (decision.kind === "deny") {
            if (event.id !== undefined) {
              state.denied.add(event.id);
              state.notRun.add(event.id);
            }
            event.block(decision.message);
            return;
          }
        }
        if (!flushBeforeTool(state, record.dossierId, event.id)) {
          // Not run, so it changed no file.
          if (event.id !== undefined) state.notRun.add(event.id);
          event.block(UNWRITTEN);
        }
        return;
      case "tool-start": {
        if (shellCommandOf(event.name, event.input) !== undefined) state.writes.push({ id: event.id, start: now().getTime() });
        else if (FILE_WRITES.has(event.name)) {
          const path = researchPathIn(record.dossierId, str(event.input["file_path"] ?? event.input["notebook_path"] ?? event.input["path"]));
          if (path !== undefined) state.writes.push({ id: event.id, path, wrote: wroteBy(event.name, event.input), start: now().getTime() });
        }
        add(record, { _tag: "Tool", at: at(), id: event.id, name: event.name, summary: toolSummary(event.name, event.input), status: "running" });
        break;
      }
      case "tool-end": {
        state.allowed.delete(event.id);
        state.cwds.delete(event.id);
        const writeAt = state.writes.findIndex((w) => w.id === event.id);
        const write = state.writes[writeAt];
        // A tool call that was denied, or a Write or Edit that failed, didn't change the file.
        if (write && (state.denied.has(event.id) || state.notRun.has(event.id) || (write.path !== undefined && !event.ok))) {
          state.writes.splice(writeAt, 1);
        }
        else if (write) write.end = now().getTime();
        const stale = now().getTime() - WRITE_WINDOW_MS;
        for (let i = state.writes.length - 1; i >= 0; i--) if ((state.writes[i]!.end ?? Infinity) < stale) state.writes.splice(i, 1);
        const index = record.transcript.findLastIndex((e) => e._tag === "Tool" && e.id === event.id);
        const entry = record.transcript[index];
        if (entry?._tag === "Tool") {
          record.transcript[index] = {
            ...entry,
            status: state.denied.has(event.id) ? "denied" : event.ok ? "ok" : "error",
            ...(event.output !== "" ? { output: event.output } : {}),
          };
          if (write !== undefined || FILE_WRITES.has(entry.name)) {
            filesWritten(record);
            scanFor(record);
          }
        }
        break;
      }
      case "permission": {
        const decision = decidePermission(
          { tool: event.tool, input: event.input },
          { ...policyOf(record), cwd: state.cwds.get(event.toolUseId ?? "") },
        );
        if (decision.kind === "allow") {
          state.run.decide(event.requestId, { allow: true, updatedInput: event.input });
          return;
        }
        if (decision.kind === "deny") {
          if (event.toolUseId !== undefined) state.denied.add(event.toolUseId);
          state.run.decide(event.requestId, { allow: false, message: decision.message });
          break;
        }
        const playbook = currentPlaybook(record);
        const base = {
          id: newNeedId(),
          ...(playbook ? { playbook } : {}),
          askedAt: at(),
          requestId: event.requestId,
          input: event.input,
          ...(event.toolUseId !== undefined ? { toolUseId: event.toolUseId } : {}),
        };
        if (event.tool === "AskUserQuestion") {
          const questions = (Array.isArray(event.input["questions"]) ? event.input["questions"] : []).map((q: Record<string, unknown>) => ({
            question: str(q["question"]),
            ...(str(q["header"]) ? { header: str(q["header"]) } : {}),
            options: (Array.isArray(q["options"]) ? q["options"] : []).map((o: Record<string, unknown>) => ({
              label: str(o["label"]),
              ...(str(o["description"]) ? { description: str(o["description"]) } : {}),
            })),
            multiSelect: q["multiSelect"] === true,
          }));
          state.needs.push({ _tag: "Question", ...base, questions });
        } else {
          state.needs.push({ _tag: "Approval", ...base, tool: event.tool, ...approvalText(event.tool, event.input) });
        }
        break;
      }
      case "usage":
        usageWindow = {
          ...(event.used !== undefined ? { used: event.used } : {}),
          ...(event.windowName !== undefined ? { windowName: event.windowName } : {}),
        };
        if (event.rejected) {
          state.limit = event.resetsAt !== undefined ? { resetsAt: event.resetsAt } : {};
          if (event.resetsAt !== undefined) limitUntil = event.resetsAt;
        }
        break;
      case "turn-end": {
        const inputTokens = event.cumulativeTokens
          ? Math.max(record.usage.inputTokens, event.inputTokens)
          : record.usage.inputTokens + event.inputTokens;
        const outputTokens = event.cumulativeTokens
          ? Math.max(record.usage.outputTokens, event.outputTokens)
          : record.usage.outputTokens + event.outputTokens;
        const costUsd =
          event.costUsd === undefined
            ? record.usage.costUsd
            : event.cumulativeCost
              ? Math.max(record.usage.costUsd ?? 0, event.costUsd)
              : (record.usage.costUsd ?? 0) + event.costUsd;
        record.usage = {
          inputTokens,
          outputTokens,
          ...(costUsd !== undefined ? { costUsd } : {}),
        };
        // Turns the harness starts by itself also end with a result.
        state.pendingTurns = Math.max(0, state.pendingTurns - 1);
        state.inTurn = false;
        if (state.limit !== undefined) {
          record.status = "limit";
          if (state.limit.resetsAt !== undefined) record.resetsAt = state.limit.resetsAt;
          record.statusDetail = event.error ?? "Claude Code usage limit reached";
          queuePaused = true;
          state.needs.length = 0;
          state.ending = true;
          state.run.end();
          break;
        }
        if (!event.ok && !state.stopping) add(record, { _tag: "Notice", at: at(), text: event.error ?? "The harness reported an error." });
        endWhenIdle(record, state);
        break;
      }
      case "exit": {
        filesWritten(record);
        live.delete(record.id);
        if (state.killTimer !== undefined) clearTimeout(state.killTimer);
        if (state.idleTimer !== undefined) clearTimeout(state.idleTimer);
        // When the Host itself ends the run, the session stays "running" on
        // disk and shows as stopped next time.
        if (record.status === "running" && !closing) {
          if (event.code === 0) {
            record.status = "finished";
            const problems = takeProposal(record);
            add(record, { _tag: "Notice", at: at(), text: problems.length === 0 ? "Finished." : `Finished, but the ${record.redraft ? "new " : ""}proposal can’t be used:\n${problems.map((p) => `- ${p}`).join("\n")}` });
          } else {
            record.status = "failed";
            const lastLines = event.stderr.split("\n").slice(-3).join("\n").trim();
            record.statusDetail = lastLines || `The harness exited with code ${String(event.code)}.`;
            add(record, { _tag: "Notice", at: at(), text: record.statusDetail });
          }
        }
        scanFor(record);
        if (state.later.length > 0 && !closing) {
          record.nextPrompt = messagePrompt(record, state.later.join("\n\n"));
          record.status = "queued";
        }
        changed(record.id);
        pump();
        return;
      }
    }
    changed(record.id);
  };

  const launch = (record: SessionRecord, prompt: string) => {
    record.status = "running";
    delete record.statusDetail;
    delete record.resetsAt;
    delete record.resumeAt;
    delete record.nextPrompt;
    let state: Live | undefined;
    const buffered: HarnessEvent[] = [];
    const run = harness.start({
      cwd: researchFolder,
      prompt,
      ...(record.harnessSessionId !== undefined ? { resume: record.harnessSessionId } : {}),
      ...(mcpConfigPath !== undefined ? { mcpConfigPath } : {}),
      onEvent: (event) => (state === undefined ? buffered.push(event) : onEvent(record, state, event)),
    });
    state = { run, pendingTurns: 1, inTurn: false, background: 0, ending: false, stopping: false, needs: [], denied: new Set(), later: [], writes: [], flushing: false, allowed: new Set(), notRun: new Set(), cwds: new Map() };
    live.set(record.id, state);
    for (const event of buffered) onEvent(record, state, event);
    changed(record.id);
  };

  /** Starts queued sessions while there are free slots, oldest first. */
  const pump = () => {
    if (queuePaused || closing) return;
    const queued = [...records.values()].filter((r) => r.status === "queued").sort((a, b) => a.createdAt.localeCompare(b.createdAt));
    for (const record of queued) {
      if (live.size >= cap) break;
      launch(record, continuePrompt(record));
    }
  };

  const enqueue = (record: SessionRecord, prompt: string) => {
    record.nextPrompt = prompt;
    record.status = "queued";
    if (!queuePaused && live.size < cap) launch(record, prompt);
    else changed(record.id);
  };

  const scheduleResume = (record: SessionRecord) => {
    const existing = resumeTimers.get(record.id);
    if (existing !== undefined) clearTimeout(existing);
    if (record.resumeAt === undefined) return;
    const delay = Math.max(0, new Date(record.resumeAt).getTime() - now().getTime());
    resumeTimers.set(
      record.id,
      setTimeout(() => {
        resumeTimers.delete(record.id);
        if (closing || record.resumeAt === undefined) return;
        // The analyst chose this time; the reset has passed, so the limit has too.
        if (limitUntil !== undefined && new Date(limitUntil).getTime() <= now().getTime()) limitUntil = undefined;
        queuePaused = false;
        enqueue(record, continuePrompt(record));
        pump();
      }, delay),
    );
  };

  // ---- Loading -----------------------------------------------------------------
  for (const file of readdirSync(dir).filter((f) => f.startsWith("s_") && f.endsWith(".json"))) {
    try {
      const record = withKind(JSON.parse(readFileSync(join(dir, file), "utf8")) as Record<string, unknown>) as unknown as SessionRecord;
      if (record.status === "running") {
        record.status = "stopped";
        record.statusDetail = "The Host stopped while this session ran. Resume to continue.";
        add(record, { _tag: "Notice", at: at(), text: record.statusDetail });
        dirty.add(record.id);
      }
      records.set(record.id, record);
    } catch {
      // A damaged file is skipped, not fatal.
    }
  }
  flush();
  Effect.runSync(listHub.update(listView));
  for (const record of records.values()) scheduleResume(record);
  pump();

  // ---- Commands ----------------------------------------------------------------
  const find = (sessionId: string) =>
    Effect.suspend(() => {
      const record = records.get(sessionId);
      return record === undefined ? Effect.fail(new SessionNotFound({ sessionId })) : Effect.succeed(record);
    });

  /** A Dossier's signed Thesis: `thesis.md`, or with a Mandate, the one for that Mandate. */
  const signedThesis = (dossierId: string, mandate?: MandateRef) => {
    for (const path of mandate === undefined ? [THESIS_PATH] : [THESIS_PATH, ...store.files(dossierId).filter(isThesisPath)]) {
      const thesis = readThesis(store.fileText(dossierId, path) ?? "");
      if (thesis?.signed !== true) continue;
      if (mandate === undefined || thesis.mandatePath === mandate.path || thesis.mandatePath === mandate.name) return { path, version: thesis.version, mandate: thesis.mandatePath };
    }
    return undefined;
  };
  /** A new proposal's file: one nothing has, had, or is to be written by another session. */
  const newProposalPath = (dossierId: string, mandate: MandateRef) => {
    const taken = new Set([
      ...store.files(dossierId, { removed: true }),
      ...[...records.values()].flatMap((r) => (r.dossierId === dossierId && "proposalPath" in r.kind ? [r.kind.proposalPath, ...(r.redraft ? [r.redraft.path] : [])] : [])),
    ]);
    for (let n = 1; ; n++) {
      const path = `proposals/${at().slice(0, 10)}-thesis-proposal-${mandateSlug(mandate.path)}${n === 1 ? "" : `-${n}`}.md`;
      if (!taken.has(path) && !existsSync(join(researchFolder, "dossiers", dossierId, path))) return path;
    }
  };

  /** The session drafting for a company and Mandate now, or waiting to. */
  const drafting = (dossierId: string, mandatePath: string) =>
    [...records.values()].find((r) => r.dossierId === dossierId && r.kind._tag === "ThesisDraft" && r.kind.mandate.path === mandatePath && (r.status === "running" || r.status === "queued"));
  /** The session that last wrote a proposal the analyst has. */
  const writerOf = (dossierId: string, path: string) =>
    [...records.values()].filter((r) => r.dossierId === dossierId && r.proposal?.state === "ready" && keptOf(r).includes(path)).sort((a, b) => (b.proposal?.at ?? b.createdAt).localeCompare(a.proposal?.at ?? a.createdAt))[0];

  const conflict = (record: SessionRecord, message: string) =>
    Effect.fail(new SessionStateConflict({ sessionId: record.id, status: record.status, message }));

  return {
    options: (dossierId) =>
      Effect.gen(function* () {
        if (store.dossier(dossierId) === undefined) return yield* Effect.fail(new DossierNotFound({ dossierId }));
        const harnessNow = yield* Effect.promise(harnessState);
        const mandates = listMandates(researchFolder);
        const signed = signedThesis(dossierId)?.mandate;
        const mandate = mandates.find((m) => m.path === signed || m.name === signed) ?? primaryMandate(researchFolder, dossierId, mandates);
        return {
          hostName: options.hostName, researchFolder, methods: listMethods(researchFolder), mandates, ...(mandate ? { mandate: mandate.path } : {}),
          exampleMandates: exampleMandates().map((m) => m.name), evidence: options.evidence?.(dossierId) ?? [], harness: harnessNow, slots: slots(),
        };
      }),

    start: (input, stamp) =>
      Effect.gen(function* () {
        const dossier = store.dossier(input.dossierId);
        if (dossier === undefined) return yield* Effect.fail(new DossierNotFound({ dossierId: input.dossierId }));
        const method = readMethod(researchFolder, input.methodPath);
        if (method === undefined) return yield* Effect.fail(new MethodNotFound({ methodPath: input.methodPath }));
        yield* requireReady;
        const listing = dossier.listings.find((l) => l.listingId === dossier.primaryListingId) ?? dossier.listings[0];
        const record: SessionRecord = {
          id: newSessionId(),
          dossierId: dossier.id,
          dossierName: dossier.name,
          ...(listing?.ticker ? { ticker: listing.ticker } : {}),
          kind: { _tag: "Method", path: method.path, name: method.name, playbooks: method.playbooks },
          harness: input.harness,
          createdAt: at(),
          status: "queued",
          transcript: [],
          usage: { inputTokens: 0, outputTokens: 0 },
        };
        add(record, { _tag: "Analyst", at: at(), text: `Started ${method.name}`, deviceId: stamp.deviceId });
        records.set(record.id, record);
        enqueue(
          record,
          deepDivePrompt({
            method,
            target: { dossierId: dossier.id, name: dossier.name, ticker: listing?.ticker, mic: listing?.mic },
            cutoff: at().slice(0, 10),
            dataProviderServer: mcpConfigPath === undefined ? undefined : DATA_PROVIDER_SERVER,
          }),
        );
        return { sessionId: record.id };
      }),

    askSideQuestion: ({ dossierId, question, context, thesis }, stamp) =>
      Effect.gen(function* () {
        const dossier = store.dossier(dossierId);
        if (dossier === undefined) return yield* Effect.fail(new DossierNotFound({ dossierId }));
        const { note } = context;
        const noteText = store.fileText(note.dossierId, note.path);
        if (noteText === undefined) return yield* Effect.fail(new NoteNotFound({ dossierId: note.dossierId, path: note.path }));
        if (isFieldNote(note.path) && isPrivateFile(store.fileAt(note.dossierId, note.path))) {
          return yield* Effect.fail(new SideQuestionRefused({ message: PRIVATE_FIELD_NOTE_REFUSED }));
        }
        yield* requireReady;
        const listing = dossier.listings.find((l) => l.listingId === dossier.primaryListingId) ?? dossier.listings[0];
        const sideQuestion: SideQuestion = { question, context };
        const record: SessionRecord = {
          id: newSessionId(),
          dossierId: dossier.id,
          dossierName: dossier.name,
          ...(listing?.ticker ? { ticker: listing.ticker } : {}),
          kind: { _tag: "SideQuestion", ...sideQuestion },
          // The analyst's default Harness: the one this Host runs.
          harness: harness.id,
          createdAt: at(),
          status: "queued",
          transcript: [],
          usage: { inputTokens: 0, outputTokens: 0 },
        };
        add(record, { _tag: "Analyst", at: at(), text: question, deviceId: stamp.deviceId });
        records.set(record.id, record);
        enqueue(
          record,
          sideQuestionPrompt({
            ask: sideQuestion,
            company: { dossier, thesis: liveThesis(researchFolder, dossier.id, [thesis, note.path].find((path) => path !== undefined && isThesisPath(path))) },
            cited: citedIn({ dossierId: note.dossierId, text: stripMarkers(noteText) }, context.cites, (id, path) => store.fileText(id, path)),
            dataProviderServer: mcpConfigPath === undefined ? undefined : DATA_PROVIDER_SERVER,
          }),
        );
        return { sessionId: record.id };
      }),

    draftThesis: ({ dossierId, mandatePath, instructions, buildOnDraft }, stamp) =>
      Effect.gen(function* () {
        const dossier = store.dossier(dossierId);
        if (dossier === undefined) return yield* Effect.fail(new DossierNotFound({ dossierId }));
        const mandate = listMandates(researchFolder).find((m) => m.path === mandatePath);
        if (mandate === undefined) return yield* Effect.fail(new MandateNotFound({ mandatePath }));
        const evidence = options.evidence?.(dossierId) ?? [];
        if (evidence.length === 0) return yield* Effect.fail(new ThesisDraftRefused({ reason: "noEvidence" }));
        yield* requireReady;
        // One at a time for a company and Mandate: two would answer the same question.
        const other = drafting(dossierId, mandatePath);
        if (other !== undefined) return yield* Effect.fail(new ThesisDraftRefused({ reason: "running", sessionId: other.id }));
        const listing = dossier.listings.find((l) => l.listingId === dossier.primaryListingId) ?? dossier.listings[0];
        const signed = signedThesis(dossierId, mandate);
        const proposalPath = newProposalPath(dossierId, mandate);
        const asked = instructions?.trim() || undefined;
        options.onMandateDrafted?.(dossierId, mandatePath);
        const draft = buildOnDraft ? store.files(dossierId).find((path) => isDraftPath(path) && readThesis(store.fileText(dossierId, path) ?? "")?.mandatePath === mandatePath) : undefined;
        const record: SessionRecord = {
          id: newSessionId(),
          dossierId: dossier.id,
          dossierName: dossier.name,
          ...(listing?.ticker ? { ticker: listing.ticker } : {}),
          kind: { _tag: "ThesisDraft", mandate, ...(signed?.version === undefined ? {} : { against: signed.version }), readsDraft: draft !== undefined, proposalPath },
          harness: harness.id,
          createdAt: at(),
          status: "queued",
          transcript: [],
          usage: { inputTokens: 0, outputTokens: 0 },
        };
        add(record, { _tag: "Analyst", at: at(), text: `Draft a Thesis for ${mandate.name}${draft === undefined ? "" : ", building on my draft"}${asked === undefined ? "" : `\n\n${asked}`}`, deviceId: stamp.deviceId });
        records.set(record.id, record);
        enqueue(
          record,
          thesisDraftPrompt({
            company: { dossierId: dossier.id, name: dossier.name, issuerIds: dossier.issuerIds, ticker: listing?.ticker, mic: listing?.mic },
            mandate, evidence, signed, draft, instructions: asked, proposalPath,
            cutoff: at().slice(0, 10),
            dataProviderServer: mcpConfigPath === undefined ? undefined : DATA_PROVIDER_SERVER,
          }),
        );
        return { sessionId: record.id };
      }),

    redraftThesis: ({ dossierId, path }, stamp) =>
      Effect.gen(function* () {
        if (store.dossier(dossierId) === undefined) return yield* Effect.fail(new DossierNotFound({ dossierId }));
        const text = store.fileText(dossierId, path) ?? "";
        const from = readThesis(text)?.fromProposal;
        const record = from === undefined ? undefined : writerOf(dossierId, from);
        if (record?.kind._tag !== "ThesisDraft") return yield* Effect.fail(new ThesisDraftRefused({ reason: "noSession" }));
        const other = drafting(dossierId, record.kind.mandate.path);
        if (other !== undefined) return yield* Effect.fail(new ThesisDraftRefused({ reason: "running", sessionId: other.id }));
        const fresh = answersMissing(text, store.fileText(dossierId, record.kind.proposalPath) ?? store.removedText(dossierId, record.kind.proposalPath) ?? "");
        if (fresh.length === 0) return yield* Effect.fail(new ThesisDraftRefused({ reason: "noAnswers" }));
        yield* requireReady;
        const answers = answersIn(text);
        const paths = startRedraft(record, "answers", answers)!;
        add(record, { _tag: "Analyst", at: at(), text: `Redraft with my answers\n\n${fresh.map((a) => `${a.question}\n→ ${a.answer}`).join("\n\n")}`, deviceId: stamp.deviceId });
        enqueue(record, redraftPrompt({ ...paths, calcs: paths.to.replace("/proposals/", "/calcs/"), answers, today: at().slice(0, 10) }));
        return { sessionId: record.id };
      }),

    answer: (sessionId, needId, answer, stamp) =>
      Effect.gen(function* () {
        const record = yield* find(sessionId);
        const state = live.get(sessionId);
        const index = state?.needs.findIndex((n) => n.id === needId) ?? -1;
        if (state === undefined || index < 0) return yield* conflict(record, "This was already answered, or the session ended.");
        const need = state.needs[index]!;
        if (need._tag === "Question" && answer._tag === "Allow") return yield* conflict(record, "A question needs answers.");
        if (need._tag === "Approval" && answer._tag === "Answers") return yield* conflict(record, "An approval needs Allow or Deny.");
        state.needs.splice(index, 1);
        let text: string;
        if (answer._tag === "Deny") {
          if (need.toolUseId !== undefined) state.denied.add(need.toolUseId);
          const reason = answer.reason ? ` (${answer.reason})` : "";
          state.run.decide(need.requestId, {
            allow: false,
            message: `The analyst declined this${answer.reason ? `: ${answer.reason}` : "."}`,
          });
          text = need._tag === "Approval" ? `Declined: ${need.summary}${reason}` : `Declined to answer${reason}`;
        } else if (need._tag === "Approval" && !flushBeforeTool(state, record.dossierId, need.toolUseId)) {
          // Only a tool call reads files; answers to a question still go through.
          if (need.toolUseId !== undefined) state.notRun.add(need.toolUseId);
          state.run.decide(need.requestId, { allow: false, message: UNWRITTEN });
          text = `Allowed, but not run: ${UNWRITTEN}`;
        } else {
          if (answer._tag === "Answers") {
            state.run.decide(need.requestId, { allow: true, updatedInput: { ...need.input, answers: answer.answers } });
            text = `Answered: ${Object.entries(answer.answers).map(([q, a]) => `${q} → ${a}`).join("; ")}`;
          } else {
            state.run.decide(need.requestId, { allow: true, updatedInput: need.input });
            text = `Allowed: ${need._tag === "Approval" ? need.summary : "the question"}`;
          }
        }
        add(record, { _tag: "Analyst", at: at(), text, deviceId: stamp.deviceId });
        changed(sessionId);
      }),

    message: (sessionId, text, stamp) =>
      Effect.gen(function* () {
        const record = yield* find(sessionId);
        const state = live.get(sessionId);
        if (record.status === "queued") return yield* conflict(record, "The session hasn't started yet.");
        if (state === undefined) yield* requireReady;
        add(record, { _tag: "Analyst", at: at(), text, deviceId: stamp.deviceId });
        if (state !== undefined && !state.ending) {
          state.pendingTurns += 1;
          state.run.send(text);
          changed(sessionId);
        } else if (state !== undefined) {
          state.later.push(text);
          changed(sessionId);
        } else {
          enqueue(record, messagePrompt(record, text));
        }
      }),

    stop: (sessionId, stamp) =>
      Effect.gen(function* () {
        const record = yield* find(sessionId);
        const timer = resumeTimers.get(sessionId);
        if (timer !== undefined) clearTimeout(timer);
        resumeTimers.delete(sessionId);
        delete record.resumeAt;
        const state = live.get(sessionId);
        if (record.status === "queued" || record.status === "running") {
          record.status = "stopped";
          add(record, { _tag: "Analyst", at: at(), text: "Stopped the session", deviceId: stamp.deviceId });
        }
        if (state !== undefined && !state.stopping) {
          state.stopping = true;
          state.needs.length = 0;
          state.later.length = 0;
          state.run.interrupt();
          state.ending = true;
          state.run.end();
          state.killTimer = setTimeout(() => state.run.kill(), STOP_GRACE_MS);
        }
        changed(sessionId);
        pump();
      }),

    resume: (sessionId, when, stamp) =>
      Effect.gen(function* () {
        const record = yield* find(sessionId);
        if (!["limit", "stopped", "failed"].includes(record.status)) {
          return yield* conflict(record, "Only a stopped, failed or limit-stopped session can be resumed.");
        }
        if (when === "reset") {
          const resetsAt = record.resetsAt ?? limitUntil;
          if (resetsAt === undefined) return yield* conflict(record, "The harness gave no reset time.");
          record.resumeAt = resetsAt;
          add(record, { _tag: "Analyst", at: at(), text: `Resume at ${resetsAt}`, deviceId: stamp.deviceId });
          scheduleResume(record);
          changed(sessionId);
          return;
        }
        // The reset time is only what the harness said when it stopped; the analyst may
        // know better (a reset of their plan). Try it: a limit still on stops the run again.
        limitUntil = undefined;
        yield* requireReady;
        add(record, { _tag: "Analyst", at: at(), text: "Resumed", deviceId: stamp.deviceId });
        queuePaused = false;
        startRedraft(record, "message");
        enqueue(record, continuePrompt(record));
        pump();
      }),

    watchList: (resume) => listHub.subscribe(resume),

    watch: (sessionId, resume) => {
      const record = records.get(sessionId);
      if (record === undefined) return Stream.fail(new SessionNotFound({ sessionId }));
      let hub = hubs.get(sessionId);
      if (hub === undefined) {
        hub = Effect.runSync(makeSubscriptionHub(sessionView(record)));
        hubs.set(sessionId, hub);
      }
      return hub.subscribe(resume);
    },

    list: listView,
    view: (sessionId) => {
      const record = records.get(sessionId);
      return record === undefined ? undefined : sessionView(record);
    },

    authorOf: (dossierId, path, at, text) => {
      const time = at.getTime();
      const until = now().getTime() - WRITE_WINDOW_MS;
      // Several sessions can match: a call that names the file, then one that may write it (a draft's shell command
      // mustn't undo a note a Method's just wrote), then the session whose call just ended (its files are being
      // read), then one still running, then the last to end.
      let best: { readonly record: SessionRecord; readonly rank: ReadonlyArray<number> } | undefined;
      for (const [id, state] of live) {
        const record = records.get(id);
        // Any session can reach the analyst's own notes, and every Dossier's Field Notes.
        if (record === undefined || (dossierId !== ANALYST_NOTES && !isFieldNote(path) && record.dossierId !== dossierId)) continue;
        const wrote = state.writes.filter((w) => {
          // Not let through yet (or, while the analyst's edits are written before a call the harness
          // didn't name, any that hasn't ended): it can't have written anything.
          if (w.end === undefined && (!state.allowed.has(w.id) || (state.flushing && state.flushingFor === undefined))) return false;
          // A call that was denied or stopped, or still waits for an answer, hasn't changed anything.
          if (state.denied.has(w.id) || state.notRun.has(w.id) || state.needs.some((n) => n.toolUseId === w.id)) return false;
          const ended = w.end ?? Infinity;
          // A Write or Edit naming the file: it changed during the call, and has the text the call writes.
          if (w.path !== undefined) {
            const has = text === undefined || wroteIn(w.wrote, text);
            return w.path === researchPathOf(dossierId, path) && has && ended >= until && w.start - CLOCK_SKEW_MS <= time && time <= ended + CLOCK_SKEW_MS;
          }
          // A shell command: the file changed while it ran, or just after.
          return w.start - CLOCK_SKEW_MS <= time && time <= ended + WRITE_WINDOW_MS;
        });
        for (const w of wrote) {
          const rank = [w.path === undefined ? 0 : 1, mayWrite(record.kind._tag, path) ? 1 : 0, id === readingFor ? 1 : 0, w.end ?? Infinity, w.start];
          const other = best?.rank;
          const differs = other === undefined ? 0 : rank.findIndex((r, i) => r !== other[i]);
          if (other === undefined || (differs >= 0 && rank[differs]! > other[differs]!)) best = { record, rank };
        }
      }
      return best && { _tag: "Agent", harness: best.record.harness, sessionId: best.record.id };
    },

    mayWrite: (sessionId, path) => {
      const record = records.get(sessionId);
      return record === undefined || (mayWrite(record.kind._tag, path) && !keptOf(record).includes(path));
    },

    offers: (dossierId, path) => {
      if (writerOf(dossierId, path) !== undefined) return true;
      return ![...records.values()].some((r) => r.dossierId === dossierId && r.kind._tag === "ThesisDraft" && (r.kind.proposalPath === path || r.redraft?.path === path));
    },

    draftedBy: (dossierId, path) => {
      const record = writerOf(dossierId, path);
      return record?.kind._tag === "ThesisDraft" ? { sessionId: record.id, proposalPath: record.kind.proposalPath } : undefined;
    },

    notice: (sessionId, text) => {
      const record = records.get(sessionId);
      if (record === undefined) return;
      add(record, { _tag: "Notice", at: at(), text });
      changed(sessionId);
    },

    close: async () => {
      closing = true;
      for (const timer of resumeTimers.values()) clearTimeout(timer);
      const exits = [...live.entries()].map(
        ([id]) =>
          new Promise<void>((resolveExit) => {
            const check = setInterval(() => {
              if (!live.has(id)) {
                clearInterval(check);
                resolveExit();
              }
            }, 10);
          }),
      );
      for (const state of live.values()) {
        state.ending = true;
        state.run.kill();
      }
      await Promise.race([Promise.all(exits), new Promise((r) => setTimeout(r, 3000))]);
      // A run the Host ended shows as stopped next time, ready to resume.
      for (const record of records.values()) {
        if (record.status === "running") dirty.add(record.id);
      }
      flush();
    },
  };
};
