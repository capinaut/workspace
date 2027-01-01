/** PROTOTYPE (throwaway): what the three variants share: citations, dialogs, notices and the prose. */
import type React from "react";
import { createContext, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { defaultKeymap, history, historyKeymap } from "@codemirror/commands";
import { markdown, markdownLanguage } from "@codemirror/lang-markdown";
import { EditorView, keymap } from "@codemirror/view";
import Markdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { Kbd } from "../components/Kbd.tsx";
import { useKey } from "../keys.ts";
import { useChoices } from "../prototype-decision/Layer.tsx";
import { openForm, useDesk } from "../prototype-decision/state.ts";
import {
  answer as answerThesis, blocksSign, changesBetween, choose, currentIndex, DATA, discard, dismiss, edit, editedKeys, fixUse, isProblem, jump, nextVersion, numbersOf, problemsOf, problemWords, real,
  recheck, replaceWithPending, runAgent, SCENARIOS, shownOf, sign, slotsOf, startBlank, addMandate, suggestedOf, usesOf, useStore, VERDICTS, view,
  type CheckState, type Item, type Question, type Shown, type Slot, type Thesis, type Use,
} from "./state.ts";

export interface Ctx {
  readonly dossier: string; readonly slot: Slot; readonly shown: Shown; readonly t: Thesis; readonly edited: ReadonlySet<string>; readonly readOnly: boolean;
  readonly numbers: ReadonlyMap<string, number>; readonly problems: ReadonlyArray<Use>;
  readonly open: Use | undefined; readonly setOpen: (use: Use | undefined) => void; readonly askSign: () => void; readonly askDraft: () => void; readonly askCompare: () => void;
  /** Set where the text isn't the Thesis's own, as in a Decision (prototype-decision/). */
  readonly fix?: (use: Use, how: "verified" | "remove") => void; readonly onAnswer?: (id: string, change: Partial<Question>) => void;
}
export const ThesisContext = createContext<Ctx>(undefined as unknown as Ctx);
export const useThesis = () => useContext(ThesisContext);

export const btn = "inline-flex h-7 items-center gap-1.5 rounded border border-line bg-bg px-2.5 whitespace-nowrap hover:bg-selected disabled:opacity-40";
export const primary = "inline-flex h-7 items-center gap-1.5 rounded bg-fg px-2.5 font-medium whitespace-nowrap text-bg hover:opacity-90 disabled:opacity-40";
export const label = "text-[11px] uppercase tracking-wide text-muted";
export const cap = (s: string) => (s ? s[0]!.toUpperCase() + s.slice(1).replace("-", " ") : "");
const SYMBOL: Record<CheckState, string> = { verified: "✓", toCheck: "?", broken: "✗", couldntCheck: "–", unreachable: "⟳" };
export const tone = (s: CheckState) => (s === "broken" ? "text-broken" : s === "toCheck" || s === "unreachable" ? "text-to-check" : "text-muted");
export const stateWords: Record<CheckState, string> = { verified: "Verified", toCheck: "To check", broken: "Broken", couldntCheck: "Can’t be checked", unreachable: "Provider not reached" };

// ---- Citations ---------------------------------------------------------------------

export function Chip({ use }: { use: Use }) {
  const { numbers, setOpen, open } = useThesis();
  const active = open?.label === use.label && open.at === use.at;
  return (
    <button type="button" data-use={use.at} title={`${stateWords[use.state]}: ${use.label}`} onClick={(e) => { e.stopPropagation(); setOpen(active ? undefined : use); }}
      className={`mx-px inline-flex h-[17px] min-w-[17px] items-center justify-center rounded border px-1 align-[1px] font-mono text-[10.5px] leading-none ${active ? "border-accent bg-accent-bg text-fg" : isProblem(use.state) ? `border-current ${tone(use.state)}` : "border-line bg-panel text-muted hover:text-fg"}`}>
      {numbers.get(use.label)}{isProblem(use.state) && SYMBOL[use.state]}
    </button>
  );
}

/** A field's citations, and adding one from the sources the Thesis already has. */
export function Cites({ at, cites, onChange }: { at: string; cites: ReadonlyArray<string>; onChange?: ((cites: ReadonlyArray<string>) => void) | undefined }) {
  const { t } = useThesis();
  const [picking, setPicking] = useState(false);
  const uses = usesOf(t).filter((u) => u.at === at && cites.includes(u.label));
  return (
    <span className="relative inline-flex flex-wrap items-center gap-0.5">
      {uses.map((u) => <Chip key={u.label} use={u} />)}
      {onChange && <button type="button" className="h-[17px] rounded border border-dashed border-line px-1 text-[10.5px] leading-none text-muted hover:text-fg" onClick={() => setPicking(!picking)}>+ cite</button>}
      {picking && onChange && <Picker cites={cites} onPick={(l) => { onChange(cites.includes(l) ? cites.filter((c) => c !== l) : [...cites, l]); }} onClose={() => setPicking(false)} />}
    </span>
  );
}
function Picker({ cites, onPick, onClose }: { cites: ReadonlyArray<string>; onPick: (label: string) => void; onClose: () => void }) {
  const { t } = useThesis();
  const [q, setQ] = useState("");
  const all = Object.entries(t.sources).filter(([l, s]) => `${l} ${s.title} ${s.where} ${s.result ?? ""}`.toLowerCase().includes(q.toLowerCase()));
  return (
    <>
      <span className="fixed inset-0 z-20" onClick={onClose} />
      <span className="absolute top-5 left-0 z-30 block w-96 rounded border border-line bg-bg p-2 shadow-lg">
        <input autoFocus value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => e.key === "Escape" && (e.stopPropagation(), onClose())} placeholder="Find a source or calculation…" className="mb-1 h-7 w-full rounded border border-line bg-bg px-2" />
        <span className="block max-h-64 overflow-auto">
          {all.slice(0, 40).map(([l, s]) => (
            <button key={l} type="button" onClick={() => onPick(l)} className="flex w-full items-baseline gap-2 rounded px-1.5 py-1 text-left hover:bg-selected">
              <span className="w-3 shrink-0">{cites.includes(l) ? "✓" : ""}</span>
              <span className="min-w-0 flex-1"><span className="block truncate">{s.title}</span><span className="block truncate text-[11px] text-muted">{s.where}</span></span>
              <span className="shrink-0 font-mono text-[11px]">{s.result}</span>
            </button>
          ))}
          {all.length === 0 && <span className="block px-1.5 py-2 text-muted">Nothing found. The real picker also searches the company’s documents.</span>}
        </span>
      </span>
    </>
  );
}

