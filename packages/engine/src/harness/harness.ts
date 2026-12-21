import type { HarnessId, HarnessState } from "@capinaut/contracts";

/**
 * What a harness run tells the Host, in the Host's words. Each adapter
 * translates its own harness's output into these.
 */
export type HarnessEvent =
  | { readonly type: "started"; readonly harnessSessionId: string; readonly model?: string }
  | { readonly type: "text"; readonly text: string }
  /** Background work (subagents, shells) still running after the main turn ended. */
  | { readonly type: "background"; readonly running: number }
  /** Fires before a tool call runs; the harness waits until this event is handled. `block` stops the call. */
  | { readonly type: "before-tool"; readonly id?: string; readonly tool?: string; readonly input?: Record<string, unknown>; readonly cwd?: string; readonly block: (reason: string) => void }
  | { readonly type: "tool-start"; readonly id: string; readonly name: string; readonly input: Record<string, unknown> }
  | { readonly type: "tool-end"; readonly id: string; readonly ok: boolean; readonly output: string }
  /** The harness asks before a tool call; the Host must answer with `decide`. */
  | {
      readonly type: "permission";
      readonly requestId: string;
      readonly tool: string;
      readonly input: Record<string, unknown>;
      readonly toolUseId?: string;
    }
  /** The harness's own usage signal: how full its window is, and whether it refused. */
  | {
      readonly type: "usage";
      readonly rejected: boolean;
      readonly resetsAt?: string;
      readonly used?: number;
      readonly windowName?: string;
    }
  | {
      readonly type: "turn-end";
      readonly ok: boolean;
      readonly error?: string;
      readonly inputTokens: number;
      readonly outputTokens: number;
      readonly costUsd?: number;
      /** True when inputTokens/outputTokens are cumulative across the whole harness session (including subagents and resumes). */
      readonly cumulativeTokens?: boolean;
      /** True when costUsd is cumulative across the whole harness session (including subagents and resumes). */
      readonly cumulativeCost?: boolean;
    }
  | { readonly type: "exit"; readonly code: number | null; readonly stderr: string };

export type PermissionAnswer =
  | { readonly allow: true; readonly updatedInput: Record<string, unknown> }
  | { readonly allow: false; readonly message: string };

export interface HarnessRun {
  readonly decide: (requestId: string, answer: PermissionAnswer) => void;
  /** A message from the analyst; the harness takes it after the current step. */
  readonly send: (text: string) => void;
  /** Stops the current step. */
  readonly interrupt: () => void;
  /** No more input: the harness exits once it has finished. */
  readonly end: () => void;
  readonly kill: () => void;
}

export interface HarnessStartOptions {
  readonly cwd: string;
  readonly prompt: string;
  /** The harness's own session id, to continue an earlier run. */
  readonly resume?: string;
  /** An MCP configuration file giving the harness the Host's Data Providers. */
  readonly mcpConfigPath?: string;
  readonly onEvent: (event: HarnessEvent) => void;
}

export interface Harness {
  readonly id: HarnessId;
  /** Installed, signed in? Asks the harness; never reads its credentials. */
  readonly state: () => Promise<HarnessState>;
  readonly start: (options: HarnessStartOptions) => HarnessRun;
}
