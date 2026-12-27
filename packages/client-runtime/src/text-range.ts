/**
 * Ranges of a note's text in URLs: a selection Navigate to source or a Side
 * question was opened from rides in the note's query as `120-348`.
 */
import type { TextRange } from "@capinaut/contracts";

export type { TextRange };

/** A range as a URL parameter: `120-348`. */
export const rangeParam = ({ from, to }: TextRange): string => `${from}-${to}`;

/** The range a URL parameter names; undefined when it names none, or an empty one. */
export const parseRange = (value: string | null): TextRange | undefined => {
  const range = /^(\d+)-(\d+)$/.exec(value ?? "");
  if (range === null) return undefined;
  const [from, to] = [Number(range[1]), Number(range[2])];
  return from < to ? { from, to } : undefined;
};
