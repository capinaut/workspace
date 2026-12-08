import { useSyncExternalStore } from "react";

/**
 * Every screen has its own URL, so browser Back works and a link opens on
 * another device. Routes in slice 1:
 *   /                          Sessions
 *   /dossiers/<id>             a Dossier, on Evidence
 *   /dossiers/<id>/sessions    a Dossier, on Sessions
 */
export type Route =
  | { readonly name: "sessions" }
  | { readonly name: "dossier"; readonly dossierId: string; readonly tab: "evidence" | "sessions" };

export const parseRoute = (pathname: string): Route => {
  const match = /^\/dossiers\/([^/]+)(?:\/(sessions))?\/?$/.exec(pathname);
  if (match) {
    return { name: "dossier", dossierId: decodeURIComponent(match[1]!), tab: match[2] === "sessions" ? "sessions" : "evidence" };
  }
  return { name: "sessions" };
};

export const dossierPath = (dossierId: string, tab: "evidence" | "sessions" = "evidence") =>
  `/dossiers/${encodeURIComponent(dossierId)}${tab === "sessions" ? "/sessions" : ""}`;

const listeners = new Set<() => void>();
const notify = () => {
  for (const listener of listeners) listener();
};
window.addEventListener("popstate", notify);

export const navigate = (path: string) => {
  if (path === window.location.pathname) return;
  history.pushState(null, "", path);
  notify();
};

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};

export const usePathname = () => useSyncExternalStore(subscribe, () => window.location.pathname);
