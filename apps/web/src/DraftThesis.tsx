import { type KeyboardEvent, useState } from "react";
import { thesisDate } from "@capinaut/client-runtime";
import { ANALYST_NOTES } from "@capinaut/contracts";
import { CompanyField, Field, RunsOnFields, SessionDialog, useSessionOptions } from "./components/SessionDialog.tsx";
import { useConnection, useWatch } from "./connection.tsx";
import { describeError, harnessLine } from "./format.ts";
import { navigate, notePath, sessionPath } from "./router.ts";

const NO_EVIDENCE = "The agent drafts from your evidence notes, and there are none yet. Run a Method first.";

/** Opens the Draft a Thesis dialog; without evidence notes it's disabled, and says to run a Method first. */
export function DraftThesisButton({ dossier, hasEvidence }: { dossier: { readonly id: string; readonly name: string }; hasEvidence: boolean }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        disabled={!hasEvidence}
        title={hasEvidence ? undefined : NO_EVIDENCE}
        className="flex h-8 items-center rounded bg-fg px-3 font-medium text-bg hover:opacity-90 disabled:opacity-40"
      >
        Draft a Thesis
      </button>
      {!hasEvidence && <p className="mt-2 text-muted">{NO_EVIDENCE}</p>}
      {open && <DraftThesis dossier={dossier} onClose={() => setOpen(false)} />}
    </>
  );
}

/**
 * The Draft a Thesis dialog (docs/ui/slice-3.md#2-draft-a-thesis-with-the-agent):
 * the Mandate to draft against, the evidence notes the agent reads, and what
 * the analyst asks of this draft.
 */
