/** PROTOTYPE (throwaway): logging a Decision, in memory. Rules from #122 and #123. */
import { useSyncExternalStore } from "react";
import {
  blankThesis, fixedIn, problemsOf, real, signedOf, TODAY, update as updateSlot,
  type Question, type Slot, type Source, type Thesis, type Use,
} from "../prototype-thesis-tab/state.ts";
import raw from "./data.json" with { type: "json" };

export const ACTIONS = ["buy", "add", "hold", "trim", "sell", "watch"] as const;
export type Action = (typeof ACTIONS)[number];
export interface Fields {
  readonly action: Action | ""; readonly size: string; readonly below: string; readonly above: string; readonly stop: string;
  /** The day the analyst decided, which can be in the past. */
  readonly date: string;
  /** Typed by the analyst, e.g. what they paid; otherwise the close on `date`. */
  readonly ownPrice?: string | undefined;
  readonly rationale: string;
}
export interface Test { readonly name: string; readonly result: string; readonly text: string; readonly flag: boolean }
export interface KillCheck { readonly id: string; readonly text: string; readonly status: string; readonly evidence: string }
/** What the agent wrote: the rationale and its test of the analyst's levels against the Thesis. */
export interface AgentTest {
  readonly of: Fields; readonly version: number; readonly rationale: string; readonly tests: ReadonlyArray<Test>; readonly kill: ReadonlyArray<KillCheck>; readonly argues: ReadonlyArray<string>;
  readonly questions: ReadonlyArray<Question>; readonly sources: Readonly<Record<string, Source>>;
}
export interface Draft { readonly mandate: string; readonly fields: Fields; readonly test?: AgentTest | undefined; readonly replaces?: string | undefined }
export interface Decision extends Draft { readonly id: string; readonly version?: number | undefined; readonly verdict: string; readonly signedAt: string; readonly problems: number; readonly replacedBy?: string | undefined; readonly against: boolean }
export interface Desk { readonly open: boolean; readonly draft?: Draft | undefined; readonly running?: boolean; readonly decisions: ReadonlyArray<Decision>; readonly justSigned?: string | undefined }

const DATA = raw as unknown as Omit<AgentTest, "of" | "version"> & { action: Action; size: string; below: string; stop: string; closes: Record<string, string> };
export const TODAY_ISO = "2027-01-01";
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
export const day = (iso: string) => { const [y, m, d] = iso.split("-"); return `${Number(d)} ${MONTHS[Number(m) - 1] ?? "?"} ${y}`; };

// ---- Store ---------------------------------------------------------------------------

let state: Readonly<Record<string, Desk>> = {};
const listeners = new Set<() => void>();
const EMPTY: Desk = { open: false, decisions: [] };
const put = (dossier: string, change: (d: Desk) => Desk) => { state = { ...state, [dossier]: change(state[dossier] ?? EMPTY) }; for (const l of listeners) l(); };
export const useDesk = (dossier: string): Desk => useSyncExternalStore((l) => (listeners.add(l), () => listeners.delete(l)), () => state[dossier] ?? EMPTY);

// ---- Reading -------------------------------------------------------------------------

export interface Price { readonly value: string; readonly date: string; readonly own: boolean }
export const priceOf = (dossier: string, t: Thesis | undefined, f: Fields): Price | undefined => {
  if (f.ownPrice !== undefined) return { value: f.ownPrice, date: f.date, own: true };
  if (dossier === "DUH") { const date = Object.keys(DATA.closes).filter((d) => d <= f.date).at(-1); return date ? { value: DATA.closes[date]!, date, own: false } : undefined; }
  return t && t.valuation.priceDate <= f.date ? { value: t.valuation.price, date: t.valuation.priceDate, own: false } : undefined;
};
export const percent = (size: string) => { const m = /([\d.]+)\s*%/.exec(size); return m ? Number(m[1]) : undefined; };
/** The unrounded fair value, so these sums agree with the agent's (DUH is 12.6964…, shown as 12.70). */
const lowOf = (t: Thesis) => (t.dossier === "DUH" && t.valuation.low === "12.70" ? 12.69642146 : Number(t.valuation.low));
export interface Line { readonly at: number; readonly up: number; readonly down?: number; readonly ratio?: number; readonly cost?: number }
/** From an entry to the low end of fair value, and to the stop. The same sums as the agent's calculations c1 to c11. */
export const lineAt = (at: number, t: Thesis, f: Fields): Line => {
  const low = lowOf(t), stop = Number(f.stop), up = (low / at - 1) * 100;
  if (!stop || stop >= at) return { at, up };
  const down = (1 - stop / at) * 100, size = percent(f.size);
  return { at, up, down, ...(low > at ? { ratio: (low - at) / (at - stop) } : {}), ...(size ? { cost: (size * down) / 100 } : {}) };
};
export const breakEven = (t: Thesis, f: Fields) => (lowOf(t) + Number(f.stop)) / 2;
export const buying = (a: string) => a === "buy" || a === "add";
export const trades = (a: string) => buying(a) || a === "trim" || a === "sell";

