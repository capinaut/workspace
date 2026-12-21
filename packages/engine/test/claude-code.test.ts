import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { claudeArgs, harnessEnv, makeClaudeCode, translateClaudeMessage } from "../src/harness/claude-code.ts";
import type { HarnessEvent, HarnessRun } from "../src/harness/harness.ts";

const FAKE = join(import.meta.dirname, "fixtures", "fake-claude.ts");
const fakeCommand = [process.execPath, FAKE];

test("stream-json messages become Host events", () => {
  assert.deepEqual(translateClaudeMessage({ type: "system", subtype: "init", session_id: "abc", model: "claude-haiku-5-5" }), [
    { type: "started", harnessSessionId: "abc", model: "claude-haiku-5-5" },
  ]);
  assert.deepEqual(
    translateClaudeMessage({
      type: "assistant",
      parent_tool_use_id: null,
      message: {
        content: [
          { type: "thinking", thinking: "" },
          { type: "text", text: "Reading the Method." },
          { type: "tool_use", id: "t1", name: "Read", input: { file_path: "methods/a.md" } },
        ],
      },
    }),
    [
      { type: "text", text: "Reading the Method." },
      { type: "tool-start", id: "t1", name: "Read", input: { file_path: "methods/a.md" } },
    ],
  );
  // A subagent's text stays inside the subagent; its tool calls still show.
  assert.deepEqual(
    translateClaudeMessage({
      type: "assistant",
      parent_tool_use_id: "task1",
      message: { content: [{ type: "text", text: "sub" }, { type: "tool_use", id: "t2", name: "Grep", input: {} }] },
    }),
    [{ type: "tool-start", id: "t2", name: "Grep", input: {} }],
  );
  assert.deepEqual(
    translateClaudeMessage({
      type: "user",
      message: { content: [{ type: "tool_result", tool_use_id: "t1", content: [{ type: "text", text: "x".repeat(700) }], is_error: false }] },
    }),
    [{ type: "tool-end", id: "t1", ok: true, output: `${"x".repeat(600)}…` }],
  );
});

test("background work is counted from claude's background_tasks_changed", () => {
  assert.deepEqual(
    translateClaudeMessage({ type: "system", subtype: "background_tasks_changed", tasks: [{ task_id: "a" }, { task_id: "b" }] }),
    [{ type: "background", running: 2 }],
  );
  assert.deepEqual(translateClaudeMessage({ type: "system", subtype: "background_tasks_changed", tasks: [] }), [
    { type: "background", running: 0 },
  ]);
});

test("the harness's usage signal names its fullest window and when a refusal resets", () => {
  assert.deepEqual(
    translateClaudeMessage({
      type: "rate_limit_event",
      rate_limit_info: {
        status: "allowed",
        resetsAt: 1796749200,
        rateLimitType: "five_hour",
        unifiedWindows: { five_hour: { utilization: 0.41, resetsAt: 1796749200 }, seven_day: { utilization: 0.04, resetsAt: 1797210000 } },
      },
    }),
    [{ type: "usage", rejected: false, resetsAt: "2026-12-08T17:00:00.000Z", used: 0.41, windowName: "five_hour" }],
  );
  const [refused] = translateClaudeMessage({
    type: "rate_limit_event",
    rate_limit_info: { status: "rejected", resetsAt: 1796749200, unifiedWindows: { seven_day: { utilization: 1, resetsAt: 1797210000, status: "rejected" } } },
  });
  assert.equal(refused?.type === "usage" && refused.rejected, true);
  assert.equal(refused?.type === "usage" && refused.resetsAt, "2026-12-14T01:00:00.000Z");
});

