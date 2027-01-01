/** PROTOTYPE (throwaway): where signed Decisions show until the Timeline arrives in slice 4. In the Thesis, beside it, or a tab of their own. */
import { useState, type ReactNode } from "react";
import { Kbd } from "../components/Kbd.tsx";
import { navigate, usePathname } from "../router.ts";
import { btn, cap, Dialog, label, primary, Prose, QuestionRow, SourceCard, useThesis } from "../prototype-thesis-tab/shared.tsx";
import { problemWords, slotsOf, useStore } from "../prototype-thesis-tab/state.ts";
import { actionName, DecisionText, TestBody } from "./parts.tsx";
import { useChoices } from "./Layer.tsx";
import { correct, day, discardDraft, openForm, priceOf, sentence, useDesk, type Decision } from "./state.ts";

const useAll = (dossier: string) => {
  const desk = useDesk(dossier), slots = slotsOf(useStore(), dossier);
  const thesis = (d: { mandate: string; version?: number | undefined }) => { const s = slots.find((x) => x.mandate === d.mandate); return (s?.signed.find((v) => v.version === d.version) ?? s?.signed.at(-1))?.thesis ?? s?.proposal?.thesis; };
  return { desk, slots, thesis, all: desk.decisions.toSorted((a, b) => b.fields.date.localeCompare(a.fields.date) || b.id.localeCompare(a.id, undefined, { numeric: true })) };
};
const Tags = ({ d }: { d: Decision }) => <>{d.replacedBy && <span className="text-muted">corrected</span>}{d.replaces && <span className="text-muted">corrects {day(d.replaces.slice(0, 10)).slice(0, -5)}</span>}{d.against && <span className="text-to-check">against the verdict</span>}{d.problems > 0 && <span className="text-broken">1 broken citation</span>}</>;
const mandateName = (slots: ReturnType<typeof slotsOf>, m: string) => slots.find((s) => s.mandate === m)?.mandateName ?? m;

function DecisionView({ dossier, d, onClose }: { dossier: string; d: Decision; onClose: () => void }) {
  const { thesis, slots } = useAll(dossier), t = thesis(d), price = priceOf(dossier, t, d.fields), cur = t?.valuation.currency ?? "";
  const [all, setAll] = useState(false);
  return (
    <Dialog wide title={sentence(d.fields, cur)} onClose={onClose}>
      <DecisionText dossier={dossier} d={d} t={t} readOnly>
        <div className="flex min-h-0"><div className="min-w-0 flex-1 space-y-5 overflow-auto px-5 py-4">
          <p className="text-muted">Decided {day(d.fields.date)}, signed {d.signedAt}{price && <>, at <span className="font-mono text-fg">{price.value}</span> {cur}</>}. {d.version ? <>Acted on <b className="text-fg">{mandateName(slots, d.mandate)} v{d.version}</b> ({cap(d.verdict).toLowerCase()}).</> : "Logged without a signed Thesis."} <span className="inline-flex gap-2"><Tags d={d} /></span></p>
          <div className="font-read text-[16px]"><Prose text={d.fields.rationale} /></div>
          {d.test && <TestBody {...d.test} all={all} onAll={() => setAll(!all)} />}
          {d.test && d.test.questions.length > 0 && <div><h3 className={label}>What the agent asked, and your answers</h3><div className="divide-y divide-line">{d.test.questions.map((q) => <QuestionRow key={q.id} q={q} />)}</div></div>}
        </div><Aside /></div>
      </DecisionText>
      <div className="flex shrink-0 items-center justify-end gap-2 border-t border-line px-5 py-3"><span className="mr-auto text-muted">A signed Decision can’t be edited.</span>{!d.replacedBy && <button type="button" className={btn} onClick={() => { onClose(); correct(dossier, d.id); }}>Correct it…</button>}<button type="button" className={primary} onClick={onClose}>Close</button></div>
    </Dialog>
  );
}
function Aside() { const { open, setOpen } = useThesis(); return open ? <div className="w-72 shrink-0 overflow-auto border-l border-line px-4 py-4"><SourceCard use={open} onClose={() => setOpen(undefined)} /></div> : null; }

