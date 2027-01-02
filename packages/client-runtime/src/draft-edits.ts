/**
 * The analyst's changes to a Thesis draft's fields on their way to the Host
 * (docs/ui/slice-3.md#3-go-through-the-draft-at-the-desk): sent once typing
 * stops (the Host writes the file within a second of that), one at a time and in the order they were made. What's
 * typed is kept until the Host has it: through a dropped connection, and when
 * the Host refuses it.
 */
import type { RequestId, ThesisEdit } from "@capinaut/contracts";
import { newRequestId } from "./command.ts";

export type DraftEditResult =
  | { readonly ok: true; readonly value: { readonly id?: string | undefined } }
  | { readonly ok: false; readonly error: { readonly _tag: string; readonly reason?: string } };

export interface DraftEditsState {
  /** By `editKey`: what isn't in the file yet. `problem`: why the Host refused it; the next change to the field tries again. */
  readonly waiting: ReadonlyMap<string, { readonly edit: ThesisEdit; readonly problem?: string }>;
}

export interface DraftEditsOptions {
  /** Makes the change in the draft, which it makes first if there's none. */
  readonly send: (edit: ThesisEdit, requestId: RequestId) => Promise<DraftEditResult>;
  readonly problemOf: (error: { readonly _tag: string; readonly reason?: string }) => string;
  readonly delayMs?: number;
  readonly retryMs?: number;
}

export interface DraftEdits {
  readonly getSnapshot: () => DraftEditsState;
  readonly subscribe: (listener: () => void) => () => void;
  /** A change while typing: waits for the typing to stop. */
  readonly typed: (edit: ThesisEdit) => void;
  /** A change that's whole, e.g. a pick from a list: sent now, after those before it. */
  readonly made: (edit: ThesisEdit) => Promise<DraftEditResult>;
  /** Sends what's waiting now; done when the Host has all of it, or refused some. */
  readonly flush: () => Promise<void>;
  /** Forgets what's waiting: the draft was discarded. */
  readonly clear: () => void;
  /** The desk closed: what's waiting is still sent. */
  readonly close: () => void;
}

/** Which field an edit is of: a later one of the same field takes its place. */
export const editKey = (edit: ThesisEdit): string => {
  switch (edit._tag) {
    case "SetField":
      return `field/${edit.field}`;
    case "SetNoFairValue":
      return "noFairValue";
    case "SetItem":
      return `${edit.list}/${edit.id}/${edit.field}`;
    case "SetCites":
      return `cites/${typeof edit.of === "string" ? edit.of : `${edit.of.list}/${edit.of.id}`}`;
    case "AddItem":
      return `add/${edit.list}`;
    case "RemoveItem":
      return `remove/${edit.list}/${edit.id}`;
    case "SetAnswer":
    case "SkipQuestion":
      return `question/${edit.id}`;
  }
};

interface Entry {
  readonly key: string;
  readonly edit: ThesisEdit;
  readonly requestId: RequestId;
  readonly settle: Array<(result: DraftEditResult) => void>;
}

export const makeDraftEdits = ({ send, problemOf, delayMs = 300, retryMs = 1000 }: DraftEditsOptions): DraftEdits => {
  let queue: ReadonlyArray<Entry> = [];
  let refused: ReadonlyMap<string, { readonly edit: ThesisEdit; readonly problem: string }> = new Map();
  let sending: Entry | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let idle: Array<() => void> = [];
  let snapshot: DraftEditsState = { waiting: new Map() };
  const listeners = new Set<() => void>();

  const publish = () => {
    snapshot = { waiting: new Map([...refused, ...(sending ? [[sending.key, { edit: sending.edit }] as const] : []), ...queue.map((e) => [e.key, { edit: e.edit }] as const)]) };
    for (const listener of listeners) listener();
  };
  const settled = (entry: Entry, result: DraftEditResult) => {
    sending = undefined;
    if (!result.ok && !queue.some((e) => e.key === entry.key)) refused = new Map([...refused, [entry.key, { edit: entry.edit, problem: problemOf(result.error) }]]);
    publish();
    for (const settle of entry.settle) settle(result);
    next();
  };
  const transmit = (entry: Entry) => {
    send(entry.edit, entry.requestId).then(
      (result) => {
        if (sending !== entry) return;
        // Not lost: sent again, as the same request, until the Host is back.
        if (!result.ok && result.error._tag === "Disconnected") setTimeout(() => sending === entry && transmit(entry), retryMs);
        else settled(entry, result);
      },
      () => sending === entry && settled(entry, { ok: false, error: { _tag: "Defect" } }),
    );
  };
  const next = () => {
    if (sending !== undefined || timer !== undefined) return;
    const [first, ...rest] = queue;
    if (first === undefined) {
      const done = idle;
      idle = [];
      for (const resolve of done) resolve();
      return;
    }
    queue = rest;
    sending = first;
    transmit(first);
  };
  const add = (edit: ThesisEdit, settle: Entry["settle"]) => {
    const key = editKey(edit);
    const entry: Entry = { key, edit, requestId: newRequestId(), settle };
    const before = queue.find((e) => e.key === key);
    // Two added items are two; any other field has the last thing said of it, in its place in the order.
    queue = before === undefined || edit._tag === "AddItem" ? [...queue, entry] : queue.map((e) => (e === before ? { ...entry, settle: [...before.settle, ...settle] } : e));
    refused = new Map([...refused].filter(([k]) => k !== key));
    publish();
  };
  const now = () => {
    clearTimeout(timer);
    timer = undefined;
    next();
  };
  const flush = () =>
    new Promise<void>((resolve) => {
      idle.push(resolve);
      now();
    });

  return {
    getSnapshot: () => snapshot,
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    typed: (edit) => {
      add(edit, []);
      clearTimeout(timer);
      timer = setTimeout(now, delayMs);
    },
    made: (edit) =>
      new Promise((resolve) => {
        add(edit, [resolve]);
        now();
      }),
    flush,
    clear: () => {
      clearTimeout(timer);
      timer = undefined;
      const dropped = [...(sending ? [sending] : []), ...queue];
      queue = [];
      refused = new Map();
      sending = undefined;
      publish();
      for (const entry of dropped) for (const settle of entry.settle) settle({ ok: false, error: { _tag: "Discarded" } });
      next();
    },
    close: now,
  };
};
