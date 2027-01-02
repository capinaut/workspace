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
  /** Set on the valuation: the ends of its range (none without a fair value) and what they're in. It also cites what its method uses, which isn't the range. */
  readonly fairValue?: { readonly ends: ReadonlyArray<string>; readonly currency?: string; readonly per?: string };
  /** Set on a Kill criterion: its numbers are its threshold, not what its citations say today. */
  readonly threshold?: true;
}

/** A Thesis's fields as its file has them. The Mandate is named, not looked up. */
export interface ThesisFields extends Omit<Thesis, "mandate"> {
  /** `thesis`, `thesis-proposal` or `thesis-draft`; none when the front matter can't be read that far. */
  readonly kind?: string;
  readonly mandatePath?: string;
  readonly cited: ReadonlyArray<CitedField>;
}

const KINDS = new Set(["thesis", "thesis-proposal", "thesis-draft"]);
/** What the format has at the top level; anything else is the file's own (`other`). */
const KNOWN = new Set([
  "kind", "company", "issuer", "mandate", "status", "version", "verdict", "conviction", "valuation", "pillars", "catalysts", "kill_criteria", "objection",
  "questions", "based_on", "research_cutoff", "signed_by", "signed_at", "citations_at_signing", "written_by", "against_version", "from_proposal", "dismiss_reason",
]);
const keys = (...names: ReadonlyArray<string>): ReadonlySet<string> => new Set(names);
/** What the format has inside each field. */
const INSIDE = {
  valuation: keys("method", "fair_value", "price", "cites"),
  fairValue: keys("low", "high", "currency", "per"),
  price: keys("value", "currency", "date", "cite"),
  pillar: keys("id", "claim", "cites", "suggested"),
  killCriterion: keys("id", "condition", "status", "cites", "suggested"),
  catalyst: keys("id", "event", "expected", "cites"),
  objection: keys("text", "cites"),
  question: keys("id", "question", "assumed", "changes_verdict", "answer", "status", "answered_at"),
  citationsAtSigning: keys("broken", "to_check", "unreachable", "cannot_check"),
};
const MARK = /\[\^[A-Za-z0-9][A-Za-z0-9_-]*\]/g;
const DEFINED = /^\[\^([A-Za-z0-9][A-Za-z0-9_-]*)\]:/gm;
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
  const problem = (message: string, field?: string) => {
    if (!problems.some((p) => p.message === message)) problems.push({ ...(field ? { field } : {}), message });
  };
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
  /** The text under a key; a list or a map there is a problem. */
  const fieldAt = (map: YAMLMap | undefined, key: string): FieldText | undefined => {
    const node = nodeAt(map, key);
    if (node !== undefined && !isScalar(node)) problem(`Line ${lineOf(base + (node.range?.[0] ?? 0))}: “${key}” should be one value, not a list or a set of fields.`, key);
    return textAt(node);
  };
  const wordAt = (map: YAMLMap | undefined, key: string) => fieldAt(map, key)?.text;
  /** A draft's field nothing is written in yet, where it is, or where the fields around it start. */
  const emptyAt = (map: YAMLMap, key: string): FieldText => {
    const at = base + (nodeAt(map, key)?.range?.[0] ?? map.range?.[0] ?? 0);
    return { text: "", from: at, to: at };
  };
  /** A field's text in the prose's place: its citations go in `cites`, so a mark written in it isn't one. */
  const claimAt = (map: YAMLMap | undefined, key: string, name: string, field: string): FieldText | undefined => {
    const found = fieldAt(map, key);
    const marks = found?.text.match(MARK);
    if (marks) problem(`${name} has ${marks.join(", ")} in its text. A field’s citations go in its cites.`, field);
    return found;
  };
  const other: Array<OtherField> = [];
  /** Keeps the keys the format doesn't have, as written; `what` names the field they're in. */
  const keepOthers = (map: YAMLMap | undefined, known: ReadonlySet<string>, what?: string) => {
    for (const pair of map?.items ?? []) {
      const key = isScalar(pair.key) ? String(pair.key.value) : "";
      if (key === "" || known.has(key)) continue;
      const range = (pair.value as Node | null)?.range;
      other.push({ name: what === undefined ? key : `${what}: ${key}`, text: range == null ? "" : text.slice(base + range[0], base + range[1]).trim() });
    }
  };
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
  const itemsAt = (key: string, what: string, one: string, textKey: string, known: ReadonlySet<string>) =>
    listAt(key, what).flatMap(({ map, id }) => {
      const name = `${one} ${id}`.trim();
      const found = claimAt(map, textKey, name, key);
      keepOthers(map, known, name);
      if (found === undefined && draft) return [{ map, id, name, text: emptyAt(map, textKey), cites: citesAt(map, "cites", name, key) }];
      if (found === undefined) {
        problem(`${name} has no text (${textKey}).`, key);
        return [];
      }
      return [{ map, id, name, text: found, cites: citesAt(map, "cites", name, key) }];
    });

  // ---- The fields -------------------------------------------------------------
  const kind = wordAt(top, "kind");
  // The line looked for above was another kind's, or in another field's text.
  if (kind === undefined ? doc.errors.length === 0 : !KINDS.has(kind)) return undefined;
  const signed = wordAt(top, "status") === "signed";
  if (kind === "thesis" && !signed) {
    const status = wordAt(top, "status");
    problem(status === undefined ? "It has no status, so it isn’t signed." : `Its status is ${quoted(status)}, so it isn’t signed.`, "status");
  }
  const empty = (node: Node | undefined) => node === undefined || isNull(node) || (isScalar(node) && String(node.value).trim() === "");
  // What the format requires is asked of a signed Thesis and of a proposal; a draft is still being written.
  const proposal = kind === "thesis-proposal";
  const draft = kind === "thesis-draft";
  const whole = signed || proposal;
  /** What the format requires inside a field, said when a whole Thesis doesn't have it. */
  const requires = (map: YAMLMap | undefined, what: string, field: string, ...names: ReadonlyArray<string>) => {
    if (!whole || map === undefined) return;
    const missing = names.filter((name) => empty(nodeAt(map, name)));
    if (missing.length > 0) problem(`${what} has no ${missing.length === 1 ? missing[0]! : choices(missing)}.`, field);
  };
  const dayAt = (map: YAMLMap | undefined, key: string, what: string): string | undefined => {
    const word = wordAt(map, key);
    if (word === undefined || !Number.isNaN(Date.parse(word))) return word;
    problem(`${what} is ${quoted(word)}, which isn’t a date.`, key);
    return undefined;
  };

  const versionText = wordAt(top, "version");
  const version = versionText !== undefined && /^[1-9]\d*$/.test(versionText) ? Number(versionText) : undefined;
  if (versionText !== undefined && version === undefined) problem(`The version is ${quoted(versionText)}, which isn’t a whole number.`, "version");

  const againstText = wordAt(top, "against_version");
  const againstVersion = againstText !== undefined && /^[1-9]\d*$/.test(againstText) ? Number(againstText) : undefined;
  if (againstText !== undefined && againstVersion === undefined) problem(`The version it’s drafted against is ${quoted(againstText)}, which isn’t a whole number.`, "against_version");

  const verdict = oneOf(top, "verdict", Verdict.literals, "The verdict", "verdict");
  const conviction = oneOf(top, "conviction", Conviction.literals, "The conviction", "conviction");
  const signedAt = dayAt(top, "signed_at", "The signing date");

  const valuationMap = mapAt(top, "valuation", "The valuation", "valuation");
  const fairValueOf = (): FairValue | null | undefined => {
    const node = nodeAt(valuationMap, "fair_value");
    if (node !== undefined && isNull(node)) return null;
    const map = mapAt(valuationMap, "fair_value", "The fair value", "valuation");
    if (map === undefined) return undefined;
    const [low, high, currency, per] = [fieldAt(map, "low"), fieldAt(map, "high"), wordAt(map, "currency"), wordAt(map, "per")];
    keepOthers(map, INSIDE.fairValue, "Fair value");
    requires(map, "The fair value", "valuation", "currency", "per");
    if (!draft && (low === undefined || high === undefined)) problem(`The fair value has no ${low === undefined ? (high === undefined ? "low or high" : "low") : "high"} end.`, "valuation");
    return { ...(low ? { low } : {}), ...(high ? { high } : {}), ...(currency ? { currency } : {}), ...(per ? { per } : {}) };
  };
  const priceOf = (): ThesisPrice | undefined => {
    const map = mapAt(valuationMap, "price", "The price", "valuation");
    if (map === undefined) return undefined;
    keepOthers(map, INSIDE.price, "Price");
    const value = fieldAt(map, "value");
    if (value === undefined && !draft) {
      problem("The price has no value.", "valuation");
      return undefined;
    }
    requires(map, "The price", "valuation", "currency", "date", "cite");
    const [currency, date] = [wordAt(map, "currency"), dayAt(map, "date", "The price’s date")];
    return { value: value ?? emptyAt(map, "value"), ...(currency ? { currency } : {}), ...(date ? { date } : {}), cites: citesAt(map, "cite", "the price", "valuation") };
  };
  const valuationOf = (): Valuation | undefined => {
    if (valuationMap === undefined) return undefined;
    const [method, fairValue, price] = [claimAt(valuationMap, "method", "The valuation’s method", "valuation"), fairValueOf(), priceOf()];
    keepOthers(valuationMap, INSIDE.valuation, "Valuation");
    if (!draft && nodeAt(valuationMap, "fair_value") === undefined) problem("The valuation has no fair value. “fair_value: null” says there is none, with the reason in the prose.", "valuation");
    if (whole && nodeAt(valuationMap, "price") === undefined) problem("The valuation has no price. “price: null” says there is none.", "valuation");
    requires(valuationMap, "The valuation", "valuation", "method", "cites");
    return { ...(method ? { method } : {}), ...(fairValue !== undefined ? { fairValue } : {}), ...(price ? { price } : {}), cites: citesAt(valuationMap, "cites", "the valuation", "valuation") };
  };
  const valuation = valuationOf();

  const pillars = itemsAt("pillars", "Pillars", "Pillar", "claim", INSIDE.pillar);
  for (const { map, name } of pillars) requires(map, name, "pillars", "cites");
  const criteria = itemsAt("kill_criteria", "Kill criteria", "Kill criterion", "condition", INSIDE.killCriterion).map((item) => ({
    ...item,
    status: oneOf(item.map, "status", KillStatus.literals, `The status of ${item.name}`, "kill_criteria"),
  }));
  for (const { map, name } of criteria) requires(map, name, "kill_criteria", "status");
  const catalysts = itemsAt("catalysts", "Catalysts", "Catalyst", "event", INSIDE.catalyst).map((item) => ({ ...item, expected: wordAt(item.map, "expected") }));
  for (const { map, name } of catalysts) requires(map, name, "catalysts", "expected");
  const objectionMap = mapAt(top, "objection", "The strongest objection", "objection");
  const objectionText = claimAt(objectionMap, "text", "The strongest objection", "objection");
  keepOthers(objectionMap, INSIDE.objection, "Strongest objection");
  if (!draft && objectionMap !== undefined && objectionText === undefined) problem("The strongest objection has no text.", "objection");
  const objection = objectionText && { text: objectionText, cites: citesAt(objectionMap, "cites", "the strongest objection", "objection") };

  const questions = listAt("questions", "questions").flatMap(({ map, id }): Array<ThesisQuestion> => {
    const question = fieldAt(map, "question");
    const name = `Question ${id}`.trim();
    keepOthers(map, INSIDE.question, name);
    if (question === undefined) {
      problem(`${name} has no text (question).`, "questions");
      return [];
    }
    requires(map, name, "questions", "status");
    const [assumed, answer, status, answeredAt] = [
      fieldAt(map, "assumed"), fieldAt(map, "answer"), oneOf(map, "status", QuestionStatus.literals, `The status of ${name}`, "questions"), wordAt(map, "answered_at"),
    ];
    return [{
      id, question, ...(assumed ? { assumed } : {}), changesVerdict: wordAt(map, "changes_verdict") === "true",
      ...(answer ? { answer } : {}), ...(status ? { status } : {}), ...(answeredAt ? { answeredAt } : {}),
    }];
  });

  const countsMap = mapAt(top, "citations_at_signing", "The citation counts from signing", "citations_at_signing");
  keepOthers(countsMap, INSIDE.citationsAtSigning, "Citations at signing");
  const count = (key: string) => {
    const word = wordAt(countsMap, key);
    if (word === undefined || /^\d+$/.test(word)) return Number(word ?? 0);
    problem(`The count of ${key.replace(/_/g, " ")} citations from signing is ${quoted(word)}, which isn’t a number.`, "citations_at_signing");
    return 0;
  };

  // A signed Thesis has all of these; one that doesn't was signed by hand without them. So has a proposal, but for the signing.
  if (whole && top !== undefined) {
    const missing = ([
      ["company", "company"], ["mandate", "Mandate"], ...(signed ? ([["version", "version"]] as const) : []), ["verdict", "verdict"], ["valuation", "valuation"], ["pillars", "Pillars", "some"],
      ["catalysts", "Catalysts"], ["kill_criteria", "Kill criteria", "some"], ["based_on", ""],
      ...(signed
        ? ([["signed_by", ""], ["signed_at", "signing date"]] as const)
        : ([["conviction", "conviction"], ["objection", "strongest objection"], ["questions", "questions (“questions: []” says there are none)"]] as const)),
    ] as ReadonlyArray<readonly [key: string, name: string, some?: string]>).filter(([key, , some]) => {
      const node = nodeAt(top, key);
      return empty(node) || (some !== undefined && isSeq(node) && node.items.length === 0);
    });
    for (const [key, name] of missing) problem(key === "based_on" ? "It doesn’t say what it’s based on." : key === "signed_by" ? "It doesn’t say who signed it." : `It has no ${name}.`, key);
  }

  keepOthers(top, KNOWN);

  const field = (item: { readonly name: string; readonly text: FieldText; readonly cites: ReadonlyArray<FieldCite> }): CitedField => ({
    name: item.name, claim: item.text.text, range: { from: item.text.from, to: item.text.to }, cites: item.cites,
  });
  const cited: Array<CitedField> = [
    ...(valuation === undefined ? [] : [valuationField(valuation)]),
    ...(valuation?.price === undefined ? [] : [field({ name: "Price", text: valuation.price.value, cites: valuation.price.cites })]),
    ...pillars.map(field),
    ...criteria.map((item) => ({ ...field(item), threshold: true as const })),
    ...(objection ? [field({ name: "Strongest objection", ...objection })] : []),
    ...catalysts.map(field),
  ];
  const defined = new Set([...text.slice(inside.to).matchAll(DEFINED)].map((m) => m[1]!));
  for (const { name, cites } of cited) {
    for (const { label } of cites) if (!defined.has(label)) problem(`${name} cites ${label}, which has no footnote in the file.`);
  }
  const mandatePath = wordAt(top, "mandate");
  const fromProposal = wordAt(top, "from_proposal");
  const suggestedIn = (map: YAMLMap) => (wordAt(map, "suggested") === "true" ? { suggested: true } : {});
  return {
    ...(kind ? { kind } : {}),
    signed,
    ...(version !== undefined ? { version } : {}),
    ...(againstVersion !== undefined ? { againstVersion } : {}),
    ...(fromProposal ? { fromProposal } : {}),
    ...(signedAt ? { signedAt } : {}),
    ...(countsMap ? { citationsAtSigning: { broken: count("broken"), toCheck: count("to_check"), unreachable: count("unreachable"), cannotCheck: count("cannot_check") } } : {}),
    ...(mandatePath ? { mandatePath } : {}),
    ...(verdict ? { verdict } : {}),
    ...(conviction ? { conviction } : {}),
    ...(valuation ? { valuation } : {}),
    pillars: pillars.map(({ map, id, text, cites }): Pillar => ({ id, text, cites, ...suggestedIn(map) })),
    killCriteria: criteria.map(({ map, id, text, status, cites }): KillCriterion => ({ id, text, ...(status ? { status } : {}), cites, ...suggestedIn(map) })),
    ...(objection ? { objection } : {}),
    catalysts: catalysts.map(({ id, text, expected, cites }): Catalyst => ({ id, text, ...(expected ? { expected } : {}), cites })),
    questions,
    problems,
    other,
    cited,
  };
};

