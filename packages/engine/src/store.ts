import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import * as Automerge from "@automerge/automerge";
import { type AutomergeUrl, type DocHandle, Repo } from "@automerge/automerge-repo";
import { NodeFSStorageAdapter } from "@automerge/automerge-repo-storage-nodefs";
import type { Listing } from "@capinaut/contracts";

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
}

type DossierDoc = DossierRecord & { kind: "dossier" };

export interface Store {
  readonly dossierIds: () => ReadonlyArray<string>;
  readonly dossier: (id: string) => DossierRecord | undefined;
  readonly dossierForIssuer: (issuerId: string) => string | undefined;
  readonly pinned: () => ReadonlyArray<string>;
  readonly createDossier: (record: DossierRecord, stamp: Stamp) => void;
  readonly setPinned: (id: string, pinned: boolean, stamp: Stamp) => void;
  readonly history: (id: string) => ReadonlyArray<ChangeRecord>;
  /** Called after any change to any document. */
  readonly subscribe: (listener: () => void) => () => void;
  readonly close: () => Promise<void>;
}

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
  root.on("change", notify);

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
