// The calc expression language: precedence, exact decimals, errors, safety,
// and the unit rules (no silent currency or unit conversion).
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { CalcError, Dec, calculate, display, parse, parseWritten, plain, renameReferences, type Quantity } from "../src/calc/engine.ts";
import { UnitError, formatUnitLabel, parseUnitLabel, unitOfInput } from "../src/calc/units.ts";

const pure = (v: string): Quantity => ({ v: new Dec(v), dim: {}, estimate: false });
const q = (v: string, unit: Parameters<typeof unitOfInput>[0]): Quantity => {
  const spec = unitOfInput(unit);
  return { v: new Dec(v).times(new Dec(10).pow(spec.scale)), dim: spec.dim, estimate: false };
};
const run = (formula: string, values: Record<string, Quantity> = {}) => calculate(formula, new Map(Object.entries(values)));
const value = (formula: string, values: Record<string, Quantity> = {}) => plain(run(formula, values).v);
const fails = (formula: string, code: CalcError["code"], pattern: RegExp, values: Record<string, Quantity> = {}) =>
  assert.throws(() => run(formula, values), (e: unknown) => e instanceof CalcError && e.code === code && pattern.test(e.message));

describe("parser and arithmetic", () => {
  test("precedence and associativity", () => {
    assert.equal(value("1 + 2 * 3"), "7");
    assert.equal(value("(1 + 2) * 3"), "9");
    assert.equal(value("10 - 4 - 3"), "3");
    assert.equal(value("2 ^ 3 ^ 2"), "512", "^ is right-associative");
    assert.equal(value("-2 ^ 2"), "-4", "^ binds tighter than unary minus");
    assert.equal(value("(-2) ^ 2"), "4");
    assert.equal(value("2 ^ -1"), "0.5");
    assert.equal(value("--3"), "3");
    assert.equal(value("+3 - -3"), "6");
    assert.equal(value("24 / 4 / 2"), "3");
  });

  test("decimal arithmetic is exact", () => {
    assert.equal(value("0.1 + 0.2"), "0.3");
    assert.equal(value("0.3 - 0.1"), "0.2");
    assert.equal(value("1.1 * 1.1"), "1.21");
    // Non-terminating quotients round to 34 significant digits (decimal128-like); documented.
    assert.equal(value("1 / 3 * 3"), "0.9999999999999999999999999999999999");
    assert.equal(value("412.5 * 1000000"), "412500000");
    assert.equal(value("1 / 3"), "0.3333333333333333333333333333333333");
  });

  test("functions", () => {
    assert.equal(value("min(3, 1, 2)"), "1");
    assert.equal(value("max(3, 1, 2)"), "3");
    assert.equal(value("abs(-2.5)"), "2.5");
    assert.equal(value("sum(1, 2, 3.5)"), "6.5");
    assert.equal(value("avg(1, 2)"), "1.5");
    assert.equal(value("sqrt(2.25)"), "1.5");
    assert.equal(value("ln(exp(2))"), "2");
    assert.equal(value("exp(0)"), "1");
  });

  test("division by zero and other math errors", () => {
    fails("1 / 0", "math", /division by zero/);
    fails("1 / (2 - 2)", "math", /division by zero/);
    fails("0 ^ -1", "math", /division by zero/);
    fails("sqrt(-1)", "math", /negative/);
    fails("ln(0)", "math", /not positive/);
    fails("(-8) ^ 0.5", "math", /fractional power/);
    fails("2 ^ 100000", "math", /exponent/);
  });

  test("unknown functions and names", () => {
    fails("round(1.5)", "unknown_name", /unknown function "round"/);
    fails("eval(1)", "unknown_name", /unknown function "eval"/);
    fails("x + 1", "unknown_name", /unknown name "x"/);
    fails("min + 1", "invalid_formula", /is a function/);
  });

  test("malformed formulas", () => {
    for (const f of ["", "1 +", "(1", "1)", "1 2", "1..2", ".5", "1e3", "max()", "abs(1, 2)", "2x"]) {
      assert.throws(() => parse(f), CalcError, f);
    }
  });

  test("no code execution: only numbers, names, operators reach the evaluator", () => {
    const attempts = [
      'constructor.constructor("return process")()',
      "process.exit(1)",
      "this",
      "globalThis",
      "__proto__",
      "toString",
      "a[0]",
      "a; b",
      "`1`",
      "require(1)",
      "import(1)",
      "x => 1",
      "1 = 1",
      "a.b",
    ];
    for (const f of attempts) {
      assert.throws(() => run(f, {}), (e: unknown) => e instanceof CalcError, f);
    }
    // Names resolve only through the supplied Map, never the prototype chain.
    assert.throws(() => run("constructor", {}), /unknown name/);
    assert.throws(() => run("hasOwnProperty", {}), /unknown name/);
  });

  test("limits on size and nesting", () => {
    assert.throws(() => parse("1+".repeat(1500) + "1"), /longer than/);
    assert.throws(() => parse("(".repeat(100) + "1" + ")".repeat(100)), /deeper than/);
    assert.throws(() => parse("-".repeat(100) + "1"), /deeper than/);
  });

  test("renaming references keeps the author's spacing and leaves functions alone", () => {
    assert.equal(renameReferences("max(tce, ta) /  ta", (n) => ({ tce: "c1", ta: "i2" })[n]!), "max(c1, i2) /  i2");
  });
});

