import { textLines } from "./note-text.ts";

/**
 * How a calc file reads (harness pack FORMAT.md §5), for the Host and every
 * Client: inputs are `| id | input | value | unit | period | source |`,
 * calculations `| id | what | formula | result | unit | exact |`.
 */

/** A row of a calc file's Inputs or Calculations table. */
export interface CalcFileRow {
  /** `i3`, `c12`, `c4b`. */
  readonly id: string;
  readonly kind: "input" | "calc";
  /** Each cell, trimmed. */
  readonly cells: ReadonlyArray<string>;
  /** Where each trimmed cell is in the file's text. */
  readonly spans: ReadonlyArray<readonly [number, number]>;
}

const ROW_ID = /^[ic]\d+[a-z]?$/;

/** The rows of a calc file's Inputs and Calculations tables, in file order. */
export const calcRows = (text: string): Array<CalcFileRow> => {
  const rows: Array<CalcFileRow> = [];
  let section: "input" | "calc" | undefined;
  for (const line of textLines(text)) {
    if (/^##\s+inputs/i.test(line.text)) section = "input";
    else if (/^##\s+calculations/i.test(line.text)) section = "calc";
    else if (/^##\s/.test(line.text)) section = undefined;
    if (section === undefined || !/^\s*\|/.test(line.text)) continue;
    const pipes = [...line.text.matchAll(/\|/g)].map((m) => m.index);
    const bounds = pipes.map((p, i) => [p + 1, pipes[i + 1] ?? line.text.length] as const);
    // The text after the last pipe is a cell only when it has any.
    if (line.text.slice(pipes.at(-1)! + 1).trim() === "") bounds.pop();
    const cells: Array<string> = [];
    const spans: Array<readonly [number, number]> = [];
    for (const [from, to] of bounds) {
      const raw = line.text.slice(from, to);
      const lead = raw.length - raw.trimStart().length;
      cells.push(raw.trim());
      spans.push([line.start + from + lead, line.start + from + lead + raw.trim().length]);
    }
    if (ROW_ID.test(cells[0] ?? "")) rows.push({ id: cells[0]!, kind: section, cells, spans });
  }
  return rows;
};

/** The rows a calculation's formula names, e.g. `i11 / i6 - 1` → `i11`, `i6`. */
export const formulaRefs = (formula: string): Array<string> => formula.match(/\b[ic]\d+[a-z]?\b/g) ?? [];

/** These rows and every calculation resting on one of them, directly or through other calculations. */
export const restingOn = (rows: ReadonlyArray<CalcFileRow>, ids: Iterable<string>): Set<string> => {
  const hit = new Set(ids);
  const calcs = rows.filter((r) => r.kind === "calc");
  for (let grew = true; grew; ) {
    grew = false;
    for (const row of calcs)
      if (!hit.has(row.id) && formulaRefs(row.cells[2] ?? "").some((r) => hit.has(r))) {
        hit.add(row.id);
        grew = true;
      }
  }
  return hit;
};
