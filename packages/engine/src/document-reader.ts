import type { DocumentReader, ReadResult } from "./citation-check.ts";
import { type DataProviders, type DocumentText, ProvidersError } from "./data-providers.ts";

// Reading cited documents through the gateway, for citation health. Text is
// held in memory for a while so many citations on one page cost one call;
// it's never written to disk (slice 1 keeps no copy of document text).

/** Characters asked for per call: fewer calls under a provider's rate limit. */
const READ_CHARS = 200_000;

/** The errors of a provider that answered, and won't read this: asking again gets the same answer. */
const REFUSALS: ReadonlySet<string> = new Set(["invalid_argument", "unsupported_capability", "not_entitled"]);

export interface ReaderOptions {
  /** How long a read is reused. Default an hour. */
  readonly ttlMs?: number;
  /** Reads held at once. */
  readonly maxEntries?: number;
  /** Calls to the provider at once. */
  readonly concurrency?: number;
  /** Pages of a whole document read before giving up. */
  readonly maxCalls?: number;
  /** Waits after a provider's rate limit before giving up on a read. */
  readonly maxRetries?: number;
  readonly now?: () => number;
  readonly sleep?: (ms: number) => Promise<void>;
}

/** One read, of a document or a part of it. An urgent one goes ahead of the others waiting for the provider. */
interface Reading {
  urgent: boolean;
}

export const providerReader = (providers: DataProviders, options: ReaderOptions = {}): DocumentReader => {
  const ttlMs = options.ttlMs ?? 60 * 60 * 1000;
  const maxEntries = options.maxEntries ?? 300;
  const concurrency = options.concurrency ?? 2;
  const maxCalls = options.maxCalls ?? 80;
  const now = options.now ?? Date.now;
  const maxRetries = options.maxRetries ?? 8;
  const sleep = options.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  const cache = new Map<string, { at: number; result: Promise<ReadResult>; reading: Reading }>();

  let running = 0;
  const waiting: Array<{ readonly reading: Reading; readonly start: () => void }> = [];
  /** The newest urgent read, such as what the viewer just opened; else the oldest. */
  const startNext = () => waiting.splice(Math.max(0, waiting.findLastIndex((w) => w.reading.urgent)), 1)[0]?.start();
  // A provider's per-minute limit pauses every read until it has passed.
  let pausedUntil = 0;
  const limited = async <A>(task: () => Promise<A>, reading: Reading): Promise<A> => {
    for (let attempt = 0; ; attempt++) {
      if (running >= concurrency) await new Promise<void>((resolve) => void waiting.push({ reading, start: resolve }));
      running++;
      try {
        const wait = pausedUntil - now();
        if (wait > 0) await sleep(wait);
        return await task();
      } catch (error) {
        // A per-minute limit is waited out; a longer one (a month's budget used up) is "unreachable" now.
        if (!(error instanceof ProvidersError) || error.code !== "rate_limited" || attempt >= maxRetries || (error.retryAfterSeconds ?? 20) > 300) throw error;
        pausedUntil = Math.max(pausedUntil, now() + (error.retryAfterSeconds ?? 20) * 1000);
      } finally {
        running--;
        startNext();
      }
    }
  };

  // A provider that isn't set up here isn't the document's fault: that's "couldn't check".
  const failure = (error: unknown): ReadResult => {
    const message = error instanceof Error ? error.message : String(error);
    const code = error instanceof ProvidersError ? error.code : undefined;
    if (code === "not_found" && !/not configured/.test(message)) return { ok: false, reason: "not-found", message };
    return { ok: false, reason: code !== undefined && REFUSALS.has(code) ? "refused" : "unreachable", message };
  };

  const fetch = async (documentId: string, locator: Record<string, string | number> | undefined, reading: Reading): Promise<ReadResult> => {
    try {
      let text = "";
      let translation: DocumentText["translation"];
      let first: Omit<DocumentText, "nextCursor" | "text" | "translation"> = {};
      let cursor: string | undefined;
      for (let call = 0; call < maxCalls; call++) {
        const page = await limited(
          () => providers.readDocument(documentId, { ...(locator ? { locator } : {}), maxChars: READ_CHARS, ...(cursor ? { cursor } : {}) }),
          reading,
        );
        if (call === 0) first = { ...(page.document ? { document: page.document } : {}), ...(page.origin ? { origin: page.origin } : {}), ...(page.asOf ? { asOf: page.asOf } : {}) };
        // Parts join as they are: offsets in the text are the document's (a found spot's char_start).
        text += page.text;
        // The cited range's translation is shown beside it; a whole document is read for its original text.
        if (locator !== undefined && page.translation !== undefined) translation = { ...page.translation, text: (translation?.text ?? "") + page.translation.text };
        cursor = page.nextCursor;
        if (cursor === undefined) break;
      }
      return { ok: true, ...first, text, ...(translation !== undefined ? { translation } : {}) };
    } catch (error) {
      return failure(error);
    }
  };

  return {
    read: (provider, doc, locator, options) => {
      const documentId = `${provider}:${doc}`;
      const key = `${documentId}\u0000${JSON.stringify(locator ?? null)}`;
      const hit = cache.get(key);
      if (hit !== undefined && now() - hit.at < ttlMs) {
        if (options?.urgent) {
          // Waiting behind others that aren't, it goes ahead of them now.
          hit.reading.urgent = true;
          const at = waiting.findIndex((w) => w.reading === hit.reading);
          if (at >= 0) waiting.push(...waiting.splice(at, 1));
        }
        return hit.result;
      }
      const reading = { urgent: options?.urgent ?? false };
      const result = fetch(documentId, locator, reading);
      cache.set(key, { at: now(), result, reading });
      // Failures aren't reused: the next check asks again. A refusal is an answer.
      void result.then((r) => {
        if (!r.ok && r.reason !== "refused") cache.delete(key);
      });
      while (cache.size > maxEntries) cache.delete(cache.keys().next().value!);
      return result;
    },
  };
};
