/** PROTOTYPE (throwaway): what the three Decision forms share. */
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { Kbd } from "../components/Kbd.tsx";
import { btn, cap, Cites, Dialog, label, primary, Prose, QuestionRow, ThesisContext, tone, SourceCard, Text, useThesis, type Ctx } from "../prototype-thesis-tab/shared.tsx";
import { numbersOf, problemsOf, problemWords, slotsOf, usesOf, useStore, type Slot, type Thesis, type Use } from "../prototype-thesis-tab/state.ts";
import {
  ACTIONS, actOn, answerHere, askAgent, asText, breakEven, buying, canTest, closeForm, discardDraft, fixHere, lineAt, priceOf, review, sentence, setFields, signDecision, signedSlots, thesisOf, trades, TODAY_ISO, useAgentsReason, useDesk, day,
  type Desk, type Draft, type Fields,
} from "./state.ts";

export const actionName = (a: string) => (a ? a[0]!.toUpperCase() + a.slice(1) : "");
export const input = "h-8 w-full rounded border border-line bg-bg px-2 outline-none focus:border-analyst";

interface FormValue { readonly dossier: string; readonly desk: Desk; readonly d: Draft; readonly f: Fields; readonly slots: ReadonlyArray<Slot>; readonly r: ReturnType<typeof review>; readonly cur: string; readonly set: (c: Partial<Fields>) => void; readonly sign: () => void; readonly mine: boolean }
const FormContext = createContext<FormValue>(undefined as unknown as FormValue);
export const useForm = () => useContext(FormContext);

/** Citations, questions and the source card inside read from the Decision instead of the Thesis. */
export function DecisionText({ dossier, d, t, readOnly, children }: { dossier: string; d: Draft; t: Thesis | undefined; readOnly: boolean; children: ReactNode }) {
  const [open, setOpen] = useState<Use | undefined>();
  const value = useMemo(() => {
    const text = asText(dossier, d, t);
    return { t: text, numbers: numbersOf(text), problems: problemsOf(text), edited: new Set<string>(), readOnly, dossier, open, setOpen, fix: (u: Use, how: "verified" | "remove") => { fixHere(dossier, t, u, how); setOpen(undefined); }, onAnswer: (id: string, c: object) => answerHere(dossier, id, c) } as unknown as Ctx;
  }, [dossier, d, t, readOnly, open]);
  return <ThesisContext value={value}>{children}</ThesisContext>;
}
export function DecisionForm({ dossier, children }: { dossier: string; children: ReactNode }) {
  const desk = useDesk(dossier), slots = slotsOf(useStore(), dossier);
  const [confirm, setConfirm] = useState(false);
  const d = desk.draft;
  const r = d && review(dossier, d, slots);
  const ready = r !== undefined && r.missing.length === 0;
  const sign = useCallback(() => { if (!ready) return; if (r.problems.length > 0) setConfirm(true); else signDecision(dossier, slots); }, [ready, r, dossier, slots]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if ((e.metaKey || e.ctrlKey) && e.key === "Enter" && !confirm) { e.preventDefault(); e.stopImmediatePropagation(); sign(); } };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [sign, confirm]);
  if (!d || !r) return null;
  const value: FormValue = { dossier, desk, d, f: d.fields, slots, r, cur: r.thesis?.valuation.currency ?? "", set: (c) => setFields(dossier, c), sign, mine: d.test !== undefined && d.fields.rationale !== d.test.rationale };
  return (
    <FormContext value={value}><DecisionText dossier={dossier} d={d} t={r.thesis} readOnly={false}>
      {children}
      {confirm && r.problems.length > 0 && (
        <Dialog title={`Sign with ${problemWords(r.problems)}?`} onClose={() => setConfirm(false)}>
          <div className="space-y-3 overflow-auto px-5 py-4">{r.problems.map((u) => <div key={u.label + u.at}><p>“{u.claim}”</p><p className={`text-[12px] ${tone(u.state)}`}>{value.d.test?.sources[u.label]?.detail}</p></div>)}<p className="text-muted">The Decision will always show “signed with {problemWords(r.problems)}”.</p></div>
          <div className="flex justify-end gap-2 border-t border-line px-5 py-3"><button type="button" className={btn} onClick={() => setConfirm(false)}>Keep editing</button><button type="button" className={`${primary} !bg-broken !text-white`} onClick={() => signDecision(dossier, slots)}>Sign with {problemWords(r.problems)}</button></div>
        </Dialog>
      )}
    </DecisionText></FormContext>
  );
}

