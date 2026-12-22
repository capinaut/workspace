import diff from "fast-diff";
import type { AuthorshipRange, EditNoteResult, NoteVersion, RequestId, TextChange } from "@capinaut/contracts";
import { newRequestId } from "./command.ts";

/** Sorted, non-overlapping changes turning `a` into `b` (offsets into `a`). */
export const diffChanges = (a: string, b: string): Array<TextChange> => {
  // Skip the common prefix first: fast-diff may otherwise slide an insertion back over matching
  // text, e.g. into unchanged front matter. Never split a surrogate pair.
  let at = 0;
  while (at < a.length && a[at] === b[at]) at++;
  if (at > 0 && /[\uD800-\uDBFF]/.test(a[at - 1]!)) at--;
  const changes: Array<TextChange> = [];
  let open: { from: number; to: number; insert: string } | undefined;
  for (const [op, text] of diff(a.slice(at), b.slice(at))) {
    if (op === diff.EQUAL) {
      if (open) changes.push(open);
      open = undefined;
      at += text.length;
    } else {
      open ??= { from: at, to: at, insert: "" };
      if (op === diff.DELETE) { open.to += text.length; at += text.length; }
      else open.insert += text;
    }
  }
  if (open) changes.push(open);
  return changes;
};

/** Applies non-overlapping `changes` in one pass from the start, preserving same-offset order. */
export const applyChanges = (text: string, changes: ReadonlyArray<TextChange>): string => {
  let out = "";
  let at = 0;
  for (const c of [...changes].sort((a, b) => a.from - b.from)) {
    out += text.slice(at, c.from) + c.insert;
    at = c.to;
  }
  return out + text.slice(at);
};

/** Maps offset `pos` through `changes` (`assoc` 1 = after insertion, -1 = before). */
export const mapOffset = (pos: number, changes: ReadonlyArray<TextChange>, assoc: -1 | 1): number => {
  let delta = 0;
  for (const c of changes) {
    if (c.from > pos || (c.from === c.to && c.from === pos && assoc < 0)) break;
    if (c.to <= pos) delta += c.insert.length - (c.to - c.from);
    else return c.from === pos && assoc < 0 ? pos + delta : c.from + delta + (assoc > 0 ? c.insert.length : 0);
  }
  return pos + delta;
};

/** Rebases `remote` changes over `local` changes on the same base text, preserving local edits. */
export const rebaseChanges = (remote: ReadonlyArray<TextChange>, local: ReadonlyArray<TextChange>): Array<TextChange> => {
  const out: Array<TextChange> = [];
  for (const c of remote) {
    let pieces = [{ from: c.from, to: c.to }];
    for (const m of local) {
      pieces = pieces.flatMap((p) => {
        if (m.from === m.to) {
          return p.from < m.from && m.from < p.to ? [{ from: p.from, to: m.from }, { from: m.from, to: p.to }] : [p];
        }
        const from = Math.max(p.from, m.from);
        const to = Math.min(p.to, m.to);
        return from >= to
          ? [p]
          : [...(p.from < from ? [{ from: p.from, to: from }] : []), ...(to < p.to ? [{ from: to, to: p.to }] : [])];
      });
    }
    const mapped = pieces
      .map((p) => ({ from: mapOffset(p.from, local, 1), to: mapOffset(p.to, local, -1) }))
      .filter((p) => p.from < p.to);
    if (!mapped.length) {
      if (c.insert) {
        const at = mapOffset(c.from, local, -1);
        out.push({ from: at, to: at, insert: c.insert });
      }
    } else mapped.forEach((p, i) => out.push({ ...p, insert: i === 0 ? c.insert : "" }));
  }
  return out;
};

// Line-break mapping between LF-only editors and the Host's original line breaks.
export const editorText = (text: string): string => (text.includes("\r") ? text.replace(/\r\n?/g, "\n") : text);

const mapCrlf = (text: string, toHost: boolean) => {
  const xs: Array<number> = [];
  for (let i = text.indexOf("\r\n"); i >= 0; i = text.indexOf("\r\n", i + 2)) xs.push(toHost ? i - xs.length : i);
  if (!xs.length) return undefined;
  return (offset: number) => {
    let lo = 0;
    let hi = xs.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (xs[mid]! < offset) lo = mid + 1;
      else hi = mid;
    }
    return toHost ? offset + lo : offset - lo;
  };
};

