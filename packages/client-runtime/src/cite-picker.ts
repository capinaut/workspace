import type { AddCitationRefused, CiteCandidate } from "@capinaut/contracts";
import { type CitationsError, citationsProblem, FILE_DELETED, NOT_EDITABLE, PICK_NOT_RECORDED, TOO_LONG } from "./note-display.ts";

// The cite picker (docs/ui/slice-2.md#6-the-cite-picker), in the editor and in
// the flagged banner: what each candidate says, and searching them. The Host
// ranks them by a figure; search keeps that order.

/** Figures in a line: three, or two and how many more. */
const listed = (figures: ReadonlyArray<string>) =>
  figures.length <= 3 ? figures.join(", ") : `${figures.slice(0, 2).join(", ")} and ${figures.length - 2} more`;

/** What a candidate says next to its title: the figures it contains ("contains 617,636"), else that it's verified. */
export const candidateNote = (candidate: Pick<CiteCandidate, "contains" | "verified">): string => {
  const { contains } = candidate;
  if (contains.length === 0) return candidate.verified ? "verified" : "";
  return `contains ${listed(contains)}`;
};

/** Over the candidates: the figures they're ranked by; none when there's no figure. */
export const rankedBy = (figures: ReadonlyArray<string>): string | undefined => {
  if (figures.length === 0) return undefined;
  const one = figures.length === 1;
  return `Ranked by ${one ? "the figure" : "the figures"} ${listed(figures)}: those containing ${one ? "it" : "them"} first, then the rest, verified first.`;
};

/** Why the picker couldn't list the candidates. */
export const candidatesProblem = (error: CitationsError): string => citationsProblem(error, "list the sources");

/** Why a citation wasn't added: a picked source's in the editor, or a passage's from the Cite this passage card. */
export const addCitationProblem = (error: Pick<AddCitationRefused, "_tag" | "reason"> | CitationsError): string => {
  if (error._tag !== "AddCitationRefused") return citationsProblem(error, "add the citation");
  switch (error.reason) {
    case "notRecorded":
      return PICK_NOT_RECORDED;
    case "removed":
      return FILE_DELETED;
    case "notEditable":
      return NOT_EDITABLE;
    case "tooLong":
      return TOO_LONG;
    case "notInDocument":
      return "The passage isn’t in the document where it was selected. Select it again in the original column.";
    case "unreachable":
      return "Couldn’t reach the provider to find the passage. Try again.";
    case "repeated":
      return "The passage is in the document more than once, and the Host can’t tell which you selected. Select a longer passage.";
  }
};

/** The candidates whose title or detail has every word of the query, in the Host's order. */
export const searchCandidates = <C extends Pick<CiteCandidate, "title" | "detail">>(candidates: ReadonlyArray<C>, query: string): Array<C> => {
  const words = query.toLowerCase().split(/\s+/).filter((w) => w !== "");
  if (words.length === 0) return [...candidates];
  return candidates.filter((c) => {
    const text = `${c.title} ${c.detail}`.toLowerCase();
    return words.every((w) => text.includes(w));
  });
};

/**
 * The text before `offset` in its sentence, after any citation already there:
 * the editor's figure is the last one in it. A sentence the cursor ends
 * (`617,636. [^`) is still its own; a decimal point ends none.
 */
export const sentenceBefore = (text: string, offset: number): string => {
  const line = text.slice(text.lastIndexOf("\n", offset - 1) + 1, offset);
  const ending = line.replace(/[.!?]?\s*$/, "");
  let start = 0;
  for (const m of ending.matchAll(/\[\^[^\]\s]+\]|[.!?](?=\s)/g)) start = m.index + m[0].length;
  return line.slice(start);
};

/** `[^` is right before the cursor at `offset`, and isn't the start of a marker already written: the editor opens the picker. */
export const citeOpenerBefore = (text: string, offset: number): boolean =>
  offset >= 2 && text.slice(offset - 2, offset) === "[^" && !/^[A-Za-z0-9][A-Za-z0-9_-]*\]/.test(text.slice(offset));
