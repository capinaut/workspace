// The calc and recalc tools end to end: values from a provider, the calc file
// written in the research folder format, unit refusals, and recomputation of
// dependents within and across calc files.
import assert from "node:assert/strict";
import { copyFileSync, existsSync, mkdirSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { after, before, describe, test } from "node:test";
import { CalcFile } from "../src/calc/calcfile.ts";
import { Ledger } from "../src/calc/ledger.ts";
import { validateCitation } from "../src/calc/citation.ts";
import { harness, tempDir, type Harness } from "./helpers.ts";

const NOW = () => new Date("2026-11-21T09:00:00Z");
const FILE = "2026-11-21-margins";

async function setup(): Promise<{ h: Harness; root: string; calcs: (name?: string) => string }> {
  const root = tempDir("capinaut-research-");
  writeFileSync(join(root, "capinaut.yaml"), "format: capinaut-research-folder/0\nhome_currency: EUR\n");
  const h = await harness({ mocks: [{ id: "alpha" }], extra: { research_folder: root }, now: NOW });
  return { h, root, calcs: (name = FILE) => join(root, "dossiers", "EXB", "calcs", `${name}.md`) };
}

/** Runs the Harness Pack's `capinaut check` when that repository is available. */
async function packCheck(root: string): Promise<{ level: string; message: string; file: string }[] | null> {
  const dir = process.env.CAPINAUT_HARNESS_PACK_DIR ?? new URL("../../../../capinaut-harness-pack/", import.meta.url).pathname;
  const path = join(dir, "installer", "src", "check.ts");
  if (!existsSync(path)) return null;
  const { checkPath } = await import(path);
  return checkPath(root);
}

describe("calc", () => {
  let h: Harness;
  let root: string;
  let calcs: (name?: string) => string;
  let fact: any;
  before(async () => {
    ({ h, root, calcs } = await setup());
    fact = (await h.call("get_facts", { issuer_id: "alpha:iss-1", concepts: ["ifrs-full:InterestRevenueExpense"] })).data.facts[0];
  });
  after(() => h.close());

  test("is offered when a research folder is configured", async () => {
    const tools = await h.gateway.listTools();
    const calc = tools.find((t) => t.name === "calc")!;
    assert.equal(calc.annotations.readOnlyHint, false);
    assert.ok(tools.some((t) => t.name === "calc_batch"));
    assert.ok(tools.some((t) => t.name === "recalc"));
  });

  test("records a value from get_facts with its source block, in the calc file format", async () => {
    const r = await h.call("calc", {
      dossier: "EXB",
      file: FILE,
      what: "Net interest income, doubled",
      formula: "nii * 2",
      inputs: { nii: { value: fact.value.value, unit: fact.value.unit, currency: fact.value.currency, scale: fact.value.scale, label: "Net interest income", period: fact.period, source: fact.source, concept: fact.concept, tool: "get_facts" } },
      unit: "EUR m",
      decimals: 1,
    });
    assert.ok(r.ok, JSON.stringify(r.error));
    assert.equal(r.data.id, "c1");
    assert.equal(r.data.file, `calcs/${FILE}.md`);
    assert.equal(r.data.formula, "i1 * 2");
    assert.deepEqual(r.data.result, { value: "825", display: "825.0", unit: "EUR m", estimate: false });
    assert.equal(r.data.cite, `calc=calcs/${FILE}.md#c1; title="Net interest income, doubled"`);
    assert.deepEqual(validateCitation(r.data.cite).problems, []);

    const text = readFileSync(calcs(), "utf8");
    assert.match(text, /^---\nkind: calcs\ncompany: EXB\nnote: notes\/2026-11-21-margins\.md\nresearch_cutoff: 2026-11-21\n---\n/);
    assert.ok(text.includes("| id | input | value | unit | period | source |\n|---|---|---:|---|---|---|\n| i1 | Net interest income | 412.5 | EUR m | FY2025 | [^s1] |"));
    assert.ok(text.includes("| id | what | formula | result | unit | exact |\n|---|---|---|---:|---|---|\n| c1 | Net interest income, doubled | i1 * 2 | 825.0 | EUR m | 825 |"));
    const footnote = text.split("\n").find((l) => l.startsWith("[^s1]: "))!;
    assert.equal(
      footnote,
      '[^s1]: provider=alpha; doc=doc-1; url=https://example.com/alpha/doc-1.pdf; title="Annual report 2025"; issuer=iss-1; page=41; table="Income statement"; row="Net interest income"; column=2025; filed=2026-03-31; period=FY2025; period_end=2025-12-31; concept=ifrs-full:InterestRevenueExpense; as_of=2026-12-03T00:00:00Z; licence="Fixture data"; redistribution=allowed; origin=as_filed; tool=get_facts',
    );
    assert.deepEqual(validateCitation(footnote.slice(7)).problems, []);
  });

  test("reuses an identical input, refers to earlier calcs by id, shows ratios in %", async () => {
    const r = await h.call("calc", {
      dossier: "EXB",
      file: FILE,
      what: "NII margin on assets",
      formula: "nii / assets * 100 / 100",
      inputs: {
        nii: { value: "412.5", unit: "currency", currency: "EUR", scale: 6, label: "Net interest income", period: fact.period, source: fact.source, concept: fact.concept, tool: "get_facts" },
        assets: { value: "10500", unit: "EUR m", period: "2025-12-31", source: { assumption: "round number for the test" } },
      },
      unit: "%",
    });
    assert.ok(r.ok, JSON.stringify(r.error));
    assert.equal(r.data.formula, "i1 / i2 * 100 / 100");
    assert.equal(r.data.result.display, "3.93");
    assert.equal(r.data.result.unit, "% (estimate)", "rests on an assumption");
    assert.equal(r.data.result.estimate, true);
    assert.deepEqual(r.data.inputs.map((i: any) => i.id), ["i1", "i2"]);
    const text = readFileSync(calcs(), "utf8");
    assert.equal((text.match(/^\| i1 /gm) ?? []).length, 1, "i1 not repeated");
    assert.ok(text.includes("| i2 | assets | 10,500 | EUR m | 2025-12-31 | assumption: round number for the test |"));
    const c3 = await h.call("calc", { dossier: "EXB", file: FILE, formula: "c1 / 2", unit: "EUR m", decimals: 2 });
    assert.equal(c3.data.id, "c3");
    assert.equal(c3.data.result.display, "412.50");
  });

  test("refuses to add different currencies, and writes nothing", async () => {
    const before = readFileSync(calcs(), "utf8");
    const r = await h.call("calc", {
      dossier: "EXB",
      file: FILE,
      formula: "eur + usd",
      inputs: {
        eur: { value: "100", unit: "currency", currency: "EUR", source: { assumption: "test" } },
        usd: { value: "100", unit: "currency", currency: "USD", source: { assumption: "test" } },
      },
    });
    assert.equal(r.ok, false);
    assert.equal(r.error?.error.code, "invalid_argument");
    assert.match(r.error?.error.message, /cannot add EUR and USD: convert one of them with an explicit FX input/);
    assert.equal(r.error?.error.details.calc_error, "unit_mismatch");
    assert.equal(readFileSync(calcs(), "utf8"), before);
  });

  test("converts through an explicit FX input from get_fx", async () => {
    const fx = (await h.call("get_fx", { base: "EUR", quote: "USD" })).data.rates[0];
    const r = await h.call("calc", {
      dossier: "EXB",
      file: FILE,
      what: "NII in USD",
      formula: "c1 * rate",
      inputs: { rate: { value: fx.rate, fx: { base: fx.base, quote: fx.quote }, period: fx.date, source: fx.source, tool: "get_fx" } },
      unit: "USD m",
    });
    assert.ok(r.ok, JSON.stringify(r.error));
    assert.equal(r.data.result.display, "895.13");
    assert.equal(r.data.result.value, "895.125");
    const text = readFileSync(calcs(), "utf8");
    assert.ok(text.includes("| 1.0850 | USD per EUR | 2026-12-02 |"));
    assert.ok(text.includes("dataset=ecb"));
    const wrongUnit = await h.call("calc", { dossier: "EXB", file: FILE, formula: "c1 * 2", unit: "USD m" });
    assert.match(wrongUnit.error?.error.message, /formula gives EUR, but the unit says "USD m"/);
  });

  test("validates names, values, sources and paths", async () => {
    const cases: [any, RegExp][] = [
      [{ dossier: "../etc", formula: "1" }, /not a Dossier id/],
      [{ dossier: "EXB", file: "../../x", formula: "1" }, /must be <YYYY-MM-DD>-<slug>/],
      [{ dossier: "EXB", file: FILE, formula: "i9 + 1" }, /neither an input nor a row/],
      [{ dossier: "EXB", file: FILE, formula: "x", inputs: { c9: { value: "1", source: { assumption: "a" } } } }, /plain name/],
      [{ dossier: "EXB", file: FILE, formula: "x", inputs: { x: { value: "1e5", source: { assumption: "a" } } } }, /plain decimal string/],
      [{ dossier: "EXB", file: FILE, formula: "x", inputs: { x: { value: "1", source: { foo: 1 } } } }, /source must be/],
      [{ dossier: "EXB", file: FILE, formula: "x", inputs: { x: { value: "1", source: { citation: "provider=web; title=x" } } } }, /valid citation/],
      [{ dossier: "EXB", file: FILE, formula: "x", inputs: { x: { value: "1", source: { calc: "c1" } } } }, /takes its value from c1/],
      [{ dossier: "EXB", file: FILE, formula: "round(1)" }, /unknown function "round"/],
      [{ dossier: "EXB", file: FILE, formula: "1 / 0" }, /division by zero/],
    ];
    for (const [args, pattern] of cases) {
      const r = await h.call("calc", args);
      assert.equal(r.ok, false, JSON.stringify(args));
      assert.match(r.error?.error.message, pattern, JSON.stringify(args));
    }
  });

  test("accepts analyst and note citations", async () => {
    const r = await h.call("calc", {
      dossier: "EXB",
      file: FILE,
      formula: "size * 2",
      inputs: { size: { value: "2", unit: "%", source: { citation: 'analyst=analyst; title="position size given in chat"; as_of=2026-11-25T09:40:00Z' } } },
      unit: "%",
    });
    assert.ok(r.ok, JSON.stringify(r.error));
    assert.ok(readFileSync(calcs(), "utf8").includes('[^a1]: analyst=analyst; title="position size given in chat"; as_of=2026-11-25T09:40:00Z'));
  });

  test("the written file passes the Harness Pack's checker (when available)", async () => {
    const findings = await packCheck(root);
    if (!findings) return; // repository not checked out next to this one
    const errors = findings.filter((f) => f.level === "error");
    assert.deepEqual(errors, []);
  });

  test("every calc call is in the provenance log", () => {
    const calcLines = h.log().filter((l) => l.tool === "calc" && l.outcome === "ok");
    assert.ok(calcLines.length >= 4);
    assert.equal(calcLines[0]!.extra.calc_id, "c1");
    assert.equal(calcLines[0]!.extra.file, `calcs/${FILE}.md`);
    assert.deepEqual(calcLines[0]!.providers, []);
  });
});

describe("recalc", () => {
  let h: Harness;
  let calcs: (name?: string) => string;
  before(async () => {
    ({ h, calcs } = await setup());
    const a = (v: string) => ({ value: v, unit: "EUR m", source: { assumption: "test value" } });
    // c1 = equity - intangibles; c2 = c1 / assets (%); c3 = c2 * 2 (in another file, via an input citing c2).
    assert.ok((await h.call("calc", { dossier: "EXB", file: FILE, what: "TCE", formula: "equity - intangibles", inputs: { equity: a("1200"), intangibles: a("50") }, decimals: 1 })).ok);
    assert.ok((await h.call("calc", { dossier: "EXB", file: FILE, what: "TCE/TA", formula: "c1 / assets", inputs: { assets: a("10500") }, unit: "%" })).ok);
    const cross = await h.call("calc", { dossier: "EXB", file: "2026-11-22-valuation", what: "Twice TCE/TA", formula: "ratio * 2", inputs: { ratio: { source: { calc: `calcs/${FILE}.md#c2` } } }, unit: "%" });
    assert.ok(cross.ok, JSON.stringify(cross.error));
  });
  after(() => h.close());

  test("the cross-file input cites the calc with a calc= footnote", () => {
    const text = readFileSync(calcs("2026-11-22-valuation"), "utf8");
    assert.ok(text.includes(`[^cf1]: calc=calcs/${FILE}.md#c2; title="TCE/TA"`));
    assert.ok(text.includes("| i1 | TCE/TA | 10.95 | % (estimate) |"));
    assert.ok(text.includes("| c1 | Twice TCE/TA | i1 * 2 | 21.90 | % (estimate) |"));
  });

  test("setting an input recomputes every dependent, across files", async () => {
    const r = await h.call("recalc", { dossier: "EXB", file: FILE, set: { i1: { value: "1300" } } });
    assert.ok(r.ok, JSON.stringify(r.error));
    const changes = r.data.changed.map((c: any) => `${c.file}#${c.id}:${c.from}->${c.to}`);
    assert.deepEqual(changes.sort(), [
      "calcs/2026-11-21-margins.md#c1:1,150.0->1,250.0",
      "calcs/2026-11-21-margins.md#c2:10.95->11.90",
      "calcs/2026-11-22-valuation.md#c1:21.90->23.81",
      "calcs/2026-11-22-valuation.md#i1:10.95->11.90",
    ]);
    assert.deepEqual(r.data.errors, []);
    assert.deepEqual(r.data.written.sort(), ["calcs/2026-11-21-margins.md", "calcs/2026-11-22-valuation.md"]);
    assert.ok(readFileSync(calcs(), "utf8").includes("| i1 | equity | 1,300 | EUR m |"));
  });

  test("a hand edit to an input value is picked up", async () => {
    const path = calcs();
    writeFileSync(path, readFileSync(path, "utf8").replace("| i3 | assets | 10,500 |", "| i3 | assets | 12,500 |"));
    const r = await h.call("recalc", { dossier: "EXB" });
    assert.ok(r.ok);
    const c2 = r.data.changed.find((c: any) => c.file.endsWith("margins.md") && c.id === "c2");
    assert.equal(c2.to, "10.00");
  });

  test("replacing a calc recomputes its dependents", async () => {
    const r = await h.call("calc", { dossier: "EXB", file: FILE, id: "c2", what: "TCE/TA", formula: "c1 / i3 * 2", unit: "%" });
    assert.ok(r.ok, JSON.stringify(r.error));
    assert.equal(r.data.replaced, true);
    assert.deepEqual(r.data.recomputed.map((c: any) => `${c.file}#${c.id}`).sort(), ["calcs/2026-11-22-valuation.md#c1", "calcs/2026-11-22-valuation.md#i1"]);
  });

  test("a change that would create a cycle is refused and nothing is written", async () => {
    const before = readFileSync(calcs(), "utf8");
    const r = await h.call("calc", { dossier: "EXB", file: FILE, id: "c1", formula: "c2 * 1", unit: "EUR m" });
    assert.equal(r.ok, false);
    assert.match(r.error?.error.message, /circular/);
    assert.equal(readFileSync(calcs(), "utf8"), before);
  });

  test("set refuses calc rows and inputs that cite another calc", async () => {
    const a = await h.call("recalc", { dossier: "EXB", file: FILE, set: { c1: { value: "1" } } });
    assert.match(a.error?.error.message, /not an input id/);
    const b = await h.call("recalc", { dossier: "EXB", file: "2026-11-22-valuation", set: { i1: { value: "1" } } });
    assert.match(b.error?.error.message, /takes its value from another calc/);
  });
});

describe("recalc on a hand-written calc file (the Harness Pack example)", () => {
  test("verifies every row, reports the disagreeing one, and changes nothing", async () => {
    const { h, calcs } = await setup();
    try {
      mkdirSync(join(calcs("x"), ".."), { recursive: true });
      const path = calcs("2026-11-21-capital-leverage-solvency");
      copyFileSync(new URL("./fixtures/example-calcs.md", import.meta.url), path);
      const before = readFileSync(path, "utf8");
      const r = await h.call("recalc", { dossier: "EXB" });
      assert.ok(r.ok, JSON.stringify(r.error));
      assert.deepEqual(r.data.errors, []);
      assert.deepEqual(r.data.changed, []);
      assert.deepEqual(r.data.written, []);
      // c7 writes the EUR m -> EUR scale factor into the formula (c1 * 1000000 / i8);
      // the calc engine applies scale from units, so the row is flagged, not rewritten.
      assert.deepEqual(r.data.mismatches.map((m: any) => m.id), ["c7"]);
      assert.equal(r.data.mismatches[0].computed, "11,500,000.00 EUR per share");
      assert.equal(readFileSync(path, "utf8"), before);

      // Adding a calc to the hand-written file keeps its other lines as they were.
      const added = await h.call("calc", { dossier: "EXB", file: "2026-11-21-capital-leverage-solvency", what: "TBVPS", formula: "c1 / i8", unit: "EUR per share" });
      assert.ok(added.ok, JSON.stringify(added.error));
      assert.equal(added.data.id, "c9");
      assert.equal(added.data.result.display, "11.50");
      const after = readFileSync(path, "utf8");
      assert.ok(after.includes("# Calculation trail: EXB · Capital, Leverage & Solvency · 2026-11-21"));
      assert.ok(after.includes("| c9 | TBVPS | c1 / i8 | 11.50 | EUR per share | 11.5 |"));
      assert.equal(after.match(/^\[\^s\d\]: /gm)?.length, 5, "footnotes kept");
      const reparsed = new CalcFile("x", after);
      assert.equal(reparsed.inputs.rows.length, 10);
      assert.equal(reparsed.calcs.rows.length, 9);
    } finally {
      await h.close();
    }
  });
});

describe("replacements and set keep the ledger consistent", () => {
  let h: Harness;
  let calcs: (name?: string) => string;
  let root: string;
  const a = (v: string) => ({ value: v, unit: "EUR m", source: { assumption: "test value" } });
  before(async () => {
    ({ h, calcs, root } = await setup());
    // c1 = equity; c2 = c1 + reserves (EUR m).
    assert.ok((await h.call("calc", { dossier: "EXB", file: FILE, what: "Equity", formula: "equity * 1", inputs: { equity: a("1200") }, unit: "EUR m" })).ok);
    assert.ok((await h.call("calc", { dossier: "EXB", file: FILE, what: "Capital", formula: "c1 + reserves", inputs: { reserves: a("300") }, unit: "EUR m" })).ok);
  });
  after(() => h.close());

  test("a replacement that would break a dependent is refused and nothing is written", async () => {
    const before = readFileSync(calcs(), "utf8");
    const r = await h.call("calc", { dossier: "EXB", file: FILE, id: "c1", formula: "i1 / i1", unit: "x" });
    assert.equal(r.ok, false);
    assert.match(r.error?.error.message, /replacing c1 would break calcs\/2026-11-21-margins\.md#c2 .*cannot add x and EUR/);
    assert.equal(readFileSync(calcs(), "utf8"), before);
  });

  test("a set that would break a dependent is refused and nothing is written", async () => {
    const before = readFileSync(calcs(), "utf8");
    const r = await h.call("recalc", { dossier: "EXB", file: FILE, set: { i1: { value: "1200", unit: "USD m" } } });
    assert.equal(r.ok, false);
    assert.match(r.error?.error.message, /this change would break calcs\/2026-11-21-margins\.md#c1/);
    assert.equal(readFileSync(calcs(), "utf8"), before);
  });

  test("a default `what` follows the new formula; a written one is kept", async () => {
    const made = await h.call("calc", { dossier: "EXB", file: FILE, formula: "eq * 2", inputs: { eq: a("1200") }, unit: "EUR m" });
    assert.equal(made.data.what, "eq * 2");
    const replaced = await h.call("calc", { dossier: "EXB", file: FILE, id: made.data.id, formula: "i1 * 3", unit: "EUR m" });
    assert.ok(replaced.ok, JSON.stringify(replaced.error));
    assert.equal(replaced.data.what, "i1 * 3");
    const named = await h.call("calc", { dossier: "EXB", file: FILE, id: "c2", formula: "c1 + i2 * 1", unit: "EUR m" });
    assert.equal(named.data.what, "Capital");
  });

  test("set applies a unit-only or scale-only change and keeps written decimals", async () => {
    const file = "2026-11-23-units";
    assert.ok((await h.call("calc", { dossier: "EXB", file, formula: "x + y + z", inputs: { x: a("12"), y: a("7"), z: a("3") }, unit: "EUR" })).ok);
    const scale = await h.call("recalc", { dossier: "EXB", file, set: { i1: { scale: 3 } } });
    assert.ok(scale.ok, JSON.stringify(scale.error));
    const unit = await h.call("recalc", { dossier: "EXB", file, set: { i2: { unit: "EUR bn" } } });
    assert.ok(unit.ok, JSON.stringify(unit.error));
    const zeros = await h.call("recalc", { dossier: "EXB", file, set: { i3: { value: "50.00", unit: "currency", currency: "EUR", scale: 0 } } });
    assert.ok(zeros.ok, JSON.stringify(zeros.error));
    const text = readFileSync(calcs(file), "utf8");
    assert.ok(text.includes("| i1 | x | 12 | EUR k |"), text);
    assert.ok(text.includes("| i2 | y | 7 | EUR bn |"), text);
    assert.ok(text.includes("| i3 | z | 50.00 | EUR |"), text);
    assert.ok(text.includes("| 7,000,012,050.00 | EUR (estimate) |"), text);
  });

  test("an input citing an input that cites a calc is right after one recalc, whatever the file order", async () => {
    // summary#i1 cites mid#i1, which cites base#c1; files are read summary, mid, base.
    const [summary, mid, base] = ["2026-11-01-summary", "2026-11-02-mid", "2026-11-03-base"];
    assert.ok((await h.call("calc", { dossier: "EXB", file: base, what: "Base", formula: "x * 1", inputs: { x: a("100") }, unit: "EUR m" })).ok);
    assert.ok((await h.call("calc", { dossier: "EXB", file: mid, what: "Mid", formula: "y * 1", inputs: { y: { source: { calc: `calcs/${base}.md#c1` } } }, unit: "EUR m" })).ok);
    const s = await h.call("calc", { dossier: "EXB", file: summary, what: "Summary", formula: "z * 2", inputs: { z: { source: { calc: `calcs/${mid}.md#i1` } } }, unit: "EUR m" });
    assert.ok(s.ok, JSON.stringify(s.error));
    const r = await h.call("recalc", { dossier: "EXB", file: base, set: { i1: { value: "200" } } });
    assert.ok(r.ok, JSON.stringify(r.error));
    const text = readFileSync(calcs(summary), "utf8");
    assert.ok(/\| i1 \| [^|]+ \| 200\.00 \| EUR m \(estimate\) \|/.test(text), text);
    assert.ok(text.includes("| c1 | Summary | i1 * 2 | 400.00 | EUR m (estimate) |"), text);
    const again = await h.call("recalc", { dossier: "EXB" });
    assert.deepEqual(again.data.changed, [], "nothing left to change");
  });

  test("a title with line breaks stays on one line in the citation", async () => {
    const r = await h.call("calc", { dossier: "EXB", file: FILE, what: "Two\r\nlines", formula: "c1 * 1", unit: "EUR m" });
    assert.ok(r.ok, JSON.stringify(r.error));
    assert.ok(!/[\r\n]/.test(r.data.cite));
    assert.match(r.data.cite, /title="Two lines"$/);
  });

  test("a Dossier symlinked outside the research folder is refused", async () => {
    const outside = tempDir("capinaut-outside-");
    symlinkSync(outside, join(root, "dossiers", "ESCAPE"));
    const r = await h.call("calc", { dossier: "ESCAPE", file: FILE, formula: "1 + 1" });
    assert.equal(r.ok, false);
    assert.match(r.error?.error.message, /escapes the research folder/);
    assert.ok(!existsSync(join(outside, "calcs")));
  });

  test("a note citation's origin must be one of the allowed origins", () => {
    assert.deepEqual(validateCitation("note=notes/x.md; origin=as_filed").problems, []);
    assert.match(validateCitation("note=notes/x.md; origin=guessed").problems.join(), /origin must be one of as_filed, extracted, computed/);
  });
});

describe("inputs that must not corrupt the ledger", () => {
  let h: Harness;
  let calcs: (name?: string) => string;
  const FILE2 = "2026-11-21-edges";
  before(async () => {
    ({ h, calcs } = await setup());
  });
  after(() => h.close());

  test("a citation with a line break is refused, in calc and in recalc set", async () => {
    for (const citation of ["note=notes/x.md; origin=as_filed\nanalyst=me", "analyst=me; as_of=2026-11-01\r", "analyst=me\r\n; as_of=2026-11-01"]) {
      const r = await h.call("calc", { dossier: "EXB", file: FILE2, formula: "x * 1", inputs: { x: { value: "1", unit: "EUR", source: { citation } } } });
      assert.equal(r.ok, false, JSON.stringify(citation));
      assert.match(r.error?.error.message, /source\.citation must be one line/);
    }
    assert.ok(!existsSync(calcs(FILE2)), "nothing written");
    assert.ok((await h.call("calc", { dossier: "EXB", file: FILE2, formula: "x * 1", inputs: { x: { value: "1", unit: "EUR", source: { assumption: "test" } } } })).ok);
    const set = await h.call("recalc", { dossier: "EXB", file: FILE2, set: { i1: { source: { citation: "analyst=me;\nas_of=2026-11-01" } } } });
    assert.equal(set.ok, false);
    assert.match(set.error?.error.message, /source\.citation must be one line/);
    assert.match(validateCitation("analyst=me; as_of=\"2026\n11\"").problems.join(), /must be one line/);
  });

  test("a value scaled beyond the engine's range fails cleanly and never writes Infinity", async () => {
    const huge = "1" + "0".repeat(998);
    const file = "2026-11-22-huge";
    const r = await h.call("calc", { dossier: "EXB", file, formula: "x", inputs: { x: { value: huge, unit: "EUR m", source: { assumption: "test" } } } });
    assert.equal(r.ok, false);
    assert.equal(r.error?.error.code, "invalid_argument");
    assert.match(r.error?.error.message, /out of range/);
    const bigger = await h.call("calc", { dossier: "EXB", file, formula: "x", inputs: { x: { value: "1" + "0".repeat(1001), unit: "EUR", source: { assumption: "test" } } } });
    assert.equal(bigger.ok, false);
    assert.match(bigger.error?.error.message, /out of range/);
    assert.ok(!existsSync(calcs(file)) || !readFileSync(calcs(file), "utf8").includes("Infinity"));
    // The same value set on an existing input is refused too.
    const set = await h.call("recalc", { dossier: "EXB", file: FILE2, set: { i1: { value: huge, unit: "EUR m" } } });
    assert.equal(set.ok, false);
    assert.ok(!readFileSync(calcs(FILE2), "utf8").includes("Infinity"));
  });

  test("a JSON-number value that may have lost digits is refused; a decimal string is not", async () => {
    const file = "2026-11-24-precise";
    for (const value of [12345678901234567890, 0.1 + 0.2]) {
      const r = await h.call("calc", { dossier: "EXB", file, formula: "x * 1", inputs: { x: { value, unit: "EUR", source: { assumption: "test" } } } });
      assert.equal(r.ok, false, String(value));
      assert.equal(r.error?.error.code, "invalid_argument");
      assert.match(r.error?.error.message, /may have lost precision; pass it as a decimal string/);
    }
    assert.ok(!existsSync(calcs(file)), "nothing written");
    const ok = await h.call("calc", { dossier: "EXB", file, formula: "x * 1", inputs: { x: { value: "12345678901234567890", unit: "EUR", source: { assumption: "test" } } }, decimals: 0 });
    assert.ok(ok.ok, JSON.stringify(ok.error));
    assert.equal(ok.data.result.value, "12345678901234567890");
    assert.ok((await h.call("calc", { dossier: "EXB", file, formula: "x * 1", inputs: { x: { value: 412.5, unit: "EUR", source: { assumption: "test" } } } })).ok, "short numbers are fine");
    const set = await h.call("recalc", { dossier: "EXB", file, set: { i1: { value: 12345678901234567890 } } });
    assert.equal(set.ok, false);
    assert.match(set.error?.error.message, /may have lost precision/);
  });

  test("the ledger lock is keyed case-insensitively by the calcs folder", () => {
    const ledger = new Ledger(tempDir("capinaut-research-"));
    assert.equal(ledger.lockKey("MICB"), ledger.lockKey("micb"));
    assert.notEqual(ledger.lockKey("MICB"), ledger.lockKey("MICB2"));
    assert.ok(ledger.lockKey("MICB").endsWith(join("dossiers", "micb", "calcs")));
  });

  test("an opaque unit containing \"per\" round-trips and matches itself", async () => {
    const file = "2026-11-23-tons";
    const r = await h.call("calc", {
      dossier: "EXB",
      file,
      formula: "x * 2",
      inputs: { x: { value: "5", unit: "other", unit_label: "tons per year", source: { assumption: "test" } } },
      unit: "[tons per year]",
    });
    assert.ok(r.ok, JSON.stringify(r.error));
    assert.equal(r.data.inputs[0].unit, "[tons per year]");
    assert.equal(r.data.result.unit, "[tons per year] (estimate)");
    const again = await h.call("recalc", { dossier: "EXB" });
    assert.ok(again.ok);
    assert.deepEqual(again.data.errors, []);
    assert.deepEqual(again.data.changed, []);
  });

  test("a symlinked dossiers/ folder is refused, also for a new Dossier", async () => {
    const research = tempDir("capinaut-research-");
    const outside = tempDir("capinaut-outside-");
    symlinkSync(outside, join(research, "dossiers"));
    const s = await harness({ mocks: [{ id: "alpha" }], extra: { research_folder: research }, now: NOW });
    try {
      const r = await s.call("calc", { dossier: "NEW", file: FILE, formula: "1 + 1" });
      assert.equal(r.ok, false);
      assert.match(r.error?.error.message, /escapes the research folder/);
      assert.ok(!existsSync(join(outside, "NEW")));
    } finally {
      await s.close();
    }
  });
});

describe("calc_batch", () => {
  let h: Harness;
  let root: string;
  let calcs: (name?: string) => string;
  let fact: any;
  before(async () => {
    ({ h, root, calcs } = await setup());
    fact = (await h.call("get_facts", { issuer_id: "alpha:iss-1", concepts: ["ifrs-full:InterestRevenueExpense"] })).data.facts[0];
  });
  after(() => h.close());

  test("computes chained calculations with shared sources and inputs in a single call", async () => {
    const file = "2026-11-21-batch";
    const r = await h.call("calc_batch", {
      dossier: "EXB",
      file,
      sources: {
        ar2025: fact.source,
      },
      inputs: {
        equity: { value: "1200.0", unit: "EUR m", period: "2025-12-31", label: "Total equity", source: { ref: "ar2025", locator: { row: "Total equity" } } },
        intangibles: { value: "50.0", unit: "EUR m", period: "2025-12-31", label: "Intangibles", source: { ref: "ar2025", locator: { row: "Intangibles" } } },
        assets: { value: "10500.0", unit: "EUR m", period: "2025-12-31", label: "Total assets", source: { ref: "ar2025", locator: { row: "Total assets" } } },
      },
      calcs: [
        { name: "tce", what: "Tangible common equity", formula: "equity - intangibles", decimals: 1 },
        { name: "tce_ratio", what: "TCE / Total assets", formula: "tce / assets", unit: "%", decimals: 2 },
        { what: "Double TCE/TA (by id)", formula: "c2 * 2", unit: "%", decimals: 2 },
        {
          what: "TCE per share",
          formula: "tce / shares",
          inputs: {
            shares: { value: "100", unit: "shares", scale: 6, label: "Diluted shares", period: "2025-12-31", source: { assumption: "100m shares" } },
          },
          unit: "EUR per share",
          decimals: 2,
        },
      ],
    });
    assert.ok(r.ok, JSON.stringify(r.error));
    assert.equal(r.data.created_file, true);
    assert.equal(r.data.file, `calcs/${file}.md`);
    assert.equal(r.data.inputs.length, 3);
    assert.equal(r.data.calcs.length, 4);
    assert.deepEqual(r.data.calcs.map((c: any) => [c.id, c.formula, c.result.display, c.result.unit, c.result.estimate]), [
      ["c1", "i1 - i2", "1,150.0", "EUR m", false],
      ["c2", "c1 / i3", "10.95", "%", false],
      ["c3", "c2 * 2", "21.90", "%", false],
      ["c4", "c1 / i4", "11.50", "EUR per share (estimate)", true],
    ]);
    assert.equal(r.data.calcs[0].name, "tce");
    assert.equal(r.data.calcs[0].cite, `calc=calcs/${file}.md#c1; title="Tangible common equity"`);
    assert.deepEqual(validateCitation(r.data.calcs[0].cite).problems, []);

    // Each source override created its own distinct row footnote on disk while keeping shared locator fields.
    const text = readFileSync(calcs(file), "utf8");
    assert.ok(text.includes('page=41; table="Income statement"; row="Total equity"'));
    assert.ok(text.includes('page=41; table="Income statement"; row=Intangibles'));
    assert.ok(text.includes('page=41; table="Income statement"; row="Total assets"'));
    assert.ok(text.includes("| c4 | TCE per share | c1 / i4 | 11.50 | EUR per share (estimate) | 11.5 |"));

    // Provenance log records one calc_batch entry covering all written ids with exact & unit.
    const batchLogs = h.log().filter((l) => l.tool === "calc_batch" && l.outcome === "ok");
    assert.equal(batchLogs.length, 1);
    assert.equal(batchLogs[0]!.extra.count, 4);
    assert.deepEqual(batchLogs[0]!.extra.calc_ids, ["c1", "c2", "c3", "c4"]);
    assert.deepEqual(batchLogs[0]!.extra.calcs, [
      { id: "c1", exact: "1150", unit: "EUR m" },
      { id: "c2", exact: "10.95238095238095238095238095238095", unit: "%" },
      { id: "c3", exact: "21.9047619047619047619047619047619", unit: "%" },
      { id: "c4", exact: "11.5", unit: "EUR per share (estimate)" },
    ]);

    // Subsequent recalc sees zero errors and zero mismatches.
    const check = await h.call("recalc", { dossier: "EXB" });
    assert.ok(check.ok, JSON.stringify(check.error));
    assert.deepEqual(check.data.errors, []);
    assert.deepEqual(check.data.mismatches, []);
    assert.deepEqual(check.data.changed, []);

    const findings = await packCheck(root);
    if (findings) assert.deepEqual(findings.filter((f) => f.level === "error"), []);
  });

  test("is atomic: an error in a later item writes nothing to disk and reports which item failed", async () => {
    const file = "2026-11-21-batch";
    const before = readFileSync(calcs(file), "utf8");
    const r = await h.call("calc_batch", {
      dossier: "EXB",
      file,
      calcs: [
        { what: "Valid first calc", formula: "c1 + i2", unit: "EUR m" },
        { name: "bad_unit", what: "Broken unit mismatch", formula: "c1 + usd", inputs: { usd: { value: "10", unit: "USD m", source: { assumption: "test" } } } },
      ],
    });
    assert.equal(r.ok, false);
    assert.equal(r.error?.error.code, "invalid_argument");
    assert.equal(r.error?.error.details.calc_error, "unit_mismatch");
    assert.match(r.error?.error.message, /calc #2 \(bad_unit\):.*cannot add EUR and USD/);
    assert.equal(readFileSync(calcs(file), "utf8"), before);
  });

  test("replaces an existing calc in a batch and recomputes cross-file dependents", async () => {
    const file = "2026-11-21-batch";
    const depFile = "2026-11-22-batch-dep";
    const dep = await h.call("calc_batch", {
      dossier: "EXB",
      file: depFile,
      inputs: { ratio: { source: { calc: `calcs/${file}.md#c2` } } },
      calcs: [{ what: "Triple ratio", formula: "ratio * 3", unit: "%" }],
    });
    assert.ok(dep.ok, JSON.stringify(dep.error));
    assert.equal(dep.data.calcs[0].result.display, "32.86");

    const updated = await h.call("calc_batch", {
      dossier: "EXB",
      file,
      calcs: [
        { id: "c1", formula: "i1 - i2 * 2", unit: "EUR m", decimals: 1 },
        { what: "Added after update", formula: "c1 / 10", unit: "EUR m", decimals: 1 },
      ],
    });
    assert.ok(updated.ok, JSON.stringify(updated.error));
    assert.equal(updated.data.calcs[0].replaced, true);
    assert.equal(updated.data.calcs[0].what, "Tangible common equity");
    assert.equal(updated.data.calcs[0].result.display, "1,100.0");
    assert.equal(updated.data.calcs[1].id, "c5");
    assert.equal(updated.data.calcs[1].result.display, "110.0");
    const recomputedIds = updated.data.recomputed.map((c: any) => `${c.file}#${c.id}`).sort();
    assert.deepEqual(recomputedIds, [
      `calcs/${file}.md#c2`,
      `calcs/${file}.md#c3`,
      `calcs/${file}.md#c4`,
      `calcs/${depFile}.md#c1`,
      `calcs/${depFile}.md#i1`,
    ]);
  });

  test("validates source refs, duplicate names/ids, and breaking replacements", async () => {
    const file = "2026-11-21-batch";
    const before = readFileSync(calcs(file), "utf8");
    const cases: [any, RegExp][] = [
      [{ dossier: "EXB", file, inputs: { x: { value: "1", unit: "EUR m", source: { ref: "missing" } } }, calcs: [{ formula: "x" }] }, /source\.ref "missing" is not defined/],
      [{ dossier: "EXB", file, sources: { ok: fact.source }, inputs: { x: { value: "1", unit: "EUR m", source: { ref: "__proto__" } } }, calcs: [{ formula: "x" }] }, /source\.ref "__proto__" is not defined/],
      [{ dossier: "EXB", file, sources: { ok: fact.source }, inputs: { x: { value: "1", unit: "EUR m", source: { ref: "constructor" } } }, calcs: [{ formula: "x" }] }, /source\.ref "constructor" is not defined/],
      [{ dossier: "EXB", file, sources: { ok: fact.source }, inputs: { x: { value: "1", unit: "EUR m", source: { ref: 123 } } }, calcs: [{ formula: "x" }] }, /source\.ref must be a non-empty string/],
      [{ dossier: "EXB", file, sources: { a: { ref: "b" } }, calcs: [{ formula: "1" }] }, /cannot itself use ref/],
      [{ dossier: "EXB", file, sources: { a: { ref: 123 } }, calcs: [{ formula: "1" }] }, /cannot itself use ref/],
      [{ dossier: "EXB", file, calcs: [{ name: "dup", formula: "1" }, { name: "dup", formula: "2" }] }, /duplicate calc name "dup"/],
      [{ dossier: "EXB", file, inputs: { dup: { value: "1", source: { assumption: "a" } } }, calcs: [{ name: "dup", formula: "dup * 2" }] }, /conflicts with a shared input name/],
      [{ dossier: "EXB", file, calcs: [{ name: "base", formula: "i1" }, { formula: "base + 1", inputs: { base: { value: "2", unit: "EUR m", source: { assumption: "a" } } } }] }, /conflicts with an earlier calc name/],
      [{ dossier: "EXB", file, calcs: [{ id: "c1", formula: "i1" }, { id: "c1", formula: "i2" }] }, /duplicate calc id "c1"/],
      // Replacing c1 with a dimensionless ratio breaks c2 (c1 / i3 -> dimensionless / EUR) and c4 (EUR per share).
      [{ dossier: "EXB", file, calcs: [{ id: "c1", formula: "i1 / i1", unit: "x" }] }, /would break.*nothing was written/],
    ];
    for (const [args, pattern] of cases) {
      const r = await h.call("calc_batch", args);
      assert.equal(r.ok, false, JSON.stringify(args));
      assert.match(r.error?.error.message, pattern, JSON.stringify(args));
    }
    assert.equal(readFileSync(calcs(file), "utf8"), before);
  });

  test("prunes unused shared inputs, supports local overrides and source.calc by batch name, and rejects malformed items", async () => {
    const file = "2026-11-23-batch-edge";
    const r = await h.call("calc_batch", {
      dossier: "EXB",
      file,
      inputs: {
        a: { value: "100", unit: "EUR m", source: { assumption: "shared a" } },
        unused: { value: "999", unit: "EUR m", source: { assumption: "never referenced" } },
      },
      calcs: [
        { name: "first", what: "Shared a", formula: "a * 2", unit: "EUR m", decimals: 0 },
        {
          what: "Local a override plus named calc via source.calc",
          formula: "a + prev",
          inputs: {
            a: { value: "50", unit: "EUR m", source: { assumption: "local override" } },
            prev: { source: { calc: "first" } },
          },
          unit: "EUR m",
          decimals: 0,
        },
      ],
    });
    assert.ok(r.ok, JSON.stringify(r.error));
    assert.equal(r.data.inputs.length, 1, "unused shared input is pruned");
    assert.equal(r.data.calcs[0].result.display, "200");
    assert.equal(r.data.calcs[1].result.display, "250");
    const text = readFileSync(calcs(file), "utf8");
    assert.ok(!text.includes("never referenced"), "no orphan input row on disk");

    // Direct Ledger call with a malformed item throws LedgerError (not TypeError).
    const ledger = new Ledger(root, { now: NOW });
    await assert.rejects(
      () => ledger.calcBatch({ dossier: "EXB", file, calcs: [null as any] }),
      /calc #1: must be an object with a non-empty formula string/,
    );
  });
});

describe("text the change doesn't need stays as written (#127)", () => {
  const OTHER = "2026-11-22-valuation";
  const a = (v: string) => ({ value: v, unit: "EUR m", source: { assumption: "test value" } });
  const sourced = (v: string) => ({ value: v, unit: "EUR m", source: { citation: 'analyst=analyst; title="as reported"; as_of=2026-11-21T00:00:00Z' } });
  let h: Harness;
  let calcs: (name?: string) => string;
  const text = (name?: string) => readFileSync(calcs(name), "utf8");
  const edit = (name: string, from: string, to: string) => {
    const was = text(name);
    assert.ok(was.includes(from), `${from}\n${was}`);
    writeFileSync(calcs(name), was.replace(from, to));
  };

  // margins: c1 = equity, c2 = equity / assets. valuation: i1 cites margins#c2, c1 = i1 * 2.
  const start = async () => {
    ({ h, calcs } = await setup());
    for (const args of [
      { file: FILE, what: "Equity", formula: "equity * 1", inputs: { equity: sourced("1200") }, unit: "EUR m" },
      { file: FILE, what: "Equity / assets", formula: "c1 / assets", inputs: { assets: sourced("10500") }, unit: "%" },
      { file: OTHER, what: "Twice", formula: "ratio * 2", inputs: { ratio: { source: { calc: `calcs/${FILE}.md#c2` } } }, unit: "%" },
    ]) {
      const r = await h.call("calc", { dossier: "EXB", ...args });
      assert.ok(r.ok, JSON.stringify(r.error));
    }
  };
  // Labels, number formats, spacing, columns, prose and text after the footnotes, all by hand.
  const byHand = () => {
    edit(OTHER, "| 22.86 | % |", "| 22.86 | % (estimate) |");
    edit(OTHER, "| 11.43 | % |", "|  11.43%  | % (from the bank) |");
    edit(OTHER, "## Calculations", "Read with the note on margins.\n\n## Calculations");
    writeFileSync(calcs(OTHER), `${text(OTHER)}    ; x_mark=\"by hand\"\n\nA remark after the footnotes.`);
  };

  test("recalc with nothing to change writes nothing", async () => {
    try {
      await start();
      byHand();
      const was = [text(), text(OTHER)];
      const r = await h.call("recalc", { dossier: "EXB" });
      assert.ok(r.ok, JSON.stringify(r.error));
      assert.deepEqual([r.data.changed, r.data.written], [[], []]);
      assert.deepEqual([text(), text(OTHER)], was);
    } finally {
      await h.close();
    }
  });

  test("calc and calc_batch leave files they don't reach alone, a stale row in them too", async () => {
    try {
      await start();
      byHand();
      edit(OTHER, "| 22.86 | % (estimate) | 22.8", "| 22.99 | % (estimate) | 22.9");
      const was = text(OTHER);
      const one = await h.call("calc", { dossier: "EXB", file: FILE, what: "New", formula: "c1 * 3", unit: "EUR m" });
      assert.deepEqual(one.data.recomputed, []);
      const batch = await h.call("calc_batch", { dossier: "EXB", file: "2026-11-23-decision", calcs: [{ formula: "x * 2", inputs: { x: a("4") } }] });
      assert.deepEqual(batch.data.recomputed, []);
      assert.equal(text(OTHER), was);
    } finally {
      await h.close();
    }
  });

  test("a change that reaches another file sets only the rows it moves, and says which", async () => {
    try {
      await start();
      byHand();
      const was = text(OTHER);
      const r = await h.call("recalc", { dossier: "EXB", file: FILE, set: { i1: { value: "2100" } } });
      assert.ok(r.ok, JSON.stringify(r.error));
      assert.deepEqual(r.data.changed.filter((c: any) => c.file.includes(OTHER)).map((c: any) => `${c.id}.${c.field}: ${c.from} -> ${c.to}`), ["c1.result: 22.86 -> 40.00", "i1.value: 11.43% -> 20.00"]);
      const exact = /\| (22\.857\d+) \|/.exec(was)![1]!;
      assert.equal(text(OTHER), was.replace("| 22.86 |", "| 40.00 |").replace(`| ${exact} |`, "| 40 |").replace("|  11.43%  |", "| 20.00 |"));
    } finally {
      await h.close();
    }
  });

  test('"(estimate)" still follows the assumptions a result rests on', async () => {
    try {
      await start();
      const assumed = await h.call("recalc", { dossier: "EXB", file: FILE, set: { i1: { source: { assumption: "a guess" } } } });
      assert.ok(assumed.data.changed.some((c: any) => c.file.includes(OTHER) && c.id === "c1" && c.field === "unit" && c.to === "% (estimate)"), JSON.stringify(assumed.data.changed));
      assert.ok(text(OTHER).includes("| 22.86 | % (estimate) |"));
      await h.call("recalc", { dossier: "EXB", file: FILE, set: { i1: { source: sourced("1").source } } });
      assert.ok(!text(OTHER).includes("(estimate)"), text(OTHER));
      const asked = await h.call("calc", { dossier: "EXB", file: FILE, what: "Labelled", formula: "c1 * 1", unit: "EUR m (estimate)" });
      assert.equal(asked.data.result.unit, "EUR m (estimate)");
    } finally {
      await h.close();
    }
  });
});

describe("a calc file keeps what it says around a change", () => {
  const FILE_TEXT = [
    "---", "kind: calcs", "---", "",
    "## Inputs", "",
    "|id|Input|value|unit|period|source|mine|",
    "|---|---|---:|---|---|---|---|",
    "| i1 | A \\| B |  1,200.0 | EUR m | 2026 | [^s1] | keep | past the last column |",
    "", "Prose between.", "",
    "## Calculations", "",
    "| id | what | formula | result | unit |", "|---|---|---|---:|---|",
    "| c1 | Short row | i1 * 1 | 1200 |",
    "", "## Code", "", "```", "| c1 | not a row |", "```", "",
    "[^s1]: provider=x; doc=y;", "    title=\"Z\"", "", "After the footnotes.",
  ];
  const file = (eol: string) => new CalcFile("x", FILE_TEXT.join(eol));

  for (const [name, eol] of [["LF", "\n"], ["CRLF", "\r\n"]] as const) {
    test(`unchanged, it renders byte for byte (${name})`, () => {
      assert.equal(file(eol).changed, false);
      assert.equal(file(eol).render(), FILE_TEXT.join(eol));
    });

    test(`only the changed cell, the new row and the new footnote are written (${name})`, () => {
      const f = file(eol);
      f.inputs.rows[0]!.set("value", "1,300.0");
      f.calcs.rows.push(new Map([["id", "c2"], ["what", "New"], ["formula", "c1 * 2"], ["result", "2,600.0"], ["unit", "EUR m"], ["exact", "2600"]]));
      f.addFootnote("s", "provider=new");
      const want = [...FILE_TEXT];
      want[8] = "| i1 | A \\| B | 1,300.0 | EUR m | 2026 | [^s1] | keep | past the last column |";
      want[14] = "| id | what | formula | result | unit | exact |";
      want[15] = "|---|---|---|---:|---|---|";
      want[16] = "| c1 | Short row | i1 * 1 | 1200 | |  |";
      want.splice(17, 0, "| c2 | New | c1 * 2 | 2,600.0 | EUR m | 2600 |");
      want.splice(want.indexOf("    title=\"Z\"") + 1, 0, "[^s2]: provider=new");
      assert.equal(f.render().replace(/\r\n/g, "\n"), want.join("\n"));
      if (eol === "\r\n") assert.ok(f.render().split("\n").slice(0, -1).every((l) => l.endsWith("\r")));
    });
  }

  test("a cell past the last column doesn't land under a column the gateway adds", () => {
    const f = new CalcFile("x", "## Calculations\n\n| id | formula | result |\n|---|---|---|\n| c1 | 1 + 1 | 2 | 99 |\n");
    f.calcs.rows.push(new Map([["id", "c2"], ["formula", "c1"], ["exact", "2"]]));
    assert.equal(new CalcFile("x", f.render()).calcs.rows[0]!.get("exact"), "");
    assert.ok(f.render().includes("| c1 | 1 + 1 | 2 |  | 99 |"));
  });
});
