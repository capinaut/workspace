import { execFile, spawn } from "node:child_process";
import { createInterface } from "node:readline";
import type { HarnessState } from "@capinaut/contracts";
import type { Harness, HarnessEvent, HarnessRun, HarnessStartOptions, PermissionAnswer } from "./harness.ts";

// Our own Claude Code adapter (SPEC §3.9, §8): it spawns the user's own,
// unmodified `claude` CLI in print mode with stream-json in and out, and uses
// only the sign-in `claude` already has. It never reads, stores or passes on
// credentials and never proxies model calls; signing in always happens in
// `claude` itself. Permission prompts come to the Host over stdio
// (`--permission-prompt-tool stdio`) so the analyst answers them in Capinaut.

export const DEFAULT_CLAUDE_MODEL = "opus";
export const DEFAULT_CLAUDE_EFFORT = "medium";
export const CLAUDE_EFFORT_LEVELS = ["low", "medium", "high", "xhigh", "max"] as const;
export type ClaudeEffort = (typeof CLAUDE_EFFORT_LEVELS)[number];

export interface ClaudeCodeOptions {
  /** The command, with any leading arguments. Default `["claude"]`. */
  readonly command?: ReadonlyArray<string>;
  /** Tool rules passed as `--disallowedTools`, e.g. private Field Notes. */
  readonly disallowedTools?: ReadonlyArray<string>;
  /** Model passed as `--model`. Default `"opus"`. */
  readonly model?: string;
  /** Effort level passed as `--effort`. Default `"medium"`. */
  readonly effort?: ClaudeEffort;
  readonly env?: NodeJS.ProcessEnv;
}

/** Characters kept from a tool's output for the transcript. */
const OUTPUT_CHARS = 600;
const STDERR_CHARS = 2000;

/**
 * Variables a parent Claude Code session sets for its own children. A Host
 * started from inside Claude Code mustn't pass them on, or the child would
 * think it's a subagent. Sign-in and provider settings are left alone.
 */
const PARENT_SESSION_VARS = /^(CLAUDECODE|CLAUDE_CODE_(ENTRYPOINT|SESSION_ID|CHILD_.*|MESSAGING_.*|SESSION_ATTENDED|TASK_LIST_ID|EXECPATH|STARTER_.*)|CLAUDE_PID|CLAUDE_EFFORT|CLAUDE_AGENT_SDK_VERSION|AI_AGENT)$/;

export const harnessEnv = (env: NodeJS.ProcessEnv): NodeJS.ProcessEnv =>
  Object.fromEntries(Object.entries(env).filter(([key]) => !PARENT_SESSION_VARS.test(key)));

const record = (value: unknown): Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : {};

const text = (value: unknown): string => {
  if (typeof value === "string") return value;
  if (Array.isArray(value)) {
    return value
      .map((part) => (typeof part === "string" ? part : String(record(part)["text"] ?? "")))
      .filter(Boolean)
      .join("\n");
  }
  return "";
};

const shorten = (value: string, chars: number) => (value.length > chars ? `${value.slice(0, chars)}…` : value);

const isoFromEpochSeconds = (value: unknown) =>
  typeof value === "number" && Number.isFinite(value) ? new Date(value * 1000).toISOString() : undefined;

const usageEvent = (info: Record<string, unknown>): HarnessEvent => {
  const rejected = info["status"] === "rejected";
  let used: number | undefined;
  let windowName: string | undefined;
  let windowResetsAt: string | undefined;
  for (const [name, window] of Object.entries(record(info["unifiedWindows"]))) {
    const utilization = record(window)["utilization"];
    if (typeof utilization === "number" && (used === undefined || utilization > used)) {
      used = utilization;
      windowName = name;
      windowResetsAt = isoFromEpochSeconds(record(window)["resetsAt"]);
    }
    if (rejected && record(window)["status"] === "rejected") windowResetsAt = isoFromEpochSeconds(record(window)["resetsAt"]);
  }
  if (windowName === undefined && typeof info["rateLimitType"] === "string") windowName = info["rateLimitType"];
  const resetsAt = rejected ? (windowResetsAt ?? isoFromEpochSeconds(info["resetsAt"])) : isoFromEpochSeconds(info["resetsAt"]);
  return {
    type: "usage",
    rejected,
    ...(resetsAt ? { resetsAt } : {}),
    ...(used !== undefined ? { used } : {}),
    ...(windowName ? { windowName } : {}),
  };
};

