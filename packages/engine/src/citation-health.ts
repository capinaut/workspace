import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { ANALYST_NOTES, type CitationHealth, isDraftPath, isEditablePath, isProposalPath, isThesisPath, researchPathOf } from "@capinaut/contracts";
import { checkNote, footnoteBodies, footnotes, type CheckResult, type DocumentReader, type MarkerCheck, noProviders } from "./citation-check.ts";
import type { Store } from "./store.ts";
import { isOpenProposal } from "./thesis-proposal.ts";

/**
 * A footnote's result as kept: its check, or from checks before markers were
 * judged one by one, only the footnote's result.
 */
export type FootnoteResult = CheckResult & {
  readonly markers?: ReadonlyArray<CheckResult & Partial<Pick<MarkerCheck, "key">>>;
  /** The source block that was checked; none from before it was kept. */
  readonly block?: string;
};

/**
 * A marker's result (`Marker.key`), when the check judged that marker: none for a
 * marker added, or whose passage changed, since, nor from a check before markers had keys.
 */
export const markerResult = (footnote: FootnoteResult | undefined, key: string): CheckResult | undefined =>
  footnote?.markers?.find((m) => m.key === key);

/** The states that flag a citation for the analyst: Review flagged's, and the ones a fix repairs. */
export const FLAGGED: ReadonlySet<string> = new Set(["toCheck", "broken"]);

/** A check's result as Clients see it. */
export const healthOf = (result: CheckResult): CitationHealth => ({
  state: result.state,
  detail: result.detail,
  ...(result.found !== undefined ? { found: result.found } : {}),
  ...(result.mismatch !== undefined ? { mismatch: result.mismatch } : {}),
  ...(result.source !== undefined ? { source: result.source } : {}),
  checkedAt: result.checkedAt,
});

// Citation health on the Host (docs/ui/notes-and-citations.md#citation-health):
// every evidence note, Analyst note, signed Thesis, open proposal and draft is checked when it arrives and again whenever it, or a
// calc file in its Dossier (or one an Analyst note cites), changes. Results are kept on disk by version, so
// a restart checks nothing that hasn't changed, and by source, so an edit reads only the documents of the
// citations it changed. Document text is never kept.

export interface NoteHealth {
  /** A check is running or waiting to; `byId` holds the previous results meanwhile, but not of a source that changed since. */
  readonly checking: boolean;
  readonly byId: ReadonlyMap<string, FootnoteResult>;
}

export interface CitationHealthService {
  readonly results: (dossierId: string, path: string) => NoteHealth | undefined;
  /** A file about to be made as a copy of another starts with its results, until its own check is done. */
  readonly startFrom: (dossierId: string, path: string, from: string) => void;
  readonly subscribe: (listener: () => void) => () => void;
  /** Resolves once nothing is waiting to be checked. */
  readonly idle: () => Promise<void>;
  readonly close: () => void;
}

export interface CitationHealthOptions {
  readonly store: Store;
  /** Undefined when the Host has no Data Providers. */
  readonly reader: DocumentReader | undefined;
  /** Results are kept in `<dataDir>/citation-health.json`. */
  readonly dataDir: string;
  readonly now?: () => Date;
  /** How often notes a provider couldn't be reached for are checked again. Default 15 minutes. */
  readonly retryMs?: number;
  /** How long a file checked before must go unchanged before it's checked again, so typing in it doesn't keep the Host busy. Default 0. */
  readonly settleMs?: number;
}

/** Bumped when the checks change, so saved results from older checks are redone. */
const CHECKS_VERSION = "9";

interface Saved {
  readonly version: string;
  readonly byId: Record<string, FootnoteResult>;
  /** What each source the check used was found to be, its calcs' sources too (`KeptChecks`); none from before they were kept. */
  readonly sources?: Record<string, CheckResult>;
}

const formatTime = (iso: string) => iso.slice(0, 16).replace("T", " ");

