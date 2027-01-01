/** PROTOTYPE (throwaway): three ways to log a Decision. A · Ticket, B · Beside the Thesis, C · Review desk. */
import { useEffect, useRef, useState, type ReactNode } from "react";
import { Kbd } from "../components/Kbd.tsx";
import { typing, useKey } from "../keys.ts";
import { label, primary, Prose, QuestionRow, SourceCard, useThesis } from "../prototype-thesis-tab/shared.tsx";
import { isProblem } from "../prototype-thesis-tab/state.ts";
import { ActionPicker, ActsOn, AskAgent, LevelBar, Levels, Maths, OpenSource, Questions, Reason, SignRow, statusTone, TestResult, useEscape, useForm, usesIn } from "./parts.tsx";
import { buying, sentence } from "./state.ts";

// ==== A · Ticket: a dialog over whatever is open =======================================

export function Ticket() {
  const { f, d } = useForm(), { open } = useThesis();
  useEscape();
  return (
    <div className="fixed inset-0 z-30 flex items-start justify-center gap-3 bg-black/30 px-4 pt-[7vh]">
      <div role="dialog" aria-modal="true" aria-label="Log a Decision" className="flex max-h-[86vh] w-full max-w-[43rem] flex-col rounded-lg border border-line bg-bg shadow-2xl">
        <h2 className="shrink-0 border-b border-line px-5 py-3 text-[15px] font-semibold">{d.replaces ? "Correct a Decision" : "Log a Decision"}</h2>
        <div className="min-h-0 flex-1 space-y-4 overflow-auto px-5 py-4">
          <ActsOn /><ActionPicker />
          {f.action && <><Levels />{buying(f.action) && <LevelBar />}<Maths /><AskAgent /><TestResult /><Questions /><Reason /></>}
        </div>
        <div className="shrink-0 border-t border-line px-5 py-3"><SignRow /></div>
      </div>
      {open && <OpenSource className="w-80 shrink-0 rounded-lg border border-line bg-bg px-4 py-4 shadow-2xl" />}
    </div>
  );
}

// ==== B · Beside: a panel next to the Thesis, which stays readable ========================

export function Beside() {
  const { f, d } = useForm(), { open } = useThesis();
  useEscape();
  return (
    <aside aria-label="Log a Decision" className="flex w-[29rem] shrink-0 flex-col border-l border-line bg-bg">
      <div className="flex shrink-0 items-baseline justify-between border-b border-line px-5 py-3"><h2 className="text-[15px] font-semibold">{d.replaces ? "Correct a Decision" : "Log a Decision"}</h2></div>
      {open ? <OpenSource className="min-h-0 flex-1 overflow-auto px-5 py-4" /> : (
        <div className="min-h-0 flex-1 space-y-4 overflow-auto px-5 py-4">
          <ActsOn /><ActionPicker />
          {f.action && <><Levels columns="grid-cols-2" />{buying(f.action) && <LevelBar />}<Maths /><Reason rows={5} /><AskAgent /><TestResult /><Questions /></>}
        </div>
      )}
      <div className="shrink-0 border-t border-line px-5 py-3"><SignRow stacked /></div>
    </aside>
  );
}

// ==== C · Review desk: the same desk as a Thesis draft, one item at a time =====================