const num = (value: unknown) => (typeof value === "number" && Number.isFinite(value) ? value : 0);

/**
 * Sums Claude Code's session-cumulative `modelUsage` map (covering the main
 * session, all subagents, auxiliary calls, and prior `--resume` runs).
 * Verified on `claude 2.1.353`: `-p --resume <id>` restores per-session
 * `modelUsage` and `total_cost_usd` even when other sessions run concurrently
 * in the same working directory. Returns undefined when absent or empty.
 */
const sumModelUsage = (raw: unknown): { readonly inputTokens: number; readonly outputTokens: number; readonly costUsd?: number } | undefined => {
  const entries = Object.values(record(raw));
  if (entries.length === 0) return undefined;
  let inputTokens = 0;
  let outputTokens = 0;
  let costUsd = 0;
  let hasCost = false;
  for (const entry of entries) {
    const u = record(entry);
    inputTokens += num(u["inputTokens"]) + num(u["cacheCreationInputTokens"]) + num(u["cacheReadInputTokens"]);
    outputTokens += num(u["outputTokens"]);
    if (typeof u["costUSD"] === "number" && Number.isFinite(u["costUSD"])) {
      costUsd += u["costUSD"];
      hasCost = true;
    }
  }
  return { inputTokens, outputTokens, ...(hasCost ? { costUsd } : {}) };
};

/** Translates one stream-json message from `claude` into Host events. */
export const translateClaudeMessage = (message: unknown): ReadonlyArray<HarnessEvent> => {
  const m = record(message);
  switch (m["type"]) {
    case "system":
      // claude sends init at the start of every turn.
      if (m["subtype"] === "init" && typeof m["session_id"] === "string") {
        return [{ type: "started", harnessSessionId: m["session_id"], ...(typeof m["model"] === "string" ? { model: m["model"] } : {}) }];
      }
      if (m["subtype"] === "background_tasks_changed" && Array.isArray(m["tasks"])) {
        return [{ type: "background", running: m["tasks"].length }];
      }
      return [];
    case "assistant": {
      const content = record(m["message"])["content"];
      if (!Array.isArray(content)) return [];
      const topLevel = m["parent_tool_use_id"] === null || m["parent_tool_use_id"] === undefined;
      return content.flatMap((block): HarnessEvent[] => {
        const b = record(block);
        if (b["type"] === "text" && topLevel && typeof b["text"] === "string" && b["text"].trim() !== "") {
          return [{ type: "text", text: b["text"] }];
        }
        if (b["type"] === "tool_use" && typeof b["id"] === "string" && typeof b["name"] === "string") {
          return [{ type: "tool-start", id: b["id"], name: b["name"], input: record(b["input"]) }];
        }
        return [];
      });
    }
    case "user": {
      const content = record(m["message"])["content"];
      if (!Array.isArray(content)) return [];
      return content.flatMap((block): HarnessEvent[] => {
        const b = record(block);
        return b["type"] === "tool_result" && typeof b["tool_use_id"] === "string"
          ? [{ type: "tool-end", id: b["tool_use_id"], ok: b["is_error"] !== true, output: shorten(text(b["content"]), OUTPUT_CHARS) }]
          : [];
      });
    }
    case "rate_limit_event":
      return [usageEvent(record(m["rate_limit_info"]))];
    case "result": {
      const usage = record(m["usage"]);
      const modelUsage = sumModelUsage(m["modelUsage"]);
      const ok = m["is_error"] !== true && m["subtype"] === "success";
      const error = ok
        ? undefined
        : typeof m["result"] === "string" && m["result"] !== ""
          ? m["result"]
          : String(m["subtype"] ?? "error");
      const inputTokens = modelUsage
        ? modelUsage.inputTokens
        : num(usage["input_tokens"]) + num(usage["cache_creation_input_tokens"]) + num(usage["cache_read_input_tokens"]);
      const outputTokens = modelUsage ? modelUsage.outputTokens : num(usage["output_tokens"]);
      const topCost = typeof m["total_cost_usd"] === "number" && Number.isFinite(m["total_cost_usd"]) ? m["total_cost_usd"] : undefined;
      const costUsd =
        topCost !== undefined && modelUsage?.costUsd !== undefined
          ? Math.max(topCost, modelUsage.costUsd)
          : (topCost ?? modelUsage?.costUsd);
      return [
        {
          type: "turn-end",
          ok,
          ...(error !== undefined ? { error } : {}),
          inputTokens,
          outputTokens,
          ...(modelUsage ? { cumulativeTokens: true } : {}),
          ...(costUsd !== undefined ? { costUsd, cumulativeCost: true } : {}),
        },
      ];
    }
    case "control_request": {
      const request = record(m["request"]);
      if (request["subtype"] !== "can_use_tool" || typeof m["request_id"] !== "string") return [];
      return [
        {
          type: "permission",
          requestId: m["request_id"],
          tool: String(request["tool_name"] ?? ""),
          input: record(request["input"]),
          ...(typeof request["tool_use_id"] === "string" ? { toolUseId: request["tool_use_id"] } : {}),
        },
      ];
    }
    default:
      return [];
  }
};

