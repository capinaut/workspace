import { useCallback, useState } from "react";
import { convictionWord, fairValueUnit, thesisDate, verdictWord } from "@capinaut/client-runtime";
import type { DossierView, EvidenceGroup, FairValue, LiveThesisSummary, NoteSummary } from "@capinaut/contracts";
import { health } from "@capinaut/tokens";
import { YourNotes } from "./AnalystNotes.tsx";
import { Kbd } from "./components/Kbd.tsx";
import { NeedsALook } from "./components/NeedsALook.tsx";
import { useConnection, useWatch } from "./connection.tsx";
import { useKey } from "./keys.ts";
import { NewSession } from "./NewSession.tsx";
import { ChangedSince } from "./Review.tsx";
import { formatDay, harnessName } from "./format.ts";
import { dossierPath, followLink, navigate, notePath, type DossierTab } from "./router.ts";
import { SessionList } from "./SessionList.tsx";
import { ThesisTab } from "./ThesisTab.tsx";

/**
 * A Dossier: the header, the key-facts strip, and the Thesis, Evidence and
 * Sessions tabs. Timeline and Model arrive with their slices.
 */
export function Dossier({ dossierId, tab: chosen, proposal }: { dossierId: string; tab: DossierTab | undefined; proposal: string | undefined }) {
  const { state, error } = useWatch((c) => c.watchDossier(dossierId), dossierId);
  const dossier = state.value;
  // At the Dossier's own address, the tab it opened on stays: a Thesis signed or deleted meanwhile doesn't swap what's being read.
  const [openedOn, setOpenedOn] = useState<DossierTab | undefined>(undefined);
  if (chosen !== undefined && openedOn !== undefined) setOpenedOn(undefined);
  if (chosen === undefined && openedOn === undefined && dossier !== undefined) setOpenedOn(dossier.thesis !== undefined ? "thesis" : "evidence");
  const tab = chosen ?? openedOn;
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
        <Tab active={tab === "thesis"} onClick={() => navigate(dossierPath(dossier.id, "thesis"))}>
          Thesis
        </Tab>
        <Tab active={tab === "evidence"} onClick={() => navigate(dossierPath(dossier.id, "evidence"))}>
          Evidence
        </Tab>
        <Tab active={tab === "sessions"} onClick={() => navigate(dossierPath(dossier.id, "sessions"))}>
          Sessions
        </Tab>
      </nav>
      {tab === "thesis" ? (
        <div className="min-h-0 flex-1">
          <ThesisTab dossier={dossier} proposal={proposal} onRun={openRun} />
        </div>
      ) : (
        <div className="flex-1 overflow-auto px-6 py-6">
          {tab === "evidence" ? (
            <>
              {dossier.evidence.length === 0 ? (
                <Empty title="No evidence notes yet">
                  Run a Method on {dossier.name} (<Kbd>R</Kbd>) and each Playbook’s evidence note shows up here, with its citation health.
                </Empty>
              ) : (
                <Evidence dossierId={dossier.id} groups={dossier.evidence} />
              )}
              <YourNotes dossierId={dossier.id} name={dossier.name} notes={dossier.yourNotes} fieldNotes={dossier.fieldNotes} />
            </>
          ) : (
            <DossierSessions dossierId={dossier.id} name={dossier.name} />
          )}
        </div>
      )}
      {running && <NewSession dossier={dossier} onClose={() => setRunning(false)} />}
    </div>
  );
}

/** The latest evidence note per Playbook; earlier runs are one click away. */
function Evidence({ dossierId, groups }: { dossierId: string; groups: ReadonlyArray<EvidenceGroup> }) {
  const [open, setOpen] = useState<ReadonlySet<string>>(new Set());
  const toggle = (playbook: string) =>
    setOpen((current) => {
      const next = new Set(current);
      if (next.has(playbook)) next.delete(playbook);
      else next.add(playbook);
      return next;
    });
  return (
    <table className="w-full max-w-5xl border-collapse text-left">
      <thead>
        <tr className="border-b border-line text-[11px] uppercase tracking-wide text-muted">
          <th className="py-1.5 pr-4 font-medium">Playbook</th>
          <th className="py-1.5 pr-4 font-medium">Note</th>
          <th className="py-1.5 pr-4 font-medium">Status</th>
          <th className="py-1.5 pr-4 text-right font-medium">Citations</th>
          <th className="py-1.5 pr-4 font-medium">Needs a look</th>
          <th className="py-1.5 font-medium">Written</th>
        </tr>
      </thead>
      <tbody>
        {groups.map((group) => (
          <EvidenceRows
            key={group.playbook}
            dossierId={dossierId}
            group={group}
            open={open.has(group.playbook)}
            onToggle={() => toggle(group.playbook)}
          />
        ))}
      </tbody>
    </table>
  );
}

