import { applyTextChanges, type CitationsAtSigning, type Conviction, isMandatePath, type SignCheck, Verdict } from "@capinaut/contracts";
import { proseSections } from "./thesis-desk.ts";
import { addTo, confirmItems, hasAt, setAt, setKeys } from "./thesis-edit.ts";
import { readThesis, type ThesisFields } from "./thesis-file.ts";

// What signing makes of a Thesis's text (docs/ui/slice-3.md#5-sign, FORMAT.md §3.1): what keeps it from being signed,
// what its prose says the verdict is, and the signed file.

/** What a Thesis can't be signed without (FORMAT.md §3.1), in plain words; nothing when it's whole. */
export const incomplete = (text: string, fields: ThesisFields | undefined = readThesis(text)): SignCheck["missing"] => {
  if (fields === undefined || !hasAt(text, ["kind"])) return [{ message: "The fields at the top of the file can’t be read. Fix them in a text editor first." }];
  const { mandatePath, verdict, valuation, pillars, killCriteria, catalysts } = fields;
  const { low, high } = valuation?.fairValue ?? {};
  const unwritten = (kind: string, name: string, items: ReadonlyArray<{ readonly id: string; readonly text: { readonly text: string } }>) =>
    items.filter((i) => i.text.text === "").map(({ id }) => ({ message: `Nothing is written in ${name} ${id} yet.`, key: `${kind}:${id}` }));
  return [
    ...(mandatePath !== undefined && isMandatePath(mandatePath) ? [] : [{ message: "It has no Mandate." }]),
    ...(verdict ? [] : [{ message: "It has no verdict.", key: "verdict" }]),
    ...(valuation?.fairValue === null || (low && high)
      ? []
      : [{ message: low || high ? `Its fair value has no ${low ? "high" : "low"} end.` : "It has no valuation: a fair value, or that there is none.", key: "valuation" }]),
    ...(pillars.length > 0 ? [] : [{ message: "It has no Pillar." }]),
    ...(killCriteria.length > 0 ? [] : [{ message: "It has no Kill criterion." }]),
    ...unwritten("pillar", "Pillar", pillars),
    ...unwritten("killCriterion", "Kill criterion", killCriteria),
    ...unwritten("catalyst", "Catalyst", catalysts),
  ];
};

// ---- The prose's verdict -----------------------------------------------------------

const VERDICT = Verdict.literals.map((v) => v.replace("-", "[ -]")).join("|");
const STARTS = new RegExp(`^(${VERDICT})(?=\\s*(?:[.,;:(–—]|$)|\\s+with\\b)`, "i");
const LABELLED = /^(?:\*\*)?(?:(?:my|our|the)\s+)?verdict\s*(?:\*\*\s*:|:\s*\*\*|:)\s*(?:\*\*)?/i;
const LEVEL = "low|medium|high";
// Said of another day, or of what would have to happen.
const NOT_NOW = /\b(if|unless|until|when|would|could|above|below|not|never|why|was|were|from|previous(?:ly)?)\b/i;

/** The one word a text has of these; undefined with none, or with two that differ. */
const only = (text: string, pattern: string): string | undefined => {
  const found = new Set([...text.matchAll(new RegExp(pattern, "gi"))].map((m) => m.slice(1).find((g) => g !== undefined)!.toLowerCase().replace(" ", "-")));
  return found.size === 1 ? [...found][0] : undefined;
};

/**
 * The verdict the prose states, and the conviction with it: in bold at the start of a paragraph ("**BUY, low
 * conviction.**") or after "Verdict:". Anything less plain isn't taken for one: a wrong warning is worse than a missed one.
 */
export const proseCall = (text: string): { readonly verdict: Verdict; readonly conviction?: Conviction } | undefined => {
  for (const { title, from, to } of proseSections(text)) {
    if (/\b(chang|previous|earlier|histor)/i.test(title ?? "")) continue;
    for (const block of text.slice(from, to).replace(/<!--[\s\S]*?-->/g, "").split(/\r?\n[ \t]*(?:\r?\n)+/)) {
      const paragraph = block.replace(/^(?:\s*#{1,6}[ \t].*(?:\r?\n|$))+/, "").replace(/\[\^[^\]\s]+\]/g, "").trim();
      const labelled = LABELLED.exec(paragraph);
      const said = labelled ? paragraph.slice(labelled[0].length).split(/\r?\n/)[0]!.replaceAll("*", "") : /^\*\*([^*]+)\*\*/.exec(paragraph)?.[1];
      if (said === undefined) continue;
      const [first = "", second = ""] = said.replace(/\s+/g, " ").trim().split(/(?<=\.) /);
      const call = /^conviction\b/i.test(second) ? `${first} ${second}` : first;
      if (!STARTS.test(call) || NOT_NOW.test(call)) continue;
      const verdict = only(call, `\\b(${VERDICT})\\b`) as Verdict | undefined;
      if (verdict === undefined) continue;
      const between = new RegExp(`\\b(?:${LEVEL})\\s*(?:-|–|/|to|or|and)[\\s-]*(?:to[\\s-]+)?(?:${LEVEL})\\b`, "i").test(call);
      const conviction = between ? undefined : (only(call, `\\b(${LEVEL})[ -]conviction\\b|\\bconviction(?: is)?:? (${LEVEL})\\b`) as Conviction | undefined);
      return { verdict, ...(conviction ? { conviction } : {}) };
    }
  }
  return undefined;
};

// ---- The signed file ---------------------------------------------------------------

export interface Signing {
  readonly company: string;
  readonly version: number;
  readonly signedBy: string;
  readonly signedAt: string;
  readonly citations: CitationsAtSigning;
  /** What it rests on besides what `based_on` names: its proposal; a draft from blank, the notes it cites. */
  readonly basedOn: ReadonlyArray<string>;
}

/** The signed file a whole draft, proposal or changed signed file becomes. Everything else in it stays as it's written. */
export const signedText = (text: string, { company, version, signedBy, signedAt, citations, basedOn }: Signing): string => {
  const fields = readThesis(text);
  const list = (key: string) => (hasAt(text, [key]) ? {} : { [key]: [] });
  let now = setKeys(text, {
    kind: "thesis", ...(hasAt(text, ["company"]) ? {} : { company }), status: "signed", version,
    from_proposal: undefined, against_version: undefined, written_by: undefined, dismiss_reason: undefined,
    // Emptied at the desk: the format has an objection with a text, or none.
    ...(fields?.objection === undefined && hasAt(text, ["objection", "text"]) ? { objection: undefined } : {}),
    ...list("catalysts"), ...list("based_on"),
    signed_by: signedBy, signed_at: signedAt,
    citations_at_signing: { broken: citations.broken, to_check: citations.toCheck, unreachable: citations.unreachable, cannot_check: citations.cannotCheck },
  });
  now = addTo(now, "based_on", basedOn);
  if (!hasAt(now, ["valuation", "price"]) || fields?.valuation?.price?.value.text === "") now = setAt(now, ["valuation", "price"], null);
  if (!hasAt(now, ["valuation", "cites"])) now = setAt(now, ["valuation", "cites"], []);
  // Signing says the agent's suggestions are right.
  const suggested = [
    ...(fields?.pillars ?? []).map(({ id }) => ({ list: "pillars" as const, id })),
    ...(fields?.killCriteria ?? []).map(({ id }) => ({ list: "killCriteria" as const, id })),
  ];
  return applyTextChanges(now, confirmItems(now, suggested));
};
