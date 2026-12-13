import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import * as Effect from "effect/Effect";
import * as Stream from "effect/Stream";
import {
  type Answer,
  DossierNotFound,
  type HarnessId,
  HarnessNotReady,
  type HarnessState,
  MethodNotFound,
  type NeedsYou,
  type NoteAuthor,
  type PlaybookRef,
  type Resume,
  SessionNotFound,
  type SessionListView,
  type SessionOptions,
  SessionStateConflict,
  type SessionStatus,
  type SessionSummary,
  type SessionView,
  type SubscriptionEvent,
  type TranscriptEntry,
} from "@capinaut/contracts";
import { type EvidenceScan, scanEvidence } from "./evidence.ts";
import { deepDivePrompt, resumePrompt } from "./harness/deep-dive-prompt.ts";
import type { Harness, HarnessEvent, HarnessRun } from "./harness/harness.ts";
import { decidePermission } from "./harness/permission-policy.ts";
import { listMethods, readMethod } from "./methods.ts";
import type { Stamp, Store } from "./store.ts";
import { makeSubscriptionHub, type SubscriptionHub } from "./subscription-hub.ts";

// Harness sessions on this Host (docs/ui/sessions.md): one session runs one
// Method on one company. The Host spawns the harness, answers what the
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
  /** How to run the gateway over stdio; `serve --config <path> --stdio` is added. */
  readonly gatewayCommand?: ReadonlyArray<string>;
  /** Harness sessions running at once on this Host. Default 3. */
  readonly cap?: number;
  /** How long the harness must be idle, with nothing in the background, before its input is closed. */
  readonly idleEndMs?: number;
  /** Called after the harness may have written files in a Dossier's folder. */
  readonly onFilesWritten?: (dossierId: string) => void;
  /** Writes the analyst's pending edits to disk; false if some couldn't be written. */
  readonly beforeTool?: (dossierId: string) => boolean;
  readonly now?: () => Date;
}

/** A file changed this long after a session's last activity is no longer credited to it. */
const AUTHOR_SLACK_MS = 10_000;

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
  readonly resume: (
    sessionId: string,
    when: "now" | "reset",
    stamp: Stamp,
  ) => Effect.Effect<void, SessionNotFound | SessionStateConflict | HarnessNotReady>;
  readonly watchList: (resume?: Resume) => Stream.Stream<SubscriptionEvent<SessionListView>>;
  readonly watch: (sessionId: string, resume?: Resume) => Stream.Stream<SubscriptionEvent<SessionView>, SessionNotFound>;
  readonly list: () => SessionListView;
  readonly view: (sessionId: string) => SessionView | undefined;
  /** The session that changed a file in this Dossier at `at`: a running one, else the one that was running then. */
  readonly authorOf: (dossierId: string, at: Date) => NoteAuthor | undefined;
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
  readonly methodPath: string;
  readonly methodName: string;
  readonly playbooks: ReadonlyArray<PlaybookRef>;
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
  killTimer?: ReturnType<typeof setTimeout>;
}

const TRANSCRIPT_IN_VIEW = 300;
const TRANSCRIPT_KEPT = 5000;
const STOP_GRACE_MS = 5000;
const HARNESS_STATE_TTL_MS = 30_000;