/** One citation: what it supports, where it's from, how its check went, and the ways to fix it. */
export function SourceCard({ use, onClose }: { use: Use; onClose?: () => void }) {
  const { t, dossier, readOnly, fix: fixHere } = useThesis();
  const fix = fixHere ?? ((u: Use, how: "verified" | "remove") => fixUse(dossier, u, how));
  const s = t.sources[use.label];
  const [told, setTold] = useState("");
  useEffect(() => setTold(""), [use.label, use.at]);
  if (!s) return null;
  const found = /found on p\. (\d+)/.exec(s.detail)?.[1];
  return (
    <div className="text-[12.5px]">
      <div className="flex items-start justify-between gap-2">
        <span className={`font-medium ${tone(use.state)}`}>{SYMBOL[use.state]} {stateWords[use.state]}</span>
        {onClose && <button type="button" onClick={onClose} className="text-muted hover:text-fg">Close <Kbd>Esc</Kbd></button>}
      </div>
      <p className="mt-2 font-medium">{s.title}</p>
      <p className="mt-0.5 text-muted">{s.where}</p>
      {s.kind === "calc" && (
        <div className="mt-2 rounded border border-line bg-panel px-2.5 py-2 font-mono text-[12px]">
          <div className="text-[14px]">{s.result}</div>
          {s.formula && <div className="mt-1 break-words text-muted">= {s.formula}</div>}
        </div>
      )}
      {use.state !== "verified" && s.detail && <p className={`mt-2 ${tone(use.state)}`}>{s.detail}</p>}
      <p className="mt-3 border-l-2 border-line pl-2.5 text-muted">{use.where}: “{use.claim.length > 240 ? `${use.claim.slice(0, 240)}…` : use.claim}”</p>
      <div className="mt-3 flex flex-wrap gap-1.5">
        {isProblem(use.state) && !readOnly && (
          <>
            {found && <button type="button" className={primary} onClick={() => fix(use, "verified")}>Use p. {found}</button>}
            {use.state === "unreachable" && <button type="button" className={primary} onClick={() => recheck(dossier)}>Recheck</button>}
            {use.state === "broken" && <button type="button" className={btn} onClick={() => setTold("The real one opens the source picker, as in notes.")}>Cite another source</button>}
            <button type="button" className={btn} onClick={() => fix(use, "remove")}>Remove this mark</button>
          </>
        )}
        <button type="button" className={btn} onClick={() => setTold("The real one opens the document viewer beside it, as in notes.")}>{s.kind === "calc" ? "Open the calculation" : "Open the source"}</button>
      </div>
      {told && <p className="mt-2 text-muted">{told}</p>}
    </div>
  );
}

// ---- Fields --------------------------------------------------------------------------