const BEFORE_TOOL = "capinaut-before-tool";

/** The `claude` arguments for one run. */
export const claudeArgs = (
  options: Pick<HarnessStartOptions, "resume" | "mcpConfigPath">,
  disallowedTools: ReadonlyArray<string> = [],
  settings: { readonly model?: string; readonly effort?: ClaudeEffort } = {},
): ReadonlyArray<string> => [
  "-p",
  "--input-format",
  "stream-json",
  "--output-format",
  "stream-json",
  "--verbose",
  "--model",
  settings.model ?? DEFAULT_CLAUDE_MODEL,
  "--effort",
  settings.effort ?? DEFAULT_CLAUDE_EFFORT,
  "--permission-prompt-tool",
  "stdio",
  "--permission-mode",
  "default",
  ...(options.mcpConfigPath !== undefined ? ["--mcp-config", options.mcpConfigPath, "--strict-mcp-config"] : []),
  ...(disallowedTools.length > 0 ? ["--disallowedTools", disallowedTools.join(",")] : []),
  ...(options.resume !== undefined ? ["--resume", options.resume] : []),
];

/** cmd.exe needs quotes around arguments with spaces or special characters. */
const quoteForCmd = (arg: string) => (/^[A-Za-z0-9_\-./:\\=]+$/.test(arg) ? arg : `"${arg.replace(/"/g, '""')}"`);

const runQuietly = (command: ReadonlyArray<string>, args: ReadonlyArray<string>, env: NodeJS.ProcessEnv) =>
  new Promise<{ readonly code: number | string | null; readonly stdout: string }>((resolveRun) => {
    const windows = process.platform === "win32";
    const [file, ...lead] = command;
    const all = [...lead, ...args];
    execFile(
      windows ? quoteForCmd(file!) : file!,
      windows ? all.map(quoteForCmd) : all,
      { env, timeout: 15_000, shell: windows, windowsHide: true },
      (error, stdout) => {
        const code = error === null ? 0 : ((error as NodeJS.ErrnoException).code ?? 1);
        resolveRun({ code: code as number | string | null, stdout: String(stdout) });
      },
    );
  });

