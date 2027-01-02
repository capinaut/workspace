/**
 * The review desk in words and order (docs/ui/slice-3.md#3-go-through-the-draft-at-the-desk):
 * what each item is called, what it cites, how far the analyst is, and which
 * item comes next. Pure, so every Client shows the same.
 */
import type { Citation, Conviction, Desk, DeskItem, FieldCite, FieldText, KillStatus, Thesis, ThesisEdit, ThesisItems, Verdict } from "@capinaut/contracts";
import type { MarkInText } from "./document-display.ts";
import { sourceLabel, type SourceLabel } from "./note-display.ts";
import { convictionWord, verdictWord } from "./thesis-display.ts";

/** The list's groups, in the desk's order. `list`: one that items are added to. */
export const DESK_GROUPS: ReadonlyArray<{ readonly name: string; readonly kinds: ReadonlyArray<DeskItem["kind"]>; readonly list?: ThesisItems; readonly add?: string }> = [
  { name: "The agent’s questions", kinds: ["question"] },
  { name: "The call", kinds: ["verdict", "valuation", "objection"] },
  { name: "Pillars", kinds: ["pillar"], list: "pillars", add: "Add a Pillar" },
  { name: "Kill criteria", kinds: ["killCriterion"], list: "killCriteria", add: "Add a Kill criterion" },
  { name: "Catalysts", kinds: ["catalyst"], list: "catalysts", add: "Add a Catalyst" },
  { name: "The full case", kinds: ["section"] },
];

/** What an item of one of the lists is called by itself, and its key at the desk. */
export const deskItemKey: Record<ThesisItems, (id: string) => string> = {
  pillars: (id) => `pillar:${id}`,
  killCriteria: (id) => `killCriterion:${id}`,
  catalysts: (id) => `catalyst:${id}`,
};

/** A list item's fields by its id; the first, if the file has two of them. */
const byId = <A extends { readonly id: string }>(list: ReadonlyArray<A>, id: string | undefined): A | undefined => list.find((x) => x.id === id);

/** An item's line in the list. */
export const deskItemName = (item: DeskItem, thesis: Thesis): string => {
  switch (item.kind) {
    case "question":
      return byId(thesis.questions, item.id)?.question.text || "Question";
    case "verdict":
      return [thesis.verdict ? verdictWord(thesis.verdict) : "No verdict", thesis.conviction && convictionWord(thesis.conviction)].filter(Boolean).join(", ");
    case "valuation": {
      const { low, high } = thesis.valuation?.fairValue ?? {};
      const range = [low?.text, high?.text].filter(Boolean).join("–");
      return range !== "" ? `Fair value ${range}` : thesis.valuation?.fairValue === null ? "No fair value" : "Valuation";
    }
    case "objection":
      return "Strongest objection";
    case "pillar":
      return byId(thesis.pillars, item.id)?.text.text || "Nothing written yet";
    case "killCriterion":
      return byId(thesis.killCriteria, item.id)?.text.text || "Nothing written yet";
    case "catalyst":
      return byId(thesis.catalysts, item.id)?.text.text || "Nothing written yet";
    case "section":
      return item.title ?? "Opening";
  }
};

/** Where a field item's citations are in the file, by their labels' places. */
const citedAt = (item: DeskItem, thesis: Thesis): ReadonlyArray<number> => {
  const { valuation, objection } = thesis;
  const cites =
    item.kind === "valuation"
      ? [...(valuation?.cites ?? []), ...(valuation?.price?.cites ?? [])]
      : item.kind === "objection"
        ? objection?.cites
        : item.kind === "pillar"
          ? byId(thesis.pillars, item.id)?.cites
          : item.kind === "killCriterion"
            ? byId(thesis.killCriteria, item.id)?.cites
            : item.kind === "catalyst"
              ? byId(thesis.catalysts, item.id)?.cites
              : undefined;
  return (cites ?? []).map((c) => c.at);
};

/** The marks of an item, in the file's order (`order` is `thesisMarks`). */
export const deskItemMarks = (item: DeskItem, thesis: Thesis, order: ReadonlyArray<MarkInText>): ReadonlyArray<MarkInText> => {
  if (item.kind === "section") {
    const { from, to } = item.range ?? { from: 0, to: 0 };
    return order.filter((m) => m.ordinal >= 0 && from <= m.at && m.at < to);
  }
  const at = new Set(citedAt(item, thesis));
  return order.filter((m) => at.has(m.at));
};

const WEIGHT: Partial<Record<string, number>> = { broken: 0, toCheck: 1 };
/** A citation the analyst should look at. */
export const isProblem = (mark: MarkInText): boolean => WEIGHT[mark.health?.state ?? ""] !== undefined;

/**
 * What an item rests on: each source once for each state its marks here are in, the broken ones first, then the ones
 * to check, then as the item cites them.
 */
