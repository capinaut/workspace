import * as Schema from "effect/Schema";

/**
 * Every command carries a request id the Client makes up once, so a retry
 * over a flaky network runs the command once (it doesn't create two Dossiers).
 * Commands never carry an author: the Host takes who and which device from
 * the authenticated connection.
 */
export const RequestId = Schema.String.check(
  Schema.isPattern(/^[A-Za-z0-9_-]{16,64}$/),
).pipe(Schema.brand("RequestId"));
export type RequestId = typeof RequestId.Type;

/** Adds `requestId` to a command's payload fields. */
export const commandPayload = <F extends Schema.Struct.Fields>(fields: F) =>
  Schema.Struct({ requestId: RequestId, ...fields });