export const hostChanges = (text: string, changes: ReadonlyArray<TextChange>, crlf = false): Array<TextChange> => {
  const map = mapCrlf(text, true);
  if (!map && !crlf) return [...changes];
  return changes.map((c) => ({ from: map ? map(c.from) : c.from, to: map ? map(c.to) : c.to, insert: c.insert.replace(/\n/g, "\r\n") }));
};

export const editorChanges = (before: string, after: string, changes: ReadonlyArray<TextChange>): Array<TextChange> =>
  before.includes("\r") || after.includes("\r") ? diffChanges(editorText(before), editorText(after)) : [...changes];

export const editorRanges = <R extends { readonly from: number; readonly to: number }>(text: string, ranges: ReadonlyArray<R>): Array<R> => {
  const map = mapCrlf(text, false);
  return map ? ranges.map((r) => ({ ...r, from: map(r.from), to: map(r.to) })) : [...ranges];
};

/** Offset where the note's body starts, after any YAML front matter (and optional BOM). */
export const bodyStartOf = (text: string): number => {
  const bom = text.startsWith("\uFEFF") ? 1 : 0;
  const close = /^---\r?\n(?:[\s\S]*?\r?\n)?---(?:\r?\n|$)/.exec(text.slice(bom))?.[0].length;
  return close === undefined ? 0 : close + bom;
};

export interface BodyBuffer {
  readonly editorBody: () => string;
  readonly hostText: () => string;
  readonly applyLocal: (typed: ReadonlyArray<TextChange>) => string;
  readonly applyRemote: (changes: ReadonlyArray<TextChange>) => Array<TextChange>;
  readonly authorship: (ranges: ReadonlyArray<AuthorshipRange>) => Array<AuthorshipRange>;
}

/**
 * Bridges a body-only LF editor with the Host's full note (front matter + original line breaks).
 * The split is made on open and on remote changes. Front matter the analyst types into a note
 * that had none stays in the editor, and a later edit inside it is refused (Reload recovers).
 */
export const makeBodyBuffer = (initial: string): BodyBuffer => {
  const start = bodyStartOf(initial);
  let front = initial.slice(0, start);
  let body = initial.slice(start);
  const fullText = () => front + body;
  return {
    editorBody: () => editorText(body),
    hostText: fullText,
    applyLocal: (typed) => {
      body = applyChanges(body, hostChanges(body, typed, front.includes("\r\n")));
      // Once text is written into a front-matter-only note without a trailing newline, absorb the
      // closing newline permanently into `front` so later deletes never cross before `bodyStart`.
      if (front && !front.endsWith("\n") && body) front += front.includes("\r\n") ? "\r\n" : "\n";
      return fullText();
    },
    applyRemote: (changes) => {
      const prev = fullText();
      const prevStart = front.length;
      const next = applyChanges(prev, changes);
      const nextStart = bodyStartOf(next);
      front = next.slice(0, nextStart);
      body = next.slice(nextStart);
      if (prevStart === nextStart && !prev.includes("\r") && !next.includes("\r") && changes.every((c) => c.from >= prevStart)) {
        return changes.map((c) => ({ from: c.from - prevStart, to: c.to - prevStart, insert: c.insert }));
      }
      return diffChanges(editorText(prev.slice(prevStart)), editorText(body));
    },
    authorship: (ranges) =>
      editorRanges(
        body,
        ranges.flatMap((r) => (r.to > front.length ? [{ ...r, from: Math.max(0, r.from - front.length), to: r.to - front.length }] : [])),
      ),
  };
};

export interface NoteState { readonly text: string; readonly version: NoteVersion; readonly revision: number }
export type NoteSaveState = { readonly _tag: "Saved" } | { readonly _tag: "Saving" } | { readonly _tag: "Refused"; readonly reason: string };
export type SendResult =
  | { readonly ok: true; readonly value: EditNoteResult }
  | { readonly ok: false; readonly error: { readonly _tag: string; readonly reason?: string } };
