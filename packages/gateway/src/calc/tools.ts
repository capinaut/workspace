// The calc and recalc workspace tools (founding spec §3.11), as the gateway
// offers them to the agent. They are not protocol tools: they write to the
// research folder, never to a provider.
import type { WorkspaceTool } from "../gateway.ts";
import { errorResult, okResult, protocolError, type Json, type ToolDef } from "../protocol.ts";
import { CalcError } from "./engine.ts";
import { Ledger, LedgerError, PartialWriteError, type CalcArgs, type CalcBatchArgs, type RecalcArgs } from "./ledger.ts";
import { UnitError } from "./units.ts";

const unitFields = {
  unit: {
    type: "string",
    description:
      'Either a protocol Value unit ("currency", "per_share", "shares", "percent", "pure", "count", "other") used with currency/scale, or a written label: "EUR", "EUR m", "EUR per share", "USD per EUR", "shares", "%", "pp", "bp", "x".',
  },
  currency: { type: "string", pattern: "^[A-Z]{3}$" },
  scale: { type: "integer", minimum: -18, maximum: 18, description: "Power of ten the value is reported in (protocol Value.scale): 6 = millions." },
  unit_label: { type: "string", description: 'Free text when unit is "other".' },
  fx: {
    type: "object",
    description: "An FX rate from get_fx: 1 base = value quote. Its unit is '<quote> per <base>'.",
    properties: { base: { type: "string", pattern: "^[A-Z]{3}$" }, quote: { type: "string", pattern: "^[A-Z]{3}$" } },
    required: ["base", "quote"],
    additionalProperties: false,
  },
};

const sourceSchema = {
  type: "object",
  description:
    'Where the value comes from. One of: the `source` block of the tool result, copied unchanged; {"calc": "c3"} or {"calc": "calcs/<file>.md#c3"} for another calc; {"citation": "<footnote body, e.g. note=…; analyst=…>"}; {"assumption": "<reason>"}.',
};

const inputSchema = {
  type: "object",
  properties: {
    value: { type: ["string", "number"], description: 'The number as a decimal string, as reported ("412.5"); a JSON number only up to 15 significant digits. Omit when source is {"calc": …}.' },
    ...unitFields,
    label: { type: "string", description: "What the input is (Inputs table); defaults to its name." },
    period: { type: ["string", "object"], description: "Period or date the value covers: text, or the fact's protocol Period (pass get_facts' `period`); defaults to source.period." },
    concept: { type: "string", description: "The fact's concept, for get_facts values." },
    tool: { type: "string", description: "The tool that returned the value (get_facts, read_document…)." },
    source: sourceSchema,
  },
  required: ["source"],
  additionalProperties: false,
};

const batchSourceSchema = {
  type: "object",
  description:
    'Where the value comes from. One of: a `source` block from a tool result; {"ref": "<key>", ...overrides} referencing an entry in top-level `sources` (nested objects like `locator: {"row": "…"}` merge with the referenced source); {"calc": "c3"} or {"calc": "calcs/<file>.md#c3"} for another calc; {"citation": "<footnote body>"}; {"assumption": "<reason>"}.',
};

const batchInputSchema = {
  ...inputSchema,
  properties: {
    ...inputSchema.properties,
    source: batchSourceSchema,
  },
};

