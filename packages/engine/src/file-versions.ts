import type { NoteAuthor, NoteStatus } from "@capinaut/contracts";

// A file's versions (docs/ui/slice-2.md#3-go-back-through-a-notes-changes):
// its changes grouped the way the analyst thinks of them. One per sitting
// of the analyst's (a device's edits until a 10-minute pause or leaving the
// note), one per Harness session that wrote it, one per change on disk, and
// one per restore, review mark or Field Note made private or not. A version is a run of consecutive changes, so each ends
// at a point in history the file can be shown at.

/** What the Host writes in each change's message. */
export interface ChangeMessage {
  readonly author: NoteAuthor;
  /** The analyst's sitting the change belongs to; older changes don't have one. */
  readonly sitting?: string;
  /** The version this change put back. */
  readonly restored?: string;
  /** The analyst marked the note reviewed, or set it back to draft (docs/ui/slice-2.md#4-mark-reviewed). */
  readonly review?: NoteStatus;
  /**
   * With `review: "reviewed"`: the markers that were flagged when the analyst marked it, as
   * `<footnote>#<passage hash>` (`Marker.key`, citation-check.ts) when `byMarker`; marks from
   * before markers were judged one by one list footnotes.
   */
  readonly flagged?: ReadonlyArray<string>;
  /** With `review: "reviewed"`: `flagged` lists markers by key, not footnotes. */
  readonly byMarker?: boolean;
  /** With `review: "reviewed"`: the version the analyst saw when marking (the file's heads then). */
  readonly seen?: ReadonlyArray<string>;
  /** The file moved (a Field Note made private, or no longer): where it went, from its Dossier's folder. */
  readonly moved?: string;
}

export interface ChangeExtra {
  readonly requestId?: string | undefined;
  readonly sitting?: string | undefined;
  readonly restored?: string | undefined;
  readonly review?: NoteStatus | undefined;
  readonly flagged?: ReadonlyArray<string> | undefined;
  readonly byMarker?: boolean | undefined;
  readonly seen?: ReadonlyArray<string> | undefined;
  readonly moved?: string | undefined;
}

export const writeChangeMessage = (author: NoteAuthor, extra: ChangeExtra = {}) =>
  JSON.stringify({
    ...(author._tag === "Agent"
      ? { who: "agent", harness: author.harness, ...(author.sessionId ? { session: author.sessionId } : {}) }
      : author._tag === "Analyst"
        ? { who: "analyst", ...(author.device ? { device: author.device } : {}) }
        : { who: "disk" }),
    ...(extra.requestId ? { request: extra.requestId } : {}),
    ...(extra.sitting ? { sitting: extra.sitting } : {}),
    ...(extra.restored ? { restored: extra.restored } : {}),
    ...(extra.review ? { review: extra.review } : {}),
    ...(extra.review === "reviewed" ? { flagged: [...(extra.flagged ?? [])], ...(extra.byMarker ? { markers: true } : {}) } : {}),
    ...(extra.review === "reviewed" && extra.seen ? { seen: [...extra.seen] } : {}),
    ...(extra.moved ? { moved: extra.moved } : {}),
  });

export const readChangeMessage = (message: string | null): ChangeMessage => {
  const record = (message ? JSON.parse(message) : {}) as {
    who?: string; harness?: string; session?: string; device?: string; sitting?: string; restored?: string;
    review?: string; flagged?: unknown; markers?: unknown; seen?: unknown; moved?: string;
  };
  const author: NoteAuthor =
    record.who === "agent"
      ? { _tag: "Agent", harness: record.harness ?? "unknown", ...(record.session ? { sessionId: record.session } : {}) }
      : record.who === "analyst"
        ? { _tag: "Analyst", ...(record.device ? { device: record.device } : {}) }
        : { _tag: "Disk" };
  const review = record.review === "reviewed" || record.review === "draft" ? record.review : undefined;
  const strings = (value: unknown) => (Array.isArray(value) ? value.filter((v): v is string => typeof v === "string") : []);
  const flagged = strings(record.flagged);
  const seen = strings(record.seen);
  return {
    author,
    ...(record.sitting ? { sitting: record.sitting } : {}),
    ...(record.restored ? { restored: record.restored } : {}),
    ...(review
      ? { review, ...(review === "reviewed" ? { flagged, ...(record.markers === true ? { byMarker: true } : {}) } : {}), ...(seen.length ? { seen } : {}) }
      : {}),
    ...(record.moved ? { moved: record.moved } : {}),
  };
};

