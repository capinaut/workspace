import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import * as Automerge from "@automerge/automerge";
import { type AutomergeUrl, decodeHeads, type DocHandle, encodeHeads, Repo } from "@automerge/automerge-repo";
import { NodeFSStorageAdapter } from "@automerge/automerge-repo-storage-nodefs";
import type { AuthorshipRange, Listing, NoteAuthor } from "@capinaut/contracts";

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
  text: string;
  removed: boolean;
}

/** One change to a file: who made it and when. */
export interface FileChange {
  readonly author: NoteAuthor;
  readonly at: string;
}

/** Replace `from`–`to` (UTF-16 offsets into the text at a version) with `insert`. */
export interface TextChange {
  readonly from: number;
  readonly to: number;
  readonly insert: string;
}

export interface Store {
  readonly dossierIds: () => ReadonlyArray<string>;
  readonly dossier: (id: string) => DossierRecord | undefined;
  readonly dossierForIssuer: (issuerId: string) => string | undefined;
  readonly pinned: () => ReadonlyArray<string>;
  readonly createDossier: (record: DossierRecord, stamp: Stamp) => void;
  readonly setPinned: (id: string, pinned: boolean, stamp: Stamp) => void;
  readonly history: (id: string) => ReadonlyArray<ChangeRecord>;
  /** Paths of the Dossier's files, relative to its folder, sorted. */
  readonly files: (dossierId: string) => ReadonlyArray<string>;
  readonly fileText: (dossierId: string, path: string) => string | undefined;
  /** Records the file's new text as a change by `author`; false when the text is the same. */
  readonly writeFile: (dossierId: string, path: string, text: string, author: NoteAuthor, at?: Date) => boolean;
  readonly removeFile: (dossierId: string, path: string, author: NoteAuthor, at?: Date) => void;
  /** The file's version: its Automerge heads. */
  readonly fileHeads: (dossierId: string, path: string) => ReadonlyArray<string> | undefined;
  /** How many changes the file has had. It only grows, so a Client can tell an older view from a newer one. */
  readonly fileRevision: (dossierId: string, path: string) => number | undefined;
  /** The text at an earlier version; undefined when the file never had that version. */
  readonly fileTextAt: (dossierId: string, path: string, heads: ReadonlyArray<string>) => string | undefined;
  /**
   * Makes `changes` (sorted, not overlapping, offsets into the text at `base`) as
   * if the file were still at `base`; Automerge merges them with anything newer.
   * Returns the version that is `base` plus these changes. Given a
   * `requestId` already made at `base`, nothing is made again: its version is
   * returned, so a Client's retry after a restart lands once.
   */
  readonly editFile: (
    dossierId: string,
    path: string,
    base: ReadonlyArray<string>,
    changes: ReadonlyArray<TextChange>,
    author: NoteAuthor,
    options?: { readonly at?: Date; readonly requestId?: string },
  ) => ReadonlyArray<string>;
  /** Like `writeFile`, but the new text replaces the text at `base`, merging with anything newer. */
  readonly writeFileAt: (
    dossierId: string,
    path: string,
    base: ReadonlyArray<string>,
    text: string,
    author: NoteAuthor,
    at?: Date,
  ) => ReadonlyArray<string>;
  readonly fileHistory: (dossierId: string, path: string) => ReadonlyArray<FileChange>;
  /** Changes whenever the file does: a cache key. */
  readonly fileVersion: (dossierId: string, path: string) => string | undefined;
  /** Each run of the file's text with the change that wrote it. */
  readonly authorship: (dossierId: string, path: string) => ReadonlyArray<AuthorshipRange>;
  /** Called after any change to any document. */
  readonly subscribe: (listener: () => void) => () => void;
  readonly close: () => Promise<void>;
}

const authorMessage = (author: NoteAuthor, requestId?: string) =>
  JSON.stringify({
    ...(author._tag === "Agent"
      ? { who: "agent", harness: author.harness, ...(author.sessionId ? { session: author.sessionId } : {}) }
      : author._tag === "Analyst"
        ? { who: "analyst", ...(author.device ? { device: author.device } : {}) }
        : { who: "disk" }),
    ...(requestId ? { request: requestId } : {}),
  });

const authorFrom = (message: string | null): NoteAuthor => {
  const record = (message ? JSON.parse(message) : {}) as { who?: string; harness?: string; session?: string; device?: string };
  if (record.who === "agent") return { _tag: "Agent", harness: record.harness ?? "unknown", ...(record.session ? { sessionId: record.session } : {}) };
  if (record.who === "analyst") return { _tag: "Analyst", ...(record.device ? { device: record.device } : {}) };
  return { _tag: "Disk" };
};

