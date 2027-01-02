import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { DocumentReader } from "../src/citation-check.ts";
import { makeCitationHealth } from "../src/citation-health.ts";
import { openStore } from "../src/store.ts";
import { thesisCalcs, thesisText } from "./thesis-fixture.ts";
import { tempDir } from "../../gateway/test/temp-dir.ts";

const temp = () => tempDir("capinaut-health-");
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

test("until the recheck, a citation whose source changed has no result; the others keep theirs", async () => {
  const { store } = await setUp();
  const { reader } = counting();
  const health = makeCitationHealth({ store, reader, dataDir: temp() });
  store.writeFile("MICB", "calcs/debt.md", calcs("21,612"), agent);
  store.writeFile("MICB", "notes/debt.md", note("99,999"), agent);
  await health.idle();
  assert.deepEqual(states(health), { s1: "broken", c1: "verified" });

  store.writeFile("MICB", "notes/debt.md", note("99,999").replace("page=107", "page=108"), agent);
  assert.deepEqual(states(health), { c1: "verified" });
  await health.idle();
  assert.deepEqual(Object.keys(states(health)).sort(), ["c1", "s1"]);
  health.close();
  await store.close();
});

test("a file being typed in is checked again once it rests; a new one at once", async () => {
  const { store } = await setUp();
  const { reader, reads } = counting();
  const health = makeCitationHealth({ store, reader, dataDir: temp(), settleMs: 300 });
  const at = Date.now();
  store.writeFile("MICB", "notes/debt.md", note("33,784"), agent);
  assert.equal(reads.length, 0); // the change is answered before its check starts
  await health.idle();
  assert.ok(Date.now() - at < 300);
  const before = health.results("MICB", "notes/debt.md")!.byId.get("s1");
  for (const figure of ["33,785", "33,786", "99,999"]) {
    store.writeFile("MICB", "notes/debt.md", note(figure), agent);
    await new Promise((resolve) => setTimeout(resolve, 100));
    assert.equal(health.results("MICB", "notes/debt.md")?.byId.get("s1"), before);
  }
  await health.idle();
  assert.equal(states(health).s1, "broken");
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

test("an edit reads only the sources it changed, in the note or its calcs, also after a restart", async () => {
  const healthDir = temp();
  const { store, dataDir } = await setUp();
  const first = counting();
  const health = makeCitationHealth({ store, reader: first.reader, dataDir: healthDir, now: () => new Date("2026-12-08T10:00:00Z") });
  const text = (more: string, page = 107) => note("33,784").replace("page=107", `page=${page}`).replace("# Debt\n", `# Debt\n\n${more}\n`);
  store.writeFile("MICB", "calcs/debt.md", calcs("21,612"), agent);
  store.writeFile("MICB", "notes/debt.md", text(""), agent);
  await health.idle();
  health.close();
  await store.close();

  const { store: again } = await setUp(dataDir);
  const second = counting();
  const reopened = makeCitationHealth({ store: again, reader: second.reader, dataDir: healthDir, now: () => new Date("2026-12-09T10:00:00Z") });
  const readsOf = async (path: string, content: string) => {
    second.reads.length = 0;
    again.writeFile("MICB", path, content, agent);
    await reopened.idle();
    return [...new Set(second.reads)];
  };
  assert.deepEqual(await readsOf("notes/debt.md", text("More.")), []);
  const byId = reopened.results("MICB", "notes/debt.md")!.byId;
  // The source was last read before the restart; the calc is worked out again.
  assert.deepEqual([byId.get("s1")?.state, byId.get("s1")?.checkedAt], ["verified", "2026-12-08T10:00:00.000Z"]);
  assert.deepEqual([byId.get("c1")?.state, byId.get("c1")?.checkedAt], ["verified", "2026-12-09T10:00:00.000Z"]);

  assert.deepEqual(await readsOf("notes/debt.md", text("More.", 108)), ['d1:{"page":108}']);
  assert.deepEqual(await readsOf("calcs/debt.md", calcs("88,888")), ['d1:{"page":107}', "d1:null"]);
  assert.equal(states(reopened).c1, "broken");
  // A figure that's the same source but another number is looked for.
  assert.notDeepEqual(await readsOf("notes/debt.md", text("More.", 108).replace("33,784", "42,604")), []);
  reopened.close();
  await again.close();
});

test("a copy starts with the sources its original had checked, also when the Host stops before its own check", async () => {
  const { store } = await setUp();
  const { reader, reads } = counting();
  const dataDir = temp();
  const before = makeCitationHealth({ store, reader, dataDir });
  store.writeFile("MICB", "notes/debt.md", note("33,784"), agent);
  await before.idle();
  reads.length = 0;
  before.startFrom("MICB", "notes/copy.md", "notes/debt.md");
  before.close();
  const health = makeCitationHealth({ store, reader, dataDir });
  store.writeFile("MICB", "notes/copy.md", note("33,784"), agent);
  await health.idle();
  assert.equal(states(health, "notes/copy.md").s1, "verified");
  assert.deepEqual(reads, []);
  health.close();
  await store.close();
});

test("a document the provider refused or doesn't know is asked for again when its note changes", async () => {
  for (const reason of ["refused", "not-found"] as const) {
    const { store } = await setUp();
    let open = false;
    const reader: DocumentReader = { read: async () => (open ? { ok: true, text: page } : { ok: false, reason, message: "No." }) };
    const health = makeCitationHealth({ store, reader, dataDir: temp() });
    store.writeFile("MICB", "notes/debt.md", note("33,784"), agent);
    await health.idle();
    assert.equal(states(health).s1, reason === "refused" ? "couldntCheck" : "broken");
    open = true;
    store.writeFile("MICB", "notes/debt.md", `${note("33,784")}\nMore.\n`, agent);
    await health.idle();
    assert.equal(states(health).s1, "verified");
    health.close();
    await store.close();
  }
});

/** What checks before sources were kept left in `dataDir`, by an older version of the checks. */
const madeOlder = (dataDir: string) => {
  const file = join(dataDir, "citation-health.json");
  const entries = Object.entries(JSON.parse(readFileSync(file, "utf8")) as Record<string, { version: string; sources?: unknown }>);
  writeFileSync(file, JSON.stringify(Object.fromEntries(entries.map(([key, { sources: _sources, ...entry }]) => [key, { ...entry, version: "checks@1" }]))));
};

test("when the provider can't be reached, the last result of the same source is kept in the detail", async () => {
  const { store } = await setUp();
  const dataDir = temp();
  const health = makeCitationHealth({ store, reader: counting().reader, dataDir });
  store.writeFile("MICB", "notes/debt.md", note("33,784"), agent);
  await health.idle();
  health.close();
  madeOlder(dataDir);

  const down = makeCitationHealth({ store, reader: counting({ down: true }).reader, dataDir });
  await down.idle();
  const s1 = () => down.results("MICB", "notes/debt.md")!.byId.get("s1")!;
  assert.equal(s1().state, "couldntCheck");
  assert.match(s1().detail, /last check .*verified/i);
  down.close();
  await store.close();
});

test("when the provider can't be reached, a source that changed says nothing of the one before it", async () => {
  const { store } = await setUp();
  const provider = counting();
  const health = makeCitationHealth({ store, reader: provider.reader, dataDir: temp() });
  store.writeFile("MICB", "notes/debt.md", note("33,784"), agent);
  await health.idle();
  provider.state.down = true;
  store.writeFile("MICB", "notes/debt.md", note("33,784").replace("page=107", "page=108"), agent);
  await health.idle();
  const s1 = health.results("MICB", "notes/debt.md")!.byId.get("s1")!;
  assert.equal(s1.state, "couldntCheck");
  assert.doesNotMatch(s1.detail, /last check/i);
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
  const dataDir = temp();
  const health = makeCitationHealth({ store, reader: counting().reader, dataDir });
  const text = (above: string) =>
    `# Debt\n\n${above}Bank loans 33,784.[^s1] Bonds 99,999.[^s1]\n\n[^s1]: provider=ceewire; doc=d1; page=107; as_of=x; redistribution=unknown; origin=as_filed\n`;
  store.writeFile("MICB", "notes/debt.md", text(""), agent);
  await health.idle();
  health.close();
  madeOlder(dataDir);
  store.writeFile("MICB", "notes/debt.md", text("Leases 21,612.[^s1]\n\n"), agent);

  const down = makeCitationHealth({ store, reader: counting({ down: true }).reader, dataDir });
  await down.idle();
  const markers = down.results("MICB", "notes/debt.md")?.byId.get("s1")?.markers ?? [];
  assert.deepEqual(
    markers.map((m) => [m.state, /Last check .*: (\w+)\.$/.exec(m.detail)?.[1]]),
    [["couldntCheck", undefined], ["couldntCheck", "verified"], ["couldntCheck", "broken"]],
  );
  down.close();
  await store.close();
});

/** Checks `text` with a provider that's down for `doc=down` and refuses `doc=closed`, then once it's up; the reads each time. */
const retried = async (text: string, calc?: string) => {
  const { store } = await setUp();
  let down = true;
  let reads = 0;
  const reader: DocumentReader = {
    read: async (_provider, doc) => {
      reads++;
      if (doc === "closed") return { ok: false, reason: "refused", message: "Not in your plan." };
      if (doc === "down" && down) return { ok: false, reason: "unreachable", message: "connection refused" };
      return { ok: true, text: page };
    },
  };
  if (calc !== undefined) store.writeFile("MICB", "calcs/debt.md", calc, agent);
  store.writeFile("MICB", "notes/debt.md", text, agent);
  const health = makeCitationHealth({ store, reader, dataDir: temp(), retryMs: 20 });
  await health.idle();
  const first = { reads, byId: new Map(health.results("MICB", "notes/debt.md")!.byId) };
  down = false;
  await new Promise((resolve) => setTimeout(resolve, 80));
  await health.idle();
  const after = { reads: reads - first.reads, byId: health.results("MICB", "notes/debt.md")!.byId };
  health.close();
  await store.close();
  return { first, after };
};

test("a source the provider refuses isn't checked again until its note changes", async () => {
  const { first, after } = await retried("Loans 33,784.[^s1]\n\n[^s1]: provider=ceewire; doc=closed; as_of=x\n");
  assert.equal(first.byId.get("s1")?.state, "couldntCheck");
  assert.equal(after.reads, 0);
});

test("a calc whose input couldn't be reached is checked again, also behind an input that was refused", async () => {
  const calc = calcs("21,612").replace("| [^s1] |\n| i2", "| [^s0] |\n| i2").replace("doc=d1", "doc=down") + "[^s0]: provider=ceewire; doc=closed; as_of=x\n";
  const { first, after } = await retried("Debt with leases.[^c1]\n\n[^c1]: calc=calcs/debt.md#c1\n", calc);
  assert.equal(first.byId.get("c1")?.state, "couldntCheck");
  assert.ok(after.reads > 0);
  const alone = await retried("Debt with leases.[^c1]\n\n[^c1]: calc=calcs/debt.md#c1\n", calcs("21,612").replaceAll("doc=d1", "doc=down"));
  assert.match(alone.first.byId.get("c1")!.detail, /^i1: Couldn’t reach/);
  assert.equal(alone.after.byId.get("c1")?.state, "verified");
});

test("a marker that couldn't be reached is checked again, though another marker of its footnote is broken", async () => {
  // The first marker differs from its calc, which needs no provider; the second needs the one that's down.
  const calc = calcs("21,612").replaceAll("doc=d1", "doc=down").replace("| i1 + i2 | x |", "| i1 + i2 | 55,396 |");
  const { first, after } = await retried("Debt was 99,999.[^c1] So it grew.[^c1]\n\n[^c1]: calc=calcs/debt.md#c1\n", calc);
  assert.deepEqual(first.byId.get("c1")?.markers?.map((m) => m.state), ["broken", "couldntCheck"]);
  assert.deepEqual(after.byId.get("c1")?.markers?.map((m) => m.state), ["broken", "verified"]);
});

test("the signed Thesis is checked, its fields' citations with the prose's", async () => {
  const { store } = await setUp();
  const health = makeCitationHealth({ store, reader: counting().reader, dataDir: temp() });
  store.writeFile("MICB", "calcs/thesis.md", thesisCalcs, agent);
  store.writeFile("MICB", "thesis.md", thesisText, { _tag: "Disk" });
  await health.idle();
  const byId = health.results("MICB", "thesis.md")!.byId;
  assert.deepEqual([...byId].map(([id, r]) => `${id} ${r.markers?.length}`).sort(), ["c10 2", "c6 4", "c9 2", "s1 1", "s2 3", "s3 1"]);
  health.close();
  await store.close();
});

test("a Thesis's check doesn't wait for a note's under way, and its reads go first", async () => {
  const { store } = await setUp();
  store.writeFile("MICB", "notes/a.md", note("33,784"), agent);
  const { reader } = counting();
  const urgent: Array<boolean> = [];
  let openNote = () => {};
  const opened = new Promise<void>((resolve) => (openNote = resolve));
  let noteAsked = () => {};
  const asked = new Promise<void>((resolve) => (noteAsked = resolve));
  const health = makeCitationHealth({
    store,
    reader: {
      read: async (provider, doc, locator, options) => {
        if (options?.urgent) urgent.push(true);
        else {
          noteAsked();
          await opened;
        }
        return reader.read(provider, doc, locator);
      },
    },
    dataDir: temp(),
  });
  await asked;
  store.writeFile("MICB", "calcs/thesis.md", thesisCalcs, agent);
  store.writeFile("MICB", "thesis.md", thesisText, { _tag: "Disk" });
  assert.equal(health.results("MICB", "thesis.md")?.checking, true);
  await new Promise<void>((resolve) => {
    const stop = health.subscribe(() => {
      if (health.results("MICB", "thesis.md")?.checking !== false) return;
      stop();
      resolve();
    });
  });
  assert.ok(urgent.length > 0);
  assert.deepEqual([states(health, "notes/a.md"), health.results("MICB", "notes/a.md")?.checking], [{}, true]);
  openNote();
  await health.idle();
  assert.equal(states(health, "notes/a.md").s1, "verified");
  health.close();
  await store.close();
});
