/**
 * PROTOTYPE (throwaway, never merged): version history for a note.
 * Answers "Version history: going back through a note's changes"
 * (capinaut/workspace#56). The Host has no history RPC yet, so the history
 * is made up in memory from the real note: the session's text first, then a
 * change on disk, an analyst sitting and a later session, each a plain
 * string edit. Restore adds a version here too; nothing is written. The
 * analyst markers a real edit carries on disk are left out: the editor hides them.
 */
import { useSyncExternalStore } from "react";
import type { AuthorshipRange, NoteAuthor, NoteView } from "@capinaut/contracts";

export interface Version {
  readonly n: number;
  readonly at: string;
  readonly author: NoteAuthor;
  /** Who, in plain words: "You", "Claude Code session “Insurance disposal”". */
  readonly who: string;
  /** What, in plain words: "edited 3 passages". */
  readonly what: string;
  readonly device?: string;
  readonly text: string;
  readonly restoredFrom?: number;
}

// ---- Made-up history -----------------------------------------------------------

type Edit = readonly [find: string, replace: string];

const edit = (text: string, edits: ReadonlyArray<Edit>) =>
  edits.reduce((t, [find, replace]) => {
    if (!t.includes(find)) {
      console.warn("PROTOTYPE: anchor not found, edit skipped:", find.slice(0, 60));
      return t;
    }
    return t.replace(find, replace);
  }, text);

const OPEN_Q = "- What is the FY2025 domestic/foreign split of non-bank contract revenue? It was not retrieved.";
const IMPLICATIONS = "- The Bulgarian businesses grow, but at thin margins. Diversification adds little to earnings quality.";
const INSURANCE = "The disposal note was not found in the documents searched.";

const DISK: ReadonlyArray<Edit> = [[OPEN_Q, `${OPEN_Q}\n- Ask investor relations when Vratitsa's insolvency started and what DUH wrote off.`]];

const ANALYST: ReadonlyArray<Edit> = [
  [
    IMPLICATIONS,
    `${IMPLICATIONS}\n- My view: value DUH as MICB less the 21.79% minority, then take a holding discount of at least 30%. The Bulgarian businesses don't change the answer.`,
  ],
  ["  - These are immaterial. The audited figures are used.", "  - These are immaterial (under 0.1%). The audited figures are used."],
  ["page=8 (provider locator, report pp.156–158)", "page=9"],
];

const SESSION: ReadonlyArray<Edit> = [
  [INSURANCE, `${INSURANCE} It is likely in the FY2025 annual report's notes on subsidiaries, which were not read in this run.`],
];

const iso = (s: string) => new Date(s).toISOString();

export const madeUpHistory = (note: NoteView): Array<Version> => {
  const agent: NoteAuthor = note.writtenBy._tag === "Agent" ? note.writtenBy : { _tag: "Agent", harness: "claude-code" };
  const v1 = note.text;
  const v2 = edit(v1, DISK);
  const v3 = edit(v2, ANALYST);
  const v4 = edit(v3, SESSION);
  const versions: Array<Omit<Version, "n">> = [
    { at: note.writtenAt, author: agent, who: `Deep dive${note.playbook ? ` · ${note.playbook}` : ""}`, what: "wrote this note", text: v1 },
    { at: iso("2026-12-10T16:05:00"), author: { _tag: "Disk" }, who: "Changed on disk", what: "outside Capinaut, 1 passage added", text: v2 },
    { at: iso("2026-12-11T14:02:00"), author: { _tag: "Analyst", device: "studio-mac" }, who: "You", what: "edited 3 passages", device: "studio-mac", text: v3 },
    { at: iso("2026-12-12T09:15:00"), author: { _tag: "Agent", harness: "claude-code" }, who: "Session “Insurance disposal”", what: "changed 1 passage", text: v4 },
  ];
  return versions.map((v, n) => ({ ...v, n }));
};

// ---- In-memory store -----------------------------------------------------------

let versions: Array<Version> = [];
let selected = -1; // -1: now
let key = "";
const listeners = new Set<() => void>();
const emit = () => {
  snapshot = { versions, selected };
  for (const l of listeners) l();
};
let snapshot = { versions, selected };
const subscribe = (l: () => void) => (listeners.add(l), () => listeners.delete(l));

export const useHistory = (note: NoteView) => {
  if (key !== `${note.dossierId}/${note.path}`) {
    key = `${note.dossierId}/${note.path}`;
    versions = madeUpHistory(note);
    selected = -1;
    snapshot = { versions, selected };
  }
  return useSyncExternalStore(subscribe, () => snapshot);
};

export const select = (n: number) => {
  selected = n >= versions.length - 1 ? -1 : Math.max(0, n);
  emit();
};
export const step = (delta: 1 | -1) => {
  const at = selected < 0 ? versions.length - 1 : selected;
  select(at + delta);
};

export const restore = (n: number) => {
  const from = versions[n]!;
  versions = [
    ...versions,
    {
      n: versions.length,
      at: new Date().toISOString(),
      author: { _tag: "Analyst", device: "this browser" },
      who: "You",
      what: `restored the version of ${dayTime(from.at)}`,
      device: "this browser",
      text: from.text,
      restoredFrom: n,
    },
  ];
  selected = -1;
  emit();
};

