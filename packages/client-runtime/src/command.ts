import * as Effect from "effect/Effect";
import * as Schedule from "effect/Schedule";
import type { RequestId } from "@capinaut/contracts";

/** A fresh request id: `r_` and 22 url-safe random characters. */
export const newRequestId = (): RequestId => {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  const id = btoa(String.fromCharCode(...bytes)).replaceAll("+", "-").replaceAll("/", "_").replaceAll("=", "");
  return `r_${id}` as RequestId;
};

/**
 * Sends a command with a request id made once, and retries retryable
 * failures (a dropped connection) with that same id, so the Host runs it once.
 */
export const sendCommand = <P extends object, A, E, R>(
  run: (payload: P & { readonly requestId: RequestId }) => Effect.Effect<A, E, R>,
  payload: P,
  options: {
    readonly isRetryable: (error: E) => boolean;
    readonly retries?: number;
    readonly retryDelayMs?: number;
    /** A request id made earlier, when the caller sends the same command again itself. */
    readonly requestId?: RequestId;
  },
): Effect.Effect<A, E, R> =>
  Effect.suspend(() => {
    const withId = { ...payload, requestId: options.requestId ?? newRequestId() };
    return run(withId).pipe(
      Effect.retry({
        while: options.isRetryable,
        times: options.retries ?? 5,
        schedule: Schedule.exponential(options.retryDelayMs ?? 250),
      }),
    );
  });
