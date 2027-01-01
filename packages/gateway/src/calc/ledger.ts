// The Dossier's calculation ledger: every calc file in
// `<research folder>/dossiers/<D>/calcs/`. This module evaluates the whole
// ledger (inputs, calcs, and inputs that cite calcs in other files), adds or
// replaces calcs, changes inputs, and recomputes everything that depends on a
// change. Files are the source of truth, so an analyst's hand edit to an input
// is picked up by the next recalc.
import { randomBytes } from "node:crypto";
import { mkdir, readdir, readFile, realpath, rename, writeFile } from "node:fs/promises";
import { join, resolve, sep } from "node:path";
import { CalcFile, type Row } from "./calcfile.ts";
import { footnoteFromSource, validateCitation, type CitationKind } from "./citation.ts";
import { CalcError, DECIMAL, Dec, FUNCTIONS, display, evaluate, finite, parse, parseWritten, plain, references, renameReferences, tokenize, type Quantity } from "./engine.ts";
import { UnitError, dimEquals, dimLabel, formatUnitLabel, isPure, labelScaleOk, parseUnitLabel, unitOfInput, type UnitSpec } from "./units.ts";
import type { Json } from "../protocol.ts";

export const DOSSIER_ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
export const FILE_NAME = /^\d{4}-\d{2}-\d{2}-[a-z0-9]+(?:-[a-z0-9]+)*$/;
const INPUT_ID = /^i\d+[a-z]?$/;
const CALC_ID = /^c\d+[a-z]?$/;
const ROW_ID = /^[ic]\d+[a-z]?$/;
const NAME = /^[A-Za-z_][A-Za-z0-9_]*$/;
const MARKER = /\[\^([A-Za-z0-9][A-Za-z0-9_-]*)\]/g;

export class LedgerError extends Error {}

/** A change that wrote some of its files before writing another failed. */
export class PartialWriteError extends Error {
  readonly written: string[];
  readonly failed: string;
  constructor(written: string[], failed: string, cause: Error) {
    super(`writing ${failed} failed: ${cause.message}`);
    this.written = written;
    this.failed = failed;
  }
}

/** One input to a calc, as the agent passes it. */
export type InputArg = {
  value?: string | number;
  unit?: string;
  currency?: string;
  scale?: number;
  unit_label?: string;
  fx?: { base: string; quote: string };
  label?: string;
  /** A date or label, or the protocol Period of a fact ({label, end, …}). */
  period?: string | Json;
  concept?: string;
  tool?: string;
  /** A protocol source block (copied from a tool result), {calc}, {citation} or {assumption}. */
  source: Json;
};

export type CalcArgs = {
  dossier: string;
  file?: string;
  id?: string;
  what?: string;
  formula: string;
  inputs?: Record<string, InputArg>;
  unit?: string;
  decimals?: number;
};

export type CalcBatchItem = {
  id?: string;
  name?: string;
  what?: string;
  formula: string;
  inputs?: Record<string, InputArg>;
  unit?: string;
  decimals?: number;
};

export type CalcBatchArgs = {
  dossier: string;
  file?: string;
  sources?: Record<string, Json>;
  inputs?: Record<string, InputArg>;
  calcs: CalcBatchItem[];
};

export type RecalcArgs = {
  dossier: string;
  file?: string;
  set?: Record<string, Omit<InputArg, "source" | "label"> & { source?: Json; label?: string }>;
};

/** `exact` when a result moved by less than it shows, `unit` when its label changed. */
export type Change = { file: string; id: string; field: "result" | "value" | "exact" | "unit"; from: string; to: string };
export type Mismatch = { file: string; id: string; written: string; computed: string; note: string };
export type RowError = { file: string; id: string; error: string };

type Evaluated = { ok: true; q: Quantity; spec: UnitSpec } | { ok: false; error: string; code: string };

const relPath = (name: string) => `calcs/${name}.md`;
const key = (file: string, id: string) => `${file}#${id}`;
/** "calcs/<file>.md#<id>" for a results key. */
const keyPath = (k: string) => `${relPath(k.slice(0, k.lastIndexOf("#")))}${k.slice(k.lastIndexOf("#"))}`;

/** The file a change is made to, then the others: the order they are written in. */
const ownFirst = (files: Map<string, CalcFile>, own: CalcFile): CalcFile[] => [own, ...[...files.values()].filter((f) => f !== own)];

/** Whether two cells show one number, whatever its format ("137,040", "137040.0"). */
function sameNumber(a: string, b: string): boolean {
  if (a === b) return true;
  const [x, y] = [parseWritten(a), parseWritten(b)];
  return x !== null && y !== null && x.eq(y);
}

/** Whether a unit label means this unit, whatever its notes. */
function sameUnit(label: string, spec: UnitSpec): boolean {
  try {
    const { dim, scale } = parseUnitLabel(label);
    return scale === spec.scale && dimEquals(dim, spec.dim);
  } catch {
    return false;
  }
}

/** Whether a row gives the same quantity as before, on the same footing. */
function sameResult(a: Evaluated | undefined, b: Evaluated | undefined): boolean {
  if (!a?.ok || !b?.ok) return a?.ok === b?.ok;
  return a.q.v.eq(b.q.v) && dimEquals(a.q.dim, b.q.dim) && a.q.estimate === b.q.estimate;
}

/** Rows that fail in `after` but did not fail in `before` (other than `except`). */
function newFailures(before: Map<string, Evaluated>, after: Map<string, Evaluated>, except?: string): { key: string; error: string }[] {
  const out: { key: string; error: string }[] = [];
  for (const [k, r] of after) if (!r.ok && k !== except && before.get(k)?.ok !== false) out.push({ key: k, error: r.error });
  return out;
}

function refuseBreaking(change: string, broken: { key: string; error: string }[]): void {
  if (!broken.length) return;
  const rows = broken.map((b) => keyPath(b.key)).join(", ");
  throw new LedgerError(`${change} would break ${rows} (${keyPath(broken[0]!.key)}: ${broken[0]!.error}); nothing was written`);
}

/**
 * Whether a calc's `what` is the default written from its formula: the same
 * formula up to the names used (the agent's input names vs. row ids).
 */