export interface NoteSyncOptions {
  readonly start: NoteState;
  readonly send: (edit: { readonly requestId: RequestId; readonly base: NoteVersion; readonly changes: ReadonlyArray<TextChange> }) => Promise<SendResult>;
  readonly onRemote: (changes: ReadonlyArray<TextChange>) => void;
  readonly onSaveState?: (state: NoteSaveState) => void;
  readonly delayMs?: number;
  readonly retryMs?: number;
}
export interface NoteSync {
  readonly edited: (text: string) => void;
  readonly received: (view: NoteState) => void;
  readonly saveState: () => NoteSaveState;
  readonly close: () => void;
}

export const makeNoteSync = (options: NoteSyncOptions): NoteSync => {
  const delayMs = options.delayMs ?? 300;
  const retryMs = options.retryMs ?? 1000;
  let confirmed = options.start;
  let local = options.start.text;
  let inFlight: { readonly text: string; readonly requestId: RequestId; readonly changes: ReadonlyArray<TextChange> } | undefined;
  let waiting: NoteState | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let saveState: NoteSaveState = { _tag: "Saved" };
  let closed = false;

  const setSaveState = (next: NoteSaveState) => {
    if (next._tag === saveState._tag) return;
    saveState = next;
    if (!closed) options.onSaveState?.(next);
  };
  const settle = () => {
    if (saveState._tag !== "Refused") setSaveState(local === confirmed.text && !inFlight ? { _tag: "Saved" } : { _tag: "Saving" });
  };
  const schedule = () => {
    if (timer || inFlight || saveState._tag === "Refused") return;
    timer = setTimeout(() => { timer = undefined; sendNow(); }, delayMs);
  };
  const apply = (view: NoteState) => {
    if (view.revision <= confirmed.revision) return;
    const forEditor = rebaseChanges(diffChanges(confirmed.text, view.text), diffChanges(confirmed.text, local));
    confirmed = view;
    if (forEditor.length) {
      local = applyChanges(local, forEditor);
      options.onRemote(forEditor);
    }
    settle();
    if (local !== confirmed.text) schedule();
  };
  const transmit = () => {
    const batch = inFlight!;
    options.send({ requestId: batch.requestId, base: confirmed.version, changes: batch.changes }).then((result) => {
      if (inFlight !== batch) return;
      if (result.ok) {
        confirmed = { text: batch.text, version: result.value.version, revision: result.value.revision - 1 };
        inFlight = undefined;
        const view = waiting;
        waiting = undefined;
        if (view && !closed) apply(view);
        settle();
        if (local !== confirmed.text) {
          if (closed) sendNow();
          else schedule();
        }
      } else if (result.error._tag === "Disconnected") {
        // Not lost: sent again once the Host is back, also after the editor closes.
        setTimeout(() => inFlight === batch && transmit(), retryMs);
      } else if (result.error.reason === "removed") {
        // Held until the note is restored. The Host remembers its answer to a request, so the
        // retry is a new request: this one was refused and not applied.
        const retry = { ...batch, requestId: newRequestId() };
        inFlight = retry;
        setTimeout(() => inFlight === retry && transmit(), retryMs);
      } else {
        inFlight = undefined;
        setSaveState({ _tag: "Refused", reason: result.error.reason ?? result.error._tag });
      }
    });
  };
  const sendNow = () => {
    if (inFlight || saveState._tag === "Refused" || local === confirmed.text) return settle();
    inFlight = { text: local, requestId: newRequestId(), changes: diffChanges(confirmed.text, local) };
    setSaveState({ _tag: "Saving" });
    transmit();
  };

  return {
    edited: (text) => {
      if (closed || text === local) return;
      local = text;
      if (saveState._tag !== "Refused") setSaveState({ _tag: "Saving" });
      schedule();
    },
    received: (view) => {
      if (closed) return;
      if (inFlight) { if (view.revision > (waiting?.revision ?? -1)) waiting = view; }
      else apply(view);
    },
    saveState: () => saveState,
    close: () => {
      closed = true;
      clearTimeout(timer);
      timer = undefined;
      sendNow();
    },
  };
};