const newSessionId = () => `s_${randomBytes(12).toString("base64url")}`;
const newNeedId = () => `n_${randomBytes(9).toString("base64url")}`;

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
                args: [...command.slice(1), "serve", "--config", options.gatewayConfigPath, "--stdio"],
              },
            },
          };
          writeFileSync(path, `${JSON.stringify(config, null, 2)}\n`, { mode: 0o600 });
          return path;
        })()
      : undefined;

  // ---- State ---------------------------------------------------------------
  const records = new Map<string, SessionRecord>();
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
    const scan = scanEvidence(researchFolder, record.dossierId, record.playbooks, new Date(record.createdAt));
    evidence.set(record.id, scan);
    return scan;
  };

  const currentPlaybook = (record: SessionRecord) => {
    const scan = evidence.get(record.id) ?? scanFor(record);
    const index = scan.playbooks.findIndex((p) => p.notePath === undefined);
    return index < 0 ? undefined : record.playbooks[index]?.name;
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
      methodName: record.methodName,
      harness: record.harness,
      hostName: options.hostName,
      status: record.status,
      needsYou: live.get(record.id)?.needs.length ?? 0,
      playbooksDone: scan.playbooks.filter((p) => p.notePath !== undefined).length,
      playbooksTotal: record.playbooks.length,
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
      methodPath: record.methodPath,
      ...(record.statusDetail ? { statusDetail: record.statusDetail } : {}),
      playbooks: record.playbooks.map((ref, index) => {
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
  };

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
    switch (name) {
      case "Read":
      case "Write":
      case "Edit":
      case "MultiEdit":
      case "NotebookEdit":
        return `${name} ${shown}`;
      case "Bash":
        return `Shell: ${str(input["command"])}`;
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
    switch (tool) {
      case "Bash":
        return { summary: "Run a shell command", detail: str(input["command"]) };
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
  const endWhenIdle = (state: Live) => {
    if (state.idleTimer !== undefined) clearTimeout(state.idleTimer);
    state.idleTimer = undefined;
    if (state.ending || state.inTurn || state.background > 0 || state.pendingTurns > 0) return;
    state.idleTimer = setTimeout(() => {
      state.idleTimer = undefined;
      if (state.ending || state.inTurn || state.background > 0 || state.pendingTurns > 0) return;
      state.ending = true;
      state.run.end();
    }, idleEndMs);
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
        endWhenIdle(state);
        break;
      case "text":
        add(record, { _tag: "Text", at: at(), text: event.text });
        break;
      case "before-tool":
        if (options.beforeTool?.(record.dossierId) === false) event.block(UNWRITTEN);
        return;
      case "tool-start":
        add(record, { _tag: "Tool", at: at(), id: event.id, name: event.name, summary: toolSummary(event.name, event.input), status: "running" });
        break;
      case "tool-end": {
        const index = record.transcript.findLastIndex((e) => e._tag === "Tool" && e.id === event.id);
        const entry = record.transcript[index];
        if (entry?._tag === "Tool") {
          record.transcript[index] = {
            ...entry,
            status: state.denied.has(event.id) ? "denied" : event.ok ? "ok" : "error",
            ...(event.output !== "" ? { output: event.output } : {}),
          };
          if (["Write", "Edit", "MultiEdit", "NotebookEdit", "Bash"].includes(entry.name)) {
            options.onFilesWritten?.(record.dossierId);
            scanFor(record);
          }
        }
        break;
      }
      case "permission": {
        const decision = decidePermission(
          { tool: event.tool, input: event.input },
          { researchFolder, dossierId: record.dossierId, dataProviderServer: DATA_PROVIDER_SERVER },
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
        record.usage = {
          inputTokens: record.usage.inputTokens + event.inputTokens,
          outputTokens: record.usage.outputTokens + event.outputTokens,
          ...(event.costUsd !== undefined || record.usage.costUsd !== undefined
            ? { costUsd: (record.usage.costUsd ?? 0) + (event.costUsd ?? 0) }
            : {}),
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
        endWhenIdle(state);
        break;
      }
      case "exit": {
        options.onFilesWritten?.(record.dossierId);
        live.delete(record.id);
        if (state.killTimer !== undefined) clearTimeout(state.killTimer);
        if (state.idleTimer !== undefined) clearTimeout(state.idleTimer);
        // When the Host itself ends the run, the session stays "running" on
        // disk and shows as stopped next time.
        if (record.status === "running" && !closing) {
          if (event.code === 0) {
            record.status = "finished";
            add(record, { _tag: "Notice", at: at(), text: "Finished." });
          } else {
            record.status = "failed";
            const lastLines = event.stderr.split("\n").slice(-3).join("\n").trim();
            record.statusDetail = lastLines || `The harness exited with code ${String(event.code)}.`;
            add(record, { _tag: "Notice", at: at(), text: record.statusDetail });
          }
        }
        scanFor(record);
        if (state.later.length > 0 && !closing) {
          record.nextPrompt = state.later.join("\n\n");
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
    state = { run, pendingTurns: 1, inTurn: false, background: 0, ending: false, stopping: false, needs: [], denied: new Set(), later: [] };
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
      launch(record, record.nextPrompt ?? resumePrompt(record.dossierId));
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
        enqueue(record, resumePrompt(record.dossierId));
        pump();
      }, delay),
    );
  };

  // ---- Loading -----------------------------------------------------------------
  for (const file of readdirSync(dir).filter((f) => f.startsWith("s_") && f.endsWith(".json"))) {
    try {
      const record = JSON.parse(readFileSync(join(dir, file), "utf8")) as SessionRecord;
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

  const conflict = (record: SessionRecord, message: string) =>
    Effect.fail(new SessionStateConflict({ sessionId: record.id, status: record.status, message }));

  return {
    options: (dossierId) =>
      Effect.gen(function* () {
        if (store.dossier(dossierId) === undefined) return yield* Effect.fail(new DossierNotFound({ dossierId }));
        const harnessNow = yield* Effect.promise(harnessState);
        return { hostName: options.hostName, researchFolder, methods: listMethods(researchFolder), harness: harnessNow, slots: slots() };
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
          methodPath: method.path,
          methodName: method.name,
          playbooks: method.playbooks,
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
        } else if (options.beforeTool?.(record.dossierId) === false && need._tag === "Approval") {
          // Only a tool call reads files; answers to a question still go through.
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
          enqueue(record, text);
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
        yield* requireReady;
        add(record, { _tag: "Analyst", at: at(), text: "Resumed", deviceId: stamp.deviceId });
        queuePaused = false;
        enqueue(record, resumePrompt(record.dossierId));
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

    authorOf: (dossierId, at) => {
      const onDossier = [...records.values()]
        .filter((r) => r.dossierId === dossierId)
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
      const running = onDossier.find((r) => live.has(r.id));
      const then = at.getTime();
      const chosen =
        running ??
        onDossier.find((r) => {
          const last = r.transcript.at(-1)?.at ?? r.createdAt;
          return Date.parse(r.createdAt) <= then && then <= Date.parse(last) + AUTHOR_SLACK_MS;
        });
      return chosen === undefined ? undefined : { _tag: "Agent", harness: chosen.harness, sessionId: chosen.id };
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