/** Text that grows with what's in it. */
export function Text({ value, onChange, placeholder, className = "" }: { value: string; onChange: (v: string) => void; placeholder?: string; className?: string }) {
  const ref = useRef<HTMLTextAreaElement>(null);
  useEffect(() => { const el = ref.current; if (el) { el.style.height = "0"; el.style.height = `${el.scrollHeight}px`; } }, [value]);
  return <textarea ref={ref} rows={1} value={value} placeholder={placeholder} onChange={(e) => onChange(e.target.value.replace(/\n/g, " "))} className={`block w-full resize-none overflow-hidden bg-transparent outline-none ${className}`} />;
}
export function Select({ value, options, onChange, className = "" }: { value: string; options: ReadonlyArray<string>; onChange: (v: string) => void; className?: string }) {
  const { readOnly } = useThesis();
  if (readOnly) return <span className={className}>{cap(value) || "—"}</span>;
  return (
    <select value={value} onChange={(e) => onChange(e.target.value)} style={{ fieldSizing: "content" } as React.CSSProperties} className={`rounded border border-line bg-bg px-1.5 py-0.5 hover:bg-selected ${className}`}>
      {value === "" && <option value="">Choose…</option>}
      {options.map((o) => <option key={o} value={o}>{cap(o)}</option>)}
    </select>
  );
}
export const VerdictSelect = ({ className }: { className?: string }) => { const { t, dossier } = useThesis(); return <Select {...(className ? { className } : {})} value={t.verdict} options={VERDICTS} onChange={(verdict) => edit(dossier, (x) => ({ ...x, verdict }))} />; };
export const ConvictionSelect = ({ className }: { className?: string }) => { const { t, dossier } = useThesis(); return <Select {...(className ? { className } : {})} value={t.conviction} options={["low", "medium", "high"]} onChange={(conviction) => edit(dossier, (x) => ({ ...x, conviction }))} />; };
export function StatusSelect({ item, onChange }: { item: Item; onChange: (status: string) => void }) {
  const color = item.status === "triggered" ? "text-broken" : item.status === "watch" ? "text-to-check" : "text-muted";
  return <Select value={item.status ?? "clear"} options={["clear", "watch", "triggered"]} onChange={onChange} className={`text-[11.5px] ${color}`} />;
}
export function Suggested({ onConfirm }: { onConfirm: () => void }) {
  const { readOnly } = useThesis();
  return (
    <span className="inline-flex items-center gap-1 rounded bg-panel-2 px-1.5 text-[11px] text-muted" title="The agent chose this threshold; it isn’t in your Mandate">
      suggested by the agent {!readOnly && <button type="button" className="font-medium text-fg hover:underline" onClick={onConfirm}>Confirm</button>}
    </span>
  );
}
export const EditedByYou = () => <span className="text-[11px] text-analyst">edited by you</span>;

/** Where the price sits against the fair value range. */
export function ValueBar({ t }: { t: Thesis }) {
  const [low, high, price] = [Number(t.valuation.low), Number(t.valuation.high), Number(t.valuation.price)];
  if (!low || !high || !price) return null;
  const min = Math.min(low, price) * 0.9, max = Math.max(high, price) * 1.06, x = (v: number) => `${((v - min) / (max - min)) * 100}%`;
  return (
    <div className="relative mt-6 mb-6 h-2 rounded bg-panel-2 font-ui text-[11px]" role="img" aria-label={`Price ${price}, fair value ${low} to ${high}`}>
      <div className="absolute inset-y-0 rounded bg-accent/40" style={{ left: x(low), right: `calc(100% - ${x(high)})` }} />
      <span className="absolute top-3 -translate-x-1/2 font-mono" style={{ left: x(low) }}>{t.valuation.low}</span>
      <span className="absolute top-3 -translate-x-1/2 font-mono" style={{ left: x(high) }}>{t.valuation.high}</span>
      <span className="absolute -top-1 h-4 w-0.5 bg-fg" style={{ left: x(price) }} />
      <span className="absolute -top-5.5 -translate-x-1/2 whitespace-nowrap" style={{ left: x(price) }}>price <span className="font-mono">{t.valuation.price}</span></span>
    </div>
  );
}

// ---- Prose -----------------------------------------------------------------------------