export const makeClaudeCode = (options: ClaudeCodeOptions = {}): Harness => {
  const command = options.command ?? ["claude"];
  const env = harnessEnv(options.env ?? process.env);

  const state = async (): Promise<HarnessState> => {
    const version = await runQuietly(command, ["--version"], env);
    if (version.code !== 0) return { harness: "claude-code", state: "not-installed" };
    const versionText = /^\s*([0-9][^\s]*)/.exec(version.stdout)?.[1];
    const base = { harness: "claude-code" as const, ...(versionText ? { version: versionText } : {}) };
    // Only `loggedIn` is read; nothing else from the answer is kept.
    const auth = await runQuietly(command, ["auth", "status"], env);
    try {
      const loggedIn = (JSON.parse(auth.stdout) as { loggedIn?: unknown }).loggedIn;
      if (loggedIn === false) return { ...base, state: "not-signed-in" };
    } catch {
      // An older `claude` without `auth status`: the first run will tell.
    }
    return { ...base, state: "ready" };
  };

  const start = (run: HarnessStartOptions): HarnessRun => {
    const windows = process.platform === "win32";
    const [file, ...lead] = command;
    const args = [
      ...lead,
      ...claudeArgs(run, options.disallowedTools, {
        ...(options.model !== undefined ? { model: options.model } : {}),
        ...(options.effort !== undefined ? { effort: options.effort } : {}),
      }),
    ];
    const child = spawn(windows ? quoteForCmd(file!) : file!, windows ? args.map(quoteForCmd) : args, {
      cwd: run.cwd,
      env,
      stdio: ["pipe", "pipe", "pipe"],
      shell: windows,
      windowsHide: true,
    });
    let stderr = "";
    let exited = false;
    let requests = 0;

    const write = (message: unknown) => {
      if (!child.stdin.writable || child.stdin.writableEnded) return;
      child.stdin.write(`${JSON.stringify(message)}\n`);
    };
    const userMessage = (content: string) => ({ type: "user", message: { role: "user", content } });
    const controlRequest = (request: Record<string, unknown>) => ({
      type: "control_request",
      request_id: `capinaut-${++requests}`,
      request,
    });

    child.stdin.on("error", () => undefined);
    child.stderr.on("data", (chunk: Buffer) => {
      stderr = (stderr + chunk.toString("utf8")).slice(-STDERR_CHARS);
    });
    createInterface({ input: child.stdout }).on("line", (line) => {
      if (line.trim() === "") return;
      let message: unknown;
      try {
        message = JSON.parse(line);
      } catch {
        return;
      }
      const m = record(message);
      if (m["type"] === "control_request" && record(m["request"])["subtype"] === "hook_callback") {
        let blocked: string | undefined;
        try {
          const request = record(m["request"]);
          if (request["callback_id"] === BEFORE_TOOL) {
            const hookInput = record(request["input"]);
            const id = request["tool_use_id"] ?? hookInput["tool_use_id"];
            const tool = typeof hookInput["tool_name"] === "string" ? hookInput["tool_name"] : undefined;
            const input = hookInput["tool_input"] !== undefined ? record(hookInput["tool_input"]) : undefined;
            run.onEvent({
              type: "before-tool",
              ...(typeof id === "string" ? { id } : {}),
              ...(tool !== undefined ? { tool } : {}),
              ...(input !== undefined ? { input } : {}),
              ...(typeof hookInput["cwd"] === "string" ? { cwd: hookInput["cwd"] } : {}),
              block: (reason) => (blocked = reason),
            });
          }
        } catch (error) {
          // Refused, not rethrown: an error here mustn't stop the Host. The transcript shows why.
          blocked ??= `The Capinaut Host couldn't prepare for this tool call: ${String(error)}`;
        } finally {
          // A denied call doesn't run; the agent sees the reason as the tool's error.
          const response = blocked === undefined
            ? {}
            : { hookSpecificOutput: { hookEventName: "PreToolUse", permissionDecision: "deny", permissionDecisionReason: blocked } };
          write({ type: "control_response", response: { subtype: "success", request_id: m["request_id"], response } });
        }
        return;
      }
      // Control requests the Host doesn't handle get an answer, so `claude` doesn't wait.
      if (m["type"] === "control_request" && record(m["request"])["subtype"] !== "can_use_tool") {
        write({
          type: "control_response",
          response: { subtype: "error", request_id: m["request_id"], error: "Not supported by the Capinaut Host" },
        });
        return;
      }
      for (const event of translateClaudeMessage(message)) run.onEvent(event);
    });
    const finish = (code: number | null, extra = "") => {
      if (exited) return;
      exited = true;
      run.onEvent({ type: "exit", code, stderr: (stderr + extra).trim() });
    };
    child.on("error", (error) => finish(null, `\n${error.message}`));
    child.on("close", (code) => finish(code));

    write(controlRequest({ subtype: "initialize", hooks: { PreToolUse: [{ matcher: null, hookCallbackIds: [BEFORE_TOOL] }] } }));
    write(userMessage(run.prompt));

    return {
      decide: (requestId, answer: PermissionAnswer) =>
        write({
          type: "control_response",
          response: {
            subtype: "success",
            request_id: requestId,
            response: answer.allow
              ? { behavior: "allow", updatedInput: answer.updatedInput }
              : { behavior: "deny", message: answer.message },
          },
        }),
      send: (content) => write(userMessage(content)),
      interrupt: () => write(controlRequest({ subtype: "interrupt" })),
      end: () => {
        if (!child.stdin.writableEnded) child.stdin.end();
      },
      kill: () => {
        if (!exited) child.kill();
      },
    };
  };

  return { id: "claude-code", state, start };
};