export const CALC_TOOL: ToolDef = {
  name: "calc",
  description: [
    "Compute a single figure deterministically and record it in the Dossier's calculation ledger (dossiers/<D>/calcs/<file>.md).",
    "For multiple calculations in one file, prefer calc_batch to compute them in a single call with shared sources and inputs.",
    "Every computed figure in a note must come from calc/calc_batch and cite the returned `cite` as a footnote.",
    "formula: decimal numbers, input names, existing row ids (i3, c1), + - * / ^ ( ), and min max abs avg sum sqrt ln exp. Arithmetic is exact decimal (34 significant digits); results are never rounded except for display.",
    "Units are checked: values with different currencies or units cannot be added; convert with an explicit FX input (fx: {base, quote}). Scale is applied from each input's unit (EUR m, %), so never multiply by 1000000 or 100 by hand; choose the result's display unit with `unit` (e.g. \"%\", \"EUR m\").",
    "Passing an existing id replaces that calc and recomputes every calc that depends on it.",
  ].join(" "),
  annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
  inputSchema: {
    type: "object",
    properties: {
      dossier: { type: "string", description: "Dossier id (folder name under dossiers/), e.g. MICB." },
      file: { type: "string", description: "Calc file <YYYY-MM-DD>-<slug>, the same name as the note it supports. Default: <today>-calcs." },
      id: { type: "string", pattern: "^c\\d+[a-z]?$", description: "Calc id to create or replace; default: the next free c<N>." },
      what: { type: "string", description: "What is computed, e.g. 'TCE/TA, 30.06.2026'." },
      formula: { type: "string", minLength: 1, maxLength: 2000 },
      inputs: { type: "object", additionalProperties: inputSchema, description: "Named inputs used in the formula." },
      unit: { type: "string", description: 'Display unit of the result, e.g. "%", "EUR m", "EUR per share", "x". Must match the formula\'s unit.' },
      decimals: { type: "integer", minimum: 0, maximum: 20, description: "Decimals shown in the result column (default 2). The exact value is kept too." },
    },
    required: ["dossier", "formula"],
    additionalProperties: false,
  },
};

export const CALC_BATCH_TOOL: ToolDef = {
  name: "calc_batch",
  description: [
    "Compute multiple figures in one deterministic call and record them atomically in one calculation ledger file (dossiers/<D>/calcs/<file>.md).",
    "Use this instead of repeated single calc calls whenever a Playbook or table needs several calculations.",
    "Declare shared `sources` once (referenced via `source: {\"ref\": \"<key>\", ...optional overrides}`) and shared `inputs` once for reuse across every formula.",
    "Calculations run in order: give an item an optional `name` (e.g. \"tce\") so later items in the same batch can reference it directly in their formulas (or by its assigned c<N> id).",
    "All-or-nothing: if any calculation fails validation, unit checking or breaks an existing dependent, nothing is written.",
  ].join(" "),
  annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
  inputSchema: {
    type: "object",
    properties: {
      dossier: { type: "string", description: "Dossier id (folder name under dossiers/), e.g. MICB." },
      file: { type: "string", description: "Calc file <YYYY-MM-DD>-<slug>, the same name as the note it supports. Default: <today>-calcs." },
      sources: {
        type: "object",
        additionalProperties: { type: "object" },
        description: 'Named source blocks shared by inputs in this batch, referenced as {"ref": "<key>", ...overrides}.',
      },
      inputs: {
        type: "object",
        additionalProperties: batchInputSchema,
        description: "Named inputs shared across all calculations in this batch.",
      },
      calcs: {
        type: "array",
        minItems: 1,
        description: "Ordered calculations to evaluate and record.",
        items: {
          type: "object",
          properties: {
            id: { type: "string", pattern: "^c\\d+[a-z]?$", description: "Calc id to create or replace; default: the next free c<N>." },
            name: { type: "string", description: "Optional local alias so later formulas in this batch can refer to this calc by name." },
            what: { type: "string", description: "What is computed, e.g. 'TCE/TA, 30.06.2026'." },
            formula: { type: "string", minLength: 1, maxLength: 2000 },
            inputs: { type: "object", additionalProperties: batchInputSchema, description: "Additional inputs scoped to this calculation (overrides shared inputs of the same name)." },
            unit: { type: "string", description: 'Display unit of the result, e.g. "%", "EUR m", "EUR per share", "x". Must match the formula\'s unit.' },
            decimals: { type: "integer", minimum: 0, maximum: 20, description: "Decimals shown in the result column (default 2). The exact value is kept too." },
          },
          required: ["formula"],
          additionalProperties: false,
        },
      },
    },
    required: ["dossier", "calcs"],
    additionalProperties: false,
  },
};