export function Prose({ text }: { text: string }) {
  const { t } = useThesis();
  const byAt = useMemo(() => new Map(usesOf(t).map((u) => [u.at, u])), [t]);
  const start = t.prose.indexOf(text);
  const linked = useMemo(() => {
    const seen = new Map<string, number>();
    for (const m of t.prose.slice(0, Math.max(0, start)).matchAll(/\[\^([^\]]+)\]/g)) seen.set(m[1]!, (seen.get(m[1]!) ?? 0) + 1);
    return text.replace(/\[\^([^\]]+)\]/g, (_, l: string) => { const n = seen.get(l) ?? 0; seen.set(l, n + 1); return `[x](#prose-${l}-${n})`; });
  }, [t.prose, text, start]);
  return (
    <div className="note-body">
      <Markdown remarkPlugins={[remarkGfm]} components={{
        a: ({ href, children }) => { const use = href?.startsWith("#prose-") ? byAt.get(href.slice(1)) : undefined; return use ? <Chip use={use} /> : <a href={href}>{children}</a>; },
        table: ({ children }) => <div className="note-table-scroll"><table>{children}</table></div>,
      }}>{linked}</Markdown>
    </div>
  );
}
/** The prose as Markdown source, in CodeMirror as notes are (ADR 0009), without the notes' live preview. */
export function ProseEditor({ onDone }: { onDone: () => void }) {
  const { t, dossier } = useThesis();
  const parent = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const v = new EditorView({ parent: parent.current!, doc: t.prose, extensions: [history(), keymap.of([{ key: "Escape", run: () => (onDone(), true) }, ...defaultKeymap, ...historyKeymap]), markdown({ base: markdownLanguage }), EditorView.lineWrapping,
      EditorView.updateListener.of((u) => { if (u.docChanged) { const prose = u.state.doc.toString(); edit(dossier, (x) => ({ ...x, prose })); } }),
      EditorView.theme({ "&": { fontSize: "15px" }, ".cm-content": { fontFamily: "var(--cp-font-read)", lineHeight: "1.6", caretColor: "var(--cp-fg)" }, "&.cm-focused": { outline: "none" } })] });
    v.focus();
    return () => v.destroy();
    // The editor holds the text from here on.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return <div ref={parent} className="rounded border border-line p-2" />;
}

// ---- The agent's questions ------------------------------------------------------------------

export function QuestionRow({ q, open = false }: { q: Question; open?: boolean }) {
  const { dossier, readOnly, onAnswer } = useThesis();
  const answer = (_: string, id: string, change: Partial<Question>) => (onAnswer ? onAnswer(id, change) : answerThesis(dossier, id, change));
  const done = q.status !== "open";
  const [editing, setEditing] = useState(false);
  const [text, setText] = useState(q.answer);
  const show = !readOnly && (editing || (open && !done));
  return (
    <div className="py-2" data-at={q.id}>
      <p className="font-medium"><span className="mr-1.5 text-muted">{q.status === "answered" ? "✓" : q.status === "skipped" ? "–" : "○"}</span>{q.question}{q.changes && <span className="ml-2 rounded bg-panel-2 px-1.5 py-px text-[11px] font-normal text-to-check">could change the verdict</span>}</p>
      <p className="mt-0.5 ml-5 text-muted">The agent assumed: {q.assumed}</p>
      {show ? (
        <div className="mt-1.5 ml-5 rounded border border-line bg-bg px-2 py-1 focus-within:border-analyst">
          <Text value={text} onChange={setText} placeholder="Your answer…" />
          <div className="mt-1 flex gap-1.5 text-[12px]">
            <button type="button" disabled={!text.trim()} className="font-medium text-fg disabled:text-muted" onClick={() => { answer(dossier, q.id, { answer: text.trim(), status: "answered" }); setEditing(false); }}>Save answer</button>
            <button type="button" className="text-muted hover:text-fg" onClick={() => { answer(dossier, q.id, { answer: "", status: "skipped" }); setEditing(false); }}>Skip</button>
          </div>
        </div>
      ) : (
        <p className="mt-1 ml-5">{q.status === "answered" ? <span className="border-l-2 border-analyst pl-2">{q.answer}</span> : q.status === "skipped" ? <span className="text-muted">Skipped</span> : readOnly ? <span className="text-muted">Not answered</span> : <><button type="button" className="font-medium hover:underline" onClick={() => setEditing(true)}>Answer</button><button type="button" className="ml-3 text-muted hover:text-fg" onClick={() => answer(dossier, q.id, { status: "skipped" })}>Skip</button></>}
          {done && !readOnly && <button type="button" className="ml-2 text-muted hover:text-fg" onClick={() => setEditing(true)}>Change</button>}</p>
      )}
    </div>
  );
}
export function RedraftButton() {
  const { t, dossier, slot, readOnly } = useThesis();
  const answered = t.questions.filter((q) => q.status === "answered").length;
  if (readOnly || answered === 0) return null;
  return <button type="button" className={btn} disabled={slot.running !== undefined} onClick={() => runAgent(dossier, "Redrafting with your answers")}>Redraft with my {answered === 1 ? "answer" : "answers"}</button>;
}

// ---- Notices, dialogs ---------------------------------------------------------------------------

