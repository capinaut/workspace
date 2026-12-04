// The calc engine: a small, audited expression language evaluated with
// decimal arithmetic. No eval, no Function, no property access: the tokenizer
// accepts only numbers, identifiers, + - * / ^ ( ) and commas; identifiers
// resolve through a Map the caller supplies; functions come from a fixed table.
//
// Grammar (precedence low to high; ^ is right-associative and binds tighter
// than unary minus, so -2^2 = -4):
//   expr    = term (("+" | "-") term)*
//   term    = unary (("*" | "/") unary)*
//   unary   = ("-" | "+") unary | power
//   power   = primary ("^" unary)?
//   primary = number | name | name "(" expr ("," expr)* ")" | "(" expr ")"
//   number  = digits ["." digits]            (FORMAT.md §4.4)
import DecimalModule from "decimal.js";

// decimal.js ships CommonJS-style types, so TypeScript sees the default import
// as the module namespace; at runtime (its ESM build) it is the class itself.
const DecimalJs = DecimalModule as unknown as typeof DecimalModule.Decimal;
import { addDims, dimEquals, dimLabel, isPure, newDim, scaleDim, type Dim } from "./units.ts";

/** Largest power of ten a value may reach (either way); beyond it is an error, not Infinity. */
export const MAX_MAGNITUDE = 1000;

/** Decimal with 34 significant digits and banker's rounding (IEEE 754 decimal128-like), isolated from global config. */
export const Dec = DecimalJs.clone({
  precision: 34,
  rounding: DecimalJs.ROUND_HALF_EVEN,
  toExpNeg: -9e15,
  toExpPos: 9e15,
  minE: -MAX_MAGNITUDE,
  maxE: MAX_MAGNITUDE,
});
export type Dec = InstanceType<typeof Dec>;

export const MAX_FORMULA_LENGTH = 2000;
export const MAX_DEPTH = 64;
const MAX_EXPONENT = 10_000;
/** exp(x) stays within 10^±MAX_MAGNITUDE for |x| up to this. */
const MAX_EXP_ARGUMENT = Math.floor(MAX_MAGNITUDE * Math.LN10);

export const FUNCTIONS = ["min", "max", "abs", "avg", "sum", "sqrt", "ln", "exp"] as const;
const FUNCTION_SET = new Set<string>(FUNCTIONS);

export class CalcError extends Error {
  readonly code: "invalid_formula" | "unit_mismatch" | "math" | "unknown_name";
  constructor(code: CalcError["code"], message: string) {
    super(message);
    this.code = code;
  }
}

// --- tokens ------------------------------------------------------------------

export type Token = { kind: "num" | "name" | "op"; text: string; pos: number };

const TOKEN = /\s*(?:(\d+(?:\.\d+)?)|([A-Za-z_][A-Za-z0-9_]*)|([-+*/^(),]))/y;

export function tokenize(formula: string): Token[] {
  if (formula.length > MAX_FORMULA_LENGTH) throw new CalcError("invalid_formula", `formula is longer than ${MAX_FORMULA_LENGTH} characters`);
  const tokens: Token[] = [];
  let pos = 0;
  while (pos < formula.length) {
    if (/^\s*$/.test(formula.slice(pos))) break;
    TOKEN.lastIndex = pos;
    const m = TOKEN.exec(formula);
    if (!m) {
      const at = pos + (formula.slice(pos).length - formula.slice(pos).trimStart().length);
      throw new CalcError("invalid_formula", `unexpected character "${formula[at]}" at position ${at + 1}`);
    }
    const text = m[1] ?? m[2] ?? m[3]!;
    tokens.push({ kind: m[1] ? "num" : m[2] ? "name" : "op", text, pos: m.index + m[0].length - text.length });
    pos = TOKEN.lastIndex;
  }
  // "1.2.3" and "2x" tokenize as adjacent operands; the parser rejects them.
  return tokens;
}

// --- AST ---------------------------------------------------------------------

export type Node =
  | { k: "num"; v: string }
  | { k: "ref"; name: string }
  | { k: "neg"; x: Node }
  | { k: "bin"; op: "+" | "-" | "*" | "/" | "^"; a: Node; b: Node }
  | { k: "call"; fn: string; args: Node[] };

