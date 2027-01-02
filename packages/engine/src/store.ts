import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import * as Automerge from "@automerge/automerge";
import { type AutomergeUrl, type DocHandle, Repo } from "@automerge/automerge-repo";
import { NodeFSStorageAdapter } from "@automerge/automerge-repo-storage-nodefs";
import { ANALYST_NOTES, type AuthorshipRange, type Listing, type NoteAuthor, type NoteStatus, placeOf, type TextChange } from "@capinaut/contracts";
import {
  type ChangeExtra, type FileVersion, groupVersions, type Hunk, hunksOf, readChangeMessage, type TextPatch, writeChangeMessage,
} from "./file-versions.ts";

/**
 * The Host's store: Automerge documents on disk, with no sync yet (that
 * arrives in slice 6). One root document lists the Dossiers and the pinned
 * ones; each Dossier is its own document.
 *
 * Every change records who made it and from which device, in the Automerge
 * change message. Clients never say who they are: the Host takes it from
 * the authenticated connection.
 */
export interface DossierRecord {
  readonly id: string;
  readonly name: string;
  readonly legalName?: string;
  readonly sector?: string;
  readonly country?: string;
  readonly lei?: string;
  /** The gateway's issuer ids (`<provider>:<issuer_id>`). */
  readonly issuerIds: ReadonlyArray<string>;
  readonly listings: ReadonlyArray<Listing>;
  readonly primaryListingId?: string;
  readonly createdAt: string;
}

/** Who made a change. In slice 1 the analyst is the only author. */
export interface Stamp {
  readonly deviceId: string;
  readonly requestId?: string;
}

export interface ChangeRecord {
  readonly who: string;
  readonly device?: string;
  readonly request?: string;
  readonly time: number;
}

interface RootDoc {
  dossiers: Record<string, { url: AutomergeUrl; issuerIds: Array<string> }>;
  pinned: Array<string>;
  /** Research folder files, keyed `<dossierId>/<path>`. Older stores don't have it yet. */
  files?: Record<string, AutomergeUrl>;
}

type DossierDoc = DossierRecord & { kind: "dossier" };

/** A file in a Dossier's folder (a note or a calc file), as Automerge text. */
interface FileDoc {
  kind: "file";
  dossierId: string;
  path: string;
  /** Where the file is, from the Dossier's folder, when that isn't `path`: a private Field Note. */
  at?: string;
  /** Every place it has been, once it has moved: a footnote names a note by where its file was. */
  places?: Array<string>;
  text: string;
  removed: boolean;
  /** Counts the analyst's review marks, so marking a note that is already reviewed is still a change. */
  reviewMarks?: number;
}

const placesIn = (doc: FileDoc, path: string): ReadonlyArray<string> => doc.places ?? [doc.at ?? path];

/** The analyst's last review mark on a file (docs/ui/slice-2.md#4-mark-reviewed). */
export interface FileReview {
  readonly status: NoteStatus;
  /** The version the analyst saw when marking (`FileVersion.id`): what they reviewed. */
  readonly version: string;
  readonly author: NoteAuthor;
  readonly at: string;
  /** What was flagged when it was marked reviewed: markers by key (`Marker.key`) when `byMarker`, else footnotes. */
  readonly flagged: ReadonlyArray<string>;
  /** False for a mark from before markers were judged one by one, whose `flagged` lists footnotes. */
  readonly byMarker: boolean;
  /** The file's heads the analyst saw when marking. */
  readonly seen: ReadonlyArray<string>;
  /** A change by someone other than the analyst that the version they saw doesn't have: a session's, or one on disk. */
  readonly changedSince: boolean;
}

/** One change to a file: who made it and when. */
export interface FileChange {
  readonly author: NoteAuthor;
  readonly at: string;
}

/** A version and the text before and after it. */
export interface VersionDiff {
  readonly version: FileVersion;
  readonly beforeText: string;
  readonly text: string;
  /** In `text`'s offsets. */
  readonly hunks: ReadonlyArray<Hunk>;
  /** The file was deleted on disk before the version, or after it. */
  readonly removedBefore: boolean;
  readonly removed: boolean;
}

