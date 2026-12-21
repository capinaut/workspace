import { isAbsolute, relative, resolve, sep } from "node:path";

// What a harness tool call needs from the analyst. The analyst is asked only
// about the research (the harness's questions); tool calls run without
// asking, including shell and web (the analyst's choice on 2026-12-08).
// Two limits hold without asking anyone: files only the analyst writes are
// refused, and private Field Notes are never read.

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
const SUBAGENTS = new Set(["Agent", "Task"]);
/** The harness's way of asking the analyst a question. */
const QUESTIONS = new Set(["AskUserQuestion"]);

/** Analyst-only parts of a Dossier (format v0 §2). */
const ANALYST_ONLY = [/^thesis\.md$/, /^history\//, /^decisions\//, /^field-notes\//];
const PRIVATE_FIELD_NOTES = /^dossiers\/[^/]+\/field-notes\/private(\/|$)/;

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

export const decidePermission = (
  call: { readonly tool: string; readonly input: Record<string, unknown> },
  context: PolicyContext,
): PermissionDecision => {
  const { tool, input } = call;
  if (QUESTIONS.has(tool)) return { kind: "ask" };

  if (SUBAGENTS.has(tool) && typeof input["subagent_type"] === "string" && input["subagent_type"].trim().toLowerCase() === "fork") {
    return {
      kind: "deny",
      message: `Do not fork the parent transcript for subagents; launch a fresh general-purpose subagent that reads dossiers/${context.dossierId}/.scratch/ instead.`,
    };
  }

  if (READS.has(tool)) {
    const rel = inside(context.researchFolder, pathOf(input) ?? ".");
    if (rel !== undefined && PRIVATE_FIELD_NOTES.test(rel)) {
      return { kind: "deny", message: "Private Field Notes are never sent to the agent." };
    }
    return allow;
  }

  if (WRITES.has(tool)) {
    const path = pathOf(input);
    const rel = path === undefined ? undefined : inside(context.researchFolder, path);
    // Outside the research folder: the harness's own scratch files.
    if (rel === undefined) return allow;
    const prefix = `dossiers/${context.dossierId}/`;
    if (!rel.startsWith(prefix)) {
      return { kind: "deny", message: `Write only inside ${prefix}. The rest of the research folder belongs to the analyst.` };
    }
    const inDossier = rel.slice(prefix.length);
    if (ANALYST_ONLY.some((pattern) => pattern.test(inDossier))) {
      return { kind: "deny", message: `Only the analyst writes ${inDossier}. Write a proposal in proposals/ instead.` };
    }
    return allow;
  }

  return allow;
};