describe("units", () => {
  test("labels read and write back", () => {
    for (const label of ["EUR", "EUR m", "MDL bn", "EUR per share", "USD per EUR", "shares", "shares m", "%", "bp", "x", "EUR m (estimate)", "% (annualised)"]) {
      assert.equal(formatUnitLabel(parseUnitLabel(label)), label, label);
    }
    assert.deepEqual(parseUnitLabel("pp (estimate)"), { dim: {}, scale: -2, notes: ["estimate"] });
    assert.deepEqual(parseUnitLabel("EUR/share").dim, { EUR: 1, shares: -1 });
    assert.throws(() => parseUnitLabel("EUR/USD"), UnitError, "slash FX notation is ambiguous");
  });

  test("protocol Value units, labels and FX rates", () => {
    assert.deepEqual(unitOfInput({ unit: "currency", currency: "EUR", scale: 6 }), { dim: { EUR: 1 }, scale: 6, notes: [] });
    assert.deepEqual(unitOfInput({ unit: "percent" }), { dim: {}, scale: -2, notes: [] });
    assert.deepEqual(unitOfInput({ unit: "per_share", currency: "USD" }).dim, { USD: 1, shares: -1 });
    assert.deepEqual(unitOfInput({ fx: { base: "EUR", quote: "USD" } }).dim, { USD: 1, EUR: -1 });
    assert.deepEqual(unitOfInput({ unit: "EUR m" }), { dim: { EUR: 1 }, scale: 6, notes: [] });
    assert.throws(() => unitOfInput({ unit: "currency" }), /needs an ISO 4217 currency/);
    assert.throws(() => unitOfInput({ unit: "shares", currency: "EUR" }), /takes no currency/);
  });

  test("adding different currencies is refused; an explicit FX input converts", () => {
    const eur = q("100", { unit: "currency", currency: "EUR" });
    const usd = q("50", { unit: "currency", currency: "USD" });
    const rate = q("1.0850", { fx: { base: "EUR", quote: "USD" } });
    fails("eur + usd", "unit_mismatch", /cannot add EUR and USD: convert one of them with an explicit FX input/, { eur, usd });
    fails("max(eur, usd)", "unit_mismatch", /EUR and USD/, { eur, usd });
    const r = run("eur * rate + usd", { eur, usd, rate });
    assert.equal(plain(r.v), "158.5");
    assert.deepEqual(r.dim, { USD: 1 });
    fails("eur * rate + eur", "unit_mismatch", /USD and EUR/, { eur, rate });
  });

  test("units must match for + and -; a bare number has no unit", () => {
    const eur = q("100", { unit: "currency", currency: "EUR" });
    const shares = q("10", { unit: "shares" });
    fails("eur - shares", "unit_mismatch", /cannot subtract EUR and shares/, { eur, shares });
    fails("eur + 5", "unit_mismatch", /cannot add EUR and x/, { eur });
    const ps = run("eur / shares", { eur, shares });
    assert.deepEqual(ps.dim, { EUR: 1, shares: -1 });
    assert.equal(plain(ps.v), "10");
  });

  test("scale is applied from the unit, exactly: EUR m and EUR add correctly", () => {
    const a = q("1200.0", { unit: "EUR m" });
    const b = q("50000", { unit: "currency", currency: "EUR", scale: 3 });
    const r = run("a - b", { a, b });
    assert.equal(plain(r.v), "1150000000");
    const pct = q("10.5", { unit: "%" });
    assert.equal(plain(run("pct * a", { pct, a }).v), "126000000");
  });

  test("powers and roots respect dimensions", () => {
    const eur = q("4", { unit: "currency", currency: "EUR" });
    assert.deepEqual(run("eur ^ 2", { eur }).dim, { EUR: 2 });
    assert.deepEqual(run("sqrt(eur * eur)", { eur }).dim, { EUR: 1 });
    fails("eur ^ 0.5", "unit_mismatch", /whole power/, { eur });
    fails("2 ^ eur", "unit_mismatch", /exponent must be a pure number/, { eur });
    fails("ln(eur)", "unit_mismatch", /pure number/, { eur });
    fails("sqrt(eur)", "unit_mismatch", /square root/, { eur });
  });

  test("estimates propagate", () => {
    const a = { ...pure("1"), estimate: true };
    assert.equal(run("a + 1", { a }).estimate, true);
    assert.equal(run("1 + 1").estimate, false);
  });
});

describe("written numbers", () => {
  test("display rounds half-up with grouping; parseWritten reads it back", () => {
    assert.equal(display(new Dec("1234567.891"), 2), "1,234,567.89");
    assert.equal(display(new Dec("0.125"), 2), "0.13");
    assert.equal(display(new Dec("-0.001"), 2), "0.00");
    assert.equal(display(new Dec("-1150"), 1), "-1,150.0");
    assert.equal(plain(parseWritten("1,200.50")!), "1200.5");
    assert.equal(plain(parseWritten("10.5%")!), "10.5");
    assert.equal(plain(parseWritten("−3")!), "-3");
    assert.equal(plain(parseWritten("(12.0)")!), "-12");
    assert.equal(parseWritten("n/a"), null);
  });
});