function isDefaultWhat(what: string | undefined, formula: string | undefined): boolean {
  if (what === undefined || what === "" || what === formula) return true;
  if (formula === undefined) return false;
  try {
    const a = tokenize(what);
    const b = tokenize(formula);
    if (a.length !== b.length) return false;
    const names = new Map<string, string>();
    const ids = new Map<string, string>();
    return a.every((t, i) => {
      const u = b[i]!;
      if (t.kind !== u.kind) return false;
      if (t.kind !== "name" || (FUNCTIONS as readonly string[]).includes(t.text) || (FUNCTIONS as readonly string[]).includes(u.text)) return t.text === u.text;
      if ((names.get(t.text) ?? u.text) !== u.text || (ids.get(u.text) ?? t.text) !== t.text) return false;
      names.set(t.text, u.text);
      ids.set(u.text, t.text);
      return true;
    });
  } catch {
    return false;
  }
}

function decimalsOf(text: string | undefined): number | null {
  if (!text) return null;
  const m = /\.(\d+)/.exec(text.replace(/[,%\s]/g, ""));
  return parseWritten(text) ? (m ? m[1]!.length : 0) : null;
}

/** "c3", "calcs/2026-11-21-x.md#c3" or "2026-11-21-x#c3" -> {file?, id}. */
export function parseCalcRef(ref: string): { file?: string; id: string } | null {
  if (ROW_ID.test(ref)) return { id: ref };
  const m = /^(?:calcs\/)?([^#/\\]+?)(?:\.md)?#([ic]\d+[a-z]?)$/.exec(ref);
  if (!m || !FILE_NAME.test(m[1]!)) return null;
  return { file: m[1]!, id: m[2]! };
}

export class Ledger {
  readonly root: string;
  #now: () => Date;
  #locks = new Map<string, Promise<unknown>>();

  constructor(researchFolder: string, opts: { now?: () => Date } = {}) {
    this.root = resolve(researchFolder);
    this.#now = opts.now ?? (() => new Date());
  }

  calcsDir(dossier: string): string {
    if (!DOSSIER_ID.test(dossier)) throw new LedgerError(`dossier "${dossier}" is not a Dossier id (letters, digits, ".", "_", "-")`);
    const dir = resolve(this.root, "dossiers", dossier, "calcs");
    if (!dir.startsWith(this.root + sep)) throw new LedgerError("dossier path escapes the research folder");
    return dir;
  }

  /** The calcs directory, after checking that no symlink takes the Dossier outside the research folder. */
  async #realCalcsDir(dossier: string): Promise<string> {
    const dir = this.calcsDir(dossier);
    let root = this.root;
    try {
      root = await realpath(this.root);
    } catch {
      /* not there yet: nothing inside it can be a symlink either */
    }
    for (const p of [resolve(this.root, "dossiers"), resolve(this.root, "dossiers", dossier), dir]) {
      let real: string;
      try {
        real = await realpath(p);
      } catch (e) {
        if ((e as NodeJS.ErrnoException).code === "ENOENT") break;
        throw e;
      }
      if (!real.startsWith(root + sep)) throw new LedgerError("dossier path escapes the research folder");
    }
    return dir;
  }

  /**
   * The lock key of a Dossier's ledger: its calcs directory, lower-cased, since
   * a case-insensitive filesystem maps MICB and micb to one folder.
   */
  lockKey(dossier: string): string {
    return this.calcsDir(dossier).toLowerCase();
  }

  /** Runs `fn` with the Dossier's ledger locked (calls on one Dossier never interleave). */
  async #locked<T>(dossier: string, fn: () => Promise<T>): Promise<T> {
    const lock = this.lockKey(dossier);
    const prev = this.#locks.get(lock) ?? Promise.resolve();
    const run = prev.then(fn, fn);
    this.#locks.set(lock, run.catch(() => {}));
    return run;
  }

  async load(dossier: string): Promise<Map<string, CalcFile>> {
    const dir = await this.#realCalcsDir(dossier);
    const files = new Map<string, CalcFile>();
    let names: string[] = [];
    try {
      names = (await readdir(dir)).filter((n) => n.endsWith(".md"));
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== "ENOENT") throw e;
    }
    for (const n of names.sort()) {
      const name = n.slice(0, -3);
      files.set(name, new CalcFile(name, await readFile(join(dir, n), "utf8")));
    }
    return files;
  }

  async #write(dossier: string, file: CalcFile): Promise<void> {
    const dir = await this.#realCalcsDir(dossier);
    await mkdir(dir, { recursive: true });
    // Again now that every directory exists: one may have been swapped for a symlink.
    await this.#realCalcsDir(dossier);
    const target = join(dir, `${file.name}.md`);
    const tmp = `${target}.tmp-${process.pid}-${randomBytes(4).toString("hex")}`;
    await writeFile(tmp, file.render(), "utf8");
    await rename(tmp, target);
  }

  /** Writes files in order; when one fails after others were written, says which were. */
  async #writeAll(dossier: string, files: CalcFile[]): Promise<void> {
    const written: string[] = [];
    for (const file of files.filter((f) => f.changed)) {
      try {
        await this.#write(dossier, file);
      } catch (e) {
        if (!written.length) throw e;
        throw new PartialWriteError(written, relPath(file.name), e as Error);
      }
      written.push(relPath(file.name));
    }
  }

  // --- evaluation ----------------------------------------------------------------

  /** Evaluates every row of every calc file in the Dossier. */
  evaluateAll(files: Map<string, CalcFile>): Map<string, Evaluated> {
    const results = new Map<string, Evaluated>();
    const visiting = new Set<string>();

    const fail = (code: string, error: string): Evaluated => ({ ok: false, code, error });

    const evalRow = (fileName: string, id: string): Evaluated => {
      const k = key(fileName, id);
      const done = results.get(k);
      if (done) return done;
      if (visiting.has(k)) return fail("cycle", `circular reference through ${id}`);
      const file = files.get(fileName);
      const found = file?.row(id);
      if (!file || !found) return fail("unknown_name", `${relPath(fileName)} has no row ${id}`);
      visiting.add(k);
      let r: Evaluated;
      try {
        r = found.table === "inputs" ? evalInput(file, found.row) : evalCalc(file, found.row);
      } catch (e) {
        r = fail(e instanceof CalcError ? e.code : "invalid", (e as Error).message);
      }
      visiting.delete(k);
      results.set(k, r);
      return r;
    };

    const evalInput = (file: CalcFile, row: Row): Evaluated => {
      const target = calcCitation(file, row);
      if (target) {
        const dep = evalRow(target.file ?? file.name, target.id);
        if (!dep.ok) return fail("dependency", `cites ${relPath(target.file ?? file.name)}#${target.id}, which failed: ${dep.error}`);
        return dep;
      }
      const spec = parseUnitLabel(row.get("unit") ?? "");
      const written = parseWritten(row.get("value") ?? "");
      if (!written) return fail("invalid", `value "${row.get("value") ?? ""}" is not a number`);
      if (/%\s*$/.test(row.get("value") ?? "") && !(isPure(spec.dim) && spec.scale === -2)) {
        return fail("unit_mismatch", `value has a % sign but the unit is "${row.get("unit")}"`);
      }
      const estimate = /^assumption\b/i.test(row.get("source") ?? "") || spec.notes.includes("estimate");
      return { ok: true, q: { v: finite(written.times(new Dec(10).pow(spec.scale)), `value ${brief(row.get("value") ?? "")} ${row.get("unit") ?? ""}`.trim()), dim: spec.dim, estimate }, spec };
    };

    const evalCalc = (file: CalcFile, row: Row): Evaluated => {
      const formula = row.get("formula") ?? "";
      const ast = parse(formula);
      for (const name of references(ast)) {
        if (!ROW_ID.test(name)) throw new CalcError("unknown_name", `formula uses "${name}"; a ledger formula refers to rows by id (i3, c1)`);
      }
      const q = evaluate(ast, (name) => {
        const dep = evalRow(file.name, name);
        if (!dep.ok) throw new CalcError(dep.code === "unknown_name" ? "unknown_name" : "math", dep.code === "unknown_name" ? dep.error : `${name} failed: ${dep.error}`);
        return dep.q;
      });
      const label = row.get("unit") ?? "";
      const spec = label ? parseUnitLabel(label) : { dim: q.dim, scale: 0, notes: [] };
      if (!dimEquals(spec.dim, q.dim)) {
        throw new CalcError("unit_mismatch", `formula gives ${dimLabel(q.dim)}, but the unit says "${label}"`);
      }
      return { ok: true, q, spec };
    };

    for (const [name, file] of files) {
      for (const row of [...file.inputs.rows, ...file.calcs.rows]) {
        const id = row.get("id") ?? "";
        if (ROW_ID.test(id)) evalRow(name, id);
      }
    }
    return results;
  }

  /**
   * Evaluates the ledger and sets the rows that no longer say what it gives.
   * Only rows the gateway computed (non-empty `exact`) and inputs citing a calc
   * are set; hand-written rows are left alone and reported when their written
   * result disagrees with the formula.
   *
   * A row is set only when its number, or whether it rests on an assumption,
   * changed. Otherwise it stays as written: an analyst's "(estimate)" or other
   * number format isn't the gateway's to correct. `before` is the ledger before
   * this change. `own` is set when the change is to one file's calcs: another
   * file's rows are then set only when that change reached them.
   */
  #apply(
    files: Map<string, CalcFile>,
    before: Map<string, Evaluated>,
    own?: { file: string; ids: ReadonlySet<string> },
  ): { results: Map<string, Evaluated>; changes: Change[]; mismatches: Mismatch[]; errors: RowError[] } {
    const results = this.evaluateAll(files);
    const changes: Change[] = [];
    const mismatches: Mismatch[] = [];
    const errors: RowError[] = [];
    const reached = (name: string, id: string) => own === undefined || name === own.file || !sameResult(before.get(key(name, id)), results.get(key(name, id)));
    const set = (name: string, row: Row, id: string, field: Change["field"], to: string, report = true) => {
      const from = row.get(field) ?? "";
      if (from === to) return;
      row.set(field, to);
      if (report) changes.push({ file: relPath(name), id, field, from, to });
    };
    // Calcs first, then inputs that show another calc's (now updated) result.
    for (const [name, file] of files) {
      for (const row of file.calcs.rows) {
        const id = row.get("id") ?? "";
        const r = results.get(key(name, id));
        if (!r) continue;
        if (!r.ok) {
          errors.push({ file: relPath(name), id, error: r.error });
          continue;
        }
        const shown = finite(r.q.v.div(new Dec(10).pow(r.spec.scale)), `${relPath(name)}#${id} in ${row.get("unit") ?? "its unit"}`);
        const isOwn = own?.file === name && own.ids.has(id);
        const isManaged = isOwn || (row.get("exact") ?? "") !== "";
        const result = display(shown, decimalsOf(row.get("result")) ?? 2);
        if (!isManaged) {
          if (!sameNumber(row.get("result") ?? "", result)) {
            mismatches.push({
              file: relPath(name),
              id,
              written: row.get("result") ?? "",
              computed: `${result} ${formatUnitLabel({ ...r.spec, notes: [] })}`,
              note: "hand-written row: left unchanged; check the formula, the units, or scale factors written into it",
            });
          }
          continue;
        }
        const was = before.get(key(name, id));
        const noLonger = !isOwn && was?.ok === true && was.q.estimate && !r.q.estimate;
        const labelled = r.spec.notes.includes("estimate");
        const estimate = r.q.estimate || (labelled && !noLonger);
        const unit =
          isOwn || estimate !== labelled
            ? formatUnitLabel({ ...r.spec, notes: [...r.spec.notes.filter((n) => n !== "estimate"), ...(estimate ? ["estimate"] : [])] })
            : (row.get("unit") ?? "");
        const exact = plain(shown);
        if (isOwn) {
          row.set("result", result);
          row.set("exact", exact);
          row.set("unit", unit);
          continue;
        }
        if (!reached(name, id)) continue;
        const moved = !sameNumber(row.get("result") ?? "", result);
        if (moved) set(name, row, id, "result", result);
        if (!sameNumber(row.get("exact") ?? "", exact)) set(name, row, id, "exact", exact, !moved);
        set(name, row, id, "unit", unit);
      }
    }
    for (const [name, file] of files) {
      for (const row of file.inputs.rows) {
        const id = row.get("id") ?? "";
        const r = results.get(key(name, id));
        if (!r) continue;
        if (!r.ok) {
          errors.push({ file: relPath(name), id, error: r.error });
          continue;
        }
        const target = calcCitation(file, row);
        if (!target) continue;
        // An input citing another calc shows that calc's current result, from
        // this pass's results: the cited row's text may not be updated yet
        // (an input citing an input in a file read later).
        const end = citedOrigin(files, target.file ?? name, target.id);
        if (!end) continue;
        const endUnit = end.row.get("unit") ?? "";
        const relabelled = (end.file.written(end.row, "unit") ?? endUnit) !== endUnit;
        if (!relabelled && !reached(name, id)) continue;
        const decimals = end.table === "calcs" ? (decimalsOf(end.row.get("result")) ?? 2) : (decimalsOf(end.row.get("value")) ?? 0);
        const value = display(finite(r.q.v.div(new Dec(10).pow(r.spec.scale)), `${relPath(name)}#${id} in ${endUnit || "its unit"}`), decimals);
        if (!sameNumber(row.get("value") ?? "", value)) set(name, row, id, "value", value);
        if (relabelled || !sameUnit(row.get("unit") ?? "", r.spec)) set(name, row, id, "unit", endUnit);
      }
    }
    return { results, changes, mismatches, errors };
  }

  // --- calc ------------------------------------------------------------------------

  async calc(args: CalcArgs): Promise<Json> {
    return this.#locked(args.dossier, async () => {
      const files = await this.load(args.dossier);
      const fileName = normaliseFileName(args.file) ?? `${this.#now().toISOString().slice(0, 10)}-calcs`;
      let file = files.get(fileName);
      const created = !file;
      if (!file) {
        file = CalcFile.create(fileName, { company: args.dossier, note: `notes/${fileName}.md`, research_cutoff: fileName.slice(0, 10) });
        files.set(fileName, file);
      }
      if (args.id !== undefined && !CALC_ID.test(args.id)) throw new LedgerError(`id "${args.id}" is not a calc id (c1, c2, c14a)`);
      const existing = args.id ? file.row(args.id) : null;
      if (existing?.table === "inputs") throw new LedgerError(`${args.id} is an input row`);
      const id = args.id ?? file.nextId("c");
      const decimals = args.decimals ?? 2;

      // Inputs: same-file calc references become aliases; everything else a row.
      const before = this.evaluateAll(files);
      const alias = new Map<string, string>();
      const inputsOut: Json[] = [];
      this.#resolveInputs(files, file, fileName, args.inputs, before, alias, inputsOut, { selfId: id });

      // The formula, written with row ids.
      parse(args.formula);
      const formula = renameReferences(args.formula, (n) => {
        const mapped = alias.get(n);
        if (mapped) return mapped;
        if (ROW_ID.test(n) && file!.row(n)) return n;
        throw new CalcError("unknown_name", `formula uses "${n}", which is neither an input nor a row of ${relPath(fileName)}`);
      });

      // Unit: as asked, or the result's own unit at the scale of its inputs.
      let unit = args.unit;
      if (unit !== undefined) {
        const spec = parseUnitLabel(unit);
        if (!labelScaleOk(spec)) throw new LedgerError(`unit "${unit}" has a scale that cannot be written`);
      }
      const row: Row = existing?.row ?? new Map();
      const previous = new Map(row);
      row.set("id", id);
      // A `what` that was only the old formula follows the new formula.
      const keepWhat = existing && !isDefaultWhat(previous.get("what"), previous.get("formula"));
      row.set("what", args.what ?? (keepWhat ? previous.get("what") : undefined) ?? args.formula);
      row.set("formula", formula);
      row.set("unit", unit ?? "");
      row.set("result", display(new Dec(0), decimals));
      row.set("exact", "");
      if (!existing) file.calcs.rows.push(row);

      if (unit === undefined) {
        const probe = this.evaluateAll(files).get(key(fileName, id));
        if (probe && !probe.ok) throw new CalcError(probe.code as CalcError["code"], probe.error);
        if (probe?.ok) row.set("unit", defaultUnit(file, formula, probe.q, this.evaluateAll(files)));
      }

      const applied = this.#apply(files, before, { file: fileName, ids: new Set([id]) });
      const mine = applied.results.get(key(fileName, id));
      if (!mine || !mine.ok) {
        const err = mine && !mine.ok ? mine : { code: "invalid", error: "calc was not evaluated" };
        throw new CalcError((["invalid_formula", "unit_mismatch", "math", "unknown_name"].includes(err.code) ? err.code : "math") as CalcError["code"], err.error);
      }
      // A replacement must not leave a dependent failing that worked before.
      refuseBreaking(existing ? `replacing ${id}` : `adding ${id}`, newFailures(before, applied.results, key(fileName, id)));
      // Recompute values: the row just written is not a "change" of a dependent.
      const recomputed = applied.changes.filter((c) => !(c.file === relPath(fileName) && c.id === id));
      await this.#writeAll(args.dossier, ownFirst(files, file));
      const what = row.get("what")!;
      const cite = `calc=${relPath(fileName)}#${id}; title=${quote(what)}`;
      return {
        dossier: args.dossier,
        file: relPath(fileName),
        created_file: created,
        id,
        replaced: !!existing,
        what,
        formula,
        result: { value: row.get("exact"), display: row.get("result"), unit: row.get("unit"), estimate: mine.q.estimate },
        inputs: inputsOut,
        cite,
        recomputed,
        ...(applied.mismatches.length ? { mismatches: applied.mismatches } : {}),
      };
    });
  }

  // --- calc_batch ------------------------------------------------------------------

  async calcBatch(args: CalcBatchArgs): Promise<Json> {
    return this.#locked(args.dossier, async () => {
      if (!Array.isArray(args.calcs) || args.calcs.length === 0) {
        throw new LedgerError("calcs must contain at least one calculation");
      }
      const files = await this.load(args.dossier);
      const fileName = normaliseFileName(args.file) ?? `${this.#now().toISOString().slice(0, 10)}-calcs`;
      let file = files.get(fileName);
      const created = !file;
      if (!file) {
        file = CalcFile.create(fileName, { company: args.dossier, note: `notes/${fileName}.md`, research_cutoff: fileName.slice(0, 10) });
        files.set(fileName, file);
      }
      if (args.sources !== undefined) {
        for (const [keyName, src] of Object.entries(args.sources)) {
          if (!src || typeof src !== "object" || Array.isArray(src)) {
            throw new LedgerError(`sources.${keyName} must be an object`);
          }
          if (Object.hasOwn(src, "ref") && (src as Json).ref !== undefined) {
            throw new LedgerError(`sources.${keyName} cannot itself use ref`);
          }
        }
      }

      // Pre-validate item shapes and find which shared inputs are actually referenced
      // so unused shared inputs never leave orphan rows in the Inputs table.
      const usedShared = new Set<string>();
      for (let i = 0; i < args.calcs.length; i++) {
        const item = args.calcs[i];
        if (!item || typeof item !== "object" || Array.isArray(item) || typeof item.formula !== "string" || item.formula.trim() === "") {
          throw new LedgerError(`calc #${i + 1}: must be an object with a non-empty formula string`);
        }
        try {
          const itemInputs = item.inputs ?? {};
          for (const refName of references(parse(item.formula))) {
            if (!Object.hasOwn(itemInputs, refName)) usedShared.add(refName);
          }
        } catch (e) {
          throw prefixBatchError(i, item.name ?? item.id ?? item.what ?? item.formula, e);
        }
      }

      const before = this.evaluateAll(files);
      const sharedAlias = new Map<string, string>();
      const sharedInputsOut: Json[] = [];
      const activeSharedInputs: Record<string, InputArg> = {};
      for (const [name, raw] of Object.entries(args.inputs ?? {})) {
        if (!NAME.test(name) || ROW_ID.test(name) || (FUNCTIONS as readonly string[]).includes(name)) {
          throw new LedgerError(`input name "${name}" must be a plain name (not a row id like i3/c1, not a function name)`);
        }
        if (usedShared.has(name)) activeSharedInputs[name] = raw;
      }
      this.#resolveInputs(files, file, fileName, activeSharedInputs, before, sharedAlias, sharedInputsOut, { sources: args.sources });

      const batchCalcAliases = new Map<string, string>();
      const batchIds = new Set<string>();
      const entries: Array<{ id: string; name?: string; existing: boolean; row: Row; inputsOut: Json[] }> = [];

      for (let i = 0; i < args.calcs.length; i++) {
        const item = args.calcs[i]!;
        const label = item.name ?? item.id ?? item.what ?? item.formula;
        try {
          if (item.id !== undefined && !CALC_ID.test(item.id)) {
            throw new LedgerError(`id "${item.id}" is not a calc id (c1, c2, c14a)`);
          }
          if (item.name !== undefined) {
            if (!NAME.test(item.name) || ROW_ID.test(item.name) || (FUNCTIONS as readonly string[]).includes(item.name)) {
              throw new LedgerError(`calc name "${item.name}" must be a plain name (not a row id like i3/c1, not a function name)`);
            }
            if (batchCalcAliases.has(item.name)) throw new LedgerError(`duplicate calc name "${item.name}" in batch`);
            if (args.inputs && Object.hasOwn(args.inputs, item.name)) throw new LedgerError(`calc name "${item.name}" conflicts with a shared input name`);
          }
          const existing = item.id ? file.row(item.id) : null;
          if (existing?.table === "inputs") throw new LedgerError(`${item.id} is an input row`);
          const id = item.id ?? file.nextId("c");
          if (batchIds.has(id)) throw new LedgerError(`duplicate calc id "${id}" in batch`);
          const decimals = item.decimals ?? 2;

          for (const localName of Object.keys(item.inputs ?? {})) {
            if (batchCalcAliases.has(localName)) {
              throw new LedgerError(`input "${localName}" conflicts with an earlier calc name in this batch`);
            }
          }
          const localAlias = new Map<string, string>([...sharedAlias, ...batchCalcAliases]);
          const inputsOut: Json[] = [];
          this.#resolveInputs(files, file, fileName, item.inputs, before, localAlias, inputsOut, {
            sources: args.sources,
            selfId: id,
            batchAliases: batchCalcAliases,
          });

          parse(item.formula);
          const formula = renameReferences(item.formula, (n) => {
            const mapped = localAlias.get(n);
            if (mapped) return mapped;
            if (ROW_ID.test(n) && file!.row(n)) return n;
            throw new CalcError("unknown_name", `formula uses "${n}", which is neither an input nor a row of ${relPath(fileName)}`);
          });

          const unit = item.unit;
          if (unit !== undefined) {
            const spec = parseUnitLabel(unit);
            if (!labelScaleOk(spec)) throw new LedgerError(`unit "${unit}" has a scale that cannot be written`);
          }

          const row: Row = existing?.row ?? new Map();
          const previous = new Map(row);
          row.set("id", id);
          const keepWhat = existing && !isDefaultWhat(previous.get("what"), previous.get("formula"));
          row.set("what", item.what ?? (keepWhat ? previous.get("what") : undefined) ?? item.formula);
          row.set("formula", formula);
          row.set("unit", unit ?? "");
          row.set("result", display(new Dec(0), decimals));
          row.set("exact", "");
          if (!existing) file.calcs.rows.push(row);

          if (unit === undefined) {
            const probed = this.evaluateAll(files);
            const probe = probed.get(key(fileName, id));
            if (probe && !probe.ok) {
              const code = (["invalid_formula", "unit_mismatch", "math", "unknown_name"].includes(probe.code) ? probe.code : "math") as CalcError["code"];
              throw new CalcError(code, probe.error);
            }
            if (probe?.ok) row.set("unit", defaultUnit(file, formula, probe.q, probed));
          }

          batchIds.add(id);
          if (item.name !== undefined) batchCalcAliases.set(item.name, id);
          entries.push({ id, ...(item.name !== undefined ? { name: item.name } : {}), existing: !!existing, row, inputsOut });
        } catch (e) {
          throw prefixBatchError(i, label, e);
        }
      }

      const applied = this.#apply(files, before, { file: fileName, ids: batchIds });
      for (let i = 0; i < entries.length; i++) {
        const entry = entries[i]!;
        const mine = applied.results.get(key(fileName, entry.id));
        if (!mine || !mine.ok) {
          const err = mine && !mine.ok ? mine : { code: "invalid", error: "calc was not evaluated" };
          const code = (["invalid_formula", "unit_mismatch", "math", "unknown_name"].includes(err.code) ? err.code : "math") as CalcError["code"];
          throw prefixBatchError(i, entry.name ?? entry.id, new CalcError(code, err.error));
        }
      }
      refuseBreaking("this batch", newFailures(before, applied.results));
      const recomputed = applied.changes.filter((c) => !(c.file === relPath(fileName) && batchIds.has(c.id)));
      await this.#writeAll(args.dossier, ownFirst(files, file));

      return {
        dossier: args.dossier,
        file: relPath(fileName),
        created_file: created,
        ...(sharedInputsOut.length ? { inputs: sharedInputsOut } : {}),
        calcs: entries.map(({ id, name, existing, row, inputsOut }) => {
          const what = row.get("what")!;
          const mine = applied.results.get(key(fileName, id))!;
          return {
            id,
            ...(name !== undefined ? { name } : {}),
            replaced: existing,
            what,
            formula: row.get("formula")!,
            result: { value: row.get("exact"), display: row.get("result"), unit: row.get("unit"), estimate: mine.ok ? mine.q.estimate : false },
            ...(inputsOut.length ? { inputs: inputsOut } : {}),
            cite: `calc=${relPath(fileName)}#${id}; title=${quote(what)}`,
          };
        }),
        recomputed,
        ...(applied.mismatches.length ? { mismatches: applied.mismatches } : {}),
      };
    });
  }

  #resolveSource(name: string, input: InputArg, sources?: Record<string, Json>): InputArg {
    const src = input?.source;
    if (!src || typeof src !== "object" || Array.isArray(src) || !Object.hasOwn(src, "ref") || (src as Json).ref === undefined) return input;
    const rawRef = (src as Record<string, unknown>).ref;
    if (typeof rawRef !== "string" || rawRef === "") {
      throw new LedgerError(`input ${name}: source.ref must be a non-empty string`);
    }
    if (!sources || !Object.hasOwn(sources, rawRef)) {
      throw new LedgerError(`input ${name}: source.ref "${rawRef}" is not defined in sources`);
    }
    const base = sources[rawRef];
    if (!base || typeof base !== "object" || Array.isArray(base)) {
      throw new LedgerError(`input ${name}: source.ref "${rawRef}" is not defined in sources`);
    }
    const UNSAFE_KEYS = new Set(["__proto__", "constructor", "prototype"]);
    const copySafe = (obj: Record<string, unknown>): Record<string, unknown> => {
      const out: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(obj)) {
        if (!UNSAFE_KEYS.has(k)) out[k] = v;
      }
      return out;
    };
    const merged = copySafe(base as Record<string, unknown>);
    for (const [k, v] of Object.entries(src as Record<string, unknown>)) {
      if (k === "ref" || UNSAFE_KEYS.has(k)) continue;
      const prev = Object.hasOwn(merged, k) ? merged[k] : undefined;
      if (v && typeof v === "object" && !Array.isArray(v) && prev && typeof prev === "object" && !Array.isArray(prev)) {
        merged[k] = { ...copySafe(prev as Record<string, unknown>), ...copySafe(v as Record<string, unknown>) };
      } else {
        merged[k] = v;
      }
    }
    return { ...input, source: merged };
  }

  #resolveInputs(
    files: Map<string, CalcFile>,
    file: CalcFile,
    fileName: string,
    rawInputs: Record<string, InputArg> | undefined,
    before: Map<string, Evaluated>,
    alias: Map<string, string>,
    inputsOut: Json[],
    opts: { sources?: Record<string, Json>; selfId?: string; batchAliases?: Map<string, string> } = {},
  ): void {
    for (const [name, raw] of Object.entries(rawInputs ?? {})) {
      if (!NAME.test(name) || ROW_ID.test(name) || (FUNCTIONS as readonly string[]).includes(name)) {
        throw new LedgerError(`input name "${name}" must be a plain name (not a row id like i3/c1, not a function name)`);
      }
      const input = this.#resolveSource(name, raw, opts.sources);
      const calcRaw = typeof input?.source?.calc === "string" ? input.source.calc : undefined;
      const aliasedCalc = calcRaw !== undefined ? opts.batchAliases?.get(calcRaw) : undefined;
      const ref = calcRaw !== undefined ? parseCalcRef(aliasedCalc ?? calcRaw) : null;
      if (input?.source?.calc !== undefined && !ref) {
        throw new LedgerError(`input ${name}: source.calc "${input.source.calc}" is not a calc reference (c3 or calcs/<file>.md#c3)`);
      }
      if (ref && (!ref.file || ref.file === fileName)) {
        if (input.value !== undefined) throw new LedgerError(`input ${name} takes its value from ${ref.id}; do not also give a value`);
        if (!file.row(ref.id)) throw new LedgerError(`input ${name}: ${relPath(fileName)} has no row ${ref.id}`);
        if (opts.selfId !== undefined && ref.id === opts.selfId) throw new LedgerError(`input ${name}: ${opts.selfId} cannot refer to itself`);
        alias.set(name, ref.id);
        inputsOut.push({ name, id: ref.id, from: "calc" });
        continue;
      }
      const row = ref ? this.#crossFileInput(files, file, name, input, ref as { file: string; id: string }, before) : this.#sourcedInput(file, name, input);
      const rowId = row.get("id")!;
      alias.set(name, rowId);
      inputsOut.push({ name, id: rowId, value: row.get("value"), unit: row.get("unit"), source: row.get("source") });
    }
  }

  /** An input row from a value and its source (provider block, citation or assumption). */
  #sourcedInput(file: CalcFile, name: string, input: InputArg): Row {
    if (input.value === undefined) throw new LedgerError(`input ${name} needs a value (or source.calc)`);
    const valueText = typeof input.value === "number" ? numberText(`input ${name}`, input.value) : input.value;
    if (typeof valueText !== "string" || !DECIMAL.test(valueText)) {
      throw new LedgerError(`input ${name}: value "${String(input.value)}" must be a plain decimal string such as "1200.5" (no exponent, no grouping)`);
    }
    let spec: UnitSpec;
    try {
      spec = unitOfInput(input);
    } catch (e) {
      throw new LedgerError(`input ${name}: ${(e as UnitError).message}`);
    }
    // Write the number at a scale its unit label can show (exactly).
    let value = finite(new Dec(valueText), `input ${name}: value`);
    let shownScale = spec.scale;
    if (!labelScaleOk(spec)) {
      value = finite(value.times(new Dec(10).pow(spec.scale)), `input ${name}: value at scale ${spec.scale}`);
      shownScale = 0;
    }
    const valueCell = display(value, shownScale === spec.scale ? writtenDecimals(valueText) : Math.max(0, value.decimalPlaces()));
    const unitCell = formatUnitLabel({ ...spec, scale: shownScale });
    const sourceCell = this.#sourceCell(file, name, input);
    const period = periodText(input.period) ?? periodText(input.source?.period) ?? "";
    // The same input with the same source is reused, not repeated.
    const same = file.inputs.rows.find(
      (r) => r.get("value") === valueCell && r.get("unit") === unitCell && r.get("source") === sourceCell && (r.get("period") ?? "") === period,
    );
    if (same) return same;
    const row: Row = new Map([
      ["id", file.nextId("i")],
      ["input", input.label ?? name],
      ["value", valueCell],
      ["unit", unitCell],
      ["period", period],
      ["source", sourceCell],
    ]);
    file.inputs.rows.push(row);
    return row;
  }

  #sourceCell(file: CalcFile, name: string, input: { source?: Json; concept?: string; tool?: string; period?: string | Json }): string {
    const src = input.source;
    if (!src || typeof src !== "object" || Array.isArray(src)) throw new LedgerError(`input ${name} needs a source: a source block from a tool result, {citation}, {assumption} or {calc}`);
    if (typeof src.assumption === "string") {
      if (!src.assumption.trim()) throw new LedgerError(`input ${name}: an assumption needs a reason`);
      return `assumption: ${src.assumption.trim()}`;
    }
    let body: string;
    if (typeof src.citation === "string") {
      if (/[\r\n]/.test(src.citation)) throw new LedgerError(`input ${name}: source.citation must be one line; it contains a line break`);
      body = src.citation.trim().replace(/^\[\^[^\]]+\]:\s*/, "");
    } else if (typeof src.provider === "string") {
      // A fact's period sits next to its source block; the footnote carries it when the block doesn't.
      const period = src.period ?? (input.period && typeof input.period === "object" ? input.period : undefined);
      body = footnoteFromSource(period ? { ...src, period } : src, { concept: input.concept, tool: input.tool });
    }
    else throw new LedgerError(`input ${name}: source must be a source block (with provider), {citation}, {assumption} or {calc}`);
    const { citation, problems } = validateCitation(body);
    if (problems.length || !citation) throw new LedgerError(`input ${name}: source does not make a valid citation: ${problems.join("; ")}`);
    if (citation.kind === "calc") throw new LedgerError(`input ${name}: cite another calc with source.calc, not a calc= citation`);
    const prefix: Record<CitationKind, string> = { provider: "s", note: "n", analyst: "a", calc: "cf" };
    return `[^${file.addFootnote(prefix[citation.kind], body)}]`;
  }

  /** An input row whose value is another calc file's result. */
  #crossFileInput(files: Map<string, CalcFile>, file: CalcFile, name: string, input: InputArg, ref: { file: string; id: string }, evaluated: Map<string, Evaluated>): Row {
    if (input.value !== undefined) throw new LedgerError(`input ${name} takes its value from ${relPath(ref.file)}#${ref.id}; do not also give a value`);
    const target = files.get(ref.file)?.row(ref.id);
    if (!target) throw new LedgerError(`input ${name}: ${relPath(ref.file)} has no row ${ref.id}`);
    const r = evaluated.get(key(ref.file, ref.id));
    if (!r?.ok) throw new LedgerError(`input ${name}: ${relPath(ref.file)}#${ref.id} cannot be evaluated: ${r && !r.ok ? r.error : "unknown"}`);
    const title = target.row.get("what") ?? target.row.get("input") ?? "";
    const body = `calc=${relPath(ref.file)}#${ref.id}${title ? `; title=${quote(title)}` : ""}`;
    const sourceCell = `[^${file.addFootnote("cf", body)}]`;
    const same = file.inputs.rows.find((row) => row.get("source") === sourceCell);
    if (same) return same;
    const row: Row = new Map([
      ["id", file.nextId("i")],
      ["input", input.label ?? title ?? name],
      ["value", (target.row.get("result") ?? target.row.get("value") ?? "").replace(/%\s*$/, "")],
      ["unit", target.row.get("unit") ?? ""],
      ["period", periodText(input.period) ?? target.row.get("period") ?? ""],
      ["source", sourceCell],
    ]);
    file.inputs.rows.push(row);
    return row;
  }

  // --- recalc ----------------------------------------------------------------------

  async recalc(args: RecalcArgs): Promise<Json> {
    return this.#locked(args.dossier, async () => {
      const files = await this.load(args.dossier);
      const before = this.evaluateAll(files);
      const fileName = normaliseFileName(args.file);
      if (args.set && Object.keys(args.set).length) {
        if (!fileName) throw new LedgerError("set needs file: the calc file whose inputs change");
        const file = files.get(fileName);
        if (!file) throw new LedgerError(`${relPath(fileName)} does not exist`);
        for (const [id, change] of Object.entries(args.set)) {
          if (!INPUT_ID.test(id)) throw new LedgerError(`${id} is not an input id (i1, i2…); calcs change through calc`);
          const found = file.row(id);
          if (!found || found.table !== "inputs") throw new LedgerError(`${relPath(fileName)} has no input ${id}`);
          const row = found.row;
          if (calcCitation(file, row)) throw new LedgerError(`${id} takes its value from another calc; change that calc instead`);
          const unitChange = change.unit !== undefined || change.currency !== undefined || change.fx !== undefined || change.unit_label !== undefined;
          const scaleChange = change.scale !== undefined;
          if (change.value !== undefined || unitChange || scaleChange) {
            let text: string;
            if (change.value !== undefined) {
              text = typeof change.value === "number" ? numberText(id, change.value) : change.value;
              if (!DECIMAL.test(text)) throw new LedgerError(`${id}: value "${text}" must be a plain decimal string`);
            } else {
              // A unit or scale change keeps the number as written.
              const current = parseWritten(row.get("value") ?? "");
              if (!current) throw new LedgerError(`${id}: value "${row.get("value") ?? ""}" is not a number; give a value`);
              text = current.toFixed(decimalsOf(row.get("value")) ?? 0);
            }
            let spec: UnitSpec;
            try {
              if (unitChange) spec = unitOfInput(change);
              else {
                const current = parseUnitLabel(row.get("unit") ?? "");
                // A scale alone re-reads the current unit at that scale.
                spec = scaleChange ? unitOfInput({ unit: formatUnitLabel({ ...current, scale: 0 }), scale: change.scale }) : current;
              }
            } catch (e) {
              throw new LedgerError(`${id}: ${(e as Error).message}`);
            }
            let value = finite(new Dec(text), `${id}: value`);
            let decimals = writtenDecimals(text);
            if (!labelScaleOk(spec)) {
              // Written at scale 0, exactly: the decimals move with the scale.
              value = finite(value.times(new Dec(10).pow(spec.scale)), `${id}: value at scale ${spec.scale}`);
              decimals = Math.max(0, decimals - spec.scale);
              spec = { ...spec, scale: 0 };
            }
            row.set("value", display(value, decimals));
            if (unitChange || scaleChange) row.set("unit", formatUnitLabel(spec));
          }
          if (change.period !== undefined) row.set("period", periodText(change.period) ?? "");
          if (change.label !== undefined) row.set("input", change.label);
          if (change.source !== undefined) row.set("source", this.#sourceCell(file, id, change as { source: Json }));
        }
      }
      const applied = this.#apply(files, before);
      if (args.set && Object.keys(args.set).length) refuseBreaking("this change", newFailures(before, applied.results));
      const changedFiles = [...files.values()].filter((f) => f.changed);
      await this.#writeAll(args.dossier, changedFiles);
      return {
        dossier: args.dossier,
        files: [...files.keys()].map(relPath),
        written: changedFiles.map((f) => relPath(f.name)),
        changed: applied.changes,
        mismatches: applied.mismatches,
        errors: applied.errors,
      };
    });
  }
}

