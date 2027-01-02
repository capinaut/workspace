/**
 * Two Theses side by side: the analyst's draft and the agent's new proposal (docs/ui/slice-3.md#4-answer-the-agent-and-redraft),
 * or a signed version and another (#6-revise-it). Only what differs, field by field and section by section. Pure, so every Client shows the same.
 */
import type { Citation, DeskItem, Thesis, ThesisDocument } from "@capinaut/contracts";
import { DESK_GROUPS, deskSourceLabel } from "./desk-display.ts";
import { plainWords } from "./history-display.ts";
import { convictionWord, expectedWords, fairValueUnit, thesisDate, verdictWord } from "./thesis-display.ts";

/** A piece of one side's text; `changed`: the other side doesn't have it. */
export interface CompareSpan {
  readonly text: string;
  readonly changed: boolean;
}
export type ComparePart =
  /** `mine` or `theirs` is undefined where that side has nothing. */
  | { readonly _tag: "Differs"; readonly name?: string; readonly mine: ReadonlyArray<CompareSpan> | undefined; readonly theirs: ReadonlyArray<CompareSpan> | undefined }
  /** The sources only one side cites, and how many both do. */
  | { readonly _tag: "Sources"; readonly name: string; readonly mine: ReadonlyArray<string>; readonly theirs: ReadonlyArray<string>; readonly same: number }
  /** Paragraphs of a section both have. */
  | { readonly _tag: "Same"; readonly paragraphs: number };
export interface CompareItem {
  /** Its key at the desk. */
  readonly key: string;
  readonly name: string;
  /** Only one side has it. */
  readonly only?: "mine" | "theirs";
  readonly parts: ReadonlyArray<ComparePart>;
}
export interface CompareGroup {
  readonly name: string;
  readonly items: ReadonlyArray<CompareItem>;
}

type Side = Pick<ThesisDocument, "text" | "thesis" | "citations" | "desk" | "parts">;
const itemsOf = (side: Side): ReadonlyArray<DeskItem> => side.desk?.items ?? side.parts ?? [];

// ---- Texts ---------------------------------------------------------------------

/** The pairs of places where two lists say the same, in order, as many as there can be. */
const common = (a: ReadonlyArray<string>, b: ReadonlyArray<string>): ReadonlyArray<readonly [number, number]> => {
  const width = b.length + 1;
  const longest = new Uint32Array((a.length + 1) * width);
  for (let i = a.length - 1; i >= 0; i--)
    for (let j = b.length - 1; j >= 0; j--)
      longest[i * width + j] = a[i] === b[j] ? longest[(i + 1) * width + j + 1]! + 1 : Math.max(longest[(i + 1) * width + j]!, longest[i * width + j + 1]!);
  const pairs: Array<readonly [number, number]> = [];
  for (let i = 0, j = 0; i < a.length && j < b.length; )
    if (a[i] === b[j]) pairs.push([i++, j++]);
    else if (longest[(i + 1) * width + j]! >= longest[i * width + j + 1]!) i++;
    else j++;
  return pairs;
};

const whole = (text: string): ReadonlyArray<CompareSpan> => [{ text, changed: true }];
const wordsOf = (text: string) => text.match(/\s+|[^\s]+/g) ?? [];
/** About 2,000 words on each side: a longer paragraph is shown changed whole. */
const MOST_COMPARED = 4_000_000;

/** Two texts with the words only one of them has. Undefined when they've too little in common to read as one text changed. */
const wordSpans = (mine: string, theirs: string): readonly [ReadonlyArray<CompareSpan>, ReadonlyArray<CompareSpan>] | undefined => {
  const [a, b] = [wordsOf(mine), wordsOf(theirs)];
  if (a.length * b.length > MOST_COMPARED) return undefined;
  const pairs = common(a, b);
  const shared = pairs.filter(([i]) => a[i]!.trim() !== "").length;
  const words = (list: ReadonlyArray<string>) => list.filter((w) => w.trim() !== "").length;
  if (shared * 5 < Math.max(words(a), words(b)) * 2) return undefined;
  const spans = (list: ReadonlyArray<string>, same: ReadonlySet<number>): ReadonlyArray<CompareSpan> => {
    const out: Array<{ text: string; changed: boolean }> = [];
    list.forEach((word, i) => {
      // A space between two changed words is part of the change.
      const changed = !same.has(i) || (word.trim() === "" && i > 0 && i < list.length - 1 && !same.has(i - 1) && !same.has(i + 1));
      const last = out.at(-1);
      if (last?.changed === changed) last.text += word;
      else out.push({ text: word, changed });
    });
    return out;
  };
  return [spans(a, new Set(pairs.map(([i]) => i))), spans(b, new Set(pairs.map(([, j]) => j)))];
};

