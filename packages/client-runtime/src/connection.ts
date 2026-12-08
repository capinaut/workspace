import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Stream from "effect/Stream";
import { RpcClient, RpcSerialization } from "effect/rpc";
import { Socket } from "effect/socket";
import {
  HostRpcs,
  type HostInfo,
  type HostStatus,
  WS_PATH,
  sessionProtocols,
} from "@capinaut/contracts";
import { checkSession } from "./sign-in.ts";
import { applyEvent, emptySubscription, resumeFrom, type SubscriptionState } from "./subscription-state.ts";

/**
 * - `connecting`: the first connection is being made.
 * - `connected`: the contract is live.
 * - `disconnected`: it dropped; the Client keeps trying and resumes when back.
 * - `refused`: the Host no longer knows this device; sign in again.
 */
export type ConnectionStatus = "connecting" | "connected" | "disconnected" | "refused";

export interface ConnectionSnapshot {
  readonly status: ConnectionStatus;
  /** The Host last connected to; kept while disconnected so the UI can name it. */
  readonly host: HostInfo | undefined;
  readonly hostStatus: SubscriptionState<HostStatus>;
}

export interface HostConnection {
  readonly getSnapshot: () => ConnectionSnapshot;
  readonly subscribe: (listener: () => void) => () => void;
  readonly close: () => void;
}

export interface ConnectOptions {
  /** The Host's origin, e.g. `http://127.0.0.1:7317`. */
  readonly origin: string;
  readonly sessionSecret: string;
  readonly reconnectDelayMs?: { readonly min: number; readonly max: number };
  /** How often to ping; a Host silent for this long counts as dropped. */
  readonly pingIntervalMs?: number;
}

class Gap {
  readonly _tag = "Gap";
}

export const connectToHost = (options: ConnectOptions): HostConnection => {
  const listeners = new Set<() => void>();
  let snapshot: ConnectionSnapshot = {
    status: "connecting",
    host: undefined,
    hostStatus: emptySubscription(),
  };
  const set = (patch: Partial<ConnectionSnapshot>) => {
    snapshot = { ...snapshot, ...patch };
    for (const listener of listeners) listener();
  };

  const wsUrl = `${options.origin.replace(/^http/, "ws")}${WS_PATH}`;
  const protocolLayer = RpcClient.layerProtocolSocket({
    retryTransientErrors: false,
    pingInterval: options.pingIntervalMs ?? 5000,
  }).pipe(
    Layer.provide(Socket.layerWebSocket(wsUrl, { protocols: sessionProtocols(options.sessionSecret) })),
    Layer.provide(Socket.layerWebSocketConstructorGlobal),
    Layer.provide(RpcSerialization.layerJson),
  );

  // One connection, from open to drop. Subscriptions resume from where the
  // last connection left off.
  const connection = Effect.gen(function* () {
    const client = yield* RpcClient.make(HostRpcs);
    const host = yield* client["host.info"]();
    set({ status: "connected", host });
    yield* client["host.status"]({ resume: resumeFrom(snapshot.hostStatus) }).pipe(
      Stream.runForEach((event) => {
        const next = applyEvent(snapshot.hostStatus, event);
        if (next === "gap") return Effect.fail(new Gap());
        set({ hostStatus: next });
        return Effect.void;
      }),
    );
  }).pipe(Effect.provide(protocolLayer), Effect.scoped);

  const min = options.reconnectDelayMs?.min ?? 250;
  const max = options.reconnectDelayMs?.max ?? 5000;
  const loop = Effect.gen(function* () {
    let delay = min;
    for (;;) {
      const exit = yield* Effect.exit(connection);
      const wasConnected = snapshot.status === "connected";
      if (exit._tag === "Failure" && exit.cause.reasons.some((r) => r._tag === "Fail" && r.error instanceof Gap)) {
        // An update went missing: start over from a snapshot.
        set({ hostStatus: { ...snapshot.hostStatus, position: undefined } });
      }
      const session = yield* Effect.promise(() => checkSession(options.origin, options.sessionSecret));
      if (session === "refused") {
        set({ status: "refused" });
        return;
      }
      if (snapshot.status !== "connecting") set({ status: "disconnected" });
      delay = wasConnected ? min : Math.min(delay * 2, max);
      yield* Effect.sleep(delay);
    }
  });

  const fiber = Effect.runFork(loop);

  return {
    getSnapshot: () => snapshot,
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    close: () => {
      Effect.runFork(Fiber.interrupt(fiber));
    },
  };
};
