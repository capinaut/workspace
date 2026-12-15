import { useSyncExternalStore } from "react";

/**
 * Every screen has its own URL, so browser Back works and a link opens on
 * another device. Routes in slice 1:
 *   /                          Sessions
 *   /dossiers/<id>             a Dossier, on Evidence
 *   /dossiers/<id>/sessions    a Dossier, on Sessions
 *   /dossiers/<id>/notes/<f>   a note in the reading view; `?c=s3` opens a citation in the viewer,
 *                              `?history` its History, `?history&v=<id>` a past version (also calcs/<f>)
 *   /sessions/<id>             a Harness session, on Results
 *   /sessions/<id>/transcript  a Harness session, on Transcript
 */
export type Route =
  | { readonly name: "sessions" }
  | { readonly name: "dossier"; readonly dossierId: string; readonly tab: "evidence" | "sessions" }
  /** `path` is the note's path in the Dossier's folder, e.g. `notes/2026-12-08-valuation.md`. */
  | { readonly name: "note"; readonly dossierId: string; readonly path: string }
  | { readonly name: "session"; readonly sessionId: string; readonly tab: "results" | "transcript" };

export const parseRoute = (pathname: string): Route => {
  const session = /^\/sessions\/([^/]+)(?:\/(transcript))?\/?$/.exec(pathname);
  if (session) {
    return { name: "session", sessionId: decodeURIComponent(session[1]!), tab: session[2] === "transcript" ? "transcript" : "results" };
  }
  const note = /^\/dossiers\/([^/]+)\/(notes|calcs)\/([^/]+)$/.exec(pathname);
  if (note) {
    return { name: "note", dossierId: decodeURIComponent(note[1]!), path: `${note[2]}/${decodeURIComponent(note[3]!)}` };
  }
  const match = /^\/dossiers\/([^/]+)(?:\/(sessions))?\/?$/.exec(pathname);
  if (match) {
    return { name: "dossier", dossierId: decodeURIComponent(match[1]!), tab: match[2] === "sessions" ? "sessions" : "evidence" };
  }
  return { name: "sessions" };
};

export const dossierPath = (dossierId: string, tab: "evidence" | "sessions" = "evidence") =>
  `/dossiers/${encodeURIComponent(dossierId)}${tab === "sessions" ? "/sessions" : ""}`;

export const notePath = (dossierId: string, path: string) => {
  const [folder, ...rest] = path.split("/");
  return `/dossiers/${encodeURIComponent(dossierId)}/${folder}/${encodeURIComponent(rest.join("/"))}`;
};

export const sessionPath = (sessionId: string, tab: "results" | "transcript" = "results") =>
  `/sessions/${encodeURIComponent(sessionId)}${tab === "transcript" ? "/transcript" : ""}`;

const listeners = new Set<() => void>();
const notify = () => {
  for (const listener of listeners) listener();
};
window.addEventListener("popstate", notify);

/** `path` may carry a query string, e.g. a note with a citation open. */
export const navigate = (path: string) => {
  if (path === window.location.pathname + window.location.search) return;
  history.pushState(null, "", path);
  notify();
};

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};

export const usePathname = () => useSyncExternalStore(subscribe, () => window.location.pathname);
export const useSearch = () => useSyncExternalStore(subscribe, () => window.location.search);