/** One text on both sides; no part when they say the same. */
const texts = (name: string | undefined, mine: string | undefined, theirs: string | undefined): ReadonlyArray<ComparePart> => {
  const [a, b] = [mine?.trim() || undefined, theirs?.trim() || undefined];
  if (a === b) return [];
  const spans = a !== undefined && b !== undefined ? wordSpans(a, b) : undefined;
  return [{ _tag: "Differs", ...(name === undefined ? {} : { name }), mine: spans?.[0] ?? (a && whole(a)) ?? undefined, theirs: spans?.[1] ?? (b && whole(b)) ?? undefined } as ComparePart];
};

// ---- Sources ---------------------------------------------------------------------

/** What a label stands for: two files can name the same source differently. */
const sourceOf = (side: Side) => {
  const byId = new Map(side.citations.map((c) => [c.id, c]));
  return (label: string): { readonly same: string; readonly title: string } => {
    const citation: Citation | undefined = byId.get(label);
    if (citation === undefined) return { same: `?${label}`, title: `[${label}]` };
    const { title, detail } = deskSourceLabel(citation);
    return { same: citation.text.replace(/^\[\^[^\]]+\]:\s*/, "").replace(/\s+/g, " ").trim(), title: detail ? `${title} · ${detail}` : title };
  };
};
type Source = ReturnType<ReturnType<typeof sourceOf>>;

/** The sources only one side cites; no part when both cite the same ones. */
const sources = (name: string, mine: ReadonlyArray<Source>, theirs: ReadonlyArray<Source>): ReadonlyArray<ComparePart> => {
  const [a, b] = [new Map(mine.map((s) => [s.same, s.title])), new Map(theirs.map((s) => [s.same, s.title]))];
  const only = (of: ReadonlyMap<string, string>, other: ReadonlyMap<string, string>) => [...of].flatMap(([same, title]) => (other.has(same) ? [] : [title]));
  const [ours, others] = [only(a, b), only(b, a)];
  return ours.length + others.length === 0 ? [] : [{ _tag: "Sources", name, mine: ours, theirs: others, same: a.size - ours.length }];
};

// ---- The prose --------------------------------------------------------------------