/** The valuation's marks are about its fair value, written so the marks follow the range; with none, about its method. */
const valuationField = ({ method, fairValue, price, cites }: Valuation): CitedField => {
  const { low, high, currency, per } = fairValue ?? {};
  const ends = [low, high].filter((t) => t !== undefined);
  const around = (texts: ReadonlyArray<FieldText>): TextRange =>
    texts.length === 0 ? { from: 0, to: 0 } : { from: Math.min(...texts.map((t) => t.from)), to: Math.max(...texts.map((t) => t.to)) };
  const all = around(method ? [method, ...ends] : ends);
  // The price has its own citation: written between the two, it isn't this one's.
  const holdsPrice = price !== undefined && all.from < price.value.to && price.value.from < all.to;
  return {
    name: "Fair value",
    claim: ends.length > 0 ? `${currency ? `${currency} ` : ""}${ends.map((end) => end.text).join("–")}` : (method?.text ?? ""),
    range: holdsPrice && ends.length > 0 ? around(ends) : all,
    cites,
    fairValue: { ends: ends.map((end) => end.text), ...(currency ? { currency } : {}), ...(per ? { per } : {}) },
  };
};

const KEPT = 24;
const lately = new Map<string, ThesisFields | undefined>();

/** The structured fields of a Thesis, a Thesis proposal or a draft; undefined for any other file. */
export const readThesis = (text: string): ThesisFields | undefined => {
  // Each of a file's footnotes asks for its marks in turn, and the desk compares a draft with its proposal.
  if (lately.has(text)) return lately.get(text);
  const fields = read(text);
  if (lately.size >= KEPT) lately.delete(lately.keys().next().value!);
  lately.set(text, fields);
  return fields;
};
