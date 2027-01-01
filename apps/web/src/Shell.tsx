import { useCallback, useEffect, useState } from "react";
import { connectionLabel, connectionShortLabel, type ConnectionSnapshot } from "@capinaut/client-runtime";
import { ANALYST_NOTES, isMandatePath, sessionName } from "@capinaut/contracts";
import { LibraryNotes } from "./AnalystNotes.tsx";
import { CaptureContext } from "./capture.ts";
import { Kbd } from "./components/Kbd.tsx";
import { useWatch } from "./connection.tsx";
import { Dossier } from "./Dossier.tsx";
import { type Captured, FieldNoteCapture } from "./FieldNoteCapture.tsx";
import { overlayOpen, paletteKey, useKey, usePaletteKey } from "./keys.ts";
import { NoteScreen } from "./Note.tsx";
import { Link } from "./NoteBanners.tsx";
import { Palette } from "./Palette.tsx";
import { dossierPath, libraryPath, navigate, notePath, parseRoute, usePathname, type DossierTab, type Route } from "./router.ts";
import { SessionScreen } from "./Session.tsx";
import { NeedsBadge, SessionList, sessionOpens } from "./SessionList.tsx";

/**
 * The compact shell: sidebar, breadcrumb top bar, main area. Slice 1 has
 * one place, Sessions, and Dossiers opened from the palette or the pinned
 * list; slice 2 adds the Library, with its Notes, and Field Note capture (`N`) over every screen.
 * The other places arrive with their slices and aren't shown before.
 */
export function Shell({ snapshot }: { snapshot: ConnectionSnapshot }) {
  const route = parseRoute(usePathname());
  const [paletteOpen, setPaletteOpen] = useState(false);
  const openPalette = useCallback(() => setPaletteOpen(true), []);
  // The Field Note overlay, and the Dossier it was opened in. It stays while the screen under it changes.
  const [capture, setCapture] = useState<{ readonly dossierId: string | undefined } | undefined>(undefined);
  const [captured, setCaptured] = useState<Captured | undefined>(undefined);
  const capturing = capture !== undefined;
  usePaletteKey(useCallback(() => !capturing && openPalette(), [capturing, openPalette]));
  const inDossier = (route.name === "dossier" || route.name === "note") && route.dossierId !== ANALYST_NOTES ? route.dossierId : undefined;
  const openCapture = useCallback(() => {
    setCaptured(undefined);
    setCapture({ dossierId: inDossier });
  }, [inDossier]);
  useKey("n", useCallback(() => !overlayOpen() && openCapture(), [openCapture]), !capturing);

  return (
    <CaptureContext value={openCapture}>
      <div className="flex h-full" inert={capturing}>
        <Sidebar snapshot={snapshot} route={route} onFind={openPalette} />
        <div className="flex min-w-0 flex-1 flex-col">
          <TopBar route={route} />
          {snapshot.status === "disconnected" && <DisconnectedBanner snapshot={snapshot} />}
          <main className="min-h-0 flex-1 overflow-auto">
            {route.name === "dossier" ? (
              <Dossier key={route.dossierId} dossierId={route.dossierId} tab={route.tab} proposal={route.proposal} />
            ) : route.name === "note" ? (
              <NoteScreen key={`${route.dossierId}/${route.path}`} dossierId={route.dossierId} path={route.path} />
            ) : route.name === "session" ? (
              <SessionScreen sessionId={route.sessionId} tab={route.tab} />
            ) : route.name === "library" ? (
              <LibraryNotes />
            ) : (
              <SessionsPlace />
            )}
          </main>
        </div>
        {paletteOpen && <Palette onClose={() => setPaletteOpen(false)} />}
      </div>
      {capture !== undefined && (
        <FieldNoteCapture
          dossierId={capture.dossierId}
          onClose={() => setCapture(undefined)}
          onSaved={(note) => {
            setCapture(undefined);
            setCaptured(note);
          }}
        />
      )}
      {captured !== undefined && <CapturedLine note={captured} onGone={() => setCaptured(undefined)} />}
    </CaptureContext>
  );
}