test("a turn's result carries its usage (preferring cumulative modelUsage across subagents); a permission request needs an answer", () => {
  assert.deepEqual(
    translateClaudeMessage({
      type: "result",
      subtype: "success",
      is_error: false,
      total_cost_usd: 0.25,
      usage: { input_tokens: 4, cache_creation_input_tokens: 10, cache_read_input_tokens: 100, output_tokens: 92 },
    }),
    [{ type: "turn-end", ok: true, inputTokens: 114, outputTokens: 92, costUsd: 0.25, cumulativeCost: true }],
  );
  // When modelUsage is present, totals include every model and subagent as session-cumulative counts.
  assert.deepEqual(
    translateClaudeMessage({
      type: "result",
      subtype: "success",
      is_error: false,
      total_cost_usd: 12.5,
      usage: { input_tokens: 2, cache_creation_input_tokens: 50, cache_read_input_tokens: 1000, output_tokens: 40 },
      modelUsage: {
        "claude-opus-5-5": { inputTokens: 500, cacheCreationInputTokens: 20_000, cacheReadInputTokens: 500_000, outputTokens: 30_000, costUSD: 12.4 },
        "claude-haiku-5-5": { inputTokens: 20, cacheCreationInputTokens: 1_000, cacheReadInputTokens: 10_000, outputTokens: 500, costUSD: 0.1 },
      },
    }),
    [{ type: "turn-end", ok: true, inputTokens: 531_520, outputTokens: 30_500, cumulativeTokens: true, costUsd: 12.5, cumulativeCost: true }],
  );
  // total_cost_usd: 0 must not mask non-zero modelUsage.*.costUSD; empty modelUsage falls back to usage.
  assert.deepEqual(
    translateClaudeMessage({
      type: "result",
      subtype: "success",
      is_error: false,
      total_cost_usd: 0,
      modelUsage: { "claude-opus-5-5": { inputTokens: 10, outputTokens: 5, costUSD: 0.42 } },
    }),
    [{ type: "turn-end", ok: true, inputTokens: 10, outputTokens: 5, cumulativeTokens: true, costUsd: 0.42, cumulativeCost: true }],
  );
  assert.deepEqual(
    translateClaudeMessage({
      type: "result",
      subtype: "success",
      is_error: false,
      usage: { input_tokens: 7, output_tokens: 3 },
      modelUsage: {},
    }),
    [{ type: "turn-end", ok: true, inputTokens: 7, outputTokens: 3 }],
  );
  assert.deepEqual(translateClaudeMessage({ type: "result", subtype: "error_max_turns", is_error: true, usage: {} }), [
    { type: "turn-end", ok: false, error: "error_max_turns", inputTokens: 0, outputTokens: 0 },
  ]);
  assert.deepEqual(
    translateClaudeMessage({
      type: "control_request",
      request_id: "r1",
      request: { subtype: "can_use_tool", tool_name: "Bash", input: { command: "ls" }, tool_use_id: "t9" },
    }),
    [{ type: "permission", requestId: "r1", tool: "Bash", input: { command: "ls" }, toolUseId: "t9" }],
  );
});

test("claude runs in print mode with stream-json, defaults to opus/medium, prompts over stdio and only the Host's Data Providers", () => {
  assert.deepEqual(claudeArgs({ resume: "abc", mcpConfigPath: "/d/mcp.json" }, ["Read(./x/**)"]), [
    "-p",
    "--input-format",
    "stream-json",
    "--output-format",
    "stream-json",
    "--verbose",
    "--model",
    "opus",
    "--effort",
    "medium",
    "--permission-prompt-tool",
    "stdio",
    "--permission-mode",
    "default",
    "--mcp-config",
    "/d/mcp.json",
    "--strict-mcp-config",
    "--disallowedTools",
    "Read(./x/**)",
    "--resume",
    "abc",
  ]);
  assert.deepEqual(claudeArgs({}, [], { model: "sonnet", effort: "high" }), [
    "-p",
    "--input-format",
    "stream-json",
    "--output-format",
    "stream-json",
    "--verbose",
    "--model",
    "sonnet",
    "--effort",
    "high",
    "--permission-prompt-tool",
    "stdio",
    "--permission-mode",
    "default",
  ]);
});

test("a parent Claude Code session's variables aren't passed on; sign-in settings are", () => {
  const env = harnessEnv({ CLAUDECODE: "1", CLAUDE_CODE_ENTRYPOINT: "sdk", CLAUDE_CODE_USE_BEDROCK: "1", ANTHROPIC_API_KEY: "k", PATH: "/bin" });
  assert.deepEqual(env, { CLAUDE_CODE_USE_BEDROCK: "1", ANTHROPIC_API_KEY: "k", PATH: "/bin" });
});

