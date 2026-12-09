/**
 * PROTOTYPE, throw away (workspace#51: fixing a flagged citation, the cite
 * picker and citing from a document). Three variants on the real note route,
 * `?variant=A|B|C`, over the real Dossier from the live Host. Fixes are never
 * written: each one lands in the "Would write" log at the bottom left.
 */
import { useEffect, useMemo, useState } from "react";
import type { ViewerTarget } from "@capinaut/client-runtime";
import type { Citation, CitationView, NoteView } from "@capinaut/contracts";
import { Kbd } from "../components/Kbd.tsx";
import {
  blockLine,
  candidatesIn,
  definitionLine,
  fixWrite,
  markerCount,
  nextLabel,
  QUOTE_LIMIT,
  quoteBlock,
  reachOf,
  reachText,
  relocated,
  spotLabel,
  wrapped,
  type Candidate,
  type Reach,
  type Spot,
  type Write,
} from "./model.ts";
import { logWrite, setVariant, useDossierFiles, useVariant, useWrites, VARIANTS, type VariantKey } from "./store.ts";

export { useVariant };

export interface FixContext {
  readonly dossierId: string;
  readonly note: NoteView;
  readonly target: ViewerTarget;
  readonly view: CitationView | undefined;
  readonly citation: Citation | undefined;
  readonly onOpen: (target: ViewerTarget) => void;
}

/** What gets fixed: the footnote that fails, in the file it lives in. */
interface Subject {
  readonly file: string;
  readonly text: string;
  readonly citation: Citation;
  readonly spot: Spot | undefined;
  readonly reach: Reach | undefined;
  readonly allFail: boolean;
  readonly via: string | undefined;
}

const typing = (event: KeyboardEvent) =>
  event.target instanceof HTMLElement && (/^(INPUT|TEXTAREA|SELECT)$/.test(event.target.tagName) || event.target.isContentEditable);

const useSubject = (ctx: FixContext, files: ReadonlyMap<string, NoteView>): Subject | undefined =>
  useMemo(() => {
    const { view, citation, target, note } = ctx;
    const notes = [...files.values()].filter((f) => f.path.startsWith("notes/"));
    if (view?._tag === "Calc") {
      // A calc fails through its inputs' footnotes in the calc file: fix the one most inputs cite.
      const tally = new Map<string, number>();
      for (const input of view.calc.inputs) for (const s of input.sources) tally.set(s.id, (tally.get(s.id) ?? 0) + 1);
      const label = [...tally.entries()].sort((a, b) => b[1] - a[1])[0]?.[0];
      const calcFile = files.get(view.calc.path);
      const footnote = calcFile?.citations.find((c) => c.id === label);
      if (label === undefined || calcFile === undefined || footnote === undefined) return undefined;
      const page = footnote.health?.suggestedPage;
      return {
        file: view.calc.path,
        text: calcFile.text,
        citation: footnote,
        spot: page !== undefined ? { page } : citation?.health?.state === "toCheck" ? { chunk: "⟨the chunk the check found⟩" } : undefined,
        reach: reachOf(view.calc.path, calcFile.text, label, notes),
        allFail: reachOf(view.calc.path, calcFile.text, label, notes).staying.length === 0,
        via: `${view.calc.id} rests on [^${label}] in ${view.calc.path}`,
      };
    }
    if (view?._tag !== "Document" || citation === undefined) return undefined;
    const file = target.path;
    const text = file === note.path ? note.text : (files.get(file)?.text ?? "");
    const page = citation.health?.suggestedPage ?? view.found?.page;
    const spot: Spot | undefined =
      page !== undefined ? { page } : citation.health?.state === "toCheck" ? { chunk: "⟨the chunk the check found⟩" } : undefined;
    const inCalc = file.startsWith("calcs/");
    return {
      file,
      text,
      citation,
      spot,
      reach: inCalc ? reachOf(file, text, citation.id, notes) : undefined,
      allFail: inCalc && reachOf(file, text, citation.id, notes).staying.length === 0,
      via: undefined,
    };
  }, [ctx, files]);

