import diff from "fast-diff";
import type { AuthorshipRange, TextChange } from "@capinaut/contracts";
import { fieldValueRange, frontMatterEnd, setStringField } from "./front-matter.ts";

// A session can't undo the analyst's text (docs/ui/notes-and-citations.md,
// "Editing while something else changes the note"). A session's write is
// read against the note as the Host has it: whatever it would delete or change
// of the analyst's text is kept, and the rest applies. Text of the analyst's
// the session never read (not yet on disk when it read the file) isn't
// something it meant to change: its words beside that text apply.
//
// The guard is for the body. In the front matter the analyst writes only the
// status line, by marking the note reviewed or draft: a session's write keeps
// it as the analyst set it, without counting it as kept text. All of an Analyst
// note is the analyst's, front matter included (`guardAnalystNote`).

const LINES = /[^\n]*\n|[^\n]+$/g;
// A number with its decimals and unit ("18.4%", "0.8x") is one word, so it is never half replaced.
const WORD = "\\p{N}+(?:[.,]\\p{N}+)*[\\p{L}\\p{N}_%]*|[\\p{L}\\p{N}_]+";
const WORDS = new RegExp(`\\r?\\n|[ \\t\\f\\v]+|${WORD}|[^\\s\\p{L}\\p{N}_]`, "gu");
const WHOLE_WORDS = new RegExp(WORD, "gu");
const FIRST = 0x100;
const SURROGATES = 0xd800;
const AFTER_SURROGATES = 0xe000;
const LAST = 0xfffd;

/** Changes turning `a` into `b`, a token at a time: each distinct token becomes one character for the diff. */
const tokenChanges = (a: string, b: string, pattern: RegExp): Array<TextChange> => {
  const codes = new Map<string, string>();
  let next = FIRST;
  const encode = (text: string) => {
    const tokens = text.match(pattern) ?? [];
    let out = "";
    for (const token of tokens) {
      let code = codes.get(token);
      if (code === undefined) {
        if (next === SURROGATES) next = AFTER_SURROGATES;
        if (next > LAST) return undefined;
        code = String.fromCharCode(next++);
        codes.set(token, code);
      }
      out += code;
    }
    return { tokens, out };
  };
  const ea = encode(a);
  const eb = encode(b);
  // Too many distinct tokens to encode: one change for the lot.
  if (ea === undefined || eb === undefined) return a === b ? [] : [{ from: 0, to: a.length, insert: b }];
  const changes: Array<TextChange> = [];
  let at = 0;
  let ia = 0;
  let ib = 0;
  let open: { from: number; to: number; insert: string } | undefined;
  for (const [op, run] of diff(ea.out, eb.out)) {
    if (op === diff.EQUAL) {
      if (open) changes.push(open);
      open = undefined;
      for (let i = 0; i < run.length; i++) at += ea.tokens[ia++]!.length;
      ib += run.length;
    } else if (op === diff.DELETE) {
      open ??= { from: at, to: at, insert: "" };
      for (let i = 0; i < run.length; i++) at += ea.tokens[ia++]!.length;
      open.to = at;
    } else {
      open ??= { from: at, to: at, insert: "" };
      for (let i = 0; i < run.length; i++) open.insert += eb.tokens[ib++]!;
    }
  }
  if (open) changes.push(open);
  return changes;
};

type Span = { readonly from: number; readonly to: number };

const visible = (text: string) => text.replace(/\s+/g, "").length;

/**
 * Lines are alike when, a word at a time, at least half of the shorter one's
 * text is unchanged: a line the analyst added to is still alike to the line
 * without their words. Blank lines are alike only to blank lines.
 */
const alike = (x: string, y: string) => {
  const vx = visible(x);
  const vy = visible(y);
  if (vx === 0 || vy === 0) return vx === vy;
  const deleted = tokenChanges(x, y, WORDS).reduce((n, w) => n + visible(x.slice(w.from, w.to)), 0);
  const unchanged = vx - deleted;
  return unchanged > 0 && unchanged * 2 >= Math.min(vx, vy);
};