/** Says for a moment where the Field Note went. */
function CapturedLine({ note, onGone }: { note: Captured; onGone: () => void }) {
  useEffect(() => {
    const timer = setTimeout(onGone, 8000);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [note]);
  return (
    <div role="status" onClick={onGone} className="fixed right-4 bottom-4 z-30 rounded border border-line bg-panel px-3 py-2 text-[12.5px] shadow-lg">
      {note.private ? "Private Field Note" : "Field Note"} saved in {note.company}’s Dossier. <Link to={notePath(note.dossierId, note.path)}>Open it</Link>
    </div>
  );
}

function Sidebar({ snapshot, route, onFind }: { snapshot: ConnectionSnapshot; route: Route; onFind: () => void }) {
  const sidebar = useWatch((c) => c.watchSidebar(), "sidebar").state.value;
  const list = useWatch((c) => c.watchSessions(), "sessions").state.value;
  const needsYou = list?.sessions.reduce((sum, s) => sum + s.needsYou, 0) ?? 0;
  // The live list: what's running, waiting or stopped by a limit.
  const active = list?.sessions.filter((s) => s.status === "running" || s.status === "queued" || s.status === "limit") ?? [];
  return (
    <nav className="flex w-56 shrink-0 flex-col border-r border-line bg-panel">
      <div className="px-4 pt-3 pb-2 text-[13px] font-semibold tracking-tight">Capinaut</div>
      <div className="px-2 pb-2">
        <button
          type="button"
          onClick={onFind}
          className="flex h-7 w-full items-center gap-2 rounded border border-line bg-bg px-2 text-muted hover:text-fg"
        >
          <span className="flex-1 text-left">Find…</span>
          <Kbd>{paletteKey}</Kbd>
        </button>
      </div>
      <ul className="px-2">
        <NavItem
          active={route.name === "sessions"}
          onClick={() => navigate("/")}
          icon={<SessionsIcon />}
          badge={needsYou > 0 ? <NeedsBadge count={needsYou} /> : undefined}
        >
          Sessions
        </NavItem>
        <NavItem
          active={route.name === "library" || (route.name === "note" && route.dossierId === ANALYST_NOTES && !isMandatePath(route.path))}
          onClick={() => navigate(libraryPath)}
          icon={<LibraryIcon />}
        >
          Library
        </NavItem>
      </ul>
      {sidebar !== undefined && sidebar.pinned.length > 0 && (
        <>
          <div className="px-4 pt-4 pb-1 text-[11px] uppercase tracking-wide text-muted">Pinned</div>
          <ul className="px-2">
            {sidebar.pinned.map((pin) => (
              <NavItem
                key={pin.dossierId}
                active={(route.name === "dossier" || route.name === "note") && route.dossierId === pin.dossierId}
                onClick={() => navigate(dossierPath(pin.dossierId))}
                icon={<span className="w-12 shrink-0 truncate font-mono text-[11.5px] text-muted">{pin.ticker ?? pin.dossierId}</span>}
              >
                {pin.name}
              </NavItem>
            ))}
          </ul>
        </>
      )}
      {list !== undefined && active.length > 0 && (
        <>
          <div className="px-4 pt-4 pb-1 text-[11px] uppercase tracking-wide text-muted">
            Sessions · {list.slots.used} of {list.slots.cap} slots
          </div>
          <ul className="px-2">
            {active.map((s) => (
              <NavItem
                key={s.id}
                active={route.name === "session" && route.sessionId === s.id}
                onClick={() => navigate(sessionOpens(s))}
                icon={<span className="w-12 shrink-0 truncate font-mono text-[11.5px] text-muted">{s.ticker ?? s.dossierId}</span>}
                badge={
                  s.needsYou > 0 ? (
                    <NeedsBadge count={s.needsYou} />
                  ) : s.status !== "running" ? (
                    <span className="shrink-0 text-[11px] text-muted">{s.status === "queued" ? "queued" : "limit"}</span>
                  ) : s.kind._tag !== "Method" ? undefined : (
                    <span className="shrink-0 text-[11px] text-muted">
                      {s.playbooksDone}/{s.playbooksTotal}
                    </span>
                  )
                }
              >
                {sessionName(s.kind)}
              </NavItem>
            ))}
          </ul>
          {list.queuePaused && <p className="px-4 pt-1 text-[11.5px] text-to-check">Queue paused by a usage limit</p>}
        </>
      )}
      <div className="flex-1" />
      <Footer snapshot={snapshot} />
    </nav>
  );
}

function NavItem(props: {
  active: boolean;
  onClick: () => void;
  icon: React.ReactNode;
  badge?: React.ReactNode;
  children: React.ReactNode;
}) {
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
        <span className="flex-1 truncate">{props.children}</span>
        {props.badge}
      </a>
    </li>
  );
}

