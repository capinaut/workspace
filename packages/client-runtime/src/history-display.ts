import { type HistoryVersion, isDraftPath, isThesisPath, type PassageCounts, type VersionChange } from "@capinaut/contracts";
import type { MarkKind } from "./note-display.ts";

// How History words a note's versions (docs/ui/slice-2.md#3-go-back-through-a-notes-changes):
// one plain line each, by day, newest first. Pure, so every Client says the same.

export interface VersionLine {
  /** Bold: who wrote it. */
  readonly who: string;
  /** What they did, in plain words. */
  readonly what: string;
  /** The device, for the analyst's own versions. */
  readonly device?: string;
  /** The writer's stroke: dotted agent, solid purple analyst, dashed disk. */
  readonly kind: Exclude<MarkKind, "mixed">;
}

/** What the file is, in words. */
export type HistoryFile = "note" | "calc file" | "draft" | "Thesis";

export const historyFile = (path: string): HistoryFile => (path.startsWith("calcs/") ? "calc file" : isDraftPath(path) ? "draft" : isThesisPath(path) ? "Thesis" : "note");

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const total = (p: PassageCounts) => p.changed + p.added + p.removed;

/** "edited 3 passages": the spec's level of detail for the analyst's and a session's versions. */
const passagesDone = (p: PassageCounts, verb: string, file: string) => {
  const n = total(p);
  return n === 0 ? `${verb} the ${file}’s details` : `${verb} ${plural(n, "passage")}`;
};

/** "1 passage added", "2 passages changed, 1 removed". */
const passagesOnDisk = (p: PassageCounts) => {
  const parts = [
    p.added > 0 ? `${plural(p.added, "passage")} added` : undefined,
    p.changed > 0 ? `${p.added > 0 ? p.changed : plural(p.changed, "passage")} changed` : undefined,
    p.removed > 0 ? `${p.added + p.changed > 0 ? p.removed : plural(p.removed, "passage")} removed` : undefined,
  ].filter((part) => part !== undefined);
  return parts.length > 0 ? parts.join(", ") : "no change to the text";
};

const harnessNames: Record<string, string> = { "claude-code": "Claude Code" };

/** "Tue, Dec 8, 2:43 PM". */
export const versionTime = (iso: string, locale?: string) =>
  new Intl.DateTimeFormat(locale, { weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }).format(new Date(iso));

/** "2:43 PM". */
export const timeOfDay = (iso: string, locale?: string) => new Intl.DateTimeFormat(locale, { hour: "numeric", minute: "2-digit" }).format(new Date(iso));

/**
 * A version's line: "**You** edited 3 passages · studio-mac",
 * "**Deep dive · Business Model** wrote this note", "**Changed on disk**
 * outside Capinaut, 1 passage added".
 */
export const versionLine = (
  version: HistoryVersion,
  context: {
    readonly playbook?: string | undefined;
    readonly devices?: Readonly<Record<string, string>>;
    readonly locale?: string;
    /** What the file is, in words: a note (the default), a calc file, a Thesis draft or the signed Thesis. */
    readonly file?: HistoryFile;
  } = {},
): VersionLine => {
  const { author, passages } = version;
  const file = context.file ?? "note";
  switch (author._tag) {
    case "Analyst": {
      const device = author.device === undefined ? undefined : (context.devices?.[author.device] ?? undefined);
      const what =
        version.kind === "signed"
          ? `signed v${version.signed?.version}`
          : version.signed !== undefined
          ? version.kind === "created" ? `started a draft from v${version.signed.version}` : `put v${version.signed.version} back as it was signed`
          : version.kind === "restored"
          ? `restored the version of ${version.restoredFrom ? versionTime(version.restoredFrom.at, context.locale) : "an earlier time"}`
          : version.kind === "created"
            ? `wrote this ${file}`
            : version.kind === "deleted"
              ? `deleted this ${file}`
              : version.kind === "putBack"
              ? `put the deleted ${file} back`
              : version.kind === "reviewed"
                ? `marked this ${file} reviewed`
                : version.kind === "markedDraft"
                  ? `set this ${file} back to draft`
                  : version.kind === "madePrivate"
                  ? `made this ${file} private`
                  : version.kind === "noLongerPrivate"
                  ? `made this ${file} no longer private`
                  : passagesDone(passages, "edited", file);
      return { who: "You", what, ...(device ? { device } : {}), kind: "analyst" };
    }
    case "Agent": {
      // No session writes a draft: the analyst's first change made it, of the agent's words. Later ones of the agent's are a
      // redraft they asked for, the proposal they put in its place, or a new start after a discard.
      if (file === "draft") {
        return version.kind === "created"
          ? { who: "You", what: "started a draft from the agent’s proposal", kind: "analyst" }
          : { who: "This draft", what: "was made again from the agent’s proposal", kind: "agent" };
      }
      const name = version.sessionName ?? harnessNames[author.harness] ?? author.harness;
      const who = context.playbook ? `${name} · ${context.playbook}` : name;
      return { who, what: version.kind === "created" ? `wrote this ${file}` : passagesDone(passages, "changed", file), kind: "agent" };
    }
    case "Disk": {
      const [who, what] =
        version.kind === "created"
          ? ["Written on disk", "outside Capinaut"]
          : version.kind === "deleted"
            ? ["Deleted on disk", "outside Capinaut"]
            : version.kind === "putBack"
              ? ["Put back on disk", "outside Capinaut"]
              : version.kind === "madePrivate"
              ? ["Made private on disk", "outside Capinaut"]
              : version.kind === "noLongerPrivate"
              ? ["Made no longer private on disk", "outside Capinaut"]
              : [file === "Thesis" ? "The signed file changed on disk" : "Changed on disk", `outside Capinaut, ${passagesOnDisk(passages)}`];
      return { who, what, kind: "disk" };
    }
  }
};

