/**
 * How a signed Thesis reads (docs/ui/slice-3.md#1-read-a-signed-thesis): its
 * marks in the order the page shows them, and its fields in words. Pure, so
 * every Client shows the same.
 */
import type { Citation, CitationsAtSigning, Conviction, FairValue, FieldCite, FieldText, Thesis, Valuation, Verdict } from "@capinaut/contracts";
import { allowed, type Allowed, refused } from "./allowed.ts";
import { marksInOrder, type MarkInText } from "./document-display.ts";
import type { TextRange } from "./text-range.ts";

/** A text of the structured fields as the page shows it, and where it is in the file. */
export interface FieldPassage extends FieldText {
  /** What the page calls the field: `Pillar p1`. */
  readonly name: string;
}

/** Every text of the structured fields the page shows, each on its own. */
export const thesisPassages = ({ valuation, pillars, killCriteria, objection, catalysts, questions }: Thesis): ReadonlyArray<FieldPassage> => {
  const named = (name: string, text: FieldText | undefined) => (text === undefined ? [] : [{ name, ...text }]);
  return [
    ...named("Fair value, low end", valuation?.fairValue?.low),
    ...named("Fair value, high end", valuation?.fairValue?.high),
    ...named("Price", valuation?.price?.value),
    ...named("Valuation method", valuation?.method),
    ...pillars.flatMap((p) => named(`Pillar ${p.id}`, p.text)),
    ...killCriteria.flatMap((k) => named(`Kill criterion ${k.id}`, k.text)),
    ...named("Strongest objection", objection?.text),
    ...catalysts.flatMap((c) => named(`Catalyst ${c.id}`, c.text)),
    ...questions.flatMap((q) => [...named("The agent’s question", q.question), ...named("What the agent assumed", q.assumed), ...named("Your answer", q.answer)]),
  ];
};

/**
 * Whether a selection's actions can be taken: in the prose, or within one field. Between two fields the file
 * holds more than the page shows, and the page shows them in another order.
 */
export const oneField = (passages: ReadonlyArray<FieldPassage>, bodyStart: number, { from, to }: TextRange): Allowed<true> =>
  from >= bodyStart || passages.some((p) => p.from <= from && to <= p.to) ? allowed(true) : refused("Select within one field, or in the full case");

/** The fields' citations in the order the page shows them, which is how the Host numbers them. */
const citesInOrder = ({ valuation, pillars, killCriteria, objection, catalysts }: Thesis): ReadonlyArray<FieldCite> =>
  [valuation, valuation?.price, ...pillars, ...killCriteria, objection, ...catalysts].flatMap((field) => field?.cites ?? []);

/** What the page says where a field's mark is, by the label's place in the file (`MarkInText.at`): the whole range for a fair value's. */
export const fieldSaysAt = ({ valuation, pillars, killCriteria, objection, catalysts }: Thesis, at: number): string | undefined => {
  const has = (field: { readonly cites: ReadonlyArray<FieldCite> } | undefined) => field?.cites.some((c) => c.at === at) === true;
  if (has(valuation)) {
    const { low, high, ...unit } = valuation?.fairValue ?? {};
    const range = [low?.text, high?.text].filter((end) => end !== undefined).join(" to ");
    return range === "" ? valuation?.method?.text : `Fair value ${range} ${fairValueUnit(unit)}`.trim();
  }
  const price = valuation?.price;
  if (has(price)) return ["Price", price?.value.text, price?.currency].filter(Boolean).join(" ");
  return [...pillars, ...killCriteria, ...(objection ? [objection] : []), ...catalysts].find(has)?.text.text;
};

/** The Thesis's markers in reading order, the fields' before the prose's (`marksInOrder`, for a page that starts with fields). */
export const thesisMarks = (file: { readonly text: string; readonly citations: ReadonlyArray<Citation>; readonly thesis: Thesis }): Array<MarkInText> => {
  const byId = new Map(file.citations.map((c) => [c.id, c]));
  const fields = citesInOrder(file.thesis).flatMap(({ label, at }): Array<MarkInText> => {
    const citation = byId.get(label);
    if (citation === undefined) return [];
    const own = citation.markers?.find((m) => m.at === at);
    const health = own?.health ?? citation.health;
    return [{ citation, at, ordinal: -1, ...(own ? { key: own.key } : {}), ...(health ? { health } : {}), ...(own?.stretch ? { stretch: own.stretch } : {}) }];
  });
  return [...fields, ...marksInOrder(file.text, file.citations)];
};

