import { type ReactNode, useCallback, useState } from "react";
import { draftProblem } from "@capinaut/client-runtime";
import type { Desk } from "@capinaut/contracts";
import { Ask } from "./components/Ask.tsx";
import { useConnection } from "./connection.tsx";
import { describeError } from "./format.ts";
import { navigate, notePath } from "./router.ts";

// A new proposal of the agent's and the analyst's draft (docs/ui/slice-3.md#4-answer-the-agent-and-redraft): asking for
// one with the analyst's answers, and what to do with one that came beside an edited draft.

const BUTTON = "flex h-6 items-center rounded border border-line bg-bg px-2 hover:bg-selected disabled:opacity-60";
const count = (n: number) => (n === 1 ? "your answer" : `your ${n} answers`);

/** Compare's address: the proposal's, beside the draft for its Mandate. */
export const comparePath = (dossierId: string, proposal: string) => `${notePath(dossierId, proposal)}?compare`;
/** The same of a proposal, a draft or an earlier version, beside the signed version. */
export const compareSignedPath = (dossierId: string, path: string) => `${notePath(dossierId, path)}?compare=signed`;
export const comparesAt = (search: string): "draft" | "signed" | undefined => {
  const compare = new URLSearchParams(search).get("compare");
  return compare === null ? undefined : compare === "signed" ? "signed" : "draft";
};

/** Before the agent drafts again with the analyst's answers: what will happen with the draft. */
export function RedraftAsk({ dossierId, path, redraft, before, onClose }: { dossierId: string; path: string; redraft: NonNullable<Desk["redraft"]>; before: () => Promise<void>; onClose: () => void }) {
  const connection = useConnection();
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | undefined>();
  const start = async () => {
    setBusy(true);
    setProblem(undefined);
    await before();
    const asked = await connection.redraftThesis(dossierId, path);
    setBusy(false);
    if (asked.ok) onClose();
    else setProblem(describeError(asked.error));
  };
  return (
    <Ask label="Redraft with my answers" yes={busy ? "Asking…" : "Redraft"} busy={busy} problem={problem} onYes={() => void start()} onNo={onClose}>
      Have the agent draft again with {count(redraft.answers)}? It goes on in the same session.{" "}
      {redraft.edited ? "You’ve edited this draft, so the new proposal comes beside it: yours stays as it is." : "You’ve only answered questions, so the new draft takes this one’s place, with your answers in it."}
    </Ask>
  );
}

/** Asks why a proposal is dismissed, and dismisses it. */
export function DismissAsk({ dossierId, path, onDone, onClose }: { dossierId: string; path: string; onDone: () => void; onClose: () => void }) {
  const connection = useConnection();
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | undefined>();
  const dismiss = async () => {
    setBusy(true);
    setProblem(undefined);
    const why = reason.trim();
    const done = await connection.dismissProposal({ dossierId, path, ...(why === "" ? {} : { reason: why }) });
    setBusy(false);
    if (done.ok) onDone();
    else setProblem(draftProblem(done.error));
  };
  return (
    <Ask label="Dismiss the proposal" yes={busy ? "Dismissing…" : "Dismiss"} busy={busy} problem={problem} onYes={() => void dismiss()} onNo={onClose}>
      <label className="block">
        Close this proposal? It won’t be offered again; its file stays in the Dossier.
        <input
          value={reason}
          maxLength={4000}
          onChange={(e) => setReason(e.target.value)}
          onKeyDown={(e) => e.key === "Enter" && !e.nativeEvent.isComposing && void dismiss()}
          placeholder="Why, if you want to say"
          className="mt-2 h-8 w-full max-w-lg rounded border border-line bg-bg px-2.5 outline-none focus:border-accent"
        />
      </label>
    </Ask>
  );
}

/** A proposal beside the analyst's draft for its Mandate: what it is, and Compare, Replace my draft and Dismiss. */
export function BesideDraft({
  dossierId,
  proposal,
  draft,
  before,
  comparing = false,
  dismissed,
  children,
}: {
  dossierId: string;
  proposal: string;
  /** The draft's path. */
  draft: string;
  /** Sends what's typed in the draft first. */
  before?: () => Promise<void>;
  /** On Compare itself. */
  comparing?: boolean;
  /** Where the analyst goes once it's dismissed; stays here without. */
  dismissed?: string;
  children: ReactNode;
}) {
  const connection = useConnection();
  const [asking, setAsking] = useState<"replace" | "dismiss" | undefined>();
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | undefined>();
  const close = useCallback(() => {
    setAsking(undefined);
    setProblem(undefined);
  }, []);
  const replace = async () => {
    setBusy(true);
    setProblem(undefined);
    await before?.();
    const done = await connection.replaceThesisDraft(dossierId, proposal);
    setBusy(false);
    if (!done.ok) return setProblem(draftProblem(done.error));
    setAsking(undefined);
    // The proposal the draft was from is dealt with: its address has nothing to show.
    navigate(notePath(dossierId, done.value.path), { replace: true });
  };
  return (
    <>
      <div className="mb-4 flex flex-wrap items-center gap-x-4 gap-y-2 rounded border border-accent bg-accent-bg px-3 py-2">
        <p className="min-w-60 flex-1">{children}</p>
        <span className="flex gap-2 text-[12.5px]">
          {!comparing && (
            <button type="button" onClick={() => navigate(comparePath(dossierId, proposal))} className={`${BUTTON} font-medium`}>
              Compare
            </button>
          )}
          <button type="button" onClick={() => setAsking("replace")} disabled={asking !== undefined} className={BUTTON}>
            Replace my draft…
          </button>
          <button type="button" onClick={() => setAsking("dismiss")} disabled={asking !== undefined} className={BUTTON}>
            Dismiss…
          </button>
        </span>
      </div>
      {asking === "replace" && (
        <Ask label="Replace my draft" yes={busy ? "Replacing…" : "Replace my draft"} busy={busy} problem={problem} onYes={() => void replace()} onNo={close}>
          Put the agent’s proposal in the place of your draft? Your answers stay. Your other changes go, but the draft as it is now stays in its History, where you can restore it.
        </Ask>
      )}
      {asking === "dismiss" && (
        <DismissAsk
          dossierId={dossierId}
          path={proposal}
          onDone={() => {
            close();
            if (dismissed !== undefined) navigate(dismissed, { replace: true });
          }}
          onClose={close}
        />
      )}
    </>
  );
}