// ---- The fields ---------------------------------------------------------------------------

export function ActsOn() {
  const { slots, d, dossier, r } = useForm();
  const signed = signedSlots(slots);
  const old = d.replaces;
  return (
    <div className="space-y-1.5 text-muted">
      {signed.length === 0 ? <p className="text-to-check">No signed Thesis yet, so you can only log Watch.</p> : (
        <p>Acts on {signed.length > 1 ? <select aria-label="Thesis" value={d.mandate} onChange={(e) => actOn(dossier, e.target.value)} className="rounded border border-line bg-bg px-1.5 py-0.5 text-fg">{signed.map((s) => <option key={s.mandate} value={s.mandate}>{s.mandateName}</option>)}</select> : <span className="text-fg">{signed[0]!.mandateName}</span>}{r.version && <> <b className="text-fg">v{r.version.version}</b>: {cap(r.version.thesis.verdict).toLowerCase()}, {r.version.thesis.conviction} conviction, fair value <span className="font-mono">{r.version.thesis.valuation.low}–{r.version.thesis.valuation.high}</span> {r.version.thesis.valuation.currency}</>}</p>
      )}
      {old && <p className="rounded border border-line bg-panel px-2.5 py-1.5 text-fg">Corrects your Decision of {day(old.slice(0, 10))}. That one stays in the list, struck through.</p>}
    </div>
  );
}
export function ActionPicker() {
  const { f, set, r } = useForm();
  return (
    <div role="radiogroup" aria-label="Action" className="inline-flex overflow-hidden rounded border border-line">
      {ACTIONS.map((a) => <button key={a} type="button" role="radio" aria-checked={f.action === a} disabled={!r.version && a !== "watch"} onClick={() => set({ action: a })} className={`h-8 border-r border-line px-3 last:border-r-0 disabled:opacity-35 ${f.action === a ? "bg-fg font-medium text-bg" : "hover:bg-selected"}`}>{actionName(a)}</button>)}
    </div>
  );
}
function Field({ name, children }: { name: string; children: ReactNode }) { return <label className="block min-w-0"><span className={`${label} mb-1 block truncate`}>{name}</span>{children}</label>; }
export function Levels({ columns = "grid-cols-3" }: { columns?: string }) {
  const { f, set, cur, dossier, r } = useForm();
  const price = priceOf(dossier, r.thesis, f), [typing, setTyping] = useState(false);
  const level = (key: "below" | "above" | "stop", name: string) => <Field name={name}><input inputMode="decimal" value={f[key]} placeholder="optional" onChange={(e) => set({ [key]: e.target.value })} className={`${input} font-mono`} /></Field>;
  return (
    <div className={`grid gap-3 ${columns}`}>
      {trades(f.action) && <Field name="Size"><input value={f.size} placeholder="1%, or 500 shares" onChange={(e) => set({ size: e.target.value })} className={input} /></Field>}
      {buying(f.action) && <>{level("below", `Buy below, ${cur}`)}{level("stop", `Stop, ${cur}`)}{level("above", `Take profit above, ${cur}`)}</>}
      {(f.action === "trim" || f.action === "sell") && level("above", `Sell above, ${cur}`)}
      {f.action === "watch" && level("below", `Interesting below${cur && `, ${cur}`}`)}
      <Field name="Decided on"><input type="date" value={f.date} max={TODAY_ISO} onChange={(e) => e.target.value && set({ date: e.target.value })} className={input} /></Field>
      <div className="min-w-0"><span className={`${label} mb-1 block`}>Price</span>
        {typing || f.ownPrice !== undefined ? (
          <div className="flex items-center gap-1.5"><input autoFocus inputMode="decimal" aria-label="Your own price" value={f.ownPrice ?? ""} placeholder="what you paid" onChange={(e) => set({ ownPrice: e.target.value })} className={`${input} font-mono`} /><button type="button" className="text-[11.5px] whitespace-nowrap text-muted hover:text-fg" onClick={() => { setTyping(false); set({ ownPrice: undefined }); }}>use close</button></div>
        ) : price ? (
          <div className="flex h-8 items-center gap-1.5 whitespace-nowrap"><span className="font-mono">{price.value}</span><Cites at="price" cites={["price"]} /><button type="button" title={`The close on ${day(price.date)}. Click to type your own.`} className="truncate text-[11.5px] text-muted hover:text-fg" onClick={() => setTyping(true)}>close {day(price.date).slice(0, -5)}</button></div>
        ) : <button type="button" className="h-8 text-muted hover:text-fg" onClick={() => setTyping(true)}>No close for that day. Type it</button>}
      </div>
    </div>
  );
}

