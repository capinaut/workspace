import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import * as Automerge from "@automerge/automerge";
import { type AutomergeUrl, type DocHandle, Repo } from "@automerge/automerge-repo";
import { NodeFSStorageAdapter } from "@automerge/automerge-repo-storage-nodefs";
import type { AuthorshipRange, Listing, NoteAuthor, TextChange } from "@capinaut/contracts";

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
  readonly fileHeads: (dossierId: string, path: string) => ReadonlyArray<string> | undefined;
  readonly fileRevision: (dossierId: string, path: string) => number | undefined;
  readonly fileTextAt: (dossierId: string, path: string, heads: ReadonlyArray<string>) => string | undefined;
  /** Whether the version at `base` has all of the version at `heads` (it is that version or came after it). */
  readonly fileIncludes: (dossierId: string, path: string, base: ReadonlyArray<string>, heads: ReadonlyArray<string>) => boolean;
  /** Applies `changes` at `base` (merging with newer changes); idempotent by `requestId`. Returns `base` plus these changes. */
  readonly editFile: (
    dossierId: string, path: string, base: ReadonlyArray<string>, changes: ReadonlyArray<TextChange>,
    author: NoteAuthor, options?: { readonly at?: Date; readonly requestId?: string },
  ) => ReadonlyArray<string>;
  readonly writeFileAt: (
    dossierId: string, path: string, base: ReadonlyArray<string>, text: string, author: NoteAuthor, at?: Date,
  ) => ReadonlyArray<string>;
  readonly fileHistory: (dossierId: string, path: string) => ReadonlyArray<FileChange>;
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

type Replay = {
  replayed: Automerge.Doc<FileDoc>;
  owners: ReadonlyArray<number>;
  changes: ReadonlyArray<FileChange>;
  ranges: ReadonlyArray<AuthorshipRange>;
};

const REPLAY_GROUP_SECONDS = 300;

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

/** Incrementally replays new file changes, grouping consecutive same-author edits within 5 minutes for speed. */
const replayAuthorship = (doc: Automerge.Doc<FileDoc>, from?: Replay): Replay => {
  let replayed = from?.replayed ?? Automerge.init<FileDoc>();
  const owners = [...(from?.owners ?? [])];
  const changes = [...(from?.changes ?? [])];
  let group: { raws: Array<Uint8Array>; who: string; first: number; last: number } | undefined;
  const flush = () => {
    if (!group) return;
    const index = group.who ? changes.push({ author: authorFrom(group.who), at: new Date(group.last * 1000).toISOString() }) - 1 : -1;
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
    const change = Automerge.decodeChange(raw);
    const who = change.message ? authorMessage(authorFrom(change.message)) : "";
    if (group && group.who === who && Math.abs(change.time - group.first) <= REPLAY_GROUP_SECONDS) {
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
    if (change) ranges.push({ from: i, to: j, author: change.author, at: change.at });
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

  const authorshipOf = (dossierId: string, path: string): ReadonlyArray<AuthorshipRange> => {
    const key = fileKey(dossierId, path);
    const doc = fileHandles.get(key)?.doc();
    if (doc === undefined) return [];
    const heads = Automerge.getHeads(doc).join(",");
    const cached = authorshipCache.get(key);
    if (cached?.heads === heads) return cached.replay.ranges;
    const replay = replayAuthorship(doc, cached?.replay);
    authorshipCache.set(key, { heads, replay });
    return replay.ranges;
  };

  const docOf = (id: string) => handles.get(id)?.doc();
  const fileDoc = (dossierId: string, path: string) => fileHandles.get(fileKey(dossierId, path))?.doc();
  const changeFileAt = (
    dossierId: string, path: string, base: ReadonlyArray<string>, fn: (d: FileDoc) => void, author: NoteAuthor, at?: Date, requestId?: string,
  ) => {
    const handle = fileHandles.get(fileKey(dossierId, path));
    if (!handle) throw new Error(`No file ${dossierId}/${path}`);
    const options = changeOptions(author, at, requestId);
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
    editFile: (dossierId, path, base, changes, author, { at, requestId } = {}) => {
      const doc = fileDoc(dossierId, path);
      if (!doc) throw new Error(`No file ${dossierId}/${path}`);
      // A file removed on disk is brought back by any change to it, even one that keeps its text.
      if (!changes.length && !doc.removed) return base;
      if (requestId) {
        // Retry idempotency: if already applied at `base`, return that change's head.
        const made = Automerge.getChangesMetaSince(doc, [...base]).find(
          (c) => c.message && (JSON.parse(c.message) as { request?: string }).request === requestId,
        );
        if (made) return [made.hash];
      }
      // Apply from the end so earlier offsets remain valid at `base`. Changes at the same offset
      // go longest first, then last first, so each lands before the ones listed after it.
      const desc = changes.map((c, i) => [c, i] as const).sort(([a, i], [b, j]) => b.from - a.from || b.to - a.to || j - i);
      return changeFileAt(dossierId, path, base, (d) => {
        if (d.removed) d.removed = false;
        for (const [c] of desc) Automerge.splice(d, ["text"], c.from, c.to - c.from, c.insert);
      }, author, at, requestId);
    },
    writeFileAt: (dossierId, path, base, text, author, at) =>
      changeFileAt(dossierId, path, base, (d) => {
        d.removed = false;
        Automerge.updateText(d, ["text"], text);
      }, author, at),
    fileHistory: (dossierId, path) => {
      const doc = fileDoc(dossierId, path);
      if (!doc) return [];
      return Automerge.getChangesMetaSince(doc, [])
        .filter((c) => c.message)
        .map((c) => ({ author: authorFrom(c.message), at: new Date(c.time * 1000).toISOString() }));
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
      try {
        const replay = replayAuthorship(copy);
        Automerge.free(replay.replayed);
        return replay.ranges;
      } finally {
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
    close: async () => {
      await repo.flush();
      await repo.shutdown();
    },
  };
};
