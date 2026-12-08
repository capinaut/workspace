import { useCallback, useState } from "react";
import type { DossierView } from "@capinaut/contracts";
import { health } from "@capinaut/tokens";
import { Kbd } from "./components/Kbd.tsx";
import { useConnection, useWatch } from "./connection.tsx";
import { useKey } from "./keys.ts";
import { NewSession } from "./NewSession.tsx";
import { dossierPath, navigate } from "./router.ts";
import { SessionList } from "./SessionList.tsx";

/**
 * A Dossier in slice 1: the header, the key-facts strip, and the Evidence
 * and Sessions tabs. Thesis, Timeline and Model arrive with their slices.
 */
export function Dossier({ dossierId, tab }: { dossierId: string; tab: "evidence" | "sessions" }) {
  const { state, error } = useWatch((c) => c.watchDossier(dossierId), dossierId);
  const dossier = state.value;
  const [running, setRunning] = useState(false);
  const openRun = useCallback(() => setRunning(true), []);
  useKey("r", openRun, dossier !== undefined && !running);

  if (error !== undefined) {
    return (
      <div className="mx-auto mt-24 max-w-md px-6">
        <h1 className="text-[15px] font-semibold">No Dossier “{dossierId}” on this Host</h1>
        <p className="mt-2 text-muted">Find the company with the palette to open or create its Dossier.</p>
      </div>
    );
  }
  if (dossier === undefined) return <div className="px-6 py-5 text-muted">Opening {dossierId}…</div>;

  return (
    <div className="flex h-full flex-col">
      <Header dossier={dossier} onRun={openRun} />
      <KeyFacts dossier={dossier} />
      <nav className="flex shrink-0 gap-4 border-b border-line px-6" aria-label="Dossier">
        <Tab active={tab === "evidence"} onClick={() => navigate(dossierPath(dossier.id))}>
          Evidence
        </Tab>
        <Tab active={tab === "sessions"} onClick={() => navigate(dossierPath(dossier.id, "sessions"))}>
          Sessions
        </Tab>
      </nav>
      <div className="flex-1 overflow-auto px-6 py-6">
        {tab === "evidence" ? (
          <Empty title="No evidence notes yet">
            Run a Method on {dossier.name} (<Kbd>R</Kbd>) and each Playbook’s evidence note shows up here, with its citation health.
          </Empty>
        ) : (
          <DossierSessions dossierId={dossier.id} name={dossier.name} />
        )}
      </div>
      {running && <NewSession dossier={dossier} onClose={() => setRunning(false)} />}
    </div>
  );
}

function DossierSessions({ dossierId, name }: { dossierId: string; name: string }) {
  const list = useWatch((c) => c.watchSessions(), "sessions").state.value;
  const sessions = list?.sessions.filter((s) => s.dossierId === dossierId) ?? [];
  if (list === undefined) return null;
  if (sessions.length === 0) {
    return (
      <Empty title="No sessions for this company yet">
        Run a Method (<Kbd>R</Kbd>) and the Harness sessions run on {name} are listed here.
      </Empty>
    );
  }
  return <SessionList sessions={sessions} showCompany={false} />;
}

function Header({ dossier, onRun }: { dossier: DossierView; onRun: () => void }) {
  const connection = useConnection();
  const togglePin = useCallback(() => {
    void connection.setPinned(dossier.id, !dossier.pinned);
  }, [connection, dossier.id, dossier.pinned]);
  useKey("p", togglePin);
  const listing = dossier.primaryListing;
  return (
    <header className="flex shrink-0 items-start justify-between gap-4 px-6 pt-5 pb-3">
      <div className="min-w-0">
        <h1 className="truncate text-[20px] font-semibold tracking-tight">{dossier.name}</h1>
        <p className="mt-0.5 text-muted">
          {listing && <span className="font-mono text-fg">{listing.ticker}</span>}
          {[listing?.mic, dossier.sector, dossier.country].filter(Boolean).map((part) => (
            <span key={part}> · {part}</span>
          ))}
        </p>
      </div>
      <div className="flex shrink-0 gap-2">
        <button
          type="button"
          onClick={togglePin}
          aria-pressed={dossier.pinned}
          className="flex h-7 items-center gap-2 rounded border border-line bg-panel px-2.5 hover:bg-selected"
        >
          {dossier.pinned ? "Pinned" : "Pin"} <Kbd>P</Kbd>
        </button>
        <button
          type="button"
          onClick={onRun}
          className="flex h-7 items-center gap-2 rounded bg-fg px-2.5 font-medium text-bg hover:opacity-90"
        >
          Run a Method <kbd className="rounded border border-bg/30 px-1 font-mono text-[10.5px]">R</kbd>
        </button>
      </div>
    </header>
  );
}

function KeyFacts({ dossier }: { dossier: DossierView }) {
  const { price, citations } = dossier;
  return (
    <div className="mx-6 mb-3 flex shrink-0 flex-wrap gap-x-8 gap-y-2 rounded border border-line bg-panel px-4 py-2.5">
      <Fact label="Price">
        {price === null ? (
          <span className="text-muted">—</span>
        ) : (
          <>
            <span className="font-mono">{price.close}</span>
            {price.currency && <span className="text-muted"> {price.currency}</span>}
            <span className="ml-2 text-[11.5px] text-muted">
              close {price.date} · {price.provider}
            </span>
          </>
        )}
      </Fact>
      <Fact label="Citations">
        <span className="font-mono">
          {citations.verified} <span className="text-verified">{health.verified.symbol}</span> {citations.toCheck}{" "}
          <span className="text-to-check">{health.toCheck.symbol}</span> {citations.broken}{" "}
          <span className="text-broken">{health.broken.symbol}</span>
        </span>
      </Fact>
    </div>
  );
}

function Fact({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div>
      <div className="text-[11px] uppercase tracking-wide text-muted">{label}</div>
      <div className="mt-0.5">{children}</div>
    </div>
  );
}

function Tab({ active, onClick, children }: { active: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-current={active ? "page" : undefined}
      className={`-mb-px border-b-2 py-2 ${active ? "border-accent text-fg" : "border-transparent text-muted hover:text-fg"}`}
    >
      {children}
    </button>
  );
}

function Empty({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="max-w-md">
      <h2 className="text-[14px] font-semibold">{title}</h2>
      <p className="mt-1.5 text-muted">{children}</p>
    </div>
  );
}
