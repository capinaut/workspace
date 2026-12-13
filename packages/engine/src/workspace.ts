import * as Effect from "effect/Effect";
import * as Stream from "effect/Stream";
import {
  DataProvidersNotSetUp,
  DossierNotFound,
  type DossierView,
  type Citation,
  CitationNotFound,
  type CitationView,
  type CitationHealth,
  type EvidenceGroup,
  type EditNoteResult,
  type HealthCounts,
  NoteEditRefused,
  NoteNotFound,
  type NoteSummary,
  type NoteView,
  type FindCompanyResult,
  type Price,
  ProvidersFailed,
  type Resume,
  type SidebarView,
  type SubscriptionEvent,
  type TextChange,
} from "@capinaut/contracts";
import { type DataProviders, ProvidersError } from "./data-providers.ts";
import { chooseDossierId } from "./dossier-id.ts";
import type { CitationHealthService } from "./citation-health.ts";
import type { CitationViewer } from "./citation-view.ts";
import { describeNote, type NoteDescription } from "./notes.ts";
import { writeDossierFile } from "./research-folder.ts";
import type { DossierRecord, Stamp, Store } from "./store.ts";
import { makeSubscriptionHub, type SubscriptionHub } from "./subscription-hub.ts";

/**
 * The Host's workspace: Dossiers and what Clients watch of them. It knows
 * nothing about connections; the caller passes who is acting.
 */
export interface Workspace {
  readonly findCompany: (query: string) => Effect.Effect<FindCompanyResult, DataProvidersNotSetUp | ProvidersFailed>;
  readonly createDossier: (
    input: { readonly issuerId: string; readonly listingId?: string | undefined },
    stamp: Stamp,
  ) => Effect.Effect<{ readonly dossierId: string }, DataProvidersNotSetUp | ProvidersFailed>;
  readonly setPinned: (dossierId: string, pinned: boolean, stamp: Stamp) => Effect.Effect<void, DossierNotFound>;
  readonly watchSidebar: (resume?: Resume) => Stream.Stream<SubscriptionEvent<SidebarView>>;
  readonly watchDossier: (dossierId: string, resume?: Resume) => Stream.Stream<SubscriptionEvent<DossierView>, DossierNotFound>;
  readonly watchNote: (
    dossierId: string,
    path: string,
    resume?: Resume,
  ) => Stream.Stream<SubscriptionEvent<NoteView>, DossierNotFound | NoteNotFound>;
  /** What the document viewer shows for a citation in a note or calc file. */
  readonly readCitation: (input: {
    readonly dossierId: string;
    readonly path: string;
    readonly citationId: string;
    readonly figure?: string | undefined;
  }) => Effect.Effect<CitationView, DossierNotFound | NoteNotFound | CitationNotFound>;
  /** The analyst's edits to an evidence note's body, made at `base` and merged with anything newer. */
  readonly editNote: (
    input: {
      readonly dossierId: string;
      readonly path: string;
      readonly base: ReadonlyArray<string>;
      readonly changes: ReadonlyArray<TextChange>;
    },
    stamp: Stamp,
  ) => Effect.Effect<EditNoteResult, DossierNotFound | NoteNotFound | NoteEditRefused>;
}

/** What a Client may open: a note or calc file directly in the Dossier's folder. */
const READABLE = /^(notes|calcs)\/[^/\\]+\.md$/;
/** What the analyst edits here: evidence notes. Calc files are the agent's working. */
const EDITABLE = /^notes\/[^/\\]+\.md$/;

/** Sorted, not overlapping, inside `from`–`to`, whole numbers. */
const validChanges = (changes: ReadonlyArray<TextChange>, from: number, to: number) => {
  let last: TextChange | undefined;
  for (const change of changes) {
    if (!Number.isInteger(change.from) || !Number.isInteger(change.to) || change.from > change.to) return false;
    if (change.from < from || change.to > to) return false;
    if (last !== undefined && (change.from < last.to || change.from === last.from)) return false;
    last = change;
  }
  return true;
};

export interface WorkspaceOptions {
  readonly store: Store;
  /** Undefined when the Host has no gateway configuration. */
  readonly dataProviders: DataProviders | undefined;
  /** Where the Host looked for the gateway configuration, to say so. */
  readonly gatewayConfigPath: string;
  readonly researchFolder: string;
  readonly now?: () => Date;
  /** How long a fetched price is shown before it's fetched again. */
  readonly priceTtlMs?: number;
  /** Citation health; without it, citations carry none. */
  readonly health?: CitationHealthService;
  /** Reads cited documents for the viewer. */
  readonly citations?: CitationViewer;
  /** Called after the analyst edits a note, to write it out. */
  readonly onNoteEdited?: (dossierId: string, path: string) => void;
}