const LIKES: Record<string, ReadonlyArray<string>> = { "strong-buy": ["buy", "add", "hold"], buy: ["buy", "add", "hold"], accumulate: ["buy", "add", "hold"], hold: ["hold"], trim: ["trim", "sell", "hold"], sell: ["sell", "trim"], avoid: ["sell", "trim"] };
export const goesAgainst = (action: string, verdict: string) => action !== "" && action !== "watch" && !(LIKES[verdict] ?? []).includes(action);

export const signedSlots = (slots: ReadonlyArray<Slot>) => slots.filter((s) => s.signed.length > 0);
export const thesisOf = (slots: ReadonlyArray<Slot>, mandate: string) => slots.find((s) => s.mandate === mandate)?.signed.at(-1);

/** The Decision in the shape of a Thesis, so citations, the prose and the source card work on it unchanged. */
export const asText = (dossier: string, d: Draft, t: Thesis | undefined, flaggedOnly = false): Thesis => {
  const price = priceOf(dossier, t, d.fields), cur = t?.valuation.currency ?? "";
  const parts = d.test && !flaggedOnly ? [...d.test.tests.map((x) => x.text), ...d.test.kill.map((k) => k.evidence), ...d.test.argues] : [];
  return {
    ...blankThesis(dossier, d.mandate, ""), proseName: "Decision",
    pillars: price && !price.own ? [{ id: "price", text: `Price ${price.value} ${cur}, close on ${day(price.date)}`, cites: ["price"], where: "Price" }] : [],
    prose: [d.fields.rationale, ...parts].join("\n\n"), questions: d.test?.questions ?? [],
    sources: { ...(d.test?.sources ?? {}), ...(price && !price.own ? { price: { kind: "data", title: `${dossier} end-of-day close`, where: `${dossier === "DUH" ? "ceewire" : "web"} · ${price.date}`, detail: "No document to read: the source is a dataset.", state: "couldntCheck", marks: [] } } : {}) },
  };
};

