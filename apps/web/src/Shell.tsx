import { connectionLabel, connectionShortLabel, type ConnectionSnapshot } from "@capinaut/client-runtime";
import { Kbd } from "./components/Kbd.tsx";

/**
 * The compact shell: sidebar, breadcrumb top bar, main area. Slice 1 starts
 * with one place, Sessions; the other places arrive with their slices and
 * aren't shown before then.
 */
export function Shell({ snapshot }: { snapshot: ConnectionSnapshot }) {
  return (
    <div className="flex h-full">
      <Sidebar snapshot={snapshot} />
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="flex h-10 shrink-0 items-center border-b border-line px-4 text-muted">
          <span className="text-fg">Sessions</span>
        </header>
        {snapshot.status === "disconnected" && <DisconnectedBanner snapshot={snapshot} />}
        <main className="flex-1 overflow-auto">
          <SessionsEmpty />
        </main>
      </div>
    </div>
  );
}

function Sidebar({ snapshot }: { snapshot: ConnectionSnapshot }) {
  return (
    <nav className="flex w-56 shrink-0 flex-col border-r border-line bg-panel">
      <div className="px-4 pt-3 pb-2 text-[13px] font-semibold tracking-tight">Capinaut</div>
      <ul className="px-2">
        <li>
          <a
            href="/"
            aria-current="page"
            className="flex h-7 items-center gap-2 rounded px-2 text-fg bg-selected"
          >
            <SessionsIcon />
            Sessions
          </a>
        </li>
      </ul>
      <div className="flex-1" />
      <Footer snapshot={snapshot} />
    </nav>
  );
}

function Footer({ snapshot }: { snapshot: ConnectionSnapshot }) {
  const host = snapshot.host;
  const details =
    host === undefined
      ? undefined
      : `${host.hostName} · engine ${host.engineVersion} · ${snapshot.hostStatus.value?.clients ?? 0} connected`;
  const dot = {
    connecting: "bg-muted",
    connected: "bg-accent",
    disconnected: "bg-to-check",
    refused: "bg-broken",
  }[snapshot.status];
  return (
    <div className="flex h-9 items-center gap-2 border-t border-line px-4 text-muted" title={details}>
      <span className={`size-2 shrink-0 rounded-full ${dot}`} aria-hidden />
      <span className="truncate" role="status">
        {connectionShortLabel(snapshot)}
      </span>
    </div>
  );
}

function DisconnectedBanner({ snapshot }: { snapshot: ConnectionSnapshot }) {
  return (
    <div role="alert" className="flex h-8 shrink-0 items-center gap-2 border-b border-line bg-panel-2 px-4">
      <span className="font-mono font-bold text-to-check" aria-hidden>
        !
      </span>
      <span>
        {connectionLabel(snapshot)}. Trying to reconnect; this page picks up where it left off.
      </span>
    </div>
  );
}

function SessionsEmpty() {
  return (
    <div className="mx-auto mt-24 max-w-md px-6">
      <h1 className="text-[15px] font-semibold">No sessions yet</h1>
      <p className="mt-2 text-muted">
        Find a company with <Kbd>⌘K</Kbd>, open its Dossier, and run a Method. Its sessions show up here.
      </p>
    </div>
  );
}

function SessionsIcon() {
  return (
    <svg viewBox="0 0 16 16" className="size-3.5 text-muted" fill="none" stroke="currentColor" strokeWidth="1.5">
      <rect x="2" y="3" width="12" height="10" rx="1.5" />
      <path d="M5 7l2 1.5L5 10M8.5 10H11" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}
