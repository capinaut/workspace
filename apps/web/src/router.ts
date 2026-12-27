import { useSyncExternalStore } from "react";
import { ANALYST_NOTES, placeOf } from "@capinaut/contracts";
import { sideQuestionQuery } from "@capinaut/client-runtime";

/**
 * Every screen has its own URL, so browser Back works and a link opens on
 * another device. Routes in slice 1:
 *   /                          Sessions
 *   /dossiers/<id>             a Dossier, on Evidence
 *   /dossiers/<id>/sessions    a Dossier, on Sessions
 *   /dossiers/<id>/notes/<f>   a note in the reading view; `?c=s3` opens a citation in the viewer (`&sel=120-348`
 *                              when Navigate to source opened it from a selection),
 *                              `?find=120-348` candidate sources for a selection, `?ask=120-348` a Side question
 *                              about it, `?side=<session>` once asked, `?history` its History, `?history&v=<id>` a past version (also calcs/<f>,
 *                              and field-notes/<f>, the same address whether the Field Note is private or not)
 *   /library                   the Library, on Notes (its first page)
 *   /notes/<f>                 an Analyst note, with the same queries as a Dossier's note
 *   /sessions/<id>             a Harness session, on Results
 *   /sessions/<id>/transcript  a Harness session, on Transcript
 */
export type Route =
  | { readonly name: "sessions" }
  | { readonly name: "dossier"; readonly dossierId: string; readonly tab: "evidence" | "sessions" }
  /** `path` is the note's path in the Dossier's folder, e.g. `notes/2026-12-08-valuation.md`; an Analyst note's `dossierId` is `ANALYST_NOTES`. */
  | { readonly name: "note"; readonly dossierId: string; readonly path: string }
  | { readonly name: "library" }
  | { readonly name: "session"; readonly sessionId: string; readonly tab: "results" | "transcript" };

export const parseRoute = (pathname: string): Route => {
  const session = /^\/sessions\/([^/]+)(?:\/(transcript))?\/?$/.exec(pathname);
  if (session) {
    return { name: "session", sessionId: decodeURIComponent(session[1]!), tab: session[2] === "transcript" ? "transcript" : "results" };
  }
  const note = /^\/dossiers\/([^/]+)\/(notes|field-notes|calcs)\/([^/]+)$/.exec(pathname);
  if (note) {
    return { name: "note", dossierId: decodeURIComponent(note[1]!), path: `${note[2]}/${decodeURIComponent(note[3]!)}` };
  }
  const own = /^\/notes\/([^/]+)$/.exec(pathname);
  if (own) return { name: "note", dossierId: ANALYST_NOTES, path: `notes/${decodeURIComponent(own[1]!)}` };
  if (/^\/library\/?$/.test(pathname)) return { name: "library" };
  const match = /^\/dossiers\/([^/]+)(?:\/(sessions))?\/?$/.exec(pathname);
  if (match) {
    return { name: "dossier", dossierId: decodeURIComponent(match[1]!), tab: match[2] === "sessions" ? "sessions" : "evidence" };
  }
  return { name: "sessions" };
};

export const dossierPath = (dossierId: string, tab: "evidence" | "sessions" = "evidence") =>
  `/dossiers/${encodeURIComponent(dossierId)}${tab === "sessions" ? "/sessions" : ""}`;

export const libraryPath = "/library";

/** A note's or calc file's address. An Analyst note's paths start at the research folder, and can name a Dossier's file. */
export const notePath = (dossierId: string, path: string): string => {
  if (dossierId === ANALYST_NOTES) {
    const place = placeOf(path);
    return place.dossierId === ANALYST_NOTES ? `/notes/${encodeURIComponent(path.replace(/^notes\//, ""))}` : notePath(place.dossierId, place.path);
  }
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

/**
 * `path` may carry a query string, e.g. a note with a citation open. With
 * `replace`, it takes the place of this entry, so Back skips what it replaced.
 */
export const navigate = (path: string, { replace = false }: { replace?: boolean } = {}) => {
  if (path === window.location.pathname + window.location.search) return;
  if (replace) history.replaceState(history.state, "", path);
  else history.pushState({ inApp: true }, "", path);
  notify();
};

/** The note a Side question was asked about, with it in the side panel and the passage highlighted. */
export const askedAtPath = (sessionId: string, asked: { readonly context: { readonly note: { readonly dossierId: string; readonly path: string } } }) =>
  notePath(asked.context.note.dossierId, asked.context.note.path) + sideQuestionQuery({ _tag: "Asked", sessionId });

/**
 * An in-app link's click: opens `path` in place, unless a modifier key asks
 * the browser for a new tab or window, which it then does its own way.
 */
export const followLink = (event: { metaKey: boolean; ctrlKey: boolean; shiftKey: boolean; preventDefault: () => void }, path: string, open: (path: string) => void = navigate) => {
  if (event.metaKey || event.ctrlKey || event.shiftKey) return;
  event.preventDefault();
  open(path);
};

/** Whether browser Back stays in the app: this entry was opened from another of its screens, not by a link or a reload. */
export const canGoBack = () => (history.state as { inApp?: boolean } | null)?.inApp === true;

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};

export const usePathname = () => useSyncExternalStore(subscribe, () => window.location.pathname);
export const useSearch = () => useSyncExternalStore(subscribe, () => window.location.search);
