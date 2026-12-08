import { isAbsolute, relative, resolve, sep } from "node:path";

// Which harness tool calls run without asking (sessions.md, Steering):
// Data Provider tools and writes inside that company's Dossier run; shell,
// web and files outside the Dossier ask the analyst, through the same card as
// a question. Files only the analyst writes are refused outright.

export interface PolicyContext {
  readonly researchFolder: string;
  readonly dossierId: string;
  /** The MCP server name the Host gives its gateway, e.g. `capinaut`. */
  readonly dataProviderServer: string;
}

export type PermissionDecision =
  | { readonly kind: "allow" }
  | { readonly kind: "deny"; readonly message: string }
  | { readonly kind: "ask" };

const READS = new Set(["Read", "Glob", "Grep", "LS", "NotebookRead"]);
const WRITES = new Set(["Write", "Edit", "MultiEdit", "NotebookEdit"]);
/** The harness's own bookkeeping: no side effects outside the session. */
const BOOKKEEPING = new Set(["TodoWrite", "Task", "Agent", "ToolSearch"]);

/** Analyst-only parts of a Dossier (format v0 §2). */
const ANALYST_ONLY = [/^thesis\.md$/, /^history\//, /^decisions\//, /^field-notes\//];

const pathOf = (input: Record<string, unknown>) => {
  for (const key of ["file_path", "notebook_path", "path"]) {
    const value = input[key];
    if (typeof value === "string" && value !== "") return value;
  }
  return undefined;
};

/** The path relative to `root`, with `/` separators, or undefined when it's outside. */
const inside = (root: string, path: string) => {
  const rel = relative(root, resolve(root, path));
  if (rel === "") return "";
  if (rel.startsWith("..") || isAbsolute(rel)) return undefined;
  return rel.split(sep).join("/");
};

const allow: PermissionDecision = { kind: "allow" };
const ask: PermissionDecision = { kind: "ask" };

export const decidePermission = (
  call: { readonly tool: string; readonly input: Record<string, unknown> },
  context: PolicyContext,
): PermissionDecision => {
  const { tool, input } = call;
  if (tool.startsWith(`mcp__${context.dataProviderServer}__`)) return allow;
  if (BOOKKEEPING.has(tool)) return allow;

  if (READS.has(tool)) {
    const rel = inside(context.researchFolder, pathOf(input) ?? ".");
    if (rel === undefined) return ask;
    if (/^dossiers\/[^/]+\/field-notes\/private(\/|$)/.test(rel)) {
      return { kind: "deny", message: "Private Field Notes are never sent to the agent." };
    }
    return allow;
  }

  if (WRITES.has(tool)) {
    const path = pathOf(input);
    const rel = path === undefined ? undefined : inside(context.researchFolder, path);
    const prefix = `dossiers/${context.dossierId}/`;
    if (rel === undefined || !rel.startsWith(prefix)) return ask;
    const inDossier = rel.slice(prefix.length);
    if (ANALYST_ONLY.some((pattern) => pattern.test(inDossier))) {
      return { kind: "deny", message: `Only the analyst writes ${inDossier}. Write a proposal in proposals/ instead.` };
    }
    return allow;
  }

  return ask;
};
