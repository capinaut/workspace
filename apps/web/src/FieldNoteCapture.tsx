import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import {
  type CaptureCompany,
  type CaptureMatch,
  captureBlocked,
  captureWhen,
  citesCalcs,
  companyMatchesFor,
  FIELD_NOTE_KINDS,
  localMinute,
  makeFieldNoteCapture,
} from "@capinaut/client-runtime";
import type { CaptureFieldNoteResult, CompanyMatch, FieldNoteType, NoteCompany } from "@capinaut/contracts";
import { PrivateSwitch, useAnalystNotes } from "./AnalystNotes.tsx";
import { Kbd } from "./components/Kbd.tsx";
import { useConnection } from "./connection.tsx";
import { isMac } from "./keys.ts";

const DraftEditor = lazy(() => import("./NoteEditor.tsx").then((m) => ({ default: m.DraftEditor })));

export interface Captured extends CaptureFieldNoteResult {
  readonly company: string;
  readonly private: boolean;
}

/**
 * Field Note capture (docs/ui/slice-2.md#9-field-note-capture): `N` opens it
 * over any screen. Nothing is on the Host until `⌘⏎`, not even a Dossier for a
 * company without one. What's typed is never lost silently: Esc asks first, and
 * a save that fails, or whose outcome isn't known, keeps the note here.
 * `dossierId`: the Dossier it was opened in, whose company is filled in.
 */
