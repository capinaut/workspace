import diff from "fast-diff";
import type { EditNoteResult, NoteVersion, RequestId, TextChange } from "@capinaut/contracts";
import { newRequestId } from "./command.ts";

// Editing a note (docs/ui/notes-and-citations.md): the editor holds its own
// text, and every so often what changed goes to the Host as text changes
// against the version the Client last had; the Host merges them with
// anything newer. A newer view (a session writing, another tab, a text
// editor) comes back as changes for the editor, mapped over the analyst's
// edits not sent yet, so the cursor and the typing stay where they are.
// No editor here: every Client shares this.

/** The changes that turn `a` into `b`: sorted, not overlapping, offsets into `a`. */
export const diffChanges = (a: string, b: string): Array<TextChange> => {
  const changes: Array<TextChange> = [];
  let at = 0;
  let open: { from: number; to: number; insert: string } | undefined;
  for (const [op, text] of diff(a, b)) {
    if (op === diff.EQUAL) {
      if (open !== undefined) changes.push(open);
      open = undefined;
      at += text.length;
      continue;
    }
    open ??= { from: at, to: at, insert: "" };
    if (op === diff.DELETE) {
      open.to += text.length;
      at += text.length;
    } else {
      open.insert += text;
    }
  }
  if (open !== undefined) changes.push(open);
  return changes;
};

/**
 * Applies changes (offsets into `text`, not overlapping) in one pass from the
 * start, as CodeMirror does: changes at the same offset land in their order.
 */
export const applyChanges = (text: string, changes: ReadonlyArray<TextChange>): string => {
  let out = "";
  let at = 0;
  for (const change of [...changes].sort((a, b) => a.from - b.from)) {
    out += text.slice(at, change.from) + change.insert;
    at = change.to;
  }
  return out + text.slice(at);
};

/**
 * Where offset `pos` of the base text is once `changes` are applied. With
 * `assoc` 1 it lands after an insertion at `pos`, with -1 before it.
 */
export const mapOffset = (pos: number, changes: ReadonlyArray<TextChange>, assoc: -1 | 1): number => {
  let delta = 0;
  for (const change of changes) {
    if (change.from > pos) break;
    if (change.from === change.to) {
      if (change.from === pos && assoc < 0) break;
      delta += change.insert.length;
      continue;
    }
    if (change.to <= pos) {
      delta += change.insert.length - (change.to - change.from);
      continue;
    }
    // Inside a replaced span.
    if (change.from === pos && assoc < 0) return pos + delta;
    return change.from + delta + (assoc > 0 ? change.insert.length : 0);
  }
  return pos + delta;
};

/**
 * `remote` and `local` both change the same base text; returns `remote` as
 * changes to the text with `local` applied. Where both touch the same span,
 * the local edit stays: a remote deletion doesn't remove what the analyst
 * typed, and a remote insertion goes before it.
 */
export const rebaseChanges = (remote: ReadonlyArray<TextChange>, local: ReadonlyArray<TextChange>): Array<TextChange> => {
  const out: Array<TextChange> = [];
  for (const change of remote) {
    let pieces = [{ from: change.from, to: change.to }];
    for (const mine of local) {
      pieces = pieces.flatMap((piece) => {
        if (mine.from === mine.to) {
          return piece.from < mine.from && mine.from < piece.to
            ? [
                { from: piece.from, to: mine.from },
                { from: mine.from, to: piece.to },
              ]
            : [piece];
        }
        const from = Math.max(piece.from, mine.from);
        const to = Math.min(piece.to, mine.to);
        if (from >= to) return [piece];
        return [
          ...(piece.from < from ? [{ from: piece.from, to: from }] : []),
          ...(to < piece.to ? [{ from: to, to: piece.to }] : []),
        ];
      });
    }
    const mapped = pieces
      .map((piece) => ({ from: mapOffset(piece.from, local, 1), to: mapOffset(piece.to, local, -1) }))
      .filter((piece) => piece.from < piece.to);
    if (mapped.length === 0) {
      if (change.insert !== "") {
        const at = mapOffset(change.from, local, -1);
        out.push({ from: at, to: at, insert: change.insert });
      }
      continue;
    }
    mapped.forEach((piece, i) => out.push({ ...piece, insert: i === 0 ? change.insert : "" }));
  }
  return out;
};

