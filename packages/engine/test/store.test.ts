import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type DossierRecord, openStore } from "../src/store.ts";

const tempDir = () => mkdtempSync(join(tmpdir(), "capinaut-store-"));

const micb: DossierRecord = {
  id: "MICB",
  name: "Moldindconbank",
  sector: undefined as unknown as string,
  issuerIds: ["ceewire:iss_1"],
  listings: [{ listingId: "ceewire:lst_1", mic: "XMOL", ticker: "MICB" }],
  primaryListingId: "ceewire:lst_1",
  createdAt: "2026-12-08T10:00:00.000Z",
};

test("a created Dossier is stored, found by issuer, and kept across a restart", async () => {
  const dir = tempDir();
  const store = await openStore(dir);
  store.createDossier(micb, { deviceId: "dev-1", requestId: "r_1" });
  assert.equal(store.dossier("MICB")?.name, "Moldindconbank");
  assert.equal(store.dossierForIssuer("ceewire:iss_1"), "MICB");
  assert.equal(store.dossierForIssuer("ceewire:iss_2"), undefined);
  await store.close();

  const reopened = await openStore(dir);
  assert.deepEqual(reopened.dossierIds(), ["MICB"]);
  assert.equal(reopened.dossier("MICB")?.listings[0]?.ticker, "MICB");
  await reopened.close();
});

test("every change records who made it, from which device, for which request", async () => {
  const store = await openStore(tempDir());
  store.createDossier(micb, { deviceId: "dev-1", requestId: "r_1" });
  const [created] = store.history("MICB");
  assert.deepEqual({ ...created, time: 0 }, { who: "analyst", device: "dev-1", request: "r_1", time: 0 });
  await store.close();
});

test("pinning and unpinning keep the order, and pinning twice changes nothing", async () => {
  const store = await openStore(tempDir());
  store.createDossier(micb, { deviceId: "d" });
  store.createDossier({ ...micb, id: "VAKBN", issuerIds: ["ceewire:iss_2"] }, { deviceId: "d" });
  let changes = 0;
  store.subscribe(() => changes++);
  store.setPinned("VAKBN", true, { deviceId: "d" });
  store.setPinned("MICB", true, { deviceId: "d" });
  store.setPinned("MICB", true, { deviceId: "d" });
  assert.deepEqual(store.pinned(), ["VAKBN", "MICB"]);
  assert.equal(changes, 2);
  store.setPinned("VAKBN", false, { deviceId: "d" });
  assert.deepEqual(store.pinned(), ["MICB"]);
  await store.close();
});

test("a Dossier id can only be used once", async () => {
  const store = await openStore(tempDir());
  store.createDossier(micb, { deviceId: "d" });
  assert.throws(() => store.createDossier(micb, { deviceId: "d" }));
  await store.close();
});
