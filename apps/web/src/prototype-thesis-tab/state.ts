/** PROTOTYPE (throwaway): the Thesis tab's state, in memory. Reloading resets it. Rules from #122 and #123. */
import { useSyncExternalStore } from "react";
import raw from "./data.json" with { type: "json" };

export type CheckState = "verified" | "toCheck" | "broken" | "couldntCheck" | "unreachable";
export interface Source {
  readonly kind: string; readonly title: string; readonly where: string; readonly detail: string;
  readonly state: CheckState; readonly marks: ReadonlyArray<CheckState>; readonly formula?: string; readonly result?: string;
}
export interface Item { readonly id: string; readonly text: string; readonly cites: ReadonlyArray<string>; readonly status?: string; readonly expected?: string; readonly suggested?: boolean; readonly where?: string }
export interface Question { readonly id: string; readonly question: string; readonly assumed: string; readonly changes: boolean; readonly answer: string; readonly status: "open" | "answered" | "skipped" }
export interface Thesis {
  readonly dossier: string; readonly mandate: string; readonly mandateName: string; readonly verdict: string; readonly conviction: string;
  readonly valuation: { readonly method: string; readonly low: string; readonly high: string; readonly currency: string; readonly price: string; readonly priceDate: string; readonly priceCite: string; readonly cites: ReadonlyArray<string> };
  readonly pillars: ReadonlyArray<Item>; readonly catalysts: ReadonlyArray<Item>; readonly kill: ReadonlyArray<Item>;
  readonly objection: { readonly text: string; readonly cites: ReadonlyArray<string> };
  readonly questions: ReadonlyArray<Question>; readonly prose: string; readonly sources: Readonly<Record<string, Source>>; readonly cutoff: string;
  /** What its text is called where a citation says where it stands; a Decision reuses this shape (prototype-decision/). */
  readonly proseName?: string;
}
export interface Signed { readonly version: number; readonly at: string; readonly thesis: Thesis; readonly problems: number; readonly blank?: boolean }
export interface Proposal { readonly thesis: Thesis; readonly against?: number; readonly redraft?: boolean }
export interface Slot {
  readonly mandate: string; readonly mandateName: string;
  readonly proposal?: Proposal | undefined;
  readonly draft?: { readonly thesis: Thesis; readonly base: Thesis; readonly from: "agent" | "signed" | "blank"; readonly startedFrom: number } | undefined;
  /** A proposal that came while there was an edited draft. */
  readonly pending?: Proposal | undefined;
  readonly running?: { readonly label: string } | undefined;
  readonly signed: ReadonlyArray<Signed>;
  readonly viewing?: number | undefined;
  readonly justSigned?: number | undefined;
}

export const DATA = raw as unknown as { theses: Array<Thesis>; notes: Record<string, Array<string>>; mandates: Array<{ path: string; name: string }> };
export const TODAY = "1 Jan 2027";
export const VERDICTS = ["strong-buy", "buy", "accumulate", "hold", "trim", "sell", "avoid"];
export const real = (dossier: string, mandate: string) => DATA.theses.find((t) => t.dossier === dossier && t.mandate === mandate);

/** The agent's second draft. Its changes are made up: only first drafts exist for real. */
const redrafted = (t: Thesis): Thesis => ({
  ...t,
  conviction: t.conviction === "low" ? "medium" : "low",
  valuation: { ...t.valuation, low: String(Math.round(Number(t.valuation.low) * 96) / 100) },
  pillars: t.pillars.map((p, i) => (i === 1 ? { ...p, text: `${p.text}. Tested again with your answers` } : p)),
  kill: t.kill.map((k) => (k.status === "watch" ? { ...k, status: "clear" } : k)),
});

export const blankThesis = (dossier: string, mandate: string, mandateName: string): Thesis => ({
  dossier, mandate, mandateName, verdict: "", conviction: "", valuation: { method: "", low: "", high: "", currency: "", price: "", priceDate: "", priceCite: "", cites: [] },
  pillars: [], catalysts: [], kill: [], objection: { text: "", cites: [] }, questions: [], prose: "", sources: {}, cutoff: "2026-12-31",
});

// ---- Store -------------------------------------------------------------------

