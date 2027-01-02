import { type KeyboardEvent, type ReactNode, useState } from "react";
import { thesisDate } from "@capinaut/client-runtime";
import { ANALYST_NOTES, type SessionOptions, type ThesisDraftSummary } from "@capinaut/contracts";
import { CompanyField, Field, type Loaded, RunsOnFields, SessionDialog, useSessionOptions } from "./components/SessionDialog.tsx";
import { useConnection, useWatch } from "./connection.tsx";
import { describeError, harnessLine } from "./format.ts";
import { navigate, notePath, sessionPath } from "./router.ts";

const NO_EVIDENCE = "The agent drafts from your evidence notes, and there are none yet. Run a Method first.";

/** Opens the Draft a Thesis dialog; without evidence notes it's disabled, and says to run a Method first. */
export function DraftThesisButton({ dossier, mandatePath, hasEvidence }: { dossier: { readonly id: string; readonly name: string }; mandatePath: string | undefined; hasEvidence: boolean }) {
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
      {open && <DraftThesis dossier={dossier} mandatePath={mandatePath} onClose={() => setOpen(false)} />}
    </>
  );
}

/** At the desk, or on the signed Thesis: asks for another proposal, from the evidence or building on the analyst's draft. */
export function NewDraftButton({ dossier, mandatePath, drafts, drafting, children = "Ask the agent for a new draft" }: {
  dossier: { readonly id: string; readonly name: string };
  mandatePath: string | undefined;
  drafts: ReadonlyArray<ThesisDraftSummary>;
  /** The agent is at it already. */
  drafting: boolean;
  children?: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        disabled={drafting}
        title={drafting ? "The agent is already drafting a Thesis for this Mandate." : undefined}
        className="flex h-6 items-center rounded border border-line bg-bg px-2 hover:bg-selected disabled:opacity-60"
      >
        {children}
      </button>
      {open && <DraftThesis dossier={dossier} mandatePath={mandatePath} drafts={drafts} onClose={() => setOpen(false)} />}
    </>
  );
}

/**
 * The Draft a Thesis dialog (docs/ui/slice-3.md#2-draft-a-thesis-with-the-agent):
 * the Mandate to draft against, the evidence notes the agent reads, and what
 * the analyst asks of this draft.
 */
