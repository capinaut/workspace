import * as Schema from "effect/Schema";
import { Rpc, RpcGroup } from "effect/rpc";
import { SubscribePayload, subscriptionEvent } from "./subscription.ts";

/** Bumped when a Client and a Host can no longer talk to each other. */
export const CONTRACT_VERSION = 1;

export const ConnectionInfo = Schema.Struct({
  deviceId: Schema.String,
  /**
   * A browser on the Host's own machine, signed in with the one-time token,
   * counts as on the Host: Host-only actions are allowed on this connection.
   */
  onHost: Schema.Boolean,
});
export type ConnectionInfo = typeof ConnectionInfo.Type;

export const HostInfo = Schema.Struct({
  hostId: Schema.String,
  hostName: Schema.String,
  engineVersion: Schema.String,
  contractVersion: Schema.Number,
  connection: ConnectionInfo,
});
export type HostInfo = typeof HostInfo.Type;

export const HostStatus = Schema.Struct({
  startedAt: Schema.String,
  clients: Schema.Number,
});
export type HostStatus = typeof HostStatus.Type;

export const HostStatusEvent = subscriptionEvent(HostStatus);
export type HostStatusEvent = typeof HostStatusEvent.Type;

export const HostInfoRpc = Rpc.make("host.info", { success: HostInfo });

export const HostStatusRpc = Rpc.make("host.status", {
  payload: SubscribePayload,
  success: HostStatusEvent,
  stream: true,
});

export class HostRpcs extends RpcGroup.make(HostInfoRpc, HostStatusRpc) {}
