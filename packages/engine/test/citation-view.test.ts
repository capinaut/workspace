import { test } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import type { CitationView } from "@capinaut/contracts";
import { type DocumentReader, markersIn, type ReadResult } from "../src/citation-check.ts";
import { makeCitationHealth } from "../src/citation-health.ts";
import { makeCitationViewer } from "../src/citation-view.ts";
import { openStore } from "../src/store.ts";
import { tempDir } from "../../gateway/test/temp-dir.ts";

const agent = { _tag: "Agent", harness: "claude-code" } as const;
const pages: Record<number, string> = {
  107: "40. LIABILITIES\nBank loans 33,784 (2025: 42,604).",
  152: "Interest-rate risk: floating 33,142.",
};

const reader = (extra: Partial<Extract<ReadResult, { ok: true }>> = {}, state: { down?: boolean } = {}): DocumentReader => ({
  read: async (_provider, doc, locator) => {
    if (state.down) return { ok: false, reason: "unreachable", message: "connection refused" };
    if (doc !== "d1") return { ok: false, reason: "not-found", message: "unknown" };
    const chosen = locator === undefined ? Object.keys(pages).map(Number) : [Number(locator["page"])];
    const text = chosen.map((p) => `<!-- PAGE:${p} -->\n${pages[p] ?? ""}`).join("\n");
    return { ok: true, text, document: { title: "Q3 report (garbled РўСЂ)", url: "https://example.test/q3" }, origin: { kind: "as_filed" }, asOf: "2026-12-03", ...extra };
  },
});

const note = [
  "# Debt",
  "",
  "Bank loans were 33,784.[^s1] Floating 33,142.[^s2] Debt with leases.[^c1] My view.[^a1] Close 4.20.[^p1]",
  "",
  "[^s1]: provider=ceewire; doc=d1; title=\"Q3 2026 report\"; page=107; as_of=2026-12-03; redistribution=unknown; origin=as_filed",
  "[^s2]: provider=ceewire; doc=d1; page=107; as_of=2026-12-03; redistribution=unknown; origin=as_filed",
  "[^c1]: calc=calcs/debt.md#c1",
  "[^a1]: analyst=Niki; date=2026-12-08",
  "[^p1]: provider=ceewire; dataset=prices; tool=get_prices; as_of=2026-12-07; redistribution=unknown",
  "",
].join("\n");
const calcs = [
  "## Inputs",
  "",
  "| id | input | value | unit | period | source |",
  "|---|---|---|---|---|---|",
  "| i1 | Bank loans | 33,784 | EUR k | 30.09.2026 | [^s1] |",
  "| i2 | Leases | 1,000 | EUR k | 30.09.2026 | assumption: stated by management |",
  "",
  "## Calculations",
  "",
  "| id | what | formula | result | unit | exact |",
  "|---|---|---|---|---|---|",
  "| c1 | Debt with leases | i1 + i2 | 34,784 | EUR k | 34784 |",
  "| c2 | Debt doubled | c1 * 2 | 69,568 | EUR k | 69568 |",
  "",
  "[^s1]: provider=ceewire; doc=d1; title=\"Q3 2026 report\"; page=107; as_of=2026-12-03; redistribution=unknown; origin=as_filed",
  "",
].join("\n");

const setUp = async (documentReader: DocumentReader | undefined = reader()) => {
  const store = await openStore(tempDir("capinaut-view-"));
  store.createDossier({ id: "MICB", name: "MICB", issuerIds: [], listings: [], createdAt: "2026-12-08T10:00:00Z" }, { deviceId: "d" });
  store.writeFile("MICB", "notes/debt.md", note, agent);
  store.writeFile("MICB", "calcs/debt.md", calcs, agent);
  return { store, viewer: makeCitationViewer({ store, reader: documentReader, now: () => new Date("2026-12-08T20:00:00Z") }) };
};

