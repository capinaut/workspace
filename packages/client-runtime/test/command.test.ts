import { test } from "node:test";
import assert from "node:assert/strict";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { RequestId } from "@capinaut/contracts";
import { newRequestId, sendCommand } from "../src/command.ts";

test("request ids are well formed and unique", () => {
  const a = newRequestId();
  assert.equal(Schema.is(RequestId)(a), true);
  assert.notEqual(a, newRequestId());
});

test("a command retried after a dropped connection keeps its request id", async () => {
  const seen: Array<string> = [];
  const result = await Effect.runPromise(
    sendCommand(
      (payload: { readonly requestId: string; readonly name: string }) =>
        Effect.suspend(() => {
          seen.push(payload.requestId);
          return seen.length < 3 ? Effect.fail({ _tag: "Disconnected" as const }) : Effect.succeed(payload.name);
        }),
      { name: "ACME" },
      { isRetryable: (e) => e._tag === "Disconnected", retryDelayMs: 1 },
    ),
  );
  assert.equal(result, "ACME");
  assert.equal(seen.length, 3);
  assert.equal(new Set(seen).size, 1);
});

test("a refusal is not retried", async () => {
  let calls = 0;
  const exit = await Effect.runPromiseExit(
    sendCommand(
      () =>
        Effect.suspend(() => {
          calls += 1;
          return Effect.fail({ _tag: "Refused" as const });
        }),
      {},
      { isRetryable: (e) => e._tag !== "Refused", retryDelayMs: 1 },
    ),
  );
  assert.equal(exit._tag, "Failure");
  assert.equal(calls, 1);
});
