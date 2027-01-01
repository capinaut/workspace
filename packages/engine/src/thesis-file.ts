import {
  type Catalyst,
  Conviction,
  type FairValue,
  type FieldCite,
  type FieldText,
  type KillCriterion,
  KillStatus,
  type OtherField,
  type Pillar,
  QuestionStatus,
  type TextRange,
  type Thesis,
  type ThesisPrice,
  type ThesisProblem,
  type ThesisQuestion,
  type Valuation,
  Verdict,
} from "@capinaut/contracts";
import { isMap, isScalar, isSeq, type Node, parseDocument, type YAMLMap } from "yaml";
import { frontMatterRange } from "./front-matter.ts";

// The structured fields of a Thesis (Harness Pack FORMAT.md §3.1), read from
// the YAML front matter of its file, a proposal's or a draft's. Every scalar
// is read as the text written, so `1,264.50` and `0.0415` stay as they are.
// What can't be read is a problem said in plain words, and the rest is still
// read: nothing of the file is left out without a word.

/** A field with citations: the text they're about, and each label where it's written. The page shows them in this order. */
export interface CitedField {
  /** `Pillar p1`, as the page calls it. */
  readonly name: string;
  /** What its marks vouch for, as if they were stacked right after it in the prose. */
  readonly claim: string;
  /** Where the field's own text is in the file. */
  readonly range: TextRange;
  readonly cites: ReadonlyArray<FieldCite>;
  /** Set on the valuation, in its currency: it also cites rows its method uses, which aren't a value per share. */
  readonly amountIn?: string;
}

/** A Thesis's fields as its file has them. The Mandate is named, not looked up. */
export interface ThesisFields extends Omit<Thesis, "mandate"> {
  readonly mandatePath?: string;
  readonly cited: ReadonlyArray<CitedField>;
}

const KINDS = new Set(["thesis", "thesis-proposal", "thesis-draft"]);
/** What the format has at the top level; anything else is the file's own (`other`). */
const KNOWN = new Set([
  "kind", "company", "issuer", "mandate", "status", "version", "verdict", "conviction", "valuation", "pillars", "catalysts", "kill_criteria", "objection",
  "questions", "based_on", "research_cutoff", "signed_by", "signed_at", "citations_at_signing", "written_by", "against_version", "from_proposal",
]);
const LABEL = /^[A-Za-z0-9][A-Za-z0-9_-]*$/;
const NULLS = new Set(["", "~", "null", "Null", "NULL"]);

const oneLine = (text: string) => text.replace(/\s+/g, " ").trim();
const quoted = (text: string) => `“${text.length > 80 ? `${text.slice(0, 79)}…` : text}”`;
const choices = (values: ReadonlyArray<string>) => `${values.slice(0, -1).join(", ")} or ${values.at(-1)}`;

