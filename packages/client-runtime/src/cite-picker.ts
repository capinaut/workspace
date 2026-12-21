import type { CiteCandidate } from "@capinaut/contracts";

// The cite picker (docs/ui/slice-2.md#6-the-cite-picker), in the editor and in
// the flagged banner: what each candidate says, and searching them. The Host
// ranks them by a figure; search keeps that order.

/** What a candidate says next to its title: the figures it contains ("contains 617,636"), else that it's verified. */
export const candidateNote = (candidate: Pick<CiteCandidate, "contains" | "verified">): string => {
  const { contains } = candidate;
  if (contains.length === 0) return candidate.verified ? "verified" : "";
  if (contains.length <= 3) return `contains ${contains.join(", ")}`;
  return `contains ${contains.slice(0, 2).join(", ")} and ${contains.length - 2} more`;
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
