import * as Schema from "effect/Schema";

/**
 * Every subscription starts with a snapshot, then sends numbered updates.
 *
 * `epoch` names one run of the Host's stream: when the Host restarts, the
 * epoch changes and old sequence numbers mean nothing. A Client resumes by
 * sending back the epoch and the last sequence number it applied.
 */
export const Resume = Schema.Struct({
  epoch: Schema.String,
  seq: Schema.Number,
});
export type Resume = typeof Resume.Type;

export const SubscribePayload = Schema.Struct({
  resume: Schema.optional(Resume),
});
export type SubscribePayload = typeof SubscribePayload.Type;

export const subscriptionEvent = <S extends Schema.Top>(value: S) =>
  Schema.Union([
    Schema.TaggedStruct("Snapshot", { epoch: Schema.String, seq: Schema.Number, value }),
    Schema.TaggedStruct("Update", { epoch: Schema.String, seq: Schema.Number, value }),
  ]);

export type SubscriptionEvent<A> =
  | { readonly _tag: "Snapshot"; readonly epoch: string; readonly seq: number; readonly value: A }
  | { readonly _tag: "Update"; readonly epoch: string; readonly seq: number; readonly value: A };
