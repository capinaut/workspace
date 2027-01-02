import { test } from "node:test";
import assert from "node:assert/strict";
import type { SessionSummary } from "@capinaut/contracts";
import { draftState } from "../src/thesis-drafts.ts";

const session = (id: string, at: string, more: Partial<SessionSummary> & { readonly mandate?: string } = {}): SessionSummary => {
  const { mandate = "value", ...rest } = more;
  return {
    id, dossierId: "DUH", dossierName: "Doverie", harness: "claude-code", hostName: "h", status: "finished", needsYou: 0, playbooksDone: 0, playbooksTotal: 0, createdAt: at,
    kind: { _tag: "ThesisDraft", mandate: { path: `mandates/${mandate}.md`, name: mandate }, readsDraft: false, proposalPath: `proposals/${id}.md` },
    ...rest,
  };
};
const ready = { state: "ready" as const, problems: [] };

test("the Thesis tab tells of each Mandate's latest draft, unless it ended in a proposal", () => {
  const sessions = [
    session("running", "2026-12-30", { status: "running" }),
    session("earlier", "2026-12-29", { status: "stopped" }),
    session("growth", "2026-12-28", { mandate: "growth", proposal: { state: "unusable", problems: ["No."] } }),
    session("quality", "2026-12-27", { mandate: "quality", proposal: ready }),
    session("deep", "2026-12-26", { mandate: "deep", status: "stopped" }),
    session("other", "2026-12-31", { dossierId: "MICB", status: "running" }),
  ];
  const told = (since?: string) => draftState(sessions, "DUH", since).map((d) => [d.session.id, d.state]);
  assert.deepEqual(told(), [["running", "drafting"], ["growth", "unusable"], ["deep", "ended"]]);
  assert.deepEqual(told("2026-12-27"), [["running", "drafting"], ["growth", "unusable"]]);
});

test("a session asked for a new version is told of with its Mandate, over a newer one that's done; the ready proposal isn't", () => {
  const redraft = (more: object = {}) => ({ proposal: ready, redraft: { asked: "answers" as const, at: "2026-12-30T10:00", ...more } });
  const told = (sessions: ReadonlyArray<SessionSummary>, since?: string) => draftState(sessions, "DUH", since).map((d) => [d.session.id, d.state, d.redraft, d.problems]);
  const newer = session("newer", "2026-12-31", { proposal: ready });
  assert.deepEqual(told([newer, session("old", "2026-12-20", { status: "running", ...redraft() })]), [["old", "drafting", "answers", []]]);
  assert.deepEqual(told([session("old", "2026-12-20", { status: "limit", ...redraft() })]), [["old", "ended", "answers", []]]);
  const failed = [session("old", "2026-12-20", redraft({ problems: ["No verdict."] }))];
  assert.deepEqual(told(failed, "2026-12-30T09:00"), [["old", "unusable", "answers", ["No verdict."]]]);
  assert.deepEqual(told(failed, "2026-12-30T11:00"), []);
  assert.deepEqual(told([session("old", "2026-12-20", { proposal: ready, redraftedAt: "2026-12-30" })]), []);
});
