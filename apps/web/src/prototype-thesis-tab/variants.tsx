/** PROTOTYPE (throwaway): three structures for the same Thesis tab. */
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { Kbd } from "../components/Kbd.tsx";
import { typing, useKey } from "../keys.ts";
import { useChoices } from "../prototype-decision/Layer.tsx";
import { BesideThesis, InThesis, LastDecision } from "../prototype-decision/list.tsx";
import { useDesk } from "../prototype-decision/state.ts";
import { useSearch } from "../router.ts";
import {
  btn, cap, Chip, Cites, ConvictionSelect, EditedByYou, label, MetaLine, Notices, primary, Prose, ProseEditor, QuestionRow, RedraftButton, Select, SourceCard, StatusSelect, Suggested, Text, useThesis, ValueBar, VerdictSelect,
} from "./shared.tsx";
import { addItem, edit, isProblem, nextVersion, problemWords, removeItem, setItem, suggestedOf, usesOf, type Item, type Use } from "./state.ts";

type List = "pillars" | "catalysts" | "kill";
const NAMES: Record<List, { one: string; many: string; story: string }> = {
  pillars: { one: "Pillar", many: "Pillars", story: "Why it holds" },
  catalysts: { one: "Catalyst", many: "Catalysts", story: "What should move it" },
  kill: { one: "Kill criterion", many: "Kill criteria", story: "What would end it" },
};
const goTo = (at: string) => {
  const el = document.querySelector(`[data-at="${CSS.escape(at)}"]`) ?? document.querySelector(`[data-use="${CSS.escape(at)}"]`);
  if (!el) return;
  el.scrollIntoView({ block: "center", behavior: "smooth" });
  el.classList.remove("proto-flash"); void (el as HTMLElement).offsetWidth; el.classList.add("proto-flash");
};
const useSignKey = () => {
  const { askSign, readOnly } = useThesis();
  useEffect(() => {
    if (readOnly) return;
    const onKey = (e: KeyboardEvent) => { if ((e.metaKey || e.ctrlKey) && e.key === "Enter" && !document.querySelector('[role="dialog"]')) { e.preventDefault(); askSign(); } };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [askSign, readOnly]);
};
const useEscCloses = () => { const { open, setOpen } = useThesis(); useKey("Escape", () => setOpen(undefined), open !== undefined); };

// ==== A · Form =======================================================================

export function VariantA() {
  const { t, open, setOpen, problems, readOnly, askSign, slot, dossier, edited } = useThesis();
  const [prose, setProse] = useState(false);
  useSignKey(); useEscCloses();
  const todo = t.questions.filter((q) => q.status === "open").length;
  const [asked, setAsked] = useState(true);
  const v = nextVersion(slot);
  return (
    <div className="flex h-full min-h-0">
      <div className="flex min-w-0 flex-1 flex-col">
        <div className="min-h-0 flex-1 overflow-auto px-6 pt-5 pb-10">
          <div className="mx-auto max-w-5xl">
            <MetaLine /><Notices />
            {t.questions.length > 0 && (
              <section className="mb-4 rounded border border-line px-4 py-2.5">
                <div className="flex items-center gap-3"><button type="button" aria-expanded={asked} onClick={() => setAsked(!asked)} className="font-semibold">{asked ? "▾" : "▸"} The agent’s questions</button><span className="text-muted">{todo === 0 ? "all answered or skipped" : readOnly ? `${todo} left unanswered` : `${todo} of ${t.questions.length} to answer`}</span><span className="flex-1" /><RedraftButton /></div>
                {asked && <div className="mt-1 divide-y divide-line">{t.questions.map((q) => <QuestionRow key={q.id} q={q} />)}</div>}
              </section>
            )}
            <div className="grid gap-4 lg:grid-cols-2">
              <Box title="Verdict" edited={edited.has("verdict") || edited.has("conviction")}><div className="flex items-baseline gap-3"><VerdictSelect className="text-[17px] font-semibold" /><span className="text-muted">conviction</span><ConvictionSelect /></div></Box>
              <Box title="Valuation" edited={edited.has("valuation") || edited.has("method")}><ValuationForm /></Box>
              <Box title="Pillars" className="lg:row-span-2"><Items list="pillars" /></Box>
              <Box title="Kill criteria"><Items list="kill" /></Box>
              <Box title="Catalysts"><Items list="catalysts" /></Box>
              <Box title="Strongest objection" at="objection" edited={edited.has("objection")} className="lg:col-span-2"><ObjectionField /></Box>
            </div>
            <div className="mt-8 mb-2 flex items-center gap-3"><h2 className={label}>Prose</h2>{edited.has("prose") && <EditedByYou />}<span className="flex-1" />{!readOnly && <button type="button" className={btn} onClick={() => setProse(!prose)}>{prose ? "Done" : "Edit"}</button>}</div>
            <div className="max-w-[44rem]">{prose && !readOnly ? <ProseEditor onDone={() => setProse(false)} /> : t.prose ? <Prose text={t.prose} /> : <p className="text-muted">Nothing written yet.</p>}</div>
          </div>
        </div>
        {!readOnly && (
          <div className="flex shrink-0 flex-wrap items-center gap-x-3 gap-y-1 border-t border-line bg-panel px-6 py-2.5 pr-6">
            {problems.length === 0 ? <span className="text-muted">Every citation that can be checked is verified</span> : <><b>{problemWords(problems)}</b>{problems.map((u) => <button key={u.label + u.at} type="button" className="flex items-center gap-1 text-accent hover:underline" onClick={() => { setOpen(u); goTo(u.at); }}>{u.where}</button>)}</>}
            <span className="flex-1" /><button type="button" className={primary} onClick={askSign}>Sign v{v}… <span className="opacity-60">⌘↵</span></button>
          </div>
        )}
      </div>
      {open && <aside className="w-80 shrink-0 overflow-auto border-l border-line px-4 py-5" aria-label="Citation"><SourceCard use={current(open, t)} onClose={() => setOpen(undefined)} /></aside>}
    </div>
  );
}
/** The open citation as it is now: a fix changes its state. */
const current = (use: Use, t: Parameters<typeof usesOf>[0]): Use => usesOf(t).find((u) => u.label === use.label && u.at === use.at) ?? { ...use, state: "verified" };

function Box({ title, children, className = "", edited, at }: { title: string; children: ReactNode; className?: string; edited?: boolean; at?: string }) {
  return <section data-at={at} className={`rounded border border-line px-4 py-3 ${className}`}><div className="mb-2 flex items-center gap-2"><h2 className={label}>{title}</h2>{edited && <EditedByYou />}</div>{children}</section>;
}
const inputBox = "rounded border border-line bg-bg px-2 py-1 focus-within:border-accent";
function ValuationForm() {
  const { t, dossier, readOnly } = useThesis();
  const v = t.valuation;
  const put = (x: Partial<typeof v>) => edit(dossier, (y) => ({ ...y, valuation: { ...y.valuation, ...x } }));
  const num = (k: "low" | "high" | "currency", w: string, hint: string) => readOnly ? <span className="font-mono">{v[k]}</span> : <input value={v[k]} placeholder={hint} onChange={(e) => put({ [k]: e.target.value })} className={`${inputBox} font-mono ${w}`} />;
  return (
    <div data-at="valuation">
      <div className="flex flex-wrap items-center gap-2"><span className="text-muted">Fair value</span>{num("low", "w-20", "low")}<span>–</span>{num("high", "w-20", "high")}{num("currency", "w-14", "EUR")}<Cites at="valuation" cites={[...v.cites, v.priceCite]} onChange={readOnly ? undefined : (cites) => put({ cites: cites.filter((c) => c !== v.priceCite) })} /></div>
      <ValueBar t={t} />
      {readOnly ? <p className="mt-2 text-muted">{v.method}</p> : <Text value={v.method} onChange={(method) => put({ method })} placeholder="How you got there" className="mt-2 text-muted" />}
    </div>
  );
}
function Items({ list }: { list: List }) {
  const { t, dossier, readOnly, edited } = useThesis();
  return (
    <div className="space-y-2.5">
      {t[list].map((i) => (
        <div key={i.id} data-at={i.id} className="group flex gap-2 rounded">
          <span className="w-5 shrink-0 pt-1.5 font-mono text-[11.5px] text-muted">{i.id}</span>
          <div className={`min-w-0 flex-1 ${readOnly ? "py-1" : inputBox} ${edited.has(i.id) ? "border-l-2 !border-l-analyst" : ""}`}>
            {readOnly ? <p>{i.text}</p> : <Text value={i.text} onChange={(text) => setItem(dossier, list, i.id, { text })} placeholder={`${NAMES[list].one}…`} />}
            <ItemMeta list={list} i={i} />
          </div>
        </div>
      ))}
      {!readOnly && <button type="button" className="ml-7 text-muted hover:text-fg" onClick={() => addItem(dossier, list)}>+ add {NAMES[list].one}</button>}
    </div>
  );
}
function ItemMeta({ list, i, remove = true }: { list: List; i: Item; remove?: boolean }) {
  const { dossier, readOnly, edited } = useThesis();
  return (
    <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1">
      {list === "kill" && <StatusSelect item={i} onChange={(status) => setItem(dossier, list, i.id, { status })} />}
      {list === "catalysts" && (readOnly ? <span className="text-[11.5px] text-muted">{i.expected}</span> : <input value={i.expected ?? ""} placeholder="when?" onChange={(e) => setItem(dossier, list, i.id, { expected: e.target.value })} className="w-56 truncate rounded bg-transparent text-[11.5px] text-muted outline-none focus:bg-panel" />)}
      <Cites at={i.id} cites={i.cites} onChange={readOnly ? undefined : (cites) => setItem(dossier, list, i.id, { cites })} />
      {i.suggested && <Suggested onConfirm={() => setItem(dossier, list, i.id, {})} />}
      {edited.has(i.id) && <EditedByYou />}
      {remove && !readOnly && <button type="button" className="ml-auto text-[11.5px] text-muted opacity-0 group-hover:opacity-100 hover:text-broken focus:opacity-100" onClick={() => removeItem(dossier, list, i.id)}>Remove</button>}
    </div>
  );
}
function ObjectionField({ className = "" }: { className?: string }) {
  const { t, dossier, readOnly } = useThesis();
  const put = (x: Partial<typeof t.objection>) => edit(dossier, (y) => ({ ...y, objection: { ...y.objection, ...x } }));
  return (
    <div className={readOnly || className ? className : inputBox}>
      {readOnly ? <p>{t.objection.text || "—"}</p> : <Text value={t.objection.text} onChange={(text) => put({ text })} placeholder="The best argument against your own verdict" className={className} />}
      <div className="mt-1 font-ui text-[13px]"><Cites at="objection" cites={t.objection.cites} onChange={readOnly ? undefined : (cites) => put({ cites })} /></div>
    </div>
  );
}

// ==== B · Document ====================================================================

function Article({ top, end, call }: { top?: ReactNode; end?: ReactNode; call?: ReactNode }) {
  const { t, readOnly, edited, dossier } = useThesis();
  const [prose, setProse] = useState(false);
  const margin = (keys: ReadonlyArray<string>) => (keys.some((k) => edited.has(k)) ? "border-analyst" : readOnly ? "border-transparent" : "border-dotted border-line");
  return (
        <article className="mx-auto max-w-[44rem] px-10 pt-7 font-read text-[18px] leading-[1.55]">
          <div className="font-ui text-[13px] leading-normal"><Notices />{top}</div>
          <div className={`-ml-5 border-l-2 pl-[18px] ${margin(["verdict", "conviction", "valuation", "method"])}`} data-at="valuation">
            <h1 className="flex flex-wrap items-baseline gap-x-2 text-[34px] leading-tight font-semibold tracking-tight"><VerdictSelect className="-ml-1.5 border-transparent !bg-transparent" /><span className="text-[20px] font-normal text-muted">with <ConvictionSelect className="border-transparent !bg-transparent !px-0.5" /> conviction</span></h1>
            <ValueBar t={t} />
            <p className="text-[16px]">Fair value <Inline k="low" /> to <Inline k="high" /> {t.valuation.currency} a share. <span className="font-ui"><Cites at="valuation" cites={[...t.valuation.cites, t.valuation.priceCite]} /></span></p>
            {readOnly ? <p className="text-[15px] text-muted">{t.valuation.method}</p> : <Text value={t.valuation.method} onChange={(method) => edit(dossier, (y) => ({ ...y, valuation: { ...y.valuation, method } }))} placeholder="How you got there" className="rounded text-[15px] text-muted hover:bg-panel focus:bg-panel" />}
          </div>
          {call}
          {(["pillars", "kill"] as const).map((l) => <Story key={l} list={l} margin={margin} />)}
          <section className="mt-9" data-at="objection"><h2 className="text-[21px] font-semibold">The strongest objection</h2><div className={`mt-2 -ml-5 border-l-2 pl-[18px] ${margin(["objection"])}`}><ObjectionField className="rounded italic hover:bg-panel focus:bg-panel" /></div></section>
          <Story list="catalysts" margin={margin} />
          <div className="mt-10 mb-3 flex items-center gap-3 border-t border-line pt-6 font-ui text-[13px]"><span className={label}>The full case</span>{edited.has("prose") && <EditedByYou />}<span className="flex-1" />{!readOnly && <button type="button" className={btn} onClick={() => setProse(!prose)}>{prose ? "Done" : "Edit"}</button>}</div>
          {prose && !readOnly ? <ProseEditor onDone={() => setProse(false)} /> : t.prose ? <Prose text={t.prose} /> : <p className="text-muted">Nothing written yet.</p>}
          {end}
        </article>
  );
}
export function VariantB() {
  const { t, open, setOpen } = useThesis();
  useSignKey(); useEscCloses();
  return (
    <div className="flex h-full min-h-0">
      <div className="min-w-0 flex-1 overflow-auto pb-24"><Article /></div>
      <aside className="w-[21rem] shrink-0 overflow-auto border-l border-line px-4 py-5 pb-20" aria-label={open ? "Citation" : "Before you sign"}>
        {open ? <SourceCard use={current(open, t)} onClose={() => setOpen(undefined)} /> : <Rail />}
      </aside>
    </div>
  );
}
function Inline({ k }: { k: "low" | "high" }) {
  const { t, dossier, readOnly } = useThesis();
  if (readOnly) return <b>{t.valuation[k]}</b>;
  return <input value={t.valuation[k]} aria-label={k} placeholder={k} size={Math.max(3, t.valuation[k].length)} onChange={(e) => edit(dossier, (y) => ({ ...y, valuation: { ...y.valuation, [k]: e.target.value } }))} className="rounded bg-transparent text-center font-semibold outline-none hover:bg-panel focus:bg-panel" />;
}
function Story({ list, margin }: { list: List; margin: (k: ReadonlyArray<string>) => string }) {
  const { t, dossier, readOnly } = useThesis();
  return (
    <section className="mt-9">
      <h2 className="text-[21px] font-semibold">{NAMES[list].story} <span className="font-ui text-[12px] font-normal text-muted">{NAMES[list].many}</span></h2>
      <div className="mt-2 space-y-3">
        {t[list].map((i) => (
          <div key={i.id} data-at={i.id} className={`group -ml-5 border-l-2 pl-[18px] ${margin([i.id])}`}>
            {readOnly ? <p>{i.text}</p> : <Text value={i.text} onChange={(text) => setItem(dossier, list, i.id, { text })} placeholder={`${NAMES[list].one}…`} className="rounded hover:bg-panel focus:bg-panel" />}
            <div className="flex items-baseline gap-2 font-ui text-[13px] leading-normal"><span className="font-mono text-[11.5px] text-muted">{i.id}</span><div className="flex-1"><ItemMeta list={list} i={i} /></div></div>
          </div>
        ))}
        {!readOnly && <button type="button" className="font-ui text-[13px] text-muted hover:text-fg" onClick={() => addItem(dossier, list)}>+ add {NAMES[list].one}</button>}
      </div>
    </section>
  );
}
/** B's rail: everything between the analyst and signing, each a jump into the document. */
function Rail() {
  const { t, readOnly, problems, setOpen, askSign, slot, dossier } = useThesis();
  const suggested = suggestedOf(t);
  if (readOnly) return <div className="space-y-5"><MetaLine stacked />{t.questions.length > 0 && <div><h3 className={label}>What the agent asked</h3><div className="divide-y divide-line">{t.questions.map((q) => <QuestionRow key={q.id} q={q} />)}</div></div>}</div>;
  return (
    <div className="space-y-5">
      <MetaLine stacked />
      <button type="button" className={`${primary} w-full justify-center`} onClick={askSign}>Sign v{nextVersion(slot)}… <span className="opacity-60">⌘↵</span></button>
      <h3 className="text-[14px] font-semibold">Before you sign</h3>
      <div><h4 className={label}>Citations</h4>
        {problems.length === 0 ? <p className="mt-1 text-muted">✓ Nothing to fix</p> : <ul className="mt-1 space-y-1.5">{problems.map((u) => <li key={u.label + u.at}><button type="button" className="flex w-full gap-1.5 text-left hover:underline" onClick={() => { setOpen(u); goTo(u.at); }}><span><Mark use={u} /></span><span className="line-clamp-2">{u.where}: {u.claim}</span></button></li>)}</ul>}</div>
      {t.questions.length > 0 && <div><div className="flex items-center justify-between"><h4 className={label}>The agent’s questions</h4><RedraftButton /></div><div className="divide-y divide-line">{t.questions.map((q) => <QuestionRow key={q.id} q={q} />)}</div></div>}
      {suggested.length > 0 && <div><h4 className={label}>Thresholds the agent chose</h4><ul className="mt-1 space-y-1">{suggested.map((i) => <li key={i.id} className="flex gap-2"><button type="button" className="min-w-0 flex-1 truncate text-left hover:underline" onClick={() => goTo(i.id)}><span className="font-mono text-[11.5px] text-muted">{i.id}</span> {i.text}</button><button type="button" className="text-muted hover:text-fg" onClick={() => setItem(dossier, i.id.startsWith("p") ? "pillars" : "kill", i.id, {})}>Confirm</button></li>)}</ul></div>}
      {!t.objection.text.trim() && <button type="button" className="text-to-check hover:underline" onClick={() => goTo("objection")}>The strongest objection is empty</button>}
    </div>
  );
}
const Mark = ({ use }: { use: Use }) => <span className={use.state === "broken" ? "text-broken" : "text-to-check"}>{use.state === "broken" ? "✗" : use.state === "toCheck" ? "?" : "⟳"}</span>;

// ==== C · Review desk ===================================================================

type Stop = { readonly key: string; readonly group: string; readonly name: string };
const reviewed = new Map<string, ReadonlySet<string>>();
/** Drafts are always reviewed at the desk. A signed version opens as one page, or stays at the desk with ?view=desk. */
export function VariantC() {
  const { readOnly } = useThesis();
  const desk = new URLSearchParams(useSearch()).get("view") === "desk";
  return readOnly && !desk ? <SignedPage /> : <Desk />;
}
function SignedPage() {
  const { t, open, setOpen, dossier, slot } = useThesis(), { show } = useChoices(), deciding = useDesk(dossier).open;
  useEscCloses();
  const at = { dossier, mandate: slot.mandate };
  return (
    <div className="flex h-full min-h-0">
      <div className="min-w-0 flex-1 overflow-auto pb-24">
        <Article top={<MetaLine />} call={show === "page" ? <InThesis {...at} /> : show === "tab" ? <LastDecision {...at} /> : undefined} end={t.questions.length > 0 && (
          <section className="mt-10 border-t border-line pt-6 font-ui text-[13px] leading-normal"><h2 className={label}>What the agent asked, and your answers</h2><div className="mt-1 divide-y divide-line">{t.questions.map((q) => <QuestionRow key={q.id} q={q} />)}</div></section>
        )} />
      </div>
      {open && <aside className="w-[21rem] shrink-0 overflow-auto border-l border-line px-4 py-5 pb-20" aria-label="Citation"><SourceCard use={current(open, t)} onClose={() => setOpen(undefined)} /></aside>}
      {show === "rail" && !open && !deciding && <BesideThesis {...at} />}
    </div>
  );
}
function Desk() {
  const { t, readOnly, problems, edited, dossier, slot, askSign } = useThesis();
  const id = `${dossier}/${slot.mandate}`;
  const [marks, setMarks] = useState<ReadonlyMap<string, ReadonlySet<string>>>(new Map(reviewed));
  const done = marks.get(id) ?? new Set<string>();
  const sections = t.prose ? t.prose.split(/\n(?=## )/) : [""];
  const stops: ReadonlyArray<Stop> = [
    ...t.questions.map((q, i) => ({ key: q.id, group: "The agent’s questions", name: q.question || `Question ${i + 1}` })),
    { key: "verdict", group: "The call", name: `${cap(t.verdict) || "Verdict"}${t.conviction ? `, ${t.conviction} conviction` : ""}` }, { key: "valuation", group: "The call", name: t.valuation.low ? `Fair value ${t.valuation.low}–${t.valuation.high}` : "Valuation" }, { key: "objection", group: "The call", name: "Strongest objection" },
    ...(["pillars", "kill", "catalysts"] as const).flatMap((l) => t[l].map((i) => ({ key: i.id, group: NAMES[l].many, name: i.text || "Empty" }))),
    ...sections.map((s, i) => ({ key: `s${i}`, group: "Prose", name: /^## (.*)/.exec(s)?.[1] ?? "Opening" })),
  ];
  const [at, setAt] = useState("verdict");
  const index = Math.max(0, stops.findIndex((s) => s.key === at)), stop = stops[index]!;
  const move = useCallback((d: number) => setAt(stops[Math.min(stops.length - 1, Math.max(0, index + d))]!.key), [stops, index]);
  const keep = () => { reviewed.set(id, new Set([...done, stop.key])); setMarks(new Map(reviewed)); const next = [...stops.slice(index + 1), ...stops.slice(0, index)].find((s) => !isDone(s)); if (next) setAt(next.key); };
  useKey("j", () => move(1)); useKey("k", () => move(-1)); useKey("e", () => document.querySelector<HTMLElement>("[data-desk] textarea, [data-desk] select")?.focus(), !readOnly);
  useSignKey();
  const pane = useRef<HTMLDivElement>(null);
  useEffect(() => { pane.current?.scrollTo(0, 0); document.querySelector(`[data-stop="${stop.key}"]`)?.scrollIntoView({ block: "nearest" }); }, [stop.key]);
  useEffect(() => {
    if (readOnly) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === "Enter" && !e.metaKey && !e.ctrlKey && !typing(e.target) && !(e.target instanceof HTMLButtonElement) && !document.querySelector('[role="dialog"]')) { e.preventDefault(); keep(); } };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });
  const starts = sections.reduce<Array<number>>((a, s, i) => [...a, i === 0 ? 0 : a[i - 1]! + sections[i - 1]!.length + 1], []);
  const usesAt = (key: string) => {
    if (!key.startsWith("s")) return usesOf(t).filter((u) => u.at === key);
    const i = Number(key.slice(1)), from = starts[i]!, to = from + sections[i]!.length;
    const seen = new Map<string, number>(), keys = new Set<string>();
    for (const m of t.prose.matchAll(/\[\^([^\]]+)\]/g)) { const n = seen.get(m[1]!) ?? 0; seen.set(m[1]!, n + 1); if (m.index >= from && m.index < to) keys.add(`prose-${m[1]}-${n}`); }
    return usesOf(t).filter((u) => keys.has(u.at));
  };
  const question = t.questions.find((q) => q.id === stop.key);
  const isDone = (s: Stop) => done.has(s.key) || edited.has(s.key) || t.questions.some((q) => q.id === s.key && q.status !== "open");
  const count = stops.filter(isDone).length;
  const uses = usesAt(stop.key).toSorted((a, b) => Number(isProblem(b.state)) - Number(isProblem(a.state)));
  return (
    <div className="flex h-full min-h-0">
      <nav className="flex w-72 shrink-0 flex-col border-r border-line" aria-label="What to review">
        <div className="min-h-0 flex-1 overflow-auto px-2 py-3">
          {stops.map((s, i) => {
            const bad = usesAt(s.key).find((u) => isProblem(u.state));
            return (
              <div key={s.key} data-stop={s.key}>
                {s.group !== stops[i - 1]?.group && <div className={`${label} px-2 pt-3 pb-1`}>{s.group}</div>}
                <button type="button" aria-current={s.key === stop.key} onClick={() => setAt(s.key)} className={`flex w-full gap-2 rounded px-2 py-1 text-left ${s.key === stop.key ? "bg-selected font-medium" : "hover:bg-panel"}`}>
                  <span className={`w-3 shrink-0 text-center ${edited.has(s.key) ? "text-analyst" : "text-muted"}`}>{readOnly ? "" : edited.has(s.key) ? "✎" : isDone(s) ? "✓" : "○"}</span>
                  <span className={`truncate ${isDone(s) && s.key !== stop.key && !readOnly ? "text-muted" : ""}`}>{s.name}</span>{bad && <span className="ml-auto"><Mark use={bad} /></span>}
                </button>
              </div>
            );
          })}
        </div>
        {!readOnly && <div className="shrink-0 border-t border-line px-3 py-3 pb-4"><div className="mb-2 flex justify-between text-muted"><span>{count} of {stops.length} reviewed</span>{problems.length > 0 && <span className="text-broken">{problemWords(problems)}</span>}</div><div className="mb-2.5 h-1 rounded bg-panel-2"><div className="h-1 rounded bg-accent" style={{ width: `${(count / stops.length) * 100}%` }} /></div><button type="button" className={`${primary} w-full justify-center`} onClick={askSign}>Sign v{nextVersion(slot)}… <span className="opacity-60">⌘↵</span></button></div>}
      </nav>
      <div ref={pane} className="min-w-0 flex-1 overflow-auto px-8 pt-5 pb-24">
        <MetaLine /><Notices />{!readOnly && <div className="mb-4"><LastDecision dossier={dossier} mandate={slot.mandate} /></div>}
        <div data-desk className="max-w-3xl pt-2">
          <p className={label}>{stop.group}{/^[pxk]\d/.test(stop.key) && ` · ${stop.key}`}</p>
          <div className="mt-2 text-[17px]"><DeskItem at={stop.key} question={question !== undefined} section={stop.key.startsWith("s") ? sections[Number(stop.key.slice(1))]! : ""} onSection={(s) => { const i = Number(stop.key.slice(1)); edit(dossier, (x) => ({ ...x, prose: sections.map((y, n) => (n === i ? s : y)).join("\n") })); }} /></div>
          {!readOnly && !question && <div className="mt-4 flex items-center gap-2"><button type="button" className={primary} onClick={keep}>Looks right <span className="opacity-60">↵</span></button><span className="text-muted"><Kbd>E</Kbd> edit · <Kbd>J</Kbd> <Kbd>K</Kbd> next, previous</span></div>}
          {uses.length > 0 && (
            <div className="mt-7"><h3 className={label}>What it rests on</h3>
              <div className="mt-2 grid gap-3 lg:grid-cols-2">{uses.map((u) => <div key={u.label + u.at} className={`rounded border px-3 py-2.5 ${isProblem(u.state) ? "border-current text-broken [&_*:not(button)]:text-fg" : "border-line"}`}><SourceCard use={u} /></div>)}</div></div>
          )}
        </div>
      </div>
    </div>
  );
}
function DeskItem({ at, question, section, onSection }: { at: string; question: boolean; section: string; onSection: (s: string) => void }) {
  const { t, dossier, readOnly } = useThesis();
  const [editing, setEditing] = useState(false);
  useEffect(() => setEditing(false), [at]);
  if (question) return <div className="text-[14px]"><QuestionRow key={at} open q={t.questions.find((q) => q.id === at)!} /><RedraftButton /></div>;
  if (at === "verdict") return <div><div className="flex items-baseline gap-3"><VerdictSelect className="text-[24px] font-semibold" /><span className="text-muted">with</span><ConvictionSelect /><span className="text-muted">conviction</span></div>{t.prose && <div className="mt-5 border-l-2 border-line pl-5"><Prose text={t.prose.split(/\n(?=## )/)[0]!} /></div>}</div>;
  if (at === "valuation") return <div className="text-[14px]"><ValuationForm /></div>;
  if (at === "objection") return <ObjectionField className="rounded px-1 text-[17px] hover:bg-panel focus:bg-panel" />;
  if (at.startsWith("s")) return editing ? <div><textarea autoFocus value={section} onChange={(e) => onSection(e.target.value)} className="h-96 w-full rounded border border-line bg-bg p-3 font-read text-[16px]" /><button type="button" className={btn} onClick={() => setEditing(false)}>Done</button></div> : <div>{section ? <Prose text={section} /> : <p className="text-muted">Nothing written yet.</p>}{!readOnly && <button type="button" className={`${btn} mt-3 text-[13px]`} onClick={() => setEditing(true)}>Edit this section</button>}</div>;
  const list: List = at[0] === "p" ? "pillars" : at[0] === "x" ? "kill" : "catalysts";
  const i = t[list].find((x) => x.id === at);
  if (!i) return null;
  return <div className="group">{readOnly ? <p>{i.text}</p> : <Text value={i.text} onChange={(text) => setItem(dossier, list, i.id, { text })} className="rounded px-1 hover:bg-panel focus:bg-panel" />}<div className="mt-1 text-[13px]"><ItemMeta list={list} i={i} /></div></div>;
}
void Chip; void Select;
