import { existsSync, readdirSync } from "node:fs";
import { join, resolve, sep } from "node:path";
import { ANALYST_NOTES, placeOf, type SessionKind } from "@capinaut/contracts";
import { DATA_PROVIDER_TOOLS } from "@capinaut/gateway";
import { FIELD_NOTE_FOLDERS, inFieldNotes } from "../field-notes.ts";
import { isAnalystOnly, mayWrite } from "../session-kinds.ts";
import { draftFiles, type HiddenFiles, hostFiles, inside, keptByGlobs, privateFieldNotes, real, wildcard } from "./hidden-files.ts";
import { type Reach, readsIn } from "./shell-reads.ts";
import { writesIn } from "./shell-writes.ts";

// What a harness tool call needs from the analyst. The analyst is asked only
// about the research (the harness's questions); tool calls run without
// asking, including shell and web (the analyst's choice on 2026-12-08).
// Two limits hold without asking anyone: files a session of this kind may not
// write (session-kinds.ts) are refused, and private Field Notes are never read.
// The shell is refused those files and the analyst's own notes (the top-level
// `notes/` and `mandates/`, and every Field Note) too, where its command plainly writes there
// (shell-writes.ts). What gets past that is
// put right by the guard on what reaches the disk (research-files.ts).
//
// Nothing puts a read right afterwards, so reading a private Field Note is
// refused by every way a call can be told to: by its path, however it's
// written or linked to; by a search or a copy of a folder it's in, while there
// is one there; and by a shell command whose reads can't be told from its text
// (shell-reads.ts). The Host's own files hold every note's text, so they're
// refused by name and by a search too. It isn't a sandbox: what's still open is
// in docs/ui/slice-2.md ("Chosen while building slice 2").

