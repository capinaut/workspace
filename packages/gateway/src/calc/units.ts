// Units for the calc engine. A dimension is a product of base units with
// integer exponents: currencies (ISO 4217 codes), shares, count, or an opaque
// unit named by its label. Scale (thousands, millions, percent) is not a
// dimension: it is applied exactly when a value enters the engine, so
// "1,200 EUR m" is 1200000000 EUR inside, and the result is shown in whatever
// scale its unit label asks for. Nothing is ever converted between currencies:
// EUR + USD is refused, and EUR × "USD per EUR" is USD.

export type Dim = Record<string, number>;

/**
 * An empty dimension. Without a prototype, so a unit named "constructor" or
 * "__proto__" is a key like any other.
 */
export function newDim(entries: Iterable<[string, number]> = []): Dim {
  const d: Dim = Object.create(null);
  for (const [k, e] of entries) d[k] = e;
  return d;
}

/** Bounds on an input's `scale` (protocol Value.scale): 10^-18 … 10^18. */
export const MAX_INPUT_SCALE = 18;

export function isPure(d: Dim): boolean {
  return Object.keys(d).length === 0;
}

export function dimEquals(a: Dim, b: Dim): boolean {
  const ka = Object.keys(a);
  return ka.length === Object.keys(b).length && ka.every((k) => a[k] === b[k]);
}

export function addDims(a: Dim, b: Dim, sign: 1 | -1): Dim {
  const out = newDim(Object.entries(a));
  for (const [k, e] of Object.entries(b)) {
    const n = (out[k] ?? 0) + sign * e;
    if (n === 0) delete out[k];
    else out[k] = n;
  }
  return out;
}

export function scaleDim(a: Dim, by: number): Dim {
  const out = newDim();
  for (const [k, e] of Object.entries(a)) if (e * by !== 0) out[k] = e * by;
  return out;
}

const CURRENCY = /^[A-Z]{3}$/;
const SCALE_WORDS: Record<string, number> = { k: 3, thousand: 3, thousands: 3, m: 6, mn: 6, million: 6, millions: 6, bn: 9, billion: 9, billions: 9 };
const SCALE_SUFFIX: Record<number, string> = { 3: " k", 6: " m", 9: " bn" };
/** The first term of a label (a bracketed opaque label counts as one), the next word, the rest. */
const FIRST_TERM = /^(\[[^\]]*\](?:\^\d+)?|\S+)(?:\s+(\S+))?(.*)$/;
const BASES = new Set(["shares", "count"]);

/** A base unit as written: EUR, shares, count, or [label] for an opaque unit. */
function baseLabel(base: string): string {
  return CURRENCY.test(base) || BASES.has(base) ? base : `[${base}]`;
}

/** Human label of a dimension (no scale): "EUR", "EUR per share", "USD per EUR", "x" for pure. */
export function dimLabel(d: Dim): string {
  const num = Object.entries(d).filter(([, e]) => e > 0).sort(([a], [b]) => a.localeCompare(b));
  const den = Object.entries(d).filter(([, e]) => e < 0).sort(([a], [b]) => a.localeCompare(b));
  if (!num.length && !den.length) return "x";
  const term = ([b, e]: [string, number]) => {
    const name = b === "shares" && den.length && e < 0 && Math.abs(e) === 1 ? "share" : baseLabel(b);
    return Math.abs(e) === 1 ? name : `${name}^${Math.abs(e)}`;
  };
  const n = num.length ? num.map(term).join(" * ") : "1";
  return den.length ? `${n} per ${den.map(term).join(" * ")}` : n;
}

export type UnitSpec = {
  dim: Dim;
  /** Power of ten the written number is in (EUR m → 6, % → -2). */
  scale: number;
  /** Annotations in parentheses, e.g. "estimate", "annualised". */
  notes: string[];
};

export class UnitError extends Error {}

