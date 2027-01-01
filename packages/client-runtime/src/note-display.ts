import { describeLocator, locatorOf, QUOTE_LIMIT, quoteOf } from "@capinaut/contracts";
import type {
  AuthorshipRange,
  Citation,
  CitationFixPreview,
  CitationFixRefused,
  CitationHealth,
  CitationNotFound,
  DocumentPage,
  DossierNotFound,
  FixReach,
  FixReachNote,
  FoundSpot,
  HealthCounts,
  NoteAuthor,
  NoteNotFound,
  NoteStatus,
  NoteSummary,
} from "@capinaut/contracts";
import type { Disconnected } from "./connection.ts";
import { health as healthTokens } from "@capinaut/tokens";

// How a note reads: margin marks from version history, and short labels
// for its source blocks. Pure, so every Client shows the same.

export type MarkKind = "agent" | "analyst" | "disk" | "mixed";

export interface MarginMark {
  readonly kind: MarkKind;
  /** Each distinct author, in the order they appear in the block. */
  readonly authors: ReadonlyArray<NoteAuthor>;
  /** The latest change to the block. */
  readonly at: string;
  /** The version of that change: clicking the mark opens it in History. */
  readonly version: string;
}

const sameAuthor = (a: NoteAuthor, b: NoteAuthor) => JSON.stringify(a) === JSON.stringify(b);
const kindOf = (author: NoteAuthor): Exclude<MarkKind, "mixed"> =>
  author._tag === "Agent" ? "agent" : author._tag === "Analyst" ? "analyst" : "disk";

/** The mark for the text between `from` and `to` (offsets into the note's text). */
export const marginMark = (ranges: ReadonlyArray<AuthorshipRange>, from: number, to: number): MarginMark | undefined => {
  const authors: Array<NoteAuthor> = [];
  let at = "";
  let version = "";
  for (const range of ranges) {
    if (range.to <= from || range.from >= to) continue;
    if (!authors.some((a) => sameAuthor(a, range.author))) authors.push(range.author);
    if (range.at > at || (range.at === at && range.version !== "")) {
      at = range.at;
      version = range.version || version;
    }
  }
  if (authors.length === 0) return undefined;
  const kinds = new Set(authors.map(kindOf));
  return { kind: kinds.size === 1 ? kindOf(authors[0]!) : "mixed", authors, at, version };
};

export interface SourceLabel {
  readonly title: string;
  readonly detail?: string;
}

/** `Q3 2026 interim report` / `p. 4 · “Revenue”`, from a footnote's source block, read as the check and the viewer read it. */
export const sourceLabel = (citation: Citation): SourceLabel => {
  const f = citation.fields;
  switch (citation.kind) {
    case "provider": {
      const fields = new Map(Object.entries(f));
      const locator = locatorOf(fields);
      // Only a page, table or section says where in a margin; a chunk id doesn't.
      const where = locator?.["page"] ?? locator?.["table"] ?? locator?.["section"];
      const quote = quoteOf(fields);
      const parts = [where !== undefined ? describeLocator(locator) : undefined, f["period"], quote ? `“${quote}”` : undefined];
      const detail = parts.filter((p): p is string => p !== undefined && p !== "").join(" · ");
      return { title: f["title"] ?? f["doc"] ?? f["provider"]!, ...(detail ? { detail } : {}) };
    }
    case "calc":
      return { title: "Calculation", detail: f["calc"]! };
    case "note":
      return { title: "Analyst note", detail: f["note"]! };
    case "analyst":
      return { title: "Your statement", ...(f["title"] ? { detail: f["title"] } : {}) };
    case "other":
      return { title: citation.text };
  }
};