const changeOptions = (author: NoteAuthor, at: Date | undefined, requestId?: string) => ({
  message: authorMessage(author, requestId),
  ...(at ? { time: Math.floor(at.getTime() / 1000) } : {}),
});

/** Where a replay of a file's history got to: each character's owning change. */
export interface Replay {
  /** The file's document with every change replayed so far. */
  readonly replayed: Automerge.Doc<FileDoc>;
  readonly owners: ReadonlyArray<number>;
  readonly changes: ReadonlyArray<FileChange>;
  readonly ranges: ReadonlyArray<AuthorshipRange>;
}

/** `count` characters owned by `index` at `at`, without spreading a long paste onto the stack. */
const insertOwners = (owners: Array<number>, at: number, count: number, index: number) => {
  if (count < 10_000) {
    owners.splice(at, 0, ...new Array<number>(count).fill(index));
    return;
  }
  const after = owners.splice(at);
  for (let i = 0; i < count; i++) owners.push(index);
  for (const owner of after) owners.push(owner);
};

/** Consecutive changes by the same author this close together are replayed as one. */
const REPLAY_GROUP_SECONDS = 300;

/**
 * Replays a file's history over its text: each character keeps the change
 * that inserted it. The changes are applied to a copy of the document, and
 * the patches say what they did, merged as Automerge merged them, even when
 * made at an older version. Applying a change costs a few milliseconds
 * however small it is, so consecutive changes by the same author within a
 * few minutes are applied together and share the last one's time. Given an
 * earlier replay, only the newer changes are applied: an edit costs one
 * change, however long the history.
 */
export const replayAuthorship = (doc: Automerge.Doc<FileDoc>, from?: Replay): Replay => {
  let replayed = from?.replayed ?? Automerge.init<FileDoc>();
  const owners = [...(from?.owners ?? [])];
  const changes = [...(from?.changes ?? [])];
  const apply = (group: ReadonlyArray<Uint8Array>, index: number) => {
    [replayed] = Automerge.applyChanges(replayed, [...group], {
      patchCallback: (patches) => {
        for (const patch of patches) {
          if (patch.path[0] !== "text") continue;
          if (patch.action === "put" && patch.path.length === 1) {
            owners.length = 0;
            insertOwners(owners, 0, String(patch.value).length, index);
          } else if (patch.action === "splice") {
            insertOwners(owners, patch.path[1] as number, patch.value.length, index);
          } else if (patch.action === "del" && patch.path.length === 2) {
            owners.splice(patch.path[1] as number, patch.length ?? 1);
          }
        }
      },
    });
  };
  let group: { raws: Array<Uint8Array>; who: string; first: number; last: number } | undefined;
  const flush = () => {
    if (group === undefined) return;
    const index = group.who === "" ? -1 : changes.push({ author: authorFrom(group.who), at: new Date(group.last * 1000).toISOString() }) - 1;
    apply(group.raws, index);
    group = undefined;
  };
  for (const raw of Automerge.getChangesSince(doc, Automerge.getHeads(replayed))) {
    const change = Automerge.decodeChange(raw);
    // The empty change that creates a document carries no message: nobody's.
    // Who, without the request id: one author's edits group together.
    const who = change.message ? authorMessage(authorFrom(change.message)) : "";
    if (group !== undefined && group.who === who && Math.abs(change.time - group.first) <= REPLAY_GROUP_SECONDS) {
      group.raws.push(raw);
      group.last = Math.max(group.last, change.time);
    } else {
      flush();
      group = { raws: [raw], who, first: change.time, last: change.time };
    }
  }
  flush();
  const ranges: Array<AuthorshipRange> = [];
  for (let i = 0; i < owners.length; ) {
    let j = i;
    while (j < owners.length && owners[j] === owners[i]) j++;
    const change = changes[owners[i]!];
    if (change !== undefined) ranges.push({ from: i, to: j, author: change.author, at: change.at });
    i = j;
  }
  return { replayed, owners, changes, ranges };
};

const message = (stamp: Stamp) =>
  JSON.stringify({ who: "analyst", device: stamp.deviceId, ...(stamp.requestId ? { request: stamp.requestId } : {}) });

