import { useSyncExternalStore } from "react";
import { ANALYST_NOTES, isMandatePath, isThesisPath, mandateThesisPath, THESIS_PATH, placeOf } from "@capinaut/contracts";
import { sideQuestionQuery } from "@capinaut/client-runtime";

/**
 * Every screen has its own URL, so browser Back works and a link opens on
 * another device. The routes:
 *   /                          Sessions
 *   /dossiers/<id>             a Dossier, on its Thesis when it has a signed one, else on Evidence
 *   /dossiers/<id>/thesis      a Dossier, on its Thesis, with the same queries as a note
 *   /dossiers/<id>/proposals/<f>  a Dossier, on its Thesis tab, with a proposal waiting (or the draft made from it) at the review desk, and the same queries
 *                              (`?compare`: beside the analyst's draft, `?compare=signed`: with the signed version)
 *   /dossiers/<id>/drafts/<f>  the same with the analyst's draft
 *   /dossiers/<id>/history/<f> the same with an earlier signed version, to read
 *   /dossiers/<id>/thesis/<m>  the same, on the Thesis for another Mandate than the primary one: `thesis-<m>.md`
 *   /dossiers/<id>/evidence    a Dossier, on Evidence
 *   /dossiers/<id>/sessions    a Dossier, on Sessions
 *   /dossiers/<id>/notes/<f>   a note in the reading view; `?c=s3` opens a citation in the viewer (`&sel=120-348`
 *                              when Navigate to source opened it from a selection),
 *                              `?find=120-348` candidate sources for a selection, `?ask=120-348` a Side question
 *                              about it, `?side=<session>` once asked, `?history` its History, `?history&v=<id>` a past version (also calcs/<f>,
 *                              and field-notes/<f>, the same address whether the Field Note is private or not)
 *   /library                   the Library, on Notes (its first page)
 *   /notes/<f>                 an Analyst note, with the same queries as a Dossier's note
 *   /mandates/<f>              a Mandate, in the same editor and with the same queries
 *   /sessions/<id>             a Harness session, on Results
 *   /sessions/<id>/transcript  a Harness session, on Transcript
 */
export type DossierTab = "thesis" | "evidence" | "sessions";
export type Route =
  | { readonly name: "sessions" }
  /** `tab` is undefined at the Dossier's own address: it opens on its default one. */
  | { readonly name: "dossier"; readonly dossierId: string; readonly tab: DossierTab | undefined; /** What its Thesis tab shows, by its path in the Dossier's folder: a Mandate's signed Thesis, there or not yet, a proposal, a draft or an earlier signed version. */ readonly thesis?: string }
  /** `path` is the note's path in the Dossier's folder, e.g. `notes/2026-12-08-valuation.md`; an Analyst note's or a Mandate's `dossierId` is `ANALYST_NOTES`. */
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
  const proposal = /^\/dossiers\/([^/]+)\/(proposals|drafts|history)\/([^/]+)$/.exec(pathname);
  if (proposal) return { name: "dossier", dossierId: decodeURIComponent(proposal[1]!), tab: "thesis", thesis: `${proposal[2]}/${decodeURIComponent(proposal[3]!)}` };
  const mandate = /^\/dossiers\/([^/]+)\/thesis(?:\/([^/]+))?\/?$/.exec(pathname);
  if (mandate) return { name: "dossier", dossierId: decodeURIComponent(mandate[1]!), tab: "thesis", thesis: mandate[2] === undefined ? THESIS_PATH : mandateThesisPath(decodeURIComponent(mandate[2])) };
  const own = /^\/(notes|mandates)\/([^/]+)$/.exec(pathname);
  if (own) return { name: "note", dossierId: ANALYST_NOTES, path: `${own[1]}/${decodeURIComponent(own[2]!)}` };
  if (/^\/library\/?$/.test(pathname)) return { name: "library" };
  const match = /^\/dossiers\/([^/]+)(?:\/(evidence|sessions))?\/?$/.exec(pathname);
  if (match) return { name: "dossier", dossierId: decodeURIComponent(match[1]!), tab: match[2] as DossierTab | undefined };
  return { name: "sessions" };
};

export const dossierPath = (dossierId: string, tab?: DossierTab) => `/dossiers/${encodeURIComponent(dossierId)}${tab === undefined ? "" : `/${tab}`}`;

export const libraryPath = "/library";

/** A note's, calc file's, proposal's, draft's or earlier signed version's address, or the Thesis's: its tab. An Analyst note's paths start at the research folder, and can name a Dossier's file. */
export const notePath = (dossierId: string, path: string): string => {
  if (dossierId === ANALYST_NOTES) {
    const place = placeOf(path);
    if (isMandatePath(path)) return `/mandates/${encodeURIComponent(path.replace(/^mandates\//, ""))}`;
    return place.dossierId === ANALYST_NOTES ? `/notes/${encodeURIComponent(path.replace(/^notes\//, ""))}` : notePath(place.dossierId, place.path);
  }
  if (isThesisPath(path)) return dossierPath(dossierId, "thesis") + (path === THESIS_PATH ? "" : `/${encodeURIComponent(path.replace(/^thesis-|\.md$/g, ""))}`);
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
  // Each entry keeps the one it was opened from, so a screen can tell what it replaced (`cameFrom`).
  if (replace) history.replaceState(history.state, "", path);
  else history.pushState({ from: window.location.pathname + window.location.search }, "", path);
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

/**
 * The URL (path and query) this entry was opened from in the app, where browser Back goes; undefined when it
 * was opened by a link or a reload. An entry `navigate` replaced keeps the one it replaced came from.
 */
export const cameFrom = (): string | undefined => {
  const from = (history.state as { from?: unknown } | null)?.from;
  return typeof from === "string" ? from : undefined;
};

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};

export const usePathname = () => useSyncExternalStore(subscribe, () => window.location.pathname);
export const useSearch = () => useSyncExternalStore(subscribe, () => window.location.search);