export interface Warning { readonly key: string; readonly text: string; readonly retest?: boolean }
const has = (text: string, value: string) => value !== "" && new RegExp(`(?<![\\d.])${value.replace(".", "\\.")}(?![\\d])`).test(text);
export const review = (dossier: string, d: Draft, slots: ReadonlyArray<Slot>) => {
  const v = thesisOf(slots, d.mandate), t = v?.thesis, f = d.fields, cur = t?.valuation.currency ?? "";
  const missing = [
    !f.action && "an action", !v && f.action !== "watch" && f.action !== "" && "a signed Thesis (only Watch works without one)",
    trades(f.action) && !f.size.trim() && "a size", !f.rationale.trim() && "a reason", f.date > TODAY_ISO && "a date that isn’t in the future",
  ].filter(Boolean) as Array<string>;
  const warnings: Array<Warning> = [];
  const name = f.action ? f.action[0]!.toUpperCase() + f.action.slice(1) : "";
  if (t && goesAgainst(f.action, t.verdict)) warnings.push({ key: "against", text: `${name} goes against your verdict, ${t.verdict.replace("-", " ")}.` });
  if (d.test && v && d.test.version < v.version) warnings.push({ key: "stale", text: `Tested against v${d.test.version}. You’ve since signed v${v.version}, and this Decision will act on v${v.version}.`, retest: true });
  if (d.test) {
    const was = d.test.of;
    const changed = ([["size", was.size, f.size], ["entry", was.below, f.below], ["stop", was.stop, f.stop]] as const).filter(([, a, b]) => a !== b);
    if (changed.length > 0) warnings.push({ key: "changed", text: `The agent tested ${changed.map(([k, a]) => `${k === "entry" ? "an entry below" : k === "stop" ? "a stop at" : "a size of"} ${a || "nothing"}`).join(" and ")}. You’ve changed ${changed.length === 1 ? "it" : "them"} since.`, retest: true });
    const stale = changed.filter(([, a, b]) => has(f.rationale, a) && !has(f.rationale, b));
    if (stale.length > 0) warnings.push({ key: "text", text: `The reason still says ${stale.map(([k, a]) => (k === "size" ? a : `${cur} ${a}`)).join(" and ")}.` });
  }
  if (t && buying(f.action) && Number(f.below) > Number(t.valuation.low)) warnings.push({ key: "high", text: `Your entry is above the low end of your fair value, ${t.valuation.low}.` });
  if (t && buying(f.action) && Number(f.below) && Number(f.stop)) {
    const l = lineAt(Number(f.below), t, f);
    if (l.ratio !== undefined && l.ratio < 0.995) warnings.push({ key: "ratio", text: `At ${f.below} you’d risk more than you’d gain to the low end of fair value (${l.ratio.toFixed(2)}×).` });
  }
  return { missing, warnings, problems: problemsOf(asText(dossier, d, t)), version: v, thesis: t, against: t !== undefined && goesAgainst(f.action, t.verdict) };
};
export const sentence = (f: Fields, cur: string) => {
  const name = f.action ? f.action[0]!.toUpperCase() + f.action.slice(1) : "Decision";
  return [`${name}${trades(f.action) && f.size ? ` ${f.size}` : ""}`, f.below && `below ${f.below}`, f.above && `above ${f.above}`, (f.below || f.above) && cur].filter(Boolean).join(" ") + (f.stop ? `, stop ${f.stop}` : "");
};

// ---- What the analyst does --------------------------------------------------------------

const blank = (mandate: string): Draft => ({ mandate, fields: { action: "", size: "", below: "", above: "", stop: "", date: TODAY_ISO, rationale: "" } });
export const openForm = (dossier: string, mandate: string) => put(dossier, (d) => ({ ...d, open: true, justSigned: undefined, draft: d.draft ?? blank(mandate) }));
export const closeForm = (dossier: string) => put(dossier, (d) => ({ ...d, open: false, draft: d.draft && d.draft.fields.action === "" && !d.draft.fields.rationale ? undefined : d.draft }));
export const discardDraft = (dossier: string) => put(dossier, (d) => ({ ...d, open: false, draft: undefined, running: false }));
export const setFields = (dossier: string, change: Partial<Fields>) => put(dossier, (d) => (d.draft ? { ...d, draft: { ...d.draft, fields: { ...d.draft.fields, ...change } } } : d));
export const actOn = (dossier: string, mandate: string) => put(dossier, (d) => (d.draft ? { ...d, draft: { ...d.draft, mandate } } : d));
export const answerHere = (dossier: string, id: string, change: Partial<Question>) => put(dossier, (d) => (d.draft?.test ? { ...d, draft: { ...d.draft, test: { ...d.draft.test, questions: d.draft.test.questions.map((q) => (q.id === id ? { ...q, ...change } : q)) } } } : d));
export const fixHere = (dossier: string, t: Thesis | undefined, use: Use, how: "verified" | "remove") => put(dossier, (d) => {
  if (!d.draft?.test) return d;
  const sources = fixedIn(asText(dossier, d.draft, t), { ...use, at: "x" }, how).sources;
  const drop = (s: string) => (how === "remove" ? s.replaceAll(`[^${use.label}]`, "") : s), x = d.draft.test;
  return { ...d, draft: { ...d.draft, fields: { ...d.draft.fields, rationale: drop(d.draft.fields.rationale) }, test: { ...x, sources, tests: x.tests.map((y) => ({ ...y, text: drop(y.text) })), kill: x.kill.map((y) => ({ ...y, evidence: drop(y.evidence) })), argues: x.argues.map(drop) } } };
});
export const correct = (dossier: string, id: string) => put(dossier, (d) => {
  const old = d.decisions.find((x) => x.id === id);
  return old ? { ...d, open: true, justSigned: undefined, draft: { mandate: old.mandate, fields: old.fields, test: old.test, replaces: id } } : d;
});
export const signDecision = (dossier: string, slots: ReadonlyArray<Slot>) => put(dossier, (d) => {
  if (!d.draft) return d;
  const r = review(dossier, d.draft, slots), base = `${d.draft.fields.date}-${d.draft.fields.action}`;
  const same = d.decisions.filter((x) => x.id === base || x.id.startsWith(`${base}-`)).length, id = same ? `${base}-${same + 1}` : base;
  const signed: Decision = { ...d.draft, id, version: r.version?.version, verdict: r.thesis?.verdict ?? "", signedAt: TODAY, problems: r.problems.length, against: r.against };
  return { open: false, justSigned: id, decisions: [signed, ...d.decisions.map((x) => (x.id === signed.replaces ? { ...x, replacedBy: id } : x))] };
});

