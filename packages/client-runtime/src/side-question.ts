/**
 * Ask a side question about a selection in a note's reading view
 * (docs/ui/notes-and-citations.md#ask-a-side-question): what the session
 * starts with, where it lives in the URL, and the passage it was asked about
 * found again in the note as it is now.
 */
import { ANALYST_NOTES, dossiersOfNote, isFieldNote, PRIVATE_FIELD_NOTE_REFUSED, type NoteCompany, type NoteVersion, type SideQuestionContext } from "@capinaut/contracts";
import type { MarkInText } from "./document-display.ts";
import { plainWords } from "./history-display.ts";
import { citedBy, type TextRange } from "./selection-source.ts";

/** What of a note a Side question's context is built from. */
export interface AskedNote {
  readonly dossierId: string;
  readonly path: string;
  readonly title: string;
  /** The whole file, front matter included: the offsets are into it. */
  readonly text: string;
  readonly version?: NoteVersion | undefined;
}

const HEADING = /^ {0,3}#{1,6}[ \t]+(.*?)(?:[ \t]+#+)?[ \t]*$/;

/** The heading the text at `at` is under, if any. */
const headingBefore = (text: string, at: number): string | undefined => {
  const lines = text.slice(0, at).split("\n");
  for (let i = lines.length - 1; i >= 0; i--) {
    const heading = HEADING.exec(lines[i]!);
    if (heading !== null) return heading[1]!.trim();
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
 */
export const sideQuestionContext = (note: AskedNote, order: ReadonlyArray<MarkInText>, selected: TextRange): SideQuestionContext => {
  const heading = headingBefore(note.text, selected.from);
  return {
    note: {
      dossierId: note.dossierId,
      path: note.path,
      kind: isFieldNote(note.path) ? "field" : note.dossierId === ANALYST_NOTES ? "analyst" : "evidence",
      title: note.title,
      ...(note.version !== undefined ? { version: note.version } : {}),
    },
    ...(heading !== undefined ? { heading } : {}),
    selection: { text: note.text.slice(selected.from, selected.to), from: selected.from, to: selected.to },
    paragraph: paragraphAround(note.text, selected),
    cites: citedBy(order, selected).map((mark) => mark.citation.id),
  };
};

/**
 * The Dossier a Side question about `note` is asked under: its own, or for
 * an Analyst note, the first company it names that has one. Else why it
 * can't be asked: a private Field Note is never sent to the agent.
 */
export const askedUnder = (note: {
  readonly dossierId: string;
  readonly path: string;
  readonly fieldNote?: { readonly private: boolean } | undefined;
  readonly companies?: ReadonlyArray<NoteCompany> | undefined;
}): { readonly dossierId: string } | string => {
  if (note.fieldNote?.private === true) return PRIVATE_FIELD_NOTE_REFUSED;
  if (!note.path.startsWith("notes/") && !isFieldNote(note.path)) return "Side questions are asked about notes.";
  const [dossierId] = dossiersOfNote(note);
  return dossierId === undefined ? "This note names no company with a Dossier to ask about." : { dossierId };
};

/** The side panel's Side question: one about to be asked about a selection, or one asked, by its session. */
export type SideQuestionTarget =
  | { readonly _tag: "Draft"; readonly selection: TextRange }
  | { readonly _tag: "Asked"; readonly sessionId: string };

/** The note's URL query for a Side question in the side panel: `?ask=120-348`, or `?side=<session id>` once asked. */
export const sideQuestionQuery = (target: SideQuestionTarget): string =>
  target._tag === "Draft"
    ? `?${new URLSearchParams({ ask: `${target.selection.from}-${target.selection.to}` }).toString()}`
    : `?${new URLSearchParams({ side: target.sessionId }).toString()}`;

/** The Side question a note's URL opens, if it opens one. */
export const parseSideQuestionTarget = (search: string): SideQuestionTarget | undefined => {
  const params = new URLSearchParams(search);
  const sessionId = params.get("side");
  if (sessionId !== null && sessionId !== "") return { _tag: "Asked", sessionId };
  const range = /^(\d+)-(\d+)$/.exec(params.get("ask") ?? "");
  if (range === null) return undefined;
  const selection = { from: Number(range[1]), to: Number(range[2]) };
  return selection.from < selection.to ? { _tag: "Draft", selection } : undefined;
};

/**
 * Where the passage a Side question was asked about is in the note as it is
 * now: where it was if it's unchanged, else the place its text is nearest to
 * where it was. Undefined when its text isn't in the note any more.
 */
export const passageNow = (text: string, asked: { readonly text: string; readonly from: number; readonly to: number }): TextRange | undefined => {
  if (text.slice(asked.from, asked.to) === asked.text) return { from: asked.from, to: asked.to };
  let nearest: number | undefined;
  for (let at = text.indexOf(asked.text); at >= 0; at = text.indexOf(asked.text, at + 1)) {
    if (nearest === undefined || Math.abs(at - asked.from) < Math.abs(nearest - asked.from)) nearest = at;
  }
  return nearest === undefined ? undefined : { from: nearest, to: nearest + asked.text.length };
};

/** A Side question's selection as it's quoted: its plain words, without Markdown or citation marks, on one line. */
export const quotedSelection = (markdown: string): string => plainWords(markdown).replace(/\s+/g, " ").trim();

/**
 * How a Side question is named in lists and headers: what was asked, and the
 * selection it's about, each in quotes, and the two as one line.
 */
export const sideQuestionWords = (asked: {
  readonly question: string;
  readonly context: { readonly selection: { readonly text: string } };
}): { readonly question: string; readonly selection: string; readonly line: string } => {
  const question = `“${asked.question}”`;
  const selection = `“${quotedSelection(asked.context.selection.text)}”`;
  return { question, selection, line: `${question} about ${selection}` };
};