function Notice({ children, strong }: { children: ReactNode; strong?: boolean }) {
  return <div role="status" className={`mb-4 flex flex-wrap items-center gap-x-3 gap-y-2 rounded border px-3 py-2 ${strong ? "border-accent bg-accent-bg" : "border-line bg-panel"}`}>{children}</div>;
}
export function Notices() {
  const { slot, dossier, shown, askCompare } = useThesis();
  const old = slot.proposal?.against !== undefined && slot.signed.length > 0 && slot.proposal.against < slot.signed.at(-1)!.version && shown.mode === "proposal";
  return (
    <>
      {slot.running && <Notice><Spinner /> {slot.running.label}… <span className="text-muted">About 7 minutes in real life, 5 seconds here. You can keep editing.</span></Notice>}
      {slot.pending && <Notice strong><b>New proposal from the agent.</b> Your draft hasn’t changed. <span className="ml-auto flex gap-1.5"><button type="button" className={btn} onClick={askCompare}>Compare</button><button type="button" className={btn} onClick={() => replaceWithPending(dossier)}>Replace my draft</button><button type="button" className={btn} onClick={() => dismiss(dossier)}>Dismiss</button></span></Notice>}
      {old && <Notice strong><b>Drafted against v{slot.proposal!.against}.</b> You’ve since signed v{slot.signed.at(-1)!.version}. <span className="flex-1" /><button type="button" className={btn} onClick={askCompare}>Compare with v{slot.signed.at(-1)!.version}</button><button type="button" className={btn} onClick={() => dismiss(dossier)}>Dismiss</button></Notice>}
      {slot.justSigned !== undefined && <Notice>✓ <b>Signed v{slot.justSigned}</b> <span className="text-muted">Saved as {slot.mandate === slotFile(dossier) ? "thesis.md" : `thesis-${slot.mandate.split("/")[1]}`}</span></Notice>}
      {slot.viewing !== undefined && <Notice>You’re reading v{slot.viewing}, as it was when you signed it. <button type="button" className={btn} onClick={() => view(dossier, undefined)}>Back to now</button></Notice>}
    </>
  );
}
const slotFile = (dossier: string) => DATA.theses.find((t) => t.dossier === dossier)?.mandate;
const Spinner = () => <span className="inline-block size-3 animate-spin rounded-full border-2 border-line border-t-accent" />;

export function Dialog({ title, onClose, children, wide }: { title: string; onClose: () => void; children: ReactNode; wide?: boolean }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") { e.stopImmediatePropagation(); onClose(); } };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [onClose]);
  return (
    <div className="fixed inset-0 z-40 flex items-start justify-center bg-black/30 px-4 pt-[9vh]" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div role="dialog" aria-modal="true" aria-label={title} className={`flex max-h-[80vh] w-full flex-col rounded-lg border border-line bg-bg shadow-2xl ${wide ? "max-w-4xl" : "max-w-xl"}`}>
        <h2 className="shrink-0 border-b border-line px-5 py-3 text-[15px] font-semibold">{title}</h2>
        {children}
      </div>
    </div>
  );
}

export function SignDialog({ onClose }: { onClose: () => void }) {
  const { t, slot, dossier, problems, setOpen } = useThesis();
  const v = nextVersion(slot);
  const missing = blocksSign(t), suggested = suggestedOf(t).length, unanswered = t.questions.filter((q) => q.status !== "answered").length;
  const uncheckable = usesOf(t).filter((u) => u.state === "couldntCheck").length;
  const stale = slot.draft && slot.draft.startedFrom < (slot.signed.at(-1)?.version ?? 0);
  const go = () => { sign(dossier); onClose(); };
  const clean = problems.length === 0 && missing.length === 0;
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if ((e.metaKey || e.ctrlKey) && e.key === "Enter" && clean) { e.preventDefault(); e.stopImmediatePropagation(); go(); } };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  });
  return (
    <Dialog title={`Sign v${v} · ${slot.mandateName}`} onClose={onClose}>
      <div className="overflow-auto px-5 py-4">
        <p className="text-[15px]"><b>{cap(t.verdict) || "No verdict"}</b>{t.conviction && `, ${t.conviction} conviction`}{t.valuation.low && <>, fair value <span className="font-mono">{t.valuation.low}–{t.valuation.high}</span> {t.valuation.currency}</>}</p>
        {missing.length > 0 && <p className="mt-3 text-broken">Can’t be signed yet. It still needs {missing.join(", ")}.</p>}
        {problems.length > 0 && (
          <div className="mt-4 rounded border border-broken/50 px-3 py-2.5">
            <p className="font-medium">{problems.length === 1 ? "1 citation has a problem" : `${problems.length} citations have a problem`}</p>
            <ul className="mt-1.5 space-y-2">
              {problems.map((u) => (
                <li key={`${u.label}${u.at}`} className="flex gap-2">
                  <span className={`w-3 shrink-0 ${tone(u.state)}`}>{SYMBOL[u.state]}</span>
                  <span className="min-w-0 flex-1"><span className="line-clamp-2">“{u.claim}”</span><span className={`block text-[12px] ${tone(u.state)}`}>{stateWords[u.state]} · {u.where} · {t.sources[u.label]?.detail}</span></span>
                  <button type="button" className="self-start text-accent hover:underline" onClick={() => { onClose(); setOpen(u); }}>Fix</button>
                </li>
              ))}
            </ul>
            <p className="mt-2 text-muted">You can sign anyway. v{v} will always show “signed with {problemWords(problems)}”.</p>
          </div>
        )}
        <ul className="mt-4 space-y-1 text-muted">
          {stale && <li className="text-to-check">You signed v{slot.signed.at(-1)!.version} after this draft began.</li>}
          {!t.objection.text.trim() && <li className="text-to-check">The strongest objection is empty.</li>}
          {uncheckable > 0 && <li>{uncheckable} citations can’t be checked by nature (prices, web pages, reported facts).</li>}
          {suggested > 0 && <li>{suggested} {suggested === 1 ? "threshold is" : "thresholds are"} the agent’s suggestion. Signing accepts {suggested === 1 ? "it" : "them"}.</li>}
          {unanswered > 0 && <li>{unanswered} of the agent’s questions {unanswered === 1 ? "is" : "are"} unanswered. {unanswered === 1 ? "It stays" : "They stay"} in the Thesis.</li>}
        </ul>
      </div>
      <div className="flex shrink-0 justify-end gap-2 border-t border-line px-5 py-3">
        <button type="button" className={btn} onClick={onClose}>Keep editing</button>
        <button type="button" className={problems.length > 0 ? `${primary} !bg-broken !text-white` : primary} disabled={missing.length > 0} onClick={go}>
          {problems.length > 0 ? `Sign v${v} with ${problemWords(problems)}` : <>Sign v{v} <span className="opacity-60">⌘↵</span></>}
        </button>
      </div>
    </Dialog>
  );
}