function DraftThesis({ dossier, onClose }: { dossier: { readonly id: string; readonly name: string }; onClose: () => void }) {
  const connection = useConnection();
  const { loaded, reload } = useSessionOptions(dossier.id);
  const sessions = useWatch((c) => c.watchSessions(), "sessions").state.value?.sessions ?? [];
  const [picked, setPicked] = useState<string | undefined>();
  const [instructions, setInstructions] = useState("");
  const [starting, setStarting] = useState(false);
  const [error, setError] = useState<string | undefined>();

  const options = loaded.kind === "loaded" ? loaded.options : undefined;
  const mandates = options?.mandates ?? [];
  // Picked for the analyst only when it's clear which: the signed Thesis's or the Dossier's first, or the only one.
  const mandate = mandates.find((m) => m.path === picked) ?? mandates.find((m) => m.path === options?.mandate) ?? (mandates.length === 1 ? mandates[0] : undefined);
  const here = sessions.filter((s) => s.dossierId === dossier.id && (s.status === "running" || s.status === "queued"));
  const deepDive = here.find((s) => s.kind._tag === "Method");
  const drafting = here.find((s) => s.kind._tag === "ThesisDraft" && s.kind.mandate.path === mandate?.path);
  const evidence = options?.evidence ?? [];
  const ready = options !== undefined && harnessLine(options.harness, options.hostName).ready;
  const canStart = mandate !== undefined && ready && evidence.length > 0 && drafting === undefined && !starting;

  const start = async () => {
    if (!canStart) return;
    setStarting(true);
    setError(undefined);
    const asked = instructions.trim();
    const result = await connection.draftThesis({ dossierId: dossier.id, mandatePath: mandate.path, ...(asked === "" ? {} : { instructions: asked }) });
    setStarting(false);
    if (result.ok) {
      navigate(sessionPath(result.value.sessionId));
      onClose();
    } else {
      setError(describeError(result.error));
    }
  };
  const addExamples = async () => {
    const result = await connection.addExampleMandates();
    setError(result.ok ? undefined : describeError(result.error));
    if (result.ok) reload();
  };
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key !== "Enter" || !(event.metaKey || event.ctrlKey)) return;
    event.preventDefault();
    void start();
  };

  return (
    <SessionDialog
      title="Draft a Thesis"
      onClose={onClose}
      onKeyDown={onKeyDown}
      footnote="It ends in a proposal, with its questions in it. It writes only proposals and calcs; you sign."
      onStart={() => void start()}
      canStart={canStart}
      button={starting ? "Starting…" : "Draft a Thesis"}
    >
      <CompanyField name={dossier.name} />
      <Field label="Mandate · what it’s judged against">
        {loaded.kind === "loading" && <p className="text-muted">Reading your Mandates…</p>}
        {loaded.kind === "failed" && <p className="text-broken">{loaded.message}</p>}
        {options !== undefined && (
          <div className="rounded border border-line bg-bg">
            {mandates.length === 0 ? (
              <div className="px-3 py-2.5">
                <p>You have no Mandates yet. A Mandate says what kind of investor you are: your horizon, your hurdles and what rules a company out.</p>
                <p className="mt-1 text-muted">The Harness Pack has examples to start from: {options.exampleMandates.join(", ")}.</p>
                <button type="button" onClick={() => void addExamples()} className="mt-2 h-7 rounded border border-line bg-panel px-2.5 hover:bg-selected">
                  Add the examples
                </button>
              </div>
            ) : (
              <ul className="max-h-40 overflow-auto py-1" role="radiogroup" aria-label="Mandate">
                {mandates.map((m) => (
                  <li key={m.path}>
                    <label className={`flex cursor-pointer items-center gap-2.5 px-3 py-1.5 hover:bg-selected ${m === mandate ? "bg-selected" : ""}`}>
                      <input type="radio" name="mandate" checked={m === mandate} onChange={() => setPicked(m.path)} />
                      <span className="min-w-0 flex-1 truncate" title={m.path}>
                        {m.name}
                      </span>
                    </label>
                  </li>
                ))}
              </ul>
            )}
            <NewMandate onMade={onClose} onProblem={setError} />
          </div>
        )}
      </Field>
      <Field label="Evidence notes the agent reads">
        {options !== undefined && evidence.length === 0 && <p className="text-muted">{NO_EVIDENCE}</p>}
        {evidence.length > 0 && (
          <ul className="max-h-40 overflow-auto rounded border border-line bg-bg py-1">
            {evidence.map((note) => (
              <li key={note.path} className="flex items-baseline gap-3 px-3 py-1" title={note.path}>
                <span className="min-w-0 flex-1 truncate">{note.playbook ?? note.title}</span>
                <span className="shrink-0 text-[12px] text-muted">{thesisDate(note.date)}</span>
              </li>
            ))}
          </ul>
        )}
        {deepDive !== undefined && (
          <p role="status" className="mt-2 text-to-check">
            A deep dive is running on {dossier.name}: these notes may still change.
          </p>
        )}
      </Field>
      <Field label="Instructions · optional">
        <textarea
          value={instructions}
          onChange={(event) => setInstructions(event.target.value)}
          rows={3}
          aria-label="Instructions for this draft"
          placeholder="What to weigh, doubt or look at closely"
          className="w-full resize-y rounded border border-line bg-bg px-3 py-2 outline-none"
        />
      </Field>
      <RunsOnFields options={options} />
      {drafting !== undefined && <p className="text-to-check">The agent is already drafting a Thesis for this Mandate.</p>}
      {error !== undefined && <p className="text-broken">{error}</p>}
    </SessionDialog>
  );
}

/** New Mandate…: its name, then its file opens in the note editor. */
function NewMandate({ onMade, onProblem }: { onMade: () => void; onProblem: (problem: string | undefined) => void }) {
  const connection = useConnection();
  const [name, setName] = useState<string | undefined>();
  const [making, setMaking] = useState(false);
  const make = async () => {
    const wanted = name?.trim() ?? "";
    if (wanted === "" || making) return;
    setMaking(true);
    const result = await connection.createMandate(wanted);
    setMaking(false);
    onProblem(result.ok ? undefined : describeError(result.error));
    if (!result.ok) return;
    navigate(notePath(ANALYST_NOTES, result.value.path));
    onMade();
  };
  return (
    <div className="border-t border-line px-3 py-1.5">
      {name === undefined ? (
        <button type="button" onClick={() => setName("")} className="text-muted hover:text-fg">
          New Mandate…
        </button>
      ) : (
        <form
          className="flex gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            void make();
          }}
        >
          <input
            autoFocus
            value={name}
            maxLength={120}
            onChange={(event) => setName(event.target.value)}
            placeholder="What it’s called"
            aria-label="The new Mandate’s name"
            className="h-7 min-w-0 flex-1 rounded border border-line bg-panel px-2 outline-none"
          />
          <button type="submit" disabled={name.trim() === "" || making} className="h-7 rounded border border-line bg-panel px-2.5 hover:bg-selected disabled:opacity-40">
            Write it
          </button>
        </form>
      )}
    </div>
  );
}