test("the harness state asks claude for its version and whether it is signed in", async () => {
  assert.deepEqual(await makeClaudeCode({ command: fakeCommand }).state(), { harness: "claude-code", state: "ready", version: "2.1.339" });
  assert.equal((await makeClaudeCode({ command: fakeCommand, env: { ...process.env, FAKE_CLAUDE_SIGNED_OUT: "1" } }).state()).state, "not-signed-in");
  assert.equal((await makeClaudeCode({ command: ["/nonexistent/claude"] }).state()).state, "not-installed");
});

const collect = (
  script: unknown[],
  onEvent?: (event: HarnessEvent, run: HarnessRun) => void,
  options?: { readonly model?: string; readonly effort?: "low" | "medium" | "high" | "xhigh" | "max" },
) => {
  const cwd = mkdtempSync(join(tmpdir(), "capinaut-claude-"));
  const log = join(cwd, "argv.jsonl");
  const harness = makeClaudeCode({
    command: fakeCommand,
    ...(options?.model !== undefined ? { model: options.model } : {}),
    ...(options?.effort !== undefined ? { effort: options.effort } : {}),
    env: { ...process.env, FAKE_CLAUDE_SCRIPT: JSON.stringify(script), FAKE_CLAUDE_LOG: log },
  });
  const events: HarnessEvent[] = [];
  let run: HarnessRun;
  const exited = new Promise<void>((done) => {
    run = harness.start({
      cwd,
      prompt: "Run the Method",
      onEvent: (event) => {
        events.push(event);
        onEvent?.(event, run);
        if (event.type === "turn-end") run.end();
        if (event.type === "exit") done();
      },
    });
  });
  return { events, exited, cwd, log };
};

test("makeClaudeCode spawns claude with opus/medium by default and respects overrides", async () => {
  const def = collect([{ text: "ok" }]);
  await def.exited;
  const defArgv = (JSON.parse(readFileSync(def.log, "utf8").trim()) as { argv: string[] }).argv;
  assert.equal(defArgv[defArgv.indexOf("--model") + 1], "opus");
  assert.equal(defArgv[defArgv.indexOf("--effort") + 1], "medium");

  const custom = collect([{ text: "ok" }], undefined, { model: "sonnet", effort: "low" });
  await custom.exited;
  const customArgv = (JSON.parse(readFileSync(custom.log, "utf8").trim()) as { argv: string[] }).argv;
  assert.equal(customArgv[customArgv.indexOf("--model") + 1], "sonnet");
  assert.equal(customArgv[customArgv.indexOf("--effort") + 1], "low");
});

test("a run streams events, asks permission and exits when its input ends", async () => {
  const { events, exited, cwd } = collect(
    [{ text: "Plan: three Playbooks." }, { tool: "Write", input: { file_path: "dossiers/MICB/notes/a.md" }, writeFile: { path: "dossiers/MICB/notes/a.md", content: "# a" } }],
    (event, run) => {
      if (event.type === "permission") run.decide(event.requestId, { allow: true, updatedInput: event.input });
    },
  );
  await exited;
  assert.deepEqual(
    events.map((e) => e.type),
    ["started", "text", "tool-start", "before-tool", "permission", "tool-end", "turn-end", "exit"],
  );
  assert.equal(readFileSync(join(cwd, "dossiers/MICB/notes/a.md"), "utf8"), "# a");
  assert.deepEqual(events.at(-1), { type: "exit", code: 0, stderr: "" });
});

test("a denied tool call reaches claude as a refusal", async () => {
  const { events, exited } = collect([{ tool: "Bash", input: { command: "curl x" } }], (event, run) => {
    if (event.type === "permission") run.decide(event.requestId, { allow: false, message: "The analyst declined." });
  });
  await exited;
  assert.deepEqual(events.find((e) => e.type === "tool-end"), { type: "tool-end", id: "toolu_1", ok: false, output: "The analyst declined." });
});

test("interrupt stops the current step", async () => {
  const { events, exited } = collect([{ wait: "interrupt" }], (event, run) => {
    if (event.type === "text") run.interrupt();
  });
  await exited;
  assert.equal(events.find((e) => e.type === "turn-end")?.type === "turn-end" && (events.find((e) => e.type === "turn-end") as { ok: boolean }).ok, false);
});

test("a run that crashes reports its exit code and stderr", async () => {
  const { events, exited } = collect([{ fail: "Not logged in · Please run /login" }]);
  await exited;
  assert.deepEqual(events.at(-1), { type: "exit", code: 3, stderr: "Not logged in · Please run /login" });
});