/** The parts of an Automerge change's metadata grouping needs. */
export interface ChangeMeta {
  readonly hash: string;
  readonly deps: ReadonlyArray<string>;
  /** Seconds since the epoch. */
  readonly time: number;
  readonly message: string | null;
}

export interface FileVersion {
  /** The hash of its first change: it stays the same while a sitting grows. */
  readonly id: string;
  readonly author: NoteAuthor;
  readonly startedAt: string;
  /** Its last change. */
  readonly at: string;
  /** The file's heads before it; empty for the version that created the file. */
  readonly before: ReadonlyArray<string>;
  /** The file's heads after its last change: the file as it was at this version. */
  readonly heads: ReadonlyArray<string>;
  /** The version it put back. */
  readonly restored?: string;
  /** The analyst marked the note reviewed, or set it back to draft. */
  readonly review?: NoteStatus;
  /** Where the file went, from its Dossier's folder: a Field Note made private, or no longer. */
  readonly moved?: string;
}

/** Without a sitting id (changes made before sittings were recorded), a pause this long ends one. */
export const SITTING_PAUSE_SECONDS = 600;

/** Changes with the same key may share a version; disk changes, restores, review marks and moves never do. */
const keyOf = (m: ChangeMessage) =>
  m.restored !== undefined || m.review !== undefined || m.moved !== undefined
    ? undefined
    : m.author._tag === "Analyst"
      ? `analyst/${m.author.device ?? ""}/${m.sitting ?? ""}`
      : m.author._tag === "Agent"
        ? `agent/${m.author.harness}/${m.author.sessionId ?? ""}`
        : undefined;

/** Whether the key names the sitting or session itself, so no time window is needed. */
const named = (m: ChangeMessage) => (m.author._tag === "Analyst" ? m.sitting !== undefined : m.author._tag === "Agent" && m.author.sessionId !== undefined);

/**
 * Groups changes, in the order Automerge stores them (each after its
 * dependencies), into versions, oldest first. Also returns which version
 * each change is in. A change without a message (the empty one that
 * creates a document) joins the version it falls in, or none. A version
 * also ends where the analyst saw the file when they marked it reviewed, so
 * History can show exactly what they reviewed, and at `ends`, the changes a
 * signed Thesis rests on.
 */
export const groupVersions = (changes: ReadonlyArray<ChangeMeta>, ends: ReadonlySet<string> = new Set()): { versions: Array<FileVersion>; versionOf: Map<string, string> } => {
  const versions: Array<FileVersion> = [];
  const versionOf = new Map<string, string>();
  const heads = new Set<string>();
  const reviewedAt = new Set<string>(ends);
  for (const change of changes) {
    const message = change.message ? readChangeMessage(change.message) : undefined;
    if (message?.review === "reviewed") for (const hash of message.seen ?? []) reviewedAt.add(hash);
  }
  let run: { id: string; key: string | undefined; message: ChangeMessage; first: number; last: number; before: Array<string> } | undefined;
  const close = () => {
    if (!run) return;
    versions.push({
      id: run.id,
      author: run.message.author,
      startedAt: new Date(run.first * 1000).toISOString(),
      at: new Date(run.last * 1000).toISOString(),
      before: run.before,
      heads: [...heads].sort(),
      ...(run.message.restored ? { restored: run.message.restored } : {}),
      ...(run.message.review ? { review: run.message.review } : {}),
      ...(run.message.moved ? { moved: run.message.moved } : {}),
    });
    run = undefined;
  };
  for (const change of changes) {
    if (change.message) {
      const message = readChangeMessage(change.message);
      const key = keyOf(message);
      const joins =
        run !== undefined && key !== undefined && run.key === key &&
        (named(message) || change.time - run.last <= SITTING_PAUSE_SECONDS);
      if (!joins) {
        close();
        run = { id: change.hash, key, message, first: change.time, last: change.time, before: [...heads].sort() };
      }
      run!.last = Math.max(run!.last, change.time);
      versionOf.set(change.hash, run!.id);
    } else if (run) {
      versionOf.set(change.hash, run.id);
    }
    for (const dep of change.deps) heads.delete(dep);
    heads.add(change.hash);
    if (reviewedAt.has(change.hash)) close();
  }
  close();
  return { versions, versionOf };
};

