import { existsSync } from "node:fs";
import type { CompanyMatch, Listing, Price, ProviderProblem } from "@capinaut/contracts";
import { loadConfig, parseNamespaced } from "@capinaut/gateway";

/**
 * What the Host asks of the user's Data Providers, through the gateway
 * (founding spec §3.10). The gateway holds the keys, namespaces ids
 * (`<provider>:<id>`) and records every call for provenance.
 */
export interface IssuerDetails {
  readonly issuerId: string;
  readonly name: string;
  readonly legalName?: string;
  readonly sector?: string;
  readonly country?: string;
  readonly lei?: string;
  readonly listings: ReadonlyArray<Listing>;
}

export interface DataProviders {
  readonly findCompany: (
    query: string,
  ) => Promise<{ matches: ReadonlyArray<Omit<CompanyMatch, "dossierId">>; problems: ReadonlyArray<ProviderProblem> }>;
  readonly issuer: (issuerId: string) => Promise<IssuerDetails>;
  /** The latest close in the last two weeks, if the provider has prices. */
  readonly latestPrice: (listingId: string) => Promise<Price | undefined>;
  /** One page of a document's text: at `locator`, or from the start (`cursor` continues). */
  readonly readDocument: (
    documentId: string,
    options?: { readonly locator?: Record<string, string | number>; readonly cursor?: string; readonly maxChars?: number },
  ) => Promise<DocumentText>;
  /**
   * Passages of documents that match `query` (protocol `search_documents`). With `issuerId`, that issuer's
   * documents at its provider; else every provider's. A provider that fails among several is in `problems`.
   */
  readonly searchDocuments: (
    query: string,
    options?: { readonly issuerId?: string; readonly limit?: number },
  ) => Promise<{ readonly passages: ReadonlyArray<FoundPassage>; readonly problems: ReadonlyArray<FailedProvider> }>;
  readonly close: () => Promise<void>;
}

/** A passage a search found: in which document, where, as the provider returned it. */
export interface FoundPassage {
  readonly provider: string;
  /** The gateway's document id, `<provider>:<id>`. */
  readonly documentId: string;
  readonly text: string;
  readonly locator?: Record<string, string | number>;
  readonly title?: string;
  readonly url?: string;
  readonly language?: string;
  readonly filedAt?: string;
}

/** Every provider asked failed; `problems` says which and why. */
export class ProvidersError extends Error {
  readonly problems: ReadonlyArray<ProviderProblem>;
  /** The protocol error code when one provider answered with one, e.g. `not_found`. */
  readonly code: string | undefined;
  /** For `rate_limited`: how long the provider asked to wait. */
  readonly retryAfterSeconds: number | undefined;
  constructor(problems: ReadonlyArray<ProviderProblem>, code?: string, retryAfterSeconds?: number) {
    super(problems.map((p) => `${p.provider}: ${p.message}`).join("; "));
    this.problems = problems;
    this.code = code;
    this.retryAfterSeconds = retryAfterSeconds;
  }
}

/** The part of the gateway this adapter uses. */
export interface GatewayLike {
  callTool(
    name: string,
    args: Record<string, unknown>,
  ): Promise<{ content: Array<{ text: string }>; structuredContent?: unknown; isError?: boolean; _meta?: unknown }>;
  close(): Promise<void>;
}

type Json = Record<string, any>;

/** The provider a namespaced id (`<provider>:<id>`, ADR 0008) is from; "gateway" for one without. */
export const providerOf = (namespacedId: string) => parseNamespaced(namespacedId)?.provider ?? "gateway";

/** A provider that failed among several, and for `rate_limited`, how long it asked to wait. */
export interface FailedProvider extends ProviderProblem {
  readonly retryAfterSeconds?: number;
}

const problemsIn = (data: Json): Array<FailedProvider> =>
  Array.isArray(data.gateway_errors)
    ? data.gateway_errors.map((e: Json) => {
        const retryAfter = e.error?.code === "rate_limited" ? (e.error?.details?.retry_after_seconds ?? e.error?.retry_after_seconds) : undefined;
        return {
          provider: String(e.provider),
          message: String(e.error?.message ?? e.error?.code),
          ...(typeof retryAfter === "number" ? { retryAfterSeconds: retryAfter } : {}),
        };
      })
    : [];

