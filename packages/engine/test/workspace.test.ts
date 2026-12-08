import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Stream from "effect/Stream";
import type { DataProviders } from "../src/data-providers.ts";
import { openStore } from "../src/store.ts";
import { makeWorkspace } from "../src/workspace.ts";
import { fakeGateway } from "./fake-providers.ts";

const temp = () => mkdtempSync(join(tmpdir(), "capinaut-ws-"));
const device = { deviceId: "dev-1", requestId: "r_0123456789abcdef" };

const setUp = async (providers: DataProviders | "none" = fakeGateway([{ id: "ceewire" }]).dataProviders) => {
  const dataProviders = providers === "none" ? undefined : providers;
  const store = await openStore(temp());
  const researchFolder = temp();
  const workspace = await Effect.runPromise(
    makeWorkspace({ store, dataProviders, gatewayConfigPath: "/home/me/.capinaut/gateway.json", researchFolder }),
  );
  return { store, workspace, researchFolder };
};

const first = <A, E>(stream: Stream.Stream<A, E>, n = 1) => Effect.runPromise(stream.pipe(Stream.take(n), Stream.runCollect));

test("creating a Dossier fills it from the provider, writes dossier.md and stamps the device", async () => {
  const { store, workspace, researchFolder } = await setUp();
  const { dossierId } = await Effect.runPromise(workspace.createDossier({ issuerId: "ceewire:iss-1" }, device));
  assert.equal(dossierId, "EXB");
  const record = store.dossier("EXB");
  assert.equal(record?.name, "Example Bank AD (ceewire)");
  assert.equal(record?.primaryListingId, "ceewire:lst-1");
  assert.ok(existsSync(join(researchFolder, "dossiers", "EXB", "dossier.md")));
  assert.deepEqual(
    store.history("EXB").map(({ who, device, request }) => ({ who, device, request })),
    [{ who: "analyst", device: "dev-1", request: "r_0123456789abcdef" }],
  );
  await store.close();
});

test("creating a Dossier for a company that has one opens the existing one", async () => {
  const { store, workspace } = await setUp();
  const a = await Effect.runPromise(workspace.createDossier({ issuerId: "ceewire:iss-1" }, device));
  const b = await Effect.runPromise(workspace.createDossier({ issuerId: "ceewire:iss-1" }, device));
  assert.equal(a.dossierId, b.dossierId);
  assert.equal(store.dossierIds().length, 1);
  await store.close();
});

test("finding a company says which matches already have a Dossier", async () => {
  const { store, workspace } = await setUp();
  const before = await Effect.runPromise(workspace.findCompany("Example"));
  assert.equal(before.matches[0]?.dossierId, undefined);
  await Effect.runPromise(workspace.createDossier({ issuerId: "ceewire:iss-1" }, device));
  const after = await Effect.runPromise(workspace.findCompany("Example"));
  assert.equal(after.matches[0]?.dossierId, "EXB");
  await store.close();
});

test("without a gateway configuration, lookups say where to set one up", async () => {
  const { store, workspace } = await setUp("none");
  const exit = await Effect.runPromiseExit(workspace.findCompany("Example"));
  assert.ok(Exit.isFailure(exit));
  assert.match(JSON.stringify(exit.cause), /DataProvidersNotSetUp.*gateway\.json/);
  await store.close();
});

test("pinning shows in the sidebar subscription as a numbered update", async () => {
  const { store, workspace } = await setUp();
  await Effect.runPromise(workspace.createDossier({ issuerId: "ceewire:iss-1" }, device));
  const events = Effect.runPromise(workspace.watchSidebar().pipe(Stream.take(2), Stream.runCollect));
  await new Promise((r) => setTimeout(r, 10));
  await Effect.runPromise(workspace.setPinned("EXB", true, device));
  const [snapshot, update] = await events;
  assert.deepEqual(snapshot?.value, { pinned: [] });
  assert.equal(update?._tag, "Update");
  assert.deepEqual(update?.value, { pinned: [{ dossierId: "EXB", name: "Example Bank AD (ceewire)", ticker: "EXB" }] });
  await store.close();
});

test("a watched Dossier shows its header, then its price once the provider answers", async () => {
  const { store, workspace } = await setUp();
  await Effect.runPromise(workspace.createDossier({ issuerId: "ceewire:iss-1" }, device));
  const [snapshot, withPrice] = await first(workspace.watchDossier("EXB"), 2);
  assert.equal(snapshot?.value.primaryListing?.mic, "XBUL");
  assert.equal(snapshot?.value.price, null);
  assert.deepEqual(snapshot?.value.citations, { verified: 0, toCheck: 0, broken: 0 });
  assert.equal(withPrice?._tag, "Update");
  assert.equal(withPrice?.value.price?.provider, "ceewire");
  await store.close();
});

test("watching or pinning an unknown Dossier fails with DossierNotFound", async () => {
  const { store, workspace } = await setUp();
  const watched = await Effect.runPromiseExit(Stream.runCollect(workspace.watchDossier("NOPE")));
  assert.match(JSON.stringify(watched), /DossierNotFound/);
  const pinned = await Effect.runPromiseExit(workspace.setPinned("NOPE", true, device));
  assert.match(JSON.stringify(pinned), /DossierNotFound/);
  await store.close();
});