export function parse(formula: string): Node {
  const tokens = tokenize(formula);
  if (tokens.length === 0) throw new CalcError("invalid_formula", "formula is empty");
  let i = 0;
  let depth = 0;
  const peek = () => tokens[i];
  const where = (t: Token | undefined) => (t ? `"${t.text}" at position ${t.pos + 1}` : "end of formula");
  const expectOp = (op: string) => {
    const t = tokens[i];
    if (!t || t.kind !== "op" || t.text !== op) throw new CalcError("invalid_formula", `expected "${op}" but found ${where(t)}`);
    i++;
  };
  const enter = () => {
    if (++depth > MAX_DEPTH) throw new CalcError("invalid_formula", `formula nests deeper than ${MAX_DEPTH} levels`);
  };

  const expr = (): Node => {
    enter();
    let left = term();
    for (let t = peek(); t?.kind === "op" && (t.text === "+" || t.text === "-"); t = peek()) {
      i++;
      left = { k: "bin", op: t.text, a: left, b: term() };
    }
    depth--;
    return left;
  };
  const term = (): Node => {
    let left = unary();
    for (let t = peek(); t?.kind === "op" && (t.text === "*" || t.text === "/"); t = peek()) {
      i++;
      left = { k: "bin", op: t.text, a: left, b: unary() };
    }
    return left;
  };
  const unary = (): Node => {
    const t = peek();
    if (t?.kind === "op" && (t.text === "-" || t.text === "+")) {
      i++;
      enter();
      const x = unary();
      depth--;
      return t.text === "-" ? { k: "neg", x } : x;
    }
    return power();
  };
  const power = (): Node => {
    const base = primary();
    const t = peek();
    if (t?.kind === "op" && t.text === "^") {
      i++;
      enter();
      const exp = unary();
      depth--;
      return { k: "bin", op: "^", a: base, b: exp };
    }
    return base;
  };
  const primary = (): Node => {
    const t = tokens[i];
    if (!t) throw new CalcError("invalid_formula", "formula ends where a value was expected");
    if (t.kind === "num") {
      i++;
      return { k: "num", v: t.text };
    }
    if (t.kind === "name") {
      i++;
      const next = peek();
      if (next?.kind === "op" && next.text === "(") {
        if (!FUNCTION_SET.has(t.text)) throw new CalcError("unknown_name", `unknown function "${t.text}" (allowed: ${FUNCTIONS.join(", ")})`);
        i++;
        const args = [expr()];
        while (peek()?.kind === "op" && peek()!.text === ",") {
          i++;
          args.push(expr());
        }
        expectOp(")");
        const unaryFn = ["abs", "sqrt", "ln", "exp"].includes(t.text);
        if (unaryFn && args.length !== 1) throw new CalcError("invalid_formula", `${t.text}() takes exactly one argument`);
        return { k: "call", fn: t.text, args };
      }
      if (FUNCTION_SET.has(t.text)) throw new CalcError("invalid_formula", `${t.text} is a function; call it as ${t.text}(…)`);
      return { k: "ref", name: t.text };
    }
    if (t.text === "(") {
      i++;
      const inner = expr();
      expectOp(")");
      return inner;
    }
    throw new CalcError("invalid_formula", `unexpected ${where(t)}`);
  };

  const root = expr();
  if (i < tokens.length) throw new CalcError("invalid_formula", `unexpected ${where(tokens[i])}`);
  return root;
}

/** Names a formula refers to, in order of first use. */
export function references(node: Node, out: string[] = []): string[] {
  switch (node.k) {
    case "ref":
      if (!out.includes(node.name)) out.push(node.name);
      break;
    case "neg":
      references(node.x, out);
      break;
    case "bin":
      references(node.a, out);
      references(node.b, out);
      break;
    case "call":
      for (const a of node.args) references(a, out);
      break;
  }
  return out;
}