const as = <T extends CitationView["_tag"]>(view: CitationView | undefined, tag: T) => {
  assert.equal(view?._tag, tag);
  return view as Extract<CitationView, { _tag: T }>;
};

test("a document citation opens at its locator, with the figure to highlight and the provider's page", async () => {
  const { store, viewer } = await setUp();
  const view = as(await viewer.read("MICB", "notes/debt.md", "s1"), "Document");
  assert.equal(view.title, "Q3 2026 report", "the source block's title, not the provider's");
  assert.equal(view.where, "p. 107");
  assert.equal(view.url, "https://example.test/q3");
  assert.deepEqual(view.origin, { kind: "as_filed" });
  assert.deepEqual(view.pages.map((p) => ({ page: p.page, highlights: p.highlights })), [{ page: 107, highlights: ["33,784"] }]);
  assert.equal(view.citation.health?.state, "verified");
  assert.equal(view.found, undefined);
  await store.close();
});

test("a citation not at its locator brings the page the figure is on", async () => {
  const { store, viewer } = await setUp();
  const view = as(await viewer.read("MICB", "notes/debt.md", "s2"), "Document");
  assert.equal(view.citation.health?.state, "toCheck");
  assert.deepEqual(view.pages[0]!.highlights, []);
  assert.deepEqual({ page: view.found?.page, highlights: view.found?.highlights }, { page: 152, highlights: ["33,142"] });
  await store.close();
});

test("in a document without pages, the found spot is a character range, and the viewer brings that passage", async () => {
  const whole = `${"Lorem ipsum.\n\n".repeat(20)}Cloud revenue was 58,705.\n\n${"Dolor sit.\n\n".repeat(20)}`;
  const unpaged: DocumentReader = {
    read: async (_provider, _doc, locator) => {
      if (locator === undefined) return { ok: true, text: whole };
      if (locator["char_start"] !== undefined) return { ok: true, text: whole.slice(Number(locator["char_start"]), Number(locator["char_end"])) };
      return { ok: true, text: "A chunk without it." };
    },
  };
  const { store, viewer } = await setUp(unpaged);
  store.writeFile("MICB", "notes/cloud.md", "Cloud 58,705.[^s1]\n\n[^s1]: provider=capinaut-sec; doc=d3; chunk_id=1b961de0-7331-443d-b16e-6cccf5e015b1; as_of=x\n", agent);
  const view = as(await viewer.read("MICB", "notes/cloud.md", "s1"), "Document");
  const at = whole.indexOf("Cloud revenue");
  assert.deepEqual(view.citation.health?.found, { charStart: at, charEnd: at + "Cloud revenue was 58,705.".length });
  assert.deepEqual({ text: view.found?.text, highlights: view.found?.highlights }, { text: "Cloud revenue was 58,705.", highlights: ["58,705"] });
  // Where each shown stretch starts in the whole document, for citing a passage in it: unknown for a chunk.
  assert.equal(view.found?.start, at);
  assert.equal(view.pages[0]!.start, undefined);
  await store.close();
});

test("in a document without pages, each shown stretch says where it starts in the whole document", async () => {
  const whole = "Press release.\n\nDividend 0.42 per share.\n\nEnd.";
  const unpaged: DocumentReader = {
    read: async (_provider, _doc, locator) =>
      locator === undefined ? { ok: true, text: whole } : { ok: true, text: whole.slice(Number(locator["char_start"]), Number(locator["char_end"])) },
  };
  const { store, viewer } = await setUp(unpaged);
  const at = whole.indexOf("Dividend");
  store.writeFile(
    "MICB",
    "notes/dividend.md",
    `Dividend 0.42.[^s1] Again.[^s2]\n\n[^s1]: provider=ceewire; doc=d4; char_start=${at}; char_end=${at + 24}; as_of=x\n[^s2]: provider=ceewire; doc=d4; as_of=x\n`,
    agent,
  );
  assert.equal(as(await viewer.read("MICB", "notes/dividend.md", "s1"), "Document").pages[0]!.start, at);
  assert.equal(as(await viewer.read("MICB", "notes/dividend.md", "s2"), "Document").pages[0]!.start, 0);
  await store.close();
});