/*
 * Line breaks. An editor like CodeMirror keeps `\n` only, and reads `\r\n`
 * and a lone `\r` as one line break. The Host's text keeps whatever the file
 * has, mixed or not. So the editor shows the Host's text with `\n`, an edit
 * there is moved into the Host's text (a new line break written as the text
 * mostly writes them), and a change from the Host is moved into the editor's.
 */

/** The Host's text as the editor shows it. */
export const editorText = (text: string): string => (text.includes("\r") ? text.replace(/\r\n?/g, "\n") : text);

/** Where each `\r\n` of `text` starts: there the editor has one character for two. */
const pairsOf = (text: string) => {
  const pairs: Array<number> = [];
  for (let i = text.indexOf("\r\n"); i >= 0; i = text.indexOf("\r\n", i + 2)) pairs.push(i);
  return pairs;
};

/** How many of the sorted `values` are below `limit`. */
const countBelow = (values: ReadonlyArray<number>, limit: number) => {
  let lo = 0;
  let hi = values.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (values[mid]! < limit) lo = mid + 1;
    else hi = mid;
  }
  return lo;
};

/** `changes` to the editor's text, as changes to the Host's `text`. */
export const hostChanges = (text: string, changes: ReadonlyArray<TextChange>): Array<TextChange> => {
  if (!text.includes("\r")) return [...changes];
  const pairs = pairsOf(text);
  // The editor's offset of each pair, in order: the pair's offset less the pairs before it.
  const atEditor = pairs.map((at, i) => at - i);
  const toHost = (offset: number) => offset + countBelow(atEditor, offset);
  const lineBreak = pairs.length > 0 ? "\r\n" : "\n";
  return changes.map((c) => ({ from: toHost(c.from), to: toHost(c.to), insert: c.insert.replace(/\n/g, lineBreak) }));
};

/** The Host's text went from `before` to `after` by `changes`: the same, as changes to the editor's text. */
export const editorChanges = (before: string, after: string, changes: ReadonlyArray<TextChange>): Array<TextChange> =>
  before.includes("\r") || after.includes("\r") ? diffChanges(editorText(before), editorText(after)) : [...changes];

/** Ranges over the Host's `text`, as ranges over the editor's. */
export const editorRanges = <R extends { readonly from: number; readonly to: number }>(text: string, ranges: ReadonlyArray<R>): Array<R> => {
  if (!text.includes("\r\n")) return [...ranges];
  const pairs = pairsOf(text);
  const toEditor = (offset: number) => offset - countBelow(pairs, offset);
  return ranges.map((r) => ({ ...r, from: toEditor(r.from), to: toEditor(r.to) }));
};

/** What the Host has of a note, as far as editing goes. */
export interface NoteState {
  readonly text: string;
  readonly version: NoteVersion;
  readonly revision: number;
}

export type NoteSaveState =
  | { readonly _tag: "Saved" }
  | { readonly _tag: "Saving" }
  /** The Host refused an edit; what's in the editor isn't saved. */
  | { readonly _tag: "Refused"; readonly reason: string };

export type SendResult =
  | { readonly ok: true; readonly value: EditNoteResult }
  | { readonly ok: false; readonly error: { readonly _tag: string; readonly reason?: string } };

