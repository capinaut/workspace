import { createHash } from "node:crypto";
import { applyTextChanges, codeAt, type DeskItem, footnoteDefinitions, type Thesis, type ThesisItems } from "@capinaut/contracts";
import { frontMatterEnd } from "./front-matter.ts";
import { type Answered, confirmItems, setKeys } from "./thesis-edit.ts";
import { readThesis } from "./thesis-file.ts";

// What the analyst goes through at the review desk (docs/ui/slice-3.md#3-the-review-desk): a proposal or a draft as a
// list of items, which of them the analyst changed or said are right, and the text a draft starts with.

/** An item, and what it says: two that say the same are equal, wherever they're written and however YAML quotes them. */
export interface DeskPart extends Omit<DeskItem, "state"> {
  readonly says: string;
}

const LIST_OF: Partial<Record<DeskItem["kind"], ThesisItems>> = { pillar: "pillars", killCriterion: "killCriteria", catalyst: "catalysts" };

interface Section {
  readonly title?: string;
  readonly from: number;
  readonly to: number;
  readonly empty: boolean;
}

/**
 * The prose's sections: each `##` heading with what follows it, after what comes before the first (the title and the
 * opening). The footnotes at the end of the file are in none.
 */
export const proseSections = (text: string): ReadonlyArray<Section> => {
  const start = frontMatterEnd(text);
  let end = text.length;
  for (const { from, to } of footnoteDefinitions(text).reverse()) {
    if (from < start || text.slice(to, end).replace(/<!--[\s\S]*?-->/g, "").trim() !== "") break;
    end = from;
  }
  const inCode = codeAt(text);
  const headings = [...text.slice(start, end).matchAll(/^##[ \t]+(.+?)[ \t]*#*[ \t]*\r?$/gm)].map((m) => ({ at: start + m.index, title: m[1]! })).filter(({ at }) => !inCode(at));
  const opening = text.slice(start, headings[0]?.at ?? end);
  const title = /^#[ \t]+(.+?)[ \t]*#*[ \t]*\r?$/m.exec(opening)?.[1];
  const nothing = (section: string) => section.replace(/^#{1,2}[ \t].*$/m, "").trim() === "";
  return [
    ...(opening.trim() === "" && headings.length > 0 ? [] : [{ ...(title ? { title } : {}), from: start, to: headings[0]?.at ?? end, empty: nothing(opening) }]),
    ...headings.map(({ at, title }, i) => {
      const to = headings[i + 1]?.at ?? end;
      return { title, from: at, to, empty: nothing(text.slice(at, to)) };
    }),
  ];
};

const labels = (field: { readonly cites: ReadonlyArray<{ readonly label: string }> } | undefined) => field?.cites.map((c) => c.label) ?? [];

/** Every item of a proposal or a draft, in the desk's order; none when its fields can't be read. */
export const deskParts = (text: string): ReadonlyArray<DeskPart> => {
  const fields = readThesis(text);
  if (fields === undefined) return [];
  const { verdict, conviction, valuation, objection } = fields;
  const part = (kind: DeskItem["kind"], id: string | undefined, says: ReadonlyArray<unknown>, empty: boolean): DeskPart => ({
    key: id === undefined ? kind : `${kind}:${id}`, kind, ...(id === undefined ? {} : { id }), empty, says: JSON.stringify(says),
  });
  const { method, fairValue, price } = valuation ?? {};
  const seen = new Map<string, number>();
  return [
    ...fields.questions.map((q) => part("question", q.id, [q.question.text, q.assumed?.text, q.answer?.text, q.status], false)),
    part("verdict", undefined, [verdict, conviction], verdict === undefined),
    part(
      "valuation", undefined,
      [method?.text, fairValue && [fairValue.low?.text, fairValue.high?.text, fairValue.currency, fairValue.per], fairValue === null, price && [price.value.text, price.currency, price.date, labels(price)], labels(valuation)],
      !method && !fairValue?.low && !fairValue?.high && fairValue !== null,
    ),
    part("objection", undefined, [objection?.text.text, labels(objection)], objection === undefined),
    ...fields.pillars.map((p) => part("pillar", p.id, [p.text.text, labels(p)], p.text.text === "")),
    ...fields.killCriteria.map((k) => part("killCriterion", k.id, [k.text.text, k.status, labels(k)], k.text.text === "")),
    ...fields.catalysts.map((c) => part("catalyst", c.id, [c.text.text, c.expected, labels(c)], c.text.text === "")),
    ...proseSections(text).map(({ title, from, to, empty }, i): DeskPart => {
      const name = `section:${i === 0 && !text.startsWith("## ", from) ? "" : (title ?? "").toLowerCase()}`;
      const n = (seen.get(name) ?? 0) + 1;
      seen.set(name, n);
      return { key: n === 1 ? name : `${name}#${n}`, kind: "section", ...(title ? { title } : {}), range: { from, to }, empty, says: text.slice(from, to).replace(/\s+/g, " ").trim() };
    }),
  ];
};

/** What's kept of an item marked right: it's right as long as it says the same. */
export const deskPrint = (part: DeskPart): string => createHash("sha256").update(part.says).digest("hex").slice(0, 16);

/**
 * The items with what the analyst did to each. `before`: the proposal the draft was made from, as it's written; null for a
 * draft from blank, where all that's written is theirs; undefined for a proposal. `right`: what was marked right.
 * `signed`: the signed version it revises, in place of a proposal: what still says the same was signed.
 */
export const deskItems = (text: string, before: string | null | undefined, right: Readonly<Record<string, string>>, signed = false): ReadonlyArray<DeskItem> => {
  const was = typeof before === "string" ? new Map(deskParts(before).map((p) => [p.key, p.says])) : undefined;
  const questions = new Map(readThesis(text)?.questions.map((q) => [`question:${q.id}`, q.status]));
  return deskParts(text).map((part) => {
    const { says, ...item } = part;
    if (part.kind === "question") {
      const status = questions.get(part.key);
      return { ...item, ...(status === "answered" || status === "skipped" ? { state: status } : {}) };
    }
    const edited = before === undefined ? false : was === undefined ? !part.empty : was.get(part.key) !== says;
    // One added and not written in yet isn't done.
    const state = edited && !part.empty ? "edited" : edited ? undefined : right[part.key] === deskPrint(part) ? "right" : signed && !part.empty ? "signed" : undefined;
    return { ...item, ...(state ? { state } : {}) };
  });
};

/** How many items of a draft differ from the signed version it was made from: changed, written since, or taken out. */
export const changedFrom = (text: string, signed: string): number => {
  const [now, was] = [deskParts(text), new Map(deskParts(signed).map((p) => [p.key, p.says]))];
  const keys = new Set(now.map((p) => p.key));
  return now.filter((p) => was.get(p.key) !== p.says && (was.has(p.key) || !p.empty)).length + [...was.keys()].filter((key) => !keys.has(key)).length;
};

/** Of a draft and the proposal it was made from: what the analyst's edits would change, as both have it. */
const withoutAnswers = (text: string): string => {
  const bare = setKeys(text, { kind: undefined, status: undefined, from_proposal: undefined, written_by: undefined, dismiss_reason: undefined, questions: undefined });
  const every = listItemsOf(deskParts(text).map((p) => p.key));
  return applyTextChanges(bare, confirmItems(bare, every)).replace(/\s+/g, " ").trim();
};
/**
 * Whether the analyst has changed a draft from the proposal it was made from, its footnotes too. Their answers to the
 * agent's questions, and what they said is right, aren't changes.
 */
export const isEdited = (draft: string, proposal: string | undefined): boolean => proposal === undefined || withoutAnswers(draft) !== withoutAnswers(proposal);

/** The questions of a draft the analyst answered or skipped. */
export const answersIn = (text: string): ReadonlyArray<Answered> =>
  (readThesis(text)?.questions ?? []).flatMap(({ id, question, assumed, changesVerdict, answer, status, answeredAt }) =>
    status === "answered" || status === "skipped" ? [{ id, question: question.text, assumed: assumed?.text, changesVerdict, answer: answer?.text, status, answeredAt }] : [],
  );

/** The analyst's answers in a draft that another text doesn't have. */
export const answersMissing = (draft: string, text: string): ReadonlyArray<Answered> => {
  const has = new Set(answersIn(text).map((a) => JSON.stringify([a.question, a.answer])));
  return answersIn(draft).filter((a) => a.status === "answered" && !has.has(JSON.stringify([a.question, a.answer])));
};

/** The Thesis as the page shows it: what the analyst said is right is no longer only the agent's suggestion. */
export const withoutConfirmed = (thesis: Thesis, items: ReadonlyArray<DeskItem>): Thesis => {
  const right = new Set(items.flatMap((i) => (i.state === undefined ? [] : [i.key])));
  const seen = <A extends { readonly id: string; readonly suggested?: boolean | undefined }>(kind: DeskItem["kind"], list: ReadonlyArray<A>) =>
    list.map((item) => {
      if (!item.suggested || !right.has(`${kind}:${item.id}`)) return item;
      const { suggested: _, ...rest } = item;
      return rest as A;
    });
  return { ...thesis, pillars: seen("pillar", thesis.pillars), killCriteria: seen("killCriterion", thesis.killCriteria) };
};

/** The items of a list among these keys, for `confirmItems`. */
export const listItemsOf = (keys: ReadonlyArray<string>) =>
  keys.flatMap((key) => {
    const [kind, id] = [key.slice(0, key.indexOf(":")), key.slice(key.indexOf(":") + 1)];
    const list = LIST_OF[kind as DeskItem["kind"]];
    return list === undefined ? [] : [{ list, id }];
  });

/** The draft a proposal becomes (FORMAT.md §3.7): the agent's text, with what says whose and what it is changed. `right`: what the analyst has marked right in it. */
export const draftOfProposal = (text: string, path: string, right: ReadonlyArray<string>): string => {
  const draft = setKeys(text, { kind: "thesis-draft", status: "draft", from_proposal: path, written_by: undefined });
  return applyTextChanges(draft, confirmItems(draft, listItemsOf(right)));
};

/** The draft a signed version becomes, to revise it. */
export const draftOfSigned = (text: string, version: number): string =>
  setKeys(text, { kind: "thesis-draft", status: "draft", version: undefined, against_version: version, signed_by: undefined, signed_at: undefined, citations_at_signing: undefined });

/** An empty draft for a Mandate. `againstVersion`: the signed version it would replace. */
export const blankDraft = (input: { readonly dossierId: string; readonly name: string; readonly mandatePath: string; readonly againstVersion?: number | undefined }): string =>
  [
    "---", "kind: thesis-draft", `company: ${input.dossierId}`, `mandate: ${input.mandatePath}`, "status: draft",
    ...(input.againstVersion === undefined ? [] : [`against_version: ${input.againstVersion}`]),
    "pillars: []", "catalysts: []", "kill_criteria: []", "questions: []", "---", "",
    `# ${input.name}: Thesis`, "", "## The case", "", "## Main risks", "", "## What would change the verdict", "",
  ].join("\n");

