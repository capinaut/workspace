/**
 * Navigate to source for a selection in a note's reading view
 * (docs/ui/notes-and-citations.md#navigate-to-source): what the selected text
 * comes from, by recorded provenance; with none, what to search the
 * company's documents for (candidate sources, never citations).
 */
import type { AuthorshipRange } from "@capinaut/contracts";
import { markPattern, type MarkInText } from "./document-display.ts";
import { plainWords } from "./history-display.ts";
import { NOT_CONNECTED, NOTE_GONE } from "./note-display.ts";
import { parseRange, rangeParam, type TextRange } from "./text-range.ts";
import { headingText, NUMBERED, REFERENCE, type TreeNode } from "./section-links.ts";


export type SelectionSource =
  /** The citations the selection touches, in reading order, each footnote once: the first opens, the others are listed. */
  | { readonly _tag: "Citations"; readonly marks: ReadonlyArray<MarkInText> }
  /** The selection is a "(section N)" cross-reference to the note's heading numbered N. */
  | { readonly _tag: "Section"; readonly section: string }
  | { readonly _tag: "Uncited" };

/** Where a marker's text is: its stretch, or from a Host that doesn't send it, its own `[^id]`. */
const stretchOf = (mark: MarkInText): TextRange => mark.stretch ?? { from: mark.at, to: mark.at + `[^${mark.citation.id}]`.length };

/** The numbers of the note's numbered headings (`## 2. Debt Structure`), as `sectionLinks` gives them ids. */
const headingNumbers = (text: string): Set<string> => {
  const numbers = new Set<string>();
  for (const line of text.split("\n")) {
    const heading = headingText(line);
    const found = heading === undefined ? undefined : NUMBERED.exec(heading)?.[1];
    if (found !== undefined) numbers.add(found);
  }
  return numbers;
};

/** The selection without the space and punctuation at its ends. */
const trimmed = (text: string, { from, to }: TextRange): TextRange => {
  const loose = /[\s,.;:]/;
  while (from < to && loose.test(text[from]!)) from += 1;
  while (to > from && loose.test(text[to - 1]!)) to -= 1;
  return { from, to };
};

/** The heading a selection inside a "(section N)" cross-reference points to, when the note has one numbered N. */
const sectionAt = (text: string, selected: TextRange): string | undefined => {
  const { from, to } = trimmed(text, selected);
  if (from >= to) return undefined;
  for (const match of text.matchAll(REFERENCE)) {
    if (match.index <= from && to <= match.index + match[0].length) return headingNumbers(text).has(match[2]!) ? match[2]! : undefined;
  }
  return undefined;
};

/**
 * What Navigate to source follows for `selected`: a "(section N)"
 * cross-reference it lies within, else the citations whose marker's text
 * (`MarkInText.stretch`) it overlaps.
 */
export const sourceOfSelection = (text: string, order: ReadonlyArray<MarkInText>, selected: TextRange): SelectionSource => {
  const section = sectionAt(text, selected);
  if (section !== undefined) return { _tag: "Section", section };
  const marks = citedBy(order, selected);
  return marks.length > 0 ? { _tag: "Citations", marks } : { _tag: "Uncited" };
};

/** The citations whose marker's text (`MarkInText.stretch`) `selected` overlaps, in reading order, each footnote once. */
export const citedBy = (order: ReadonlyArray<MarkInText>, selected: TextRange): Array<MarkInText> => {
  const seen = new Set<string>();
  return order.filter((mark) => {
    const { from, to } = stretchOf(mark);
    if (!(from < selected.to && selected.from < to) || seen.has(mark.citation.id)) return false;
    seen.add(mark.citation.id);
    return true;
  });
};

// ---- Searching for candidate sources ------------------------------------------

/** How every passage a search finds is labelled, wherever it shows (GLOSSARY: Candidate source). */
export const CANDIDATE_SOURCE = "Candidate source: found by search, not checked, not a citation.";

/** What of a selection is searched for: all of it, or only what no citation's marker vouches for (Search instead). */
export type SearchPart = "all" | "uncited";

/** A search for candidate sources, opened by Navigate to source: in the viewer's URL. */
export interface SearchTarget {
  /** The selection searched for (offsets into the note's text). */
  readonly selection: TextRange;
  readonly part: SearchPart;
  /** Which candidate source is open, by its place in the results: the first one first. */
  readonly open: number;
}

