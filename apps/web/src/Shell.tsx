import { useCallback, useState } from "react";
import { connectionLabel, connectionShortLabel, type ConnectionSnapshot } from "@capinaut/client-runtime";
import { Kbd } from "./components/Kbd.tsx";
import { useWatch } from "./connection.tsx";
import { Dossier } from "./Dossier.tsx";
import { paletteKey, usePaletteKey } from "./keys.ts";
import { Palette } from "./Palette.tsx";
import { dossierPath, navigate, parseRoute, usePathname, type Route } from "./router.ts";

/**
 * The compact shell: sidebar, breadcrumb top bar, main area. Slice 1 has
 * one place, Sessions, and Dossiers opened from the palette or the pinned
 * list; the other places arrive with their slices and aren't shown before.
 */
export function Shell({ snapshot }: { snapshot: ConnectionSnapshot }) {
  const route = parseRoute(usePathname());
  const [paletteOpen, setPaletteOpen] = useState(false);
  const openPalette = useCallback(() => setPaletteOpen(true), []);
  usePaletteKey(openPalette);

  return (
    <div className="flex h-full">
      <Sidebar snapshot={snapshot} route={route} onFind={openPalette} />
      <div className="flex min-w-0 flex-1 flex-col">
        <TopBar route={route} />
        {snapshot.status === "disconnected" && <DisconnectedBanner snapshot={snapshot} />}
        <main className="min-h-0 flex-1 overflow-auto">
          {route.name === "dossier" ? (
            <Dossier dossierId={route.dossierId} tab={route.tab} />
          ) : (
            <SessionsEmpty />
          )}
        </main>
      </div>
      {paletteOpen && <Palette onClose={() => setPaletteOpen(false)} />}
    </div>
  );
}

function Sidebar({ snapshot, route, onFind }: { snapshot: ConnectionSnapshot; route: Route; onFind: () => void }) {
  const sidebar = useWatch((c) => c.watchSidebar(), "sidebar").state.value;
  return (
    <nav className="flex w-56 shrink-0 flex-col border-r border-line bg-panel">
      <div className="px-4 pt-3 pb-2 text-[13px] font-semibold tracking-tight">Capinaut</div>
      <div className="px-2 pb-2">
        <button
          type="button"
          onClick={onFind}
          className="flex h-7 w-full items-center gap-2 rounded border border-line bg-bg px-2 text-muted hover:text-fg"
        >
          <span className="flex-1 text-left">Find a company…</span>
          <Kbd>{paletteKey}</Kbd>
        </button>
      </div>
      <ul className="px-2">
        <NavItem active={route.name === "sessions"} onClick={() => navigate("/")} icon={<SessionsIcon />}>
          Sessions
        </NavItem>
      </ul>
      {sidebar !== undefined && sidebar.pinned.length > 0 && (
        <>
          <div className="px-4 pt-4 pb-1 text-[11px] uppercase tracking-wide text-muted">Pinned</div>
          <ul className="px-2">
            {sidebar.pinned.map((pin) => (
              <NavItem
                key={pin.dossierId}
                active={route.name === "dossier" && route.dossierId === pin.dossierId}
                onClick={() => navigate(dossierPath(pin.dossierId))}
                icon={<span className="w-12 shrink-0 truncate font-mono text-[11.5px] text-muted">{pin.ticker ?? pin.dossierId}</span>}
              >
                {pin.name}
              </NavItem>
            ))}
          </ul>
        </>
      )}
      <div className="flex-1" />
      <Footer snapshot={snapshot} />
    </nav>
  );
}

function NavItem(props: { active: boolean; onClick: () => void; icon: React.ReactNode; children: React.ReactNode }) {
  return (
    <li>
      <a
        href="#"
        onClick={(event) => {
          event.preventDefault();
          props.onClick();
        }}
        aria-current={props.active ? "page" : undefined}
        className={`flex h-7 items-center gap-2 rounded px-2 ${props.active ? "bg-selected text-fg" : "text-fg hover:bg-selected"}`}
      >
        {props.icon}
        <span className="truncate">{props.children}</span>
      </a>
    </li>
  );
}

function TopBar({ route }: { route: Route }) {
  return (
    <header className="flex h-10 shrink-0 items-center gap-1.5 border-b border-line px-4 text-muted">
      {route.name === "dossier" ? (
        <DossierCrumbs dossierId={route.dossierId} tab={route.tab} />
      ) : (
        <span className="text-fg">Sessions</span>
      )}
    </header>
  );
}

function DossierCrumbs({ dossierId, tab }: { dossierId: string; tab: "evidence" | "sessions" }) {
  const name = useWatch((c) => c.watchDossier(dossierId), dossierId).state.value?.name ?? dossierId;
  return (
    <>
      <span>Dossiers</span>
      <span aria-hidden>/</span>
      <span className="truncate text-fg">{name}</span>
      {tab === "sessions" && (
        <>
          <span aria-hidden>/</span>
          <span className="text-fg">Sessions</span>
        </>
      )}
    </>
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
      <span>{connectionLabel(snapshot)}. Trying to reconnect; this page picks up where it left off.</span>
    </div>
  );
}

function SessionsEmpty() {
  return (
    <div className="mx-auto mt-24 max-w-md px-6">
      <h1 className="text-[15px] font-semibold">No sessions yet</h1>
      <p className="mt-2 text-muted">
        Find a company with <Kbd>{paletteKey}</Kbd>, open its Dossier, and run a Method. Its sessions show up here.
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