export interface HealthLine {
  /** Something needs checking or is broken: show the strip with Review flagged. */
  readonly flagged: boolean;
  readonly text: string;
}

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** The meta line's health: "7 of 7 citations verified", or what's flagged. */
export const healthLine = (counts: HealthCounts): HealthLine => {
  const total = counts.verified + counts.toCheck + counts.broken + counts.couldntCheck + counts.checking;
  if (total === 0) return { flagged: false, text: "No citations to check" };
  const extra = [
    counts.couldntCheck > 0 ? `${counts.couldntCheck} couldn’t be checked` : undefined,
    counts.checking > 0 ? `checking ${counts.checking}` : undefined,
  ].filter((p) => p !== undefined);
  const flagged = counts.toCheck + counts.broken > 0;
  const head = flagged
    ? [counts.toCheck > 0 ? `${counts.toCheck} to check` : undefined, counts.broken > 0 ? `${counts.broken} broken` : undefined]
        .filter((p) => p !== undefined)
        .join(" · ")
    : counts.checking === total
      ? `Checking ${plural(total, "citation")}…`
      : `${counts.verified} of ${plural(total, "citation")} verified`;
  return { flagged, text: [head, ...(counts.checking === total ? [] : extra)].join(" · ") };
};

export interface ReviewLine {
  /** "Draft", "Reviewed", or "Reviewed by you · Tue 2:02 PM". */
  readonly text: string;
  /** Show "changed since you reviewed it", which opens History at `version`. */
  readonly changedSince: boolean;
  /** The version the analyst marked reviewed. */
  readonly version?: string;
}

/** Within six days a weekday ("Tue") can't be mistaken for another; an older review shows its date. */
const WEEKDAY_SHOWN_MS = 6 * 24 * 60 * 60 * 1000;