/**
 * Changes turning `a` into `b`: the lines that changed; within them, each old
 * line paired with the next alike new line changes a word at a time, and the
 * rest are whole lines removed or added. Matching words across unrelated
 * lines would interleave them. In order; an insertion comes before a change
 * that starts at the same place. `line`: whole lines, added or removed.
 */
type Change = TextChange & { readonly line?: true };
const changesOf = (a: string, b: string): Array<Change> =>
  tokenChanges(a, b, LINES).flatMap((c): Array<Change> => {
    if (c.from === c.to || c.insert === "") return [{ ...c, line: true }];
    const olds = a.slice(c.from, c.to).match(LINES) ?? [];
    const news = c.insert.match(LINES) ?? [];
    const out: Array<Change> = [];
    let at = c.from;
    let next = 0;
    for (const line of olds) {
      let j = next;
      while (j < news.length && !alike(line, news[j]!)) j++;
      if (j < news.length) {
        const added = news.slice(next, j).join("");
        if (added) out.push({ from: at, to: at, insert: added, line: true });
        for (const w of tokenChanges(line, news[j]!, WORDS)) out.push({ from: at + w.from, to: at + w.to, insert: w.insert });
        next = j + 1;
      } else out.push({ from: at, to: at + line.length, insert: "", line: true });
      at += line.length;
    }
    const rest = news.slice(next).join("");
    if (rest) out.push({ from: at, to: at, insert: rest, line: true });
    return out;
  });

/** Applies sorted, non-overlapping `changes` to `text`. */
export const applyChanges = (text: string, changes: ReadonlyArray<TextChange>): string => {
  let out = "";
  let at = 0;
  for (const c of changes) {
    out += text.slice(at, c.from) + c.insert;
    at = c.to;
  }
  return out + text.slice(at);
};

/**
 * The analyst's text in `text`, each passage widened to whole words: an
 * analyst who changed "2024" to "2025" typed only the "5", but the number is
 * theirs to keep whole.
 */
const analystSpans = (text: string, authorship: ReadonlyArray<AuthorshipRange>): Array<Span> => {
  const bodyStart = frontMatterEnd(text);
  const spans = authorship
    .filter((r) => r.author._tag === "Analyst" && r.to > bodyStart && r.from < r.to)
    .map((r) => (r.from < bodyStart ? { ...r, from: bodyStart } : r))
    .sort((a, b) => a.from - b.from);
  if (spans.length === 0) return [];
  const words = [...text.matchAll(WHOLE_WORDS)].map((m) => ({ from: m.index, to: m.index + m[0].length }));
  // The word that holds `at` (starts before it and ends after), if any.
  const wordAround = (at: number) => {
    let lo = 0;
    let hi = words.length - 1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      const w = words[mid]!;
      if (w.to <= at) lo = mid + 1;
      else if (w.from >= at) hi = mid - 1;
      else return w;
    }
    return undefined;
  };
  const out: Array<{ from: number; to: number }> = [];
  // Spacing alone isn't a passage to keep.
  for (const r of spans.filter((r) => /\S/.test(text.slice(r.from, r.to)))) {
    const from = wordAround(r.from)?.from ?? r.from;
    const to = wordAround(r.to)?.to ?? r.to;
    const last = out[out.length - 1];
    if (last && from <= last.to) last.to = Math.max(last.to, to);
    else out.push({ from, to });
  }
  return out;
};

const overlap = (c: TextChange, analyst: ReadonlyArray<Span>) =>
  analyst.map((r) => ({ from: Math.max(r.from, c.from), to: Math.min(r.to, c.to) })).filter((p) => p.from < p.to);

/** The analyst passage `at` is in the middle of, if any. */
const within = (at: number, analyst: ReadonlyArray<Span>) => analyst.find((r) => r.from < at && at < r.to);

