/**
 * What a Dossier's Thesis tab says of the sessions drafting one
 * (docs/ui/slice-3.md#2-draft-a-thesis-with-the-agent). Pure, so every Client
 * says the same.
 */
import type { SessionSummary } from "@capinaut/contracts";

type Draft = SessionSummary & { readonly kind: Extract<SessionSummary["kind"], { _tag: "ThesisDraft" }> };

export interface DraftState {
  readonly session: Draft;
  /** `drafting`: running or queued. `unusable`: it ended and its proposal didn't pass the Host's check. `ended`: stopped, failed or at a limit, before it had one. */
  readonly state: "drafting" | "unusable" | "ended";
}

/**
 * Each Mandate's latest draft of a Dossier's Thesis that hasn't ended in a proposal to show, newest first.
 * One that came to nothing is left out once something newer is on the page (`since`).
 */
export const draftState = (sessions: ReadonlyArray<SessionSummary>, dossierId: string, since = ""): ReadonlyArray<DraftState> => {
  const seen = new Set<string>();
  return sessions
    .filter((s): s is Draft => s.dossierId === dossierId && s.kind._tag === "ThesisDraft")
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
    .flatMap((session): Array<DraftState> => {
      if (seen.has(session.kind.mandate.path)) return [];
      seen.add(session.kind.mandate.path);
      if (session.status === "running" || session.status === "queued") return [{ session, state: "drafting" }];
      if (session.proposal?.state === "ready" || session.createdAt < since) return [];
      return [{ session, state: session.status === "finished" ? "unusable" : "ended" }];
    });
};