/** Plain words for a stretch of the note: no Markdown, no marks, no table bars, one line. */
export const wordsOf = (markdown: string) =>
  plainWords(markdown)
    .replace(/\s*\|\s*/g, " ")
    .replace(/\s+/g, " ")
    .trim();

/**
 * The stretches of the note searched for `selected`: all of it, a mark it
 * cuts taken whole; with `uncited`, only what lies outside the stretches of
 * the citations it touches.
 */
const searchedPieces = (text: string, order: ReadonlyArray<MarkInText>, selected: TextRange, part: SearchPart): Array<TextRange> => {
  // A mark the selection cuts is taken whole, so no "[^s" is left to search for.
  let { from, to } = selected;
  for (const mark of text.matchAll(markPattern)) {
    const [start, end] = [mark.index, mark.index + mark[0].length];
    if (start < from && from < end) from = start;
    if (start < to && to < end) to = end;
  }
  let pieces: Array<TextRange> = [{ from, to }];
  if (part === "uncited") {
    for (const mark of order) {
      const stretch = stretchOf(mark);
      pieces = pieces.flatMap((piece) =>
        stretch.to <= piece.from || piece.to <= stretch.from
          ? [piece]
          : [
              { from: piece.from, to: stretch.from },
              { from: stretch.to, to: piece.to },
            ].filter((p) => p.from < p.to),
      );
    }
  }
  return pieces;
};

/**
 * What to search the company's documents for, for `selected`: its words,
 * without Markdown or citation marks (a mark it cuts is left out whole). With
 * `uncited`, only the text outside the stretches of the citations it touches.
 * Undefined when that leaves nothing.
 */
export const searchOfSelection = (
  text: string,
  order: ReadonlyArray<MarkInText>,
  selected: TextRange,
  part: SearchPart,
): string | undefined => {
  const words = searchedPieces(text, order, selected, part)
    .map((piece) => wordsOf(text.slice(piece.from, piece.to)))
    .filter((w) => w !== "")
    .join(" ");
  return words === "" ? undefined : words;
};

/**
 * What of `selected` Search instead offers to search for: the uncited part,
 * when the selection touches citations and has text they don't vouch for,
 * and always the whole selection.
 */
export const searchParts = (text: string, order: ReadonlyArray<MarkInText>, selected: TextRange): ReadonlyArray<SearchPart> =>
  citedBy(order, selected).length > 0 && searchOfSelection(text, order, selected, "uncited") !== undefined ? ["uncited", "all"] : ["all"];

const NONE_FOUND = "no document found that discusses this.";

/**
 * What the panel says when a search finds nothing (step 5): whose text was
 * searched, from the note's authorship (version history, never the markers
 * on disk).
 */
export const nothingFoundLine = (
  text: string,
  authorship: ReadonlyArray<AuthorshipRange>,
  order: ReadonlyArray<MarkInText>,
  target: Pick<SearchTarget, "selection" | "part">,
  locale?: string,
): string => {
  const pieces = searchedPieces(text, order, target.selection, target.part);
  const parts = { agent: { chars: 0, at: "" }, analyst: { chars: 0, at: "" }, disk: { chars: 0, at: "" } };
  for (const range of authorship) {
    for (const piece of pieces) {
      const overlap = Math.min(range.to, piece.to) - Math.max(range.from, piece.from);
      if (overlap <= 0) continue;
      const part = parts[range.author._tag === "Agent" ? "agent" : range.author._tag === "Analyst" ? "analyst" : "disk"];
      part.chars += overlap;
      // Its latest change in what was searched.
      if (range.at > part.at) part.at = range.at;
    }
  }
  const day = (iso: string) => new Intl.DateTimeFormat(locale, { month: "short", day: "numeric" }).format(new Date(iso));
  const shares = (["agent", "analyst", "disk"] as const).filter((kind) => parts[kind].chars > 0).sort((a, b) => parts[b].chars - parts[a].chars);
  if (shares.length === 0) return `No document found that discusses this.`;
  if (shares.length === 1) {
    const [only] = shares;
    if (only === "agent") return `The agent’s own analysis: ${NONE_FOUND}`;
    if (only === "analyst") return `Your own judgement, added ${day(parts.analyst.at)}. No document found.`;
    return `Changed on disk outside Capinaut, on ${day(parts.disk.at)}: ${NONE_FOUND}`;
  }
  const name = (kind: (typeof shares)[number]) =>
    kind === "agent" ? "the agent’s analysis" : kind === "analyst" ? `your edit on ${day(parts.analyst.at)}` : `a change on disk on ${day(parts.disk.at)}`;
  const [most, ...rest] = shares.map(name);
  return `Mostly ${most}, ${rest.map((part) => `partly ${part}`).join(", ")}. No document found.`;
};

