import { type CandidateSource, type CandidateSources, describeLocator, type PassageView, type SearchProblem } from "@capinaut/contracts";
import { parseNamespaced } from "@capinaut/gateway";
import { type DocumentReader, footnotes, noProviders, placeQuote, readSource, wontOpen } from "./citation-check.ts";
import { pagesRead } from "./citation-view.ts";
import { type DataProviders, type FoundPassage, providerOf, ProvidersError } from "./data-providers.ts";
import type { Store } from "./store.ts";

// Navigate to source when a selection touches no citation
// (docs/ui/notes-and-citations.md#navigate-to-source, step 3): the Dossier
// Issuer's documents are searched at each of its providers, and each passage
// found is a candidate source, never a citation. Nothing is kept on disk.

export interface CandidateSourcesOptions {
  readonly store: Store;
  /** Undefined when the Host has no Data Providers. */
  readonly providers: DataProviders | undefined;
  /** The document reader the viewer uses, to open a document at a passage. */
  readonly reader: DocumentReader | undefined;
  /** How long a search is reused: going back to it costs no more credits. Default an hour. */
  readonly ttlMs?: number;
  readonly now?: () => Date;
}

export interface CandidateSearch {
  /**
   * Searches the documents of the Issuers of `dossierIds` (the Dossiers the note is about, `dossiersOf`)
   * for `query`, the documents the note cites first. A Dossier that isn't on this Host is skipped.
   */
  readonly search: (
    note: { readonly dossierId: string; readonly path: string },
    dossierIds: ReadonlyArray<string>,
    query: string,
  ) => Promise<CandidateSources>;
  /** A provider document at a passage a search found, the passage highlighted. */
  readonly read: (documentId: string, locator: Record<string, string | number>, passage: string) => Promise<PassageView>;
}

/** Passages asked of each provider. */
const LIMIT = 10;

type Searched = { readonly passages: ReadonlyArray<FoundPassage>; readonly problems: ReadonlyArray<SearchProblem> };

/**
 * What of a search passage the document's text writes: the passage, or else its longest sentence that it
 * does. A provider's passage can carry text the document doesn't (a heading, an ellipsis).
 */
const placeable = (text: string, passage: string): string => {
  if (placeQuote(text, passage) !== undefined) return passage;
  const sentences = passage
    .split(/(?<=[.!?])\s+|\n+|\s+\(/)
    .map((s) => s.trim())
    .filter((s) => s.length >= 12)
    .sort((a, b) => b.length - a.length);
  return sentences.find((s) => placeQuote(text, s) !== undefined) ?? passage;
};

export const makeCandidateSources = (options: CandidateSourcesOptions): CandidateSearch => {
  const { store, providers } = options;
  const now = options.now ?? (() => new Date());
  const ttlMs = options.ttlMs ?? 60 * 60 * 1000;
  const shared = options.reader ?? noProviders;
  const cache = new Map<string, { readonly at: number; readonly result: Promise<Searched> }>();

  /** One issuer's documents at its provider; a refusal is a problem, said with when its credits reset. */
  const problem = (provider: string, message: string, resetsIn: number | undefined): SearchProblem => ({
    provider,
    message,
    ...(resetsIn !== undefined ? { resetsAt: new Date(now().getTime() + resetsIn * 1000).toISOString() } : {}),
  });

  const searchIssuer = async (issuerId: string, query: string): Promise<Searched> => {
    if (providers === undefined) return { passages: [], problems: [] };
    try {
      const { passages, problems } = await providers.searchDocuments(query, { issuerId, limit: LIMIT });
      return { passages, problems: problems.map((p) => problem(p.provider, p.message, p.retryAfterSeconds)) };
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      const resetsIn = error instanceof ProvidersError && error.code === "rate_limited" ? error.retryAfterSeconds : undefined;
      return { passages: [], problems: [problem(providerOf(issuerId), message, resetsIn)] };
    }
  };

  const cached = (issuerId: string, query: string): Promise<Searched> => {
    const key = `${issuerId}\u0000${query}`;
    const hit = cache.get(key);
    if (hit !== undefined && now().getTime() - hit.at < ttlMs) return hit.result;
    const result = searchIssuer(issuerId, query);
    cache.set(key, { at: now().getTime(), result });
    // A failed search isn't reused: the next one asks again.
    void result.then((r) => {
      if (r.problems.length > 0) cache.delete(key);
    });
    while (cache.size > 100) cache.delete(cache.keys().next().value!);
    return result;
  };

  return {
    search: async (note, dossierIds, query) => {
      const issuerIds = [...new Set(dossierIds.flatMap((id) => store.dossier(id)?.issuerIds ?? []))];
      // The documents the note cites, by their gateway ids, with the titles the note gives them.
      const cited = new Map<string, string | undefined>();
      for (const fields of footnotes(store.fileText(note.dossierId, note.path) ?? "").values()) {
        const provider = fields.get("provider");
        const doc = fields.get("doc");
        if (provider !== undefined && doc !== undefined) cited.set(`${provider}:${doc}`, fields.get("title"));
      }
      const results = await Promise.all(issuerIds.map((issuerId) => cached(issuerId, query)));
      const candidates = results
        .flatMap((r) => r.passages)
        .filter((p) => p.text.trim() !== "")
        .map(
          (p): CandidateSource => ({
            provider: p.provider,
            documentId: p.documentId,
            title: p.title ?? cited.get(p.documentId) ?? p.documentId,
            locator: p.locator ?? {},
            where: describeLocator(p.locator),
            passage: p.text,
            ...(p.language !== undefined ? { language: p.language } : {}),
            ...(p.filedAt !== undefined ? { filedAt: p.filedAt } : {}),
            ...(p.url !== undefined ? { url: p.url } : {}),
            citedInNote: cited.has(p.documentId),
          }),
        );
      // Stable: within each group, the providers' own order.
      const ranked = [...candidates.filter((c) => c.citedInNote), ...candidates.filter((c) => !c.citedInNote)];
      return { query, candidates: ranked, problems: results.flatMap((r) => r.problems) };
    },

    read: async (documentId, locator, passage) => {
      const parsed = parseNamespaced(documentId);
      const [provider, doc] = parsed === null ? ["gateway", documentId] : [parsed.provider, parsed.id];
      const { text, place } = await readSource(
        (p, d, l) => shared.read(p, d, l, { urgent: true }),
        provider,
        doc,
        Object.keys(locator).length > 0 ? locator : undefined,
      );
      if (!text.ok) {
        return {
          _tag: "Unavailable",
          documentId,
          reason: text.reason === "not-found" ? "notFound" : text.reason,
          message:
            text.reason === "not-found"
              ? `${provider} doesn’t know this document.`
              : text.reason === "refused"
                ? wontOpen(provider, text.message)
                : `Couldn’t reach ${provider}, and the Host keeps no copy of document text: ${text.message}`,
        };
      }
      const meta = text.document;
      return {
        _tag: "Document",
        provider,
        documentId,
        title: meta?.title ?? doc,
        where: describeLocator(Object.keys(locator).length > 0 ? locator : undefined),
        ...(meta?.url ? { url: meta.url } : {}),
        ...(meta?.language ? { language: meta.language } : {}),
        ...(text.origin ? { origin: text.origin } : {}),
        ...(text.translation?.origin ? { translationOrigin: text.translation.origin } : {}),
        ...(text.asOf ? { asOf: text.asOf } : {}),
        pages: pagesRead(text, place, [], placeable(text.text, passage)),
      };
    },
  };
};