export function FieldNoteCapture({ dossierId, onClose, onSaved }: { dossierId: string | undefined; onClose: () => void; onSaved: (note: Captured) => void }) {
  const connection = useConnection();
  const connected = useSyncExternalStore(connection.subscribe, connection.getSnapshot).status === "connected";
  const dossiers = useAnalystNotes()?.companies;
  const capture = useMemo(() => makeFieldNoteCapture(connection.captureFieldNote), [connection]);
  const state = useSyncExternalStore(capture.subscribe, capture.getSnapshot);

  // Filled in from the Dossier until the analyst chooses, or takes it out (null).
  const [chosen, setChosen] = useState<Pick<CaptureMatch, "name" | "company"> | null | undefined>(undefined);
  const from = dossiers?.find((d) => d.dossierId === dossierId);
  const company = chosen === undefined ? from && { name: from.name, company: { dossierId: from.dossierId } } : (chosen ?? undefined);
  const [when, setWhen] = useState(() => localMinute(new Date()));
  const [type, setType] = useState<FieldNoteType>("call");
  const [text, setText] = useState("");
  const [isPrivate, setPrivate] = useState(false);
  const [asking, setAsking] = useState(false);
  const [missing, setMissing] = useState<string | undefined>(undefined);
  useEffect(() => setMissing(undefined), [company?.name, when, text]);

  // On its way, or maybe saved: it isn't changed until that's known.
  const locked = state.state !== "writing";
  const typed = text.trim() !== "";
  const calcs = useMemo(() => citesCalcs(text), [text]);

  const dialog = useRef<HTMLDivElement>(null);
  const [opensInText] = useState(dossierId !== undefined);
  // The text has the cursor at first when the company is filled in, and again after a choice or a question.
  const [inText, setInText] = useState(opensInText ? 1 : 0);
  const toText = () => setInText((n) => n + 1);
  useEffect(() => {
    const back = document.activeElement;
    if (opensInText) dialog.current?.focus();
    return () => {
      // Once what was under the overlay can be focused again.
      if (back instanceof HTMLElement) setTimeout(() => back.isConnected && back.focus({ preventScroll: true }));
    };
  }, [opensInText]);

  // Closing the tab asks too, while there's a note that isn't saved.
  useEffect(() => {
    if (!typed) return;
    const ask = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener("beforeunload", ask);
    return () => window.removeEventListener("beforeunload", ask);
  }, [typed]);

  const close = useCallback(() => {
    if (state.state === "saving") return;
    if (typed) setAsking(true);
    else onClose();
  }, [state.state, typed, onClose]);

  const keepOpen = () => {
    setAsking(false);
    toText();
  };

  const save = async () => {
    if (state.state === "saving" || !connected) return;
    const blocked = captureBlocked({ company: company?.company, when, text });
    if (blocked !== undefined || company === undefined) return setMissing(blocked);
    setAsking(false);
    const made = await capture.save({ company: company.company, ...captureWhen(when)!, type, text, private: isPrivate });
    if (made !== undefined) onSaved({ ...made, company: company.name, private: isPrivate });
  };

  // The overlay's keys stay in it: a shortcut of the screen under it doesn't run.
  const onKeyDown = (event: React.KeyboardEvent) => {
    event.stopPropagation();
    if (event.key !== "Escape" || event.defaultPrevented) return;
    event.preventDefault();
    if (asking) keepOpen();
    else close();
  };
  // Before the editor's own ⌘⏎, which adds a line. Not from a dialog over this one, which picks with ⏎.
  const onKeyDownCapture = (event: React.KeyboardEvent) => {
    if (event.key !== "Enter" || !(event.metaKey || event.ctrlKey)) return;
    if (event.target instanceof Element && event.target.closest('[role="dialog"]') !== dialog.current) return;
    event.preventDefault();
    event.stopPropagation();
    void save();
  };

  const problem = missing ?? (state.state === "writing" ? state.problem : undefined);
  const field = "h-8 rounded border border-line bg-bg px-2 disabled:opacity-60";
  return (
    <div className="fixed inset-0 z-40 flex items-start justify-center bg-black/30 px-4 pt-[8vh]" onMouseDown={close}>
      <div
        ref={dialog}
        role="dialog"
        aria-modal="true"
        aria-label="New Field Note"
        tabIndex={-1}
        className="flex max-h-[84vh] w-full max-w-2xl flex-col rounded-[10px] border border-line bg-panel shadow-2xl outline-none"
        onMouseDown={(event) => event.stopPropagation()}
        onKeyDown={onKeyDown}
        onKeyDownCapture={onKeyDownCapture}
      >
        <div className="flex items-center justify-between px-5 pt-3 pb-2">
          <h2 className="text-[15px] font-semibold">New Field Note</h2>
          <button type="button" onClick={close} disabled={state.state === "saving"} className="text-muted hover:text-fg disabled:opacity-60" aria-label="Close">
            <Kbd>Esc</Kbd>
          </button>
        </div>
        <div className="flex flex-wrap items-end gap-3 border-b border-line px-5 pb-3">
          <div className="min-w-0 basis-full">
            <div className="mb-1 text-[11.5px] text-muted">Company</div>
            {company !== undefined ? (
              <div className="flex h-8 items-center rounded border border-line bg-bg pl-2">
                <span className="min-w-0 flex-1 truncate">{company.name}</span>
                {!("dossierId" in company.company) && <span className="shrink-0 text-[11.5px] text-muted">its Dossier is created on save</span>}
                <button
                  type="button"
                  onClick={() => setChosen(null)}
                  disabled={locked || calcs}
                  title={calcs ? "The note cites this company’s calcs: take those citations out to change company" : "Change company"}
                  className="h-full shrink-0 px-2 text-muted hover:text-fg disabled:opacity-60"
                >
                  Change
                </button>
              </div>
            ) : (
              <CompanySearch
                focus={!opensInText || chosen === null}
                dossiers={dossiers ?? []}
                onChoose={(match) => {
                  setChosen(match);
                  toText();
                }}
              />
            )}
          </div>
          <label>
            <span className="mb-1 block text-[11.5px] text-muted">When it happened</span>
            <input type="datetime-local" value={when} onChange={(event) => setWhen(event.target.value)} disabled={locked} className={field} />
          </label>
          <label>
            <span className="mb-1 block text-[11.5px] text-muted">Kind</span>
            <select value={type} onChange={(event) => setType(event.target.value as FieldNoteType)} disabled={locked} className={field}>
              {FIELD_NOTE_KINDS.map((kind) => (
                <option key={kind.type} value={kind.type}>
                  {kind.label}
                </option>
              ))}
            </select>
          </label>
        </div>
        <Suspense fallback={<div className="min-h-52 px-5 py-3 text-muted">Opening the editor…</div>}>
          <DraftEditor dossierId={company === undefined || !("dossierId" in company.company) ? undefined : company.company.dossierId} locked={locked} focus={inText} onText={setText} />
        </Suspense>
        {asking ? (
          <div role="alertdialog" aria-label="Discard this note?" className="flex flex-wrap items-center gap-3 border-t border-line px-5 py-3">
            <span className="min-w-0 flex-1">{state.state === "unknown" ? "Close this note? It may be saved already, or not." : "Discard this note? It isn’t saved."}</span>
            <button type="button" autoFocus onClick={keepOpen} className="h-7 rounded border border-line bg-bg px-2.5 hover:bg-selected">
              Keep it open
            </button>
            <button type="button" onClick={onClose} className="h-7 rounded border border-line bg-bg px-2.5 text-broken hover:bg-selected">
              {state.state === "unknown" ? "Close" : "Discard"}
            </button>
          </div>
        ) : (
          <div className="flex flex-wrap items-center gap-3 border-t border-line px-5 py-3">
            <PrivateSwitch on={isPrivate} disabled={locked} onChange={setPrivate} />
            <span className="ml-auto flex items-center gap-3">
              <button
                type="button"
                onClick={() => void save()}
                disabled={state.state === "saving" || !connected}
                className="flex h-7 items-center gap-2 rounded border border-line bg-bg px-2.5 hover:bg-selected disabled:opacity-60"
              >
                {state.state === "saving" ? "Saving…" : state.state === "unknown" ? "Save again" : "Save"} <Kbd>{isMac ? "⌘⏎" : "Ctrl ⏎"}</Kbd>
              </button>
            </span>
          </div>
        )}
        {(problem !== undefined || state.state === "unknown" || !connected) && (
          <p role="status" className={`px-5 pb-3 text-[12.5px] ${problem !== undefined ? "text-broken" : "text-to-check"}`}>
            {problem ??
              (state.state === "unknown"
                ? `The Host was lost while saving, so the note may be saved or not. ${connected ? "Save again: it’s kept once either way." : "Once the Host is back, save again: it’s kept once either way."}`
                : "The Host is away. Keep writing: you can save once it’s back.")}
          </p>
        )}
      </div>
    </div>
  );
}