test("a read without page marks is the page or pages it was read at; a chunk says where it was read, the whole document unread", async () => {
  const whole = "Press release.\n\nDividend 0.42 per share.\n\nDividend 0.42 per share.\n\nEnd.";
  const chunk = "Dividend 0.42 per share.\n\nEnd.";
  const located: Array<Record<string, string | number> | undefined> = [];
  const unmarked: DocumentReader = {
    read: async (_provider, _doc, locator) => {
      located.push(locator);
      return locator === undefined ? { ok: true, text: whole } : locator["page"] !== undefined ? { ok: true, text: "Dividend 0.42 per share." } : { ok: true, text: chunk };
    },
  };
  const { store, viewer } = await setUp(unmarked);
  store.writeFile(
    "MICB",
    "notes/dividend.md",
    [
      "Dividend 0.42.[^s1] Again.[^s2] Over two pages.[^s3]",
      "",
      "[^s1]: provider=ceewire; doc=d4; page=9; as_of=x",
      "[^s2]: provider=ceewire; doc=d4; chunk_id=c2; as_of=x",
      "[^s3]: provider=ceewire; doc=d4; page=9; page_end=10; as_of=x",
      "",
    ].join("\n"),
    agent,
  );
  const shown = async (id: string) => {
    const { page, pageEnd, start, at } = as(await viewer.read("MICB", "notes/dividend.md", id), "Document").pages[0]!;
    return { page, pageEnd, start, at };
  };
  assert.deepEqual(await shown("s1"), { page: 9, pageEnd: undefined, start: undefined, at: undefined });
  assert.deepEqual(await shown("s3"), { page: 9, pageEnd: 10, start: undefined, at: undefined });
  // Where a chunk is in the document is found when a passage of it is cited, not before it shows.
  located.length = 0;
  assert.deepEqual(await shown("s2"), { page: undefined, pageEnd: undefined, start: undefined, at: { chunk_id: "c2" } });
  assert.ok(!located.includes(undefined));
  await store.close();
});

test("a translation comes side by side, highlighted too", async () => {
  const { store, viewer } = await setUp(
    reader({ translation: { text: "<!-- PAGE:107 -->\nLoans from banks 33,784.", origin: { kind: "translated", method: "machine", fromLanguage: "bg", toLanguage: "en" } } }),
  );
  const view = as(await viewer.read("MICB", "notes/debt.md", "s1"), "Document");
  assert.equal(view.pages[0]!.translation, "\nLoans from banks 33,784.");
  assert.deepEqual(view.pages[0]!.translationHighlights, ["33,784"]);
  assert.equal(view.translationOrigin?.method, "machine");
  await store.close();
});

test("a calc opens as its formula and inputs; each input links to its own source", async () => {
  const { store, viewer } = await setUp();
  const view = as(await viewer.read("MICB", "notes/debt.md", "c1"), "Calc");
  assert.equal(view.calc.formula, "i1 + i2");
  assert.deepEqual(
    view.calc.inputs.map((i) => ({ id: i.id, value: i.value, sources: i.sources, assumption: i.assumption })),
    [
      { id: "i1", value: "33,784", sources: [{ id: "s1", title: "Q3 2026 report" }], assumption: false },
      { id: "i2", value: "1,000", sources: [], assumption: true },
    ],
  );
  // An input's source is a footnote of the calc file, highlighted by that input's value.
  const source = as(await viewer.read("MICB", "calcs/debt.md", "s1", { figure: "33,784" }), "Document");
  assert.deepEqual(source.pages[0]!.highlights, ["33,784"]);
  // A calc row inside a calc: `#c1`.
  const nested = as(await viewer.read("MICB", "calcs/debt.md", "#c2"), "Calc");
  assert.deepEqual(nested.calc.inputs.map((i) => [i.id, i.kind, i.formula]), [["c1", "calc", "i1 + i2"]]);
  assert.equal(nested.citation.health?.state, "verified");
  await store.close();
});