// Words added in the middle of an analyst passage change it too; whole lines added between its lines don't.
const splits = (c: Change, analyst: ReadonlyArray<Span>) => !c.line && c.from === c.to && within(c.from, analyst) !== undefined;
const touched = (changes: ReadonlyArray<Change>, analyst: ReadonlyArray<Span>) =>
  changes.reduce((n, c) => n + overlap(c, analyst).reduce((m, p) => m + p.to - p.from, 0) + (splits(c, analyst) ? 1 : 0), 0);

const shown = (char: string | undefined) => char !== undefined && /\S/.test(char);
// Text ending in `a` and text starting with `b` side by side would run together.
const joins = (a: string | undefined, b: string | undefined) =>
  shown(a) && shown(b) && !/[(\[{"'\u2018\u201c/]/.test(a!) && !/[.,;:!?)\]}%"'\u2019\u201d/]/.test(b!);

/**
 * `changes` without what they'd delete of the analyst's text. `unread`: the parts of their
 * passages the session never read; words it wrote over or next to those go beside them.
 */
const keeping = (
  text: string,
  changes: ReadonlyArray<Change>,
  analyst: ReadonlyArray<Span>,
  unread: ReadonlyArray<Span>,
): Array<TextChange> => {
  const read = (p: Span) => !unread.some((u) => u.from < p.to && p.from < u.to);
  const out: Array<TextChange> = [];
  // Text moved past an analyst passage, held until the changes before it are out, so the
  // changes stay in order.
  const later: Array<TextChange> = [];
  const flush = (upTo: number) => {
    while (later.length && later[0]!.from <= upTo) out.push(later.shift()!);
  };
  const push = (change: TextChange) => {
    flush(change.from);
    out.push(change);
  };
  const defer = (change: TextChange) => {
    const at = later.findIndex((l) => l.from > change.from);
    later.splice(at < 0 ? later.length : at, 0, change);
  };
  const starts = new Set(analyst.map((r) => r.from));
  const ends = new Set(analyst.map((r) => r.to));
  // The character the result has just before `at` in `text`, and where it is in `text` (-1: the session's).
  const before = (at: number): { readonly char: string; readonly index: number } | undefined => {
    flush(at);
    for (let k = out.length - 1; k >= 0 && out[k]!.to === at; k--) {
      const last = out[k]!;
      if (last.insert) return { char: last.insert[last.insert.length - 1]!, index: -1 };
      at = last.from;
    }
    return at > 0 ? { char: text[at - 1]!, index: at - 1 } : undefined;
  };
  // New lines the session wrote within the analyst's passage go after it.
  const after = (at: number) => within(at, analyst)?.to ?? at;
  for (const c of changes) {
    const pieces = overlap(c, analyst);
    if (splits(c, analyst)) {
      // Words added within the analyst's passage don't apply, unless next to words of theirs the
      // session didn't read: then they follow those. New lines follow the passage.
      const next = unread.find((u) => u.from <= c.from && c.from <= u.to);
      const breakAt = c.insert.indexOf("\n");
      let moved = next ? c.insert : breakAt >= 0 ? c.insert.slice(breakAt) : "";
      const to = next ? next.to : within(c.from, analyst)!.to;
      // Spaced from the analyst's words on both sides, without doubling a space.
      if (/[ \t]/.test(text[to] ?? "")) moved = moved.replace(/[ \t]+$/, "");
      if (moved && joins(moved[moved.length - 1], text[to])) moved += " ";
      if (moved) defer({ from: to, to, insert: joins(text[to - 1], moved[0]) ? ` ${moved}` : moved });
      continue;
    }
    if (pieces.length === 0) {
      let insert = c.insert;
      const left = insert ? { char: insert[insert.length - 1]!, index: -1 } : before(c.from);
      // Lines the session adds start a line, also after a kept passage of the analyst's.
      if (c.line && c.from === c.to && insert) {
        const prior = before(c.from);
        if (prior && prior.char !== "\n" && ends.has(prior.index + 1)) insert = `\n${insert}`;
      }
      // The line break before a passage of the analyst's that starts a line stays, so it isn't
      // joined to the line above.
      if (c.from < c.to && starts.has(c.to) && text[c.to - 1] === "\n" && left && left.char !== "\n") insert += "\n";
      // Deleted next to an analyst passage: one line break or space stays, if there was one, so
      // what's left isn't run into it.
      const gone = text.slice(c.from, c.to);
      if (!insert && (ends.has(c.from) || starts.has(c.to)) && /\s/.test(gone) && joins(before(c.from)?.char, text[c.to])) {
        insert = gone.includes("\n") ? "\n" : " ";
      }
      // At the edge of an analyst passage, no doubled space, and words aren't run into it.
      if (starts.has(c.to) && /[ \t]$/.test(insert) && /[ \t]/.test(text[c.to] ?? "")) insert = insert.replace(/[ \t]+$/, "");
      if (insert && starts.has(c.to) && joins(insert[insert.length - 1], text[c.to])) insert += " ";
      if (insert && ends.has(c.from) && joins(before(c.from)?.char, insert[0])) insert = ` ${insert}`;
      push({ from: c.from, to: c.to, insert });
      continue;
    }
    const chars = pieces.reduce((n, p) => n + p.to - p.from, 0);
    if (chars === c.to - c.from) {
      // Only the analyst's text replaced. Text the session never read: its words go before it.
      if (!pieces.every(read)) {
        if (/\S/.test(c.insert)) {
          const insert = joins(c.insert[c.insert.length - 1], text[c.from]) ? `${c.insert} ` : c.insert;
          push({ from: c.from, to: c.from, insert: joins(before(c.from)?.char, insert[0]) ? ` ${insert}` : insert });
        }
        continue;
      }
      // A replacement of their words doesn't apply. New lines the session wrote in its place (from
      // its first line break on) follow it.
      const breakAt = c.insert.indexOf("\n");
      if (breakAt >= 0) {
        const lines = c.insert.slice(text.slice(c.from, c.to).endsWith("\n") ? breakAt + 1 : breakAt);
        if (lines) defer({ from: after(c.to), to: after(c.to), insert: lines });
      }
      continue;
    }
    // The session's text goes where the change starts. Only its own text is deleted, and not the
    // spaces and line breaks around the analyst's, so their passage keeps its place in the lines.
    let at = c.from;
    // Spacing alone adds nothing beside the kept passage and the line breaks kept around it.
    let insert = /\S/.test(c.insert) ? c.insert : "";
    const drop = (from: number, to: number) => {
      const gone = text.slice(from, to);
      const deletes = from < to && /\S/.test(gone);
      // Within the analyst's passage: placed after the passage it would split.
      if (!deletes && insert && within(from, analyst)) return;
      // Placed after a word (deferred past a passage it would split): not run into it.
      if (insert && joins(before(from)?.char, insert[0])) insert = ` ${insert}`;
      if (deletes && !insert) {
        // A kept passage that now starts or ends a line has no space there: the spaces of theirs
        // next to it go too, within this change and only up to their text.
        const lead = before(from)?.char;
        const theirs = (i: number) => analyst.some((r) => r.from <= i && i < r.to);
        if (lead === undefined || lead === "\n") {
          let k = to;
          while (k < c.to && /[ \t]/.test(text[k]!) && theirs(k)) k++;
          if (k > to && k < c.to && /\S/.test(text[k]!) && theirs(k)) to = k;
        }
        if (text[to] === "\n") {
          const floor = Math.max(c.from, out[out.length - 1]?.to ?? 0);
          let k = from;
          while (k > floor && /[ \t]/.test(text[k - 1]!) && theirs(k - 1)) k--;
          if (k < from && k > floor && /\S/.test(text[k - 1]!) && theirs(k - 1)) from = k;
        }
      }
      const right = text[deletes ? to : from];
      const left = insert ? insert[insert.length - 1] : before(from)?.char;
      if (deletes) {
        // What's left on either side isn't run together: one line break or space stays, if there was one.
        const gap = joins(left, right) && /\s/.test(gone) ? (gone.includes("\n") ? "\n" : " ") : "";
        push({ from, to, insert: insert + gap });
      } else if (insert) push({ from, to: from, insert: joins(left, right) ? `${insert} ` : insert });
      insert = "";
    };
    for (const p of pieces) {
      drop(at, p.from);
      at = p.to;
    }
    // The line break that ends the kept passage's line stays, so it doesn't run into what follows.
    const lineEnd = text.indexOf("\n", at);
    if (lineEnd >= 0 && lineEnd < c.to) {
      drop(at, lineEnd);
      drop(lineEnd + 1, c.to);
    } else drop(at, c.to);
  }
  flush(Infinity);
  return out;
};

/**
 * Changes turning `text` into `next`, read without the `passages` (the analyst's, sorted, which
 * the session never read): they stay where they are, with the session's changes around them, and
 * aren't matched against its words.
 */
const around = (text: string, passages: ReadonlyArray<Span>, next: string): Array<Change> => {
  let without = "";
  let at = 0;
  // Where each passage was taken out of `without`, and how long it was.
  const cuts: Array<{ readonly at: number; readonly length: number }> = [];
  for (const p of passages) {
    without += text.slice(at, p.from);
    cuts.push({ at: without.length, length: p.to - p.from });
    at = p.to;
  }
  without += text.slice(at);
  // A place in `without` is in `text` after the passages cut before it (`past`: and at it).
  const place = (i: number, past = false) => i + cuts.reduce((n, c) => (c.at < i || (past && c.at === i) ? n + c.length : n), 0);
  // At a cut, the session's words go before the passage; its new lines, and what it deletes or
  // replaces after the cut, after it.
  // Insertions at one place stay together, on the side the first takes.
  let side: { readonly at: number; readonly past: boolean } | undefined;
  return changesOf(without, next).map((c) => {
    if (c.from === c.to) {
      if (side?.at !== c.from) side = { at: c.from, past: c.insert.startsWith("\n") };
      const at = place(c.from, side.past);
      return { ...c, from: at, to: at };
    }
    side = undefined;
    return { ...c, from: place(c.from, true), to: place(c.to) };
  });
};

/** A version of the note: its text and who wrote what in it. */
export interface Version {
  readonly text: string;
  readonly authorship: ReadonlyArray<AuthorshipRange>;
}

export interface Guarded {
  /**
   * The changes apply to `seen` (they meet nothing changed since, and merge cleanly with it), not
   * to the note as the Host has it.
   */
  readonly onSeen: boolean;
  /** The write as changes, without what it would undo of the analyst's text. */
  readonly changes: ReadonlyArray<TextChange>;
  /** Analyst characters the session read and its write would have deleted or changed; 0 when none. */
  readonly kept: number;
}

/** `next` with the status the analyst set in `current`'s front matter, when they set it. */
const keepingStatus = (current: Version, next: string): string => {
  const range = fieldValueRange(current.text, "status");
  if (range === undefined || range.from === range.to) return next;
  const theirs = current.authorship.some((r) => r.author._tag === "Analyst" && r.from <= range.from && r.to >= range.to);
  const value = current.text.slice(range.from, range.to);
  const now = fieldValueRange(next, "status");
  if (!theirs || (now !== undefined && next.slice(now.from, now.to) === value)) return next;
  return setStringField(next, "status", value);
};

/**
 * A session's write `written`, as changes to `current`, the note as the Host
 * has it, keeping the status the analyst set. `seen`: the version the session
 * could have read, last on disk; the same unless the analyst's latest edits
 * wait to be written. A write that leaves alone what changed since `seen`,
 * and the analyst's text in it, applies to `seen` as it is.
 */
export const guardSessionWrite = (current: Version, written: string, seen: Version = current): Guarded => {
  const next = keepingStatus(current, written);
  const plain = (changes: ReadonlyArray<Change>): Array<TextChange> => changes.map(({ from, to, insert }) => ({ from, to, insert }));
  // What's in `current` that wasn't in `seen`: text added since the session read the file.
  const added: Array<Span> = [];
  if (seen !== current) {
    const wrote = changesOf(seen.text, next);
    const since = changesOf(seen.text, current.text);
    // Changes meet when they overlap, or one is an insertion where the other starts or ends.
    const meets = wrote.some((w) =>
      since.some((c) => (w.from === w.to || c.from === c.to ? w.from <= c.to && c.from <= w.to : w.from < c.to && c.from < w.to)),
    );
    if (!meets && touched(wrote, analystSpans(seen.text, seen.authorship)) === 0) return { onSeen: true, changes: plain(wrote), kept: 0 };
    let shift = 0;
    for (const c of since) {
      if (c.insert) added.push({ from: c.from + shift, to: c.from + shift + c.insert.length });
      shift += c.insert.length - (c.to - c.from);
    }
  }
  const analyst = analystSpans(current.text, current.authorship);
  // The parts of their passages added since; all of a passage when what's left of it is spacing.
  const unread = analyst.flatMap((p) => {
    const parts = added.flatMap((a) => (a.from < p.to && p.from < a.to ? [{ from: Math.max(a.from, p.from), to: Math.min(a.to, p.to) }] : []));
    let rest = current.text.slice(p.from, p.to);
    for (const part of [...parts].reverse()) rest = rest.slice(0, part.from - p.from) + rest.slice(part.to - p.from);
    return parts.length && !/\S/.test(rest) ? [p] : parts;
  });
  const changes = unread.length ? around(current.text, unread, next) : changesOf(current.text, next);
  const touching = touched(changes, analyst);
  // Untouched, and nothing the session's words could run into: the write as it is.
  if (touching === 0 && unread.length === 0) return { onSeen: false, changes: plain(changes), kept: 0 };
  // Nothing of theirs now in the note was touched: nothing kept, whatever the write would have done to `seen`.
  const kept = touching === 0 ? 0 : seen === current ? touching : touched(changesOf(seen.text, next), analystSpans(seen.text, seen.authorship));
  return { onSeen: false, changes: keeping(current.text, changes, analyst, unread), kept };
};

/** A write's body. Front matter no longer first in it (a title put above, its first `---` gone) isn't body either. */
const withoutHead = (written: string, head: string): string => {
  const end = frontMatterEnd(written);
  if (end > 0 || head.trim() === "") return written.slice(end);
  const lines = head.trimEnd();
  for (const known of [lines, lines.slice(lines.indexOf("\n") + 1)]) {
    const at = written.indexOf(known);
    if (at >= 0) return written.slice(0, at) + written.slice(at + known.length).replace(/^\r?\n/, "");
  }
  // Changed as well: the block that starts as it does.
  const [, first = ""] = head.split(/\r?\n/);
  const block = /^---\r?\n([^\r\n]*)\r?\n(?:[\s\S]*?\r?\n)?---(?:\r?\n|$)/m.exec(written);
  return block !== null && first !== "" && block[1] === first ? written.slice(0, block.index) + written.slice(block.index + block[0].length) : written;
};

/**
 * The same for an Analyst note, which only the analyst writes: what another editor wrote in it is
 * theirs too, and its front matter stays as it is. Lines the session added come in as its own.
 */
export const guardAnalystNote = (current: Version, written: string, seen: Version = current): Guarded => {
  const theirs = (version: Version): Version => ({
    text: version.text,
    get authorship() {
      return version.authorship.map((r) => (r.author._tag === "Disk" ? { ...r, author: { _tag: "Analyst" as const } } : r));
    },
  });
  const headOf = (text: string) => text.slice(0, frontMatterEnd(text));
  const head = headOf(current.text);
  const body = withoutHead(written, headOf(seen.text));
  const next = head + (head !== "" && body !== "" && !head.endsWith("\n") ? "\n" : "") + body;
  const changed = tokenChanges(headOf(seen.text), headOf(written), LINES).reduce((n, c) => n + Math.max(c.to - c.from, c.insert.length), 0);
  const now = theirs(current);
  const guarded = guardSessionWrite(now, next, seen === current ? now : theirs(seen));
  return { ...guarded, kept: guarded.kept + changed };
};