export interface Store {
  readonly dossierIds: () => ReadonlyArray<string>;
  readonly dossier: (id: string) => DossierRecord | undefined;
  readonly dossierForIssuer: (issuerId: string) => string | undefined;
  readonly pinned: () => ReadonlyArray<string>;
  readonly createDossier: (record: DossierRecord, stamp: Stamp) => void;
  readonly setPinned: (id: string, pinned: boolean, stamp: Stamp) => void;
  readonly history: (id: string) => ReadonlyArray<ChangeRecord>;
  /** Paths of the Dossier's files, relative to its folder, sorted; `removed`: with those deleted on disk. */
  readonly files: (dossierId: string, options?: { readonly removed?: boolean }) => ReadonlyArray<string>;
  readonly fileText: (dossierId: string, path: string) => string | undefined;
  /** Where a file is, from its Dossier's folder: at its path, unless it moved. */
  readonly fileAt: (dossierId: string, path: string) => string;
  /** The path of the file that is (or, deleted, was) at a place in the Dossier's folder. */
  readonly pathAt: (dossierId: string, at: string) => string | undefined;
  /** The paths of the files that are, or ever were, at a place in the Dossier's folder. */
  readonly pathsEverAt: (dossierId: string, at: string) => ReadonlyArray<string>;
  /** Where a file is, and everywhere it was before. */
  readonly placesOf: (dossierId: string, path: string) => ReadonlyArray<string>;
  /** Records that the file moved, as a change by `author`; its path stays. */
  readonly moveFile: (dossierId: string, path: string, to: string, author: NoteAuthor, options?: { readonly at?: Date; readonly requestId?: string }) => void;
  /** Records the file's new text as a change by `author`; false when the text is the same. `place`: where a new file is, when not at its path. */
  readonly writeFile: (
    dossierId: string, path: string, text: string, author: NoteAuthor, at?: Date,
    options?: { readonly place?: string; readonly requestId?: string },
  ) => boolean;
  readonly removeFile: (dossierId: string, path: string, author: NoteAuthor, at?: Date) => void;
  readonly fileHeads: (dossierId: string, path: string) => ReadonlyArray<string> | undefined;
  readonly fileRevision: (dossierId: string, path: string) => number | undefined;
  readonly fileTextAt: (dossierId: string, path: string, heads: ReadonlyArray<string>) => string | undefined;
  /** Whether the version at `base` has all of the version at `heads` (it is that version or came after it). */
  readonly fileIncludes: (dossierId: string, path: string, base: ReadonlyArray<string>, heads: ReadonlyArray<string>) => boolean;
  /** Applies `changes` at `base` (merging with newer changes); idempotent by `requestId`. Returns `base` plus these changes. */
  readonly editFile: (
    dossierId: string, path: string, base: ReadonlyArray<string>, changes: ReadonlyArray<TextChange>,
    author: NoteAuthor, options?: { readonly at?: Date; readonly requestId?: string; readonly sitting?: string },
  ) => ReadonlyArray<string>;
  /** The file's heads after the change made for `requestId` since `base`, when one was: a retry finds what it did. */
  readonly madeFor: (dossierId: string, path: string, base: ReadonlyArray<string>, requestId: string) => ReadonlyArray<string> | undefined;
  /** `restored`: the version whose text this puts back. */
  readonly writeFileAt: (
    dossierId: string, path: string, base: ReadonlyArray<string>, text: string, author: NoteAuthor, at?: Date,
    /** `own`: a version of its own in History, whatever the analyst did just before. */
    options?: { readonly restored?: string; readonly requestId?: string; readonly own?: boolean },
  ) => ReadonlyArray<string>;
  /**
   * Applies `change` (the front matter's status line) to the file as it is now, as the analyst's
   * review mark of the version they saw, `seen`; idempotent by `requestId`.
   */
  readonly markReview: (
    dossierId: string, path: string, seen: ReadonlyArray<string>, change: TextChange, author: NoteAuthor,
    options: {
      readonly review: NoteStatus;
      readonly flagged?: ReadonlyArray<string>;
      /** `flagged` lists markers by key, not footnotes. */
      readonly byMarker?: boolean;
      readonly at?: Date;
      readonly requestId?: string;
    },
  ) => ReadonlyArray<string>;
  /** The analyst's last review mark; undefined when the file has none. */
  readonly fileReview: (dossierId: string, path: string) => FileReview | undefined;
  readonly fileHistory: (dossierId: string, path: string) => ReadonlyArray<FileChange>;
  /** The file's versions, oldest first (file-versions.ts). */
  readonly fileVersions: (dossierId: string, path: string) => ReadonlyArray<FileVersion>;
  /** A version of the file ends at these heads from now on, so History has it exactly as it was then. Kept for the store's life. */
  readonly endVersionAt: (dossierId: string, path: string, heads: ReadonlyArray<string>) => void;
  /** What a version changed; undefined when the file has no such version. */
  readonly versionDiff: (dossierId: string, path: string, versionId: string) => VersionDiff | undefined;
  /** Changes whenever the file does: a cache key. */
  readonly fileVersion: (dossierId: string, path: string) => string | undefined;
  /** Each run of the file's text with the change that wrote it. */
  readonly authorship: (dossierId: string, path: string) => ReadonlyArray<AuthorshipRange>;
  /** The same, as the file was at `heads`. */
  readonly authorshipAt: (dossierId: string, path: string, heads: ReadonlyArray<string>) => ReadonlyArray<AuthorshipRange>;
  /** The last text of a file that was removed; undefined when it's there or never was. */
  readonly removedText: (dossierId: string, path: string) => string | undefined;
  /** Called after any change to any document. */
  readonly subscribe: (listener: () => void) => () => void;
  /** Resolves once every change so far is on disk. */
  readonly flush: () => Promise<void>;
  readonly close: () => Promise<void>;
}

