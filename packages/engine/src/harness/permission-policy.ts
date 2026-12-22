import { readlinkSync, realpathSync } from "node:fs";
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { writesIn } from "./shell-writes.ts";

// What a harness tool call needs from the analyst. The analyst is asked only
// about the research (the harness's questions); tool calls run without
// asking, including shell and web (the analyst's choice on 2026-12-08).
// Two limits hold without asking anyone: files only the analyst writes are
// refused, and private Field Notes are never read. The analyst's own notes
// (the top-level `notes/`) are refused to the shell too, where its command
// plainly writes there (shell-writes.ts). What gets past that is put right
// by the guard on what reaches the disk (research-files.ts).

export interface PolicyContext {
  readonly researchFolder: string;
  readonly dossierId: string;
  /** The MCP server name the Host gives its gateway, e.g. `capinaut`. */
  readonly dataProviderServer: string;
  /** Where the harness's shell is, when it says; else the research folder, where sessions start. */
  readonly cwd?: string | undefined;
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

/** What a link names; undefined for anything else. */
const linkAt = (path: string): string | undefined => {
  try {
    return readlinkSync(path);
  } catch {
    return undefined;
  }
};

/** Where a path really is, its links followed as far as it exists: one to a file not there yet too, which writing to it makes. */
const real = (path: string, links = 40): string => {
  try {
    return realpathSync(path);
  } catch {
    const parent = dirname(path);
    if (parent === path) return path;
    const target = links > 0 ? linkAt(path) : undefined;
    if (target !== undefined) return real(resolve(real(parent), target), links - 1);
    return join(real(parent, links), basename(path));
  }
};

/** A shell pattern (`*`, `?`, `[a-z]`, `{a,b}`) as a regular expression. */
const wildcard = (pattern: string): RegExp => {
  const source = pattern
    .replace(/[.+^$()|\\]/g, "\\$&")
    .replace(/\*+/g, "[^/]*")
    .replace(/\?/g, "[^/]")
    .replace(/\{([^{}]*)\}/g, (_, options: string) => `(?:${options.split(",").join("|")})`);
  try {
    return new RegExp(`^${source}$`);
  } catch {
    // Not a pattern after all: the name as it is.
    return new RegExp(`^${pattern.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`);
  }
};

/** Whether a shell command would write in the analyst's own notes. */
const writesAnalystNotes = (command: string, { researchFolder, cwd }: PolicyContext): boolean => {
  const notes = [...new Set([join(researchFolder, "notes"), join(real(researchFolder), "notes"), real(join(researchFolder, "notes"))])];
  const within = (folder: string, path: string) => inside(folder, path) !== undefined;
  return writesIn(
    {
      holds: (path) => notes.some((folder) => within(folder, path) || within(folder, real(path))),
      under: (path) => notes.some((folder) => within(path, folder)),
      // As many of its parts as the folder has: `./*`, `not*/x.md`.
      matches: (path) => notes.some((folder) => wildcard(path.split(sep).slice(0, folder.split(sep).length).join(sep)).test(folder)),
    },
    command,
    cwd ?? researchFolder,
  );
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
    const { researchFolder } = context;
    const lexical = path === undefined ? undefined : inside(researchFolder, path);
    // A link there can lead to the analyst's files: where it really goes counts too.
    const followed = path === undefined ? undefined : inside(real(researchFolder), real(resolve(researchFolder, path)));
    const prefix = `dossiers/${context.dossierId}/`;
    for (const rel of new Set([lexical, followed])) {
      // Outside the research folder: the harness's own scratch files.
      if (rel === undefined) continue;
      if (!rel.startsWith(prefix)) {
        return { kind: "deny", message: `Write only inside ${prefix}. The rest of the research folder belongs to the analyst.` };
      }
      const inDossier = rel.slice(prefix.length);
      if (ANALYST_ONLY.some((pattern) => pattern.test(inDossier))) {
        return { kind: "deny", message: `Only the analyst writes ${inDossier}. Write a proposal in proposals/ instead.` };
      }
    }
    return allow;
  }

  if (tool === "Bash" && typeof input["command"] === "string" && writesAnalystNotes(input["command"], context)) {
    return { kind: "deny", message: "Only the analyst writes notes/ at the top of the research folder. Read it with Read or Grep; write in this Dossier's folder instead." };
  }

  return allow;
};
