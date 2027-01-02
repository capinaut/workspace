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
  /** It's a new version of a proposal the analyst has: what they asked for it with. */
  readonly redraft?: "answers" | "message";
  /** Why it's unusable. */
  readonly problems: ReadonlyArray<string>;
}

const running = (s: SessionSummary) => s.status === "running" || s.status === "queued";

/**
 * Each Mandate's latest draft of a Dossier's Thesis that hasn't ended in a proposal to show, newest first.
 * One that came to nothing is left out once something newer is on the page (`since`).
 */
export const draftState = (sessions: ReadonlyArray<SessionSummary>, dossierId: string, since = ""): ReadonlyArray<DraftState> => {
  const seen = new Set<string>();
  const startedAt = (s: SessionSummary) => s.redraft?.at ?? s.redraftedAt ?? s.createdAt;
  return sessions
    .filter((s): s is Draft => s.dossierId === dossierId && s.kind._tag === "ThesisDraft")
    .sort((a, b) => Number(running(b)) - Number(running(a)) || startedAt(b).localeCompare(startedAt(a)))
    .flatMap((session): Array<DraftState> => {
      if (seen.has(session.kind.mandate.path)) return [];
      seen.add(session.kind.mandate.path);
      const { redraft, proposal } = session;
      const shared = { session, ...(redraft ? { redraft: redraft.asked } : {}), problems: redraft?.problems ?? (redraft ? [] : (proposal?.problems ?? [])) };
      if (running(session)) return [{ ...shared, state: "drafting" }];
      if ((proposal?.state === "ready" && redraft === undefined) || startedAt(session) < since) return [];
      return [{ ...shared, state: session.status === "finished" ? "unusable" : "ended" }];
    });
};
