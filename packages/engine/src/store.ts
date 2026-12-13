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
   * Returns the version that is `base` plus these changes.
   */
  readonly editFile: (
    dossierId: string,
    path: string,
    base: ReadonlyArray<string>,
    changes: ReadonlyArray<TextChange>,
    author: NoteAuthor,
    at?: Date,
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

const authorMessage = (author: NoteAuthor) =>
  JSON.stringify(
    author._tag === "Agent"
      ? { who: "agent", harness: author.harness, ...(author.sessionId ? { session: author.sessionId } : {}) }
      : author._tag === "Analyst"
        ? { who: "analyst", ...(author.device ? { device: author.device } : {}) }
        : { who: "disk" },
  );

const authorFrom = (message: string | null): NoteAuthor => {
  const record = (message ? JSON.parse(message) : {}) as { who?: string; harness?: string; session?: string; device?: string };
  if (record.who === "agent") return { _tag: "Agent", harness: record.harness ?? "unknown", ...(record.session ? { sessionId: record.session } : {}) };
  if (record.who === "analyst") return { _tag: "Analyst", ...(record.device ? { device: record.device } : {}) };
  return { _tag: "Disk" };
};

const changeOptions = (author: NoteAuthor, at: Date | undefined) => ({
  message: authorMessage(author),
  ...(at ? { time: Math.floor(at.getTime() / 1000) } : {}),
});

/** Where a replay of a file's history got to: the text at `before`, and each character's owning change. */
export interface Replay {
  readonly before: ReadonlyArray<string>;
  readonly text: string;
  readonly owners: ReadonlyArray<number>;
  readonly changes: ReadonlyArray<FileChange>;
  readonly ranges: ReadonlyArray<AuthorshipRange>;
}

/**
 * Replays a file's history over its text: each character keeps the change
 * that inserted it. An edit made at an older version branches the history;
 * each change is diffed against everything before it, so branches merge as
 * Automerge merged them. Given an earlier replay, only the newer changes
 * are replayed: an edit costs one diff, however long the history.
 *
 * Diffing across a branch, Automerge sometimes deletes the other branch's
 * text and inserts it again. Text a diff puts back exactly as it took it
 * out keeps its owners: it isn't this change's.
 */
export const replayAuthorship = (doc: Automerge.Doc<FileDoc>, from?: Replay): Replay => {
  let text = from?.text ?? "";
  const owners = [...(from?.owners ?? [])];
  const changes = [...(from?.changes ?? [])];
  let before = [...(from?.before ?? [])];
  for (const change of Automerge.getChangesMetaSince(doc, before)) {
    const after = [...before.filter((hash) => !change.deps.includes(hash)), change.hash];
    if (change.message) {
      const index = changes.push({ author: authorFrom(change.message), at: new Date(change.time * 1000).toISOString() }) - 1;
      const takenOut: Array<{ readonly at: number; readonly text: string; readonly owners: Array<number> }> = [];
      for (const patch of Automerge.diff(doc, before, after)) {
        if (patch.path[0] !== "text") continue;
        if (patch.action === "put" && patch.path.length === 1) {
          text = "";
          owners.length = 0;
        } else if (patch.action === "splice") {
          const at = patch.path[1] as number;
          const samePlace = takenOut.findIndex((t) => t.at === at && t.text === patch.value);
          const back = samePlace >= 0 ? samePlace : takenOut.findIndex((t) => t.text === patch.value);
          const restored = back >= 0 ? takenOut.splice(back, 1)[0]!.owners : new Array<number>(patch.value.length).fill(index);
          text = text.slice(0, at) + patch.value + text.slice(at);
          owners.splice(at, 0, ...restored);
        } else if (patch.action === "del" && patch.path.length === 2) {
          const at = patch.path[1] as number;
          const length = patch.length ?? 1;
          takenOut.push({ at, text: text.slice(at, at + length), owners: owners.splice(at, length) });
          text = text.slice(0, at) + text.slice(at + length);
        }
      }
    }
    before = after;
  }
  const ranges: Array<AuthorshipRange> = [];
  for (let i = 0; i < owners.length; ) {
    let j = i;
    while (j < owners.length && owners[j] === owners[i]) j++;
    const change = changes[owners[i]!]!;
    ranges.push({ from: i, to: j, author: change.author, at: change.at });
    i = j;
  }
  return { before, text, owners, changes, ranges };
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
      if (doc === undefined || heads.length === 0 || !Automerge.hasHeads(doc, [...heads])) return undefined;
      return Automerge.view(doc, [...heads]).text;
    },
    editFile: (dossierId, path, base, changes, author, at) => {
      const handle = fileHandles.get(fileKey(dossierId, path));
      if (handle === undefined) throw new Error(`No file ${dossierId}/${path}`);
      if (changes.length === 0) return base;
      // From the end, so earlier offsets still point where they did at `base`.
      const descending = [...changes].sort((a, b) => b.from - a.from);
      const heads = handle.changeAt(
        encodeHeads([...base]),
        (d) => {
          for (const change of descending) Automerge.splice(d, ["text"], change.from, change.to - change.from, change.insert);
        },
        changeOptions(author, at),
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