/** Where the levels sit against the price and the fair value range. */
export function LevelBar() {
  const { f, r, dossier } = useForm();
  const t = r.thesis, price = Number(priceOf(dossier, t, f)?.value), low = Number(t?.valuation.low), high = Number(t?.valuation.high);
  if (!t || !price || !low) return null;
  const marks = [["stop", f.stop, "bg-broken"], ["below", f.below, "bg-analyst"], ["above", f.above, "bg-analyst"]].filter(([, v]) => Number(v) > 0) as Array<[string, string, string]>;
  const all = [low, high, price, ...marks.map(([, v]) => Number(v))], min = Math.min(...all) * 0.93, max = Math.max(...all) * 1.05, x = (v: number) => `${((v - min) / (max - min)) * 100}%`;
  const stop = Number(f.stop), entry = Number(f.below) || price;
  return (
    <div className="pt-6 pb-10"><div className="relative h-2 rounded bg-panel-2 text-[11px]" role="img" aria-label={`Price ${price}, fair value ${low} to ${high}, ${marks.map(([n, v]) => `${n} ${v}`).join(", ")}`}>
      <div className="absolute inset-y-0 rounded bg-accent/40" style={{ left: x(low), right: `calc(100% - ${x(high)})` }} />
      {buying(f.action) && stop > 0 && stop < entry && <div className="absolute inset-y-0 bg-broken/25" style={{ left: x(stop), right: `calc(100% - ${x(entry)})` }} />}
      <span className="absolute top-3.5 -translate-x-1/2 text-center font-mono leading-tight text-muted" style={{ left: x(low) }}>{t.valuation.low}</span><span className="absolute top-3.5 -translate-x-1/2 font-mono leading-tight text-muted" style={{ left: x(high) }}>{t.valuation.high}</span>
      <span className="absolute top-7.5 -translate-x-1/2 whitespace-nowrap text-muted" style={{ left: x((low + high) / 2) }}>fair value</span>
      {marks.map(([n, v, c]) => <span key={n}><span className={`absolute -top-1 h-4 w-0.5 ${c}`} style={{ left: x(Number(v)) }} /><span className="absolute top-3.5 -translate-x-1/2 text-center leading-tight whitespace-nowrap" style={{ left: x(Number(v)) }}><span className="font-mono">{v}</span><br />{n}</span></span>)}
      <span className="absolute -top-1 h-4 w-0.5 bg-fg" style={{ left: x(price) }} /><span className="absolute -top-5.5 -translate-x-1/2 whitespace-nowrap" style={{ left: x(price) }}>price <span className="font-mono">{price.toFixed(2)}</span></span>
    </div></div>
  );
}
/** The sums, worked out as the analyst types. No agent needed. */
export function Maths() {
  const { f, r, dossier, set } = useForm();
  const t = r.thesis, price = priceOf(dossier, t, f);
  if (!t || !price || !Number(price.value)) return null;
  if (!buying(f.action)) return trades(f.action) ? <p className="text-muted">At <span className="font-mono">{price.value}</span> it trades {Number(price.value) < Number(t.valuation.low) ? "below" : Number(price.value) > Number(t.valuation.high) ? "above" : "inside"} your fair value range.</p> : null;
  const rows = [["At the price", lineAt(Number(price.value), t, f)], ...(Number(f.below) ? [["At your entry", lineAt(Number(f.below), t, f)]] : [])] as Array<[string, ReturnType<typeof lineAt>]>;
  const even = breakEven(t, f), loose = Number(f.stop) > 0 && Number(f.below) > even + 0.005;
  const sign = (n: number) => `${n >= 0 ? "+" : "−"}${Math.abs(n).toFixed(1)}%`;
  return (
    <div>
      <table className="w-full text-left"><thead><tr className="text-[11px] text-muted"><th className="font-normal" /><th className="pr-3 text-right font-normal">to the low end</th><th className="pr-3 text-right font-normal">to the stop</th><th className="pr-3 text-right font-normal">ratio</th><th className="text-right font-normal">of portfolio</th></tr></thead>
        <tbody>{rows.map(([name, l]) => <tr key={name} className="font-mono"><td className="py-0.5 pr-2 font-ui whitespace-nowrap text-muted">{name} <span className="font-mono text-fg">{l.at.toFixed(2)}</span></td><td className="pr-3 text-right">{sign(l.up)}</td><td className="pr-3 text-right">{l.down === undefined ? "–" : sign(-l.down)}</td><td className={`pr-3 text-right ${l.ratio !== undefined && l.ratio < 0.995 ? "font-semibold text-broken" : ""}`}>{l.ratio === undefined ? "–" : `${l.ratio.toFixed(2)}×`}</td><td className="text-right">{l.cost === undefined ? "–" : `${l.cost.toFixed(2)}%`}</td></tr>)}</tbody></table>
      {loose && <p className="mt-1.5 text-muted">Gain and loss are equal at <span className="font-mono text-fg">{even.toFixed(2)}</span>. <button type="button" className="font-medium text-fg hover:underline" onClick={() => set({ below: even.toFixed(2) })}>Buy below {even.toFixed(2)} instead</button></p>}
    </div>
  );
}