function parseTerm(raw: string): { base: string; exp: number } {
  const m = /^(.+?)(?:\^(\d+))?$/.exec(raw.trim());
  if (!m) throw new UnitError(`cannot read unit "${raw}"`);
  let base = m[1]!.trim();
  const exp = Number(m[2] ?? 1);
  if (base === "share") base = "shares";
  if (/^\[.+\]$/.test(base)) base = base.slice(1, -1);
  return { base, exp };
}

/** Splits `text` at `sep` (a global regex) outside [...]: an opaque label may contain "per" or "*". */
function splitOutsideBrackets(text: string, sep: RegExp): string[] {
  let masked = "";
  let depth = 0;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]!;
    if (ch === "[") depth++;
    masked += depth > 0 ? "_" : ch;
    if (ch === "]" && depth > 0) depth--;
  }
  const parts: string[] = [];
  let start = 0;
  for (const m of masked.matchAll(sep)) {
    parts.push(text.slice(start, m.index));
    start = m.index + m[0].length;
  }
  parts.push(text.slice(start));
  return parts;
}

/**
 * Reads a unit label as written in a calc file: "EUR", "EUR m", "MDL bn",
 * "EUR per share", "USD per EUR", "shares", "shares m", "%", "pp", "bp", "x",
 * optional notes in parentheses ("% (estimate)"). Anything else is an opaque
 * unit that only combines with itself.
 */
export function parseUnitLabel(label: string): UnitSpec {
  let text = label.trim();
  const notes: string[] = [];
  for (let m = /\s*\(([^()]*)\)\s*$/.exec(text); m; m = /\s*\(([^()]*)\)\s*$/.exec(text)) {
    notes.unshift(m[1]!.trim());
    text = text.slice(0, m.index).trim();
  }
  if (text === "" || text === "x" || text === "pure" || text === "ratio") return { dim: newDim(), scale: 0, notes };
  if (text === "%" || text === "pp") return { dim: newDim(), scale: -2, notes };
  if (text === "bp" || text === "bps") return { dim: newDim(), scale: -4, notes };
  if (/^[A-Z]{3}\s*\/\s*[A-Z]{3}$/.test(text)) {
    throw new UnitError(`"${text}" is ambiguous; write an FX rate as "<quote> per <base>", e.g. "USD per EUR"`);
  }
  // "<CCY>/share" is a common shorthand for per share.
  text = text.replace(/^([A-Z]{3})\s*\/\s*share$/, "$1 per share");
  let scale = 0;
  // A scale word after the first term: "EUR m", "shares m", "EUR m per share",
  // "[loan accounts] k" (an opaque label in brackets is one term).
  const first = FIRST_TERM.exec(text);
  if (first?.[2] && Object.hasOwn(SCALE_WORDS, first[2])) {
    scale = SCALE_WORDS[first[2]]!;
    text = `${first[1]}${first[3]}`;
  }
  const [numText, denText, extra] = splitOutsideBrackets(text, /\s+per\s+/g);
  if (extra !== undefined) throw new UnitError(`unit "${label}" has more than one "per"`);
  const dim = newDim();
  const add = (part: string, sign: 1 | -1) => {
    if (part.trim() === "1") return;
    for (const t of splitOutsideBrackets(part, /\*/g)) {
      const { base, exp } = parseTerm(t);
      dim[base] = (dim[base] ?? 0) + sign * exp;
      if (dim[base] === 0) delete dim[base];
    }
  };
  add(numText!, 1);
  if (denText !== undefined) add(denText, -1);
  return { dim, scale, notes };
}