test("datasets, unreachable providers and the analyst's own statements say why there's no text", async () => {
  const { store, viewer } = await setUp();
  assert.equal(as(await viewer.read("MICB", "notes/debt.md", "p1"), "Unavailable").reason, "dataset");
  assert.equal((await viewer.read("MICB", "notes/debt.md", "a1"))?._tag, "Analyst");
  assert.equal(await viewer.read("MICB", "notes/debt.md", "nope"), undefined);
  await store.close();

  const down = await setUp(reader({}, { down: true }));
  const view = as(await down.viewer.read("MICB", "notes/debt.md", "s1"), "Unavailable");
  assert.equal(view.reason, "unreachable");
  assert.match(view.message, /keeps no copy/);
  await down.store.close();
});

test("an opened marker shows its own health, figures and found spot, not its footnote's", async () => {
  const text = [
    "Bank loans were 33,784.[^s1] Floating was 33,142.[^s1]",
    "",
    "[^s1]: provider=ceewire; doc=d1; page=107; as_of=2026-12-03",
    "",
  ].join("\n");
  const [first, second] = markersIn(text, "s1").map((m) => m.key);
  const { store, viewer } = await setUp();
  store.writeFile("MICB", "notes/two.md", text, agent);
  const verified = as(await viewer.read("MICB", "notes/two.md", "s1", { marker: first }), "Document");
  assert.equal(verified.citation.health?.state, "verified");
  assert.deepEqual(verified.pages[0]!.highlights, ["33,784"]);
  assert.equal(verified.found, undefined);
  const flagged = as(await viewer.read("MICB", "notes/two.md", "s1", { marker: second }), "Document");
  assert.equal(flagged.citation.health?.state, "toCheck");
  assert.deepEqual(flagged.pages[0]!.highlights, [], "33,784 is the other marker's figure");
  assert.deepEqual({ page: flagged.found?.page, highlights: flagged.found?.highlights }, { page: 152, highlights: ["33,142"] });
  await store.close();
});

test("with the note's stored check, an opened marker shows that marker's result", async () => {
  const text = "Bank loans were 33,784.[^s1] Floating was 33,142.[^s1]\n\n[^s1]: provider=ceewire; doc=d1; page=107; as_of=2026-12-03\n";
  const store = await openStore(tempDir("capinaut-view-"));
  store.createDossier({ id: "MICB", name: "MICB", issuerIds: [], listings: [], createdAt: "2026-12-08T10:00:00Z" }, { deviceId: "d" });
  store.writeFile("MICB", "notes/two.md", text, agent);
  const now = () => new Date("2026-12-08T20:00:00Z");
  const health = makeCitationHealth({ store, reader: reader(), dataDir: tempDir("capinaut-health-"), now });
  await health.idle();
  const viewer = makeCitationViewer({ store, reader: reader(), health, now });
  const verified = as(await viewer.read("MICB", "notes/two.md", "s1", { marker: markersIn(text, "s1")[0]!.key }), "Document");
  assert.equal(verified.citation.health?.state, "verified", "the footnote's worst is toCheck; this marker is verified");
  assert.equal(verified.found, undefined);
  health.close();
  await store.close();
});