export const RECALC_TOOL: ToolDef = {
  name: "recalc",
  description:
    "Recompute the Dossier's calculation ledger after inputs change: optionally set new values for input rows (i<N>) of one calc file, then re-run every calc in every calc file of the Dossier. Hand edits to input values are picked up too. Only rows whose result changes are written; everything else in the files stays as it is. Returns which rows changed and in which file, hand-written rows whose result disagrees with their formula, and rows that fail.",
  annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  inputSchema: {
    type: "object",
    properties: {
      dossier: { type: "string" },
      file: { type: "string", description: "Calc file whose inputs `set` changes." },
      set: {
        type: "object",
        description: "Input id -> new value (and optionally unit, period, label, source).",
        additionalProperties: { type: "object", properties: { ...inputSchema.properties }, additionalProperties: false },
      },
    },
    required: ["dossier"],
    additionalProperties: false,
  },
};

function failure(tool: string, e: unknown) {
  if (e instanceof PartialWriteError) {
    // Some files are already written: say which, or the agent retries and writes twice.
    const what = e.written.join(", ");
    return {
      result: errorResult(
        protocolError("internal", `${tool} wrote ${what}, but ${e.message}; the change is partly in the research folder, do not retry ${tool}`, { details: { written: e.written } }),
      ),
    };
  }
  if (e instanceof CalcError || e instanceof LedgerError || e instanceof UnitError) {
    const code = e instanceof CalcError ? e.code : e instanceof UnitError ? "unit_mismatch" : "invalid_request";
    return { result: errorResult(protocolError("invalid_argument", e.message, { details: { calc_error: code } })) };
  }
  throw e;
}

/** The rows a list of changes touches, each once: a row can change in several cells. */
const rowsOf = (changes: ReadonlyArray<{ file: string; id: string }>): string[] => [...new Set(changes.map((c) => `${c.file}#${c.id}`))];

export function calcTools(ledger: Ledger): WorkspaceTool[] {
  return [
    {
      def: CALC_TOOL,
      async handle(args: Json) {
        try {
          const out = await ledger.calc(args as CalcArgs);
          return {
            result: okResult(out),
            extra: { dossier: out.dossier, file: out.file, calc_id: out.id, exact: out.result.value, unit: out.result.unit, recomputed: rowsOf(out.recomputed).length },
            written: [`${out.file}#${out.id}`, ...rowsOf(out.recomputed)],
          };
        } catch (e) {
          return failure("calc", e);
        }
      },
    },
    {
      def: CALC_BATCH_TOOL,
      async handle(args: Json) {
        try {
          const out = await ledger.calcBatch(args as CalcBatchArgs);
          const calcs = out.calcs as Array<{ id: string; result: { value: string; unit: string } }>;
          const calcIds = calcs.map((c) => c.id);
          return {
            result: okResult(out),
            extra: {
              dossier: out.dossier,
              file: out.file,
              count: calcIds.length,
              calc_ids: calcIds,
              calcs: calcs.map((c) => ({ id: c.id, exact: c.result.value, unit: c.result.unit })),
              recomputed: rowsOf(out.recomputed).length,
            },
            written: [...calcIds.map((id) => `${out.file}#${id}`), ...rowsOf(out.recomputed)],
          };
        } catch (e) {
          return failure("calc_batch", e);
        }
      },
    },
    {
      def: RECALC_TOOL,
      async handle(args: Json) {
        try {
          const out = await ledger.recalc(args as RecalcArgs);
          return { result: okResult(out), extra: { dossier: out.dossier, changed: out.changed.length, written: out.written }, written: out.written };
        } catch (e) {
          return failure("recalc", e);
        }
      },
    },
  ];
}