export const makeCitationHealth = (options: CitationHealthOptions): CitationHealthService => {
  const { store } = options;
  const now = options.now ?? (() => new Date());
  const reader = options.reader ?? noProviders;
  const settleMs = options.settleMs ?? 0;
  const file = join(options.dataDir, "citation-health.json");

  const saved = new Map<string, Saved>(
    existsSync(file) ? Object.entries(JSON.parse(readFileSync(file, "utf8")) as Record<string, Saved>) : [],
  );
  const save = () => {
    mkdirSync(options.dataDir, { recursive: true });
    const tmp = `${file}.tmp`;
    writeFileSync(tmp, JSON.stringify(Object.fromEntries(saved)), { mode: 0o600 });
    renameSync(tmp, file);
  };

  // Notes with a citation the provider couldn't be reached for: checked again at
  // start and every `retryMs`, though nothing changed.
  const unreachable = (entry: Saved) => Object.values(entry.byId).some((r) => r.unreachable === true);
  const retry = new Set<string>();
  const markRetries = () => {
    if (options.reader === undefined) return; // nothing to reach: retrying can't help
    for (const [key, entry] of saved) if (unreachable(entry)) retry.add(key);
  };
  markRetries();

  const listeners = new Set<() => void>();
  const notify = () => {
    for (const listener of listeners) listener();
  };

  /** The Dossiers whose calcs a note can cite: its own, or those an Analyst note's calc citations name. */
  const dossiersCited = (dossierId: string, path: string): ReadonlyArray<string> =>
    dossierId !== ANALYST_NOTES
      ? [dossierId]
      : [...new Set([...footnotes(store.fileText(dossierId, path) ?? "").values()].flatMap((fields) => fields.get("x_dossier") ?? []))].sort();

  /** A note's version for checking: its own, plus every calc file in its Dossier (or those an Analyst note cites). */
  const versionOf = (dossierId: string, path: string) => {
    const noteVersion = store.fileVersion(dossierId, path);
    if (noteVersion === undefined) return undefined;
    const calcs = dossiersCited(dossierId, path).flatMap((id) =>
      store
        .files(id)
        .filter((p) => p.startsWith("calcs/"))
        .map((p) => `${dossierId === ANALYST_NOTES ? researchPathOf(id, p) : p}@${store.fileVersion(id, p)}`),
    );
    return [`checks@${CHECKS_VERSION}`, noteVersion, ...calcs].join("|");
  };

  interface Lane {
    readonly reader: DocumentReader;
    readonly queue: Array<{ key: string; dossierId: string; path: string; version: string; due: number }>;
    running?: Promise<void> | undefined;
    /** The file being checked now, which isn't in the queue any more. */
    inHand?: string | undefined;
    /** Ends the wait for a file to rest. */
    stopWaiting: () => void;
  }
  const makeLane = (reader: DocumentReader): Lane => ({ reader, queue: [], stopWaiting: () => {} });
  // Theses, drafts and proposals are checked beside the notes, and what they cite is read first: Sign waits for them,
  // and the first check of one long note can take minutes.
  const theses = makeLane({ read: (provider, doc, locator) => reader.read(provider, doc, locator, { urgent: true }) });
  const notes = makeLane(reader);
  const lanes = [theses, notes];
  const laneOf = (path: string) => (isThesisPath(path) || isProposalPath(path) || isDraftPath(path) ? theses : notes);
  const queued = new Map<string, string>();
  let closed = false;

  const check = async (reader: DocumentReader, dossierId: string, path: string, version: string) => {
    const key = `${dossierId}/${path}`;
    const text = store.fileText(dossierId, path);
    if (text === undefined) return;
    const earlier = saved.get(key)?.sources;
    const sources: Record<string, CheckResult> = {};
    const results = await checkNote(text, {
      reader,
      calcFile: (calcPath) => store.fileText(dossierId, calcPath),
      now,
      kept: {
        get: (source) => earlier?.[`${CHECKS_VERSION}:${source}`],
        set: (source, result) => void (sources[`${CHECKS_VERSION}:${source}`] = result),
      },
    });
    // A provider that can't be reached says what the last check of the same source found.
    const previous = saved.get(key)?.byId ?? {};
    const withLast = (result: CheckResult, before: CheckResult | undefined): CheckResult =>
      result.state === "couldntCheck" && before !== undefined && before.state !== "couldntCheck" && result.unreachable === true
        ? { ...result, detail: `${result.detail} Last check ${formatTime(before.checkedAt)}: ${before.state}.` }
        : result;
    const byId: Record<string, FootnoteResult> = {};
    const blocks = footnoteBodies(text);
    for (const [id, result] of results) {
      const last = previous[id];
      const before = last?.block === undefined || last.block === blocks.get(id) ? last : undefined;
      byId[id] = {
        ...withLast(result, before),
        block: blocks.get(id),
        markers: result.markers.map((marker) => ({ ...withLast(marker, markerResult(before, marker.key)), key: marker.key })),
      };
    }
    saved.set(key, { version, byId, sources });
    save();
  };

  // A Thesis's check can take minutes after a start: a citation just fixed mustn't look broken until it's done.
  const current = new WeakMap<Saved, { readonly version: string | undefined; readonly byId: ReadonlyMap<string, FootnoteResult> }>();
  const ofSameSources = (dossierId: string, path: string, entry: Saved): ReadonlyMap<string, FootnoteResult> => {
    const version = store.fileVersion(dossierId, path);
    const known = current.get(entry);
    if (known !== undefined && known.version === version) return known.byId;
    const blocks = footnoteBodies(store.fileText(dossierId, path) ?? "");
    const byId = new Map(Object.entries(entry.byId).filter(([id, { block }]) => block === undefined || !blocks.has(id) || blocks.get(id) === block));
    current.set(entry, { version, byId });
    return byId;
  };

  const drain = async (lane: Lane) => {
    const { queue } = lane;
    // Not in the change that asked for it: that one is answered first.
    await new Promise((resolve) => setImmediate(resolve));
    while (queue.length > 0 && !closed) {
      const ready = queue.findIndex((q) => q.due <= Date.now());
      if (ready < 0) {
        const wait = Math.min(...queue.map((q) => q.due)) - Date.now();
        await new Promise<void>((resolve) => {
          const timer = setTimeout(resolve, Math.max(1, wait));
          lane.stopWaiting = () => {
            clearTimeout(timer);
            resolve();
          };
        });
        continue;
      }
      const next = queue.splice(ready, 1)[0]!;
      queued.delete(next.key);
      // Skip work a newer version has made stale.
      if (versionOf(next.dossierId, next.path) !== next.version) continue;
      lane.inHand = next.key;
      try {
        await check(lane.reader, next.dossierId, next.path, next.version);
      } catch {
        // A bug in one note's check mustn't stop the others; it's retried on its next change.
      } finally {
        lane.inHand = undefined;
      }
      notify();
    }
    lane.running = undefined;
  };

  const scan = () => {
    if (closed) return;
    let added = false;
    for (const dossierId of [...store.dossierIds(), ANALYST_NOTES]) {
      for (const path of store.files(dossierId)) {
        if (!isEditablePath(path) && !isThesisPath(path) && !isProposalPath(path)) continue;
        const key = `${dossierId}/${path}`;
        const version = versionOf(dossierId, path);
        if (version === undefined || queued.get(key) === version) continue;
        if (saved.get(key)?.version === version && !retry.has(key)) continue;
        // One the analyst has dealt with, or an Update Proposal, isn't shown.
        if (isProposalPath(path) && !isOpenProposal(store.fileText(dossierId, path) ?? "")) continue;
        retry.delete(key);
        const { queue } = laneOf(path);
        const stale = queue.findIndex((q) => q.key === key);
        if (stale >= 0) queue.splice(stale, 1);
        queue.push({ key, dossierId, path, version, due: saved.has(key) ? Date.now() + settleMs : 0 });
        queued.set(key, version);
        added = true;
      }
    }
    if (added) {
      notify();
      for (const lane of lanes) if (lane.queue.length > 0) lane.running ??= drain(lane);
    }
  };

  const unsubscribe = store.subscribe(scan);
  scan();
  const retryTimer = setInterval(() => {
    markRetries();
    scan();
  }, options.retryMs ?? 15 * 60_000);
  retryTimer.unref?.();

  return {
    results: (dossierId, path) => {
      const key = `${dossierId}/${path}`;
      const entry = saved.get(key);
      const checking = queued.has(key) || laneOf(path).inHand === key;
      if (entry === undefined && !checking) return undefined;
      return { checking, byId: entry === undefined ? new Map() : ofSameSources(dossierId, path, entry) };
    },
    startFrom: (dossierId, path, from) => {
      const entry = saved.get(`${dossierId}/${from}`);
      if (entry === undefined) return;
      // Of no version: the new file is checked all the same. An earlier signed version never is, so it can't wait for the next check to be saved.
      saved.set(`${dossierId}/${path}`, { ...entry, version: "" });
      save();
    },
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    idle: async () => {
      while (lanes.some((lane) => lane.running !== undefined)) await Promise.all(lanes.map((lane) => lane.running));
    },
    close: () => {
      closed = true;
      for (const lane of lanes) lane.stopWaiting();
      clearInterval(retryTimer);
      unsubscribe();
    },
  };
};
