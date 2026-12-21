import { type CitedPassage, codeAt, footnoteDefinitions, type NoteEditRefused, QUOTE_LIMIT, quoteLength, quoteOfSelection, quotePlaces } from "@capinaut/contracts";
import { definitionLine, type MarkInText, openedIndex } from "./document-display.ts";
import { bodyStartOf, editorRanges } from "./note-editing.ts";
import { type CitationsError, citationsProblem, FILE_DELETED, TOO_LONG } from "./note-display.ts";

// Cite from a document (docs/ui/slice-2.md#7-cite-from-a-document): what the
// Cite this passage card says about a selection in the document viewer, and
// where Into this note puts the marker when the note isn't being edited.

/** What a selection holds of one column of the viewer: a page's original or its translation. */
export interface SelectedColumn {
  readonly column: "original" | "translation";
  /** The provider's page; undefined in a document without pages. */
  readonly page: number | undefined;
  /** The last page of pages read without page marks (`DocumentPage.pageEnd`): the column's text is on `page` to it. */
  readonly pageEnd?: number;
  /** The text selected in the column, a line for each of its paragraphs and table cells. */
  readonly text: string;
  /**
   * In a document without pages: where the column's text starts, when the
   * Host said (`DocumentPage.start`), else where it was read (`DocumentPage.at`);
   * and its text before the selection.
   */
  readonly shown?: ({ readonly from: number } | { readonly at: Readonly<Record<string, string | number>> }) & { readonly before: string };
}

/** A selection in the viewer: the columns it runs through, in the document's order. */
export interface ViewerSelection {
  readonly columns: ReadonlyArray<SelectedColumn>;
}

/** A passage to cite, as the card has it: the opened source and the note come from the viewer. */
export type PassageToCite = Omit<CitedPassage, "_tag" | "path" | "citationId">;

export type PassageCard =
  | { readonly kind: "cite"; readonly passage: PassageToCite; readonly count: string }
  | { readonly kind: "refused"; readonly count: string; readonly why: string };

/**
 * Where Into this note puts the marker: at the editor's cursor while the note
 * is edited, else at the end of the paragraph the analyst came from; with no
 * mark to go by (`fromMark` false), at the end of the note.
 */
export const markerGoes = (editing: boolean, fromMark = true): string =>
  editing
    ? "The marker goes at your cursor in the note"
    : fromMark
      ? "The marker goes at the end of the paragraph you came from"
      : "The marker goes at the end of the note, before its sources";

/**
 * The mark Into this note goes by: the opened one, by its key (none: the
 * footnote's first). A key no mark has now (its sentence was reworded since)
 * is the footnote's only mark, if it has one; else none.
 */
export const markCitedFrom = (order: ReadonlyArray<MarkInText>, citationId: string, key: string | undefined): MarkInText | undefined => {
  const opened = order[openedIndex(order, citationId, key)];
  if (opened !== undefined) return opened;
  const own = order.filter((m) => m.citation.id === citationId);
  return own.length === 1 ? own[0] : undefined;
};

/**
 * The card for a selection: the passage to cite, or why it can't be;
 * undefined when nothing is selected. A column the selection only touches
 * counts for nothing; side by side, a translation between two originals is
 * passed over, but one the selection starts or ends in isn't the document.
 */