/** Replaces names (token by token, keeping the author's spacing). */
export function renameReferences(formula: string, rename: (name: string) => string): string {
  let out = "";
  let last = 0;
  for (const t of tokenize(formula)) {
    if (t.kind !== "name" || FUNCTION_SET.has(t.text)) continue;
    out += formula.slice(last, t.pos) + rename(t.text);
    last = t.pos + t.text.length;
  }
  return (out + formula.slice(last)).trim();
}

// --- evaluation ----------------------------------------------------------------

/** A value with its dimension. `v` is at scale 0 (EUR m inputs are multiplied out exactly). */
export type Quantity = { v: Dec; dim: Dim; estimate: boolean };

/** Overflow (beyond 10^MAX_MAGNITUDE) is Infinity in Dec; it is an error here. */
export function finite(v: Dec, what: string): Dec {
  if (!v.isFinite()) throw new CalcError("math", `${what} is out of range (beyond 10^${MAX_MAGNITUDE})`);
  return v;
}

function sameDims(op: string, xs: Quantity[]): Dim {
  const first = xs[0]!.dim;
  for (const x of xs.slice(1)) {
    if (!dimEquals(first, x.dim)) {
      const a = dimLabel(first);
      const b = dimLabel(x.dim);
      const currencies = [a, b].every((l) => /^[A-Z]{3}$/.test(l));
      throw new CalcError(
        "unit_mismatch",
        currencies
          ? `cannot ${op} ${a} and ${b}: convert one of them with an explicit FX input (unit "${a} per ${b}" or "${b} per ${a}")`
          : `cannot ${op} ${a} and ${b}`,
      );
    }
  }
  return first;
}

export function evaluate(node: Node, lookup: (name: string) => Quantity): Quantity {
  const ev = (n: Node): Quantity => {
    switch (n.k) {
      case "num":
        return { v: finite(new Dec(n.v), `the number ${n.v.length > 20 ? `${n.v.slice(0, 20)}…` : n.v}`), dim: newDim(), estimate: false };
      case "ref":
        return lookup(n.name);
      case "neg": {
        const x = ev(n.x);
        return { ...x, v: x.v.neg() };
      }
      case "bin": {
        const a = ev(n.a);
        const b = ev(n.b);
        const estimate = a.estimate || b.estimate;
        switch (n.op) {
          case "+":
            return { v: finite(a.v.plus(b.v), "sum"), dim: sameDims("add", [a, b]), estimate };
          case "-":
            return { v: finite(a.v.minus(b.v), "difference"), dim: sameDims("subtract", [a, b]), estimate };
          case "*":
            return { v: finite(a.v.times(b.v), "product"), dim: addDims(a.dim, b.dim, 1), estimate };
          case "/":
            if (b.v.isZero()) throw new CalcError("math", "division by zero");
            return { v: finite(a.v.div(b.v), "quotient"), dim: addDims(a.dim, b.dim, -1), estimate };
          case "^": {
            if (!isPure(b.dim)) throw new CalcError("unit_mismatch", `an exponent must be a pure number, not ${dimLabel(b.dim)}`);
            const integer = b.v.isInteger();
            if (!isPure(a.dim) && !integer) throw new CalcError("unit_mismatch", `${dimLabel(a.dim)} can only be raised to a whole power`);
            if (b.v.abs().gt(MAX_EXPONENT)) throw new CalcError("math", `exponent larger than ${MAX_EXPONENT}`);
            if (a.v.isZero() && b.v.isNegative()) throw new CalcError("math", "division by zero (zero to a negative power)");
            if (a.v.isNegative() && !integer) throw new CalcError("math", "a negative number to a fractional power is not real");
            // Size of the result before computing it: |b| * log10|a| powers of ten.
            if (!a.v.isZero() && Math.abs(b.v.toNumber() * a.v.abs().log(10).toNumber()) > MAX_MAGNITUDE) {
              throw new CalcError("math", `power is out of range (beyond 10^±${MAX_MAGNITUDE})`);
            }
            return { v: finite(a.v.pow(b.v), "power"), dim: integer ? scaleDim(a.dim, b.v.toNumber()) : newDim(), estimate };
          }
        }
        throw new CalcError("invalid_formula", "unknown operator");
      }
      case "call": {
        const args = n.args.map(ev);
        const estimate = args.some((a) => a.estimate);
        const fn = n.fn;
        switch (fn) {
          case "min":
          case "max": {
            const dim = sameDims(`take ${fn} of`, args);
            const pick = args.reduce((best, x) => ((fn === "min" ? x.v.lt(best.v) : x.v.gt(best.v)) ? x : best));
            return { v: pick.v, dim, estimate };
          }
          case "sum":
          case "avg": {
            const dim = sameDims(fn === "sum" ? "add" : "average", args);
            const total = args.reduce((s, x) => s.plus(x.v), new Dec(0));
            return { v: finite(fn === "sum" ? total : total.div(args.length), fn), dim, estimate };
          }
          case "abs":
            return { ...args[0]!, v: args[0]!.v.abs() };
          case "sqrt": {
            const x = args[0]!;
            if (x.v.isNegative()) throw new CalcError("math", "square root of a negative number");
            if (Object.values(x.dim).some((e) => e % 2 !== 0)) throw new CalcError("unit_mismatch", `cannot take the square root of ${dimLabel(x.dim)}`);
            return { v: x.v.sqrt(), dim: scaleDim(x.dim, 0.5), estimate };
          }
          case "ln": {
            const x = args[0]!;
            if (!isPure(x.dim)) throw new CalcError("unit_mismatch", `ln() needs a pure number, not ${dimLabel(x.dim)}`);
            if (!x.v.isPositive() || x.v.isZero()) throw new CalcError("math", "ln() of a number that is not positive");
            return { v: finite(x.v.ln(), "ln()"), dim: newDim(), estimate };
          }
          case "exp": {
            const x = args[0]!;
            if (!isPure(x.dim)) throw new CalcError("unit_mismatch", `exp() needs a pure number, not ${dimLabel(x.dim)}`);
            if (x.v.abs().gt(MAX_EXP_ARGUMENT)) throw new CalcError("math", `exp() is out of range for arguments beyond ±${MAX_EXP_ARGUMENT}`);
            return { v: finite(x.v.exp(), "exp()"), dim: newDim(), estimate };
          }
        }
        throw new CalcError("unknown_name", `unknown function "${fn}"`);
      }
    }
  };
  return ev(node);
}