export const restsOn = (marks: ReadonlyArray<MarkInText>): ReadonlyArray<MarkInText> => {
  const seen = new Set<string>();
  const once = marks.filter((m) => {
    const key = `${m.citation.id}\u0000${m.health?.state ?? ""}`;
    return seen.has(key) ? false : (seen.add(key), true);
  });
  const weight = (m: MarkInText) => WEIGHT[m.health?.state ?? ""] ?? 2;
  return [...once].sort((a, b) => weight(a) - weight(b));
};

/** A source as the desk names it: a calc by what it works out, when its footnote says. */
export const deskSourceLabel = (citation: Citation): SourceLabel => {
  const label = sourceLabel(citation);
  const title = citation.kind === "calc" ? citation.fields["title"] : undefined;
  return title ? { title, ...(label.detail ? { detail: `Calculation ${label.detail.replace(/^.*#/, "")}` } : {}) } : label;
};

/** "12 of 32 reviewed": one marked right, or edited, is. Of a draft made from a signed version, "3 changed from v1", and what's still open: questions, and what's added and not written yet. */
export const deskProgress = ({ items, revises }: Desk): { readonly reviewed: number; readonly total: number; readonly text: string } => {
  const reviewed = items.filter((i) => i.state !== undefined).length;
  const left = items.length - reviewed;
  const text =
    revises === undefined
      ? `${reviewed} of ${items.length} reviewed`
      : `${revises.changed === 0 ? "Nothing" : revises.changed} changed from v${revises.version}${left > 0 ? ` · ${left} open` : ""}`;
  return { reviewed, total: items.length, text };
};

/** "1 citation to check", "2 broken citations, 1 to check"; undefined when there are none. Each marker counts, as Review flagged opens them. */
export const deskProblems = (order: ReadonlyArray<MarkInText>): { readonly text: string; readonly broken: boolean } | undefined => {
  const count = (state: string) => order.filter((m) => m.health?.state === state).length;
  const [broken, toCheck] = [count("broken"), count("toCheck")];
  if (broken + toCheck === 0) return undefined;
  const citations = (n: number) => (n === 1 ? "citation" : "citations");
  const text =
    broken === 0 ? `${toCheck} ${citations(toCheck)} to check` : `${broken} broken ${citations(broken)}${toCheck > 0 ? `, ${toCheck} to check` : ""}`;
  return { text, broken: broken > 0 };
};

/** "Checking 3 citations…": a desk with nothing flagged yet isn't one with nothing to check. */
export const deskChecking = (order: ReadonlyArray<MarkInText>): string | undefined => {
  const n = order.filter((m) => m.health?.state === "checking").length;
  return n === 0 ? undefined : `Checking ${n} ${n === 1 ? "citation" : "citations"}…`;
};

/** The next item that isn't reviewed, after the one at `index` and then from the top; undefined when it's the only one left, or none is. */
export const nextOpenItem = (items: ReadonlyArray<DeskItem>, index: number): DeskItem | undefined =>
  [...items.slice(index + 1), ...items.slice(0, Math.max(0, index))].find((i) => i.state === undefined);

/**
 * The item in view: the one with this key; once it's gone (a removed Pillar, a renamed section), the one in its place.
 */
export const deskItemAt = (items: ReadonlyArray<DeskItem>, at: { readonly key: string | undefined; readonly index: number }): { readonly item: DeskItem; readonly index: number } | undefined => {
  const found = items.findIndex((i) => i.key === at.key);
  const index = found >= 0 ? found : Math.min(at.index, items.length - 1);
  const item = items[index];
  return item === undefined ? undefined : { item, index };
};

/**
 * A file's prose with all but one section blanked, at the same places: drawn by itself, its selections and marks are
 * still the file's. `keep`: the ranges that stay, the section's and the footnotes'.
 */
export const onlySection = (text: string, bodyStart: number, keep: ReadonlyArray<{ readonly from: number; readonly to: number }>): string => {
  const blank = (from: number, to: number) => text.slice(from, to).replace(/[^\r\n]/g, " ");
  let out = "";
  let at = bodyStart;
  for (const { from, to } of [...keep].sort((a, b) => a.from - b.from)) {
    if (to <= at) continue;
    const start = Math.max(at, from);
    out += blank(at, start) + text.slice(start, to);
    at = to;
  }
  return out + blank(at, text.length);
};

// A text that isn't in the file yet has no place in it.
const typedText = (text: string, was: FieldText | undefined): FieldText => ({ from: was?.from ?? 0, to: was?.to ?? 0, text });
const optional = (text: string, was: FieldText | undefined): FieldText | undefined => (text.trim() === "" ? undefined : typedText(text, was));
const relabelled = (labels: ReadonlyArray<string>, was: ReadonlyArray<FieldCite> = []): ReadonlyArray<FieldCite> =>
  labels.map((label) => was.find((c) => c.label === label) ?? { label, at: -1 });