/**
 * A JSON-number value as text. A number past the safe integers, or with more
 * than 15 significant digits, may already have lost digits in JSON parsing:
 * it is refused, never silently rounded.
 */
function numberText(where: string, value: number): string {
  const text = String(value);
  const digits = text.toLowerCase().split("e")[0]!.replace(/[-.]/g, "").replace(/^0+/, "").replace(/0+$/, "").length;
  if ((Number.isInteger(value) && !Number.isSafeInteger(value)) || digits > 15) {
    throw new LedgerError(`${where}: value ${text} is a JSON number that may have lost precision; pass it as a decimal string, exactly as reported (e.g. "412.5")`);
  }
  return text;
}

/** Decimals as written ("1.0850" -> 4), so values keep their reported precision. */
function writtenDecimals(text: string): number {
  return text.split(".")[1]?.length ?? 0;
}

function periodText(period: unknown): string | undefined {
  if (typeof period === "string") return period;
  if (period && typeof period === "object") {
    const p = period as Json;
    return typeof p.label === "string" ? p.label : typeof p.end === "string" ? p.end : undefined;
  }
  return undefined;
}

function prefixBatchError(index: number, label: string, err: unknown): unknown {
  const prefix = `calc #${index + 1} (${brief(label)}): `;
  if (err instanceof CalcError) return new CalcError(err.code, `${prefix}${err.message}`);
  if (err instanceof LedgerError) return new LedgerError(`${prefix}${err.message}`);
  if (err instanceof UnitError) return new UnitError(`${prefix}${err.message}`);
  return err;
}