// ---- What a version changed --------------------------------------------------

/**
 * A change between two texts: `from`–`to` (UTF-16 offsets into the newer
 * text) is new, and `removed` is the older text that stood there. A
 * deletion has `from === to`; an insertion has `removed === ""`.
 */
export interface Hunk {
  readonly from: number;
  readonly to: number;
  readonly removed: string;
}

/** An Automerge patch on the file's `text`, as `Automerge.diff` gives it. */
export type TextPatch =
  | { readonly action: "splice"; readonly index: number; readonly value: string }
  | { readonly action: "del"; readonly index: number; readonly length: number }
  | { readonly action: "put"; readonly value: string };

/** `array.splice(at, 0, ...items)` without blowing the call stack on a large paste. */
const spliceIn = <A>(array: Array<A>, at: number, items: ReadonlyArray<A>) => {
  if (items.length < 10_000) {
    array.splice(at, 0, ...items);
    return;
  }
  const after = array.splice(at);
  for (const item of items) array.push(item);
  for (const item of after) array.push(item);
};

/**
 * Replays `patches` over `before` and returns what changed, in the newer
 * text's offsets. Text inserted and deleted again within the patches is
 * neither new nor removed.
 */
export const hunksOf = (before: string, patches: ReadonlyArray<TextPatch>): Array<Hunk> => {
  // Per character of the text so far: its code unit, whether it is new, and
  // the older text removed just before it (`gone` has one more slot, for the end).
  const chars = before.split("");
  const fresh = chars.map(() => false);
  const gone = new Array<string>(chars.length + 1).fill("");
  const remove = (index: number, length: number) => {
    let collected = "";
    for (let k = index; k < index + length; k++) collected += gone[k]! + (fresh[k] ? "" : chars[k]!);
    chars.splice(index, length);
    fresh.splice(index, length);
    gone.splice(index, length);
    gone[index] = collected + gone[index]!;
  };
  const insert = (index: number, value: string) => {
    const units = value.split("");
    if (units.length === 0) return;
    spliceIn(chars, index, units);
    spliceIn(fresh, index, units.map(() => true));
    // What was removed here stays before the new text, so it reads as the new text's old wording.
    spliceIn(gone, index, units.map(() => ""));
    gone[index] = gone[index + units.length]!;
    gone[index + units.length] = "";
  };
  for (const patch of patches) {
    if (patch.action === "put") {
      remove(0, chars.length);
      insert(0, patch.value);
    } else if (patch.action === "splice") insert(patch.index, patch.value);
    else remove(patch.index, patch.length);
  }
  const n = chars.length;
  const isFresh = (k: number) => k < n && fresh[k]!;
  const hunks: Array<Hunk> = [];
  for (let i = 0; i <= n; ) {
    if (!isFresh(i) && gone[i] === "") {
      i++;
      continue;
    }
    // A run of new text, with what was removed within it and right after it; or a lone deletion.
    const from = i;
    let to = from;
    let removed = "";
    for (;;) {
      removed += gone[i]!;
      if (!isFresh(i)) {
        i++;
        break;
      }
      to = ++i;
      if (!isFresh(i) && gone[i] === "") break;
    }
    hunks.push({ from, to, removed });
  }
  return alignHunks(chars.join(""), hunks);
};

