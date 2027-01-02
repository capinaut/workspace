import type { HarnessState, SessionStatus } from "@capinaut/contracts";
import { draftProblem, NOT_CONNECTED, NOTE_GONE } from "@capinaut/client-runtime";

const timeFormat = new Intl.DateTimeFormat(undefined, { hour: "2-digit", minute: "2-digit" });
const dayTimeFormat = new Intl.DateTimeFormat(undefined, { weekday: "short", hour: "2-digit", minute: "2-digit" });

/** 14:00 today, or Tue 14:00 on another day. */
export const formatTime = (iso: string) => {
  const date = new Date(iso);
  return date.toDateString() === new Date().toDateString() ? timeFormat.format(date) : dayTimeFormat.format(date);
};

const dayFormat = new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric" });

/** Dec 8 */
export const formatDay = (iso: string) => dayFormat.format(new Date(iso));

export const harnessName = (harness: string) => (harness === "claude-code" ? "Claude Code" : harness);

const windowNames: Record<string, string> = {
  five_hour: "5-hour window",
  seven_day: "7-day window",
  seven_day_opus: "7-day Opus window",
};

/** One line about the harness on a Host, from the vendor's own signals only. */
export const harnessLine = (state: HarnessState, hostName: string): { text: string; ready: boolean } => {
  switch (state.state) {
    case "not-installed":
      return { text: `Claude Code isn’t installed on ${hostName}`, ready: false };
    case "not-signed-in":
      return { text: `Not signed in. Sign in on ${hostName} itself: run claude in a terminal there`, ready: false };
    case "limit":
      return { text: `Limit reached${state.resetsAt ? ` until ${formatTime(state.resetsAt)}` : ""}`, ready: false };
    case "ready": {
      const used =
        state.windowUsed !== undefined
          ? `${Math.round(state.windowUsed * 100)}% of ${windowNames[state.windowName ?? ""] ?? "usage window"} used`
          : "ready";
      return { text: used, ready: true };
    }
  }
};

export const statusLabel: Record<SessionStatus, string> = {
  queued: "Queued",
  running: "Running",
  finished: "Finished",
  stopped: "Stopped",
  limit: "Limit reached",
  failed: "Failed",
};

export const describeError = (error: { readonly _tag: string }): string => {
  const e = error as unknown as Record<string, any>;
  switch (error._tag) {
    case "Disconnected":
      return NOT_CONNECTED;
    case "HarnessNotReady":
      return harnessLine(e["state"], "this Host").text;
    case "MethodNotFound":
      return `There’s no Method at ${e["methodPath"]}.`;
    case "AddDossierMandateRefused":
      return "The Dossier’s dossier.md can’t be changed: look at what it starts with, in a text editor.";
    case "MandateNotFound":
      return `There’s no Mandate at ${e["mandatePath"]} any more.`;
    case "ThesisDraftRefused":
      switch (e["reason"]) {
        case "running":
          return "The agent is already drafting a Thesis for this Mandate.";
        case "noSession":
          return "This draft isn’t from a session on this Host. Ask the agent for a new draft instead.";
        case "noAnswers":
          return "The agent’s last draft has all your answers already.";
        default:
          return "There are no evidence notes to draft from. Run a Method first.";
      }
    case "ThesisDraftEditRefused":
      return draftProblem(e as { _tag: string; reason?: string });
    case "DossierNotFound":
      return `No Dossier “${e["dossierId"]}” on this Host.`;
    case "SessionNotFound":
      return "This session isn’t on this Host.";
    case "SessionStateConflict":
    case "SideQuestionRefused":
      return String(e["message"]);
    case "NoteNotFound":
      return NOTE_GONE;
    default:
      return error._tag;
  }
};