const noteName = (f: string) => ({ date: f.slice(0, 10), name: f.slice(11, -3).replace(/-/g, " ") });
export function DraftDialog({ dossier, slot, onClose }: { dossier: string; slot: Slot | undefined; onClose: () => void }) {
  const [mandate, setMandate] = useState(slot?.mandate ?? "");
  const [from, setFrom] = useState<"evidence" | "draft">("evidence");
  const notes = DATA.notes[dossier] ?? [];
  const known = real(dossier, mandate) !== undefined;
  const chosen = slotsOf(useStore(), dossier).find((s) => s.mandate === mandate);
  const revising = (chosen?.signed.length ?? 0) > 0;
  const go = () => { addMandate(dossier, mandate, DATA.mandates.find((m) => m.path === mandate)!.name); runAgent(dossier, revising ? "The agent is revising" : "The agent is drafting"); onClose(); };
  return (
    <Dialog title={revising ? "Revise with the agent" : "Draft a Thesis"} onClose={onClose}>
      <div className="space-y-4 overflow-auto px-5 py-4">
        <label className="block"><span className={label}>Mandate</span>
          <select autoFocus value={mandate} onChange={(e) => setMandate(e.target.value)} className="mt-1 block h-8 w-full rounded border border-line bg-bg px-2">
            {mandate === "" && <option value="">Choose a Mandate…</option>}
            {DATA.mandates.map((m) => <option key={m.path} value={m.path}>{m.name}</option>)}
            <option disabled>New Mandate…</option>
          </select></label>
        {chosen?.draft && (
          <fieldset><legend className={label}>Start from</legend>
            {([["evidence", "The evidence", "The agent doesn’t see your draft, so its view stays independent."], ["draft", "My draft", "The agent reads your draft and builds on it."]] as const).map(([k, name, why]) => (
              <label key={k} className="mt-1 flex gap-2"><input type="radio" name="from" checked={from === k} onChange={() => setFrom(k)} /><span>{name} <span className="text-muted">{why}</span></span></label>
            ))}</fieldset>
        )}
        <div><span className={label}>Evidence it will read · {notes.length} notes</span>
          {notes.length === 0 ? <p className="mt-1">No evidence notes yet. Run a Method first, or write the Thesis from blank.</p> : (
            <ul className="mt-1 grid max-h-40 grid-cols-2 gap-x-6 overflow-auto">{notes.map((f) => <li key={f} className="flex justify-between gap-2 py-0.5"><span className="truncate">{noteName(f).name}</span><span className="shrink-0 font-mono text-[11.5px] text-muted">{noteName(f).date.slice(5)}</span></li>)}</ul>
          )}</div>
        <label className="block"><span className={label}>Anything it should know? (optional)</span><textarea rows={2} placeholder="Be harder on credit costs" className="mt-1 block w-full rounded border border-line bg-bg px-2 py-1.5" /></label>
        {mandate !== "" && !known && <p className="text-to-check">Prototype: there’s no real Thesis for {dossier} under this Mandate, so it can’t be drafted here. Try DUH, or GOOGL.</p>}
      </div>
      <div className="flex shrink-0 items-center justify-end gap-2 border-t border-line px-5 py-3"><span className="mr-auto text-muted">Takes about 7 minutes</span><button type="button" className={btn} onClick={onClose}>Cancel</button><button type="button" className={primary} disabled={!known || notes.length === 0 || chosen?.running !== undefined} onClick={go}>{revising ? "Revise" : "Draft"}</button></div>
    </Dialog>
  );
}

