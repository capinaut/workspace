/**
 * Ask a side question about a selection in a note's reading view
 * (docs/ui/notes-and-citations.md#ask-a-side-question): what the session
 * starts with, where it lives in the URL, and the passage it was asked about
 * found again in the note as it is now.
 */
import { ANALYST_NOTES, dossiersOfNote, isDraftPath, isFieldNote, isProposalPath, isThesisPath, PRIVATE_FIELD_NOTE_REFUSED, type NoteCompany, type NoteVersion, type SideQuestionContext } from "@capinaut/contracts";
import type { MarkInText } from "./document-display.ts";
import { allowed, type Allowed, refused } from "./allowed.ts";
import { headingText } from "./section-links.ts";
import type { FieldPassage } from "./thesis-display.ts";
import { citedBy, wordsOf } from "./selection-source.ts";
import { parseRange, rangeParam, type TextRange } from "./text-range.ts";

/** What of a note a Side question's context is built from. */
export interface AskedNote {
  readonly dossierId: string;
  readonly path: string;
  readonly title: string;
  /** The whole file, front matter included: the offsets are into it. */
  readonly text: string;
  readonly version?: NoteVersion | undefined;
  /** A Thesis's fields (`thesisPassages`): a selection in one is asked about with the field's name and text. */
  readonly passages?: ReadonlyArray<FieldPassage> | undefined;
}

/** The heading the text at `at` is under, if any. */
const headingBefore = (text: string, at: number): string | undefined => {
  const lines = text.slice(0, at).split("\n");
  for (let i = lines.length - 1; i >= 0; i--) {
    const heading = headingText(lines[i]!);
    if (heading !== undefined) return heading;
  }
  return undefined;
};

/** The paragraph (or paragraphs) a range lies in: from the blank line before it to the one after it. */
const paragraphAround = (text: string, { from, to }: TextRange): string => {
  const before = text.lastIndexOf("\n\n", Math.max(0, from - 1));
  const after = text.indexOf("\n\n", to);
  return text.slice(before < 0 ? 0 : before + 2, after < 0 ? text.length : after).trim();
};

/**
 * What a Side question about `selected` starts with: the selected text and
 * its range, the note's kind, title and version, the heading it's under, the
 * paragraph around it, and the footnotes it cites (the Host resolves them).
 * In a Thesis's fields, the field's name and its text are the heading and the
 * paragraph.
 */
export const sideQuestionContext = (note: AskedNote, order: ReadonlyArray<MarkInText>, selected: TextRange): SideQuestionContext => {
  const field = note.passages?.find((p) => p.from <= selected.from && selected.to <= p.to);
  const heading = field?.name ?? headingBefore(note.text, selected.from);
  return {
    note: {
      dossierId: note.dossierId,
      path: note.path,
      kind: isThesisPath(note.path) ? "thesis" : isProposalPath(note.path) ? "proposal" : isDraftPath(note.path) ? "draft" : isFieldNote(note.path) ? "field" : note.dossierId === ANALYST_NOTES ? "analyst" : "evidence",
      title: note.title,
      ...(note.version !== undefined ? { version: note.version } : {}),
    },
    ...(heading !== undefined ? { heading } : {}),
    selection: { text: note.text.slice(selected.from, selected.to), from: selected.from, to: selected.to },
    paragraph: field?.text ?? paragraphAround(note.text, selected),
    cites: citedBy(order, selected).map((mark) => mark.citation.id),
  };
};

/**
 * The Dossier a Side question about `note` is asked under: its own, or for
 * an Analyst note, the first company it names that has one (`dossiersOfNote`).
 * Else why it can't be asked: a private Field Note is never sent to the agent.
 */
export const askedUnder = (note: {
  readonly dossierId: string;
  readonly path: string;
  readonly fieldNote?: { readonly private: boolean } | undefined;
  readonly companies?: ReadonlyArray<NoteCompany> | undefined;
}): Allowed<string> => {
  if (note.fieldNote?.private === true) return refused(PRIVATE_FIELD_NOTE_REFUSED);
  if (!note.path.startsWith("notes/") && !isFieldNote(note.path) && !isThesisPath(note.path) && !isProposalPath(note.path) && !isDraftPath(note.path)) {
    return refused("Side questions are asked about notes and a Thesis.");
  }
  const [dossierId] = dossiersOfNote(note);
  return dossierId === undefined ? refused("This note names no company with a Dossier to ask about.") : allowed(dossierId);
};

/** The side panel's Side question: one about to be asked about a selection, or one asked, by its session. */
export type SideQuestionTarget =
  | { readonly _tag: "Draft"; readonly selection: TextRange }
  | { readonly _tag: "Asked"; readonly sessionId: string };

/** The note's URL query for a Side question in the side panel: `?ask=120-348`, or `?side=<session id>` once asked. */
export const sideQuestionQuery = (target: SideQuestionTarget): string =>
  target._tag === "Draft"
    ? `?${new URLSearchParams({ ask: rangeParam(target.selection) }).toString()}`
    : `?${new URLSearchParams({ side: target.sessionId }).toString()}`;

/** The Side question a note's URL opens, if it opens one. */
export const parseSideQuestionTarget = (search: string): SideQuestionTarget | undefined => {
  const params = new URLSearchParams(search);
  const sessionId = params.get("side");
  if (sessionId !== null && sessionId !== "") return { _tag: "Asked", sessionId };
  const selection = parseRange(params.get("ask"));
  return selection === undefined ? undefined : { _tag: "Draft", selection };
};

/**
 * Where the passage a Side question was asked about is in the note as it is
 * now: where it was if it's unchanged, else the place its text is nearest to
 * where it was. Undefined when its text isn't in the note any more.
 */
export const passageNow = (text: string, asked: TextRange & { readonly text: string }): TextRange | undefined => {
  if (text.slice(asked.from, asked.to) === asked.text) return { from: asked.from, to: asked.to };
  let nearest: number | undefined;
  for (let at = text.indexOf(asked.text); at >= 0; at = text.indexOf(asked.text, at + 1)) {
    if (nearest === undefined || Math.abs(at - asked.from) < Math.abs(nearest - asked.from)) nearest = at;
  }
  return nearest === undefined ? undefined : { from: nearest, to: nearest + asked.text.length };
};

/** What of a Side question's context its selection is quoted from. */
type QuotedFrom = Pick<SideQuestionContext, "selection" | "paragraph"> & { readonly note: Pick<SideQuestionContext["note"], "kind"> };

/**
 * A Side question's selection as it's quoted: its plain words, without Markdown or citation marks, on one line.
 * In a Thesis's field that the file writes another way (an escaped quote, folded lines) the selection is all of
 * the field, and is quoted as the page shows it.
 */
export const quotedSelection = ({ note, selection, paragraph }: QuotedFrom): string =>
  wordsOf((note.kind === "thesis" || note.kind === "proposal" || note.kind === "draft") && !paragraph.includes(selection.text.trim()) ? paragraph : selection.text);

/**
 * How a Side question is named in lists and headers: what was asked, and the
 * selection it's about, each in quotes, and the two as one line.
 */
export const sideQuestionWords = (asked: {
  readonly question: string;
  readonly context: QuotedFrom;
}): { readonly question: string; readonly selection: string; readonly line: string } => {
  const question = `“${asked.question}”`;
  const selection = `“${quotedSelection(asked.context)}”`;
  return { question, selection, line: `${question} about ${selection}` };
};