function TopBar({ route }: { route: Route }) {
  return (
    <header className="flex h-10 shrink-0 items-center gap-1.5 border-b border-line px-4 text-muted">
      {route.name === "dossier" ? (
        <DossierCrumbs dossierId={route.dossierId} tab={route.tab} />
      ) : route.name === "library" ? (
        <>
          <span>Library</span>
          <span aria-hidden>/</span>
          <span className="text-fg">Notes</span>
        </>
      ) : route.name === "note" && route.dossierId === ANALYST_NOTES ? (
        <AnalystNoteCrumbs path={route.path} />
      ) : route.name === "note" ? (
        <NoteCrumbs dossierId={route.dossierId} path={route.path} />
      ) : route.name === "session" ? (
        <SessionCrumbs sessionId={route.sessionId} />
      ) : (
        <span className="text-fg">Sessions</span>
      )}
    </header>
  );
}

function DossierCrumbs({ dossierId, tab }: { dossierId: string; tab: DossierTab | undefined }) {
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

function NoteCrumbs({ dossierId, path }: { dossierId: string; path: string }) {
  const name = useWatch((c) => c.watchDossier(dossierId), dossierId).state.value?.name ?? dossierId;
  const title = useWatch((c) => c.watchNote(dossierId, path), `note/${dossierId}/${path}`).state.value?.title ?? "…";
  const link = (to: string, text: string) => (
    <a
      href={to}
      onClick={(event) => {
        event.preventDefault();
        navigate(to);
      }}
      className="truncate hover:text-fg"
    >
      {text}
    </a>
  );
  return (
    <>
      {link(dossierPath(dossierId), name)}
      <span aria-hidden>/</span>
      {link(dossierPath(dossierId, "evidence"), "Evidence")}
      <span aria-hidden>/</span>
      <span className="truncate text-fg" title={notePath(dossierId, path)}>
        {title}
      </span>
    </>
  );
}

function AnalystNoteCrumbs({ path }: { path: string }) {
  const title = useWatch((c) => c.watchNote(ANALYST_NOTES, path), `note/${ANALYST_NOTES}/${path}`).state.value?.title ?? "…";
  const library = (text: string) => (
    <a
      href={libraryPath}
      onClick={(event) => {
        event.preventDefault();
        navigate(libraryPath);
      }}
      className="hover:text-fg"
    >
      {text}
    </a>
  );
  if (isMandatePath(path)) {
    return (
      <>
        <span>Mandates</span>
        <span aria-hidden>/</span>
        <span className="truncate text-fg" title={path}>
          {title}
        </span>
      </>
    );
  }
  return (
    <>
      {library("Library")}
      <span aria-hidden>/</span>
      {library("Notes")}
      <span aria-hidden>/</span>
      <span className="truncate text-fg" title={path}>
        {title}
      </span>
    </>
  );
}

function SessionCrumbs({ sessionId }: { sessionId: string }) {
  const session = useWatch((c) => c.watchSession(sessionId), `session/${sessionId}`).state.value;
  return (
    <>
      <a
        href="/"
        onClick={(event) => {
          event.preventDefault();
          navigate("/");
        }}
        className="hover:text-fg"
      >
        Sessions
      </a>
      <span aria-hidden>/</span>
      <span className="truncate text-fg">{session ? `${session.dossierName} · ${sessionName(session.kind)}` : "…"}</span>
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

function SessionsPlace() {
  const list = useWatch((c) => c.watchSessions(), "sessions").state.value;
  if (list === undefined) return null;
  if (list.sessions.length === 0) return <SessionsEmpty />;
  return (
    <div className="px-6 py-5">
      <div className="mb-3 flex items-baseline justify-between">
        <h1 className="text-[15px] font-semibold">Sessions</h1>
        <span className="text-muted">
          {list.slots.used} of {list.slots.cap} slots in use{list.slots.queued > 0 ? ` · ${list.slots.queued} queued` : ""}
          {list.queuePaused ? " · queue paused by a usage limit" : ""}
        </span>
      </div>
      <SessionList sessions={list.sessions} />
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

function LibraryIcon() {
  return (
    <svg viewBox="0 0 16 16" className="size-3.5 text-muted" fill="none" stroke="currentColor" strokeWidth="1.5">
      <path d="M3 3v10M6.5 3v10M9.5 3.5l3 9.5" strokeLinecap="round" />
    </svg>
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
