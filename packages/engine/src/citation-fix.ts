import { applyTextChanges, calcRefOf, calcRows, codeAt, footnoteDefinitions, type FoundSpot, lineBreakOf, restingOn, type TextChange } from "@capinaut/contracts";
import { KEY_ORDER } from "@capinaut/gateway";

// What fixing a flagged citation writes (docs/ui/slice-2.md §5, rules of
// workspace#54): pure text functions over a note's or calc file's text. A fix
// changes only what it fixes: the locator keys it replaces go whole, every
// other byte of the file stays.

// ---- Source blocks with offsets -------------------------------------------------

/** One `key=value` field of a source block, with where it sits in the text (the raw span, quotes included). */
export interface SourceField {
  readonly key: string;
  readonly value: string;
  readonly from: number;
  readonly to: number;
}

/** A footnote definition `[^label]: …` (with its four-space continuation lines) and its fields. */
export interface SourceBlock {
  readonly label: string;
  /** Start of the definition line. */
  readonly from: number;
  /** End of its last line, before the line break. */
  readonly to: number;
  readonly fields: ReadonlyArray<SourceField>;
}

/** Every footnote definition in a text, with field offsets (format v0 §4.2; read strictly, else split on `; `). */
export const sourceBlocks = (text: string): Array<SourceBlock> =>
  footnoteDefinitions(text).map(({ label, from, bodyFrom, to }) => ({ label, from, to, fields: fieldsOf(text, bodyFrom, to) }));

const fieldsOf = (text: string, from: number, to: number): Array<SourceField> => {
  let end = to;
  while (end > from && /[\s;]/.test(text[end - 1]!)) end--;
  return strictFields(text, from, end) ?? lenientFields(text, from, end);
};

const oneLine = (value: string) => value.replace(/\s*\r?\n\s*/g, " ");

