// A stand-in for the `claude` CLI that speaks the same stream-json protocol
// (recorded from claude 2.1.339 with -p --input-format/--output-format
// stream-json --permission-prompt-tool stdio). What it does with the first
// message comes from FAKE_CLAUDE_SCRIPT (JSON steps); later messages are
// echoed. FAKE_CLAUDE_LOG gets one JSON line per process with its argv.
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { appendFileSync, mkdirSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { createInterface } from "node:readline";

type Step =
  | { text: string }
  /** Replies with the message it was given, word for word. */
  | { echoPrompt: true }
  /** `run`: a Bash call's command really runs. `hold`: ms the call still runs after writing its file. `noAskPermission`: skip can_use_tool (like Claude's built-in Agent). */
  | { tool: string; input: Record<string, unknown>; output?: string; writeFile?: { path: string; content: string }; run?: true; hold?: number; noAskPermission?: boolean }
  | { question: { question: string; header?: string; options: Array<{ label: string }> } }
  | { questions: Array<{ question: string; header?: string; options: Array<{ label: string }>; multiSelect?: boolean }> }
  | { usage: number; resetsAt?: number }
  | { limit: { resetsAt: number } }
  | { wait: "interrupt" }
  | { fail: string }
  | { sleep: number }
  /** Override the next `result` event's cumulative cost and/or modelUsage (mirrors real claude). */
  | { report: { totalCostUsd?: number; modelUsage?: Record<string, Record<string, number>> } }
  /** A background subagent: the main turn ends, the subagent asks to use a tool later, then a new turn reports back. */
  | { background: { after: number; tool: string; input: Record<string, unknown>; report?: { totalCostUsd?: number; modelUsage?: Record<string, Record<string, number>> } } };

const argv = process.argv.slice(2);
if (process.env["FAKE_CLAUDE_LOG"]) appendFileSync(process.env["FAKE_CLAUDE_LOG"], `${JSON.stringify({ argv, cwd: process.cwd() })}\n`);

if (argv[0] === "--version") {
  process.stdout.write("2.1.339 (Claude Code)\n");
  process.exit(0);
}
if (argv[0] === "auth" && argv[1] === "status") {
  process.stdout.write(`${JSON.stringify({ loggedIn: process.env["FAKE_CLAUDE_SIGNED_OUT"] !== "1", authMethod: "claude.ai" })}\n`);
  process.exit(0);
}

const resumeAt = argv.indexOf("--resume");
const sessionId = resumeAt >= 0 ? argv[resumeAt + 1]! : randomUUID();
// A resumed run echoes unless FAKE_CLAUDE_RESUME_SCRIPT says otherwise.
const scriptText = resumeAt >= 0 ? process.env["FAKE_CLAUDE_RESUME_SCRIPT"] : (process.env["FAKE_CLAUDE_SCRIPT"] ?? "[]");
const firstScript: Step[] | undefined = scriptText === undefined ? undefined : JSON.parse(scriptText);
/** What the second message of a run does, instead of being echoed. */
const nextScript: Step[] | undefined = process.env["FAKE_CLAUDE_NEXT_SCRIPT"] ? JSON.parse(process.env["FAKE_CLAUDE_NEXT_SCRIPT"]) : undefined;

const send = (message: unknown) => process.stdout.write(`${JSON.stringify(message)}\n`);
const assistant = (content: unknown[]) =>
  send({ type: "assistant", message: { role: "assistant", content }, parent_tool_use_id: null, session_id: sessionId });
const toolResult = (id: string, content: string, isError: boolean) =>
  send({ type: "user", message: { role: "user", content: [{ type: "tool_result", tool_use_id: id, content, is_error: isError }] }, parent_tool_use_id: null, session_id: sessionId });
const result = (ok: boolean, text: string, report?: { totalCostUsd?: number; modelUsage?: Record<string, Record<string, number>> }) =>
  send({
    type: "result",
    subtype: ok ? "success" : "error_during_execution",
    is_error: !ok,
    result: text,
    session_id: sessionId,
    total_cost_usd: report?.totalCostUsd ?? 0.01,
    usage: { input_tokens: 10, cache_creation_input_tokens: 5, cache_read_input_tokens: 100, output_tokens: 20 },
    ...(report?.modelUsage !== undefined ? { modelUsage: report.modelUsage } : {}),
  });

const waiting = new Map<string, (response: Record<string, unknown>) => void>();
let interrupted: (() => void) | undefined;
let requests = 0;

const askPermission = (tool: string, input: Record<string, unknown>, toolUseId: string) =>
  new Promise<Record<string, unknown>>((resolveAsk) => {
    const requestId = `req-${++requests}`;
    waiting.set(requestId, resolveAsk);
    send({ type: "control_request", request_id: requestId, request: { subtype: "can_use_tool", tool_name: tool, input, tool_use_id: toolUseId } });
  });

let preToolUse: string[] = [];
// Like claude, a hook that denies the call stops it; returns the reason.
const beforeTool = async (tool: string, input: Record<string, unknown>, toolUseId: string) => {
  for (const callback_id of preToolUse) {
    const response = await new Promise<Record<string, unknown>>((resolveHook) => {
      const requestId = `req-${++requests}`;
      waiting.set(requestId, resolveHook);
      send({ type: "control_request", request_id: requestId, request: { subtype: "hook_callback", callback_id, input: { hook_event_name: "PreToolUse", session_id: sessionId, cwd: process.cwd(), tool_name: tool, tool_input: input, tool_use_id: toolUseId }, tool_use_id: toolUseId } });
    });
    const out = response["hookSpecificOutput"] as { permissionDecision?: string; permissionDecisionReason?: string } | undefined;
    if (out?.permissionDecision === "deny") return `PreToolUse:${tool} hook error: ${out.permissionDecisionReason}`;
  }
  return undefined;
};

// Like claude, each turn starts with an init message.
const init = () => send({ type: "system", subtype: "init", session_id: sessionId, model: "claude-fake-1", cwd: process.cwd() });
const tasks = (list: unknown[]) => send({ type: "system", subtype: "background_tasks_changed", tasks: list });
let background: Promise<void> | undefined;

const runSteps = async (steps: Step[], content: string) => {
  init();
  let nextReport: { totalCostUsd?: number; modelUsage?: Record<string, Record<string, number>> } | undefined;
  for (const step of steps) {
    if ("report" in step) {
      nextReport = step.report;
    } else if ("background" in step) {
      const taskUse = `toolu_${++requests}`;
      assistant([{ type: "tool_use", id: taskUse, name: "Agent", input: { description: "a Playbook", run_in_background: true } }]);
      tasks([{ task_id: "t1", task_type: "local_agent", description: "a Playbook" }]);
      toolResult(taskUse, "Async agent launched successfully.", false);
      const { after, tool, input, report: bgReport } = step.background;
      background = (async () => {
        await new Promise((r) => setTimeout(r, after));
        // The subagent's own tool call still needs the Host's permission.
        const id = `toolu_${++requests}`;
        send({ type: "assistant", message: { role: "assistant", content: [{ type: "tool_use", id, name: tool, input }] }, parent_tool_use_id: taskUse, session_id: sessionId });
        await beforeTool(tool, input, id);
        const response = await askPermission(tool, input, id);
        const ok = response["behavior"] === "allow";
        send({ type: "user", message: { role: "user", content: [{ type: "tool_result", tool_use_id: id, content: ok ? "ok" : "denied", is_error: !ok }] }, parent_tool_use_id: taskUse, session_id: sessionId });
        tasks([]);
        init();
        assistant([{ type: "text", text: `The subagent finished: ${ok ? "ok" : "denied"}.` }]);
        result(true, "Done", bgReport);
      })();
    } else if ("text" in step) assistant([{ type: "text", text: step.text }]);
    else if ("echoPrompt" in step) assistant([{ type: "text", text: content }]);
    else if ("sleep" in step) await new Promise((r) => setTimeout(r, step.sleep));
    else if ("usage" in step) {
      send({ type: "rate_limit_event", rate_limit_info: { status: "allowed", resetsAt: step.resetsAt ?? 1796749200, rateLimitType: "five_hour", unifiedWindows: { five_hour: { utilization: step.usage, resetsAt: step.resetsAt ?? 1796749200, status: "allowed" }, seven_day: { utilization: 0.04, resetsAt: 1797210000, status: "allowed" } } } });
    } else if ("limit" in step) {
      send({ type: "rate_limit_event", rate_limit_info: { status: "rejected", resetsAt: step.limit.resetsAt, rateLimitType: "five_hour", unifiedWindows: { five_hour: { utilization: 1, resetsAt: step.limit.resetsAt, status: "rejected" } } } });
      result(false, "Claude usage limit reached");
      return;
    } else if ("fail" in step) {
      process.stderr.write(`${step.fail}\n`);
      process.exit(3);
    } else if ("wait" in step) {
      assistant([{ type: "text", text: "Working on it…" }]);
      await new Promise<void>((done) => (interrupted = done));
      result(false, "Interrupted by the user");
      return;
    } else {
      const asks = "question" in step || "questions" in step;
      const tool = asks ? "AskUserQuestion" : step.tool;
      const input =
        "question" in step
          ? { questions: [{ ...step.question, multiSelect: false }] }
          : "questions" in step
            ? { questions: step.questions.map((q) => ({ multiSelect: false, ...q })) }
            : step.input;
      const id = `toolu_${++requests}`;
      assistant([{ type: "tool_use", id, name: tool, input }]);
      const hookDenied = await beforeTool(tool, input, id);
      if (hookDenied !== undefined) {
        toolResult(id, hookDenied, true);
        continue;
      }
      if (!(!asks && step.noAskPermission)) {
        const response = await askPermission(tool, input, id);
        if (response["behavior"] !== "allow") {
          toolResult(id, String(response["message"] ?? "denied"), true);
          continue;
        }
        if (asks) {
          const answers = (response["updatedInput"] as { answers?: Record<string, string> }).answers ?? {};
          toolResult(id, JSON.stringify(answers), false);
          assistant([{ type: "text", text: `Answer: ${Object.values(answers).join(", ")}` }]);
          continue;
        }
      }
      if (step.writeFile) {
        const path = resolve(process.cwd(), step.writeFile.path);
        mkdirSync(dirname(path), { recursive: true });
        writeFileSync(path, step.writeFile.content);
      }
      if (step.run) execFileSync("bash", ["-c", String(input["command"])], { stdio: "ignore" });
      if (step.hold) await new Promise((r) => setTimeout(r, step.hold));
      toolResult(id, step.output ?? "ok", false);
    }
  }
  result(true, "Done", nextReport);
};

const queue: string[] = [];
let busy = false;
let inputEnded = false;
let handled = 0;
const pump = async () => {
  if (busy) return;
  busy = true;
  while (queue.length > 0) {
    const content = queue.shift()!;
    const script = handled === 0 ? firstScript : handled === 1 ? nextScript : undefined;
    handled += 1;
    await runSteps(script ?? [{ text: `Heard: ${content}` }], content);
  }
  busy = false;
  if (inputEnded) {
    await background;
    process.exit(0);
  }
};

createInterface({ input: process.stdin }).on("line", (line) => {
  const message = JSON.parse(line) as Record<string, any>;
  if (message["type"] === "control_request") {
    const subtype = message["request"]?.["subtype"];
    if (subtype === "initialize") preToolUse = ((message["request"]?.["hooks"]?.["PreToolUse"] ?? []) as Array<{ hookCallbackIds?: string[] }>).flatMap((m) => m.hookCallbackIds ?? []);
    send({ type: "control_response", response: { subtype: "success", request_id: message["request_id"], response: {} } });
    if (subtype === "interrupt") interrupted?.();
    return;
  }
  if (message["type"] === "control_response") {
    const response = message["response"];
    waiting.get(response["request_id"])?.(response["response"]);
    waiting.delete(response["request_id"]);
    return;
  }
  if (message["type"] === "user") {
    queue.push(String(message["message"]?.["content"] ?? ""));
    void pump();
  }
}).on("close", () => {
  inputEnded = true;
  // Like claude, a permission request after the input closed fails.
  for (const [id, resolveAsk] of waiting) {
    resolveAsk({ behavior: "deny", message: "Tool permission request failed: AbortError: Stream closed" });
    waiting.delete(id);
  }
  if (!busy) void Promise.resolve(background).then(() => process.exit(0));
});