function DraftThesis({ dossier, mandatePath, drafts = [], onClose }: {
  dossier: { readonly id: string; readonly name: string };
  /** The Mandate picked at first. */
  mandatePath?: string | undefined;
  /** The analyst's drafts: for the Mandate of one, they pick whether the agent reads it. */
  drafts?: ReadonlyArray<ThesisDraftSummary>;
  onClose: () => void;
}) {
  const connection = useConnection();
  const { loaded, reload } = useSessionOptions(dossier.id);
  const sessions = useWatch((c) => c.watchSessions(), "sessions").state.value?.sessions ?? [];
  const [picked, setPicked] = useState<string | undefined>(mandatePath);
  const [builds, setBuilds] = useState(false);
  const [instructions, setInstructions] = useState("");
  const [starting, setStarting] = useState(false);
  const [error, setError] = useState<string | undefined>();

  const options = loaded.kind === "loaded" ? loaded.options : undefined;
  const mandate = mandateFor(options, picked);
  const here = sessions.filter((s) => s.dossierId === dossier.id && (s.status === "running" || s.status === "queued"));
  const deepDive = here.find((s) => s.kind._tag === "Method");
  const drafting = here.find((s) => s.kind._tag === "ThesisDraft" && s.kind.mandate.path === mandate?.path);
  const evidence = options?.evidence ?? [];
  const own = drafts.find((d) => d.mandate !== undefined && d.mandate.path === mandate?.path);
  const ready = options !== undefined && harnessLine(options.harness, options.hostName).ready;
  const canStart = mandate !== undefined && ready && evidence.length > 0 && drafting === undefined && !starting;

  const start = async () => {
    if (!canStart) return;
    setStarting(true);
    setError(undefined);
    const asked = instructions.trim();
    const result = await connection.draftThesis({ dossierId: dossier.id, mandatePath: mandate.path, ...(asked === "" ? {} : { instructions: asked }), ...(own !== undefined && builds ? { buildOnDraft: true } : {}) });
    setStarting(false);
    if (result.ok) {
      navigate(sessionPath(result.value.sessionId));
      onClose();
    } else {
      setError(describeError(result.error));
    }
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
      footnote={
        own === undefined
          ? "It ends in a proposal, with its questions in it. It writes only proposals and calcs; you sign."
          : "It ends in a proposal. Once you’ve edited your draft, that comes beside it, for you to compare; if you’ve only answered questions, it takes its place. Your answers stay."
      }
      onStart={() => void start()}
      canStart={canStart}
      button={starting ? "Starting…" : "Draft a Thesis"}
    >
      <CompanyField name={dossier.name} />
      <Field label="Mandate · what it’s judged against">
        <Mandates loaded={loaded} picked={mandate?.path} onPick={setPicked} onExamples={reload} onMade={onClose} onProblem={setError} />
      </Field>
      {own !== undefined && (
        <Field label="You have a draft for this Mandate">
          <div className="rounded border border-line bg-bg py-1" role="radiogroup" aria-label="What the agent starts from">
            {STARTS.map(({ on, name, says }) => (
              <label key={name} className={`flex cursor-pointer items-baseline gap-2.5 px-3 py-1.5 hover:bg-selected ${on === builds ? "bg-selected" : ""}`}>
                <input type="radio" name="starts-from" checked={on === builds} onChange={() => setBuilds(on)} />
                <span>
                  {name} <span className="text-muted">· {says}</span>
                </span>
              </label>
            ))}
          </div>
        </Field>
      )}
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

const STARTS = [
  { on: false, name: "Start from the evidence", says: "a fresh view: the agent doesn’t see your draft" },
  { on: true, name: "Build on my draft", says: "the agent reads your draft and its answers, and works on from there" },
] as const;

/** The Mandates to pick one of, with the examples to start from and New Mandate…. */
function Mandates({
  loaded,
  picked,
  onPick,
  onExamples,
  onMade,
  onProblem,
  listed = [],
}: {
  loaded: Loaded;
  picked: string | undefined;
  onPick: (path: string) => void;
  /** The examples are in the research folder now. */
  onExamples: () => void;
  /** New Mandate… made one, and opens its file in place of the dialog. */
  onMade: (path: string) => void;
  onProblem: (problem: string | undefined) => void;
  /** The ones not to offer: the Dossier has them. */
  listed?: ReadonlyArray<string>;
}) {
  const connection = useConnection();
  const options = loaded.kind === "loaded" ? loaded.options : undefined;
  const mandates = options?.mandates ?? [];
  const offered = mandates.filter((m) => !listed.includes(m.path));
  const addExamples = async () => {
    const result = await connection.addExampleMandates();
    onProblem(result.ok ? undefined : describeError(result.error));
    if (result.ok) onExamples();
  };
  return (
    <>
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
              {offered.length === 0 && <li className="px-3 py-1.5 text-muted">This Dossier has each of your Mandates.</li>}
              {offered.map((m) => (
                <li key={m.path}>
                  <label className={`flex cursor-pointer items-center gap-2.5 px-3 py-1.5 hover:bg-selected ${m.path === picked ? "bg-selected" : ""}`}>
                    <input type="radio" name="mandate" checked={m.path === picked} onChange={() => onPick(m.path)} />
                    <span className="min-w-0 flex-1 truncate" title={m.path}>
                      {m.name}
                    </span>
                  </label>
                </li>
              ))}
            </ul>
          )}
          <NewMandate onMade={onMade} onProblem={onProblem} />
        </div>
      )}
    </>
  );
}

/** Opens the Write from blank dialog. */
export function WriteFromBlankButton({ dossier, mandatePath, quiet = false }: { dossier: { readonly id: string; readonly name: string }; mandatePath: string | undefined; quiet?: boolean }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className={quiet ? "flex h-6 items-center rounded border border-line bg-bg px-2 hover:bg-selected" : "flex h-8 items-center rounded border border-line bg-panel px-3 hover:bg-selected"}
      >
        Write from blank
      </button>
      {open && <WriteFromBlank dossier={dossier} mandatePath={mandatePath} onClose={() => setOpen(false)} />}
    </>
  );
}