// ---- In words ------------------------------------------------------------------

const capitalised = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

/** "Strong buy". */
export const verdictWord = (verdict: Verdict): string => capitalised(verdict.replace("-", " "));
/** "low conviction". */
export const convictionWord = (conviction: Conviction): string => `${conviction} conviction`;

const plural = (n: number, one: string) => `${n} ${n === 1 ? one : `${one}s`}`;

/** "signed with 2 broken citations", or "signed with 3 problem citations: 2 broken, 1 to check"; undefined when it was signed with none. */
export const signedWith = (counts: CitationsAtSigning | undefined): string | undefined => {
  if (counts === undefined) return undefined;
  const { broken, toCheck, unreachable } = counts;
  const kinds = [
    { n: broken, one: `${plural(broken, "broken citation")}`, among: `${broken} broken` },
    { n: toCheck, one: `${plural(toCheck, "citation")} to check`, among: `${toCheck} to check` },
    { n: unreachable, one: `${plural(unreachable, "citation")} whose provider didn’t answer`, among: `${unreachable} whose provider didn’t answer` },
  ].filter((kind) => kind.n > 0);
  if (kinds.length === 0) return undefined;
  if (kinds.length === 1) return `signed with ${kinds[0]!.one}`;
  return `signed with ${plural(broken + toCheck + unreachable, "problem citation")}: ${kinds.map((kind) => kind.among).join(", ")}`;
};

/**
 * A date of the Thesis with its year: a day ("Feb 11, 2027") and a month ("April 2027") as written, whatever
 * the time zone; a moment (`signed_at`) as the day it was here. Anything else as it is ("H2 2027").
 */
export const thesisDate = (value: string, locale?: string): string => {
  const [, year, month, day, time] = /^(\d{4})-(\d{2})(?:-(\d{2})([T ].+)?)?$/.exec(value) ?? [];
  if (year === undefined) return value;
  const at = new Date(time !== undefined ? value : `${year}-${month}-${day ?? "01"}T00:00:00Z`);
  if (Number.isNaN(at.getTime())) return value;
  const zone = time === undefined ? { timeZone: "UTC" } : {};
  return new Intl.DateTimeFormat(locale, day === undefined ? { month: "long", year: "numeric", ...zone } : { month: "short", day: "numeric", year: "numeric", ...zone }).format(at);
};

/** When a Catalyst is expected: "Expected Feb 11, 2027", or the Thesis's own words ("During 2027"). */
export const expectedWords = (expected: string, locale?: string): string => {
  const date = thesisDate(expected, locale);
  return date === expected ? capitalised(expected) : `Expected ${date}`;
};

/** "EUR a share". */
export const fairValueUnit = ({ currency, per }: Pick<FairValue, "currency" | "per">): string =>
  [currency, per && `${per === "share" ? "a" : "per"} ${per}`].filter(Boolean).join(" ");

// ---- The bar --------------------------------------------------------------------

/** Where the price and the fair value range go on the bar, as shares of its width. */
export interface ValueBar {
  readonly low: number;
  readonly high: number;
  readonly price: number;
}

/** `1,264.50` and `12.70`; not `12,70`, which could be read two ways. */
const numberOf = (text: string | undefined): number | undefined =>
  text !== undefined && /^(\d+|\d{1,3}(,\d{3})+)(\.\d+)?$/.test(text) ? Number(text.replaceAll(",", "")) : undefined;

/** The price against the fair value range, drawn; undefined when the numbers can't be compared. */
export const valueBar = (valuation: Valuation | undefined): ValueBar | undefined => {
  const { fairValue, price } = valuation ?? {};
  const [low, high, at] = [numberOf(fairValue?.low?.text), numberOf(fairValue?.high?.text), numberOf(price?.value.text)];
  if (low === undefined || high === undefined || at === undefined || low > high) return undefined;
  if (fairValue?.currency !== undefined && price?.currency !== undefined && fairValue.currency !== price.currency) return undefined;
  const [least, most] = [Math.min(low, at), Math.max(high, at)];
  // Room at both ends, for the numbers under them.
  const room = (most - least) * 0.12 || 1;
  const place = (n: number) => (n - least + room) / (most - least + 2 * room);
  return { low: place(low), high: place(high), price: place(at) };
};