test("an opened calc marker whose figure differs from the calc says so; the other marker doesn't", async () => {
  const text = "Debt was 34,784.[^c1] Later debt was 36,000.[^c1]\n\n[^c1]: calc=calcs/debt.md#c1\n";
  const { store, viewer } = await setUp();
  store.writeFile("MICB", "notes/calc.md", text, agent);
  const [first, second] = markersIn(text, "c1").map((m) => m.key);
  const matching = as(await viewer.read("MICB", "notes/calc.md", "c1", { marker: first }), "Calc");
  assert.equal(matching.citation.health?.state, "verified");
  const differing = as(await viewer.read("MICB", "notes/calc.md", "c1", { marker: second }), "Calc");
  assert.deepEqual(differing.citation.health?.mismatch, { figure: "36,000", result: "34,784", unit: "EUR k" });
  await store.close();
});

test("an opened marker is found by its key after ⇧R or a session's write above it, with its stored result while the recheck runs", async () => {
  const text = (status: string, above = "") =>
    `---\nkind: note\nstatus: ${status}\n---\n\n# Debt\n\n${above}Bank loans were 33,784.[^s1] Floating was 33,142.[^s1]\n\n[^s1]: provider=ceewire; doc=d1; page=107; as_of=2026-12-03\n`;
  const store = await openStore(tempDir("capinaut-view-"));
  store.createDossier({ id: "MICB", name: "MICB", issuerIds: [], listings: [], createdAt: "2026-12-08T10:00:00Z" }, { deviceId: "d" });
  store.writeFile("MICB", "notes/two.md", text("draft"), agent);
  const now = () => new Date("2026-12-08T20:00:00Z");
  // The check's reads wait at a gate, so a recheck is still running while the viewer reads.
  let release = () => {};
  let gate = Promise.resolve();
  const close = () => {
    gate = new Promise((resolve) => (release = resolve));
  };
  let waiting = 0;
  const gated: DocumentReader = {
    read: async (...args) => {
      waiting += 1;
      await gate;
      waiting -= 1;
      return reader().read(...args);
    },
  };
  const health = makeCitationHealth({ store, reader: gated, dataDir: tempDir("capinaut-health-"), now });
  await health.idle();
  const rechecking = async () => {
    for (let i = 0; i < 100 && waiting === 0; i++) await new Promise((r) => setTimeout(r, 1));
    assert.ok(waiting > 0);
  };
  const viewer = makeCitationViewer({ store, reader: reader(), health, now });
  const flagged = markersIn(text("draft"), "s1")[1]!.key;
  const open = async () => as(await viewer.read("MICB", "notes/two.md", "s1", { marker: flagged }), "Document");
  assert.equal((await open()).citation.health?.state, "toCheck");

  // ⇧R: the status line grows; the recheck it starts hasn't run. It reads nothing, as no source changed.
  store.writeFile("MICB", "notes/two.md", text("reviewed"), agent);
  assert.equal(health.results("MICB", "notes/two.md")?.checking, true);
  const afterReview = await open();
  assert.deepEqual([afterReview.citation.health?.state, afterReview.found?.page], ["toCheck", 152]);
  await health.idle();

  // A session writes a paragraph above the open marker.
  close();
  store.writeFile("MICB", "notes/two.md", text("reviewed", "Bonds were 42,604.[^s1]\n\n"), agent);
  await rechecking();
  const afterWrite = await open();
  assert.deepEqual([afterWrite.citation.health?.state, afterWrite.found?.page], ["toCheck", 152]);
  // The new marker has no result yet: it's checking, not another marker's state.
  const added = markersIn(text("reviewed", "Bonds were 42,604.[^s1]\n\n"), "s1")[0]!.key;
  const fresh = as(await viewer.read("MICB", "notes/two.md", "s1", { marker: added }), "Document");
  assert.equal(fresh.citation.health?.state, "checking");
  assert.deepEqual(fresh.pages[0]!.highlights, ["42,604"]);
  release();
  await health.idle();
  health.close();
  await store.close();
});

