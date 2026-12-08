import { test } from "node:test";
import assert from "node:assert/strict";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import { makeCommandLog } from "../src/command-log.ts";

test("a retried request id runs the command once and gets the same answer", async () => {
  const log = makeCommandLog();
  let runs = 0;
  const command = Effect.sync(() => ++runs);
  assert.equal(await Effect.runPromise(log.run("req-1", command)), 1);
  assert.equal(await Effect.runPromise(log.run("req-1", command)), 1);
  assert.equal(await Effect.runPromise(log.run("req-2", command)), 2);
  assert.equal(runs, 2);
});

test("a retry while the first try still runs waits for it", async () => {
  const log = makeCommandLog();
  let runs = 0;
  const command = Effect.sleep("20 millis").pipe(Effect.map(() => ++runs));
  const [a, b] = await Effect.runPromise(
    Effect.all([log.run("req-1", command), log.run("req-1", command)], { concurrency: 2 }),
  );
  assert.deepEqual([a, b, runs], [1, 1, 1]);
});

test("a typed failure is remembered too", async () => {
  const log = makeCommandLog();
  let runs = 0;
  const command = Effect.suspend(() => {
    runs += 1;
    return Effect.fail("already exists" as const);
  });
  const first = await Effect.runPromiseExit(log.run("req-1", command));
  const second = await Effect.runPromiseExit(log.run("req-1", command));
  assert.ok(Exit.isFailure(first) && Exit.isFailure(second));
  assert.equal(runs, 1);
});

test("an interrupted try is forgotten, so the retry runs", async () => {
  const log = makeCommandLog();
  let runs = 0;
  const slow = Effect.sleep("1 second").pipe(Effect.map(() => ++runs));
  await Effect.runPromise(
    Effect.gen(function* () {
      const fiber = yield* Effect.forkChild(log.run("req-1", slow));
      yield* Effect.sleep("5 millis");
      yield* Fiber.interrupt(fiber);
    }),
  );
  assert.equal(await Effect.runPromise(log.run("req-1", Effect.sync(() => ++runs))), 1);
});

test("old request ids fall out once the log is full", async () => {
  const log = makeCommandLog({ capacity: 2 });
  let runs = 0;
  const command = Effect.sync(() => ++runs);
  for (const id of ["a", "b", "c"]) await Effect.runPromise(log.run(id, command));
  assert.equal(await Effect.runPromise(log.run("a", command)), 4);
});