function EvidenceRows({ dossierId, group, open, onToggle }: { dossierId: string; group: EvidenceGroup; open: boolean; onToggle: () => void }) {
  return (
    <>
      <NoteRow dossierId={dossierId} note={group.latest} first={group.playbook}>
        {group.earlier.length > 0 && (
          <button type="button" onClick={onToggle} aria-expanded={open} className="ml-2 text-[11.5px] text-muted hover:text-fg">
            {open ? "hide" : `${group.earlier.length} earlier run${group.earlier.length === 1 ? "" : "s"}`}
          </button>
        )}
      </NoteRow>
      {open && group.earlier.map((note) => <NoteRow key={note.path} dossierId={dossierId} note={note} earlier />)}
    </>
  );
}

function NoteRow({
  dossierId,
  note,
  first,
  earlier = false,
  children,
}: {
  dossierId: string;
  note: NoteSummary;
  first?: string;
  earlier?: boolean;
  children?: React.ReactNode;
}) {
  const to = notePath(dossierId, note.path);
  const by = note.writtenBy;
  return (
    <tr className={`border-b border-line ${earlier ? "text-muted" : ""}`}>
      <td className="py-2 pr-4 align-top font-semibold">
        {first}
        {children}
      </td>
      <td className="max-w-80 py-2 pr-4 align-top">
        <a
          href={to}
          onClick={(event) => followLink(event, to)}
          className="block truncate hover:underline"
          title={note.path}
        >
          {note.title}
        </a>
      </td>
      <td className="py-2 pr-4 align-top">
        <span className="rounded border border-line px-1.5 py-px text-[11.5px]">{note.status}</span>
        {note.review?.changedSince && (
          <span className="mt-1 block text-[11.5px]">
            <ChangedSince dossierId={dossierId} note={note} />
          </span>
        )}
      </td>
      <td className="py-2 pr-4 text-right align-top font-mono">{note.citationCount}</td>
      <NeedsALook health={note.health} />
      <td className="py-2 align-top whitespace-nowrap text-muted">
        {formatDay(note.writtenAt)} · {by._tag === "Agent" ? harnessName(by.harness) : by._tag === "Analyst" ? "you" : "on disk"}
      </td>
    </tr>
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
        <div className="flex items-center gap-3">
          <h1 className="truncate text-[20px] font-semibold tracking-tight">{dossier.name}</h1>
          {dossier.thesis && <VerdictBadge dossierId={dossier.id} thesis={dossier.thesis} />}
        </div>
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
  const { price, citations, thesis } = dossier;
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
      {thesis?.verdict && (
        <Fact label="Verdict">
          {verdictWord(thesis.verdict)}
          {thesis.conviction && <span className="text-muted"> · {convictionWord(thesis.conviction)}</span>}
        </Fact>
      )}
      {thesis && <Fact label="Fair value">{thesis.fairValue ? <FairValueFact value={thesis.fairValue} /> : <span className="text-muted">—</span>}</Fact>}
      {thesis?.signedAt && <Fact label="Signed">{thesisDate(thesis.signedAt)}</Fact>}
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

function FairValueFact({ value }: { value: FairValue }) {
  const numbers = [value.low?.text, value.high?.text].filter((n) => n !== undefined).join("–");
  return numbers === "" ? (
    <span className="text-muted">—</span>
  ) : (
    <>
      <span className="font-mono">{numbers}</span> <span className="text-muted">{fairValueUnit(value)}</span>
    </>
  );
}

/** The signed Thesis's verdict under its Mandate; it opens the Thesis. */
function VerdictBadge({ dossierId, thesis }: { dossierId: string; thesis: LiveThesisSummary }) {
  const to = dossierPath(dossierId, "thesis");
  const next = thesis.waiting === undefined ? undefined : thesis.waiting === "draft" ? "your draft of the next version isn’t signed yet" : "the agent proposes a next version";
  return (
    <a
      href={to}
      onClick={(event) => followLink(event, to)}
      title={["Signed Thesis", thesis.version !== undefined ? `v${thesis.version}` : undefined, thesis.mandate?.path, next].filter(Boolean).join(" · ")}
      className="flex min-w-0 items-center gap-2 rounded-full border border-line bg-panel px-2.5 py-0.5 text-[12.5px] hover:bg-selected"
    >
      <span className="min-w-0 truncate">
        <span className="font-semibold">{thesis.verdict ? verdictWord(thesis.verdict) : "No verdict"}</span>
        {thesis.mandate && <span className="text-muted"> · {thesis.mandate.name}</span>}
      </span>
      {next && <span role="img" aria-label={next} className={`size-1.5 shrink-0 rounded-full ${thesis.waiting === "draft" ? "bg-analyst" : "bg-accent"}`} />}
    </a>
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