test("a marker key that no longer names a marker shows checking with no figures, not its footnote's result", async () => {
  const text = (loans: string) => `Floating was 99,999.[^s1] ${loans}.[^s1]\n\n[^s1]: provider=ceewire; doc=d1; page=107; as_of=2026-12-03\n`;
  const store = await openStore(tempDir("capinaut-view-"));
  store.createDossier({ id: "MICB", name: "MICB", issuerIds: [], listings: [], createdAt: "2026-12-08T10:00:00Z" }, { deviceId: "d" });
  store.writeFile("MICB", "notes/two.md", text("Bank loans were 33,784"), agent);
  const now = () => new Date("2026-12-08T20:00:00Z");
  const health = makeCitationHealth({ store, reader: reader(), dataDir: tempDir("capinaut-health-"), now });
  await health.idle();
  const viewer = makeCitationViewer({ store, reader: reader(), health, now });
  const opened = markersIn(text("Bank loans were 33,784"), "s1")[1]!.key;
  const before = as(await viewer.read("MICB", "notes/two.md", "s1", { marker: opened }), "Document");
  assert.equal(before.citation.health?.state, "verified", "marker 1 is broken; marker 2 is verified");

  // Marker 2's passage changes: the key the viewer was opened with names no marker now.
  store.writeFile("MICB", "notes/two.md", text("Bank loans were EUR 33,784"), agent);
  await health.idle();
  const stale = as(await viewer.read("MICB", "notes/two.md", "s1", { marker: opened }), "Document");
  assert.equal(stale.citation.health?.state, "checking");
  assert.deepEqual(stale.pages.flatMap((p) => p.highlights), []);
  health.close();
  await store.close();
});

test("a filing without pages opens at its cited range, else at the figure, whatever the provider can't follow", async () => {
  const filing = `${"Item 7. Liquidity.\n\n".repeat(3_000)}We are targeting a total of $2.60 in declared dividends.\n\n${"Item 8. Notes.\n\n".repeat(3_000)}`;
  const edgar: DocumentReader = {
    read: async (_provider, doc, locator) => {
      if (doc === "closed") return { ok: false, reason: "refused", message: "Not in your plan." };
      if (["page", "table", "row"].some((key) => locator?.[key] !== undefined)) return { ok: false, reason: "refused", message: "can't follow it" };
      return { ok: true, text: locator === undefined ? filing : filing.slice(Number(locator["char_start"]), Number(locator["char_end"])) };
    },
  };
  const at = filing.indexOf("We are");
  const sources = {
    s1: `doc=10-k; section="Item 7"; table="MD&A - Cash Dividends"; char_start=${at - 40}; char_end=${at + 60}`,
    s2: 'doc=10-k; table="XBRL financial data"; row=us-gaap:Dividends',
    s3: "doc=10-k; page=41",
    s4: "doc=closed",
  };
  const { store, viewer } = await setUp(edgar);
  const text = `${Object.keys(sources).map((id) => `Target 2.60.[^${id}]`).join(" ")}\n\n${Object.entries(sources).map(([id, s]) => `[^${id}]: provider=capinaut-sec; ${s}`).join("\n")}\n`;
  store.writeFile("MICB", "notes/dividends.md", text, agent);
  const open = (id: string) => viewer.read("MICB", "notes/dividends.md", id);

  const s1 = as(await open("s1"), "Document");
  assert.equal(s1.where, "table “MD&A - Cash Dividends”");
  assert.equal(s1.pages[0]?.start, at - 40);
  assert.deepEqual(s1.pages[0]?.highlights, ["2.60"]);

  for (const id of ["s2", "s3"]) {
    const page = as(await open(id), "Document").pages[0]!;
    assert.deepEqual(page.highlights, ["2.60"], id);
    // Not the whole filing: the part around the figure, and where that starts.
    assert.ok(page.text.length <= 20_000, id);
    assert.equal(filing.slice(page.start!, page.start! + page.text.length), page.text, id);
  }

  const s4 = as(await open("s4"), "Unavailable");
  assert.equal(s4.reason, "refused");
  assert.equal(s4.message, "capinaut-sec won’t open this document: Not in your plan.");
  await store.close();
});