const read = (text: string): ThesisFields | undefined => {
  const inside = frontMatterRange(text);
  // Every other note is told apart without parsing it.
  if (inside === undefined || !/^kind:[ \t]*["']?thesis\b/m.test(text.slice(inside.from, inside.to))) return undefined;
  const { from: base } = inside;
  const doc = parseDocument(text.slice(inside.from, inside.to), { schema: "failsafe", prettyErrors: false });
  const problems: Array<ThesisProblem> = [];
  const problem = (message: string, field?: string) => problems.push({ ...(field ? { field } : {}), message });
  const lineOf = (at: number) => text.slice(0, at).split("\n").length;
  for (const error of doc.errors) problem(`Line ${lineOf(base + error.pos[0])} can’t be read as YAML: ${error.message}`);
  const root = doc.contents;
  const top = isMap(root) ? root : undefined;

  // ---- Values, as written ---------------------------------------------------
  const nodeAt = (map: YAMLMap | undefined, key: string) => map?.get(key, true) as Node | undefined;
  const isNull = (node: Node | undefined) => isScalar(node) && (node.type === "PLAIN" || node.type === undefined) && NULLS.has(String(node.value ?? ""));
  /** A node's text; undefined for none, null, empty, or a list or map. */
  const textAt = (node: Node | undefined): FieldText | undefined => {
    if (!isScalar(node) || isNull(node) || node.range == null) return undefined;
    const value = oneLine(String(node.value));
    if (value === "") return undefined;
    const quotes = node.type === "QUOTE_DOUBLE" || node.type === "QUOTE_SINGLE" ? 1 : 0;
    return { text: value, from: base + node.range[0] + quotes, to: base + node.range[1] - quotes };
  };
  const wordAt = (map: YAMLMap | undefined, key: string) => textAt(nodeAt(map, key))?.text;
  /** A value that should be one of a few; any other is a problem. */
  const oneOf = <A extends string>(map: YAMLMap | undefined, key: string, allowed: ReadonlyArray<A>, what: string, field: string): A | undefined => {
    const word = wordAt(map, key);
    if (word === undefined) return undefined;
    if ((allowed as ReadonlyArray<string>).includes(word)) return word as A;
    problem(`${what} is ${quoted(word)}, which isn’t ${choices(allowed)}.`, field);
    return undefined;
  };
  const mapAt = (map: YAMLMap | undefined, key: string, what: string, field: string): YAMLMap | undefined => {
    const node = nodeAt(map, key);
    if (isMap(node)) return node;
    if (node === undefined || isNull(node)) return undefined;
    problem(`${what} can’t be read: it isn’t a set of fields.`, field);
    return undefined;
  };
  const citesAt = (map: YAMLMap | undefined, key: string, what: string, field: string): Array<FieldCite> => {
    const node = nodeAt(map, key);
    if (node === undefined || isNull(node)) return [];
    const found: Array<FieldCite> = [];
    for (const item of isSeq(node) ? (node.items as Array<Node>) : [node]) {
      const label = textAt(item);
      if (label !== undefined && LABEL.test(label.text)) found.push({ label: label.text, at: label.from });
      else problem(`A citation of ${what} can’t be read${label ? `: ${quoted(label.text)}` : ""}.`, field);
    }
    return found;
  };
  const listAt = (key: string, what: string): Array<{ readonly map: YAMLMap; readonly id: string }> => {
    const node = nodeAt(top, key);
    if (node === undefined || isNull(node)) return [];
    if (!isSeq(node)) {
      problem(`The ${what} can’t be read: they aren’t a list.`, key);
      return [];
    }
    const seen = new Set<string>();
    return (node.items as Array<Node>).flatMap((item, i) => {
      if (!isMap(item)) {
        problem(`Number ${i + 1} of the ${what} can’t be read.`, key);
        return [];
      }
      const id = wordAt(item, "id");
      if (id === undefined) problem(`Number ${i + 1} of the ${what} has no id.`, key);
      else if (seen.has(id)) problem(`Two of the ${what} are called ${id}.`, key);
      if (id !== undefined) seen.add(id);
      return [{ map: item, id: id ?? "" }];
    });
  };
  /** The items of a list whose own text, under `textKey`, is there. */
  const itemsAt = (key: string, what: string, one: string, textKey: string) =>
    listAt(key, what).flatMap(({ map, id }) => {
      const name = `${one} ${id}`.trim();
      const found = textAt(nodeAt(map, textKey));
      if (found === undefined) {
        problem(`${name} has no text (${textKey}).`, key);
        return [];
      }
      return [{ map, id, name, text: found, cites: citesAt(map, "cites", name, key) }];
    });

  // ---- The fields -------------------------------------------------------------
  const signed = wordAt(top, "status") === "signed";
  const isThesis = wordAt(top, "kind") === "thesis";
  if (isThesis && !signed) problem(`Its status is ${quoted(wordAt(top, "status") ?? "")}, so it isn’t signed.`, "status");
  const dayAt = (map: YAMLMap | undefined, key: string, what: string): string | undefined => {
    const word = wordAt(map, key);
    if (word === undefined || !Number.isNaN(Date.parse(word))) return word;
    problem(`${what} is ${quoted(word)}, which isn’t a date.`, key);
    return undefined;
  };

  const versionText = wordAt(top, "version");
  const version = versionText !== undefined && /^[1-9]\d*$/.test(versionText) ? Number(versionText) : undefined;
  if (versionText !== undefined && version === undefined) problem(`The version is ${quoted(versionText)}, which isn’t a whole number.`, "version");

  const verdict = oneOf(top, "verdict", Verdict.literals, "The verdict", "verdict");
  const conviction = oneOf(top, "conviction", Conviction.literals, "The conviction", "conviction");
  const signedAt = dayAt(top, "signed_at", "The signing date");

  const valuationMap = mapAt(top, "valuation", "The valuation", "valuation");
  const fairValueOf = (): FairValue | null | undefined => {
    const node = nodeAt(valuationMap, "fair_value");
    if (node !== undefined && isNull(node)) return null;
    const map = mapAt(valuationMap, "fair_value", "The fair value", "valuation");
    if (map === undefined) return undefined;
    const [low, high, currency, per] = [textAt(nodeAt(map, "low")), textAt(nodeAt(map, "high")), wordAt(map, "currency"), wordAt(map, "per")];
    if (low === undefined || high === undefined) problem(`The fair value has no ${low === undefined ? (high === undefined ? "low or high" : "low") : "high"} end.`, "valuation");
    return { ...(low ? { low } : {}), ...(high ? { high } : {}), ...(currency ? { currency } : {}), ...(per ? { per } : {}) };
  };
  const priceOf = (): ThesisPrice | undefined => {
    const map = mapAt(valuationMap, "price", "The price", "valuation");
    if (map === undefined) return undefined;
    const value = textAt(nodeAt(map, "value"));
    if (value === undefined) {
      problem("The price has no value.", "valuation");
      return undefined;
    }
    const [currency, date] = [wordAt(map, "currency"), dayAt(map, "date", "The price’s date")];
    return { value, ...(currency ? { currency } : {}), ...(date ? { date } : {}), cites: citesAt(map, "cite", "the price", "valuation") };
  };
  const valuationOf = (): Valuation | undefined => {
    if (valuationMap === undefined) return undefined;
    const [method, fairValue, price] = [textAt(nodeAt(valuationMap, "method")), fairValueOf(), priceOf()];
    return { ...(method ? { method } : {}), ...(fairValue !== undefined ? { fairValue } : {}), ...(price ? { price } : {}), cites: citesAt(valuationMap, "cites", "the valuation", "valuation") };
  };
  const valuation = valuationOf();

  const pillars = itemsAt("pillars", "Pillars", "Pillar", "claim");
  const criteria = itemsAt("kill_criteria", "Kill criteria", "Kill criterion", "condition").map((item) => ({
    ...item,
    status: oneOf(item.map, "status", KillStatus.literals, `The status of ${item.name}`, "kill_criteria"),
  }));
  const catalysts = itemsAt("catalysts", "Catalysts", "Catalyst", "event").map((item) => ({ ...item, expected: wordAt(item.map, "expected") }));
  const objectionMap = mapAt(top, "objection", "The strongest objection", "objection");
  const objectionText = textAt(nodeAt(objectionMap, "text"));
  if (objectionMap !== undefined && objectionText === undefined) problem("The strongest objection has no text.", "objection");
  const objection = objectionText && { text: objectionText, cites: citesAt(objectionMap, "cites", "the strongest objection", "objection") };

  const questions = listAt("questions", "questions").flatMap(({ map, id }): Array<ThesisQuestion> => {
    const question = textAt(nodeAt(map, "question"));
    const name = `Question ${id}`.trim();
    if (question === undefined) {
      problem(`${name} has no text (question).`, "questions");
      return [];
    }
    const [assumed, answer, status, answeredAt] = [
      textAt(nodeAt(map, "assumed")), textAt(nodeAt(map, "answer")), oneOf(map, "status", QuestionStatus.literals, `The status of ${name}`, "questions"), wordAt(map, "answered_at"),
    ];
    return [{
      id, question, ...(assumed ? { assumed } : {}), changesVerdict: wordAt(map, "changes_verdict") === "true",
      ...(answer ? { answer } : {}), ...(status ? { status } : {}), ...(answeredAt ? { answeredAt } : {}),
    }];
  });

  const countsMap = mapAt(top, "citations_at_signing", "The citation counts from signing", "citations_at_signing");
  const count = (key: string) => {
    const word = wordAt(countsMap, key);
    if (word === undefined || /^\d+$/.test(word)) return Number(word ?? 0);
    problem(`The count of ${key.replace(/_/g, " ")} citations from signing is ${quoted(word)}, which isn’t a number.`, "citations_at_signing");
    return 0;
  };

  // A signed Thesis has all of these; one that doesn't was signed by hand without them.
  if (signed && top !== undefined) {
    const missing = [
      ["mandate", "Mandate"], ["version", "version"], ["verdict", "verdict"], ["valuation", "valuation"], ["pillars", "Pillars"], ["kill_criteria", "Kill criteria"], ["signed_at", "signing date"],
    ].filter(([key]) => {
      const node = nodeAt(top, key!);
      return node === undefined || isNull(node) || (isSeq(node) && node.items.length === 0);
    });
    for (const [key, name] of missing) problem(`It has no ${name}.`, key);
  }

  const other: Array<OtherField> = (top?.items ?? []).flatMap((pair) => {
    const name = isScalar(pair.key) ? String(pair.key.value) : "";
    if (name === "" || KNOWN.has(name)) return [];
    const range = (pair.value as Node | null)?.range;
    return [{ name, text: range == null ? "" : text.slice(base + range[0], base + range[1]).trim() }];
  });

  const field = (item: { readonly name: string; readonly text: FieldText; readonly cites: ReadonlyArray<FieldCite> }): CitedField => ({
    name: item.name, claim: item.text.text, range: { from: item.text.from, to: item.text.to }, cites: item.cites,
  });
  const cited: Array<CitedField> = [
    ...(valuation === undefined ? [] : [valuationField(valuation)]),
    ...(valuation?.price === undefined ? [] : [field({ name: "Price", text: valuation.price.value, cites: valuation.price.cites })]),
    ...pillars.map(field),
    ...criteria.map(field),
    ...(objection ? [field({ name: "Strongest objection", ...objection })] : []),
    ...catalysts.map(field),
  ];
  const mandatePath = wordAt(top, "mandate");
  return {
    signed,
    ...(version !== undefined ? { version } : {}),
    ...(signedAt ? { signedAt } : {}),
    ...(countsMap ? { citationsAtSigning: { broken: count("broken"), toCheck: count("to_check"), unreachable: count("unreachable"), cannotCheck: count("cannot_check") } } : {}),
    ...(mandatePath ? { mandatePath } : {}),
    ...(verdict ? { verdict } : {}),
    ...(conviction ? { conviction } : {}),
    ...(valuation ? { valuation } : {}),
    pillars: pillars.map(({ id, text, cites }): Pillar => ({ id, text, cites })),
    killCriteria: criteria.map(({ id, text, status, cites }): KillCriterion => ({ id, text, ...(status ? { status } : {}), cites })),
    ...(objection ? { objection } : {}),
    catalysts: catalysts.map(({ id, text, expected, cites }): Catalyst => ({ id, text, ...(expected ? { expected } : {}), cites })),
    questions,
    problems,
    other,
    cited,
  };
};

/** The valuation's marks are about its fair value, written so the marks follow the range; with none, about its method. */
const valuationField = ({ method, fairValue, cites }: Valuation): CitedField => {
  const { low, high, currency } = fairValue ?? {};
  const texts = [method, low, high].filter((t) => t !== undefined);
  return {
    name: "Fair value",
    claim: low && high ? `${currency ? `${currency} ` : ""}${low.text}–${high.text}` : (method?.text ?? ""),
    range: texts.length === 0 ? { from: 0, to: 0 } : { from: Math.min(...texts.map((t) => t.from)), to: Math.max(...texts.map((t) => t.to)) },
    cites,
    ...(currency ? { amountIn: currency } : {}),
  };
};

let last: { readonly text: string; readonly fields: ThesisFields | undefined } | undefined;

/** The structured fields of a Thesis, a Thesis proposal or a draft; undefined for any other file. */
export const readThesis = (text: string): ThesisFields | undefined => {
  // Each of a file's footnotes asks for its marks in turn.
  if (last?.text !== text) last = { text, fields: read(text) };
  return last.fields;
};