export function CompareDialog({ onClose }: { onClose: () => void }) {
  const { slot, dossier } = useThesis();
  const theirs = slot.pending ?? slot.proposal;
  const mine = slot.pending ? slot.draft?.thesis : slot.signed.at(-1)?.thesis;
  if (!theirs || !mine) return null;
  const rows = changesBetween(mine, theirs.thesis);
  const name = slot.pending ? "Your draft" : `v${slot.signed.at(-1)!.version}, signed`;
  return (
    <Dialog wide title="Compare" onClose={onClose}>
      <div className="overflow-auto px-5 py-4">
        <table className="w-full table-fixed text-left"><thead><tr className={label}><th className="w-36 py-1 font-medium">Changed</th><th className="py-1 pr-4 font-medium">{name}</th><th className="py-1 font-medium">The agent’s proposal</th></tr></thead>
          <tbody>{rows.map((r) => <tr key={r.key} className="border-t border-line align-top"><td className="py-2 font-medium">{r.label}</td><td className="py-2 pr-4">{cap(r.was) || "—"}</td><td className="py-2">{cap(r.now) || "—"}</td></tr>)}</tbody></table>
        <p className="mt-3 text-muted">Everything else is the same. The second draft’s changes are made up for the prototype.</p>
      </div>
      <div className="flex shrink-0 justify-end gap-2 border-t border-line px-5 py-3">
        <button type="button" className={btn} onClick={() => { dismiss(dossier); onClose(); }}>Dismiss the proposal</button>
        {slot.pending && <button type="button" className={btn} onClick={() => { replaceWithPending(dossier); onClose(); }}>Replace my draft</button>}
        <button type="button" className={primary} onClick={onClose}>{slot.pending ? "Keep my draft" : "Close"}</button>
      </div>
    </Dialog>
  );
}

// ---- The header: badges and the Mandate switcher ---------------------------------------------------

export function MandateBadges({ dossier }: { dossier: string }) {
  const store = useStore();
  const slots = slotsOf(store, dossier), at = Math.min(currentIndex(store, dossier), slots.length - 1);
  useKey("m", () => choose(dossier, (at + 1) % slots.length), slots.length > 1);
  if (slots.length === 0) return null;
  return (
    <div className="flex flex-wrap items-center gap-1.5" role="tablist" aria-label="Mandates">
      {slots.map((s, i) => {
        const v = s.signed.at(-1);
        return (
          <button key={s.mandate} type="button" role="tab" aria-selected={i === at} onClick={() => choose(dossier, i)} className={`flex h-7 items-center gap-1.5 rounded-full border px-2.5 ${i === at ? "border-fg" : "border-line text-muted hover:text-fg"}`}>
            {s.mandateName}: {v ? <b>{cap(v.thesis.verdict)}</b> : <i className="text-muted">{s.proposal || s.draft ? "unsigned" : "none"}</i>}
            {(s.pending || (v && (s.proposal || s.draft))) && <span className="size-1.5 rounded-full bg-accent" title="A draft or proposal is waiting" />}
          </button>
        );
      })}
      {slots.length > 1 && <Kbd>M</Kbd>}
    </div>
  );
}

export function EmptyTab({ dossier, slot, onDraft }: { dossier: string; slot: Slot | undefined; onDraft: () => void }) {
  const notes = DATA.notes[dossier]?.length ?? 0;
  const [picking, setPicking] = useState(false);
  if (slot?.running) return <div className="mx-auto mt-16 max-w-md text-center"><Spinner /><p className="mt-3 text-[15px] font-medium">{slot.running.label}…</p><p className="mt-1 text-muted">It reads {notes} evidence notes and lists its questions for you when it’s done. About 7 minutes in real life, 5 seconds here.</p><button type="button" disabled className={`${btn} mt-3`}>Open the session</button></div>;
  return (
    <div className="mx-auto mt-16 max-w-md text-center">
      <h2 className="text-[17px] font-semibold">No Thesis yet{slot ? ` under ${slot.mandateName}` : ""}</h2>
      <p className="mt-1.5 text-muted">{notes > 0 ? `The agent can draft one from your ${notes} evidence notes. You edit it, and nothing counts until you sign.` : "Run a Method first, so the agent has evidence to work from."}</p>
      <div className="mt-4 flex justify-center gap-2">
        <button type="button" className={primary} disabled={notes === 0} onClick={onDraft}>Draft a Thesis</button>
        <button type="button" className={btn} onClick={() => (slot ? startBlank(dossier) : setPicking(true))}>Write from blank</button>
      </div>
      {picking && <div className="mt-3 flex flex-col items-center gap-1"><span className="text-muted">Under which Mandate?</span>{DATA.mandates.map((m) => <button key={m.path} type="button" className={btn} onClick={() => { addMandate(dossier, m.path, m.name); startBlank(dossier); }}>{m.name}</button>)}</div>}
    </div>
  );
}