function DraftRow({ dossier }: { dossier: string }) {
  const { desk, thesis } = useAll(dossier), d = desk.draft;
  if (!d || desk.open) return null;
  return <div className="flex items-baseline gap-3 rounded border border-dashed border-line px-3 py-2"><span><span className="text-analyst">Your draft</span> {sentence(d.fields, thesis(d)?.valuation.currency ?? "")}</span><span className="flex-1" /><button type="button" className="text-muted hover:text-broken" onClick={() => discardDraft(dossier)}>Discard</button><button type="button" className="font-medium hover:underline" onClick={() => openForm(dossier, d.mandate)}>Continue</button></div>;
}
const Signed = ({ dossier }: { dossier: string }) => { const { desk } = useAll(dossier); return desk.justSigned ? <div role="status" className="mb-3 rounded border border-line bg-panel px-3 py-2">✓ <b>Decision signed</b> <span className="text-muted">Saved as decisions/{desk.justSigned}.md</span></div> : null; };

/** Under the verdict, on the signed Thesis: the Decisions that acted on it. */
export function InThesis({ dossier, mandate }: { dossier: string; mandate: string }) {
  const { all, thesis, desk } = useAll(dossier), [view, setView] = useState<Decision>();
  const list = all.filter((d) => d.mandate === mandate);
  if (desk.open && list.length === 0) return null;
  return (
    <section className="mt-7 border-y border-line py-4 font-ui text-[13px] leading-normal" aria-label="Your Decisions"><Signed dossier={dossier} />
      <div className="flex items-center gap-2"><h2 className={label}>Your Decisions</h2><span className="flex-1" />{!desk.draft && <button type="button" className={btn} onClick={() => openForm(dossier, mandate)}>Log a Decision <Kbd>D</Kbd></button>}</div>
      {list.length === 0 && !desk.draft && <p className="mt-1 text-muted">None yet on this Thesis.</p>}
      <div className="mt-2 space-y-1"><DraftRow dossier={dossier} />{list.map((d) => <button key={d.id} type="button" onClick={() => setView(d)} className="flex w-full items-baseline gap-3 rounded px-1 py-1 text-left hover:bg-panel"><span className="w-24 shrink-0 text-muted">{day(d.fields.date)}</span><span className={d.replacedBy ? "text-muted line-through" : "font-medium"}>{sentence(d.fields, thesis(d)?.valuation.currency ?? "")}</span><Tags d={d} /><span className="ml-auto shrink-0 text-muted">{d.version ? `v${d.version}` : ""}</span></button>)}</div>
      {view && <DecisionView dossier={dossier} d={view} onClose={() => setView(undefined)} />}
    </section>
  );
}
/** A rail beside the Thesis: signatures and Decisions in one line of time, a small Timeline. */
export function BesideThesis({ dossier, mandate }: { dossier: string; mandate: string }) {
  const { all, thesis, slots, desk } = useAll(dossier), [view, setView] = useState<Decision>();
  const iso = (s: string) => { const [d, m, y] = s.split(" "); return `${y}-${String(["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"].indexOf(m!) + 1).padStart(2, "0")}-${d!.padStart(2, "0")}`; };
  const rows: Array<{ key: string; date: string; body: ReactNode }> = [
    ...all.filter((d) => d.mandate === mandate).map((d) => ({ key: d.id, date: d.fields.date + "b", body: <button type="button" onClick={() => setView(d)} className="block w-full rounded text-left hover:bg-panel"><span className={d.replacedBy ? "text-muted line-through" : "font-medium"}>{sentence(d.fields, thesis(d)?.valuation.currency ?? "")}</span><span className="mt-0.5 line-clamp-2 text-muted">{d.fields.rationale.replace(/\[\^[^\]]+\]|\*\*/g, "")}</span><span className="flex flex-wrap gap-x-2 text-[12px]"><Tags d={d} /></span></button> })),
    ...(slots.find((s) => s.mandate === mandate)?.signed ?? []).map((v) => ({ key: `v${v.version}`, date: iso(v.at) + "a", body: <span className="text-muted">Signed Thesis v{v.version}: {cap(v.thesis.verdict).toLowerCase()}, {v.thesis.conviction} conviction</span> })),
  ].toSorted((a, b) => b.date.localeCompare(a.date));
  return (
    <aside className="w-[20rem] shrink-0 overflow-auto border-l border-line px-4 py-5 pb-20" aria-label="Your Decisions"><Signed dossier={dossier} />
      <div className="mb-3 flex items-center"><h2 className={label}>What you did</h2><span className="flex-1" />{!desk.draft && <button type="button" className={btn} onClick={() => openForm(dossier, mandate)}>Log a Decision <Kbd>D</Kbd></button>}</div>
      <DraftRow dossier={dossier} />
      <ol className="mt-3 ml-1 border-l border-line">{rows.map((r) => <li key={r.key} className="relative pb-4 pl-4"><span className={`absolute top-1.5 -left-[4.5px] size-2 rounded-full ${r.key.startsWith("v") ? "border border-line bg-bg" : "bg-fg"}`} /><span className="text-[12px] text-muted">{day(r.date.slice(0, 10))}</span><div>{r.body}</div></li>)}</ol>
      {view && <DecisionView dossier={dossier} d={view} onClose={() => setView(undefined)} />}
    </aside>
  );
}
/** The Decisions tab: every Decision on the company, whichever Mandate. */
export function DecisionsTab({ dossier }: { dossier: string }) {
  const { all, thesis, slots, desk } = useAll(dossier), [view, setView] = useState<Decision>();
  return (
    <div className="h-full overflow-auto px-6 py-6"><div className="max-w-5xl"><Signed dossier={dossier} />
      <div className="mb-3 flex items-center"><span className="text-muted">Every Decision on this company, newest first.</span><span className="flex-1" /><button type="button" className={btn} onClick={() => openForm(dossier, slots[0]!.mandate)}>{desk.draft ? "Continue your draft" : "Log a Decision"} <Kbd>D</Kbd></button></div>
      <DraftRow dossier={dossier} />
      {all.length === 0 ? <p className="mt-6 text-center text-muted">No Decisions yet.</p> : <table className="mt-2 w-full border-collapse text-left"><thead><tr className={`border-b border-line ${label}`}>{["Decided", "Decision", "Price then", "Acted on", "Why", ""].map((h) => <th key={h} className="py-1.5 pr-4 font-medium">{h}</th>)}</tr></thead>
        <tbody>{all.map((d) => <tr key={d.id} className="cursor-pointer border-b border-line align-top hover:bg-panel" onClick={() => setView(d)}><td className="py-2 pr-4 whitespace-nowrap text-muted">{day(d.fields.date)}</td><td className="py-2 pr-4"><button type="button" className={`text-left ${d.replacedBy ? "text-muted line-through" : "font-medium"}`}>{sentence(d.fields, thesis(d)?.valuation.currency ?? "")}</button></td><td className="py-2 pr-4 font-mono">{priceOf(dossier, thesis(d), d.fields)?.value}</td><td className="py-2 pr-4">{d.version ? `${mandateName(slots, d.mandate)} v${d.version}, ${d.verdict}` : "no Thesis"}</td><td className="max-w-64 py-2 pr-4"><span className="line-clamp-2 text-muted">{d.fields.rationale.replace(/\[\^[^\]]+\]|\*\*/g, "")}</span></td><td className="py-2 text-[12px]"><span className="flex flex-col"><Tags d={d} /></span></td></tr>)}</tbody></table>}
      {view && <DecisionView dossier={dossier} d={view} onClose={() => setView(undefined)} />}
    </div></div>
  );
}
/** With a tab of their own, the Thesis keeps one line about the last one. */
export function LastDecision({ dossier, mandate }: { dossier: string; mandate: string }) {
  const { all, thesis, desk } = useAll(dossier), pathname = usePathname(), last = all.find((d) => d.mandate === mandate && !d.replacedBy), { show } = useChoices(), [view, setView] = useState<Decision>();
  const go = () => { if (show !== "tab") return last ? setView(last) : openForm(dossier, mandate); const p = new URLSearchParams(location.search); p.set("list", "1"); navigate(`${pathname}?${p}`); };
  return <div className="mt-5 font-ui text-[13px] leading-normal"><Signed dossier={dossier} />{(last || desk.draft) && <p className="text-muted">{last ? <>Last Decision: <button type="button" className="font-medium text-fg hover:underline" onClick={go}>{sentence(last.fields, thesis(last)?.valuation.currency ?? "")}</button>, {day(last.fields.date)}</> : <button type="button" className="text-analyst hover:underline" onClick={go}>Your draft Decision</button>}</p>}{view && <DecisionView dossier={dossier} d={view} onClose={() => setView(undefined)} />}</div>;
}
export { actionName };
