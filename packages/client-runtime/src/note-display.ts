import { describeLocator, locatorOf, quoteOf } from "@capinaut/contracts";
import type { AuthorshipRange, Citation, HealthCounts, NoteAuthor, NoteStatus, NoteSummary } from "@capinaut/contracts";

// How a note reads: margin marks from the change record, and short labels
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

/** The flagged citations in reading order, for Review flagged. */
export const flaggedInOrder = (citations: ReadonlyArray<Citation>): ReadonlyArray<Citation> =>
  citations
    .filter((c) => c.health?.state === "toCheck" || c.health?.state === "broken")
    .sort((a, b) => (a.number || Infinity) - (b.number || Infinity));