const listingOf = (l: Json): Listing => ({
  listingId: String(l.listing_id),
  mic: String(l.mic),
  ticker: String(l.ticker),
  ...(l.isin ? { isin: String(l.isin) } : {}),
  ...(l.trading_currency ? { currency: String(l.trading_currency) } : {}),
});

/** A decimal string times 10^scale, without going through floating point when scale is 0. */
const scaled = (value: string, scale: number) => (scale === 0 ? value : String(Number(value) * 10 ** scale));

const isoDate = (date: Date) => date.toISOString().slice(0, 10);

/** What a provider says about a document it returns text from (protocol `read_document`). */
export interface DocumentMeta {
  readonly title?: string;
  /** The provider's page for the document. Protocol v0 gives a URL, not the original file. */
  readonly url?: string;
  readonly language?: string;
}

/** How a text was produced (protocol §4 origin). */
export interface Origin {
  readonly kind: string;
  readonly method?: string;
  readonly fromLanguage?: string;
  readonly toLanguage?: string;
}

export interface DocumentText {
  readonly text: string;
  readonly nextCursor?: string;
  readonly document?: DocumentMeta;
  readonly origin?: Origin;
  readonly asOf?: string;
  /** A translation the provider returns alongside the original, with how it was made. */
  readonly translation?: { readonly text: string; readonly origin?: Origin };
}

const originOf = (origin: Json | undefined): Origin | undefined =>
  origin?.kind === undefined
    ? undefined
    : {
        kind: String(origin.kind),
        ...(origin.method ? { method: String(origin.method) } : {}),
        ...(origin.from_language ? { fromLanguage: String(origin.from_language) } : {}),
        ...(origin.to_language ? { toLanguage: String(origin.to_language) } : {}),
      };