const flagged = (c: Citation | undefined) => c?.health?.state === "toCheck" || c?.health?.state === "broken";

// ---- Shared bits ----------------------------------------------------------

function Diff({ write }: { write: Pick<Write, "file" | "removed" | "added" | "notes"> }) {
  return (
    <div className="mt-2 rounded border border-line bg-panel text-[11.5px]">
      <p className="border-b border-line px-2 py-1 font-mono text-muted">{write.file}</p>
      <pre className="overflow-x-auto px-2 py-1.5 font-mono leading-snug whitespace-pre-wrap break-all">
        {write.removed.map((l, i) => (
          <span key={`r${i}`} className="block text-broken line-through decoration-broken/50">
            − {l}
          </span>
        ))}
        {write.added.map((l, i) => (
          <span key={`a${i}`} className={`block ${l.startsWith("<!--") ? "text-muted" : "text-analyst"}`}>
            + {l}
          </span>
        ))}
      </pre>
      {write.notes.length > 0 && (
        <ul className="border-t border-line px-2 py-1 text-muted">
          {write.notes.map((n) => (
            <li key={n}>· {n}</li>
          ))}
        </ul>
      )}
    </div>
  );
}

function ReachLine({ reach, file }: { reach: Reach; file: string }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="mt-2 rounded border border-to-check/40 px-2 py-1.5 text-[12px]">
      <button type="button" className="text-left" onClick={() => setOpen(!open)}>
        This source is in the calc file <span className="font-mono">{file.replace(/^calcs\//, "")}</span>: fixing it changes{" "}
        <span className="font-semibold">{reachText(reach)}</span>. {open ? "▾" : "▸"}
      </button>
      {open && (
        <div className="mt-1 text-muted">
          <p>
            Inputs that fail and move: {reach.inputs.join(", ") || "none"}
            {reach.staying.length > 0 && <> · still verify and stay: {reach.staying.join(", ")}</>} · calcs resting on the moving inputs:{" "}
            {reach.calcs.join(", ") || "none"}
          </p>
          {reach.notes.map((n) => (
            <p key={n.path}>
              {n.path}: {n.marks} mark{n.marks === 1 ? "" : "s"}
            </p>
          ))}
        </div>
      )}
    </div>
  );
}

const useWriteFor = (subject: Subject | undefined) =>
  useMemo(() => {
    if (subject?.spot === undefined) return undefined;
    return fixWrite(`Use this spot (${spotLabel(subject.spot)})`, subject.file, subject.text, subject.citation, relocated(subject.citation.fields, subject.spot), subject.allFail, subject.reach);
  }, [subject]);

const pickWrite = (subject: Subject, candidate: Candidate) =>
  fixWrite(
    `Pick another source: ${candidate.title}`,
    subject.file,
    subject.text,
    subject.citation,
    Object.entries(candidate.citation.fields).filter(([k]) => k !== "x_quote"),
    subject.allFail,
    subject.reach,
  );

/** The cite picker: only what's recorded. Sources already in the Dossier, calcs, notes, or your own statement. */
function usePicker(files: ReadonlyMap<string, NoteView>, query: string) {
  return useMemo(() => {
    const all = candidatesIn([...files.values()]);
    const q = query.trim().toLowerCase();
    const hits = q === "" ? all : all.filter((c) => `${c.title} ${c.where} ${c.citation.fields["doc"] ?? ""}`.toLowerCase().includes(q));
    return { total: all.length, hits: hits.slice(0, 40) };
  }, [files, query]);
}

function OwnStatement({ onPick }: { onPick: (line: string) => void }) {
  return (
    <button type="button" className="viewer-link block text-left text-analyst" onClick={() => onPick(blockLine("a1", [["analyst", "the analyst"], ["as_of", new Date().toISOString().slice(0, 10)]]))}>
      ✎ My own statement <span className="text-muted">(optional; your edit is already marked as yours)</span>
    </button>
  );
}

// ---- The fix panel, by variant ---------------------------------------------

export function FixPanel({ variant, ctx }: { variant: VariantKey; ctx: FixContext }) {
  const files = useDossierFiles(ctx.dossierId);
  const subject = useSubject(ctx, files);
  const show = flagged(ctx.citation) || (subject !== undefined && flagged(subject.citation));
  if (!show) return null;
  if (subject === undefined) return <p className="mx-4 mt-4 text-[12px] text-muted">Reading the Dossier’s files…</p>;
  if (variant === "A") return <BannerFix ctx={ctx} subject={subject} files={files} />;
  if (variant === "B") return <QueueFix ctx={ctx} subject={subject} files={files} />;
  return <RedlineFix ctx={ctx} subject={subject} files={files} />;
}

/** A: the banner grows into the fix. Enter previews the change, Enter again applies it. */
function BannerFix({ ctx, subject, files }: { ctx: FixContext; subject: Subject; files: ReadonlyMap<string, NoteView> }) {
  const health = ctx.citation?.health ?? subject.citation.health;
  const write = useWriteFor(subject);
  const [step, setStep] = useState<"idle" | "confirm" | "pick" | "done">("idle");
  const [query, setQuery] = useState("");
  const [chosen, setChosen] = useState<Write | undefined>(undefined);
  const picker = usePicker(files, query);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (typing(e) || e.metaKey || e.ctrlKey) return;
      if (e.key === "Enter" && write) {
        e.preventDefault();
        if (step === "idle") setStep("confirm");
        else if (step === "confirm") {
          logWrite(write);
          setStep("done");
        }
      } else if (e.key === "Escape" && step === "confirm") {
        e.preventDefault();
        e.stopPropagation();
        setStep("idle");
      } else if (e.key.toLowerCase() === "p" && step !== "pick") {
        e.preventDefault();
        setStep("pick");
      }
    };
    // Capture, so Esc cancels the preview before it closes the viewer.
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [step, write]);
  const tone = health?.state === "broken" ? "broken" : "to-check";
  return (
    <div className="viewer-banner mx-4 mt-4 rounded border px-3 py-2.5 text-[12.5px]" data-tone={tone}>
      <p className="font-semibold">
        {health?.state === "broken" ? "✗ Not found in the document." : `? Not at the cited spot.${subject.spot ? ` Found at ${spotLabel(subject.spot)}.` : ""}`}
      </p>
      {health?.detail && <p className="mt-0.5 text-muted">{health.detail}</p>}
      {subject.via && <p className="mt-1 text-muted">{subject.via}</p>}
      {subject.reach && <ReachLine reach={subject.reach} file={subject.file} />}
      {step === "done" ? (
        <p className="mt-2 text-analyst">● Fixed as your change. The check would run again on {subject.reach ? reachText(subject.reach) : "this note"}.</p>
      ) : (
        <div className="mt-2 flex flex-wrap gap-2">
          {write && (
            <button
              type="button"
              className="viewer-button"
              data-primary
              onClick={() => {
                if (step === "confirm") {
                  logWrite(write);
                  setStep("done");
                } else setStep("confirm");
              }}
            >
              {step === "confirm" ? "Apply" : "Use this spot"} <Kbd>⏎</Kbd>
            </button>
          )}
          <button type="button" className="viewer-button" onClick={() => setStep("pick")}>
            Pick another source <Kbd>P</Kbd>
          </button>
        </div>
      )}
      {!write && step === "idle" && (
        <p className="mt-2 text-muted">
          No spot to use: the check didn’t find {subject.spot === undefined && health?.state === "toCheck" ? "where the figure is" : "the figure anywhere in the document"}. Pick another source.
        </p>
      )}
      {step === "confirm" && write && (
        <>
          <p className="mt-2 font-semibold">
            This is the change. Press <Kbd>⏎</Kbd> again to apply it, <Kbd>Esc</Kbd> to cancel.
          </p>
          <Diff write={write} />
        </>
      )}
      {step === "pick" && (
        <div className="mt-2 rounded border border-line bg-bg">
          <input
            autoFocus
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => e.key === "Escape" && setStep("idle")}
            placeholder={`Search ${picker.total} sources already in this Dossier`}
            className="w-full border-b border-line bg-transparent px-2 py-1.5 outline-none"
          />
          <div className="max-h-56 overflow-auto">
            {picker.hits.map((c) => (
              <button key={c.key} type="button" className="block w-full px-2 py-1 text-left hover:bg-panel" onClick={() => setChosen(pickWrite(subject, c))}>
                <span className={c.verified ? "text-fg" : "text-muted"}>{c.verified ? "✓ " : "· "}{c.title}</span>
                <span className="text-muted"> · {c.where || "no locator"} · from {c.from.replace(/^(notes|calcs)\//, "")}</span>
              </button>
            ))}
          </div>
          <div className="border-t border-line px-2 py-1">
            <OwnStatement onPick={(line) => setChosen({ at: "", action: "My own statement", file: subject.file, removed: [], added: wrapped(line), notes: ["Optional: an explicit mark for a figure of your own."] })} />
          </div>
          {chosen && (
            <div className="px-2 pb-2">
              <Diff write={chosen} />
              <button type="button" className="viewer-button mt-2" onClick={() => (logWrite(chosen), setStep("done"))}>
                Apply <Kbd>⏎</Kbd>
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

/** B: Review flagged becomes a queue. Numbered fixes, 1–9 to choose, Enter to apply, S to skip to the next flagged one. */
function QueueFix({ ctx, subject, files }: { ctx: FixContext; subject: Subject; files: ReadonlyMap<string, NoteView> }) {
  const write = useWriteFor(subject);
  const [query, setQuery] = useState("");
  const picker = usePicker(files, query);
  const queue = useMemo(() => ctx.note.citations.filter(flagged).sort((a, b) => a.number - b.number), [ctx.note.citations]);
  const at = queue.findIndex((c) => c.id === (ctx.target.from ?? ctx.target.citationId));
  const options: Array<{ label: string; detail: string; write: Write }> = [
    ...(write ? [{ label: `Use this spot: ${spotLabel(subject.spot!)}`, detail: "where the check found the figure", write }] : []),
    ...picker.hits.slice(0, 8).map((c) => ({ label: `${c.verified ? "✓ " : ""}${c.title}`, detail: `${c.where || "no locator"} · from ${c.from.replace(/^(notes|calcs)\//, "")}`, write: pickWrite(subject, c) })),
  ];
  const [sel, setSel] = useState(0);
  const [done, setDone] = useState<ReadonlySet<string>>(new Set());
  const next = () => {
    const n = queue[(at + 1) % Math.max(queue.length, 1)];
    if (n) ctx.onOpen({ path: ctx.note.path, citationId: n.id });
  };
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (typing(e) || e.metaKey || e.ctrlKey) return;
      if (/^[1-9]$/.test(e.key)) setSel(Number(e.key) - 1);
      else if (e.key === "Enter" && options[sel]) {
        e.preventDefault();
        logWrite(options[sel]!.write);
        setDone(new Set(done).add(ctx.target.citationId));
        next();
      } else if (e.key.toLowerCase() === "s") next();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });
  return (
    <div className="mx-4 mt-4 rounded border border-line text-[12.5px]">
      <div className="flex items-center gap-2 border-b border-line bg-panel px-3 py-1.5">
        <span className="font-semibold">Review flagged</span>
        <span className="text-muted tabular-nums">
          {at + 1} of {queue.length} in this note
        </span>
        <span className="flex-1" />
        {subject.reach && <span className="rounded-full border border-to-check/50 px-2 text-[11px]">changes {reachText(subject.reach)}</span>}
        <span className="text-muted">
          <Kbd>1</Kbd>–<Kbd>9</Kbd> choose · <Kbd>⏎</Kbd> apply · <Kbd>S</Kbd> skip
        </span>
      </div>
      <div className="grid grid-cols-[minmax(0,1fr)_minmax(0,1.3fr)] gap-0">
        <div className="border-r border-line px-3 py-2">
          <p className="text-[11px] uppercase tracking-wide text-muted">Now</p>
          <p className="mt-1">
            {ctx.citation?.health?.state === "broken" ? "✗ not found" : "? not at the cited spot"} · [^{subject.citation.id}] in {subject.file}
          </p>
          {subject.via && <p className="mt-1 text-muted">{subject.via}</p>}
          <p className="mt-2 font-mono text-[11px] break-all text-muted">{definitionLine(subject.text, subject.citation.id)}</p>
          <p className="mt-2 text-muted">
            {markerCount(subject.text, subject.citation.id)} marker(s) cite this footnote.
          </p>
          {subject.reach && <ReachLine reach={subject.reach} file={subject.file} />}
          <div className="mt-3">
            {queue.map((c) => (
              <button key={c.id} type="button" className={`mr-1 mb-1 rounded border px-1.5 font-mono text-[11px] ${c.id === ctx.target.citationId ? "border-accent" : "border-line"} ${done.has(c.id) ? "text-analyst" : ""}`} onClick={() => ctx.onOpen({ path: ctx.note.path, citationId: c.id })}>
                {done.has(c.id) ? "●" : c.health?.state === "broken" ? "✗" : "?"} {c.id}
              </button>
            ))}
          </div>
        </div>
        <div className="px-3 py-2">
          <p className="text-[11px] uppercase tracking-wide text-muted">Fixes</p>
          <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Filter sources in this Dossier…" className="mt-1 w-full rounded border border-line bg-transparent px-2 py-1 outline-none" />
          <ol className="mt-1">
            {options.map((o, i) => (
              <li key={i}>
                <button type="button" onClick={() => setSel(i)} className={`block w-full rounded px-1.5 py-1 text-left ${i === sel ? "bg-panel" : ""}`}>
                  <span className="font-mono text-muted">{i + 1}</span> {o.label}
                  <span className="block pl-4 text-[11.5px] text-muted">{o.detail}</span>
                </button>
              </li>
            ))}
          </ol>
          {options[sel] && <Diff write={options[sel]!.write} />}
        </div>
      </div>
    </div>
  );
}

/** C: the source block itself is the surface. The change shows as a redline of its keys; another source comes from a full-screen palette. */
function RedlineFix({ ctx, subject, files }: { ctx: FixContext; subject: Subject; files: ReadonlyMap<string, NoteView> }) {
  const [palette, setPalette] = useState(false);
  const [query, setQuery] = useState("");
  const [hover, setHover] = useState(0);
  const picker = usePicker(files, query);
  const [proposed, setProposed] = useState<ReadonlyArray<readonly [string, string]> | undefined>(() =>
    subject.spot ? relocated(subject.citation.fields, subject.spot) : undefined,
  );
  const [applied, setApplied] = useState(false);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "p") {
        e.preventDefault();
        setPalette(true);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
  const before = Object.entries(subject.citation.fields);
  const after = new Map(proposed ?? before);
  const keys = [...new Set([...before.map(([k]) => k), ...after.keys()])];
  const count = markerCount(subject.text, subject.citation.id);
  const split = !subject.allFail && count > 1;
  const newLabel = split ? nextLabel(subject.text, subject.citation.id.replace(/\d+$/, "") || "s") : subject.citation.id;
  return (
    <div className="mx-4 mt-4 rounded border border-line text-[12.5px]">
      <div className="flex items-center gap-2 border-b border-line px-3 py-1.5">
        <span className="font-semibold">
          {ctx.citation?.health?.state === "broken" ? "✗ Not found" : "? Not at the cited spot"} · source block [^{subject.citation.id}]
        </span>
        <span className="flex-1" />
        <button type="button" className="viewer-button" onClick={() => setPalette(true)}>
          Pick another source <Kbd>⌘P</Kbd>
        </button>
      </div>
      {subject.via && <p className="px-3 pt-2 text-muted">{subject.via}</p>}
      <table className="mx-3 my-2 w-[calc(100%-1.5rem)] text-[12px]">
        <tbody>
          {keys.map((k) => {
            const was = subject.citation.fields[k];
            const now = after.get(k);
            const changed = was !== now;
            return (
              <tr key={k} className="align-top">
                <td className="w-28 py-0.5 pr-2 font-mono text-muted">{k}</td>
                <td className="py-0.5 break-all">
                  {changed && was !== undefined && <span className="mr-1 text-broken line-through">{was}</span>}
                  {now !== undefined && <span className={changed ? "text-analyst" : ""}>{now}</span>}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
      <div className="mx-3 mb-2 flex gap-3 text-[12px]">
        <span className="rounded border border-line px-2 py-0.5">
          {split ? (
            <>
              <span className="text-analyst">
                {subject.reach ? `${subject.reach.inputs.length} inputs move` : "1 mark moves"} → [^{newLabel}]
              </span>{" "}
              · {subject.reach ? subject.reach.staying.length : count - 1} stay on [^{subject.citation.id}]
            </>
          ) : (
            <>All {count || 1} mark(s) fail: the footnote itself changes</>
          )}
        </span>
        {subject.reach && <span className="rounded border border-to-check/50 px-2 py-0.5">changes {reachText(subject.reach)}</span>}
      </div>
      <div className="flex gap-2 border-t border-line px-3 py-2">
        {applied ? (
          <span className="text-analyst">● Applied as your change.</span>
        ) : (
          <button
            type="button"
            className="viewer-button"
            disabled={proposed === undefined}
            onClick={() => {
              if (proposed === undefined) return;
              logWrite(fixWrite(subject.spot ? `Use this spot (${spotLabel(subject.spot)})` : "Pick another source", subject.file, subject.text, subject.citation, proposed, subject.allFail, subject.reach));
              setApplied(true);
            }}
          >
            {proposed === undefined ? "Nothing proposed: pick another source" : subject.spot ? `Use this spot (${spotLabel(subject.spot)})` : "Apply"}
          </button>
        )}
      </div>
      {palette && (
        <div className="fixed inset-0 z-50 flex items-start justify-center bg-black/30 pt-[12vh]" onClick={() => setPalette(false)}>
          <div className="flex h-[60vh] w-[min(980px,92vw)] overflow-hidden rounded-lg border border-line bg-bg shadow-xl" onClick={(e) => e.stopPropagation()}>
            <div className="flex w-1/2 flex-col border-r border-line">
              <input
                autoFocus
                value={query}
                onChange={(e) => (setQuery(e.target.value), setHover(0))}
                onKeyDown={(e) => {
                  if (e.key === "Escape") setPalette(false);
                  if (e.key === "ArrowDown") setHover((h) => Math.min(h + 1, picker.hits.length - 1));
                  if (e.key === "ArrowUp") setHover((h) => Math.max(h - 1, 0));
                  if (e.key === "Enter" && picker.hits[hover]) {
                    setProposed(Object.entries(picker.hits[hover]!.citation.fields));
                    setPalette(false);
                  }
                }}
                placeholder={`Sources in this Dossier (${picker.total}), calcs, notes, or your own statement`}
                className="border-b border-line bg-transparent px-3 py-2.5 text-[14px] outline-none"
              />
              <div className="flex-1 overflow-auto text-[12.5px]">
                {picker.hits.map((c, i) => (
                  <button key={c.key} type="button" onMouseEnter={() => setHover(i)} onClick={() => (setProposed(Object.entries(c.citation.fields)), setPalette(false))} className={`block w-full px-3 py-1.5 text-left ${i === hover ? "bg-panel" : ""}`}>
                    {c.verified ? "✓ " : "· "}
                    {c.title}
                    <span className="block text-[11.5px] text-muted">
                      {c.where || "no locator"} · from {c.from}
                    </span>
                  </button>
                ))}
                <div className="border-t border-line px-3 py-2">
                  <OwnStatement onPick={() => (setProposed([["analyst", "the analyst"], ["as_of", new Date().toISOString().slice(0, 10)]]), setPalette(false))} />
                </div>
              </div>
            </div>
            <div className="w-1/2 overflow-auto px-4 py-3 text-[12px]">
              <p className="mb-2 text-[11px] uppercase tracking-wide text-muted">Source block</p>
              {picker.hits[hover] ? (
                <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1">
                  {Object.entries(picker.hits[hover]!.citation.fields).map(([k, v]) => (
                    <div key={k} className="contents">
                      <dt className="font-mono text-muted">{k}</dt>
                      <dd className="break-all">{v}</dd>
                    </div>
                  ))}
                </dl>
              ) : (
                <p className="text-muted">No match.</p>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

// ---- Cite from a document, by variant ---------------------------------------

export interface Selection {
  readonly text: string;
  readonly page: number | undefined;
  readonly column: "original" | "translation";
  readonly x: number;
  readonly y: number;
}

/** Reads the selection inside the document text: its page and column come from data attributes on the page block. */
export const readSelection = (root: HTMLElement): Selection | undefined => {
  const sel = window.getSelection();
  if (!sel || sel.isCollapsed || sel.rangeCount === 0) return undefined;
  const range = sel.getRangeAt(0);
  if (!root.contains(range.commonAncestorContainer)) return undefined;
  const el = (range.commonAncestorContainer instanceof Element ? range.commonAncestorContainer : range.commonAncestorContainer.parentElement)!;
  const page = el.closest<HTMLElement>("[data-page]")?.dataset["page"];
  const column = el.closest<HTMLElement>("[data-column]")?.dataset["column"] === "translation" ? "translation" : "original";
  const box = range.getBoundingClientRect();
  return { text: sel.toString(), page: page ? Number(page) : undefined, column, x: box.left + box.width / 2, y: box.bottom };
};

export function CiteFromDocument({ variant, ctx, selection, onClear }: { variant: VariantKey; ctx: FixContext; selection: Selection | undefined; onClear: () => void }) {
  const [tray, setTray] = useState<ReadonlyArray<Write>>([]);
  const base = ctx.citation?.fields ?? (ctx.view?._tag === "Document" ? ctx.view.citation.fields : {});
  const draft = useMemo(() => {
    if (!selection) return undefined;
    if (selection.column === "translation") return { error: "Select in the original column: the quote is stored as filed, in the document’s language." };
    if (selection.text.length > QUOTE_LIMIT) return { error: `${selection.text.length} characters selected. A quote is at most ${QUOTE_LIMIT}: select less.` };
    const label = nextLabel(ctx.note.text, "s");
    const write: Write = {
      at: new Date().toLocaleTimeString(),
      action: "Cite from a document",
      file: ctx.note.path,
      removed: [],
      added: wrapped(blockLine(label, quoteBlock(base, selection.page, selection.text))),
      notes: [`Marker [^${label}] lands where your cursor is in the note (slice 2 editor), or in a new Analyst note.`],
    };
    return { write };
  }, [selection, base, ctx.note]);

  if (variant === "A") {
    if (!selection || !draft) return null;
    return (
      <div className="fixed z-40 w-[min(560px,90vw)] -translate-x-1/2 rounded border border-line bg-bg p-2 text-[12px] shadow-lg" style={{ left: Math.min(Math.max(selection.x, 300), window.innerWidth - 300), top: selection.y + 8 }}>
        {"error" in draft ? (
          <p className="text-to-check">{draft.error}</p>
        ) : (
          <>
            <div className="flex items-center gap-2">
              <span className="font-semibold">Cite this passage</span>
              <span className="text-muted tabular-nums">
                {selection.text.length}/{QUOTE_LIMIT}
              </span>
              <span className="flex-1" />
              <button type="button" className="viewer-button" onClick={() => (logWrite(draft.write!), onClear())}>
                Into this note <Kbd>⏎</Kbd>
              </button>
              <button type="button" className="viewer-button" onClick={() => (logWrite({ ...draft.write!, file: "notes/<new Analyst note>.md", notes: ["Starts a new Analyst note with this quote, cited."] }), onClear())}>
                New Analyst note
              </button>
            </div>
            <Diff write={draft.write!} />
          </>
        )}
      </div>
    );
  }
  if (variant === "B") {
    return (
      <div className="sticky bottom-0 z-30 border-t border-line bg-panel px-4 py-2 text-[12px]">
        <div className="flex items-center gap-2">
          <span className="font-semibold">Quotes to cite ({tray.length})</span>
          {selection && draft && !("error" in draft) && (
            <button type="button" className="viewer-button" onClick={() => (setTray([...tray, draft.write!]), onClear())}>
              + Add the selection ({selection.text.length}/{QUOTE_LIMIT})
            </button>
          )}
          {draft && "error" in draft && <span className="text-to-check">{draft.error}</span>}
          <span className="flex-1" />
          {tray.length > 0 && (
            <button type="button" className="viewer-button" onClick={() => (tray.forEach(logWrite), setTray([]))}>
              Insert all into the note
            </button>
          )}
        </div>
        {tray.map((w, i) => (
          <Diff key={i} write={w} />
        ))}
      </div>
    );
  }
  return (
    <div className="sticky bottom-0 z-30 border-t border-line bg-bg px-4 py-2 text-[12px]">
      <p className="text-[11px] uppercase tracking-wide text-muted">Draft source from your selection</p>
      {!selection ? (
        <p className="text-muted">Select a passage in the original column to build a cited quote.</p>
      ) : draft && "error" in draft ? (
        <p className="text-to-check">{draft.error}</p>
      ) : (
        draft && (
          <>
            <div className="mt-1 h-1 rounded bg-panel">
              <div className="h-1 rounded bg-accent" style={{ width: `${Math.min(100, (selection.text.length / QUOTE_LIMIT) * 100)}%` }} />
            </div>
            <Diff write={draft.write!} />
            <button type="button" className="viewer-button mt-1" onClick={() => (logWrite(draft.write!), onClear())}>
              Cite into this note
            </button>
          </>
        )
      )}
    </div>
  );
}

// ---- The prototype's own chrome --------------------------------------------

export function PrototypeChrome() {
  const variant = useVariant();
  const writes = useWrites();
  const [open, setOpen] = useState(true);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (typing(e) || !variant || (e.key !== "ArrowLeft" && e.key !== "ArrowRight")) return;
      const i = VARIANTS.findIndex((v) => v.key === variant);
      setVariant(VARIANTS[(i + (e.key === "ArrowRight" ? 1 : VARIANTS.length - 1)) % VARIANTS.length]!.key);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [variant]);
  if (!import.meta.env.DEV || !variant) return null;
  const i = VARIANTS.findIndex((v) => v.key === variant);
  const go = (d: number) => setVariant(VARIANTS[(i + d + VARIANTS.length) % VARIANTS.length]!.key);
  return (
    <>
      <div className="fixed bottom-4 left-1/2 z-[60] flex -translate-x-1/2 items-center gap-3 rounded-full bg-black px-4 py-1.5 text-[12.5px] text-white shadow-xl">
        <button type="button" onClick={() => go(-1)} aria-label="Previous variant">
          ←
        </button>
        <span>
          PROTOTYPE · {variant} ({VARIANTS[i]!.name})
        </span>
        <button type="button" onClick={() => go(1)} aria-label="Next variant">
          →
        </button>
      </div>
      <div className="fixed bottom-4 left-4 z-[60] w-[min(460px,40vw)] rounded border border-black/60 bg-black/90 text-[11.5px] text-white shadow-xl">
        <button type="button" className="block w-full px-3 py-1.5 text-left" onClick={() => setOpen(!open)}>
          Would write ({writes.length}) · nothing is sent to the Host {open ? "▾" : "▸"}
        </button>
        {open && writes.length > 0 && (
          <div className="max-h-[40vh] overflow-auto border-t border-white/20 px-3 py-2">
            {writes.map((w, k) => (
              <div key={k} className="mb-3">
                <p className="text-white/70">
                  {w.at} · {w.action}
                </p>
                <pre className="font-mono whitespace-pre-wrap break-all">
                  {w.removed.map((l, j) => (
                    <span key={`r${j}`} className="block text-red-300">
                      − {l}
                    </span>
                  ))}
                  {w.added.map((l, j) => (
                    <span key={`a${j}`} className="block text-purple-300">
                      + {l}
                    </span>
                  ))}
                </pre>
                {w.notes.map((n) => (
                  <p key={n} className="text-white/60">
                    · {n}
                  </p>
                ))}
                <p className="text-white/50">{w.file}</p>
              </div>
            ))}
          </div>
        )}
      </div>
    </>
  );
}