/** Parses and evaluates a formula whose names are all given in `values`. */
export function calculate(formula: string, values: Map<string, Quantity>): Quantity {
  const ast = parse(formula);
  return evaluate(ast, (name) => {
    const q = values.get(name);
    if (!q) throw new CalcError("unknown_name", `unknown name "${name}"`);
    return q;
  });
}

// --- decimal text ----------------------------------------------------------------

export const DECIMAL = /^-?\d+(\.\d+)?$/;

/** Plain decimal text: no exponent, trailing zeros after the point removed. */
export function plain(v: Dec): string {
  const s = v.toFixed();
  return s.includes(".") ? s.replace(/0+$/, "").replace(/\.$/, "") : s;
}

/** Display text: fixed decimals (half-up, as people round), thousands separated by commas. */
export function display(v: Dec, decimals: number): string {
  const s = v.toDecimalPlaces(decimals, DecimalJs.ROUND_HALF_UP).toFixed(decimals);
  const neg = s.startsWith("-");
  const [int, frac] = (neg ? s.slice(1) : s).split(".");
  const grouped = int!.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  const out = (neg ? "-" : "") + grouped + (frac !== undefined ? `.${frac}` : "");
  // No "-0.00": a value that rounds to zero is shown unsigned.
  return /^-0(\.0+)?$/.test(out) ? out.slice(1) : out;
}

/** Parses a value as written in a calc file: "1,200.5", "10.5%", "−3", "(12.0)". */
export function parseWritten(text: string): Dec | null {
  let s = text.trim().replace(/[\s,]/g, "").replace(/^−/, "-");
  let negative = false;
  if (/^\(.*\)$/.test(s)) {
    negative = true;
    s = s.slice(1, -1);
  }
  s = s.replace(/%$/, "");
  if (!DECIMAL.test(s)) return null;
  const v = new Dec(s);
  if (!v.isFinite()) return null;
  return negative ? v.neg() : v;
}