const MARK = /\[\^([^\]\s]+)\]/g;
interface Block {
  /** As it reads, without its marks. */
  readonly text: string;
  readonly cites: ReadonlyArray<Source>;
  /** Equal where the two say the same from the same sources. */
  readonly same: string;
}
/** A section's paragraphs; a list's items and a table's rows are each one. Its heading and the footnotes aren't among them. */
const blocksOf = (side: Side, item: DeskItem | undefined): ReadonlyArray<Block> => {
  const { from, to } = item?.range ?? { from: 0, to: 0 };
  const source = sourceOf(side);
  const blocks: Array<string> = [];
  let open = false;
  for (const line of side.text.slice(from, to).split(/\r?\n/)) {
    if (line.trim() === "" || /^\[\^[^\]]+\]:/.test(line) || /^\s*\|?[\s:|-]+\|?\s*$/.test(line)) open = false;
    else if (/^##? /.test(line) && blocks.length === 0) open = false;
    else if (open && !/^\s*(?:[-*+]|\d+[.)]|\||#{1,6}|>)/.test(line)) blocks[blocks.length - 1] += `\n${line}`;
    else {
      blocks.push(line);
      open = !/^\s*(?:\||#)/.test(line);
    }
  }
  return blocks.map((block) => {
    const cites = [...block.matchAll(MARK)].map((m) => source(m[1]!));
    const cells = /^\s*\|/.test(block) ? block.trim().replace(/^\||\|$/g, "").split("|").map((c) => c.trim()).join(" · ") : block;
    return { text: plainWords(cells.replace(MARK, "")), cites, same: block.replace(MARK, (_, label: string) => `[^${source(label).same}]`).replace(/\s+/g, " ").trim() };
  });
};

const sections = (mine: ReadonlyArray<Block>, theirs: ReadonlyArray<Block>): ReadonlyArray<ComparePart> => {
  const parts: Array<ComparePart> = [];
  const pairs = common(mine.map((b) => b.same), theirs.map((b) => b.same));
  let [i, j] = [0, 0];
  for (const [toI, toJ] of [...pairs, [mine.length, theirs.length] as const]) {
    // What was written in place of what, one after the other.
    for (; i < toI || j < toJ; i++, j++) {
      const [a, b] = [i < toI ? mine[i] : undefined, j < toJ ? theirs[j] : undefined];
      if (a !== undefined && b !== undefined && a.text === b.text) parts.push(...sources(`Sources of “${a.text.length > 60 ? `${a.text.slice(0, 60).trimEnd()}…` : a.text}”`, a.cites, b.cites));
      else parts.push(...texts(undefined, a?.text, b?.text));
    }
    [i, j] = [toI, toJ];
    if (toI >= mine.length && toJ >= theirs.length) break;
    const last = parts.at(-1);
    if (last?._tag === "Same") parts[parts.length - 1] = { _tag: "Same", paragraphs: last.paragraphs + 1 };
    else parts.push({ _tag: "Same", paragraphs: 1 });
    i++;
    j++;
  }
  return parts.some((p) => p._tag !== "Same") ? parts : [];
};

// ---- The items --------------------------------------------------------------------

const KILL_WORD = { clear: "Clear", watch: "Watch", triggered: "Triggered" } as const;

const byId = <A extends { readonly id: string }>(list: ReadonlyArray<A>, id: string | undefined) => list.find((x) => x.id === id);
const fairValueOf = ({ valuation }: Thesis) => {
  const fair = valuation?.fairValue;
  if (fair === undefined) return undefined;
  const range = [fair?.low?.text, fair?.high?.text].filter(Boolean).join(" to ");
  return fair === null ? "No fair value" : range === "" ? undefined : `${range} ${fairValueUnit(fair)}`.trim();
};
const priceOf = ({ valuation }: Thesis) => {
  const price = valuation?.price;
  return price ? [price.value.text, price.currency, price.date && `on ${thesisDate(price.date)}`].filter(Boolean).join(" ") : undefined;
};

/** What differs in one item that both sides may have. */
const partsOf = (item: DeskItem, mine: Side, theirs: Side): ReadonlyArray<ComparePart> => {
  const [a, b] = [mine.thesis, theirs.thesis];
  const cited = (side: Side, cites: ReadonlyArray<{ readonly label: string }> | undefined) => (cites ?? []).map((c) => sourceOf(side)(c.label));
  switch (item.kind) {
    case "question":
      return [];
    case "verdict":
      return [
        ...texts("Verdict", a.verdict && verdictWord(a.verdict), b.verdict && verdictWord(b.verdict)),
        ...texts("Conviction", a.conviction && convictionWord(a.conviction), b.conviction && convictionWord(b.conviction)),
      ];
    case "valuation":
      return [
        ...texts("Fair value", fairValueOf(a), fairValueOf(b)),
        ...texts("Price", priceOf(a), priceOf(b)),
        ...texts("How it’s worked out", a.valuation?.method?.text, b.valuation?.method?.text),
        ...sources("Sources", cited(mine, [...(a.valuation?.cites ?? []), ...(a.valuation?.price?.cites ?? [])]), cited(theirs, [...(b.valuation?.cites ?? []), ...(b.valuation?.price?.cites ?? [])])),
      ];
    case "objection":
      return [...texts(undefined, a.objection?.text.text, b.objection?.text.text), ...sources("Sources", cited(mine, a.objection?.cites), cited(theirs, b.objection?.cites))];
    case "pillar": {
      const [p, q] = [byId(a.pillars, item.id), byId(b.pillars, item.id)];
      return [...texts(undefined, p?.text.text, q?.text.text), ...sources("Sources", cited(mine, p?.cites), cited(theirs, q?.cites))];
    }
    case "killCriterion": {
      const [p, q] = [byId(a.killCriteria, item.id), byId(b.killCriteria, item.id)];
      return [
        ...texts(undefined, p?.text.text, q?.text.text),
        ...texts("Status", p?.status && KILL_WORD[p.status], q?.status && KILL_WORD[q.status]),
        ...sources("Sources", cited(mine, p?.cites), cited(theirs, q?.cites)),
      ];
    }
    case "catalyst": {
      const [p, q] = [byId(a.catalysts, item.id), byId(b.catalysts, item.id)];
      return [
        ...texts(undefined, p?.text.text, q?.text.text),
        ...texts("When", p?.expected && expectedWords(p.expected), q?.expected && expectedWords(q.expected)),
        ...sources("Sources", cited(mine, p?.cites), cited(theirs, q?.cites)),
      ];
    }
    case "section": {
      const at = (side: Side) => itemsOf(side).find((i) => i.key === item.key);
      return sections(blocksOf(mine, at(mine)), blocksOf(theirs, at(theirs)));
    }
  }
};

const NAMES: Partial<Record<DeskItem["kind"], string>> = { verdict: "The verdict", valuation: "Valuation", objection: "Strongest objection" };

/**
 * What differs between two Theses, in the desk's order: the analyst's draft and a proposal, or a signed version and what
 * would come after it. Of the agent's questions, only those the first doesn't have, as the analyst's answers stay
 * whichever is picked; with `answers`, where both are the analyst's, what they answered too.
 */
export const compareTheses = (mine: Side, theirs: Side, { answers = false }: { readonly answers?: boolean } = {}): ReadonlyArray<CompareGroup> => {
  const [ours, others] = [itemsOf(mine), itemsOf(theirs)];
  const asked = new Set(mine.thesis.questions.map((q) => q.question.text));
  return DESK_GROUPS.flatMap(({ name, kinds }): Array<CompareGroup> => {
    if (kinds.includes("question")) {
      const items = theirs.thesis.questions
        .filter((q) => !asked.has(q.question.text))
        .map((q): CompareItem => ({
          key: `question:${q.id}`, name: q.id, only: "theirs",
          parts: [...texts(undefined, undefined, q.question.text), ...texts("It assumed", undefined, q.assumed?.text)],
        }));
      const answered = !answers ? [] : mine.thesis.questions.flatMap((q): Array<CompareItem> => {
        const now = theirs.thesis.questions.find((o) => o.question.text === q.question.text);
        const parts = now === undefined ? [] : texts("Your answer", q.answer?.text, now.answer?.text);
        return parts.length === 0 ? [] : [{ key: `question:${q.id}`, name: q.question.text, parts }];
      });
      return [...(answered.length === 0 ? [] : [{ name: "Your answers", items: answered }]), ...(items.length === 0 ? [] : [{ name: "New questions", items }])];
    }
    const here = ours.filter((i) => kinds.includes(i.kind));
    const only = others.filter((i) => kinds.includes(i.kind) && !here.some((h) => h.key === i.key));
    const items = [...here, ...only].flatMap((item): Array<CompareItem> => {
      const parts = partsOf(item, mine, theirs);
      if (parts.length === 0) return [];
      const inTheirs = others.some((i) => i.key === item.key);
      const side = only.includes(item) ? "theirs" : inTheirs ? undefined : "mine";
      return [{ key: item.key, name: NAMES[item.kind] ?? (item.kind === "section" ? (item.title ?? "Opening") : (item.id ?? "")), ...(side ? { only: side } : {}), parts }];
    });
    return items.length === 0 ? [] : [{ name, items }];
  });
};
