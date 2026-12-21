import type { MethodSummary } from "@capinaut/contracts";

// The first message of a deep dive. It carries the deep-dive steps from the
// Harness Pack (plugins/capinaut/skills/deep-dive) so a session works whether
// or not the analyst installed the pack's plugin; the research folder's own
// AGENTS.md, when present, adds the analyst's standing instructions.

export interface DeepDiveTarget {
  readonly dossierId: string;
  readonly name: string;
  readonly ticker?: string | undefined;
  readonly mic?: string | undefined;
}

export const deepDivePrompt = (options: {
  readonly method: MethodSummary;
  readonly target: DeepDiveTarget;
  /** ISO date the research treats as today. */
  readonly cutoff: string;
  /** The MCP server name the Data Provider tools come under, or undefined when none is set up. */
  readonly dataProviderServer: string | undefined;
}): string => {
  const { method, target, cutoff } = options;
  const dossier = `dossiers/${target.dossierId}`;
  const listing = [target.ticker, target.mic].filter(Boolean).join(" · ");
  const tools =
    options.dataProviderServer === undefined
      ? "No Data Providers are set up on this Host, so say which figures you couldn't source rather than guessing."
      : `Use the Data Provider tools (mcp__${options.dataProviderServer}__resolve, get_issuer, list_concepts, get_facts, list_filings, search_documents, read_document, get_prices, get_fx, get_estimates) first; the web only for gaps, labelled provider=web.`;
  const calcGuidance =
    options.dataProviderServer === undefined
      ? `record every calculation in ${dossier}/calcs/${cutoff}-<playbook-slug>.md (Inputs table, Calculations table, footnotes);`
      : `record every calculation in ${dossier}/calcs/${cutoff}-<playbook-slug>.md using mcp__${options.dataProviderServer}__calc_batch (batch a Playbook's calculations into 1–2 calls with shared sources and inputs; use mcp__${options.dataProviderServer}__calc only for a single follow-up);`;
  return [
    `Run the Method "${method.name}" (${method.path}) on ${target.name}${listing ? ` (${listing})` : ""}. Its Dossier is ${dossier}/. Research cutoff: ${cutoff}.`,
    "",
    "Follow the research folder's AGENTS.md if it exists, and these steps:",
    `1. Read ${method.path}, then each Playbook it lists, in order: ${method.playbooks.map((p) => `${p.path} ("${p.name}")`).join(", ")}. Read the Method's default Mandate if the file exists.`,
    `2. Read ${dossier}/dossier.md for the company's identifiers, and the notes already in ${dossier}/notes/ as dated evidence.`,
    `3. ${tools} Keep the reported currency and scale; never convert, annualise or restate silently.`,
    "4. For each Playbook, in order (you may run them in parallel with one subagent each):",
    `   - ${calcGuidance}`,
    `   - write ${dossier}/notes/${cutoff}-<playbook-slug>.md with front matter: kind: note, company: ${target.dossierId}, method: "${method.name}", playbook: "<the Playbook's name exactly as above>", research_cutoff: ${cutoff}, written_by: agent, harness: claude-code, model, status: draft;`,
    "   - follow the Playbook's structure, label every figure reported, computed or estimated, and cite it: a footnote with the full source block ([^s1]: provider=…; doc=…; title=…; page=…; period=…; as_of=…; redistribution=…; origin=…) or, for a computed figure, its calc row ([^c1]: calc=calcs/<file>.md#c1);",
    '   - end the note with "## Open questions", then "## Contradictions" ("None found." when empty), then the footnote definitions.',
    "5. Ask the analyst only about the research: when a choice changes the result (which share count, which period, which peers), ask with AskUserQuestion instead of guessing. Tools need no permission; don't ask about them.",
    `6. Write only inside ${dossier}/, with the Write and Edit tools. Never write thesis.md, decisions/, history/, field-notes/, methods/, mandates/ or the top-level notes/; those are refused.`,
    "7. Before finishing, check that every [^label] has exactly one definition and every calc= row exists. Then reply with two or three lines per Playbook and the open questions.",
  ].join("\n");
};

export const resumePrompt = (dossierId: string) =>
  `Continue the deep dive where you stopped. Finish the Playbooks that don't have an evidence note in dossiers/${dossierId}/notes/ from this run yet, and keep the notes already written.`;
