import { test } from "node:test";
import assert from "node:assert/strict";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Stream from "effect/Stream";
import { makeSubscriptionHub } from "../src/subscription-hub.ts";

const run = <A>(effect: Effect.Effect<A, never, import("effect/Scope").Scope>) =>
  Effect.runPromise(Effect.scoped(effect));

test("a new subscriber gets a snapshot, then numbered updates", () =>
  run(
    Effect.gen(function* () {
      const hub = yield* makeSubscriptionHub({ n: 0 }, { epoch: "e1" });
      yield* hub.update(() => ({ n: 1 }));
      const fiber = yield* hub.subscribe().pipe(Stream.take(3), Stream.runCollect, Effect.forkScoped);
      yield* Effect.yieldNow;
      yield* hub.update(() => ({ n: 2 }));
      yield* hub.update(() => ({ n: 3 }));
      const events = yield* Fiber.join(fiber);
      assert.deepEqual(events, [
        { _tag: "Snapshot", epoch: "e1", seq: 1, value: { n: 1 } },
        { _tag: "Update", epoch: "e1", seq: 2, value: { n: 2 } },
        { _tag: "Update", epoch: "e1", seq: 3, value: { n: 3 } },
      ]);
    }),
  ));

test("resuming in the same epoch replays only the missed updates", () =>
  run(
    Effect.gen(function* () {
      const hub = yield* makeSubscriptionHub({ n: 0 }, { epoch: "e1" });
      for (const n of [1, 2, 3, 4]) yield* hub.update(() => ({ n }));
      const events = yield* hub.subscribe({ epoch: "e1", seq: 2 }).pipe(Stream.take(2), Stream.runCollect);
      assert.deepEqual(events, [
        { _tag: "Update", epoch: "e1", seq: 3, value: { n: 3 } },
        { _tag: "Update", epoch: "e1", seq: 4, value: { n: 4 } },
      ]);
    }),
  ));

test("resuming when already up to date sends nothing until the next update", () =>
  run(
    Effect.gen(function* () {
      const hub = yield* makeSubscriptionHub({ n: 0 }, { epoch: "e1" });
      yield* hub.update(() => ({ n: 1 }));
      const fiber = yield* hub
        .subscribe({ epoch: "e1", seq: 1 })
        .pipe(Stream.take(1), Stream.runCollect, Effect.forkScoped);
      yield* Effect.yieldNow;
      yield* hub.update(() => ({ n: 2 }));
      const events = yield* Fiber.join(fiber);
      assert.deepEqual(events, [{ _tag: "Update", epoch: "e1", seq: 2, value: { n: 2 } }]);
    }),
  ));

test("resuming from another epoch, or from too far back, gets a fresh snapshot", () =>
  run(
    Effect.gen(function* () {
      const hub = yield* makeSubscriptionHub({ n: 0 }, { epoch: "e2", bufferSize: 2 });
      for (const n of [1, 2, 3, 4]) yield* hub.update(() => ({ n }));
      const otherEpoch = yield* hub.subscribe({ epoch: "e1", seq: 3 }).pipe(Stream.take(1), Stream.runCollect);
      assert.deepEqual(otherEpoch, [{ _tag: "Snapshot", epoch: "e2", seq: 4, value: { n: 4 } }]);
      const tooOld = yield* hub.subscribe({ epoch: "e2", seq: 1 }).pipe(Stream.take(1), Stream.runCollect);
      assert.deepEqual(tooOld, [{ _tag: "Snapshot", epoch: "e2", seq: 4, value: { n: 4 } }]);
      const fromTheFuture = yield* hub.subscribe({ epoch: "e2", seq: 9 }).pipe(Stream.take(1), Stream.runCollect);
      assert.deepEqual(fromTheFuture, [{ _tag: "Snapshot", epoch: "e2", seq: 4, value: { n: 4 } }]);
    }),
  ));

test("an update that changes nothing is not sent", () =>
  run(
    Effect.gen(function* () {
      const hub = yield* makeSubscriptionHub({ n: 0 }, { epoch: "e1" });
      yield* hub.update((s) => s);
      yield* hub.update(() => ({ n: 0 }));
      assert.deepEqual(yield* hub.current, { epoch: "e1", seq: 0, value: { n: 0 } });
    }),
  ));
