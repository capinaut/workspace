import { randomUUID } from "node:crypto";
import * as Effect from "effect/Effect";
import * as PubSub from "effect/PubSub";
import * as Stream from "effect/Stream";
import type { Resume, SubscriptionEvent } from "@capinaut/contracts";

/**
 * One subscribable value on the Host: a snapshot, then numbered updates.
 *
 * The last `bufferSize` updates are kept so a Client that dropped can resume
 * from the sequence number it last applied. Anything else (another epoch,
 * too far back) gets a fresh snapshot. Updates here carry the whole value,
 * which suits small values like the Host's status; large values (note text)
 * will send changes instead. An update equal to the current value is not
 * sent.
 */
export interface SubscriptionHub<A> {
  readonly current: Effect.Effect<{ readonly epoch: string; readonly seq: number; readonly value: A }>;
  readonly update: (f: (value: A) => A) => Effect.Effect<void>;
  readonly subscribe: (resume?: Resume) => Stream.Stream<SubscriptionEvent<A>>;
}

type Update<A> = Extract<SubscriptionEvent<A>, { _tag: "Update" }>;

/** Views are plain data, so equal JSON means nothing changed. */
const sameJson = (a: unknown, b: unknown) => a === b || JSON.stringify(a) === JSON.stringify(b);

export const makeSubscriptionHub = <A>(
  initial: A,
  options: {
    readonly epoch?: string;
    readonly bufferSize?: number;
    readonly equals?: (a: A, b: A) => boolean;
  } = {},
): Effect.Effect<SubscriptionHub<A>> =>
  Effect.gen(function* () {
    const epoch = options.epoch ?? randomUUID();
    const bufferSize = options.bufferSize ?? 256;
    const equals = options.equals ?? sameJson;
    const pubsub = yield* PubSub.unbounded<Update<A>>();
    let value = initial;
    let seq = 0;
    const buffer: Array<Update<A>> = [];

    const initialEvents = (resume: Resume | undefined): Array<SubscriptionEvent<A>> => {
      const oldest = buffer[0]?.seq ?? seq + 1;
      const canResume =
        resume !== undefined && resume.epoch === epoch && resume.seq <= seq && resume.seq >= oldest - 1;
      if (canResume) return buffer.filter((u) => u.seq > resume.seq);
      return [{ _tag: "Snapshot", epoch, seq, value }];
    };

    return {
      current: Effect.sync(() => ({ epoch, seq, value })),
      update: (f) =>
        Effect.suspend(() => {
          const next = f(value);
          if (equals(next, value)) return Effect.void;
          value = next;
          seq += 1;
          const event: Update<A> = { _tag: "Update", epoch, seq, value };
          buffer.push(event);
          if (buffer.length > bufferSize) buffer.shift();
          return PubSub.publish(pubsub, event);
        }),
      subscribe: (resume) =>
        Stream.unwrap(
          Effect.gen(function* () {
            // Subscribe before reading the state, so no update falls between
            // the two; updates already covered are dropped by sequence number.
            const live = yield* PubSub.subscribe(pubsub);
            const first = initialEvents(resume);
            let last = first.at(-1)?.seq ?? resume?.seq ?? seq;
            const rest = Stream.fromSubscription(live).pipe(
              Stream.filter((event) => {
                if (event.seq <= last) return false;
                last = event.seq;
                return true;
              }),
            );
            return Stream.concat(Stream.fromIterable(first), rest);
          }),
        ),
    };
  });