/** Where a pure insertion or removal reads best: 2 for whole passages, 1 for whole lines. */
const alignment = (text: string, at: number, content: string) => {
  if (!content.endsWith("\n")) return 0;
  if (at === 0 || /\n[ \t]*\r?\n$/.test(text.slice(Math.max(0, at - 16), at))) return 2;
  return text[at - 1] === "\n" ? 1 : 0;
};

/**
 * Automerge's text diff (`updateText`, used for agent writes, disk changes
 * and restores) keeps the longest shared start, so a passage added before
 * one that starts alike ("The …") comes out shifted: "morrow it
 * snows.\n\nTo" in place of "Tomorrow it snows.\n\n". A pure insertion or
 * removal can slide over text equal to it; each is moved to whole passages,
 * else whole lines, where it can.
 */
const alignHunks = (text: string, hunks: ReadonlyArray<Hunk>): Array<Hunk> => {
  const aligned: Array<Hunk> = [];
  for (const [i, hunk] of hunks.entries()) aligned.push(alignHunk(text, hunk, aligned[i - 1], hunks[i + 1]));
  return aligned;
};

/**
 * One hunk moved between the one before it (already moved) and the one after
 * it (not yet), keeping a character of unchanged text from each, so hunks
 * stay in order and apart.
 */
const alignHunk = (text: string, hunk: Hunk, previous: Hunk | undefined, next: Hunk | undefined): Hunk => {
    const lo = previous === undefined ? 0 : previous.to + 1;
    const hi = next === undefined ? text.length : next.from - 1;
    if (hunk.from === hunk.to && hunk.removed !== "") {
      // A removal at `at` of `removed`: slide it as far left as it goes, then try each place rightwards.
      let at = hunk.from;
      let removed = hunk.removed;
      for (let n = 0; n < 10_000 && at > lo && text[at - 1] === removed.at(-1); n++) {
        removed = text[at - 1]! + removed.slice(0, -1);
        at--;
      }
      let best = hunk;
      let score = alignment(text, hunk.from, hunk.removed);
      for (let n = 0; n < 10_000; n++) {
        if (alignment(text, at, removed) > score) {
          best = { from: at, to: at, removed };
          score = alignment(text, at, removed);
        }
        if (at >= hi || text[at] !== removed[0]) break;
        removed = removed.slice(1) + text[at]!;
        at++;
      }
      return best;
    }
    if (hunk.removed === "" && hunk.to > hunk.from) {
      let from = hunk.from;
      let to = hunk.to;
      for (let n = 0; n < 10_000 && from > lo && text[from - 1] === text[to - 1]; n++) {
        from--;
        to--;
      }
      let best = hunk;
      let score = alignment(text, hunk.from, text.slice(hunk.from, hunk.to));
      for (let n = 0; n < 10_000; n++) {
        if (alignment(text, from, text.slice(from, to)) > score) {
          best = { from, to, removed: "" };
          score = alignment(text, from, text.slice(from, to));
        }
        if (to >= hi || text[from] !== text[to]) break;
        from++;
        to++;
      }
      return best;
    }
    return hunk;
};

/** A blank line between passages, LF or CRLF. */
export const PASSAGE_BREAK = /\r?\n[ \t]*\r?\n/;

