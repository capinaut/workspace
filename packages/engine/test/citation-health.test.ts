import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { DocumentReader } from "../src/citation-check.ts";
import { makeCitationHealth } from "../src/citation-health.ts";
import { openStore } from "../src/store.ts";

const temp = () => mkdtempSync(join(tmpdir(), "capinaut-health-"));
const agent = { _tag: "Agent", harness: "claude-code" } as const;
const page = "Total: 33,784 and 42,604. Leases 21,612.";

const counting = (state: { down?: boolean } = {}) => {
  const reads: Array<string> = [];
  const reader: DocumentReader = {
    read: async (_provider, doc, locator) => {
      reads.push(`${doc}:${JSON.stringify(locator ?? null)}`);
      if (state.down) return { ok: false, reason: "unreachable", message: "connection refused" };
      return { ok: true, text: page };
    },
  };
  return { reader, reads, state };
};

const note = (figure: string) =>
  `# Debt\n\nBank loans ${figure}.[^s1] Debt with leases.[^c1]\n\n[^s1]: provider=ceewire; doc=d1; page=107; as_of=x; redistribution=unknown; origin=as_filed\n[^c1]: calc=calcs/debt.md#c1\n`;
const calcs = (leases: string) =>
  `## Inputs\n\n| id | input | value | unit | period | source |\n|---|---|---|---|---|---|\n| i1 | Loans | 33,784 | EUR k | x | [^s1] |\n| i2 | Leases | ${leases} | EUR k | x | [^s1] |\n\n## Calculations\n\n| id | what | formula | result | unit |\n|---|---|---|---|---|\n| c1 | Debt | i1 + i2 | x | EUR k |\n\n[^s1]: provider=ceewire; doc=d1; page=107; as_of=x; redistribution=unknown; origin=as_filed\n`;

const setUp = async (dataDir = temp()) => {
  const store = await openStore(dataDir);
  if (store.dossier("MICB") === undefined) {
    store.createDossier({ id: "MICB", name: "MICB", issuerIds: [], listings: [], createdAt: "2026-12-08T10:00:00Z" }, { deviceId: "d" });
  }
  return { store, dataDir };
};

const states = (health: ReturnType<typeof makeCitationHealth>, path = "notes/debt.md") =>
  Object.fromEntries([...(health.results("MICB", path)?.byId ?? new Map()).entries()].map(([id, r]) => [id, r.state]));

test("a note's citations are checked when it arrives, and again when it or a calc it uses changes", async () => {
  const { store } = await setUp();
  const { reader, reads } = counting();
  const health = makeCitationHealth({ store, reader, dataDir: temp() });
  store.writeFile("MICB", "calcs/debt.md", calcs("21,612"), agent);
  store.writeFile("MICB", "notes/debt.md", note("33,784"), agent);
  await health.idle();
  assert.deepEqual(states(health), { s1: "verified", c1: "verified" });
  assert.equal(health.results("MICB", "notes/debt.md")?.checking, false);

  store.writeFile("MICB", "notes/debt.md", note("99,999"), agent);
  await health.idle();
  assert.equal(states(health).s1, "broken");

  store.writeFile("MICB", "calcs/debt.md", calcs("88,888"), agent);
  await health.idle();
  assert.equal(states(health).c1, "broken");
  assert.ok(reads.length > 0);
  health.close();
  await store.close();
});

test("results are kept across a restart; an unchanged note isn't checked again", async () => {
  const healthDir = temp();
  const { store, dataDir } = await setUp();
  const first = counting();
  const health = makeCitationHealth({ store, reader: first.reader, dataDir: healthDir });
  store.writeFile("MICB", "notes/debt.md", note("33,784"), agent);
  await health.idle();
  health.close();
  await store.close();

  const { store: again } = await setUp(dataDir);
  const second = counting();
  const reopened = makeCitationHealth({ store: again, reader: second.reader, dataDir: healthDir });
  await reopened.idle();
  assert.equal(states(reopened).s1, "verified");
  assert.equal(second.reads.length, 0);
  reopened.close();
  await again.close();
});

test("when the provider can't be reached, the last result is kept in the detail", async () => {
  const { store } = await setUp();
  const provider = counting();
  const health = makeCitationHealth({ store, reader: provider.reader, dataDir: temp() });
  store.writeFile("MICB", "notes/debt.md", note("33,784"), agent);
  await health.idle();
  provider.state.down = true;
  store.writeFile("MICB", "notes/debt.md", `${note("33,784")}\nMore.\n`, agent);
  await health.idle();
  const s1 = health.results("MICB", "notes/debt.md")?.byId.get("s1");
  assert.equal(s1?.state, "couldntCheck");
  assert.match(s1!.detail, /last check .*verified/i);
  health.close();
  await store.close();
});

test("a note a provider couldn't be reached for is checked again later, though it didn't change", async () => {
  const { store } = await setUp();
  const provider = counting({ down: true });
  const health = makeCitationHealth({ store, reader: provider.reader, dataDir: temp(), retryMs: 20 });
  store.writeFile("MICB", "notes/debt.md", note("33,784"), agent);
  await health.idle();
  assert.equal(states(health).s1, "couldntCheck");
  provider.state.down = false;
  for (let i = 0; i < 50 && states(health).s1 !== "verified"; i++) {
    await new Promise((resolve) => setTimeout(resolve, 10));
    await health.idle();
  }
  assert.equal(states(health).s1, "verified");
  health.close();
  await store.close();
});

test("without Data Providers every citation says why it couldn't be checked", async () => {
  const { store } = await setUp();
  const health = makeCitationHealth({ store, reader: undefined, dataDir: temp() });
  store.writeFile("MICB", "notes/debt.md", note("33,784"), agent);
  await health.idle();
  assert.equal(states(health).s1, "couldntCheck");
  assert.match(health.results("MICB", "notes/debt.md")!.byId.get("s1")!.detail, /No Data Providers/);
  health.close();
  await store.close();
});

test("an unreachable provider says each marker's own last check, by the marker, after a marker is added above", async () => {
  const { store } = await setUp();
  const provider = counting();
  const health = makeCitationHealth({ store, reader: provider.reader, dataDir: temp() });
  const text = (above: string) =>
    `# Debt\n\n${above}Bank loans 33,784.[^s1] Bonds 99,999.[^s1]\n\n[^s1]: provider=ceewire; doc=d1; page=107; as_of=x; redistribution=unknown; origin=as_filed\n`;
  store.writeFile("MICB", "notes/debt.md", text(""), agent);
  await health.idle();
  provider.state.down = true;
  store.writeFile("MICB", "notes/debt.md", text("Leases 21,612.[^s1]\n\n"), agent);
  await health.idle();
  const markers = health.results("MICB", "notes/debt.md")?.byId.get("s1")?.markers ?? [];
  assert.deepEqual(
    markers.map((m) => [m.state, /Last check .*: (\w+)\.$/.exec(m.detail)?.[1]]),
    [["couldntCheck", undefined], ["couldntCheck", "verified"], ["couldntCheck", "broken"]],
  );
  health.close();
  await store.close();
});
