import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import * as Automerge from "@automerge/automerge";
import { type AutomergeUrl, type DocHandle, Repo } from "@automerge/automerge-repo";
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

/**
 * Replays a file's history over its text: each character keeps the change
 * that inserted it. History is linear on one Host; concurrent changes
 * arrive with sync in slice 6.
 */
const replayAuthorship = (doc: Automerge.Doc<FileDoc>): ReadonlyArray<AuthorshipRange> => {
  let owners: Array<number> = [];
  const changes: Array<FileChange> = [];
  let before: Array<string> = [];
  for (const { change } of Automerge.getHistory(doc)) {
    const after = [change.hash];
    if (change.message) {
      const index = changes.push({ author: authorFrom(change.message), at: new Date(change.time * 1000).toISOString() }) - 1;
      for (const patch of Automerge.diff(doc, before, after)) {
        if (patch.path[0] !== "text") continue;
        if (patch.action === "put" && patch.path.length === 1) owners = [];
        else if (patch.action === "splice") {
          const at = patch.path[1] as number;
          owners.splice(at, 0, ...new Array<number>(patch.value.length).fill(index));
        } else if (patch.action === "del" && patch.path.length === 2) {
          owners.splice(patch.path[1] as number, patch.length ?? 1);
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
  return ranges;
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
  const authorshipCache = new Map<string, { heads: string; ranges: ReadonlyArray<AuthorshipRange> }>();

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
    fileHistory: (dossierId, path) => {
      const doc = fileHandles.get(fileKey(dossierId, path))?.doc();
      if (doc === undefined) return [];
      return Automerge.getHistory(doc)
        .filter(({ change }) => change.message)
        .map(({ change }) => ({ author: authorFrom(change.message), at: new Date(change.time * 1000).toISOString() }));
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
      if (cached?.heads === heads) return cached.ranges;
      const ranges = replayAuthorship(doc);
      authorshipCache.set(key, { heads, ranges });
      return ranges;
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