/** Write from blank (docs/ui/slice-3.md#3-go-through-the-draft-at-the-desk): the analyst's own draft, for the Mandate they pick. */
function WriteFromBlank({ dossier, mandatePath, onClose }: { dossier: { readonly id: string; readonly name: string }; mandatePath: string | undefined; onClose: () => void }) {
  const connection = useConnection();
  const { loaded, reload } = useSessionOptions(dossier.id);
  const [picked, setPicked] = useState<string | undefined>(mandatePath);
  const [making, setMaking] = useState(false);
  const [error, setError] = useState<string | undefined>();
  const [existing, setExisting] = useState<string | undefined>();
  const options = loaded.kind === "loaded" ? loaded.options : undefined;
  const mandate = mandateFor(options, picked);
  const canStart = mandate !== undefined && !making;
  const openDraft = (path: string) => {
    navigate(notePath(dossier.id, path));
    onClose();
  };
  const start = async () => {
    if (!canStart) return;
    setMaking(true);
    setError(undefined);
    setExisting(undefined);
    const result = await connection.startThesisDraft(dossier.id, { _tag: "Blank", mandatePath: mandate.path });
    setMaking(false);
    if (result.ok) return openDraft(result.value.path);
    setError(describeError(result.error));
    if (result.error._tag === "ThesisDraftEditRefused") setExisting(result.error.draftPath);
  };
  return (
    <SessionDialog
      title="Write a Thesis from blank"
      onClose={onClose}
      onKeyDown={(event) => {
        if (event.key !== "Enter" || !(event.metaKey || event.ctrlKey)) return;
        event.preventDefault();
        void start();
      }}
      footnote="It’s your own draft, one for each Mandate. Nothing goes to the agent, and nothing is signed without you."
      onStart={() => void start()}
      canStart={canStart}
      button={making ? "Making it…" : "Write from blank"}
    >
      <CompanyField name={dossier.name} />
      <Field label="Mandate · what it’s judged against">
        <Mandates loaded={loaded} picked={mandate?.path} onPick={setPicked} onExamples={reload} onMade={onClose} onProblem={setError} />
      </Field>
      {error !== undefined && (
        <p className="text-broken">
          {error}{" "}
          {existing !== undefined && (
            <button type="button" onClick={() => openDraft(existing)} className="underline hover:text-fg">
              Open it
            </button>
          )}
        </p>
      )}
    </SessionDialog>
  );
}

/** Follows the company under another Mandate (docs/ui/slice-3.md#7-several-mandates): it goes last in the Dossier's list, and its Thesis page opens. */
export function AddMandate({ dossier, listed, onAdded, onClose }: {
  dossier: { readonly id: string; readonly name: string };
  listed: ReadonlyArray<string>;
  onAdded: (mandatePath: string) => void;
  onClose: () => void;
}) {
  const connection = useConnection();
  const { loaded, reload } = useSessionOptions(dossier.id);
  const [picked, setPicked] = useState<string | undefined>();
  const [adding, setAdding] = useState(false);
  const [error, setError] = useState<string | undefined>();
  const canStart = picked !== undefined && !adding;
  const add = async () => {
    if (!canStart) return;
    setAdding(true);
    setError(undefined);
    const result = await connection.addDossierMandate(dossier.id, picked);
    setAdding(false);
    if (!result.ok) return setError(describeError(result.error));
    onAdded(picked);
    onClose();
  };
  return (
    <SessionDialog
      title="Add a Mandate"
      onClose={onClose}
      onKeyDown={(event) => {
        if (event.key !== "Enter" || !(event.metaKey || event.ctrlKey)) return;
        event.preventDefault();
        void add();
      }}
      footnote="It’s written in the Dossier’s dossier.md. Each Mandate has a Thesis of its own, drafted and signed by itself."
      onStart={() => void add()}
      canStart={canStart}
      button={adding ? "Adding…" : "Add the Mandate"}
    >
      <CompanyField name={dossier.name} />
      <Field label="Mandate · what another Thesis is judged against">
        <Mandates
          loaded={loaded}
          picked={picked}
          listed={listed}
          onPick={setPicked}
          onExamples={reload}
          onMade={(path) => {
            void connection.addDossierMandate(dossier.id, path);
            onClose();
          }}
          onProblem={setError}
        />
      </Field>
      {error !== undefined && <p className="text-broken">{error}</p>}
    </SessionDialog>
  );
}

/** Picked for the analyst only when it's clear which: the signed Thesis's or the Dossier's first, or the only one. */
const mandateFor = (options: SessionOptions | undefined, picked: string | undefined) => {
  const mandates = options?.mandates ?? [];
  return mandates.find((m) => m.path === picked) ?? mandates.find((m) => m.path === options?.mandate) ?? (mandates.length === 1 ? mandates[0] : undefined);
};

/** New Mandate…: its name, then its file opens in the note editor. */
function NewMandate({ onMade, onProblem }: { onMade: (path: string) => void; onProblem: (problem: string | undefined) => void }) {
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
    onMade(result.value.path);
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
