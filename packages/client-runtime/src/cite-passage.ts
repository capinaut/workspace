import { type CitedPassage, codeAt, footnoteDefinitions, type NoteEditRefused, QUOTE_LIMIT, quoteLength, quoteOfSelection, quotePlaces } from "@capinaut/contracts";
import { definitionLine } from "./document-display.ts";
import { type CitationsError, citationsProblem, FILE_DELETED, TOO_LONG } from "./note-display.ts";

// Cite from a document (docs/ui/slice-2.md#7-cite-from-a-document): what the
// Cite this passage card says about a selection in the document viewer, and
// where Into this note puts the marker when the note isn't being edited.

/** A selection in the viewer: its text, the columns it's in, and the provider's page of each passage it touches (none for a document without pages). */
export interface ViewerSelection {
  readonly text: string;
  readonly columns: ReadonlyArray<"original" | "translation">;
  readonly pages: ReadonlyArray<number | undefined>;
  /**
   * In a document without pages, when the Host said where the shown text starts
   * (`DocumentPage.start`): that, and the shown text before the selection.
   */
  readonly shown?: { readonly from: number; readonly before: string };
}

/** A passage to cite, as the card has it: the opened source and the note come from the viewer. */
export type PassageToCite = Omit<CitedPassage, "_tag" | "path" | "citationId">;

export type PassageCard =
  | { readonly kind: "cite"; readonly passage: PassageToCite; readonly count: string }
  | { readonly kind: "refused"; readonly count: string; readonly why: string };

/** Where Into this note puts the marker: at the editor's cursor while the note is edited, else at the end of the paragraph the analyst came from. */
export const markerGoes = (editing: boolean): string =>
  editing ? "The marker goes at your cursor in the note" : "The marker goes at the end of the paragraph you came from";

/** The card for a selection: the passage to cite, or why it can't be; undefined when nothing is selected. */
export const passageCard = (selection: ViewerSelection): PassageCard | undefined => {
  const quote = quoteOfSelection(selection.text);
  if (quote === "") return undefined;
  const length = quoteLength(quote);
  const count = `${length} of ${QUOTE_LIMIT} characters`;
  const refused = (why: string): PassageCard => ({ kind: "refused", count, why });
  if (selection.columns.includes("translation")) return refused("Select in the original column: a citation quotes the document as filed, not its translation.");
  if (length > QUOTE_LIMIT) return refused(TOO_LONG);
  const pages = [...new Set(selection.pages)];
  const numbered = pages.filter((p): p is number => p !== undefined).sort((a, b) => a - b);
  // One page, or pages next to each other: a range, `page` to `page_end`.
  if (pages.length > 1 && (numbered.length < pages.length || numbered.at(-1)! - numbered[0]! !== numbered.length - 1))
    return refused("Select within one page, or pages next to each other: a citation points to a page or a range of pages.");
  if (numbered.length > 0) {
    const [page, last] = [numbered[0]!, numbered.at(-1)!];
    return { kind: "cite", passage: { quote, page, ...(last > page ? { pageEnd: last } : {}) }, count };
  }
  // No pages: which of the quote's repeats in the shown text was selected, so the Host cites that one.
  const shown = selection.shown;
  const at = shown === undefined ? {} : { shownFrom: shown.from, occurrence: quotePlaces(shown.before, quote).length };
  return { kind: "cite", passage: { quote, ...at }, count };
};

const BLANK = /^\s*$/;
const LIST_ITEM = /^\s*([-*+]|\d+[.)])\s/;
const TABLE_ROW = /^\s*\|/;
const HEADING = /^#{1,6}\s/;

/** `to`, back over the spaces before it. */
const trimmedEnd = (text: string, from: number, to: number) => {
  let end = to;
  while (end > from && /\s/.test(text[end - 1]!)) end--;
  return end;
};

/**
 * Where Into this note puts the marker when the note isn't being edited: at
 * the end of the paragraph (list item, or table cell) of the mark at `at`, the
 * one the analyst opened the viewer from. From no mark, the end of the note's
 * last paragraph before its sources.
 */
export const markerPlace = (text: string, at: number | undefined): number => {
  const lines: Array<{ from: number; to: number; text: string }> = [];
  for (let from = 0; from <= text.length; ) {
    const end = text.indexOf("\n", from);
    const to = end < 0 ? text.length : end;
    lines.push({ from, to: text[to - 1] === "\r" ? to - 1 : to, text: text.slice(from, text[to - 1] === "\r" ? to - 1 : to) });
    if (end < 0) break;
    from = end + 1;
  }

  if (at === undefined) {
    const inCode = codeAt(text);
    const firstSource = footnoteDefinitions(text).find((d) => !inCode(d.from))?.from ?? text.length;
    return trimmedEnd(text, 0, firstSource);
  }

  const index = Math.max(0, lines.findIndex((l) => l.from <= at && at <= l.to));
  const line = lines[index]!;
  if (TABLE_ROW.test(line.text)) {
    const pipe = text.indexOf("|", at);
    return trimmedEnd(text, line.from, pipe < 0 || pipe > line.to ? line.to : pipe);
  }
  if (LIST_ITEM.test(line.text)) return trimmedEnd(text, line.from, line.to);
  let last = index;
  while (true) {
    const next = lines[last + 1];
    if (next === undefined || BLANK.test(next.text) || LIST_ITEM.test(next.text) || TABLE_ROW.test(next.text) || HEADING.test(next.text) || definitionLine.test(next.text)) break;
    last++;
  }
  return trimmedEnd(text, line.from, lines[last]!.to);
};

/** Why the marker didn't go in, once the passage's source was added to the note. */
export const markerProblem = (error: Pick<NoteEditRefused, "_tag" | "reason"> | CitationsError): string => {
  if (error._tag === "NoteEditRefused") return error.reason === "removed" ? FILE_DELETED : markerProblem({ _tag: "Defect" });
  return `The source is in the note. ${citationsProblem(error, "put its marker in")}`;
};
