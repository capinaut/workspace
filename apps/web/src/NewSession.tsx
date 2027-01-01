import { useEffect, useRef, useState } from "react";
import type { DossierView, SessionOptions } from "@capinaut/contracts";
import { Kbd } from "./components/Kbd.tsx";
import { useConnection } from "./connection.tsx";
import { describeError, harnessLine } from "./format.ts";
import { navigate, sessionPath } from "./router.ts";

type Loaded =
  | { readonly kind: "loading" }
  | { readonly kind: "loaded"; readonly options: SessionOptions }
  | { readonly kind: "failed"; readonly message: string };

/**
 * The new-session dialog (sessions.md, Starting a session): What, Harness and
 * Runs on. Slice 1 runs a Method with Claude Code on this Host; Playbooks and
 * questions, other harnesses and other Hosts join later.
 */
export function NewSession({ dossier, onClose }: { dossier: DossierView; onClose: () => void }) {
  const connection = useConnection();
  const [loaded, setLoaded] = useState<Loaded>({ kind: "loading" });
  const [selected, setSelected] = useState(0);
  const [starting, setStarting] = useState(false);
  const [error, setError] = useState<string | undefined>();
  const dialog = useRef<HTMLDivElement>(null);
  useEffect(() => {
    dialog.current?.focus();
  }, []);

  useEffect(() => {
    let current = true;
    void connection.sessionOptions(dossier.id).then((result) => {
      if (!current) return;
      setLoaded(result.ok ? { kind: "loaded", options: result.value } : { kind: "failed", message: describeError(result.error) });
    });
    return () => {
      current = false;
    };
  }, [connection, dossier.id]);

  const options = loaded.kind === "loaded" ? loaded.options : undefined;
  const methods = options?.methods ?? [];
  const method = methods[selected];
  const harness = options ? harnessLine(options.harness, options.hostName) : undefined;
  const canStart = method !== undefined && harness?.ready === true && !starting;

  const start = async () => {
    if (!canStart) return;
    setStarting(true);
    setError(undefined);
    const result = await connection.startSession({ dossierId: dossier.id, methodPath: method.path, harness: "claude-code" });
    setStarting(false);
    if (result.ok) {
      navigate(sessionPath(result.value.sessionId));
      onClose();
    } else {
      setError(describeError(result.error));
    }
  };

  const onKeyDown = (event: React.KeyboardEvent) => {
    if (event.key === "Escape") {
      // Not also for what's open behind it.
      event.stopPropagation();
      onClose();
    }
    else if (event.key === "ArrowDown") {
      event.preventDefault();
      setSelected((i) => Math.min(i + 1, methods.length - 1));
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      setSelected((i) => Math.max(i - 1, 0));
    } else if (event.key === "Enter") {
      event.preventDefault();
      void start();
    }
  };

  const slots = options?.slots;
  const full = slots !== undefined && slots.used >= slots.cap;

  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center bg-black/30 px-4 pt-[10vh]" onMouseDown={onClose}>
      <div
        role="dialog"
        aria-label="New Harness session"
        tabIndex={-1}
        ref={dialog}
        className="w-full max-w-xl overflow-hidden rounded-[10px] border border-line bg-panel shadow-2xl outline-none"
        onMouseDown={(event) => event.stopPropagation()}
        onKeyDown={onKeyDown}
      >
        <div className="flex items-center justify-between border-b border-line px-5 py-3">
          <h2 className="text-[15px] font-semibold">New Harness session</h2>
          <Kbd>Esc</Kbd>
        </div>
        <div className="space-y-4 px-5 py-4">
          <Field label="Company">
            <div className="flex h-9 items-center justify-between rounded border border-line bg-bg px-3">
              <span className="truncate">{dossier.name}</span>
              <span className="rounded-full border border-line px-2 text-[11.5px] text-muted">from Dossier</span>
            </div>
          </Field>

          <Field label="What · Run a Method">
            {loaded.kind === "loading" && <p className="text-muted">Reading the Methods on this Host…</p>}
            {loaded.kind === "failed" && <p className="text-broken">{loaded.message}</p>}
            {options !== undefined && methods.length === 0 && (
              <p className="rounded border border-line bg-bg px-3 py-2 text-muted">
                No Methods in <span className="font-mono text-fg">{options.researchFolder}/methods/</span>. Copy the Harness Pack’s
                methods folder there, or write your own, then open this dialog again.
              </p>
            )}
            {methods.length > 0 && (
              <ul className="max-h-48 overflow-auto rounded border border-line bg-bg py-1" role="listbox" aria-label="Method">
                {methods.map((m, index) => (
                  <li key={m.path}>
                    <button
                      type="button"
                      role="option"
                      aria-selected={index === selected}
                      onMouseMove={() => setSelected(index)}
                      onClick={() => setSelected(index)}
                      onDoubleClick={() => void start()}
                      className={`flex w-full items-center gap-3 px-3 py-1.5 text-left ${index === selected ? "bg-selected" : ""}`}
                    >
                      <span className="min-w-0 flex-1 truncate">{m.name}</span>
                      <span className="shrink-0 text-[12px] text-muted">
                        {m.playbooks.length} Playbook{m.playbooks.length === 1 ? "" : "s"}
                        {m.depth ? ` · ${m.depth}` : ""}
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </Field>

          <Field label="Harness">
            <div className="flex h-9 items-center rounded border border-line bg-bg px-3">
              <span>Claude Code</span>
              {harness !== undefined && (
                <span className={harness.ready ? "text-muted" : "text-to-check"}>&nbsp;· {harness.text}</span>
              )}
            </div>
          </Field>

          <Field label="Runs on">
            <div className="flex h-9 items-center rounded border border-line bg-bg px-3">
              <span className="font-semibold">{options?.hostName ?? "…"}</span>
              {slots !== undefined && (
                <span className="text-muted">
                  &nbsp;· This device · Host · {slots.used} of {slots.cap} slots in use
                  {full ? " · would wait in queue" : ""}
                </span>
              )}
            </div>
          </Field>
          {error !== undefined && <p className="text-broken">Couldn’t start: {error}</p>}
        </div>
        <div className="flex items-center gap-4 border-t border-line px-5 py-3">
          <p className="flex-1 text-[12px] text-muted">
            It asks you only about the research. Tools run without asking; your Thesis, Decisions and Methods are never written.
          </p>
          <button
            type="button"
            onClick={() => void start()}
            disabled={!canStart}
            className="flex h-8 shrink-0 items-center gap-2 rounded bg-fg px-3 font-medium text-bg disabled:opacity-40"
          >
            {starting ? "Starting…" : "Start"} <span aria-hidden>↵</span>
          </button>
        </div>
      </div>
    </div>
  );
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div>
      <div className="mb-1.5 text-[11px] uppercase tracking-wide text-muted">{label}</div>
      {children}
    </div>
  );
}