const changeOptions = (author: NoteAuthor, at: Date | undefined, extra: ChangeExtra = {}) => ({
  message: writeChangeMessage(author, extra),
  ...(at ? { time: Math.floor(at.getTime() / 1000) } : {}),
});

type Replay = {
  replayed: Automerge.Doc<FileDoc>;
  owners: ReadonlyArray<number>;
  changes: ReadonlyArray<FileChange & { readonly version: string }>;
  ranges: ReadonlyArray<AuthorshipRange>;
};

/** Inserts `count` owner indices at `at` without blowing the call stack on large pastes. */
const insertOwners = (owners: Array<number>, at: number, count: number, index: number) => {
  if (count < 10_000) {
    owners.splice(at, 0, ...new Array<number>(count).fill(index));
    return;
  }
  const after = owners.splice(at);
  owners.length = at + count;
  owners.fill(index, at);
  for (const owner of after) owners.push(owner);
};

/** Incrementally replays new file changes a version at a time, recording which version wrote each character. */
const replayAuthorship = (doc: Automerge.Doc<FileDoc>, versionOf: ReadonlyMap<string, string>, from?: Replay): Replay => {
  let replayed = from?.replayed ?? Automerge.init<FileDoc>();
  const owners = [...(from?.owners ?? [])];
  const changes = [...(from?.changes ?? [])];
  let group: { raws: Array<Uint8Array>; message: string | null; version: string | undefined; last: number } | undefined;
  const flush = () => {
    if (!group) return;
    const index =
      group.message && group.version
        ? changes.push({ author: readChangeMessage(group.message).author, at: new Date(group.last * 1000).toISOString(), version: group.version }) - 1
        : -1;
    [replayed] = Automerge.applyChanges(replayed, group.raws, {
      patchCallback: (patches) => {
        for (const p of patches) {
          if (p.path[0] !== "text") continue;
          if (p.action === "put" && p.path.length === 1) {
            owners.length = 0;
            insertOwners(owners, 0, String(p.value).length, index);
          } else if (p.action === "splice") {
            insertOwners(owners, p.path[1] as number, p.value.length, index);
          } else if (p.action === "del" && p.path.length === 2) {
            owners.splice(p.path[1] as number, p.length ?? 1);
          }
        }
      },
    });
    group = undefined;
  };
  for (const raw of Automerge.getChangesSince(doc, Automerge.getHeads(replayed))) {
    const meta = Automerge.decodeChange(raw);
    const version = meta.message ? versionOf.get(meta.hash) : undefined;
    if (group && group.version === version) {
      group.raws.push(raw);
      group.last = Math.max(group.last, meta.time);
    } else {
      flush();
      group = { raws: [raw], message: meta.message, version, last: meta.time };
    }
  }
  flush();
  const ranges: Array<AuthorshipRange> = [];
  for (let i = 0; i < owners.length; ) {
    let j = i;
    while (j < owners.length && owners[j] === owners[i]) j++;
    const change = changes[owners[i]!];
    if (change) ranges.push({ from: i, to: j, author: change.author, at: change.at, version: change.version });
    i = j;
  }
  return { replayed, owners, changes, ranges };
};