/** The passages of `text` (stretches between blank lines, without the white space around them) as offsets. */
export const passagesOf = (text: string): Array<{ readonly from: number; readonly to: number }> => {
  const passages: Array<{ from: number; to: number }> = [];
  const breaks = new RegExp(PASSAGE_BREAK.source, "g");
  let from = 0;
  for (let match = breaks.exec(text); ; match = breaks.exec(text)) {
    const end = match === null ? text.length : match.index;
    const passage = text.slice(from, end);
    if (passage.trim() !== "") passages.push({ from: from + passage.length - passage.trimStart().length, to: end - (passage.length - passage.trimEnd().length) });
    if (match === null) return passages;
    from = match.index + match[0].length;
  }
};

export interface PassageCounts {
  readonly changed: number;
  readonly added: number;
  readonly removed: number;
}

/**
 * How many passages of the body (from `bodyStart` on) the hunks touch, and
 * how: a passage is added when all of it is new, removed when the version
 * took all of it out, and changed otherwise.
 */
export const countPassages = (text: string, bodyStart: number, hunks: ReadonlyArray<Hunk>): PassageCounts => {
  const passages = passagesOf(text)
    .filter((p) => p.to > bodyStart)
    .map((p) => ({ from: Math.max(p.from, bodyStart), to: p.to }));
  const touched = new Map<number, "added" | "changed">();
  const mark = (index: number, how: "added" | "changed") => {
    if (touched.get(index) !== "changed") touched.set(index, how);
  };
  let removed = 0;
  for (const hunk of hunks) {
    if (hunk.to <= bodyStart && hunk.from < bodyStart) continue;
    const inserted = text.slice(hunk.from, hunk.to);
    if (inserted.trim() !== "") {
      // The new text without the blank lines around it, so an append doesn't touch the passage before.
      const from = hunk.from + (inserted.length - inserted.trimStart().length);
      const to = hunk.to - (inserted.length - inserted.trimEnd().length);
      passages.forEach((p, i) => {
        if (p.from >= to || p.to <= from) return;
        mark(i, hunk.removed === "" && from <= p.from && to >= p.to ? "added" : "changed");
      });
      continue;
    }
    if (hunk.removed.trim() === "") {
      // Only white space changed. Within a passage (two spaces for one), that passage changed.
      const inside = passages.findIndex((p) => hunk.from > p.from && hunk.from < p.to);
      if (inside >= 0) {
        mark(inside, "changed");
        continue;
      }
      // Between passages it matters only when a passage was split in two or two were joined: a break
      // made or taken out. The break may sit after a line break that was there, so the passages on
      // either side are found past the white space around it.
      let from = hunk.from;
      let to = hunk.to;
      while (from > 0 && /\s/.test(text[from - 1]!)) from--;
      while (to < text.length && /\s/.test(text[to]!)) to++;
      const was = text.slice(from, hunk.from) + hunk.removed + text.slice(hunk.to, to);
      if (PASSAGE_BREAK.test(was) === PASSAGE_BREAK.test(text.slice(from, to))) continue;
      passages.forEach((p, i) => {
        if (p.to >= from && p.from <= to) mark(i, "changed");
      });
      continue;
    }
    // A removal. Within a passage it changes it; else the words it took from the end of the passage
    // before, or the start of the one after, change those, and the whole passages between are removed.
    const inside = passages.findIndex((p) => hunk.from > p.from && hunk.from < p.to);
    if (inside >= 0) {
      mark(inside, "changed");
      continue;
    }
    let parts = hunk.removed.split(PASSAGE_BREAK);
    const before = passages.findIndex((p) => p.to === hunk.from);
    const after = passages.findIndex((p) => p.from === hunk.to);
    if (before >= 0 && parts[0]!.trim() !== "") {
      mark(before, "changed");
      parts = parts.slice(1);
    }
    if (after >= 0 && parts.length > 0 && parts.at(-1)!.trim() !== "") {
      mark(after, "changed");
      parts = parts.slice(0, -1);
    }
    removed += parts.filter((part) => part.trim() !== "").length;
  }
  const counts = { changed: 0, added: 0, removed };
  for (const how of touched.values()) counts[how]++;
  return counts;
};