interface Stop { readonly key: string; readonly group: string; readonly name: string; readonly flag?: boolean; readonly text?: string; readonly body: ReactNode }
const seen = new Map<string, ReadonlySet<string>>();
export function DecisionDesk() {
  const { f, d, dossier, cur, r } = useForm(), { t } = useThesis();
  useEscape();
  const id = `${dossier}/${d.mandate}/${d.test ? d.test.of.below + d.test.of.stop : "hand"}`;
  const [marks, setMarks] = useState<ReadonlyMap<string, ReadonlySet<string>>>(new Map(seen));
  const done = marks.get(id) ?? new Set<string>(), [at, setAt] = useState("order");
  const big = "font-read text-[17px]";
  const stops: ReadonlyArray<Stop> = [
    { key: "order", group: "The Decision", name: sentence(f, cur), body: <div className="space-y-5"><ActsOn /><ActionPicker />{f.action && <><Levels />{buying(f.action) && <LevelBar />}<Maths /><AskAgent /></>}</div> },
    { key: "why", group: "The Decision", name: "Why", text: f.rationale, body: <Reason rows={8} /> },
    ...(d.test ? [
      ...d.test.questions.map((q) => ({ key: q.id, group: "The agent’s questions", name: q.question, body: <QuestionRow key={q.id} open q={q} /> })),
      ...d.test.tests.map((x, i) => ({ key: `t${i}`, group: `Against Thesis v${d.test!.version}`, name: x.name, flag: x.flag, text: x.text, body: <><p className="text-[20px] font-semibold">{x.name}</p><p className={x.flag ? "text-to-check" : "text-muted"}>{x.result}</p><div className={`mt-2 ${big}`}><Prose text={x.text} /></div></> })),
      ...d.test.kill.map((k) => ({ key: k.id, group: "Kill criteria", name: k.text, flag: k.status !== "clear", text: k.evidence, body: <><p className="text-[17px]">{k.text} <span className={`ml-1 text-[13px] ${statusTone(k.status)}`}>{k.status}</span></p><div className={`mt-2 text-muted ${big}`}><Prose text={k.evidence} /></div></> })),
      ...d.test.argues.map((a, i) => ({ key: `a${i}`, group: "What argues against it", name: a.replace(/\*\*(.*?)\*\*.*/, "$1"), text: a, body: <div className={big}><Prose text={a} /></div> })),
    ] : []),
  ];
  const index = Math.max(0, stops.findIndex((s) => s.key === at)), stop = stops[index]!;
  const isDone = (s: Stop) => done.has(s.key) || d.test?.questions.some((q) => q.id === s.key && q.status !== "open") === true;
  const keep = () => { seen.set(id, new Set([...done, stop.key])); setMarks(new Map(seen)); const next = [...stops.slice(index + 1), ...stops.slice(0, index)].find((s) => !isDone(s)); if (next) setAt(next.key); };
  const move = (n: number) => setAt(stops[Math.min(stops.length - 1, Math.max(0, index + n))]!.key);
  useKey("j", () => move(1)); useKey("k", () => move(-1));
  useEffect(() => { const onKey = (e: KeyboardEvent) => { if (e.key === "Enter" && !e.metaKey && !e.ctrlKey && !typing(e.target) && !(e.target instanceof HTMLButtonElement) && !document.querySelector('[role="dialog"]')) { e.preventDefault(); keep(); } }; window.addEventListener("keydown", onKey); return () => window.removeEventListener("keydown", onKey); });
  const pane = useRef<HTMLDivElement>(null);
  useEffect(() => { pane.current?.scrollTo(0, 0); document.querySelector(`[data-stop="${stop.key}"]`)?.scrollIntoView({ block: "nearest" }); }, [stop.key]);
  const uses = stop.text ? usesIn(t, stop.text).filter((u, i, l) => l.findIndex((x) => x.label === u.label) === i).toSorted((a, b) => Number(isProblem(b.state)) - Number(isProblem(a.state))) : [];
  const count = stops.filter(isDone).length;
  return (
    <div className="flex h-full min-h-0">
      <nav className="flex w-80 shrink-0 flex-col border-r border-line" aria-label="What to review">
        <div className="min-h-0 flex-1 overflow-auto px-2 py-3">{stops.map((s, i) => (
          <div key={s.key} data-stop={s.key}>{s.group !== stops[i - 1]?.group && <div className={`${label} px-2 pt-3 pb-1`}>{s.group}</div>}
            <button type="button" aria-current={s.key === stop.key} onClick={() => setAt(s.key)} className={`flex w-full gap-2 rounded px-2 py-1 text-left ${s.key === stop.key ? "bg-selected font-medium" : "hover:bg-panel"}`}><span className="w-3 shrink-0 text-center text-muted">{isDone(s) ? "✓" : "○"}</span><span className={`truncate ${isDone(s) && s.key !== stop.key ? "text-muted" : ""}`}>{s.name}</span>{(s.flag || (s.text && usesIn(t, s.text).some((u) => isProblem(u.state)))) && <span className={`ml-auto ${s.flag ? "text-to-check" : "text-broken"}`}>{s.flag ? "!" : "✗"}</span>}</button></div>
        ))}</div>
        {d.test && <div className="shrink-0 border-t border-line px-3 py-2.5 text-muted">{count} of {stops.length} reviewed<div className="mt-1.5 h-1 rounded bg-panel-2"><div className="h-1 rounded bg-accent" style={{ width: `${(count / stops.length) * 100}%` }} /></div></div>}
      </nav>
      <div className="flex min-w-0 flex-1 flex-col">
        <div ref={pane} className="min-h-0 flex-1 overflow-auto px-8 pt-5 pb-10"><div className="max-w-3xl">
          <p className={label}>{stop.group}</p><div className="mt-3">{stop.body}</div>
          {d.test && !/^q\d/.test(stop.key) && <div className="mt-5 flex items-center gap-2"><button type="button" className={primary} onClick={keep}>Looks right <span className="opacity-60">↵</span></button><span className="text-muted"><Kbd>J</Kbd> <Kbd>K</Kbd> next, previous</span></div>}
          {uses.length > 0 && <div className="mt-7"><h3 className={label}>What it rests on</h3><div className="mt-2 grid gap-3 lg:grid-cols-2">{uses.map((u) => <div key={u.label} className={`rounded border px-3 py-2.5 ${isProblem(u.state) ? "border-current text-broken [&_*:not(button)]:text-fg" : "border-line"}`}><SourceCard use={u} /></div>)}</div></div>}
        </div></div>
        <div className="shrink-0 border-t border-line px-8 py-3 pr-6">{r && <SignRow />}</div>
      </div>
      <OpenSource className="w-80 shrink-0 overflow-auto border-l border-line px-4 py-4" />
    </div>
  );
}