export const passageCard = (selection: ViewerSelection): PassageCard | undefined => {
  const held = selection.columns.filter((c) => /\S/.test(c.text));
  if (held.length === 0) return undefined;
  const inTranslation = held[0]!.column === "translation" || held.at(-1)!.column === "translation";
  const columns = inTranslation ? held : held.filter((c) => c.column === "original");
  const quote = quoteOfSelection(columns.map((c) => c.text).join("\n"));
  const length = quoteLength(quote);
  const count = `${length} of ${QUOTE_LIMIT} characters`;
  const refused = (why: string): PassageCard => ({ kind: "refused", count, why });
  if (inTranslation) return refused("Select in the original column: a citation quotes the document as filed, not its translation.");
  if (length > QUOTE_LIMIT) return refused(TOO_LONG);
  // A column read over pages without their marks is on any of them.
  const pages = [...new Set(columns.flatMap((c) => (c.page !== undefined && c.pageEnd !== undefined ? Array.from({ length: c.pageEnd - c.page + 1 }, (_, i) => c.page! + i) : [c.page])))];
  const numbered = pages.filter((p): p is number => p !== undefined).sort((a, b) => a - b);
  // One page, or pages next to each other: a range, `page` to `page_end`.
  if (pages.length > 1 && (numbered.length < pages.length || numbered.at(-1)! - numbered[0]! !== numbered.length - 1))
    return refused("Select within one page, or pages next to each other: a citation points to a page or a range of pages.");
  if (numbered.length > 0) {
    const [page, last] = [numbered[0]!, numbered.at(-1)!];
    return { kind: "cite", passage: { quote, page, ...(last > page ? { pageEnd: last } : {}) }, count };
  }
  // No pages: which of the quote's repeats in the shown text was selected, so the Host cites that one.
  const shown = columns.length === 1 ? columns[0]!.shown : undefined;
  const at =
    shown === undefined
      ? {}
      : { ...("from" in shown ? { shownFrom: shown.from } : { shownAt: shown.at }), occurrence: quotePlaces(shown.before, quote).length };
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

type Line = { readonly from: number; readonly to: number; readonly text: string };
const PIPE = /(?<!\\)\|/g;
const DELIMITER_ROW = /^\s*\|?(\s*:?-+:?\s*\|)*\s*:?-+:?\s*\|?\s*$/;

/**
 * The end of the table cell at `at` in the row `lines[index]`. Past the row's
 * closing pipe (the one after as many cells as the table has columns, by its
 * delimiter row; without one, a pipe the line ends with), its last cell.
 */
const cellEnd = (text: string, lines: ReadonlyArray<Line>, index: number, at: number): number => {
  const line = lines[index]!;
  const pipes = [...line.text.matchAll(PIPE)].map((m) => line.from + m.index);
  const next = pipes.find((p) => p >= at);
  if (next !== undefined) return trimmedEnd(text, line.from, next);
  // The table's delimiter row: above the row, or just below a header row.
  let top = index;
  while (top > 0 && TABLE_ROW.test(lines[top - 1]!.text)) top--;
  let bottom = index;
  while (bottom + 1 < lines.length && TABLE_ROW.test(lines[bottom + 1]!.text)) bottom++;
  const delimiter = lines.slice(top, bottom + 1).find((l) => DELIMITER_ROW.test(l.text) && l.text.includes("-"));
  const columns = delimiter === undefined ? undefined : delimiter.text.split(PIPE).filter((cell) => cell.includes("-")).length;
  const closing = columns !== undefined ? pipes[columns] : /(?<!\\)\|\s*$/.test(line.text) ? pipes.at(-1) : undefined;
  return closing !== undefined && BLANK.test(text.slice(closing + 1, at)) ? trimmedEnd(text, line.from, closing) : trimmedEnd(text, line.from, line.to);
};

/**
 * Where Into this note puts the marker when the note isn't being edited: at
 * the end of the paragraph (list item, heading, or table cell) of the mark at
 * `at`, the one the analyst opened the viewer from. From no mark, the end of
 * the note's last paragraph before its sources, never in its front matter.
 */
export const markerPlace = (text: string, at: number | undefined): number => {
  const lines: Array<Line> = [];
  for (let from = 0; from <= text.length; ) {
    const end = text.indexOf("\n", from);
    const to = end < 0 ? text.length : end;
    lines.push({ from, to: text[to - 1] === "\r" ? to - 1 : to, text: text.slice(from, text[to - 1] === "\r" ? to - 1 : to) });
    if (end < 0) break;
    from = end + 1;
  }

  if (at === undefined) {
    const body = bodyStartOf(text);
    const inCode = codeAt(text);
    const firstSource = footnoteDefinitions(text).find((d) => !inCode(d.from) && d.from >= body)?.from ?? text.length;
    const end = trimmedEnd(text, body, Math.max(body, firstSource));
    // A note ending with a table row: inside its last cell.
    const last = lines.findIndex((l) => l.from <= end && end <= l.to);
    return last >= 0 && TABLE_ROW.test(lines[last]!.text) ? cellEnd(text, lines, last, end) : end;
  }

  const index = Math.max(0, lines.findIndex((l) => l.from <= at && at <= l.to));
  const line = lines[index]!;
  if (TABLE_ROW.test(line.text)) return cellEnd(text, lines, index, at);
  // A heading is its own paragraph; a list item runs on over its wrapped lines, as a paragraph does.
  if (HEADING.test(line.text)) return trimmedEnd(text, line.from, line.to);
  let last = index;
  while (true) {
    const next = lines[last + 1];
    if (next === undefined || BLANK.test(next.text) || LIST_ITEM.test(next.text) || TABLE_ROW.test(next.text) || HEADING.test(next.text) || definitionLine.test(next.text)) break;
    last++;
  }
  return trimmedEnd(text, line.from, lines[last]!.to);
};

/**
 * Where the editor's cursor starts while the viewer is open beside it, in the
 * editor's text (the body, line breaks as LF): where Into this note would put
 * the marker from the mark at `at`, until the analyst puts the cursor elsewhere.
 */
export const editorCursorAt = (text: string, at: number | undefined): number => {
  const start = bodyStartOf(text);
  const place = Math.max(start, markerPlace(text, at)) - start;
  return editorRanges(text.slice(start), [{ from: place, to: place }])[0]!.from;
};

/**
 * Where the cursor starts in a note opened to go on writing it, in the
 * editor's text: after its text and before its sources, on the empty line left
 * there for it if there is one (after a quoted passage).
 */
export const writingCursorAt = (text: string): number => {
  const body = text.slice(bodyStartOf(text)).replace(/\r\n/g, "\n");
  const end = editorCursorAt(text, undefined);
  const gap = /^\n*/.exec(body.slice(end))![0].length;
  if (body.slice(0, end).trim() === "") return Math.min(end + gap, body.length);
  return gap >= 4 ? end + 2 : end;
};

/** Why the marker didn't go in, once the passage's source was added to the note. */
export const markerProblem = (error: Pick<NoteEditRefused, "_tag" | "reason"> | CitationsError): string => {
  if (error._tag === "NoteEditRefused") return error.reason === "removed" ? FILE_DELETED : markerProblem({ _tag: "Defect" });
  return `The source is in the note. ${citationsProblem(error, "put its marker in")}`;
};
