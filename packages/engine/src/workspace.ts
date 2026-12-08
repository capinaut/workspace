import * as Effect from "effect/Effect";
import * as Stream from "effect/Stream";
import {
  DataProvidersNotSetUp,
  DossierNotFound,
  type DossierView,
  type FindCompanyResult,
  type Price,
  ProvidersFailed,
  type Resume,
  type SidebarView,
  type SubscriptionEvent,
} from "@capinaut/contracts";
import { type DataProviders, ProvidersError } from "./data-providers.ts";
import { chooseDossierId } from "./dossier-id.ts";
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
}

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
}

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

    const dossierView = (record: DossierRecord): DossierView => {
      const listing = primaryListing(record);
      return {
        id: record.id,
        name: record.name,
        ...(record.sector ? { sector: record.sector } : {}),
        ...(record.country ? { country: record.country } : {}),
        ...(listing ? { primaryListing: listing } : {}),
        pinned: store.pinned().includes(record.id),
        price: prices.get(record.id)?.price ?? null,
        // Citation health arrives with evidence notes (#31, #32).
        citations: { verified: 0, toCheck: 0, broken: 0 },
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

    store.subscribe(() => {
      Effect.runSync(sidebar.update(sidebarView));
      for (const id of dossierHubs.keys()) refreshDossier(id);
    });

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
    };
  });
