import type { SessionKind } from "@capinaut/contracts";

type Proposal = Extract<SessionKind, { _tag: "ThesisDraft" | "DecisionProposal" }>;

/** What a session that ends in a proposal is sent when it starts again with nothing from the analyst. */
export const proposalResumePrompt = (kind: Proposal, dossierId: string) => {
  const dossier = `dossiers/${dossierId}`;
  const work = kind._tag === "ThesisDraft" ? `drafting the Thesis for the Mandate “${kind.mandate.name}” (${kind.mandate.path})` : `drafting the Decision proposal (${kind.action}) on ${dossier}/${kind.thesis.path}`;
  return `Continue ${work} where you stopped. The proposal goes in ${dossier}/${kind.proposalPath}. Write only in ${dossier}/proposals/, ${dossier}/calcs/ and ${dossier}/.scratch/.`;
};