const message = (stamp: Stamp) =>
  JSON.stringify({ who: "analyst", device: stamp.deviceId, ...(stamp.requestId ? { request: stamp.requestId } : {}) });

/** Automerge can't hold `undefined`; leave such fields out. */
/** The head of the change a request made to a file since `base`, if it made one: a retry finds it. */
const madeSince = <T>(doc: Automerge.Doc<T>, base: ReadonlyArray<string>, requestId: string): Array<string> | undefined => {
  const made = Automerge.getChangesMetaSince(doc, [...base]).find(
    (c) => c.message && (JSON.parse(c.message) as { request?: string }).request === requestId,
  );
  return made && [made.hash];
};

const plain = <A>(value: A): A => JSON.parse(JSON.stringify(value)) as A;

export const openStore = async (dataDir: string): Promise<Store> => {
  const storeDir = join(dataDir, "automerge");
  mkdirSync(storeDir, { recursive: true, mode: 0o700 });
  const repo = new Repo({ storage: new NodeFSStorageAdapter(storeDir) });
  const rootFile = join(dataDir, "workspace.json");

  let root: DocHandle<RootDoc>;
  if (existsSync(rootFile)) {
    root = await repo.find<RootDoc>((JSON.parse(readFileSync(rootFile, "utf8")) as { root: AutomergeUrl }).root);
  } else {
    root = repo.create<RootDoc>();
    root.change(
      (d) => {
        d.dossiers = {};
        d.pinned = [];
      },
      { message: JSON.stringify({ who: "host" }) },
    );
    await repo.flush();
    writeFileSync(rootFile, `${JSON.stringify({ root: root.url }, null, 2)}\n`, { mode: 0o600 });
  }

  const listeners = new Set<() => void>();
  const notify = () => {
    for (const listener of listeners) listener();
  };
  const handles = new Map<string, DocHandle<DossierDoc>>();
  const watch = (id: string, handle: DocHandle<DossierDoc>) => {
    handles.set(id, handle);
    handle.on("change", notify);
  };
  for (const [id, entry] of Object.entries(root.doc().dossiers)) {
    watch(id, await repo.find<DossierDoc>(entry.url));
  }
  const fileHandles = new Map<string, DocHandle<FileDoc>>();
  for (const [key, url] of Object.entries(root.doc().files ?? {})) {
    const handle = await repo.find<FileDoc>(url);
    fileHandles.set(key, handle);
    handle.on("change", notify);
  }
  root.on("change", notify);
  /** The analyst deleting a file or putting it back is a version of its own in History, whatever they did just before. */
  const ownVersion = (author: NoteAuthor): ChangeExtra => (author._tag === "Analyst" ? { sitting: randomUUID().slice(0, 8) } : {});
  // An Analyst note names a Dossier's file by its path from the research folder: the same file, under its own key.
  const fileKey = (dossierId: string, path: string) => {
    const place = dossierId === ANALYST_NOTES ? placeOf(path) : { dossierId, path };
    return `${place.dossierId}/${place.path}`;
  };
  const authorshipCache = new Map<string, { heads: string; replay: Replay }>();
  const versionsCache = new Map<string, { heads: string; grouped: ReturnType<typeof groupVersions> }>();
  /** The versions last diffed, by their heads; a few, as each holds two texts of the file. */
  const diffCache = new Map<string, { heads: string; diff: VersionDiff }>();
  const DIFF_CACHE_SIZE = 32;

  /** A version already replayed for authorship was split: that replay starts again. */
  const replayAgain = (key: string) => {
    const replayed = authorshipCache.get(key);
    if (replayed === undefined) return;
    Automerge.free(replayed.replay.replayed);
    authorshipCache.delete(key);
  };
  const versionEnds = new Map<string, Set<string>>();
  const versionsOf = (key: string, doc: Automerge.Doc<FileDoc>) => {
    const heads = Automerge.getHeads(doc).join(",");
    const cached = versionsCache.get(key);
    if (cached?.heads === heads) return cached.grouped;
    const grouped = groupVersions(Automerge.getChangesMetaSince(doc, []), versionEnds.get(key));
    versionsCache.set(key, { heads, grouped });
    return grouped;
  };

  const authorshipOf = (dossierId: string, path: string): ReadonlyArray<AuthorshipRange> => {
    const key = fileKey(dossierId, path);
    const doc = fileHandles.get(key)?.doc();
    if (doc === undefined) return [];
    const heads = Automerge.getHeads(doc).join(",");
    const cached = authorshipCache.get(key);
    if (cached?.heads === heads) return cached.replay.ranges;
    const replay = replayAuthorship(doc, versionsOf(key, doc).versionOf, cached?.replay);
    authorshipCache.set(key, { heads, replay });
    return replay.ranges;
  };

  const docOf = (id: string) => handles.get(id)?.doc();
  const fileDoc = (dossierId: string, path: string) => fileHandles.get(fileKey(dossierId, path))?.doc();
  const changeFileAt = (
    dossierId: string, path: string, base: ReadonlyArray<string>, fn: (d: FileDoc) => void, author: NoteAuthor, at?: Date,
    extra: ChangeExtra = {},
  ) => {
    const handle = fileHandles.get(fileKey(dossierId, path));
    if (!handle) throw new Error(`No file ${dossierId}/${path}`);
    const options = changeOptions(author, at, extra);
    if ([...base].sort().join() === Automerge.getHeads(handle.doc()).sort().join()) {
      handle.change(fn, options);
      return Automerge.getHeads(handle.doc());
    }
    // Not `changeAt`: on a document loaded from storage, Automerge 3.5 can leave its in-memory
    // text wrong after it (saved bytes are right). Make the change on a copy at `base`, then apply
    // it. The copy is freed (WASM memory isn't collected); each copy adds an actor to the document.
    const copy = Automerge.clone(Automerge.view(handle.doc(), [...base]));
    try {
      const fork = Automerge.change(copy, options, fn);
      const change = Automerge.getLastLocalChange(fork);
      if (change === undefined) return base;
      handle.update((d) => Automerge.applyChanges(d, [change])[0]);
      return Automerge.getHeads(fork);
    } finally {
      Automerge.free(copy); // the same WASM document as `fork`
    }
  };

  return {
    dossierIds: () => Object.keys(root.doc().dossiers),
    dossier: (id) => {
      const doc = docOf(id);
      if (doc === undefined) return undefined;
      const { kind: _, ...record } = plain(doc);
      return record;
    },
    dossierForIssuer: (issuerId) =>
      Object.entries(root.doc().dossiers).find(([, entry]) => entry.issuerIds.includes(issuerId))?.[0],
    pinned: () => [...root.doc().pinned],
    createDossier: (record, stamp) => {
      if (root.doc().dossiers[record.id] !== undefined) throw new Error(`Dossier ${record.id} already exists`);
      const handle = repo.create<DossierDoc>();
      handle.change((d) => Object.assign(d, plain({ kind: "dossier" as const, ...record })), {
        message: message(stamp),
      });
      watch(record.id, handle);
      root.change(
        (d) => {
          d.dossiers[record.id] = { url: handle.url, issuerIds: [...record.issuerIds] };
        },
        { message: message(stamp) },
      );
    },
    setPinned: (id, pinned, stamp) => {
      const isPinned = root.doc().pinned.includes(id);
      if (isPinned === pinned) return;
      root.change(
        (d) => {
          if (pinned) d.pinned.push(id);
          else d.pinned.splice(d.pinned.indexOf(id), 1);
        },
        { message: message(stamp) },
      );
    },
    history: (id) => {
      const doc = docOf(id);
      if (doc === undefined) return [];
      // The empty change that creates a document carries no message; skip it.
      return Automerge.getHistory(doc)
        .filter(({ change }) => change.message)
        .map(({ change }) => ({ ...(JSON.parse(change.message!) as Omit<ChangeRecord, "time">), time: change.time }));
    },
    files: (dossierId, options) =>
      [...fileHandles.entries()]
        .filter(([key, handle]) => key.startsWith(`${dossierId}/`) && (options?.removed === true || !handle.doc().removed))
        .map(([key]) => key.slice(dossierId.length + 1))
        .sort(),
    fileText: (dossierId, path) => {
      const doc = fileHandles.get(fileKey(dossierId, path))?.doc();
      return doc === undefined || doc.removed ? undefined : doc.text;
    },
    fileAt: (dossierId, path) => fileDoc(dossierId, path)?.at ?? path,
    pathAt: (dossierId, at) => {
      if (fileHandles.has(`${dossierId}/${at}`) && fileDoc(dossierId, at)?.at === undefined) return at;
      const prefix = `${dossierId}/`;
      for (const [key, handle] of fileHandles) if (key.startsWith(prefix) && handle.doc().at === at) return key.slice(prefix.length);
      return undefined;
    },
    pathsEverAt: (dossierId, at) => {
      const prefix = `${dossierId}/`;
      return [...fileHandles].filter(([key, handle]) => key.startsWith(prefix) && placesIn(handle.doc(), key.slice(prefix.length)).includes(at)).map(([key]) => key.slice(prefix.length));
    },
    placesOf: (dossierId, path) => {
      const doc = fileDoc(dossierId, path);
      return doc === undefined ? [] : placesIn(doc, path);
    },
    moveFile: (dossierId, path, to, author, { at, requestId } = {}) => {
      const handle = fileHandles.get(fileKey(dossierId, path));
      if (!handle) throw new Error(`No file ${dossierId}/${path}`);
      if ((handle.doc().at ?? path) === to) return;
      const places = placesIn(handle.doc(), path);
      handle.change((d) => {
        d.places ??= [...places];
        if (!places.includes(to)) d.places.push(to);
        if (to === path) delete d.at;
        else d.at = to;
      }, changeOptions(author, at, { moved: to, requestId }));
    },
    writeFile: (dossierId, path, text, author, at, { place, requestId } = {}) => {
      const key = fileKey(dossierId, path);
      const existing = fileHandles.get(key);
      if (existing !== undefined) {
        const doc = existing.doc();
        if (!doc.removed && doc.text === text) return false;
        existing.change((d) => {
          d.removed = false;
          Automerge.updateText(d, ["text"], text);
        }, changeOptions(author, at, doc.removed ? ownVersion(author) : {}));
        return true;
      }
      const handle = repo.create<FileDoc>();
      handle.change((d) => {
        d.kind = "file";
        d.dossierId = dossierId;
        d.path = path;
        if (place !== undefined && place !== path) d.at = place;
        d.removed = false;
        d.text = "";
        Automerge.updateText(d, ["text"], text);
      }, changeOptions(author, at, { requestId }));
      fileHandles.set(key, handle);
      handle.on("change", notify);
      root.change(
        (d) => {
          d.files ??= {};
          d.files[key] = handle.url;
        },
        { message: JSON.stringify({ who: "host" }) },
      );
      return true;
    },
    removeFile: (dossierId, path, author, at) => {
      const handle = fileHandles.get(fileKey(dossierId, path));
      if (handle === undefined || handle.doc().removed) return;
      handle.change((d) => {
        d.removed = true;
      }, changeOptions(author, at, ownVersion(author)));
    },
    fileHeads: (dossierId, path) => {
      const doc = fileDoc(dossierId, path);
      return doc && Automerge.getHeads(doc);
    },
    fileRevision: (dossierId, path) => {
      const doc = fileDoc(dossierId, path);
      return doc && Automerge.stats(doc).numChanges;
    },
    fileTextAt: (dossierId, path, heads) => {
      const doc = fileDoc(dossierId, path);
      if (!doc || !heads.length || !heads.every((h) => /^[0-9a-f]{64}$/.test(h)) || !Automerge.hasHeads(doc, [...heads])) return undefined;
      return Automerge.view(doc, [...heads]).text;
    },
    fileIncludes: (dossierId, path, base, heads) => {
      const doc = fileDoc(dossierId, path);
      if (!doc || !base.every((h) => /^[0-9a-f]{64}$/.test(h)) || !Automerge.hasHeads(doc, [...base])) return false;
      const later = new Set(Automerge.getChangesMetaSince(doc, [...base]).map((c) => c.hash));
      return heads.every((h) => !later.has(h));
    },
    madeFor: (dossierId, path, base, requestId) => {
      const doc = fileDoc(dossierId, path);
      if (!doc || !base.every((h) => /^[0-9a-f]{64}$/.test(h)) || !Automerge.hasHeads(doc, [...base])) return undefined;
      return madeSince(doc, base, requestId);
    },
    editFile: (dossierId, path, base, changes, author, { at, requestId, sitting } = {}) => {
      const doc = fileDoc(dossierId, path);
      if (!doc) throw new Error(`No file ${dossierId}/${path}`);
      // A file removed on disk is brought back by any change to it, even one that keeps its text.
      if (!changes.length && !doc.removed) return base;
      if (requestId) {
        // Retry idempotency: if already applied at `base`, return that change's head.
        const made = madeSince(doc, base, requestId);
        if (made) return made;
      }
      // Apply from the end so earlier offsets remain valid at `base`. Changes at the same offset
      // go longest first, then last first, so each lands before the ones listed after it.
      const desc = changes.map((c, i) => [c, i] as const).sort(([a, i], [b, j]) => b.from - a.from || b.to - a.to || j - i);
      return changeFileAt(dossierId, path, base, (d) => {
        if (d.removed) d.removed = false;
        for (const [c] of desc) Automerge.splice(d, ["text"], c.from, c.to - c.from, c.insert);
      }, author, at, { requestId, sitting });
    },
    writeFileAt: (dossierId, path, base, text, author, at, { restored, requestId, own } = {}) =>
      changeFileAt(dossierId, path, base, (d) => {
        d.removed = false;
        Automerge.updateText(d, ["text"], text);
      }, author, at, { restored, requestId, ...(own ? ownVersion(author) : {}) }),
    markReview: (dossierId, path, seen, change, author, { review, flagged, byMarker, at, requestId }) => {
      const handle = fileHandles.get(fileKey(dossierId, path));
      if (!handle) throw new Error(`No file ${dossierId}/${path}`);
      if (requestId) {
        // Retry idempotency, as for edits.
        const made = madeSince(handle.doc(), seen, requestId);
        if (made) return made;
      }
      // Made on the file as it is, not at `seen`: a status line changed since then would merge
      // into a garble. What the analyst saw is in the message, and "changed since" starts there.
      // A version ends where the analyst saw the file.
      replayAgain(fileKey(dossierId, path));
      handle.change((d) => {
        Automerge.splice(d, ["text"], change.from, change.to - change.from, change.insert);
        d.reviewMarks = (d.reviewMarks ?? 0) + 1;
      }, changeOptions(author, at, { review, flagged, byMarker, seen, requestId }));
      return Automerge.getHeads(handle.doc());
    },
    fileReview: (dossierId, path) => {
      const key = fileKey(dossierId, path);
      const doc = fileHandles.get(key)?.doc();
      if (doc === undefined) return undefined;
      const changes = Automerge.getChangesMetaSince(doc, []);
      for (let i = changes.length - 1; i >= 0; i--) {
        const change = changes[i]!;
        const message = change.message ? readChangeMessage(change.message) : undefined;
        if (message?.review === undefined) continue;
        const { versions, versionOf } = versionsOf(key, doc);
        const seen = message.seen?.length && Automerge.hasHeads(doc, [...message.seen]) ? message.seen : [change.hash];
        const later = Automerge.getChangesMetaSince(doc, [...seen]);
        // The newest version the analyst saw a change of.
        const order = new Map(versions.map((v, i) => [v.id, i]));
        const version = seen.map((h) => versionOf.get(h) ?? change.hash).sort((a, b) => (order.get(b) ?? -1) - (order.get(a) ?? -1))[0]!;
        return {
          status: message.review,
          version,
          author: message.author,
          at: new Date(change.time * 1000).toISOString(),
          flagged: message.flagged ?? [],
          byMarker: message.byMarker === true,
          seen,
          changedSince: later.some((c) => c.message !== null && readChangeMessage(c.message).author._tag !== "Analyst"),
        };
      }
      return undefined;
    },
    fileHistory: (dossierId, path) => {
      const doc = fileDoc(dossierId, path);
      if (!doc) return [];
      return Automerge.getChangesMetaSince(doc, [])
        .filter((c) => c.message)
        .map((c) => ({ author: readChangeMessage(c.message).author, at: new Date(c.time * 1000).toISOString() }));
    },
    fileVersions: (dossierId, path) => {
      const key = fileKey(dossierId, path);
      const doc = fileHandles.get(key)?.doc();
      return doc === undefined ? [] : versionsOf(key, doc).versions;
    },
    endVersionAt: (dossierId, path, heads) => {
      const key = fileKey(dossierId, path);
      const ends = versionEnds.get(key) ?? new Set();
      if (heads.every((head) => ends.has(head))) return;
      versionEnds.set(key, new Set([...ends, ...heads]));
      versionsCache.delete(key);
      replayAgain(key);
    },
    versionDiff: (dossierId, path, versionId) => {
      const key = fileKey(dossierId, path);
      const doc = fileHandles.get(key)?.doc();
      const version = doc && versionsOf(key, doc).versions.find((v) => v.id === versionId);
      if (doc === undefined || version === undefined) return undefined;
      const heads = version.heads.join(",");
      const cacheKey = `${key}@${versionId}`;
      const cached = diffCache.get(cacheKey);
      if (cached?.heads === heads) {
        // Most recently used last.
        diffCache.delete(cacheKey);
        diffCache.set(cacheKey, cached);
        return cached.diff;
      }
      const before = version.before.length ? Automerge.view(doc, [...version.before]) : undefined;
      const after = Automerge.view(doc, [...version.heads]);
      const beforeText = before?.text ?? "";
      const patches: Array<TextPatch> = [];
      for (const p of Automerge.diff(doc, [...version.before], [...version.heads])) {
        if (p.path[0] !== "text") continue;
        if (p.action === "put" && p.path.length === 1) patches.push({ action: "put", value: String(p.value) });
        else if (p.action === "splice") patches.push({ action: "splice", index: p.path[1] as number, value: p.value });
        else if (p.action === "del" && p.path.length === 2) patches.push({ action: "del", index: p.path[1] as number, length: p.length ?? 1 });
      }
      const diff: VersionDiff = {
        version,
        beforeText,
        text: after.text,
        hunks: hunksOf(beforeText, patches),
        removedBefore: before?.removed ?? false,
        removed: after.removed,
      };
      diffCache.delete(cacheKey);
      diffCache.set(cacheKey, { heads, diff });
      if (diffCache.size > DIFF_CACHE_SIZE) diffCache.delete(diffCache.keys().next().value!);
      return diff;
    },
    fileVersion: (dossierId, path) => {
      const doc = fileHandles.get(fileKey(dossierId, path))?.doc();
      return doc === undefined ? undefined : Automerge.getHeads(doc).join(",");
    },
    authorship: (dossierId, path) => authorshipOf(dossierId, path),
    authorshipAt: (dossierId, path, heads) => {
      const doc = fileDoc(dossierId, path);
      if (!doc || !Automerge.hasHeads(doc, [...heads])) return [];
      if ([...heads].sort().join() === Automerge.getHeads(doc).sort().join()) return authorshipOf(dossierId, path);
      // A clone of a view holds only the history up to `heads`; freed, as WASM memory isn't collected.
      const copy = Automerge.clone(Automerge.view(doc, [...heads]));
      let replayed: Automerge.Doc<FileDoc> | undefined;
      try {
        // Versions as the whole file groups them: a clone may order concurrent changes differently.
        const replay = replayAuthorship(copy, versionsOf(fileKey(dossierId, path), doc).versionOf);
        replayed = replay.replayed;
        return replay.ranges;
      } finally {
        if (replayed !== undefined) Automerge.free(replayed);
        Automerge.free(copy);
      }
    },
    removedText: (dossierId, path) => {
      const doc = fileDoc(dossierId, path);
      return doc?.removed ? doc.text : undefined;
    },
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    flush: () => repo.flush(),
    close: async () => {
      // The authorship replays are WASM documents of their own.
      for (const { replay } of authorshipCache.values()) Automerge.free(replay.replayed);
      authorshipCache.clear();
      await repo.flush();
      await repo.shutdown();
    },
  };
};
