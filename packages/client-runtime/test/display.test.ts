import { test } from "node:test";
import assert from "node:assert/strict";
import { connectionLabel, connectionShortLabel, emptySubscription, type ConnectionSnapshot } from "../src/index.ts";

const host = {
  hostId: "h1",
  hostName: "studio-mac",
  engineVersion: "0.1.0",
  contractVersion: 1,
  connection: { deviceId: "d1", onHost: true },
};
const at = (status: ConnectionSnapshot["status"], withHost = true): ConnectionSnapshot => ({
  status,
  host: withHost ? host : undefined,
  hostStatus: emptySubscription(),
});

test("every Client words the connection the same way", () => {
  assert.equal(connectionLabel(at("connecting", false)), "Connecting…");
  assert.equal(connectionLabel(at("connected")), "Connected to studio-mac");
  assert.equal(connectionLabel(at("disconnected")), "Disconnected from studio-mac");
  assert.equal(connectionLabel(at("disconnected", false)), "Can't reach the Host");
  assert.equal(connectionLabel(at("refused")), "Signed out");
});

test("the short form fits the sidebar footer", () => {
  assert.equal(connectionShortLabel(at("disconnected")), "studio-mac · offline");
  assert.equal(connectionShortLabel(at("connected")), "Connected to studio-mac");
});