export interface PolicyContext {
  readonly researchFolder: string;
  readonly dossierId: string;
  /** The MCP server name the Host gives its gateway, e.g. `capinaut`. */
  readonly dataProviderServer: string;
  /** Where the harness's shell is, when it says; else the research folder, where sessions start. */
  readonly cwd?: string | undefined;
  /** Where the Host keeps its own files. */
  readonly dataDir?: string | undefined;
  /** What the session is for: says what it may write. A Side question only reads, through the Data Provider tools and the file tools that read. */
  readonly kind: SessionKind["_tag"];
  /** Proposals it wrote that the analyst has, from the Dossier's folder: a new version goes in a file of its own. */
  readonly keep?: ReadonlyArray<string>;
  /** It drafts from the evidence: it doesn't look at the analyst's draft. */
  readonly noDrafts?: boolean;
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

const pathOf = (input: Record<string, unknown>) => {
  for (const key of ["file_path", "notebook_path", "path"]) {
    const value = input[key];
    if (typeof value === "string" && value !== "") return value;
  }
  return undefined;
};

/** Whether a shell command would write in the analyst's own notes, a Dossier's Field Notes, or what this session may not write in its own Dossier. */
const writesRefused = (command: string, { researchFolder, dossierId, kind, cwd, keep = [] }: PolicyContext): boolean => {
  const roots = [...new Set([researchFolder, real(researchFolder)])];
  const dossiers = existsSync(join(researchFolder, "dossiers")) ? readdirSync(join(researchFolder, "dossiers")) : [];
  const fieldNotes = dossiers.map((id) => `dossiers/${id}/${FIELD_NOTE_FOLDERS[0]}`).filter((folder) => existsSync(join(researchFolder, folder)));
  const own = existsSync(join(researchFolder, "dossiers", dossierId)) ? readdirSync(join(researchFolder, "dossiers", dossierId)) : [];
  const refused = [...own.filter((name) => !mayWrite(kind, name)), ...keep].map((name) => `dossiers/${dossierId}/${name}`);
  const notes = [...new Set(["notes", "mandates", ...fieldNotes, ...refused].flatMap((folder) => [...roots.map((root) => join(root, folder)), real(join(researchFolder, folder))]))];
  const within = (folder: string, path: string) => inside(folder, path) !== undefined;
  // Also where there's no folder of them yet.
  const isRefused = (path: string) =>
    roots.some((root) => {
      const rel = inside(root, path) ?? "";
      const at = placeOf(rel);
      return inFieldNotes(rel) || (at.dossierId !== ANALYST_NOTES && at.dossierId === dossierId && (!mayWrite(kind, at.path) || keep.includes(at.path)));
    });
  return writesIn(
    {
      holds: (path) => [path, real(path)].some((p) => isRefused(p) || notes.some((folder) => within(folder, p))),
      under: (path) => notes.some((folder) => within(path, folder)),
      // As many of its parts as the folder has: `./*`, `not*/x.md`.
      matches: (path) => notes.some((folder) => wildcard(path.split(sep).slice(0, folder.split(sep).length).join(sep)).test(folder)),
    },
    command,
    cwd ?? researchFolder,
  );
};

const allow: PermissionDecision = { kind: "allow" };

/**
 * The shell command a tool is given: `Bash`'s, `Monitor`'s, or another's by the same name. Undefined for
 * those whose `command` is a skill's name, and for tools that take none.
 */
export const shellCommandOf = (tool: string, input: Record<string, unknown>): string | undefined =>
  NOT_SHELLS.has(tool) || typeof input["command"] !== "string" ? undefined : input["command"];
const NOT_SHELLS = new Set([...READS, ...WRITES, ...SUBAGENTS, ...QUESTIONS, "Skill", "SlashCommand"]);

/** A path as a tool takes it: from where the harness is, `~` the home folder. */
const pathFrom = (from: string, path: string) => resolve(from, path.replace(/^~(?=\/|$)/, process.env["HOME"] ?? "~"));

/** How a tool call reaches the hidden files; undefined when it doesn't, as far as it tells. `sure`: a shell command must be told not to. */
const reachOf = (hidden: HiddenFiles, tool: string, input: Record<string, unknown>, from: string, sure = false): Reach | undefined => {
  const command = shellCommandOf(tool, input);
  if (command !== undefined) return readsIn(hidden, command, from, sure);
  const given = pathOf(input);
  const path = pathFrom(from, given ?? ".");
  if (!READS.has(tool)) return given !== undefined && hidden.holds(path) ? { by: "name" } : undefined;
  if (hidden.holds(path)) return { by: "name" };
  if (tool === "Glob") {
    const pattern = typeof input["pattern"] === "string" ? pathFrom(path, input["pattern"]) : join(path, "**");
    return hidden.holds(pattern) ? { by: "name" } : hidden.matches(pattern) ? { by: "search", lists: true } : undefined;
  }
  if (tool === "LS") return hidden.under(path) ? { by: "search", lists: true } : undefined;
  if (tool !== "Grep") return undefined;
  const globs = typeof input["glob"] === "string" ? input["glob"].split(/\s+|,(?![^{]*\})/).filter((glob) => glob !== "") : [];
  return hidden.under(path, { keeps: (file) => keptByGlobs(globs, file) }) ? { by: "search", lists: false } : undefined;
};

/** Refuses a call that would read what a session never does: private Field Notes, and the Host's own files. */
const readRefused = (tool: string, input: Record<string, unknown>, { researchFolder, dossierId, dataDir, cwd, noDrafts }: PolicyContext): string | undefined => {
  const from = cwd ?? researchFolder;
  const hidden = privateFieldNotes(researchFolder);
  const notes = reachOf(hidden, tool, input, from, hidden.files.length > 0);
  const own = `dossiers/${dossierId}`;
  if (notes?.by === "name") return "Private Field Notes are never sent to the agent.";
  if (notes?.by === "unclear") {
    return (
      `There are private Field Notes here, never sent to the agent, and what this command would read can't be told from its text: ${notes.why}. ` +
      `Name the files or folders in the command itself, such as cat ${own}/notes/<file>.md, rg <words> ${own}/notes ${own}/calcs, or for f in ${own}/notes/*.md; ` +
      `in code, open('${own}/calcs/<file>.md') or a file given as an argument; with git, the paths after --. The Read and Grep tools take a path each.`
    );
  }
  if (notes !== undefined) {
    return (
      `There are private Field Notes in what this would search or copy, and they're never sent to the agent. Name the folders you need instead, ` +
      `such as ${own}/notes, ${own}/calcs and notes, or ${own}/field-notes/*.md; with Grep or rg, the glob !**/private/** leaves them out.`
    );
  }
  const host = dataDir === undefined ? undefined : reachOf(hostFiles(dataDir, researchFolder), tool, input, from);
  // A list of their names says nothing.
  if (host?.by === "name" || (host?.by === "search" && !host.lists)) return "The Host's own files aren't for sessions. Name the folders you need instead.";
  const drafts = noDrafts ? reachOf(draftFiles(researchFolder, dossierId), tool, input, from) : undefined;
  if (drafts?.by === "name" || (drafts?.by === "search" && !drafts.lists)) return `The analyst asked for a view formed from the evidence, so this session doesn't read ${own}/drafts/. Name the folders you need instead, such as ${own}/notes and ${own}/calcs.`;
  return undefined;
};

/** A subagent that would fork the parent transcript, rather than start fresh. */
const forks = (tool: string, input: Record<string, unknown>) =>
  SUBAGENTS.has(tool) && typeof input["subagent_type"] === "string" && input["subagent_type"].trim().toLowerCase() === "fork";

/** The harness's own bookkeeping, which writes nothing of the analyst's: its plan, and loading a tool's definition. */
const HARNESS_OWN = new Set(["TodoWrite", "ToolSearch"]);

const READ_ONLY =
  "A Side question is read-only: it writes nothing, in the Dossier or anywhere else, and runs no shell or web tools. " +
  "Read files with Read, Grep and Glob, use the Data Provider tools, and give the answer in your reply.";

/**
 * A Side question's policy (docs/ui/notes-and-citations.md#ask-a-side-question): an allow-list, so a
 * tool that could write is refused even when it isn't known here. A subagent's calls come here too.
 */
const decideReadOnly = (tool: string, input: Record<string, unknown>, context: PolicyContext): PermissionDecision => {
  const dataProvider = tool.startsWith(`mcp__${context.dataProviderServer}__`) && DATA_PROVIDER_TOOLS.includes(tool.slice(`mcp__${context.dataProviderServer}__`.length));
  if (dataProvider || HARNESS_OWN.has(tool)) return allow;
  if (SUBAGENTS.has(tool)) return forks(tool, input) ? { kind: "deny", message: READ_ONLY } : allow;
  if (!READS.has(tool)) return { kind: "deny", message: READ_ONLY };
  const message = readRefused(tool, input, context);
  return message === undefined ? allow : { kind: "deny", message };
};

/** What a session that ends in a proposal is told when it writes elsewhere. */
const writesOnly = (dossier: string) => `It writes only ${dossier}proposals/, ${dossier}calcs/ and, for scratch files, ${dossier}.scratch/.`;

const NEW_VERSION = "Write the new version to the file you were given for it.";

/** A session that ends in a proposal doesn't wait for the analyst (docs/ui/sessions.md). */
const FINISH_FIRST =
  "Don't stop to ask the analyst. Finish the proposal on your own assumption, and put the question in it: what you assumed, and whether another answer could change the verdict.";

export const decidePermission = (
  call: { readonly tool: string; readonly input: Record<string, unknown> },
  context: PolicyContext,
): PermissionDecision => {
  const { tool, input } = call;
  if (QUESTIONS.has(tool)) return context.kind === "ThesisDraft" || context.kind === "DecisionProposal" ? { kind: "deny", message: FINISH_FIRST } : { kind: "ask" };
  if (context.kind === "SideQuestion") return decideReadOnly(tool, input, context);

  if (forks(tool, input)) {
    return {
      kind: "deny",
      message: `Do not fork the parent transcript for subagents; launch a fresh general-purpose subagent that reads dossiers/${context.dossierId}/.scratch/ instead.`,
    };
  }

  if (!WRITES.has(tool) && !SUBAGENTS.has(tool)) {
    const message = readRefused(tool, input, context);
    if (message !== undefined) return { kind: "deny", message };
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
      if (isAnalystOnly(inDossier)) {
        return { kind: "deny", message: `Only the analyst writes ${inDossier}. Write a proposal in proposals/ instead.` };
      }
      if (context.keep?.includes(inDossier)) return { kind: "deny", message: `The analyst has ${inDossier} already, so it stays as it is. ${NEW_VERSION}` };
      if (!mayWrite(context.kind, inDossier)) return { kind: "deny", message: `This session may not write ${inDossier}. ${writesOnly(prefix)}` };
    }
    return allow;
  }

  const command = shellCommandOf(tool, input);
  if (command !== undefined && writesRefused(command, context)) {
    return {
      kind: "deny",
      message:
        context.kind === "Method"
          ? "Only the analyst writes notes/ and mandates/ at the top of the research folder, and a Dossier's field-notes/, thesis files, drafts/, history/ and decisions/. Read them with Read or Grep; write in this Dossier's notes/, calcs/ or proposals/ instead."
          : `This session may not write there. ${writesOnly(`dossiers/${context.dossierId}/`)} ${context.keep?.length ? `It doesn't change a proposal the analyst has. ${NEW_VERSION} ` : ""}Read the rest with Read or Grep.`,
    };
  }

  return allow;
};