/** What this is, its versions, and what can be done with it as a whole. */
export function MetaLine({ stacked = false }: { stacked?: boolean }) {
  const { shown, slot, dossier, edited, askDraft } = useThesis(), { show } = useChoices(), deciding = useDesk(dossier).open;
  const next = nextVersion(slot), v = shown.version;
  return (
    <div className={stacked ? "space-y-2" : "mb-4 flex flex-wrap items-center gap-x-3 gap-y-2"}>
      <span className="rounded-full border border-line px-2.5 py-0.5">{shown.mode === "signed" ? <>✓ <b>v{v!.version}</b> signed {v!.at}</> : shown.mode === "draft" ? <>Your draft of <b>v{next}</b>{edited.size > 0 && <span className="text-analyst"> · {edited.size} edited</span>}</> : <>The agent’s proposal for <b>v{next}</b></>}</span>
      {v && v.problems > 0 && <span className="text-broken">signed with {problemWords(problemsOf(v.thesis))}</span>}
      <span className="flex items-center gap-1 text-muted">{slot.signed.length > 0 && (shown.mode !== "signed" || slot.signed.length > 1) && <>Versions: {slot.signed.map((s) => <button key={s.version} type="button" onClick={() => view(dossier, s.version)} className={`rounded px-1 hover:text-fg ${shown.version?.version === s.version ? "font-semibold text-fg" : "underline decoration-line"}`}>v{s.version}</button>)}</>}</span>
      {!stacked && <span className="flex-1" />}
      <span className="flex flex-wrap gap-1.5">
        {shown.mode === "signed" && slot.viewing === undefined && <><button type="button" className={btn} onClick={() => edit(dossier, (t) => t)}>Edit as v{next}</button><button type="button" className={btn} disabled={slot.running !== undefined} onClick={askDraft}>Revise with the agent</button></>}
        {shown.mode === "draft" && <button type="button" className={btn} onClick={() => discard(dossier)}>Discard draft</button>}
        {shown.mode === "draft" && slot.draft?.from !== "blank" && <button type="button" className={btn} disabled={slot.running !== undefined} onClick={askDraft}>Ask the agent for a new draft</button>}
        {shown.mode === "proposal" && <button type="button" className={btn} onClick={() => dismiss(dossier)}>Dismiss</button>}
        {(shown.mode !== "signed" || show === "tab") && !deciding && <button type="button" className={btn} onClick={() => openForm(dossier, slot.mandate)}>Log a Decision <Kbd>D</Kbd></button>}
      </span>
    </div>
  );
}

// ---- The black bar --------------------------------------------------------------------------------------

export const VARIANTS = [["A", "Form"], ["B", "Document"], ["C", "Review desk"]] as const;
export function PrototypeBar({ dossier, variant, setVariant, signedDesk, setSignedDesk }: { dossier: string; variant: string; setVariant: (v: string) => void; signedDesk: boolean | undefined; setSignedDesk: (desk: boolean) => void }) {
  const i = VARIANTS.findIndex(([k]) => k === variant);
  const step = (d: number) => setVariant(VARIANTS[(i + d + VARIANTS.length) % VARIANTS.length]![0]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey || (e.target instanceof HTMLElement && (e.target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName))) || document.querySelector('[role="dialog"]')) return;
      if (e.key === "ArrowLeft") step(-1); if (e.key === "ArrowRight") step(1);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });
  return (
    <div className="fixed top-1 left-1/2 z-50 flex -translate-x-1/2 items-center gap-2 rounded-full bg-black px-3 py-1.5 text-[12px] whitespace-nowrap text-white shadow-xl ring-1 ring-white/25">
      <button type="button" aria-label="Previous variant" onClick={() => step(-1)} className="px-1">←</button>
      <b>{variant} · {VARIANTS[i]![1]}</b>
      <button type="button" aria-label="Next variant" onClick={() => step(1)} className="px-1">→</button>
      {signedDesk !== undefined && <span className="flex items-center gap-1" role="group" aria-label="How a signed Thesis opens">Signed: {([[false, "One page"], [true, "Desk"]] as const).map(([d, name]) => <button key={name} type="button" aria-pressed={signedDesk === d} onClick={() => setSignedDesk(d)} className={`rounded px-1.5 py-0.5 ${signedDesk === d ? "bg-white text-black" : "bg-white/15"}`}>{name}</button>)}</span>}
      <select aria-label="Jump to a situation" value="" onChange={(e) => { jump(dossier, Number(e.target.value)); e.target.blur(); }} className="rounded bg-white/15 px-1.5 py-0.5">
        <option value="" disabled>Jump to…</option>
        {SCENARIOS.map((s, n) => <option key={s} value={n} className="text-black">{s}</option>)}
      </select>
    </div>
  );
}
export const contextOf = (dossier: string, slot: Slot) => { const shown = shownOf(slot); return shown && { shown, t: shown.thesis, edited: editedKeys(shown), numbers: numbersOf(shown.thesis), problems: problemsOf(shown.thesis), readOnly: shown.mode === "signed", dossier, slot }; };
