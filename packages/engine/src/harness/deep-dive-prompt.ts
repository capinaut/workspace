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
  const dataPack = `${dossier}/.scratch/${cutoff}-data-pack.md`;
  const listing = [target.ticker, target.mic].filter(Boolean).join(" · ");
  const multiPlaybook = method.playbooks.length > 1;
  const playbookList = method.playbooks.map((p) => `${p.path} ("${p.name}")`).join(", ");
  const tools =
    options.dataProviderServer === undefined
      ? "No Data Providers are set up on this Host, so say which figures you couldn't source rather than guessing."
      : `Use the Data Provider tools (mcp__${options.dataProviderServer}__resolve, get_issuer, list_concepts, get_facts, list_filings, search_documents, read_document, get_prices, get_fx, get_estimates) first; the web only for gaps, labelled provider=web.`;
  const calcGuidance =
    options.dataProviderServer === undefined
      ? `record every calculation in ${dossier}/calcs/${cutoff}-<playbook-slug>.md (Inputs table, Calculations table, footnotes);`
      : `record every calculation in ${dossier}/calcs/${cutoff}-<playbook-slug>.md using mcp__${options.dataProviderServer}__calc_batch (batch a Playbook's calculations into 1–2 calls with shared sources and inputs; use mcp__${options.dataProviderServer}__calc only for a single follow-up);`;

  const prepSteps = multiPlaybook
    ? [
        `1. Read ${method.path}, the Method's default Mandate (if the file exists), and ${dossier}/dossier.md for the company's identifiers. Note any existing dated evidence files in ${dossier}/notes/ without inspecting other companies' dossiers.`,
        `2. ${tools} Keep the reported currency and scale; never convert, annualise or restate silently.`,
        options.dataProviderServer === undefined
          ? `3. Write a compact shared brief to ${dataPack} with the company's identifiers, Mandate priorities, and a short index of existing dated notes in ${dossier}/notes/ so Playbook subagents don't duplicate setup.`
          : `3. Pre-fetch shared company data ONCE before fanning out, and save a compact data pack to ${dataPack}: call list_filings once (scoped to recent annual, quarterly and proxy filings rather than every 8-K/Form 4), list_concepts/get_facts once for core multi-year financial statements and latest interim figures, and get_prices/get_fx/get_estimates once if supported. Include identifiers, key filing document_ids with exact source blocks, core reported figures with units/periods/source blocks, market data, and an index of existing notes in ${dossier}/notes/.`,
        `4. Run the Playbooks in order — in parallel where Playbooks don't depend on each other's notes — using one fresh, non-forked subagent per Playbook (use subagent_type "general-purpose", never "fork"): ${playbookList}. Give each subagent a short self-contained prompt pointing to its Playbook file, the Mandate (if any), and ${dataPack}. Each subagent must read ${dataPack} first, reuse the filings/facts already gathered instead of re-calling resolve/get_issuer/list_filings/get_facts for them, use targeted search_documents/read_document only for Playbook-specific tables and primary-source verification, and:`,
      ]
    : [
        `1. Read ${method.path}, then its Playbook: ${playbookList}. Read the Method's default Mandate if the file exists.`,
        `2. Read ${dossier}/dossier.md for the company's identifiers, and the notes already in ${dossier}/notes/ as dated evidence.`,
        `3. ${tools} Keep the reported currency and scale; never convert, annualise or restate silently.`,
        "4. For the Playbook:",
      ];
  return [
    `Run the Method "${method.name}" (${method.path}) on ${target.name}${listing ? ` (${listing})` : ""}. Its Dossier is ${dossier}/. Research cutoff: ${cutoff}.`,
    "",
    "Follow the research folder's AGENTS.md if it exists, and these steps:",
    ...prepSteps,
    `   - ${calcGuidance}`,
    `   - write ${dossier}/notes/${cutoff}-<playbook-slug>.md with front matter: kind: note, company: ${target.dossierId}, method: "${method.name}", playbook: "<the Playbook's name exactly as above>", research_cutoff: ${cutoff}, written_by: agent, harness: claude-code, model, status: draft;`,
    "   - follow the Playbook's structure, label every figure reported, computed or estimated, and cite it: a footnote with the full source block ([^s1]: provider=…; doc=…; title=…; page=…; period=…; as_of=…; redistribution=…; origin=…) or, for a computed figure, its calc row ([^c1]: calc=calcs/<file>.md#c1);",
    '   - end the note with "## Open questions", then "## Contradictions" ("None found." when empty), then the footnote definitions.',
    "5. Ask the analyst only about the research: when a choice changes the result (which share count, which period, which peers), ask with AskUserQuestion instead of guessing. Tools need no permission; don't ask about them.",
    `6. Write only inside ${dossier}/, with the Write and Edit tools (shared scratch files go in ${dossier}/.scratch/). Never write thesis.md, thesis-*.md, drafts/, decisions/, history/, field-notes/, methods/, mandates/ or the top-level notes/; those are refused.`,
    "7. Before finishing, check that every [^label] has exactly one definition and every calc= row exists. Then reply with two or three lines per Playbook and the open questions.",
  ].join("\n");
};

export const resumePrompt = (dossierId: string) =>
  `Continue the deep dive where you stopped. Finish the Playbooks that don't have an evidence note in dossiers/${dossierId}/notes/ from this run yet, and keep the notes already written. Reuse any shared data pack already in dossiers/${dossierId}/.scratch/ and launch fresh, non-forked subagents for remaining Playbooks.`;
