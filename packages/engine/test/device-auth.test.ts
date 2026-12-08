import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openDeviceAuth } from "../src/device-auth.ts";

const tempDir = () => mkdtempSync(join(tmpdir(), "capinaut-auth-"));

test("a link token trades once for a device session", () => {
  const auth = openDeviceAuth(tempDir());
  const token = auth.issueLinkToken();
  const grant = auth.exchange(token);
  assert.ok(grant);
  assert.equal(auth.verify(grant.sessionSecret)?.id, grant.deviceId);
});

test("a reused link token is refused", () => {
  const auth = openDeviceAuth(tempDir());
  const token = auth.issueLinkToken();
  assert.ok(auth.exchange(token));
  assert.equal(auth.exchange(token), undefined);
});

test("a wrong link token is refused", () => {
  const auth = openDeviceAuth(tempDir());
  auth.issueLinkToken();
  assert.equal(auth.exchange("not-a-token"), undefined);
  assert.equal(auth.exchange(""), undefined);
});

test("an expired link token is refused", () => {
  let now = 1_000_000;
  const auth = openDeviceAuth(tempDir(), { now: () => now, linkTokenTtlMs: 60_000 });
  const token = auth.issueLinkToken();
  now += 60_001;
  assert.equal(auth.exchange(token), undefined);
});

test("an unknown session secret is refused", () => {
  const auth = openDeviceAuth(tempDir());
  assert.equal(auth.verify("nope"), undefined);
});

test("devices and link tokens survive a restart, and the link CLI shares the store", () => {
  const dir = tempDir();
  const first = openDeviceAuth(dir);
  const grant = first.exchange(first.issueLinkToken());
  assert.ok(grant);
  // `capinaut-host link` runs as another process on the same data directory.
  const token = openDeviceAuth(dir).issueLinkToken();
  assert.ok(first.exchange(token));
  const restarted = openDeviceAuth(dir);
  assert.equal(restarted.verify(grant.sessionSecret)?.id, grant.deviceId);
});

test("secrets are stored hashed, in files only the user can read", () => {
  const dir = tempDir();
  const auth = openDeviceAuth(dir);
  const grant = auth.exchange(auth.issueLinkToken());
  assert.ok(grant);
  const mode = statSync(join(dir, "devices.json")).mode & 0o777;
  assert.equal(mode, 0o600);
  const text = readFileSync(join(dir, "devices.json"), "utf8");
  assert.equal(text.includes(grant.sessionSecret), false);
});
