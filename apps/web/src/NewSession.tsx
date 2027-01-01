import { useState } from "react";
import type { DossierView } from "@capinaut/contracts";
import { CompanyField, Field, RunsOnFields, SessionDialog, useSessionOptions } from "./components/SessionDialog.tsx";
import { useConnection } from "./connection.tsx";
import { describeError, harnessLine } from "./format.ts";
import { navigate, sessionPath } from "./router.ts";

/**
 * The new-session dialog (sessions.md, Starting a session): What, Harness and
 * Runs on. Slice 1 runs a Method with Claude Code on this Host; Playbooks and
 * questions, other harnesses and other Hosts join later.
 */
export function NewSession({ dossier, onClose }: { dossier: DossierView; onClose: () => void }) {
  const connection = useConnection();
  const { loaded } = useSessionOptions(dossier.id);
  const [selected, setSelected] = useState(0);
  const [starting, setStarting] = useState(false);
  const [error, setError] = useState<string | undefined>();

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
    if (event.key === "ArrowDown") {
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

  return (
    <SessionDialog
      title="New Harness session"
      onClose={onClose}
      onKeyDown={onKeyDown}
      footnote="It asks you only about the research. Tools run without asking; your Thesis, Decisions and Methods are never written."
      onStart={() => void start()}
      canStart={canStart}
      button={
        <>
          {starting ? "Starting…" : "Start"} <span aria-hidden>↵</span>
        </>
      }
    >
      <CompanyField name={dossier.name} />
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
      <RunsOnFields options={options} />
      {error !== undefined && <p className="text-broken">Couldn’t start: {error}</p>}
    </SessionDialog>
  );
}
