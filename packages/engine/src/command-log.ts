import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";

/**
 * Runs each command once per request id. A retry with the same id (after a
 * dropped connection, say) waits for or replays the first answer, so it
 * can't create a second Dossier. An interrupted try is forgotten, so its
 * retry runs. The newest `capacity` ids are remembered.
 */
export interface CommandLog {
  readonly run: <A, E, R>(requestId: string, command: Effect.Effect<A, E, R>) => Effect.Effect<A, E, R>;
}

export const makeCommandLog = (options: { readonly capacity?: number } = {}): CommandLog => {
  const capacity = options.capacity ?? 1000;
  const entries = new Map<string, Deferred.Deferred<unknown, unknown>>();

  return {
    run: <A, E, R>(requestId: string, command: Effect.Effect<A, E, R>) =>
      Effect.suspend(() => {
        const existing = entries.get(requestId) as Deferred.Deferred<A, E> | undefined;
        if (existing !== undefined) return Deferred.await(existing);
        const done = Deferred.makeUnsafe<A, E>();
        entries.set(requestId, done as Deferred.Deferred<unknown, unknown>);
        if (entries.size > capacity) {
          const oldest = entries.keys().next().value;
          if (oldest !== undefined) entries.delete(oldest);
        }
        return command.pipe(
          Effect.onExit((exit) => {
            if (Exit.hasInterrupts(exit)) {
              entries.delete(requestId);
              return Deferred.interrupt(done);
            }
            return Deferred.done(done, exit);
          }),
        );
      }),
  };
};