type State = { readonly slots: Readonly<Record<string, ReadonlyArray<Slot>>>; readonly current: Readonly<Record<string, number>> };
const accepted = (l: ReadonlyArray<Item>) => l.map(({ suggested: _, ...i }) => i);
export const signedOf = (t: Thesis, version: number, at: string): Signed => ({ version, at, thesis: { ...t, pillars: accepted(t.pillars), kill: accepted(t.kill) }, problems: problemsOf(t).length });

let state: State = { slots: {}, current: {} };
const listeners = new Set<() => void>();
const set = (next: State) => { state = next; for (const l of listeners) l(); };
export const useStore = () => useSyncExternalStore((l) => (listeners.add(l), () => listeners.delete(l)), () => state);

const initial = (dossier: string): ReadonlyArray<Slot> =>
  DATA.theses.filter((t) => t.dossier === dossier).map((t) =>
    // #125 starts from signed Theses; #124 started from the agent's proposals.
    ({ mandate: t.mandate, mandateName: t.mandateName, signed: [signedOf(t, 1, "28 Dec 2026")] }));
export const slotsOf = (s: State, dossier: string) => s.slots[dossier] ?? cache(dossier);
const starts = new Map<string, ReadonlyArray<Slot>>();
const cache = (dossier: string) => { if (!starts.has(dossier)) starts.set(dossier, initial(dossier)); return starts.get(dossier)!; };

export const currentIndex = (s: State, dossier: string) => s.current[dossier] ?? 0;
export const choose = (dossier: string, i: number) => set({ ...state, current: { ...state.current, [dossier]: i } });
export const addMandate = (dossier: string, mandate: string, mandateName: string) => {
  const slots = slotsOf(state, dossier);
  const at = slots.findIndex((s) => s.mandate === mandate);
  if (at >= 0) return choose(dossier, at);
  set({ slots: { ...state.slots, [dossier]: [...slots, { mandate, mandateName, signed: [] }] }, current: { ...state.current, [dossier]: slots.length } });
};
export const update = (dossier: string, change: (slot: Slot) => Slot, index = currentIndex(state, dossier)) => {
  const slots = slotsOf(state, dossier);
  set({ ...state, slots: { ...state.slots, [dossier]: slots.map((s, i) => (i === index ? change(s) : s)) } });
};

// ---- Reading a slot ------------------------------------------------------------

export interface Shown { readonly thesis: Thesis; readonly mode: "proposal" | "draft" | "signed"; readonly version?: Signed; readonly base?: Thesis }
export const shownOf = (slot: Slot): Shown | undefined => {
  const viewed = slot.signed.find((v) => v.version === slot.viewing);
  if (viewed) return { thesis: viewed.thesis, mode: "signed", version: viewed };
  if (slot.draft) return { thesis: slot.draft.thesis, mode: "draft", base: slot.draft.base };
  if (slot.proposal) return { thesis: slot.proposal.thesis, mode: "proposal", base: slot.proposal.thesis };
  const last = slot.signed.at(-1);
  return last && { thesis: last.thesis, mode: "signed", version: last };
};
export const nextVersion = (slot: Slot) => (slot.signed.at(-1)?.version ?? 0) + 1;

export interface Change { readonly key: string; readonly label: string; readonly was: string; readonly now: string }
const withoutSuggested = (s: Item | undefined) => (s === undefined ? "" : [s.text, s.status, s.expected].filter(Boolean).join(" · "));
/** What differs between two Theses, field by field. Answers and confirmed thresholds aren't edits (#123). */
export const changesBetween = (a: Thesis, b: Thesis): ReadonlyArray<Change> => {
  const out: Array<Change> = [];
  const add = (key: string, label: string, was: string, now: string) => { if (was !== now) out.push({ key, label, was, now }); };
  add("verdict", "Verdict", a.verdict, b.verdict);
  add("conviction", "Conviction", a.conviction, b.conviction);
  add("valuation", "Fair value", `${a.valuation.low}–${a.valuation.high} ${a.valuation.currency}`, `${b.valuation.low}–${b.valuation.high} ${b.valuation.currency}`);
  add("method", "Valuation method", a.valuation.method, b.valuation.method);
  for (const list of ["pillars", "catalysts", "kill"] as const) {
    for (const id of new Set([...a[list], ...b[list]].map((i) => i.id))) {
      const [x, y] = [a[list].find((i) => i.id === id), b[list].find((i) => i.id === id)], n = out.length;
      add(id, id, withoutSuggested(x), withoutSuggested(y));
      if (n === out.length && x?.cites.join() !== y?.cites.join()) out.push({ key: id, label: id, was: `${x?.cites.length} citations`, now: `${y?.cites.length} citations` });
    }
  }
  add("objection", "Strongest objection", a.objection.text, b.objection.text);
  if (a.prose !== b.prose) out.push({ key: "prose", label: "Prose", was: "", now: "Edited" });
  return out;
};
export const editedKeys = (shown: Shown): ReadonlySet<string> => new Set(shown.base ? changesBetween(shown.base, shown.thesis).map((c) => c.key) : []);