// ---- Words for a finance reader ------------------------------------------------

const dayTimeFormat = new Intl.DateTimeFormat(undefined, { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
const dayFormat = new Intl.DateTimeFormat(undefined, { weekday: "long", day: "numeric", month: "long" });
const timeFormat = new Intl.DateTimeFormat(undefined, { hour: "2-digit", minute: "2-digit" });
export const dayTime = (at: string) => dayTimeFormat.format(new Date(at));
export const dayOf = (at: string) => {
  const d = new Date(at);
  const today = new Date();
  const yesterday = new Date(Date.now() - 864e5);
  return d.toDateString() === today.toDateString() ? "Today" : d.toDateString() === yesterday.toDateString() ? "Yesterday" : dayFormat.format(d);
};
export const timeOf = (at: string) => timeFormat.format(new Date(at));
export const kindOf = (a: NoteAuthor) => (a._tag === "Agent" ? "agent" : a._tag === "Analyst" ? "analyst" : "disk");

// ---- Diff ---------------------------------------------------------------------

/** LCS over tokens; good enough for a 200-line note. */
const lcs = <T,>(a: ReadonlyArray<T>, b: ReadonlyArray<T>): Array<["=" | "-" | "+", T]> => {
  const n = a.length;
  const m = b.length;
  const dp = Array.from({ length: n + 1 }, () => new Uint16Array(m + 1));
  for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) dp[i]![j] = a[i] === b[j] ? dp[i + 1]![j + 1]! + 1 : Math.max(dp[i + 1]![j]!, dp[i]![j + 1]!);
  const out: Array<["=" | "-" | "+", T]> = [];
  let i = 0;
  let j = 0;
  while (i < n && j < m) {
    if (a[i] === b[j]) out.push(["=", a[i++]!]), j++;
    else if (dp[i + 1]![j]! >= dp[i]![j + 1]!) out.push(["-", a[i++]!]);
    else out.push(["+", b[j++]!]);
  }
  while (i < n) out.push(["-", a[i++]!]);
  while (j < m) out.push(["+", b[j++]!]);
  return out;
};

export interface Hunk {
  /** Offsets of the added lines in the newer text (whole file). */
  readonly from: number;
  readonly to: number;
  readonly removed: ReadonlyArray<string>;
  readonly added: ReadonlyArray<string>;
  /** Line numbers in the newer text. */
  readonly line: number;
}

export const lineHunks = (older: string, newer: string): Array<Hunk> => {
  const ops = lcs(older.split("\n"), newer.split("\n"));
  const hunks: Array<Hunk> = [];
  let offset = 0;
  let line = 0;
  let current: { from: number; to: number; removed: Array<string>; added: Array<string>; line: number } | undefined;
  const close = () => {
    if (current) hunks.push(current);
    current = undefined;
  };
  for (const [op, text] of ops) {
    if (op === "=") {
      close();
      offset += text.length + 1;
      line++;
      continue;
    }
    current ??= { from: offset, to: offset, removed: [], added: [], line };
    if (op === "-") current.removed.push(text);
    else {
      current.added.push(text);
      offset += text.length + 1;
      current.to = offset - 1;
      line++;
    }
  }
  close();
  return hunks;
};

export const wordDiff = (older: string, newer: string) => lcs(older.split(/(\s+)/), newer.split(/(\s+)/));

/** Who wrote each line of each version: lines carried over keep their writer; a restore keeps the writers of what it brings back. */
const ownersMemo = new WeakMap<Version, Array<number>>();
const ownersOf = (all: ReadonlyArray<Version>, k: number): Array<number> => {
  const v = all[k]!;
  const memo = ownersMemo.get(v);
  if (memo) return memo;
  let owners: Array<number>;
  if (k === 0) owners = v.text.split("\n").map(() => 0);
  else if (v.restoredFrom !== undefined) owners = ownersOf(all, v.restoredFrom);
  else {
    const before = ownersOf(all, k - 1);
    owners = [];
    let i = 0;
    for (const [op] of lcs(all[k - 1]!.text.split("\n"), v.text.split("\n"))) {
      if (op === "=") owners.push(before[i++]!);
      else if (op === "-") i++;
      else owners.push(k);
    }
  }
  ownersMemo.set(v, owners);
  return owners;
};

export const authorshipOf = (all: ReadonlyArray<Version>, n: number): Array<AuthorshipRange> => {
  const owners = ownersOf(all, n);
  const ranges: Array<AuthorshipRange> = [];
  let offset = 0;
  all[n]!.text.split("\n").forEach((l, i) => {
    const v = all[owners[i]!]!;
    if (l.trim() !== "") ranges.push({ from: offset, to: offset + l.length, author: v.author, at: v.at });
    offset += l.length + 1;
  });
  return ranges;
};

/** A footnote line: changes to sources, which the reading view doesn't show inline. */
export const isSourceLine = (line: string) => /^\[\^[^\]]+\]:/.test(line);

/** Plain words for a markdown line, for "was:" and the list. */
export const plain = (line: string) =>
  line
    .replace(/<!--.*?-->/g, "")
    .replace(/\[\^[^\]]+\]/g, "")
    .replace(/^\s*(?:[-*]|\d+\.)\s+/, "")
    .replace(/^#+\s*/, "")
    .replace(/\*\*/g, "")
    .trim();