/** Automerge can't hold `undefined`; leave such fields out. */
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
  const fileKey = (dossierId: string, path: string) => `${dossierId}/${path}`;
  const authorshipCache = new Map<string, { heads: string; replay: Replay }>();

  const docOf = (id: string) => handles.get(id)?.doc();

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
    files: (dossierId) =>
      [...fileHandles.entries()]
        .filter(([key, handle]) => key.startsWith(`${dossierId}/`) && !handle.doc().removed)
        .map(([key]) => key.slice(dossierId.length + 1))
        .sort(),
    fileText: (dossierId, path) => {
      const doc = fileHandles.get(fileKey(dossierId, path))?.doc();
      return doc === undefined || doc.removed ? undefined : doc.text;
    },
    writeFile: (dossierId, path, text, author, at) => {
      const key = fileKey(dossierId, path);
      const existing = fileHandles.get(key);
      if (existing !== undefined) {
        const doc = existing.doc();
        if (!doc.removed && doc.text === text) return false;
        existing.change((d) => {
          d.removed = false;
          Automerge.updateText(d, ["text"], text);
        }, changeOptions(author, at));
        return true;
      }
      const handle = repo.create<FileDoc>();
      handle.change((d) => {
        d.kind = "file";
        d.dossierId = dossierId;
        d.path = path;
        d.removed = false;
        d.text = "";
        Automerge.updateText(d, ["text"], text);
      }, changeOptions(author, at));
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
      }, changeOptions(author, at));
    },
    fileHeads: (dossierId, path) => {
      const doc = fileHandles.get(fileKey(dossierId, path))?.doc();
      return doc === undefined ? undefined : Automerge.getHeads(doc);
    },
    fileRevision: (dossierId, path) => {
      const doc = fileHandles.get(fileKey(dossierId, path))?.doc();
      return doc === undefined ? undefined : Automerge.stats(doc).numChanges;
    },
    fileTextAt: (dossierId, path, heads) => {
      const doc = fileHandles.get(fileKey(dossierId, path))?.doc();
      if (doc === undefined || heads.length === 0 || !heads.every((h) => /^[0-9a-f]{64}$/.test(h))) return undefined;
      if (!Automerge.hasHeads(doc, [...heads])) return undefined;
      return Automerge.view(doc, [...heads]).text;
    },
    editFile: (dossierId, path, base, changes, author, { at, requestId } = {}) => {
      const handle = fileHandles.get(fileKey(dossierId, path));
      if (handle === undefined) throw new Error(`No file ${dossierId}/${path}`);
      if (changes.length === 0) return base;
      if (requestId !== undefined) {
        const made = Automerge.getChangesMetaSince(handle.doc(), [...base]).find(
          (change) => change.message !== null && (JSON.parse(change.message) as { request?: string }).request === requestId,
        );
        // Made at `base`, so `base` plus it is the change alone.
        if (made !== undefined) return [made.hash];
      }
      // From the end, so earlier offsets still point where they did at `base`.
      const descending = [...changes].sort((a, b) => b.from - a.from);
      const heads = handle.changeAt(
        encodeHeads([...base]),
        (d) => {
          for (const change of descending) Automerge.splice(d, ["text"], change.from, change.to - change.from, change.insert);
        },
        changeOptions(author, at, requestId),
      );
      return heads === undefined ? base : decodeHeads(heads);
    },
    writeFileAt: (dossierId, path, base, text, author, at) => {
      const handle = fileHandles.get(fileKey(dossierId, path));
      if (handle === undefined) throw new Error(`No file ${dossierId}/${path}`);
      const heads = handle.changeAt(
        encodeHeads([...base]),
        (d) => {
          d.removed = false;
          Automerge.updateText(d, ["text"], text);
        },
        changeOptions(author, at),
      );
      return heads === undefined ? base : decodeHeads(heads);
    },
    fileHistory: (dossierId, path) => {
      const doc = fileHandles.get(fileKey(dossierId, path))?.doc();
      if (doc === undefined) return [];
      // Change metadata only: no snapshot of the document per change.
      return Automerge.getChangesMetaSince(doc, [])
        .filter((change) => change.message)
        .map((change) => ({ author: authorFrom(change.message), at: new Date(change.time * 1000).toISOString() }));
    },
    fileVersion: (dossierId, path) => {
      const doc = fileHandles.get(fileKey(dossierId, path))?.doc();
      return doc === undefined ? undefined : Automerge.getHeads(doc).join(",");
    },
    authorship: (dossierId, path) => {
      const key = fileKey(dossierId, path);
      const doc = fileHandles.get(key)?.doc();
      if (doc === undefined) return [];
      const heads = Automerge.getHeads(doc).join(",");
      const cached = authorshipCache.get(key);
      if (cached?.heads === heads) return cached.replay.ranges;
      const replay = replayAuthorship(doc, cached?.replay);
      authorshipCache.set(key, { heads, replay });
      return replay.ranges;
    },
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    close: async () => {
      await repo.flush();
      await repo.shutdown();
    },
  };
};