// ---- Citations -----------------------------------------------------------------

/** Every place that cites, in reading order. */
export interface Use { readonly label: string; readonly at: string; readonly where: string; readonly claim: string; readonly state: CheckState }
const plain = (s: string) => s.replace(/\[\^[^\]]+\]/g, "").replace(/\*\*|`/g, "").replace(/\s+/g, " ").trim();
const sentenceAt = (prose: string, i: number) => {
  const line = prose.slice(prose.lastIndexOf("\n", i - 1) + 1, (prose.indexOf("\n", i) + 1 || prose.length + 1) - 1);
  if (line.startsWith("|")) return plain(line.replace(/\|/g, " "));
  const before = prose.slice(0, i); const from = Math.max(before.lastIndexOf(". "), before.lastIndexOf("\n")) + 1;
  const stop = prose.slice(i).search(/[.](\s|$)|\n/);
  return plain(prose.slice(from, stop < 0 ? undefined : i + stop + 1)).replace(/^[-\d.]+ /, "");
};
export const usesOf = (t: Thesis): ReadonlyArray<Use> => {
  const out: Array<Use> = [];
  const field = (at: string, where: string, claim: string, cites: ReadonlyArray<string>) => { for (const label of cites) out.push({ label, at, where, claim, state: t.sources[label]?.state ?? "broken" }); };
  field("valuation", "Valuation", `Fair value ${t.valuation.low}–${t.valuation.high} ${t.valuation.currency}`, [...t.valuation.cites, ...(t.valuation.priceCite ? [t.valuation.priceCite] : [])]);
  for (const p of t.pillars) field(p.id, p.where ?? `Pillar ${p.id}`, p.text, p.cites);
  for (const k of t.kill) field(k.id, `Kill criterion ${k.id}`, k.text, k.cites);
  for (const k of t.catalysts) field(k.id, `Catalyst ${k.id}`, k.text, k.cites);
  field("objection", "Strongest objection", t.objection.text, t.objection.cites);
  const seen = new Map<string, number>();
  for (const m of t.prose.matchAll(/\[\^([^\]]+)\]/g)) {
    const label = m[1]!; const n = seen.get(label) ?? 0; seen.set(label, n + 1);
    const s = t.sources[label];
    out.push({ label, at: `prose-${label}-${n}`, where: t.proseName ?? "Prose", claim: sentenceAt(t.prose, m.index), state: s?.marks[n] ?? s?.state ?? "broken" });
  }
  return out;
};
const PROBLEM = new Set<CheckState>(["broken", "toCheck", "unreachable"]);
export const isProblem = (s: CheckState) => PROBLEM.has(s);
export const problemsOf = (t: Thesis): ReadonlyArray<Use> => usesOf(t).filter((u) => isProblem(u.state));
export const numbersOf = (t: Thesis): ReadonlyMap<string, number> => { const n = new Map<string, number>(); for (const u of usesOf(t)) if (!n.has(u.label)) n.set(u.label, n.size + 1); return n; };
export const problemWords = (uses: ReadonlyArray<Use>) => {
  const n = (s: CheckState) => uses.filter((u) => u.state === s).length;
  const c = (k: number) => (k === 1 ? "citation" : "citations");
  return [n("broken") && `${n("broken")} broken ${c(n("broken"))}`, n("toCheck") && `${n("toCheck")} ${c(n("toCheck"))} to check`, n("unreachable") && `${n("unreachable")} ${c(n("unreachable"))} not reached`].filter(Boolean).join(" and ");
};
export const blocksSign = (t: Thesis) => [!t.verdict && "a verdict", !t.valuation.low && !t.valuation.method && "a valuation", t.pillars.length === 0 && "a Pillar", t.kill.length === 0 && "a Kill criterion"].filter(Boolean) as Array<string>;
export const suggestedOf = (t: Thesis) => [...t.pillars, ...t.kill].filter((i) => i.suggested);

// ---- What the analyst does --------------------------------------------------------

/** Changes the draft; the first change makes one from the proposal or the signed version. */
export const edit = (dossier: string, change: (t: Thesis) => Thesis) => update(dossier, (slot) => {
  const shown = shownOf(slot);
  if (!shown) return slot;
  const draft = slot.draft ?? { thesis: shown.thesis, base: shown.thesis, from: shown.mode === "signed" ? "signed" as const : "agent" as const, startedFrom: slot.signed.at(-1)?.version ?? 0 };
  return { ...slot, viewing: undefined, justSigned: undefined, draft: { ...draft, thesis: change(draft.thesis) } };
});
export const setItem = (dossier: string, list: "pillars" | "catalysts" | "kill", id: string, change: Partial<Item>) =>
  edit(dossier, (t) => ({ ...t, [list]: t[list].map((i) => (i.id === id ? { ...i, ...change, suggested: false } : i)) }));
export const addItem = (dossier: string, list: "pillars" | "catalysts" | "kill") => edit(dossier, (t) => {
  const letter = { pillars: "p", catalysts: "k", kill: "x" }[list];
  const id = `${letter}${Math.max(0, ...t[list].map((i) => Number(i.id.slice(1)))) + 1}`;
  return { ...t, [list]: [...t[list], { id, text: "", cites: [], ...(list === "kill" ? { status: "clear" } : {}) }] };
});
export const removeItem = (dossier: string, list: "pillars" | "catalysts" | "kill", id: string) => edit(dossier, (t) => ({ ...t, [list]: t[list].filter((i) => i.id !== id) }));
export const answer = (dossier: string, id: string, change: Partial<Question>) => edit(dossier, (t) => ({ ...t, questions: t.questions.map((q) => (q.id === id ? { ...q, ...change } : q)) }));
/** Fixes one use of a source: to verified, or takes its mark out. */
export const fixUse = (dossier: string, use: Use, how: "verified" | "remove") => edit(dossier, (t) => fixedIn(t, use, how));
export const fixedIn = (t: Thesis, use: Use, how: "verified" | "remove"): Thesis => {
  const nth = Number(use.at.split("-").at(-1));
  if (how === "verified") {
    const s = t.sources[use.label]!;
    return { ...t, sources: { ...t.sources, [use.label]: { ...s, state: "verified", marks: s.marks.map(() => "verified" as const), detail: "Fixed by you." } } };
  }
  if (!use.at.startsWith("prose-")) {
    const drop = <T extends { readonly cites: ReadonlyArray<string> }>(i: T): T => ({ ...i, cites: i.cites.filter((c) => c !== use.label) });
    const list = (items: ReadonlyArray<Item>) => items.map((i) => (i.id === use.at ? drop(i) : i));
    return { ...t, valuation: use.at === "valuation" ? drop(t.valuation) : t.valuation, objection: use.at === "objection" ? drop(t.objection) : t.objection, pillars: list(t.pillars), kill: list(t.kill), catalysts: list(t.catalysts) };
  }
  let n = -1;
  const s = t.sources[use.label]!;
  return { ...t, prose: t.prose.replace(/\[\^([^\]]+)\]/g, (m, label: string) => (label === use.label && ++n === nth ? "" : m)), sources: { ...t.sources, [use.label]: { ...s, marks: s.marks.filter((_, i) => i !== nth) } } };
};
export const recheck = (dossier: string) => edit(dossier, (t) => ({ ...t, sources: Object.fromEntries(Object.entries(t.sources).map(([k, s]) => [k, s.state === "unreachable" ? { ...s, state: "verified", marks: s.marks.map(() => "verified") } : s])) as Thesis["sources"] }));

export const sign = (dossier: string) => update(dossier, (slot) => {
  const shown = shownOf(slot)!;
  const version = nextVersion(slot);
  return { mandate: slot.mandate, mandateName: slot.mandateName, signed: [...slot.signed, signedOf(shown.thesis, version, TODAY)], pending: slot.pending, running: slot.running, justSigned: version };
});
export const discard = (dossier: string) => update(dossier, (s) => ({ ...s, draft: undefined }));
export const dismiss = (dossier: string) => update(dossier, (s) => (s.pending ? { ...s, pending: undefined } : { ...s, proposal: undefined }));
export const replaceWithPending = (dossier: string) => update(dossier, (s) => ({ ...s, draft: undefined, proposal: keepAnswers(s, s.pending!), pending: undefined, viewing: undefined }));
export const view = (dossier: string, version: number | undefined) => update(dossier, (s) => ({ ...s, viewing: version, justSigned: undefined }));
export const startBlank = (dossier: string) => update(dossier, (s) => { const t = blankThesis(dossier, s.mandate, s.mandateName); return { ...s, draft: { thesis: t, base: t, from: "blank", startedFrom: 0 } }; });

const keepAnswers = (slot: Slot, p: Proposal): Proposal => {
  const had = slot.draft?.thesis.questions ?? [];
  return { ...p, thesis: { ...p.thesis, questions: p.thesis.questions.map((q) => { const h = had.find((x) => x.id === q.id); return h && h.status !== "open" ? h : q; }) } };
};
/** Runs the agent for a few seconds. */
export const runAgent = (dossier: string, label: string) => {
  const index = currentIndex(state, dossier);
  update(dossier, (s) => ({ ...s, running: { label }, justSigned: undefined }), index);
  setTimeout(() => update(dossier, (s) => {
    const base = real(dossier, s.mandate);
    if (!base || !s.running) return { ...s, running: undefined };
    const before = shownOf(s);
    const proposal: Proposal = { thesis: before ? redrafted(before.base ?? before.thesis) : base, against: s.signed.at(-1)?.version, redraft: before !== undefined };
    const edited = s.draft !== undefined && changesBetween(s.draft.base, s.draft.thesis).length > 0;
    return edited ? { ...s, running: undefined, pending: keepAnswers(s, proposal) } : { ...s, running: undefined, draft: undefined, viewing: undefined, proposal: keepAnswers(s, proposal) };
  }, index), 5000);
};

// ---- Jumping to a situation, from the black bar --------------------------------------

export const SCENARIOS = [
  "The agent’s proposal, just arrived", "No Thesis yet", "The agent is drafting", "Your draft, edited", "New proposal while you have a draft",
  "Signed v1", "Drafted against v1, you’ve signed v2 since", "A provider couldn’t be reached",
] as const;
export const jump = (dossier: string, scenario: number) => {
  const slots = slotsOf(state, dossier);
  const slot = slots[currentIndex(state, dossier)];
  const t = slot && real(dossier, slot.mandate);
  if (!slot || !t) return;
  const empty: Slot = { mandate: slot.mandate, mandateName: slot.mandateName, signed: [] };
  const mine: Thesis = { ...t, conviction: "medium", pillars: t.pillars.map((p, i) => (i === 0 ? { ...p, text: p.text.replace(/above 18%|more than 20%|above 20%/, (m) => m.replace(/18|20/, (n) => String(Number(n) - 1))), suggested: false } : p)) };
  const draft = { thesis: mine, base: t, from: "agent" as const, startedFrom: 0 };
  const v1 = signedOf(mine, 1, "29 Dec 2026");
  let n = 0;
  const unreachable = { ...t, sources: Object.fromEntries(Object.entries(t.sources).map(([k, s]) => [k, s.kind === "document" && s.state === "verified" && n++ < 3 ? { ...s, state: "unreachable", detail: "The provider didn’t answer.", marks: s.marks.map(() => "unreachable") } : s])) as Thesis["sources"] };
  const next: Array<Slot> = [
    { ...empty, proposal: { thesis: t } }, empty, empty, { ...empty, draft }, { ...empty, draft, pending: { thesis: redrafted(t), redraft: true } },
    { ...empty, signed: [v1] }, { ...empty, signed: [v1, signedOf({ ...mine, conviction: "high" }, 2, TODAY)], proposal: { thesis: redrafted(mine), against: 1, redraft: true } }, { ...empty, proposal: { thesis: unreachable } },
  ];
  update(dossier, () => next[scenario]!);
  if (scenario === 2) runAgent(dossier, "Drafting");
};