// ---- The agent -------------------------------------------------------------------------------

/** The real test was of 1%, below 11.00, stop 8.50, at 10.20. For other levels its numbers are worked out again in the same text. */
const agentTest = (dossier: string, f: Fields, t: Thesis, version: number): AgentTest => {
  const was: Fields = { ...f, size: DATA.size, below: DATA.below, stop: DATA.stop }, price = Number(priceOf(dossier, t, f)?.value ?? "10.20");
  const a = [lineAt(10.2, t, was), lineAt(11, t, was)] as const, b = [lineAt(price, t, f), lineAt(Number(f.below) || price, t, f)] as const;
  const n = (x: number | undefined, d: number) => (x ?? 0).toFixed(d);
  const pairs: Array<[string, string]> = [
    [DATA.size, f.size], [DATA.below, f.below || n(price, 2)], [DATA.stop, f.stop || "none"], ["10.20", n(price, 2)], [`${n(a[0].up, 1)}%`, `${n(b[0].up, 1)}%`], [`${n(a[1].up, 1)}%`, `${n(b[1].up, 1)}%`],
    [`${n(a[0].ratio, 2)}x`, `${n(b[0].ratio, 2)}x`], [`${n(a[1].ratio, 2)}x`, `${n(b[1].ratio, 2)}x`], [`${n(a[0].cost, 2)}%`, `${n(b[0].cost, 2)}%`], [`${n(a[1].cost, 2)}%`, `${n(b[1].cost, 2)}%`], ["10.60", n(breakEven(t, f), 2)], ["v1, signed 2026-12-28", `v${version}`],
  ];
  const map = new Map(pairs.filter(([x, y]) => x !== y));
  const any = new RegExp([...map.keys()].map((k) => `(?<![\\d.])${k.replace(/[.]/g, "\\.")}(?!\\d)`).join("|") || "(?!)", "g");
  const s = (text: string) => text.replace(any, (m) => map.get(m) ?? m);
  const ok = (b[1].ratio ?? 1) >= 0.995;
  return {
    of: f, version, rationale: s(DATA.rationale),
    tests: DATA.tests.map((x) => (ok && x.flag ? { name: x.name, text: s(x.text), result: x.name.startsWith("Reward") ? "At least 1×" : "Below the range", flag: false } : { ...x, text: s(x.text) })),
    kill: DATA.kill, argues: DATA.argues.filter((x) => !(ok && x.includes("loose for this stop"))).map(s),
    questions: DATA.questions.filter((q) => !(ok && q.id === "q1")).map((q) => ({ ...q, question: s(q.question), assumed: s(q.assumed) })),
    sources: Object.fromEntries(Object.entries(DATA.sources).map(([k, x]) => [k, x.result ? { ...x, result: s(x.result) } : x])),
  };
};
export const canTest = (dossier: string, f: Fields) => dossier === "DUH" && buying(f.action);
export const askAgent = (dossier: string, slots: ReadonlyArray<Slot>) => {
  put(dossier, (d) => ({ ...d, running: true }));
  setTimeout(() => put(dossier, (d) => {
    const v = d.draft && thesisOf(slots, d.draft.mandate);
    if (!d.running || !d.draft || !v) return { ...d, running: false };
    const test = agentTest(dossier, d.draft.fields, v.thesis, v.version), mine = d.draft.test ? d.draft.fields.rationale !== d.draft.test.rationale : d.draft.fields.rationale.trim() !== "";
    return { ...d, running: false, draft: { ...d.draft, test, fields: { ...d.draft.fields, rationale: mine ? d.draft.fields.rationale : test.rationale } } };
  }), 5000);
};
export const useAgentsReason = (dossier: string) => put(dossier, (d) => (d.draft?.test ? { ...d, draft: { ...d.draft, fields: { ...d.draft.fields, rationale: d.draft.test.rationale } } } : d));

