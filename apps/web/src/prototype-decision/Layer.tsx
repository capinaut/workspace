/** PROTOTYPE (throwaway, never merged): Log a Decision, for capinaut/workspace#125. ?form=A|B|C picks the form, ?show=page|rail|tab where Decisions show. */
import { useEffect, type ReactNode } from "react";
import { useKey } from "../keys.ts";
import { navigate, usePathname, useSearch } from "../router.ts";
import { currentIndex, slotsOf, useStore } from "../prototype-thesis-tab/state.ts";
import { Beside, DecisionDesk, Ticket } from "./forms.tsx";
import { DecisionsTab } from "./list.tsx";
import { DecisionForm } from "./parts.tsx";
import { jumpTo, openForm, SITUATIONS, useDesk } from "./state.ts";

const FORMS = [["A", "Ticket"], ["B", "Beside the Thesis"], ["C", "Review desk"]] as const;
const SHOWS = [["page", "In the Thesis"], ["rail", "Beside it"], ["tab", "Own tab"]] as const;
export const useChoices = () => {
  const params = new URLSearchParams(useSearch()), pathname = usePathname();
  const form = params.get("form") ?? "A", show = params.get("show") ?? "page";
  const go = (change: Record<string, string | null>) => { for (const [k, v] of Object.entries(change)) { if (v === null) params.delete(k); else params.set(k, v); } navigate(`${pathname}?${params}`, { replace: true }); };
  return { form, show, list: show === "tab" && params.get("list") === "1", go, start: params.get("jump") };
};
export function DecisionLayer({ dossier, children }: { dossier: string; children: ReactNode }) {
  const { form, show, list, go, start } = useChoices();
  const store = useStore(), desk = useDesk(dossier), slots = slotsOf(store, dossier), slot = slots[Math.min(currentIndex(store, dossier), slots.length - 1)];
  const jump = (n: number) => { jumpTo(dossier, n, () => slots); go({ jump: null, list: null }); };
  useEffect(() => { if (start !== null) jump(Number(start)); }, [start]); // eslint-disable-line react-hooks/exhaustive-deps
  useKey("d", () => slot && openForm(dossier, slot.mandate), slot !== undefined && !desk.open);
  const i = FORMS.findIndex(([k]) => k === form), step = (n: number) => go({ form: FORMS[(i + n + 3) % 3]![0] });
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.metaKey || e.ctrlKey || e.altKey || (e.target instanceof HTMLElement && /^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName))) return; if (e.key === "ArrowLeft") step(-1); if (e.key === "ArrowRight") step(1); };
    window.addEventListener("keydown", onKey); return () => window.removeEventListener("keydown", onKey);
  });
  const view = list ? <DecisionsTab dossier={dossier} /> : children;
  const open = desk.open && desk.draft !== undefined;
  return (
    <>
      <div className="flex h-full min-h-0">
        {open && form === "C" ? <div className="min-w-0 flex-1"><DecisionForm dossier={dossier}><DecisionDesk /></DecisionForm></div> : <div className="min-w-0 flex-1">{view}</div>}
        {open && form === "B" && <DecisionForm dossier={dossier}><Beside /></DecisionForm>}
      </div>
      {open && form === "A" && <DecisionForm dossier={dossier}><Ticket /></DecisionForm>}
      <div className="fixed top-1 left-1/2 z-50 flex -translate-x-1/2 items-center gap-2 rounded-full bg-black px-3 py-1.5 text-[12px] whitespace-nowrap text-white shadow-xl ring-1 ring-white/25">
        <button type="button" aria-label="Previous form" onClick={() => step(-1)} className="px-1">←</button><b className="w-32 text-center">{form} · {FORMS[i]?.[1]}</b><button type="button" aria-label="Next form" onClick={() => step(1)} className="px-1">→</button>
        <span className="ml-1 opacity-70">Decisions show</span>{SHOWS.map(([k, name]) => <button key={k} type="button" aria-pressed={show === k} onClick={() => go({ show: k, list: null })} className={`rounded px-1.5 py-0.5 ${show === k ? "bg-white text-black" : "bg-white/15"}`}>{name}</button>)}
        <select aria-label="Jump to a situation" value="" onChange={(e) => { jump(Number(e.target.value)); e.target.blur(); }} className="w-28 rounded bg-white/15 px-1.5 py-0.5"><option value="" disabled>Jump to…</option>{SITUATIONS.map((s, n) => <option key={s} value={n} className="text-black">{s}</option>)}</select>
      </div>
    </>
  );
}