// ---- The agent ------------------------------------------------------------------------------

export function AskAgent({ what = "Test it with the agent" }: { what?: string }) {
  const { dossier, slots, f, desk, d, r } = useForm();
  if (desk.running) return <p role="status" className="flex items-center gap-2"><span className="inline-block size-3 animate-spin rounded-full border-2 border-line border-t-accent" />The agent is testing it… <span className="text-muted">About 2 minutes in real life, 5 seconds here. You can keep editing.</span></p>;
  if (d.test || !r.version) return null;
  const can = canTest(dossier, f);
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1"><button type="button" className={btn} disabled={!can} onClick={() => askAgent(dossier, slots)}>{what}</button>
      <span className="min-w-0 flex-1 text-[12px] text-muted">{f.action && !can ? "Prototype: the agent’s only real test is of buying DUH." : "Checks your levels against the Thesis and its Kill criteria, and drafts the reason. It never picks the size."}</span></div>
  );
}
export function Reason({ rows = 4 }: { rows?: number }) {
  const { f, set, d, mine, dossier, r } = useForm();
  const [editing, setEditing] = useState(false);
  const writing = editing || !f.rationale.includes("[^");
  return (
    <div>
      <div className="mb-1 flex items-center gap-2"><span className={label}>Why</span>{d.test && (mine ? <span className="text-[11px] text-analyst">edited by you</span> : <span className="rounded bg-panel-2 px-1.5 text-[11px] text-muted">written by the agent</span>)}<span className="flex-1" />
        {mine && <button type="button" className="text-[11.5px] text-muted hover:text-fg" onClick={() => useAgentsReason(dossier)}>Use the agent’s</button>}
        {f.rationale.includes("[^") && <button type="button" className="text-[11.5px] text-muted hover:text-fg" onClick={() => setEditing(!editing)}>{editing ? "Done" : "Edit"}</button>}</div>
      {writing ? <textarea aria-label="Why" rows={editing ? 12 : rows} value={f.rationale} placeholder="Why now, and which Pillars it rests on" onChange={(e) => set({ rationale: e.target.value })} className="block w-full rounded border border-line bg-bg px-2.5 py-2 font-read text-[15px] leading-normal outline-none focus:border-analyst" /> : <div className="font-read text-[15px]"><Prose text={f.rationale} /></div>}
      {r.thesis && <Pillars />}
    </div>
  );
}
/** The Pillars and Kill criteria the reason names. Clicking one it doesn't name adds it. */
export function Pillars() {
  const { r, f, set } = useForm();
  const t = r.thesis!, named = (id: string) => new RegExp(`\\b${id}\\b`).test(f.rationale);
  return (
    <div className="mt-2 flex flex-wrap items-center gap-1 text-[11.5px]"><span className="mr-1 text-muted">Rests on</span>
      {[...t.pillars, ...t.kill].map((i) => <button key={i.id} type="button" title={i.text} aria-pressed={named(i.id)} onClick={() => { if (!named(i.id)) set({ rationale: `${f.rationale.trimEnd()}${f.rationale.trim() ? " " : ""}(${i.id})` }); flash(i.id); }} className={`rounded border px-1.5 font-mono ${named(i.id) ? "border-fg text-fg" : "border-dashed border-line text-muted hover:text-fg"}`}>{i.id}</button>)}</div>
  );
}
/** In the form beside the Thesis, points at the Pillar on the page. */
const flash = (id: string) => { const el = document.querySelector<HTMLElement>(`article [data-at="${id}"]`); if (!el) return; el.scrollIntoView({ block: "center", behavior: "smooth" }); el.classList.remove("proto-flash"); void el.offsetWidth; el.classList.add("proto-flash"); };
export const Questions = () => { const { d } = useForm(); return d.test && d.test.questions.length > 0 ? <div><h3 className={label}>The agent’s questions</h3><div className="divide-y divide-line">{d.test.questions.map((q) => <QuestionRow key={q.id} q={q} />)}</div></div> : null; };
export const statusTone = (s: string) => (s === "triggered" ? "text-broken" : s === "watch" ? "text-to-check" : "text-muted");
/** The agent's test, flags first, the rest folded. */
export function TestResult() {
  const { d } = useForm();
  const [all, setAll] = useState(false);
  if (!d.test) return null;
  return <TestBody tests={d.test.tests} kill={d.test.kill} argues={d.test.argues} version={d.test.version} all={all} onAll={() => setAll(!all)} />;
}
export function TestBody({ tests, kill, argues, version, all, onAll }: { tests: NonNullable<Draft["test"]>["tests"]; kill: NonNullable<Draft["test"]>["kill"]; argues: ReadonlyArray<string>; version: number; all: boolean; onAll: () => void }) {
  const flags = tests.filter((x) => x.flag), watch = kill.filter((k) => k.status !== "clear"), hidden = tests.length - flags.length + kill.length - watch.length + argues.length;
  return (
    <div className="text-[13px] [&_.note-body]:!text-[13px] [&_.note-body]:!font-ui [&_.note-body_p]:!my-0">
      <h3 className={label}>The agent’s test against v{version}</h3>
      <ul className="mt-1.5 space-y-2">
        {(all ? tests : flags).map((x) => <li key={x.name} className="flex gap-2"><span className={`w-3 shrink-0 ${x.flag ? "text-to-check" : "text-muted"}`}>{x.flag ? "!" : "✓"}</span><div className="min-w-0"><b>{x.name}:</b> {x.result}<div className="text-muted"><Prose text={x.text} /></div></div></li>)}
        {(all ? kill : watch).map((k) => <li key={k.id} className="flex gap-2"><span className={`w-3 shrink-0 ${statusTone(k.status)}`}>{k.status === "clear" ? "✓" : "!"}</span><div className="min-w-0"><b>{k.id}</b> <span className={statusTone(k.status)}>{k.status}</span>: {k.text}<div className="text-muted"><Prose text={k.evidence} /></div></div></li>)}
        {all && <li><h4 className={`${label} pt-2`}>What argues against it</h4><ol className="mt-1 ml-5 list-decimal space-y-1.5">{argues.map((a) => <li key={a}><Prose text={a} /></li>)}</ol></li>}
      </ul>
      <button type="button" className="mt-2 text-muted hover:text-fg" onClick={onAll}>{all ? "Show only what needs a look" : `${hidden} more: what passed, and what argues against it`}</button>
    </div>
  );
}