/** The v0 grammar (gateway `parseFields`), with spans; undefined when the body doesn't follow it. */
const strictFields = (text: string, from: number, to: number): Array<SourceField> | undefined => {
  const fields: Array<SourceField> = [];
  let i = from;
  const skip = () => {
    while (i < to && /\s/.test(text[i]!)) i++;
  };
  skip();
  while (i < to) {
    const start = i;
    const key = /^[a-z][a-z0-9_]*/.exec(text.slice(i, to))?.[0];
    if (!key) return undefined;
    i += key.length;
    if (text[i] !== "=") return undefined;
    i++;
    let value = "";
    if (text[i] === '"') {
      i++;
      while (i < to && text[i] !== '"') {
        if (text[i] === "\\" && (text[i + 1] === '"' || text[i + 1] === "\\")) i++;
        value += text[i++];
      }
      if (text[i] !== '"') return undefined;
      i++;
    } else if (text[i] === "`") {
      const close = text.indexOf("`", i + 1);
      if (close < 0 || close >= to) return undefined;
      value = text.slice(i + 1, close);
      i = close + 1;
    } else {
      const semi = text.indexOf(";", i);
      const stop = semi < 0 || semi > to ? to : semi;
      const raw = text.slice(i, stop);
      if (/["`]/.test(raw)) return undefined;
      value = raw.trim();
      if (!value) return undefined;
      i += raw.trimEnd().length;
    }
    fields.push({ key, value: oneLine(value), from: start, to: i });
    skip();
    if (i >= to) break;
    if (text[i] !== ";") return undefined;
    i++;
    skip();
  }
  return fields;
};

/** Read leniently, like `sourceFields`: split on `; `, a part without `=` belongs to the field before it. */
const lenientFields = (text: string, from: number, to: number): Array<SourceField> => {
  const fields: Array<{ key: string; value: string; from: number; to: number }> = [];
  const body = text.slice(from, to);
  const parts: Array<{ from: number; to: number }> = [];
  let start = 0;
  for (const m of body.matchAll(/;\s+/g)) {
    parts.push({ from: start, to: m.index });
    start = m.index + m[0].length;
  }
  parts.push({ from: start, to: body.length });
  for (const part of parts) {
    const raw = body.slice(part.from, part.to);
    const eq = raw.indexOf("=");
    const key = eq > 0 ? raw.slice(0, eq).trim() : "";
    const last = fields.at(-1);
    if (!/^[A-Za-z][A-Za-z0-9_]*$/.test(key) && last) {
      last.to = from + part.to;
      last.value = oneLine(text.slice(last.from, last.to).slice(last.key.length + 1).trim());
    } else if (eq > 0) fields.push({ key, value: oneLine(raw.slice(eq + 1).trim()), from: from + part.from, to: from + part.to });
  }
  return fields;
};

// ---- Use this spot --------------------------------------------------------------

/** The locator keys a spot replaces: where in the document, not which table cell. */
const SPOT_KEYS = new Set(["page", "page_end", "char_start", "char_end", "chunk_id"]);
/** A `section` that only names a page ("Page 11") is a locator too; a printed page or a heading stays. */
const replaced = (field: SourceField) => SPOT_KEYS.has(field.key) || (field.key === "section" && /^page\s+\d+$/i.test(field.value));

/** Where a passage is: a page (through `pageEnd` when it runs onto the next ones), else a character range. */
export type Spot = FoundSpot & { readonly pageEnd?: number };

/** A spot's locator fields: `page` (and `page_end`), else `char_start` and `char_end`. */
export const spotFields = (spot: Spot): Array<[string, string]> => {
  if (spot.page !== undefined) {
    const page = Math.trunc(spot.page);
    const end = spot.pageEnd === undefined ? page : Math.trunc(spot.pageEnd);
    return end > page ? [["page", String(page)], ["page_end", String(end)]] : [["page", String(page)]];
  }
  if (spot.charStart !== undefined && spot.charEnd !== undefined)
    return [["char_start", String(Math.trunc(spot.charStart))], ["char_end", String(Math.trunc(spot.charEnd))]];
  throw new Error("A spot has a page or a character range");
};

/** Where a key goes in a provider source block (FORMAT.md §4.3): by the key order, unknown keys after those, `x_` extensions last. */
export const keyRank = (key: string): number => {
  const order = KEY_ORDER["provider"]!;
  if (key.startsWith("x_")) return order.length + 1;
  const at = order.indexOf(key);
  return at < 0 ? order.length : at;
};

const spotText = (spot: FoundSpot) => {
  const fields = spotFields(spot);
  return { key: fields[0]![0], text: fields.map(([key, value]) => `${key}=${value}`).join("; ") };
};

/**
 * Use this spot on a source block: its spot locator keys replaced whole by
 * `page=N` (or `char_start=a; char_end=b`), written where the first of them
 * was, else in key order. Every other byte stays.
 */
export const relocateChanges = (block: SourceBlock, spot: FoundSpot): Array<TextChange> => {
  const fresh = spotText(spot);
  const fields = block.fields;
  const first = fields.findIndex(replaced);
  if (first < 0) {
    const after = fields.findIndex((f) => keyRank(f.key) > keyRank(fresh.key));
    return after < 0
      ? [{ from: fields.at(-1)?.to ?? block.to, to: fields.at(-1)?.to ?? block.to, insert: `; ${fresh.text}` }]
      : [{ from: fields[after]!.from, to: fields[after]!.from, insert: `${fresh.text}; ` }];
  }
  const changes: Array<TextChange> = [{ from: fields[first]!.from, to: fields[first]!.to, insert: fresh.text }];
  for (let i = first + 1; i < fields.length; i++)
    if (replaced(fields[i]!)) changes.push({ from: fields[i - 1]!.to, to: fields[i]!.to, insert: "" });
  return changes;
};

/** Use this spot on one footnote definition (its text): see `relocateChanges`. */
export const relocate = (definitionText: string, spot: FoundSpot): string => {
  const block = sourceBlocks(definitionText)[0];
  if (!block) throw new Error("Not a footnote definition");
  return applyTextChanges(definitionText, relocateChanges(block, spot));
};

// ---- Labels -----------------------------------------------------------------------

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** The next label of a kind (`s`, `n`, `a`…): one past the highest in the file. Existing labels are never renamed. */
export const nextLabel = (text: string, prefix: string): string => {
  let max = 0;
  for (const m of text.matchAll(new RegExp(`\\[\\^${escape(prefix)}(\\d+)\\]`, "g"))) max = Math.max(max, Number(m[1]));
  return `${prefix}${max + 1}`;
};

// ---- Planning a fix ---------------------------------------------------------------

export interface FixPlan {
  /** Sorted, non-overlapping changes to the file's text. */
  readonly changes: ReadonlyArray<TextChange>;
  /** The definition lines a fix takes out, as they are now. */
  readonly removed: ReadonlyArray<string>;
  /** The definition lines it writes, wrapped in analyst markers as the file on disk will have them. */
  readonly added: ReadonlyArray<string>;
  /** The footnote itself changes (none of its markers still verifies where it points): no marker moves. */
  readonly inPlace: boolean;
  /** When markers move: the label they move to (new, or an identical source already in the file). */
  readonly newLabel?: string;
}

const wrapped = (lines: ReadonlyArray<string>, date: string) => [`<!-- analyst ${date} -->`, ...lines, "<!-- /analyst -->"];
const linesIn = (text: string) => text.split(/\r?\n/);

/**
 * What Use this spot writes into a file (a note, or a calc file), by workspace#54
 * rule 3: markers that still verify where the footnote points stay on it. When
 * none does (every marker fails there), the footnote itself changes, and every
 * marker follows: one the spot doesn't show stays flagged, and is fixed next.
 * Else the moving markers swap to a new footnote: the old one, at the spot.
 */
export const planFix = (input: {
  readonly text: string;
  readonly label: string;
  /**
   * Where every marker of the footnote starts, when not every `[^label]` in
   * the file is one: a calc file's are its input rows' source cells
   * (`inputMarkers`), and a Thesis draft's are also the labels in its fields' `cites`. Default: each `[^label]` outside definitions and code.
   */
  readonly markers?: ReadonlyArray<number>;
  /**
   * Where each marker `[^label]` that fails where the footnote points starts:
   * a note's marker `at`, or in a calc file an input row's source cell. A marker
   * not named may still verify there.
   */
  readonly failing: ReadonlyArray<number>;
  /** The failing markers the spot shows: they move to a new footnote when the footnote doesn't change itself. */
  readonly moving: ReadonlyArray<number>;
  readonly spot: FoundSpot;
  /** The day the analyst markers carry (`YYYY-MM-DD`). */
  readonly date: string;
}): FixPlan => {
  const { text, label, spot, date } = input;
  const blocks = sourceBlocks(text);
  const block = blocks.find((b) => b.label === label);
  if (!block) throw new Error(`No footnote [^${label}] in the file`);
  const mark = `[^${label}]`;
  const markers = input.markers ?? markersOf(text, mark, blocks);
  for (const at of input.failing) if (!markers.includes(at)) throw new Error(`No marker ${mark} at ${at}`);
  for (const at of input.moving) if (!input.failing.includes(at)) throw new Error(`The marker ${mark} at ${at} doesn't fail where it points`);
  if (input.moving.length === 0 && markers.length > 0) throw new Error(`No marker ${mark} moves`);
  const relocation = relocateChanges(block, spot);
  const before = text.slice(block.from, block.to);
  const after = applyTextChanges(before, relocation.map((c) => ({ ...c, from: c.from - block.from, to: c.to - block.from })));
  if (markers.every((at) => input.failing.includes(at)))
    return { changes: relocation, removed: linesIn(before), added: wrapped(linesIn(after), date), inPlace: true };

  const fixed = sourceBlocks(after)[0]!.fields;
  const same = blocks.find((b) => b.label !== label && sameFields(b.fields, fixed));
  // A provider source: the next `s` label (#54 rule 13), whatever the old one is called.
  const newLabel = same?.label ?? nextLabel(text, "s");
  const swaps = [...new Set(input.moving)].map((at) => swapAt(text, at, label, newLabel));
  if (same) return { changes: swaps.sort((a, b) => a.from - b.from), removed: [], added: [], inPlace: false, newLabel };
  const line = `[^${newLabel}]:${after.slice(mark.length + 1)}`;
  // On the line after the old footnote, so the new line alone is the analyst's (and wrapped on disk).
  const eol = lineBreakOf(text);
  const next = text.indexOf("\n", block.to);
  const add = next < 0 ? { from: text.length, to: text.length, insert: `${eol}${line}` } : { from: next + 1, to: next + 1, insert: `${line}${eol}` };
  const changes = [...swaps, add].sort((a, b) => a.from - b.from);
  return { changes, removed: [], added: wrapped(linesIn(line), date), inPlace: false, newLabel };
};

/** The label a picked source takes in a file: `reused` when an identical source is already there. */
export interface PickedLabel {
  readonly label: string;
  readonly reused: boolean;
}

/**
 * What a pick from the cite picker writes into a file (a note, or a calc
 * file), by workspace#54 rules 3 and 13: the moving markers (the failing ones
 * the picked source shows) go to its label, an identical source's when the
 * file has one. When every marker moves, the old footnote goes: changed in
 * place when the picked source keeps its label's kind, else replaced by the
 * new footnote's line (or by none, onto an identical source).
 */
export const planPick = (input: {
  readonly text: string;
  readonly label: string;
  /** As `planFix`: where every marker of the footnote starts, when not every `[^label]` is one. */
  readonly markers?: ReadonlyArray<number>;
  /** Where each marker that moves to the picked source starts. */
  readonly moving: ReadonlyArray<number>;
  /** The picked source's body, `key=value; …`. */
  readonly body: string;
  /** Its label in the file (`labelFor`). */
  readonly to: PickedLabel;
  /** Whether the old label names the picked source's kind (`s` for a provider…): it may be changed in place. */
  readonly keepsLabel: boolean;
  readonly date: string;
}): FixPlan => {
  const { text, label, body, to, date } = input;
  const blocks = sourceBlocks(text);
  const block = blocks.find((b) => b.label === label);
  if (!block) throw new Error(`No footnote [^${label}] in the file`);
  if (to.label === label) throw new Error(`[^${label}] is already that source`);
  const mark = `[^${label}]`;
  const markers = input.markers ?? markersOf(text, mark, blocks);
  for (const at of input.moving) if (!markers.includes(at)) throw new Error(`No marker ${mark} at ${at}`);
  if (input.moving.length === 0 && markers.length > 0) throw new Error(`No marker ${mark} moves`);
  const before = text.slice(block.from, block.to);
  const all = markers.every((at) => input.moving.includes(at));
  if (all && !to.reused && input.keepsLabel) {
    const line = `${mark}: ${body}`;
    return { changes: [{ from: block.from, to: block.to, insert: line }], removed: linesIn(before), added: wrapped(linesIn(line), date), inPlace: true };
  }
  const swaps = [...new Set(input.moving)].map((at) => swapAt(text, at, label, to.label));
  const line = `[^${to.label}]: ${body}`;
  const eol = lineBreakOf(text);
  const next = text.indexOf("\n", block.to);
  let put: TextChange | undefined;
  if (all) {
    // No marker is left on the old footnote: its line goes, for the new one or, onto an identical source, for nothing.
    put = to.reused ? { from: block.from, to: next < 0 ? text.length : next + 1, insert: "" } : { from: block.from, to: block.to, insert: line };
  } else if (!to.reused) {
    // On the line after the old footnote, as Use this spot puts its new line.
    put = next < 0 ? { from: text.length, to: text.length, insert: `${eol}${line}` } : { from: next + 1, to: next + 1, insert: `${line}${eol}` };
  }
  const changes = [...swaps, ...(put ? [put] : [])].sort((a, b) => a.from - b.from);
  return {
    changes,
    removed: all ? linesIn(before) : [],
    added: to.reused ? [] : wrapped(linesIn(line), date),
    inPlace: false,
    newLabel: to.label,
  };
};

/** A marker sent to another footnote: `[^label]` in the text, or only the label in a Thesis field's `cites`. */
const swapAt = (text: string, at: number, label: string, to: string): TextChange =>
  text.startsWith(`[^${label}]`, at) ? { from: at, to: at + label.length + 3, insert: `[^${to}]` } : { from: at, to: at + label.length, insert: to };

/** The same source: the same keys with the same values, in the same order. */
export const sameFields = (a: ReadonlyArray<SourceField>, b: ReadonlyArray<SourceField>) =>
  a.length === b.length && a.every((f, i) => f.key === b[i]!.key && f.value === b[i]!.value);

/** Where each marker `[^label]` starts, outside footnote definitions and code (as the check reads them). */
const markersOf = (text: string, mark: string, blocks: ReadonlyArray<SourceBlock>) => {
  const inCode = codeAt(text);
  const out: Array<number> = [];
  for (let at = text.indexOf(mark); at >= 0; at = text.indexOf(mark, at + 1))
    if (!blocks.some((b) => b.from <= at && at < b.to) && !inCode(at)) out.push(at);
  return out;
};

/** Where `[^label]` starts in the source cell of each of these input rows of a calc file (FORMAT.md §5). */
export const inputMarkers = (calcText: string, label: string, inputs: ReadonlyArray<string>): Array<number> => {
  const mark = `[^${label}]`;
  const wanted = new Set(inputs);
  const out: Array<number> = [];
  for (const row of calcRows(calcText)) {
    const span = row.spans[5];
    if (row.kind !== "input" || !wanted.has(row.id) || span === undefined) continue;
    const cell = calcText.slice(span[0], span[1]);
    for (let i = cell.indexOf(mark); i >= 0; i = cell.indexOf(mark, i + 1)) out.push(span[0] + i);
  }
  return out;
};

// ---- Reach of a calc file's fix ----------------------------------------------------

export interface Reach {
  /** The calcs resting on the moving inputs, directly or through other calcs, in file order. */
  readonly calcs: ReadonlyArray<{ readonly id: string; readonly what: string }>;
  /** Per note, how many of its marks cite one of those calcs. */
  readonly notes: ReadonlyArray<{ readonly path: string; readonly marks: number }>;
}

/** What a fix of a calc file's footnote changes: the calcs on its moving inputs, and the notes' marks citing them. */
export const reachOf = (input: {
  readonly calcPath: string;
  readonly calcText: string;
  readonly inputs: ReadonlyArray<string>;
  /** `calcPath`: how that note's citations name the calc file, when not by `calcPath`. */
  readonly notes: ReadonlyArray<{ readonly path: string; readonly text: string; readonly calcPath?: string }>;
}): Reach => {
  const rows = calcRows(input.calcText);
  const hit = restingOn(rows, input.inputs);
  const calcs = rows.filter((row) => row.kind === "calc" && hit.has(row.id)).map((row) => ({ id: row.id, what: row.cells[1] ?? "" }));
  const changed = (path: string) => new Set(calcs.map((c) => `${path}#${c.id}`));
  const notes = [];
  for (const note of input.notes) {
    const blocks = sourceBlocks(note.text);
    const refs = changed(note.calcPath ?? input.calcPath);
    let marks = 0;
    for (const block of blocks) {
      const calc = calcRefOf((key) => block.fields.find((f) => f.key === key)?.value);
      if (calc !== undefined && refs.has(calc)) marks += markersOf(note.text, `[^${block.label}]`, blocks).length;
    }
    if (marks > 0) notes.push({ path: note.path, marks });
  }
  return { calcs, notes };
};
