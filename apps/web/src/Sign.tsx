import { type ReactNode, useEffect, useState, useSyncExternalStore } from "react";
import { type MarkInText, signAccepts, signButton, signProblems, signProblemWord, signRefusal, signSummary, signWarning } from "@capinaut/client-runtime";
import type { ThesisDocument } from "@capinaut/contracts";
import { Kbd } from "./components/Kbd.tsx";
import { Field, SessionDialog } from "./components/SessionDialog.tsx";
import { useConnection } from "./connection.tsx";
import { isMac, overlayOpen } from "./keys.ts";
import { navigate, notePath } from "./router.ts";

// Sign (docs/ui/slice-3.md#5-sign): the dialog, its key, and what a signed Thesis changed since says.

const SIGN_KEY = isMac ? "⌘⏎" : "Ctrl ⏎";
const isSignKey = (event: { readonly key: string; readonly metaKey: boolean; readonly ctrlKey: boolean; readonly repeat: boolean }) =>
  event.key === "Enter" && (event.metaKey || event.ctrlKey) && !event.repeat;

/** ⌘⏎ opens the dialog from anywhere on the page, but where an editor has its own. */
export const useSignKey = (open: () => void, enabled: boolean) => {
  useEffect(() => {
    if (!enabled) return;
    const onKey = (event: KeyboardEvent) => {
      if (!isSignKey(event) || event.defaultPrevented || overlayOpen()) return;
      event.preventDefault();
      open();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, enabled]);
};

export function SignButton({ version, disabled, onOpen, className = "" }: { version: number; disabled: boolean; onOpen: () => void; className?: string }) {
  return (
    <button
      type="button"
      onMouseDown={(event) => event.preventDefault()}
      onClick={onOpen}
      disabled={disabled}
      className={`flex items-center justify-center gap-2 rounded bg-fg px-2.5 font-medium text-bg hover:opacity-90 disabled:opacity-40 ${className}`}
    >
      Sign v{version}… <span className="opacity-60">{SIGN_KEY}</span>
    </button>
  );
}

const useConnected = () => {
  const connection = useConnection();
  return useSyncExternalStore(connection.subscribe, connection.getSnapshot).status === "connected";
};

/**
 * What will be signed, what keeps it from being, and the problem citations to confirm, as they are now: it changes with
 * the draft. `unsaved`: something typed isn't in the file yet, or the Host refused it.
 */
export function SignDialog({
  document,
  order,
  unsaved,
  onFix,
  onShow,
  onClose,
}: {
  document: ThesisDocument;
  order: ReadonlyArray<MarkInText>;
  unsaved?: "saving" | "refused" | undefined;
  onFix: (mark: MarkInText) => void;
  /** Goes to the desk's item with this key. */
  onShow?: (key: string) => void;
  onClose: () => void;
}) {
  const connection = useConnection();
  const connected = useConnected();
  const { dossierId, path, thesis, sign: check } = document;
  const [typed, setTyped] = useState<string | undefined>();
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | undefined>();
  if (check === undefined) return null;
  const signer = typed ?? check.signer.name;
  const problems = signProblems(document, check, order);
  const { verdict, fairValue } = signSummary(thesis);
  const accepts = signAccepts(thesis, check);
  const stops = check.missing.length > 0 || check.otherMandate !== undefined;
  const canSign = connected && !busy && !stops && !check.checking && unsaved === undefined && signer.trim() !== "";
  const sign = async () => {
    if (!canSign) return;
    setBusy(true);
    setProblem(undefined);
    const done = await connection.signThesis({ dossierId, path, seen: check.seen, withProblems: problems.length, ...(check.signer.set ? {} : { signer: signer.trim() }) });
    setBusy(false);
    if (!done.ok) return setProblem(signRefusal(done.error));
    onClose();
    navigate(notePath(dossierId, done.value.path), { replace: true });
  };
  const alert = problem ?? (!connected ? "The Host isn’t connected." : unsaved === "refused" ? "Something you typed wasn’t saved. Close this to see it." : undefined);
  return (
    <SessionDialog
      title="Sign the Thesis"
      onClose={onClose}
      // A confirmation isn't given by a key that also means "go on".
      onKeyDown={(event) => {
        if (!isSignKey(event)) return;
        event.preventDefault();
        if (problems.length === 0) void sign();
      }}
      footnote={`${check.version > 1 ? `v${check.version - 1} is kept in the Dossier’s history folder. ` : ""}Once it’s signed, it changes only by signing again.`}
      button={
        <>
          {busy ? "Signing…" : check.checking && !stops ? "Checking citations…" : signButton(check)}
          {problems.length === 0 && !busy && canSign && <span className="opacity-60">{SIGN_KEY}</span>}
        </>
      }
      onStart={() => void sign()}
      canStart={canSign}
    >
      <dl className="grid grid-cols-[6.5rem_1fr] gap-y-1.5">
        <Line name="Mandate">{thesis.mandate?.name ?? "None"}</Line>
        <Line name="Version">
          v{check.version}
          {check.version > 1 && <span className="text-muted"> · replaces v{check.version - 1}</span>}
        </Line>
        <Line name="Verdict">
          <b className="font-semibold">{verdict}</b>
        </Line>
        <Line name="Fair value">{fairValue}</Line>
        {check.signer.set && <Line name="Signed by">{check.signer.name}</Line>}
      </dl>
      {check.otherMandate !== undefined && (
        <Box tone="to-check" title="Its file is taken">
          It would be signed as {check.file}, which is a Thesis for {check.otherMandate.name}. Rename that file, or its Mandate’s, first.
        </Box>
      )}
      {check.missing.length > 0 && (
        <Box tone="to-check" title="It isn’t complete yet">
          <ul className="mt-1 space-y-0.5">
            {check.missing.map(({ message, key }, i) => (
              <li key={i}>
                {message}{" "}
                {key !== undefined && onShow && <TextButton onClick={() => onShow(key)}>Open it</TextButton>}
              </li>
            ))}
          </ul>
        </Box>
      )}
      {check.checking && (
        <p role="status" className="text-muted">
          Checking its citations. You can sign once that’s done.
        </p>
      )}
      {problems.length > 0 && (
        <section aria-label="Problem citations">
          <h3 className="mb-1.5 font-semibold text-broken">{problems.length === 1 ? "1 citation has a problem" : `${problems.length} citations have a problem`}</h3>
          <p className="mb-2 text-muted">You can sign with {problems.length === 1 ? "it" : "them"}. The signed version will say so.</p>
          <ul className="divide-y divide-line rounded border border-line bg-bg">
            {problems.map(({ problem: p, claim, mark }) => (
              <li key={`${p.citationId} ${p.at}`} className="flex items-start gap-3 px-3 py-2">
                <div className="min-w-0 flex-1">
                  <p className="line-clamp-3 break-words">{claim}</p>
                  <p className="mt-0.5 line-clamp-3 break-words text-[12px] text-muted">
                    <span className={p.state === "broken" ? "text-broken" : "text-to-check"}>{signProblemWord(p.state)}</span>
                    {p.detail && ` · ${p.detail}`}
                  </p>
                </div>
                {mark && <TextButton onClick={() => onFix(mark)}>{onShow ? "Fix" : "Open"}</TextButton>}
              </li>
            ))}
          </ul>
        </section>
      )}
      {check.warnings.length > 0 && (
        <Box tone="to-check" title="Look at this first">
          <ul className="mt-1 space-y-0.5">
            {check.warnings.map((warning, i) => (
              <li key={i}>{signWarning(warning, check.file)}</li>
            ))}
          </ul>
        </Box>
      )}
      {accepts.length > 0 && (
        <section aria-label="What signing accepts">
          <h3 className="mb-1 text-muted">Signing also accepts</h3>
          <ul className="list-disc space-y-0.5 pl-5">
            {accepts.map((line) => (
              <li key={line}>{line}</li>
            ))}
          </ul>
        </section>
      )}
      {!check.signer.set && !stops && (
        <Field label="Signed by">
          <input
            value={signer}
            maxLength={200}
            onChange={(e) => setTyped(e.target.value)}
            aria-label="Signed by"
            className="h-9 w-full rounded border border-line bg-bg px-3 outline-none focus:border-accent"
          />
          <p className="mt-1 text-[12px] text-muted">Your name or a handle. It’s kept in capinaut.yaml, so you’re asked once.</p>
        </Field>
      )}
      {alert && (
        <p role="alert" className="text-broken">
          {alert}
        </p>
      )}
    </SessionDialog>
  );
}

function Line({ name, children }: { name: string; children: ReactNode }) {
  return (
    <>
      <dt className="text-muted">{name}</dt>
      <dd className="min-w-0 break-words">{children}</dd>
    </>
  );
}

function Box({ tone, title, children }: { tone: string; title: string; children: ReactNode }) {
  return (
    <div className="viewer-banner rounded border px-3 py-2" data-tone={tone}>
      <p className="font-semibold">{title}</p>
      {children}
    </div>
  );
}

const TextButton = ({ onClick, children }: { onClick: () => void; children: ReactNode }) => (
  <button type="button" onClick={onClick} className="shrink-0 underline decoration-line underline-offset-2 hover:decoration-fg">
    {children}
  </button>
);

/** On a signed Thesis whose file was changed outside Sign: what it was signed as comes back, or this is signed next. */
export function ChangedBanner({ document, onSign }: { document: ThesisDocument; onSign: () => void }) {
  const connection = useConnection();
  const connected = useConnected();
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | undefined>();
  const changed = document.changedSinceSigning;
  useEffect(() => setProblem(undefined), [changed?.version]);
  if (changed === undefined) return null;
  const restore = async () => {
    setBusy(true);
    setProblem(undefined);
    const done = await connection.restoreSignedThesis(document.dossierId, document.path);
    setBusy(false);
    if (!done.ok) setProblem(signRefusal(done.error));
  };
  const button = "flex h-6 shrink-0 items-center rounded border border-line bg-bg px-2 text-fg hover:bg-selected disabled:opacity-60";
  return (
    <div role="alert" className="viewer-banner mb-5 flex flex-wrap items-center gap-x-4 gap-y-2 rounded border px-3 py-2 text-[12.5px]" data-tone="to-check">
      <p className="min-w-60 flex-1 font-medium">{document.path} was changed after v{changed.version} was signed. What’s below isn’t signed.</p>
      {problem && <span className="text-broken">{problem}</span>}
      <span className="flex gap-2">
        {document.sign && (
          <button type="button" onClick={onSign} disabled={!connected || busy} className={button}>
            Sign as v{document.sign.version}…
          </button>
        )}
        <button type="button" onClick={() => void restore()} disabled={!connected || busy} className={button}>
          {busy ? "Restoring…" : `Restore v${changed.version}`}
        </button>
      </span>
    </div>
  );
}