/** The viewer's URL query for a search: `?find=120-348`, with `&part=uncited` and `&at=2` when they apply. */
export const searchTargetQuery = (target: SearchTarget): string => {
  const params = new URLSearchParams({ find: rangeParam(target.selection) });
  if (target.part !== "all") params.set("part", target.part);
  if (target.open !== 0) params.set("at", String(target.open));
  return `?${params.toString()}`;
};

/** The search a viewer URL opens, if it opens one. */
export const parseSearchTarget = (search: string): SearchTarget | undefined => {
  const params = new URLSearchParams(search);
  const selection = parseRange(params.get("find"));
  if (selection === undefined) return undefined;
  const open = Number(params.get("at") ?? 0);
  return {
    selection,
    part: params.get("part") === "uncited" ? "uncited" : "all",
    open: Number.isInteger(open) && open >= 0 ? open : 0,
  };
};

/** Why a search couldn't run at all: said as that, never as nothing found. */
export const searchFailedLine = (error: { readonly _tag: string }): string => {
  switch (error._tag) {
    case "Disconnected":
      return NOT_CONNECTED;
    case "DataProvidersNotSetUp":
      return "Couldn’t search: the Host has no Data Providers set up, so there are no documents to search.";
    case "NoCompanyToSearch":
      return "Couldn’t search: this note names no company with a Dossier, so there are no documents to search.";
    default:
      return NOTE_GONE;
  }
};

/** Why a candidate source's document couldn't be asked for. */
export const passageFailedLine = (error: { readonly _tag: string }): string =>
  error._tag === "Disconnected" ? NOT_CONNECTED : "The Host has no Data Providers set up.";

/** A provider whose search failed, as the panel says it: when its credits reset, or why. */
export const searchProblemLine = (problem: { readonly provider: string; readonly message: string; readonly resetsAt?: string | undefined }, now: Date): string => {
  if (problem.resetsAt === undefined) return `${problem.provider} couldn’t search: ${problem.message}`;
  const minutes = (new Date(problem.resetsAt).getTime() - now.getTime()) / 60_000;
  const when =
    minutes < 1
      ? "in under a minute"
      : minutes < 60
        ? `in ${Math.round(minutes)} min`
        : minutes < 48 * 60
          ? `in ${Math.round(minutes / 60)} h`
          : `on ${problem.resetsAt.slice(0, 10)}`;
  return `${problem.provider} is out of search credits: they reset ${when}.`;
};

// ---- Offsets in the rendered note ----------------------------------------------

/**
 * A rehype plugin: keeps in the rendered note where its text is in the
 * Markdown, so a selection in the reading view becomes a range of the note's
 * text. Each element written in the Markdown gets `data-from` and `data-to`
 * (offsets into the note; the tree's are into its body, which starts at
 * `bodyStart`); each piece of text is wrapped in a `span` that has them and
 * `data-text`. Text the renderer adds (a mark's number) has none. Runs before
 * `sectionLinks`, which then splits text inside the spans.
 */
export const sourceOffsets = (bodyStart: number) => () => (tree: TreeNode) => {
  const placeOf = (node: TreeNode) => {
    const from = node.position?.start.offset;
    const to = node.position?.end.offset;
    return from === undefined || to === undefined ? undefined : { dataFrom: bodyStart + from, dataTo: bodyStart + to };
  };
  const walk = (node: TreeNode) => {
    node.children = node.children?.map((child) => {
      const place = placeOf(child);
      if (child.type === "text") {
        return place === undefined ? child : { type: "element", tagName: "span", properties: { ...place, dataText: true }, children: [child] };
      }
      if (child.type === "element" && place !== undefined) child.properties = { ...child.properties, ...place };
      walk(child);
      return child;
    });
  };
  walk(tree);
};