function brief(s: string): string {
  return s.length > 20 ? `${s.slice(0, 20)}…` : s;
}

function quote(s: string): string {
  return `"${s.replace(/[\r\n]+/g, " ").replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;
}

function normaliseFileName(file: string | undefined): string | undefined {
  if (file === undefined) return undefined;
  const name = file.replace(/^calcs\//, "").replace(/\.md$/, "");
  if (!FILE_NAME.test(name)) throw new LedgerError(`file "${file}" must be <YYYY-MM-DD>-<slug> (lower-case letters, digits, hyphens), like the note it belongs to`);
  return name;
}

/** The calc a row's source cites with a calc= footnote, if any. */
function calcCitation(file: CalcFile, row: Row): { file?: string; id: string } | null {
  for (const m of (row.get("source") ?? "").matchAll(MARKER)) {
    const body = file.footnote(m[1]!);
    const calc = body && /^calc=/.test(body) ? validateCitation(body).citation?.fields.get("calc") : undefined;
    if (calc) {
      const ref = parseCalcRef(calc);
      if (ref) return ref.file === file.name ? { id: ref.id } : ref;
    }
  }
  return null;
}

/** The row a cited input ultimately shows: follows inputs citing inputs to a calc or a plain input. */
function citedOrigin(files: Map<string, CalcFile>, fileName: string, id: string, depth = 0): { file: CalcFile; table: "inputs" | "calcs"; row: Row } | null {
  const file = files.get(fileName);
  const found = file?.row(id);
  if (!file || !found) return null;
  const next = found.table === "inputs" ? calcCitation(file, found.row) : null;
  if (next && depth < 64) return citedOrigin(files, next.file ?? fileName, next.id, depth + 1);
  return { file, ...found };
}

/** A result's unit when none is asked for: its dimension, at the scale its same-unit inputs share. */
function defaultUnit(file: CalcFile, formula: string, q: Quantity, results: Map<string, Evaluated>): string {
  if (isPure(q.dim)) return "x";
  const scales = new Set<number>();
  for (const name of references(parse(formula))) {
    const r = results.get(key(file.name, name));
    if (r?.ok && dimEquals(r.spec.dim, q.dim)) scales.add(r.spec.scale);
  }
  const scale = scales.size === 1 ? [...scales][0]! : 0;
  return formatUnitLabel({ dim: q.dim, scale: labelScaleOk({ dim: q.dim, scale, notes: [] }) ? scale : 0, notes: [] });
}