const COUNTED = new Set(["provider", "calc"]);
const noHealth = (): { -readonly [K in keyof HealthCounts]: number } => ({ verified: 0, toCheck: 0, broken: 0, couldntCheck: 0, checking: 0 });

const toProvidersFailed = (error: unknown) =>
  error instanceof ProvidersError
    ? new ProvidersFailed({ problems: [...error.problems] })
    : new ProvidersFailed({ problems: [{ provider: "gateway", message: String(error) }] });

export const makeWorkspace = (options: WorkspaceOptions): Effect.Effect<Workspace> =>
  Effect.gen(function* () {
    const { store, dataProviders } = options;
    const now = options.now ?? (() => new Date());
    const priceTtlMs = options.priceTtlMs ?? 15 * 60 * 1000;
    const notSetUp = new DataProvidersNotSetUp({ configPath: options.gatewayConfigPath });

    const prices = new Map<string, { readonly price: Price | null; readonly at: number }>();
    const fetching = new Set<string>();

    const primaryListing = (record: DossierRecord) =>
      record.listings.find((l) => l.listingId === record.primaryListingId) ?? record.listings[0];

    const sidebarView = (): SidebarView => ({
      pinned: store.pinned().flatMap((dossierId) => {
        const record = store.dossier(dossierId);
        if (record === undefined) return [];
        const ticker = primaryListing(record)?.ticker;
        return [{ dossierId, name: record.name, ...(ticker ? { ticker } : {}) }];
      }),
    });

    // Parsing a note and reading its history is cached until the file changes.
    const described = new Map<string, { version: string; summary: Omit<NoteSummary, "health">; description: NoteDescription }>();
    const describe = (dossierId: string, path: string) => {
      const key = `${dossierId}/${path}`;
      const version = store.fileVersion(dossierId, path);
      const text = store.fileText(dossierId, path);
      if (version === undefined || text === undefined) return undefined;
      const cached = described.get(key);
      if (cached?.version === version) return cached;
      const description = describeNote(path, text);
      const history = store.fileHistory(dossierId, path);
      const summary: Omit<NoteSummary, "health"> = {
        path,
        title: description.title,
        ...(description.playbook ? { playbook: description.playbook } : {}),
        status: description.status,
        writtenBy: history[0]?.author ?? { _tag: "Disk" },
        writtenAt: history[0]?.at ?? new Date(0).toISOString(),
        updatedAt: history.at(-1)?.at ?? new Date(0).toISOString(),
        citationCount: description.citationCount,
      };
      const entry = { version, summary, description };
      described.set(key, entry);
      return entry;
    };

    /** Each counted citation's health; citations of the analyst's own notes carry none. */
    const withHealth = (dossierId: string, path: string, citations: ReadonlyArray<Citation>): Array<Citation> => {
      if (options.health === undefined) return [...citations];
      const results = options.health.results(dossierId, path);
      return citations.map((citation) => {
        if (!COUNTED.has(citation.kind)) return citation;
        const result = results?.byId.get(citation.id);
        const health: CitationHealth =
          result === undefined
            ? { state: "checking" }
            : {
                state: result.state,
                detail: result.detail,
                ...(result.suggestedPage !== undefined ? { suggestedPage: result.suggestedPage } : {}),
                checkedAt: result.checkedAt,
              };
        return { ...citation, health };
      });
    };

    const countsOf = (citations: ReadonlyArray<Citation>): HealthCounts => {
      const counts = noHealth();
      for (const citation of citations) if (citation.health !== undefined) counts[citation.health.state] += 1;
      return counts;
    };

    const summaryOf = (dossierId: string, path: string): NoteSummary | undefined => {
      const entry = describe(dossierId, path);
      if (entry === undefined) return undefined;
      return { ...entry.summary, health: countsOf(withHealth(dossierId, path, entry.description.citations)) };
    };

    /** The latest note per Playbook (or per title, for a note without one), newest first. */
    const evidenceOf = (dossierId: string): Array<EvidenceGroup> => {
      const groups = new Map<string, Array<NoteSummary>>();
      for (const path of store.files(dossierId)) {
        if (!path.startsWith("notes/")) continue;
        const summary = summaryOf(dossierId, path);
        if (summary === undefined) continue;
        const key = summary.playbook ?? summary.title;
        groups.set(key, [...(groups.get(key) ?? []), summary]);
      }
      const newestFirst = (a: NoteSummary, b: NoteSummary) => b.writtenAt.localeCompare(a.writtenAt) || b.path.localeCompare(a.path);
      return [...groups.entries()]
        .map(([playbook, notes]) => {
          const [latest, ...earlier] = notes.sort(newestFirst);
          return { playbook, latest: latest!, earlier };
        })
        .sort((a, b) => newestFirst(a.latest, b.latest));
    };

    const noteView = (record: DossierRecord, path: string): NoteView | undefined => {
      const entry = describe(record.id, path);
      const text = store.fileText(record.id, path);
      if (entry === undefined || text === undefined) return undefined;
      const citations = withHealth(record.id, path, entry.description.citations);
      return {
        ...entry.summary,
        health: countsOf(citations),
        dossierId: record.id,
        dossierName: record.name,
        version: [...(store.fileHeads(record.id, path) ?? [])],
        revision: store.fileRevision(record.id, path) ?? 0,
        ...(entry.description.method ? { method: entry.description.method } : {}),
        text,
        bodyStart: entry.description.bodyStart,
        authorship: [...store.authorship(record.id, path)],
        citations,
      };
    };

    const dossierView = (record: DossierRecord): DossierView => {
      const listing = primaryListing(record);
      const evidence = evidenceOf(record.id);
      // The Dossier's counts cover each Playbook's latest note.
      const citations = { verified: 0, toCheck: 0, broken: 0 };
      for (const group of evidence) {
        citations.verified += group.latest.health.verified;
        citations.toCheck += group.latest.health.toCheck;
        citations.broken += group.latest.health.broken;
      }
      return {
        id: record.id,
        name: record.name,
        ...(record.sector ? { sector: record.sector } : {}),
        ...(record.country ? { country: record.country } : {}),
        ...(listing ? { primaryListing: listing } : {}),
        pinned: store.pinned().includes(record.id),
        price: prices.get(record.id)?.price ?? null,
        citations,
        evidence,
        createdAt: record.createdAt,
      };
    };

    const sidebar = yield* makeSubscriptionHub(sidebarView());
    const dossierHubs = new Map<string, SubscriptionHub<DossierView>>();

    const refreshDossier = (id: string) => {
      const hub = dossierHubs.get(id);
      const record = store.dossier(id);
      if (hub !== undefined && record !== undefined) Effect.runSync(hub.update(() => dossierView(record)));
    };

    const noteHubs = new Map<string, { readonly dossierId: string; readonly path: string; readonly hub: SubscriptionHub<NoteView> }>();

    const refreshAll = () => {
      Effect.runSync(sidebar.update(sidebarView));
      for (const id of dossierHubs.keys()) refreshDossier(id);
      for (const { dossierId, path, hub } of noteHubs.values()) {
        const record = store.dossier(dossierId);
        const view = record === undefined ? undefined : noteView(record, path);
        // A removed note keeps its last view; the Evidence tab no longer lists it.
        if (view !== undefined) Effect.runSync(hub.update(() => view));
      }
    };
    store.subscribe(refreshAll);
    options.health?.subscribe(refreshAll);

    // The price is provider data, shown, not stored: fetched when someone
    // looks at the Dossier, and again once it's older than the TTL.
    const fetchPrice = (record: DossierRecord) => {
      const listing = primaryListing(record);
      const cached = prices.get(record.id);
      if (dataProviders === undefined || listing === undefined || fetching.has(record.id)) return;
      if (cached !== undefined && now().getTime() - cached.at < priceTtlMs) return;
      fetching.add(record.id);
      dataProviders
        .latestPrice(listing.listingId)
        .catch(() => undefined)
        .then((price) => {
          prices.set(record.id, { price: price ?? null, at: now().getTime() });
          fetching.delete(record.id);
          refreshDossier(record.id);
        });
    };

    const hubFor = (record: DossierRecord) => {
      let hub = dossierHubs.get(record.id);
      if (hub === undefined) {
        hub = Effect.runSync(makeSubscriptionHub(dossierView(record)));
        dossierHubs.set(record.id, hub);
      }
      return hub;
    };

    return {
      findCompany: (query) =>
        dataProviders === undefined
          ? Effect.fail(notSetUp)
          : Effect.tryPromise({ try: () => dataProviders.findCompany(query), catch: toProvidersFailed }).pipe(
              Effect.map(({ matches, problems }) => ({
                matches: matches.map((m) => {
                  const dossierId = store.dossierForIssuer(m.issuerId);
                  return dossierId === undefined ? m : { ...m, dossierId };
                }),
                problems,
              })),
            ),

      createDossier: (input, stamp) =>
        Effect.gen(function* () {
          if (dataProviders === undefined) return yield* Effect.fail(notSetUp);
          const existing = store.dossierForIssuer(input.issuerId);
          if (existing !== undefined) return { dossierId: existing };
          // The Host fills the Dossier from the provider, not from the Client.
          const issuer = yield* Effect.tryPromise({ try: () => dataProviders.issuer(input.issuerId), catch: toProvidersFailed });
          const raced = store.dossierForIssuer(input.issuerId);
          if (raced !== undefined) return { dossierId: raced };
          const listing = issuer.listings.find((l) => l.listingId === input.listingId) ?? issuer.listings[0];
          const id = chooseDossierId(listing, issuer.name, (candidate) => store.dossierIds().includes(candidate));
          const record: DossierRecord = {
            id,
            name: issuer.name,
            ...(issuer.legalName ? { legalName: issuer.legalName } : {}),
            ...(issuer.sector ? { sector: issuer.sector } : {}),
            ...(issuer.country ? { country: issuer.country } : {}),
            ...(issuer.lei ? { lei: issuer.lei } : {}),
            issuerIds: [input.issuerId],
            listings: issuer.listings,
            ...(listing ? { primaryListingId: listing.listingId } : {}),
            createdAt: now().toISOString(),
          };
          store.createDossier(record, stamp);
          // The store is the record; the file is a readable copy.
          yield* Effect.try(() => writeDossierFile(options.researchFolder, record)).pipe(
            Effect.catch((error) => Effect.logWarning(`Couldn't write ${id}/dossier.md: ${String(error)}`)),
          );
          return { dossierId: id };
        }),

      setPinned: (dossierId, pinned, stamp) =>
        store.dossier(dossierId) === undefined
          ? Effect.fail(new DossierNotFound({ dossierId }))
          : Effect.sync(() => store.setPinned(dossierId, pinned, stamp)),

      watchSidebar: (resume) => sidebar.subscribe(resume),

      watchDossier: (dossierId, resume) => {
        const record = store.dossier(dossierId);
        if (record === undefined) return Stream.fail(new DossierNotFound({ dossierId }));
        const hub = hubFor(record);
        fetchPrice(record);
        return hub.subscribe(resume);
      },

      readCitation: ({ dossierId, path, citationId, figure }) =>
        Effect.gen(function* () {
          if (store.dossier(dossierId) === undefined) return yield* new DossierNotFound({ dossierId });
          if (!READABLE.test(path) || store.fileText(dossierId, path) === undefined) return yield* new NoteNotFound({ dossierId, path });
          const viewer = options.citations;
          const view = viewer === undefined ? undefined : yield* Effect.promise(() => viewer.read(dossierId, path, citationId, figure));
          if (view === undefined) return yield* new CitationNotFound({ dossierId, path, citationId });
          return view;
        }),

      editNote: ({ dossierId, path, base, changes }, stamp) =>
        Effect.gen(function* () {
          if (store.dossier(dossierId) === undefined) return yield* new DossierNotFound({ dossierId });
          if (!READABLE.test(path) || store.fileText(dossierId, path) === undefined) return yield* new NoteNotFound({ dossierId, path });
          const refused = (reason: NoteEditRefused["reason"]) => new NoteEditRefused({ dossierId, path, reason });
          if (!EDITABLE.test(path)) return yield* refused("notEditable");
          const text = store.fileTextAt(dossierId, path, base);
          if (text === undefined) return yield* refused("unknownVersion");
          // The front matter isn't edited as text; Mark reviewed changes its status.
          if (!validChanges(changes, describeNote(path, text).bodyStart, text.length)) return yield* refused("badChanges");
          const version = store.editFile(dossierId, path, base, changes, { _tag: "Analyst", device: stamp.deviceId }, {
            ...(stamp.requestId !== undefined ? { requestId: stamp.requestId } : {}),
          });
          const revision = store.fileRevision(dossierId, path) ?? 0;
          options.onNoteEdited?.(dossierId, path);
          return { version: [...version], revision };
        }),

      watchNote: (dossierId, path, resume) => {
        const record = store.dossier(dossierId);
        if (record === undefined) return Stream.fail(new DossierNotFound({ dossierId }));
        const notFound = new NoteNotFound({ dossierId, path });
        if (!READABLE.test(path)) return Stream.fail(notFound);
        const key = `${dossierId}/${path}`;
        let entry = noteHubs.get(key);
        if (entry === undefined) {
          const view = noteView(record, path);
          if (view === undefined) return Stream.fail(notFound);
          // Note text is large; keep fewer updates for resuming.
          entry = { dossierId, path, hub: Effect.runSync(makeSubscriptionHub(view, { bufferSize: 16 })) };
          noteHubs.set(key, entry);
        }
        return entry.hub.subscribe(resume);
      },
    };
  });