// ---- Jumping to a situation, from the black bar ----------------------------------------------------

export const SITUATIONS = [
  "A signed Thesis, no Decisions yet", "The agent’s test, just arrived", "The agent is testing your levels", "Selling against your verdict", "Tested against v1, you’ve signed v2 since",
  "A citation in it is broken", "One Decision signed", "Several, one corrected", "No signed Thesis",
] as const;
export const jumpTo = (dossier: string, n: number, slotsNow: () => ReadonlyArray<Slot>) => {
  const slot = slotsNow()[0]; const t = slot && real(dossier, slot.mandate);
  if (!slot || !t) return;
  const v1 = signedOf(t, 1, "28 Dec 2026"), only: Slot = { mandate: slot.mandate, mandateName: slot.mandateName, signed: [v1] };
  const duh = dossier === "DUH", hand = blank(slot.mandate).fields;
  const levels: Fields = duh ? { ...hand, action: "buy", size: DATA.size, below: DATA.below, stop: DATA.stop } : { ...hand, action: "hold", rationale: "Inside my fair value range, and the capex question (p3) isn’t settled." };
  const test = duh ? agentTest(dossier, levels, t, 1) : undefined, draft: Draft = { mandate: slot.mandate, test, fields: test ? { ...levels, rationale: test.rationale } : levels };
  const sold: Draft = { mandate: slot.mandate, fields: { ...hand, action: "sell", size: "all of it", rationale: "I need the cash elsewhere. Nothing in the Thesis has changed (p1 to p4 still hold)." } };
  const signed = (d: Draft, date: string, at: string, more: Partial<Decision> = {}): Decision => ({ ...d, fields: { ...d.fields, date }, id: `${date}-${d.fields.action}`, version: 1, verdict: t.verdict, signedAt: at, problems: 0, against: goesAgainst(d.fields.action, t.verdict), ...more });
  const broken = test && { ...test, sources: { ...test.sources, "cap-s8": { ...test.sources["cap-s8"]!, state: "broken" as const, marks: ["broken" as const], detail: "The figure isn’t on p. 10. It was found on p. 12." } } };
  const buy = signed(draft, "2026-12-29", "29 Dec 2026"), lower: Fields = { ...levels, below: "10.60" }, lowTest = duh ? agentTest(dossier, lower, t, 1) : undefined, low = lowTest ? { ...draft, test: lowTest, fields: { ...lower, rationale: lowTest.rationale } } : draft;
  const watch: Draft = { mandate: slot.mandate, fields: { ...hand, action: "watch", below: duh ? "9.50" : "250", rationale: "Cheap, but I want to see the FY2026 report (k2) first." } };
  const desks: Array<Desk> = [
    { open: false, decisions: [] }, { open: true, decisions: [], draft }, { open: true, decisions: [], draft: { mandate: slot.mandate, fields: levels } }, { open: true, decisions: [], draft: sold }, { open: true, decisions: [], draft },
    { open: true, decisions: [], draft: broken ? { ...draft, test: broken } : draft }, { open: false, decisions: [buy], justSigned: buy.id },
    { open: false, decisions: [signed(low, "2026-12-30", "30 Dec 2026", { id: "2026-12-30-buy", replaces: buy.id }), { ...buy, replacedBy: "2026-12-30-buy" }, signed(watch, "2026-12-21", "21 Dec 2026", { version: undefined, verdict: "" })] }, { open: true, decisions: [], draft: { mandate: slot.mandate, fields: hand } },
  ];
  const v2 = signedOf({ ...t, conviction: "medium", pillars: t.pillars.slice(0, 4) }, 2, TODAY);
  updateSlot(dossier, () => (n === 4 ? { ...only, signed: [v1, v2] } : n === 8 ? { ...only, signed: [], proposal: { thesis: t } } : only), 0);
  put(dossier, () => desks[n]!);
  if (n === 2 && duh) askAgent(dossier, [only]);
};