export const gatewayDataProviders = (gateway: GatewayLike, now: () => Date = () => new Date()): DataProviders => {
  const call = async (tool: string, args: Json): Promise<Json> => {
    const result = await gateway.callTool(tool, args);
    if (result.isError) {
      let error: Json = {};
      try {
        error = JSON.parse(result.content[0]?.text ?? "{}").error ?? {};
      } catch {
        // not JSON: use the text as it is
      }
      const fromProviders = problemsIn({ gateway_errors: error.details?.gateway_errors });
      // A call routed to one provider names it in the gateway's metadata.
      const routedTo: unknown = (result._meta as Json | undefined)?.["dev.capinaut/gateway"]?.providers;
      const provider = Array.isArray(routedTo) && routedTo.length === 1 ? String(routedTo[0]) : "gateway";
      const inner: Json = error.details?.gateway_errors?.[0]?.error ?? error;
      const code = inner.code ?? error.code;
      const retryAfter = inner.details?.retry_after_seconds ?? inner.retry_after_seconds ?? error.details?.retry_after_seconds;
      throw new ProvidersError(
        fromProviders.length > 0 ? fromProviders : [{ provider, message: String(error.message ?? result.content[0]?.text) }],
        typeof code === "string" ? code : undefined,
        typeof retryAfter === "number" ? retryAfter : undefined,
      );
    }
    return (result.structuredContent ?? {}) as Json;
  };

  return {
    findCompany: async (query) => {
      const data = await call("resolve", { query, limit: 20 });
      const matches = (data.matches ?? []).map((m: Json) => ({
        issuerId: String(m.issuer.issuer_id),
        name: String(m.issuer.name),
        ...(m.issuer.country ? { country: String(m.issuer.country) } : {}),
        provider: providerOf(String(m.issuer.issuer_id)),
        listings: (m.listings ?? []).map(listingOf),
      }));
      return { matches, problems: problemsIn(data).map(({ provider, message }) => ({ provider, message })) };
    },
    issuer: async (issuerId) => {
      const { issuer } = await call("get_issuer", { issuer_id: issuerId });
      return {
        issuerId: String(issuer.issuer_id),
        name: String(issuer.name),
        ...(issuer.legal_name ? { legalName: String(issuer.legal_name) } : {}),
        ...(issuer.sector ? { sector: String(issuer.sector) } : {}),
        ...(issuer.country ? { country: String(issuer.country) } : {}),
        ...(issuer.lei ? { lei: String(issuer.lei) } : {}),
        listings: (issuer.listings ?? []).map(listingOf),
      };
    },
    latestPrice: async (listingId) => {
      const from = isoDate(new Date(now().getTime() - 14 * 24 * 60 * 60 * 1000));
      const data = await call("get_prices", { listing_id: listingId, from, limit: 50 });
      const prices: Array<Json> = data.prices ?? [];
      const latest = prices.reduce<Json | undefined>((a, p) => (a === undefined || p.date > a.date ? p : a), undefined);
      if (latest === undefined) return undefined;
      return {
        close: scaled(String(latest.close.value), Number(latest.close.scale ?? 0)),
        ...(latest.close.currency ? { currency: String(latest.close.currency) } : {}),
        date: String(latest.date),
        provider: String(latest.source?.provider ?? providerOf(listingId)),
      };
    },
    readDocument: async (documentId, options = {}) => {
      const data = await call("read_document", {
        document_id: documentId,
        ...(options.locator ? { locator: options.locator } : {}),
        ...(options.cursor ? { cursor: options.cursor } : {}),
        ...(options.maxChars ? { max_chars: options.maxChars } : {}),
      });
      const document: Json = data.document ?? {};
      const origin = originOf(data.source?.origin);
      const translationOrigin = originOf(data.translation?.source?.origin);
      return {
        text: String(data.text ?? ""),
        ...(data.next_cursor ? { nextCursor: String(data.next_cursor) } : {}),
        document: {
          ...(document.title ? { title: String(document.title) } : {}),
          ...(document.url || data.source?.url ? { url: String(document.url ?? data.source.url) } : {}),
          ...(document.language ? { language: String(document.language) } : {}),
        },
        ...(origin ? { origin } : {}),
        ...(data.source?.as_of ? { asOf: String(data.source.as_of) } : {}),
        ...(typeof data.translation?.text === "string" && data.translation.text !== ""
          ? { translation: { text: data.translation.text, ...(translationOrigin ? { origin: translationOrigin } : {}) } }
          : {}),
      };
    },
    searchDocuments: async (query, options = {}) => {
      const data = await call("search_documents", {
        query,
        ...(options.issuerId ? { issuer_id: options.issuerId } : {}),
        ...(options.limit ? { limit: options.limit } : {}),
      });
      const passages = (data.passages ?? []).map((p: Json): FoundPassage => {
        const source: Json = p.source ?? {};
        const documentId = String(p.document_id);
        return {
          provider: String(p.gateway_provider ?? providerOf(documentId)),
          documentId,
          text: String(p.text ?? ""),
          ...(source.locator ? { locator: source.locator } : {}),
          ...(source.title ? { title: String(source.title) } : {}),
          ...(source.url ? { url: String(source.url) } : {}),
          ...(p.language ?? source.language ? { language: String(p.language ?? source.language) } : {}),
          ...(source.filed_at ? { filedAt: String(source.filed_at) } : {}),
        };
      });
      return { passages, problems: problemsIn(data) };
    },
    close: () => gateway.close(),
  };
};

/**
 * What a gateway configuration sets up: its providers' ids and its research
 * folder. Undefined when there's no file; throws when the file is invalid.
 */
export const readGatewaySetUp = (
  path: string,
): { readonly providers: ReadonlyArray<string>; readonly researchFolder?: string } | undefined => {
  if (!existsSync(path)) return undefined;
  const config = loadConfig(path);
  return {
    providers: config.providers.map((p) => p.id),
    ...(config.research_folder ? { researchFolder: config.research_folder } : {}),
  };
};