/** The meta line's review status (docs/ui/slice-2.md#4-mark-reviewed). */
export const reviewLine = (note: Pick<NoteSummary, "status" | "review">, locale?: string, now: Date = new Date()): ReviewLine => {
  if (note.status === "draft") return { text: "Draft", changedSince: false };
  if (note.review === undefined) return { text: "Reviewed", changedSince: false };
  const at = new Date(note.review.at);
  const when = new Intl.DateTimeFormat(
    locale,
    now.getTime() - at.getTime() > WEEKDAY_SHOWN_MS ? { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" } : { weekday: "short", hour: "numeric", minute: "2-digit" },
  ).format(at);
  return { text: `Reviewed by you · ${when}`, changedSince: note.review.changedSince, version: note.review.version };
};

/**
 * What ⇧R asks for: a reviewed note that changed since is marked reviewed
 * again (the new version); any other reviewed note goes back to draft; a
 * draft is marked reviewed.
 */
export const nextReviewStatus = (note: Pick<NoteSummary, "status" | "review">): NoteStatus =>
  note.status === "draft" || note.review?.changedSince === true ? "reviewed" : "draft";

const stateLabels: Record<CitationHealth["state"], string> = {
  checking: "checking…",
  verified: `${healthTokens.verified.symbol} verified`,
  toCheck: `${healthTokens.toCheck.symbol} not at this locator`,
  broken: `${healthTokens.broken.symbol} not found`,
  couldntCheck: "couldn’t check",
};

/** A citation's state as its mark, its source and the viewer's pill say it: "? not at this locator", "✗ doesn't match its calc". */
export const healthLabel = (health: CitationHealth): string =>
  health.mismatch !== undefined ? `${healthTokens.broken.symbol} doesn’t match its calc` : stateLabels[health.state];

/** The state and what the check found: a mark's tooltip. */
export const healthText = (health: CitationHealth): string => [healthLabel(health), health.detail].filter(Boolean).join(": ");

/** The heading of the viewer's banner for a citation that isn't verified. */
export const healthHeading = (health: CitationHealth): string => {
  if (health.state === "toCheck") {
    const found =
      health.found?.page !== undefined ? ` Found on p. ${health.found.page}.` : health.found !== undefined ? " Found elsewhere in the document." : "";
    return `${healthTokens.toCheck.symbol} Not at the cited spot.${found}`;
  }
  if (health.mismatch !== undefined) {
    const { figure, result, unit } = health.mismatch;
    return `${healthTokens.broken.symbol} Doesn’t match its calc: the note says ${figure}, the calc ${result}${unit ? ` ${unit}` : ""}.`;
  }
  return health.state === "broken" ? `${healthTokens.broken.symbol} Not found in the document.` : "Couldn’t check.";
};

/** The viewer's divider before the found spot (`CitationView.found`): its page, or, for a character range, no page to name. */
export const foundDivider = (found: Pick<DocumentPage, "page">): string =>
  found.page !== undefined ? `found on p. ${found.page}` : "found elsewhere in the document";

/** The label over a passage the viewer shows: its page, or what the passage is, the cited text or where the figure was found. */
export const passageLabel = (passage: Pick<DocumentPage, "page" | "pageEnd">, kind: "cited" | "found"): string =>
  passage.page !== undefined
    ? passage.pageEnd !== undefined
      ? `pp. ${passage.page}–${passage.pageEnd}`
      : `p. ${passage.page}`
    : kind === "found"
      ? "the passage where it was found"
      : "the cited text";

/**
 * What the viewer's flagged banner offers (docs/ui/slice-2.md#5-fix-a-flagged-citation):
 * `useSpot` when the check found the figure elsewhere; `pickOnly` (Pick
 * another source) when it found no spot; `none` for a citation that isn't
 * flagged, one that doesn't match its calc (a fix never changes a number), or
 * one the check couldn't run on.
 */
export type FixOffer = "useSpot" | "pickOnly" | "none";

export const fixOffer = (health: CitationHealth): FixOffer => {
  if (health.mismatch !== undefined) return "none";
  if (health.state === "toCheck") return health.found !== undefined ? "useSpot" : "pickOnly";
  return health.state === "broken" ? "pickOnly" : "none";
};

/** How the check says the provider has no such document: `<provider> doesn’t know this document.` */
const UNKNOWN_DOCUMENT = / doesn’t know this document\.$/;

/** Why the banner offers only Pick another source: the check found no spot to use. */
export const noSpotReason = (health: CitationHealth): string | undefined => {
  if (fixOffer(health) !== "pickOnly") return undefined;
  if (health.state === "toCheck") return "No spot to use: the check didn’t find where the figure is.";
  if (health.detail !== undefined && UNKNOWN_DOCUMENT.test(health.detail)) return `No spot to use: ${health.detail}`;
  return "No spot to use: the check didn’t find the figure anywhere in the document.";
};

/** A calc-file fix's reach line, before it's applied: "Fixing it changes 12 calcs in 1 note". It expands to list them. */
export const reachText = (reach: FixReach): string => {
  if (reach.calcs.length === 0) return "Fixing it changes no calc";
  const where = reach.notes.length === 0 ? ", cited in no note" : ` in ${plural(reach.notes.length, "note")}`;
  return `Fixing it changes ${plural(reach.calcs.length, "calc")}${where}`;
};

/** A note in a reach's expanded list: "Business model: 3 marks". */
export const reachNoteLine = (note: Pick<FixReachNote, "title" | "marks">): string => `${note.title}: ${plural(note.marks, "mark")}`;

/** A calc file as the banner names it: `calcs/2026-12-08-business-model.md` → `2026-12-08-business-model`. */
export const calcFileName = (path: string): string => path.replace(/^calcs\//, "").replace(/\.md$/, "");

export interface FixDiffLine {
  /** `marker`: the analyst markers the file on disk wraps the new line in, shown muted. */
  readonly kind: "removed" | "added" | "marker";
  readonly text: string;
}

/** The change a fix shows before it's applied: the footnote lines struck, and those put in. */
export const fixDiffLines = (preview: Pick<CitationFixPreview, "removed" | "added">): Array<FixDiffLine> => [
  ...preview.removed.map((line) => ({ kind: "removed" as const, text: `− ${line}` })),
  ...preview.added.map((line) => ({ kind: line.startsWith("<!--") ? ("marker" as const) : ("added" as const), text: `+ ${line}` })),
];

const spotLabel = (spot: FoundSpot) =>
  spot.page !== undefined
    ? `p. ${spot.page}`
    : `characters ${(spot.charStart ?? 0).toLocaleString("en-US")}–${(spot.charEnd ?? 0).toLocaleString("en-US")}`;

type FixShown = Pick<CitationFixPreview, "file" | "inPlace" | "moves" | "spot" | "picked" | "added" | "removed">;

/** What a fix does, over its change: where it re-anchors (or what it cites instead), and which marks (a calc file's inputs) move. */
export const fixSummary = (preview: FixShown): string => {
  const what = preview.file.startsWith("calcs/") ? "input" : "mark";
  const where = preview.spot !== undefined ? `Re-anchors the source to ${spotLabel(preview.spot)}.` : `Cites ${preview.picked ?? "another source"} instead.`;
  if (preview.moves === undefined || preview.inPlace) return `${where} None of its ${what}s still verify where it points, so the footnote itself changes.`;
  const { from, to, count } = preview.moves;
  // No line put in: they move to an identical source already in the file.
  const onto = preview.added.length > 0 ? `the new [^${to}]` : `[^${to}], the same source already in the ${preview.file.startsWith("calcs/") ? "calc file" : "note"}`;
  // Every mark moved: the old footnote's line is taken out.
  const rest = preview.removed.length > 0 ? `nothing cites [^${from}] any more, so it goes` : `the others stay on [^${from}]`;
  return `${where} ${plural(count, what)} ${count === 1 ? "moves" : "move"} from [^${from}] to ${onto}; ${rest}.`;
};

/** The banner once a fix is applied, in the analyst's purple: what it did, while it's checked again. */
export const fixDone = (preview: FixShown): { readonly heading: string; readonly detail: string } => ({
  heading: "● Fixed as your change.",
  detail: `${fixSummary(preview)} The check runs again.`,
});

/** What a fix's preview or the fix can fail with: the Host's errors, no connection, or a defect. */
export type FixError = Pick<CitationFixRefused, "_tag" | "reason"> | CitationsError;

/** The errors any read or command on a note's citations can end with, and none of its own: no connection, a defect. */
export type CitationsError = Pick<DossierNotFound | NoteNotFound | CitationNotFound, "_tag"> | Disconnected | { readonly _tag: "Defect" };

/** A note the Host no longer has, or never had. */
export const NOTE_GONE = "This note isn’t on the Host any more.";
/** No connection to the Host. */
export const NOT_CONNECTED = "Not connected to the Host.";

/** What a citations error says, the same for every read and command; a defect says what couldn't be done (`couldnt`). */
export const citationsProblem = (error: CitationsError, couldnt: string): string => {
  switch (error._tag) {
    case "Disconnected":
      return "The Host isn’t connected.";
    case "CitationNotFound":
      return "The citation isn’t in the note any more.";
    case "DossierNotFound":
    case "NoteNotFound":
      return NOTE_GONE;
    case "Defect":
      return `The Host couldn’t ${couldnt}.`;
  }
};

/** A pick that names nothing recorded (any more), or can't go in that file: in the banner and in the editor. */
export const PICK_NOT_RECORDED = "That source isn’t recorded any more, or can’t go there. Pick another.";
/** The file a fix or a citation goes into was deleted on disk. */
export const FILE_DELETED = "The file was deleted on disk. Restore it first.";
/** A flagged citation of a signed Thesis: in the viewer, in place of the fix. */
export const SIGNED_UNCHANGED = "A signed version doesn’t change: fix it in the next draft.";
/** The same on a proposal. */
export const PROPOSAL_UNCHANGED = "A proposal stays as the agent wrote it: fix it in your draft.";
/** A passage over `QUOTE_LIMIT` characters: on the Cite this passage card, and when the Host refuses it. */
export const TOO_LONG = `Too long to cite: ${QUOTE_LIMIT} characters at most. Select less.`;
/** A citation can go only into a note the analyst edits: from the cite picker, and from the Cite this passage card. */
export const NOT_EDITABLE = "Citations are added only to a note you edit.";

/** Why a fix's preview or the fix didn't go through, from the error the Host (or the connection) gave. */
export const fixProblem = (error: FixError): string => {
  switch (error._tag) {
    case "Disconnected":
    case "CitationNotFound":
    case "DossierNotFound":
    case "NoteNotFound":
    case "Defect":
      return citationsProblem(error, "fix it");
    case "CitationFixRefused":
      switch (error.reason) {
        case "stale":
        case "unknownVersion":
          return "It changed since the change was shown. Press ⏎ to see it again.";
        case "notFlagged":
          return "It isn’t flagged any more.";
        case "noSpot":
          return "The check has no spot to use any more.";
        case "notRecorded":
          return PICK_NOT_RECORDED;
        case "mismatch":
          return "It doesn’t match its calc: a fix never changes a number, only your own edit does.";
        case "removed":
          return FILE_DELETED;
        case "signed":
          return SIGNED_UNCHANGED;
        case "proposal":
          return PROPOSAL_UNCHANGED;
      }
  }
};