/** The Thesis as it will be once the Host has these changes: the page shows what was typed at once. */
export const withEdits = (thesis: Thesis, edits: Iterable<ThesisEdit>): Thesis => {
  let now = thesis;
  for (const edit of edits) now = withEdit(now, edit);
  return now;
};
const withEdit = (thesis: Thesis, edit: ThesisEdit): Thesis => {
  const valuation = thesis.valuation ?? { cites: [] };
  const price = valuation.price ?? { value: typedText("", undefined), cites: [] };
  const fairValue = valuation.fairValue ?? {};
  const inList = (list: ThesisItems, id: string, change: (item: any) => object | undefined): Thesis => ({
    ...thesis,
    [list]: (thesis[list] as ReadonlyArray<{ readonly id: string }>).flatMap((item) => {
      const changed = item.id === id ? change(item) : item;
      return changed === undefined ? [] : [changed];
    }),
  });
  switch (edit._tag) {
    case "SetField": {
      const { field, value } = edit;
      const word = value === "" ? undefined : value;
      switch (field) {
        case "verdict":
          return { ...thesis, verdict: word as Verdict | undefined };
        case "conviction":
          return { ...thesis, conviction: word as Conviction | undefined };
        case "objection":
          return { ...thesis, objection: value.trim() === "" ? undefined : { cites: [], ...thesis.objection, text: typedText(value, thesis.objection?.text) } };
        case "method":
          return { ...thesis, valuation: { ...valuation, method: optional(value, valuation.method) } };
        case "low":
        case "high":
          return { ...thesis, valuation: { ...valuation, fairValue: { ...fairValue, [field]: optional(value, fairValue[field]) } } };
        case "currency":
        case "per":
          return { ...thesis, valuation: { ...valuation, fairValue: { ...fairValue, [field]: word } } };
        case "price":
          return { ...thesis, valuation: { ...valuation, price: { ...price, value: typedText(value, price.value) } } };
        case "priceCurrency":
          return { ...thesis, valuation: { ...valuation, price: { ...price, currency: word } } };
        case "priceDate":
          return { ...thesis, valuation: { ...valuation, price: { ...price, date: word } } };
      }
    }
    case "SetNoFairValue":
      return { ...thesis, valuation: { ...valuation, fairValue: edit.none ? null : undefined } };
    case "SetItem":
      return inList(edit.list, edit.id, ({ suggested: _, ...item }) => ({
        ...item,
        ...(edit.field === "text"
          ? { text: typedText(edit.value, item.text) }
          : edit.field === "status"
            ? { status: (edit.value || undefined) as KillStatus | undefined }
            : { expected: edit.value || undefined }),
      }));
    case "SetCites": {
      const { of, labels } = edit;
      if (of === "valuation") return { ...thesis, valuation: { ...valuation, cites: relabelled(labels, valuation.cites) } };
      if (of === "price") return { ...thesis, valuation: { ...valuation, price: { ...price, cites: relabelled(labels, price.cites) } } };
      if (of === "objection") return thesis.objection === undefined ? thesis : { ...thesis, objection: { ...thesis.objection, cites: relabelled(labels, thesis.objection.cites) } };
      return inList(of.list, of.id, ({ suggested: _, ...item }) => ({ ...item, cites: relabelled(labels, item.cites) }));
    }
    case "RemoveItem":
      return inList(edit.list, edit.id, () => undefined);
    case "AddItem":
      return thesis;
    case "SetAnswer":
    case "SkipQuestion": {
      const said = edit._tag === "SetAnswer" && edit.answer.trim() !== "" ? edit.answer : undefined;
      return {
        ...thesis,
        questions: thesis.questions.map(({ answer: was, answeredAt, ...q }) =>
          q.id !== edit.id
            ? { ...q, ...(was === undefined ? {} : { answer: was }), ...(answeredAt === undefined ? {} : { answeredAt }) }
            : said !== undefined
              ? { ...q, status: "answered", answer: typedText(said, was), ...(answeredAt === undefined ? {} : { answeredAt }) }
              : { ...q, status: edit._tag === "SkipQuestion" && edit.skip ? "skipped" : "open" },
        ),
      };
    }
  }
};

/** Why the Host didn't change, start, discard or dismiss. */
export const draftProblem = (error: { readonly _tag: string; readonly reason?: string }): string => {
  switch (error._tag) {
    case "Disconnected":
      return "The Host isn’t connected.";
    case "MandateNotFound":
      return "That Mandate isn’t in your research folder any more.";
    case "ThesisDraftEditRefused":
      switch (error.reason) {
        case "draftExists":
          return "You have a draft for this Mandate already.";
        case "notOpen":
          return "It isn’t open any more: it was accepted, dismissed, discarded or deleted.";
        case "unreadable":
          return "The fields at the top of the file can’t be read. Fix them in a text editor first.";
        case "notFound":
          return "That item isn’t in the file any more.";
        case "badValue":
          return "The field doesn’t take this value.";
      }
  }
  return "The Host couldn’t do it.";
};