/** "Today", "Yesterday", then "Tuesday, December 8". */
export const dayLabel = (iso: string, now: Date = new Date(), locale?: string) => {
  const date = new Date(iso);
  const yesterday = new Date(now);
  yesterday.setDate(now.getDate() - 1);
  if (date.toDateString() === now.toDateString()) return "Today";
  if (date.toDateString() === yesterday.toDateString()) return "Yesterday";
  return new Intl.DateTimeFormat(locale, { weekday: "long", month: "long", day: "numeric", ...(date.getFullYear() === now.getFullYear() ? {} : { year: "numeric" }) }).format(date);
};

/** Versions (newest first) grouped by the day of their last change. */
export const versionsByDay = <V extends { readonly at: string }>(
  versions: ReadonlyArray<V>,
  now: Date = new Date(),
  locale?: string,
): Array<{ readonly day: string; readonly versions: ReadonlyArray<V> }> => {
  const days: Array<{ day: string; versions: Array<V> }> = [];
  for (const version of versions) {
    const day = dayLabel(version.at, now, locale);
    const last = days.at(-1);
    if (last?.day === day) last.versions.push(version);
    else days.push({ day, versions: [version] });
  }
  return days;
};

// ---- A past version in the reading view ----------------------------------------

/** A footnote's source block: shown in "Sources changed in this version", not in the text. */
const SOURCE_LINE = /^\[\^[^\]]+\]:/;

/**
 * The changes the reading view tints: in the body, not in the front matter
 * and not in footnote definitions (those are listed as changed sources).
 */
export const visibleChanges = (text: string, bodyStart: number, changes: ReadonlyArray<VersionChange>): Array<VersionChange> =>
  changes.filter((c) => {
    if (c.to <= bodyStart && c.from < bodyStart) return false;
    // A removal is judged by what it took out: the line it sits on may be a footnote it stood above.
    if (c.from === c.to) return !c.removed.split("\n").every((line) => line.trim() === "" || SOURCE_LINE.test(line) || /^ {4}\S/.test(line));
    const lineStart = c.from > 0 ? text.lastIndexOf("\n", c.from - 1) + 1 : 0;
    return !SOURCE_LINE.test(text.slice(lineStart, lineStart + 200));
  });

export interface PassageChange {
  /** The version changed this passage: tint it. */
  readonly changed: boolean;
  /** Its wording before the version, when the version replaced or took out text in it. */
  readonly was?: string;
}

/**
 * Whether a removal is in the passage `from`–`to`: within it, or at its edge
 * when it took out words, not lines (a first word, a last sentence).
 */
const removalIn = (c: VersionChange, from: number, to: number) =>
  (c.from > from && c.from < to) || (!c.removed.includes("\n") && c.from >= from && c.from <= to);

/** What the version did to the passage `from`–`to` of its text. */
export const passageChange = (text: string, from: number, to: number, changes: ReadonlyArray<VersionChange>): PassageChange => {
  const inside = changes.filter((c) => (c.from < c.to ? c.from < to && c.to > from : removalIn(c, from, to)));
  if (inside.length === 0) return { changed: false };
  if (inside.every((c) => c.removed === "")) return { changed: true };
  let was = text.slice(from, to);
  for (const c of [...inside].sort((a, b) => b.from - a.from)) {
    was = was.slice(0, Math.max(c.from, from) - from) + c.removed + was.slice(Math.min(c.to, to) - from);
  }
  return { changed: true, was };
};

/**
 * Removals between passages (whole passages or lines taken out), each before
 * the first passage starting at or after it. One with no words left (a
 * citation mark, a rule) isn't shown.
 */
export const removalsBetween = (
  changes: ReadonlyArray<VersionChange>,
  passages: ReadonlyArray<{ readonly from: number; readonly to: number }>,
): Array<{ readonly before: number; readonly removed: string }> =>
  changes
    .filter((c) => c.from === c.to && plainWords(c.removed) !== "" && !passages.some((p) => removalIn(c, p.from, p.to)))
    .map((c) => {
      const next = passages.findIndex((p) => p.from >= c.from);
      return { before: next < 0 ? passages.length : next, removed: c.removed };
    });

/** Plain words for a Markdown passage, for "Was: …". */
export const plainWords = (markdown: string) =>
  markdown
    .split("\n")
    .map((line) =>
      line
        .replace(/<!--.*?-->/g, "")
        .replace(/\[\^[^\]]+\](?!:)/g, "")
        .replace(/^\s*(?:[-*+]|\d+\.)\s+/, "")
        .replace(/^#+\s*/, "")
        .replace(/\*\*|__|`/g, "")
        .replace(/^\||\|$/g, "")
        .trim(),
    )
    .filter((line) => line !== "" && !/^[-|: ]+$/.test(line))
    .join(" ");