/** Writes a unit label that parseUnitLabel reads back to the same spec. */
export function formatUnitLabel(spec: UnitSpec): string {
  let base: string;
  if (isPure(spec.dim)) {
    base = spec.scale === -2 ? "%" : spec.scale === -4 ? "bp" : "x";
  } else {
    const label = dimLabel(spec.dim);
    const suffix = SCALE_SUFFIX[spec.scale] ?? "";
    if (!suffix) base = label;
    else {
      // After the first term, not inside a multi-word opaque label.
      const m = /^(\[[^\]]*\](?:\^\d+)?|\S+)(.*)$/.exec(label)!;
      base = `${m[1]}${suffix}${m[2]}`;
    }
  }
  return [base, ...spec.notes.map((n) => `(${n})`)].join(" ");
}

/** Whether a label's scale can be written (pure: 0, -2, -4; others: 0, 3, 6, 9). */
export function labelScaleOk(spec: UnitSpec): boolean {
  return isPure(spec.dim) ? [0, -2, -4].includes(spec.scale) : [0, 3, 6, 9].includes(spec.scale);
}

/** A protocol Value's unit fields, as returned by get_facts / get_prices. */
export type ValueUnit = { unit?: string; currency?: string; scale?: number; unit_label?: string };

const PROTOCOL_UNITS = new Set(["currency", "shares", "pure", "percent", "per_share", "count", "other"]);

/**
 * The unit of a calc input. Accepts a protocol Value's unit fields
 * ({unit: "currency", currency: "EUR", scale: 6}), a written label
 * ({unit: "EUR m"}), or an FX rate ({fx: {base: "EUR", quote: "USD"}}: USD per EUR).
 */
export function unitOfInput(input: ValueUnit & { fx?: { base: string; quote: string } }): UnitSpec {
  const scale = input.scale ?? 0;
  if (!Number.isInteger(scale)) throw new UnitError("scale must be an integer");
  if (Math.abs(scale) > MAX_INPUT_SCALE) throw new UnitError(`scale must be between -${MAX_INPUT_SCALE} and ${MAX_INPUT_SCALE}`);
  if (input.fx) {
    const { base, quote } = input.fx;
    if (!CURRENCY.test(base) || !CURRENCY.test(quote)) throw new UnitError("fx base and quote must be ISO 4217 codes");
    if (input.unit !== undefined || input.currency !== undefined) throw new UnitError("give either fx or unit/currency, not both");
    if (base === quote) return { dim: newDim(), scale, notes: [] };
    return { dim: newDim([[quote, 1], [base, -1]]), scale, notes: [] };
  }
  const unit = input.unit;
  if (unit === undefined || !PROTOCOL_UNITS.has(unit)) {
    if (input.currency !== undefined) {
      if (!CURRENCY.test(input.currency)) throw new UnitError("currency must be an ISO 4217 code");
      if (unit !== undefined) throw new UnitError(`currency goes with unit "currency" or "per_share", not "${unit}"`);
      return { dim: newDim([[input.currency, 1]]), scale, notes: [] };
    }
    const spec = parseUnitLabel(unit ?? "x");
    return { ...spec, scale: spec.scale + scale };
  }
  const needsCurrency = unit === "currency" || unit === "per_share";
  if (needsCurrency && !(input.currency && CURRENCY.test(input.currency))) throw new UnitError(`unit "${unit}" needs an ISO 4217 currency`);
  if (!needsCurrency && input.currency !== undefined) throw new UnitError(`unit "${unit}" takes no currency`);
  switch (unit) {
    case "currency":
      return { dim: newDim([[input.currency!, 1]]), scale, notes: [] };
    case "per_share":
      return { dim: newDim([[input.currency!, 1], ["shares", -1]]), scale, notes: [] };
    case "shares":
      return { dim: newDim([["shares", 1]]), scale, notes: [] };
    case "count":
      return { dim: newDim([["count", 1]]), scale, notes: [] };
    case "percent":
      return { dim: newDim(), scale: scale - 2, notes: [] };
    case "pure":
      return { dim: newDim(), scale, notes: [] };
    default: {
      if (!input.unit_label) throw new UnitError('unit "other" needs unit_label');
      return { dim: newDim([[input.unit_label, 1]]), scale, notes: [] };
    }
  }
}
