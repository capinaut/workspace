import * as Schema from "effect/Schema";
import { Rpc, RpcGroup } from "effect/rpc";
import {
  CreateDossierPayload,
  DataProvidersNotSetUp,
  DossierEvent,
  DossierId,
  DossierNotFound,
  FindCompanyPayload,
  FindCompanyResult,
  ProvidersFailed,
  SetPinnedPayload,
  SidebarEvent,
  WatchDossierPayload,
} from "./dossier.ts";
import { HostInfo, HostStatusEvent } from "./host.ts";
import { SubscribePayload } from "./subscription.ts";

// Reads
export const HostInfoRpc = Rpc.make("host.info", { success: HostInfo });
export const FindCompanyRpc = Rpc.make("company.find", {
  payload: FindCompanyPayload,
  success: FindCompanyResult,
  error: Schema.Union([DataProvidersNotSetUp, ProvidersFailed]),
});

// Subscriptions: a snapshot, then numbered updates
export const HostStatusRpc = Rpc.make("host.status", {
  payload: SubscribePayload,
  success: HostStatusEvent,
  stream: true,
});
export const SidebarRpc = Rpc.make("sidebar.watch", {
  payload: SubscribePayload,
  success: SidebarEvent,
  stream: true,
});
export const DossierRpc = Rpc.make("dossier.watch", {
  payload: WatchDossierPayload,
  success: DossierEvent,
  error: DossierNotFound,
  stream: true,
});

// Commands: each carries a request id; the Host stamps who and which device
export const CreateDossierRpc = Rpc.make("dossier.create", {
  payload: CreateDossierPayload,
  success: Schema.Struct({ dossierId: DossierId }),
  error: Schema.Union([DataProvidersNotSetUp, ProvidersFailed]),
});
export const SetPinnedRpc = Rpc.make("dossier.setPinned", {
  payload: SetPinnedPayload,
  success: Schema.Void,
  error: DossierNotFound,
});

/** Everything a Client can ask of a Host, over one WebSocket. */
export class HostRpcs extends RpcGroup.make(
  HostInfoRpc,
  FindCompanyRpc,
  HostStatusRpc,
  SidebarRpc,
  DossierRpc,
  CreateDossierRpc,
  SetPinnedRpc,
) {}
