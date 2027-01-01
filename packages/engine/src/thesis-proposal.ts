import { readThesis } from "./thesis-file.ts";
import { readFrontMatter, stringField } from "./front-matter.ts";

// A Thesis proposal as the Host takes one (Harness Pack FORMAT.md §3.2): which
// files are open ones, and what's wrong with one a session has just written.

/** Whether a file is a Thesis proposal the analyst hasn't accepted or dismissed. */
export const isOpenProposal = (text: string): boolean => {
  const fields = readFrontMatter(text);
  return stringField(fields, "kind") === "thesis-proposal" && stringField(fields, "status") === "proposed";
};

/** What keeps a session's proposal from being shown, in plain words; nothing when it's whole. `text`: its file's, none when there's no file. */
export const proposalProblems = (text: string | undefined, mandatePath: string): ReadonlyArray<string> => {
  if (text === undefined) return ["The agent wrote no proposal."];
  const fields = readThesis(text);
  if (fields === undefined) return ["Its fields can’t be read: the file doesn’t start with front matter that says “kind: thesis-proposal”."];
  const status = stringField(readFrontMatter(text), "status");
  return [
    ...(fields.kind === "thesis-proposal" ? [] : [`Its kind is “${fields.kind}”, not “thesis-proposal”.`]),
    ...(status === "proposed" ? [] : [status === undefined ? "It has no status (proposed)." : `Its status is “${status}”, not “proposed”.`]),
    ...(fields.mandatePath === undefined || fields.mandatePath === mandatePath ? [] : [`It’s for the Mandate ${fields.mandatePath}, not ${mandatePath}.`]),
    ...fields.problems.map((p) => p.message),
  ];
};

/** Whether a proposal says the analyst accepted or dismissed it. */
export const isSettledProposal = (text: string): boolean => ["accepted", "dismissed"].includes(stringField(readFrontMatter(text), "status") ?? "");