export interface NoteSyncOptions {
  /** The note as the editor opened it. */
  readonly start: NoteState;
  /** Sends one batch. The same request id is sent again until the Host answers, so it's applied once. */
  readonly send: (edit: {
    readonly requestId: RequestId;
    readonly base: NoteVersion;
    readonly changes: ReadonlyArray<TextChange>;
  }) => Promise<SendResult>;
  /** Changes made elsewhere, as offsets into the editor's text: the editor applies them. */
  readonly onRemote: (changes: ReadonlyArray<TextChange>) => void;
  readonly onSaveState?: (state: NoteSaveState) => void;
  /** How long edits gather before they're sent. Default 300 ms. */
  readonly delayMs?: number;
  /** How long to wait before sending again when the connection dropped. Default 1 s. */
  readonly retryMs?: number;
}

export interface NoteSync {
  /** The editor's whole text after the analyst's edit. */
  readonly edited: (text: string) => void;
  /** A view of the note from the Host. */
  readonly received: (view: NoteState) => void;
  readonly saveState: () => NoteSaveState;
  /** The editor closed: what's typed but not sent yet is still sent; nothing more comes in. */
  readonly close: () => void;
}

export const makeNoteSync = (options: NoteSyncOptions): NoteSync => {
  const delayMs = options.delayMs ?? 300;
  const retryMs = options.retryMs ?? 1000;
  // What the Host has; edits are sent against it. A view is newer only if its revision is higher.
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
    // A closed editor's last batch still lands, but says nothing to the next editor.
    if (!closed) options.onSaveState?.(next);
  };
  const settle = () => {
    if (saveState._tag !== "Refused") setSaveState(local === confirmed.text && inFlight === undefined ? { _tag: "Saved" } : { _tag: "Saving" });
  };

  const schedule = (ms = delayMs) => {
    if (timer !== undefined || inFlight !== undefined || saveState._tag === "Refused") return;
    timer = setTimeout(() => {
      timer = undefined;
      sendNow();
    }, ms);
  };

  const transmit = () => {
    const batch = inFlight!;
    options
      .send({ requestId: batch.requestId, base: confirmed.version, changes: batch.changes })
      .then((result) => {
        if (inFlight !== batch) return;
        if (result.ok) {
          // The Host has `base` plus this batch; any view from before it is older.
          confirmed = { text: batch.text, version: result.value.version, revision: result.value.revision - 1 };
          inFlight = undefined;
          const view = waiting;
          waiting = undefined;
          if (view !== undefined && !closed) apply(view);
          settle();
          if (local !== confirmed.text) {
            if (closed) sendNow();
            else schedule();
          }
        } else if (result.error._tag === "Disconnected") {
          // Sent again until the Host answers, even after the editor closed: the batch isn't lost.
          setTimeout(() => inFlight === batch && transmit(), retryMs);
        } else {
          inFlight = undefined;
          setSaveState({ _tag: "Refused", reason: result.error.reason ?? result.error._tag });
        }
      });
  };

  const sendNow = () => {
    // After a refusal nothing more is sent: the same edit would be refused again.
    if (inFlight !== undefined || saveState._tag === "Refused" || local === confirmed.text) return settle();
    inFlight = { text: local, requestId: newRequestId(), changes: diffChanges(confirmed.text, local) };
    setSaveState({ _tag: "Saving" });
    transmit();
  };

  const apply = (view: NoteState) => {
    if (view.revision <= confirmed.revision) return;
    const remote = diffChanges(confirmed.text, view.text);
    const forEditor = rebaseChanges(remote, diffChanges(confirmed.text, local));
    confirmed = view;
    if (forEditor.length > 0) {
      local = applyChanges(local, forEditor);
      options.onRemote(forEditor);
    }
    settle();
    if (local !== confirmed.text) schedule();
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
      if (inFlight !== undefined) {
        if (view.revision > (waiting?.revision ?? -1)) waiting = view;
        return;
      }
      apply(view);
    },
    saveState: () => saveState,
    close: () => {
      closed = true;
      if (timer !== undefined) clearTimeout(timer);
      timer = undefined;
      sendNow();
    },
  };
};