// ---- Signing ------------------------------------------------------------------------------------

export function Warnings() {
  const { r, dossier, slots, desk } = useForm();
  if (r.warnings.length === 0) return null;
  const first = r.warnings.find((w) => w.retest)?.key;
  return <ul className="space-y-1 text-[12.5px]">{r.warnings.map((w) => <li key={w.key} className="flex gap-2"><span className="text-to-check">!</span><span>{w.text} {w.key === first && !desk.running && <button type="button" className="font-medium hover:underline" onClick={() => askAgent(dossier, slots)}>Test again</button>}</span></li>)}</ul>;
}
export function SignRow({ stacked = false }: { stacked?: boolean }) {
  const { r, f, sign, dossier, cur } = useForm();
  const bad = r.problems.length > 0;
  return (
    <div className="space-y-2">
      <Warnings />
      {r.missing.length > 0 && f.action && <p className="text-[12.5px] text-muted">Still needs {r.missing.join(", ")}.</p>}
      {bad && <p className="text-[12.5px] text-broken">{r.problems.length === 1 ? "1 citation has a problem" : `${r.problems.length} citations have a problem`}: {r.problems.map((u) => <Cites key={u.label + u.at} at={u.at} cites={[u.label]} />)}</p>}
      <div className={`flex gap-2 ${stacked ? "flex-wrap" : "items-center"}`}>
        <button type="button" className="text-muted hover:text-broken" onClick={() => discardDraft(dossier)}>Discard</button><span className="flex-1" />
        <button type="button" className={btn} onClick={() => closeForm(dossier)}>Keep as draft <Kbd>Esc</Kbd></button>
        <button type="button" className={bad ? `${primary} !bg-broken !text-white` : primary} disabled={r.missing.length > 0} onClick={sign}>{bad ? `Sign with ${problemWords(r.problems)}…` : <>Sign: {sentence({ ...f, stop: "", below: "", above: "" }, cur)} <span className="opacity-60">⌘↵</span></>}</button>
      </div>
    </div>
  );
}
/** The source behind a citation clicked in the form. */
export function OpenSource({ className = "" }: { className?: string }) {
  const { open, setOpen } = useThesis();
  if (!open) return null;
  return <div className={className} data-source><SourceCard use={open} onClose={() => setOpen(undefined)} /></div>;
}
/** Esc closes the source first, then the form (the draft is kept). */
export function useEscape() {
  const { dossier } = useForm(), { open, setOpen } = useThesis();
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key !== "Escape" || document.querySelector('[aria-label^="Sign with"]')) return; e.stopImmediatePropagation(); if (open) setOpen(undefined); else closeForm(dossier); };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [open, setOpen, dossier]);
}
export const usesIn = (t: Thesis, text: string): ReadonlyArray<Use> => {
  const start = t.prose.indexOf(text); if (start < 0) return [];
  const seen = new Map<string, number>(), keys = new Set<string>();
  for (const m of t.prose.matchAll(/\[\^([^\]]+)\]/g)) { const n = seen.get(m[1]!) ?? 0; seen.set(m[1]!, n + 1); if (m.index >= start && m.index < start + text.length) keys.add(`prose-${m[1]}-${n}`); }
  return usesOf(t).filter((u) => keys.has(u.at));
};
export { thesisOf, Text };