/** Finds the company as ⌘K does. The Dossiers on this Host show at once; the rest come from the Data Providers. */
function CompanySearch({ focus, dossiers, onChoose }: { focus: boolean; dossiers: ReadonlyArray<NoteCompany>; onChoose: (match: { name: string; company: CaptureCompany }) => void }) {
  const connection = useConnection();
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState(false);
  const [selected, setSelected] = useState(0);
  const [found, setFound] = useState<{ readonly query: string; readonly matches: ReadonlyArray<CompanyMatch>; readonly failed: boolean } | undefined>(undefined);
  const input = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (focus) input.current?.focus();
  }, [focus]);
  const q = query.trim();
  useEffect(() => {
    if (q.length < 2) return;
    let current = true;
    const timer = setTimeout(() => {
      void connection.findCompany(q).then(
        (result) => current && setFound({ query: q, matches: result.ok ? result.value.matches : [], failed: !result.ok || result.value.problems.length > 0 }),
        () => current && setFound({ query: q, matches: [], failed: true }),
      );
    }, 200);
    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [connection, q]);
  const answer = found?.query === q ? found : undefined;
  const choices = companyMatchesFor(answer?.matches ?? [], { dossiers, query: q });
  const active = Math.min(selected, Math.max(0, choices.length - 1));
  useEffect(() => {
    list.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: "nearest" });
  }, [active]);
  const onKeyDown = (event: React.KeyboardEvent) => {
    if (event.metaKey || event.ctrlKey) return;
    if (event.key === "ArrowDown") setSelected(Math.min(active + 1, Math.max(0, choices.length - 1)));
    else if (event.key === "ArrowUp") setSelected(Math.max(active - 1, 0));
    else if (event.key === "Enter") {
      if (choices[active] !== undefined) onChoose(choices[active]);
    } else return;
    event.preventDefault();
  };
  return (
    <div className="relative" onBlur={(event) => !event.currentTarget.contains(event.relatedTarget) && setOpen(false)}>
      <input
        ref={input}
        value={query}
        onFocus={() => setOpen(true)}
        onChange={(event) => {
          setQuery(event.target.value);
          setSelected(0);
          setOpen(true);
        }}
        onKeyDown={onKeyDown}
        placeholder="Name, ticker or ISIN"
        aria-label="Company"
        className="h-8 w-full rounded border border-line bg-bg px-2 outline-none placeholder:text-muted focus:border-accent"
      />
      {open && (
        <div ref={list} className="absolute inset-x-0 top-9 z-20 max-h-64 overflow-auto rounded border border-line bg-bg py-1 shadow-lg">
          {choices.map((match, index) => (
            <button
              key={"dossierId" in match.company ? match.company.dossierId : match.company.issuerId}
              type="button"
              // Before the input loses focus, which closes the list.
              onMouseDown={(event) => event.preventDefault()}
              onMouseMove={() => setSelected(index)}
              onClick={() => onChoose(match)}
              aria-selected={index === active}
              className={`flex w-full items-baseline gap-2 px-2 py-1 text-left ${index === active ? "bg-selected" : ""}`}
            >
              <span className="min-w-0 flex-1 truncate">{match.name}</span>
              <span className="shrink-0 truncate text-[11.5px] text-muted">{match.detail}</span>
            </button>
          ))}
          {q.length < 2 ? (
            choices.length === 0 && <p className="px-2 py-1 text-muted">Type at least two letters.</p>
          ) : answer === undefined ? (
            <p className="px-2 py-1 text-muted">Searching…</p>
          ) : answer.failed ? (
            <p className="px-2 py-1 text-to-check">Not every Data Provider answered; companies with a Dossier here are listed.</p>
          ) : (
            choices.length === 0 && <p className="px-2 py-1 text-muted">No company matches “{q}”.</p>
          )}
        </div>
      )}
    </div>
  );
}
