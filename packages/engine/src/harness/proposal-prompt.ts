import type { DraftEvidence, MandateRef, SessionKind } from "@capinaut/contracts";
import type { Answered } from "../thesis-edit.ts";

// What a session that ends in a proposal is sent. It carries the steps of the
// Harness Pack's `thesis` skill and the file's format (FORMAT.md §3.1, §3.2),
// so it works whether or not the analyst installed the pack.

type Proposal = Extract<SessionKind, { _tag: "ThesisDraft" | "DecisionProposal" }>;

export const thesisDraftPrompt = (options: {
  readonly company: { readonly dossierId: string; readonly name: string; readonly issuerIds: ReadonlyArray<string>; readonly ticker?: string | undefined; readonly mic?: string | undefined };
  readonly mandate: MandateRef;
  readonly evidence: ReadonlyArray<DraftEvidence>;
  /** The signed Thesis for this Mandate, when there is one: the proposal would replace it. */
  readonly signed?: { readonly path: string; readonly version: number | undefined } | undefined;
  /** The analyst's draft, when they asked for one that builds on it. */
  readonly draft?: string | undefined;
  readonly instructions?: string | undefined;
  readonly proposalPath: string;
  readonly cutoff: string;
  /** The MCP server name the Data Provider tools come under, or undefined when none is set up. */
  readonly dataProviderServer: string | undefined;
}): string => {
  const { company, mandate, evidence, signed, draft, instructions, proposalPath, cutoff, dataProviderServer: server } = options;
  const dossier = `dossiers/${company.dossierId}`;
  const calcs = proposalPath.replace(/^proposals\//, "calcs/");
  const listing = [company.ticker, company.mic].filter(Boolean).join(" · ");
  const issuer = company.issuerIds
    .map((id) => /^([^:]+):(.+)$/.exec(id))
    .flatMap((m) => (m === null ? [] : [`${m[1]}: ${JSON.stringify(m[2])}`]))
    .join(", ");
  return [
    `Draft a Thesis proposal on ${company.name}${listing ? ` (${listing})` : ""} against the Mandate "${mandate.name}" (${mandate.path}). Its Dossier is ${dossier}/. Today is ${cutoff}.`,
    "The analyst goes through your proposal item by item, edits it and signs it. You propose; you never sign.",
    ...(instructions === undefined ? [] : ["", "The analyst's instructions for this draft:", instructions]),
    "",
    "Follow the research folder's AGENTS.md if it exists, and these steps:",
    `1. Read ${mandate.path} closely. It is the lens: what kind of investor, the horizon, hurdles and veto rules. Apply its veto rules first.`,
    `2. Read ${dossier}/dossier.md, then the evidence, with each note's calc file in ${dossier}/calcs/:`,
    ...evidence.map((note) => `   - ${dossier}/${note.path} ("${note.playbook ?? note.title}", research up to ${note.date})`),
    `   Read also what there is on the company in ${dossier}/field-notes/ (never field-notes/private/), in the top-level notes/, and any Update Proposals in ${dossier}/proposals/.${draft === undefined ? ` Form your own view: don't read ${dossier}/drafts/ or earlier Thesis proposals.` : ""}`,
    ...(draft === undefined
      ? []
      : [
          `   Build on the analyst's own draft: read ${dossier}/${draft} closely. Where they wrote or changed something, keep what they say unless the evidence contradicts it, and then say so in the prose. Improve the rest: what's missing, weak or uncited. Keep the ids of its Pillars, Catalysts and Kill criteria that stay; give new ones the next free id. Copy its questions with their answer, status and answered_at, use the answers, and don't ask the same thing again. Your proposal goes in a file of its own; never change the draft.`,
        ]),
    ...(signed === undefined
      ? []
      : [
          `   This revises the signed Thesis ${dossier}/${signed.path}${signed.version === undefined ? "" : ` (v${signed.version})`}: read it${signed.version === undefined ? "" : `, and set against_version: ${signed.version}`}. Keep the ids of Pillars, Catalysts and Kill criteria that stay; give new ones the next free id; never reuse one that was dropped. Copy its questions with their answers, read them, and don't ask the same thing again.`,
        ]),
    "3. Check which of the Mandate's required inputs the evidence has. Say plainly what is missing. Missing evidence lowers conviction; never fill it by guessing.",
    server === undefined
      ? `4. No Data Providers are set up on this Host: say which figures you couldn't source rather than guessing. Put any new calculation in ${dossier}/${calcs} (Inputs table, Calculations table, footnotes) and cite its rows.`
      : `4. Fill only gaps you can't do without, usually the latest price: use the Data Provider tools (mcp__${server}__get_prices, get_facts, read_document, …) first, the web only for what they don't have, labelled provider=web. Do any new calculation with mcp__${server}__calc_batch into ${dossier}/${calcs} and cite its rows.`,
    `5. Write ${dossier}/${proposalPath}, starting with this front matter:`,
    "",
    "```yaml",
    "---",
    "kind: thesis-proposal",
    `company: ${company.dossierId}`,
    ...(issuer === "" ? [] : [`issuer: { ${issuer} }`]),
    `mandate: ${mandate.path}`,
    "status: proposed",
    ...(signed?.version === undefined ? [] : [`against_version: ${signed.version}`]),
    "verdict: <strong-buy | buy | accumulate | hold | trim | sell | avoid>",
    "conviction: <low | medium | high>",
    "valuation:",
    '  method: "<the formula or approach, in one line>"',
    '  fair_value: { low: "<n>", high: "<n>", currency: <ISO>, per: share }   # or null, with the reason in the prose',
    '  price: { value: "<n>", currency: <ISO>, date: <YYYY-MM-DD>, cite: <label> }   # or null',
    "  cites: [<labels>]",
    "pillars:",
    '  - { id: p1, claim: "<a claim that must stay true, with its threshold and today\'s level>", cites: [<labels>], suggested: true }',
    "catalysts:",
    '  - { id: k1, event: "<event>", expected: <YYYY-MM-DD, YYYY-MM or text>, cites: [<labels>] }',
    "kill_criteria:",
    '  - { id: x1, condition: "<an observable condition that would end the Thesis>", status: <clear | watch | triggered>, cites: [<labels>], suggested: true }',
    "objection:",
    '  text: "<the best argument against the verdict that could be right today>"',
    "  cites: [<labels>]",
    "questions:",
    '  - { id: q1, question: "<what the analyst must decide or look up>", assumed: "<what you took as the answer>", changes_verdict: <true | false>, status: open }',
    "based_on:",
    "  - notes/<file>.md",
    `research_cutoff: ${cutoff}`,
    "written_by: agent",
    "---",
    "```",
    "",
    "   - Numbers in the front matter are strings. Put text with a colon, a # or a quote in double quotes. A field's citations go in its cites, never as [^marks] in its text. Every label in a cites has its footnote below.",
    "   - Pillars are claims that can turn out false, with a threshold. Kill criteria can be observed: a metric crossing a level, an event. Each veto rule of the Mandate becomes a Kill criterion.",
    "   - suggested: true goes on a Pillar or Kill criterion whose threshold you chose yourself. Leave it out when the threshold is the Mandate's or the analyst's.",
    "   - The objection is an argument, not a condition, and the strongest one you can make.",
    "6. Don't stop to ask the analyst anything: finish on your own assumptions. Each thing you would ask goes in questions, with what you assumed and whether another answer could change the verdict. With nothing to ask, write questions: []. Never leave a question only in your reply.",
    "7. After the front matter comes the prose: a # title, the case in plain words, the Mandate's checks one by one (pass, fail or not yet known), the valuation and how it was worked out, the main risks and what would change the verdict. Follow the Mandate's own output structure where it has one. Then the footnotes, copied in full from the notes ([^s1]: provider=…; doc=…; title=…; page=…; period=…; as_of=…; redistribution=…; origin=…, or [^c1]: calc=calcs/<file>.md#c1), with labels renamed where two notes use the same one.",
    "   - Cite every figure, and label it reported, computed or estimated. Never convert, annualise or restate silently. The prose gives the same verdict and conviction as the front matter.",
    `8. Write only in ${dossier}/proposals/, ${dossier}/calcs/ and, for scratch files, ${dossier}/.scratch/. Evidence notes, drafts and signed files are refused, and undone if changed through the shell.`,
    "9. Read the file again before finishing: the front matter is valid YAML with every field above, and every label has exactly one footnote. Then reply with the verdict, the conviction and what evidence is missing, in a few lines.",
  ].join("\n");
};

/** Asks the session, once, to put right what the Host found in its proposal. */
export const fixProposalPrompt = (path: string, problems: ReadonlyArray<string>): string =>
  [
    `The proposal can't be shown to the analyst yet. Fix this in ${path}, and change nothing else:`,
    ...problems.map((problem) => `- ${problem}`),
    "Keep the format you were given: valid YAML front matter with every required field, then the prose and the footnotes.",
  ].join("\n");

/** Files as a session names them, from the research folder: the proposal the analyst has, and where a new one goes. */
interface RedraftPaths {
  readonly from: string;
  readonly to: string;
}

/** Asks the session that wrote a proposal for a new version, now that the analyst has answered its questions. */
export const redraftPrompt = ({ from, to, calcs, answers, today }: RedraftPaths & { readonly calcs: string; readonly answers: ReadonlyArray<Answered>; readonly today: string }): string =>
  [
    `The analyst has answered questions of your proposal (${from}). Write a new version of it with these answers. Today is ${today}.`,
    "",
    ...answers.flatMap((a) => [
      `- ${a.question}`,
      ...(a.assumed === undefined ? [] : [`  You assumed: ${a.assumed}`]),
      a.status === "answered" ? `  The analyst's answer${a.answeredAt === undefined ? "" : ` (${a.answeredAt})`}: ${a.answer ?? ""}` : "  Skipped: go on with what you assumed.",
    ]),
    "",
    `1. Start from a copy of ${from}, written to ${to}. Leave ${from} as it is: the analyst has it, and writing there is refused.`,
    "2. Work out what each answer changes: the verdict, the conviction, the valuation, Pillars, Catalysts, Kill criteria, the objection, the prose. Change that, everywhere it's said, and leave the rest word for word as it was. An answer is the analyst's: take it as given, and where it goes against the evidence, say so in the prose. The new version's status is proposed, with no dismiss_reason.",
    "3. Keep the ids of what stays; a new Pillar, Catalyst, Kill criterion or question takes the next free id, and none that was dropped is used again.",
    "4. Under questions, keep every question. Give each one above its status (answered or skipped), and an answered one its answer, in the analyst's words, and answered_at. Don't ask the same thing again. Add only what the answers themselves raise, with status: open.",
    `5. Put any new calculation in ${calcs}, and cite its rows. Never change a row of a calc file that's there.`,
    "6. Read the new file again before finishing: the same format as before, every label with exactly one footnote, and the prose giving the same verdict and conviction as the front matter. Then reply with what the answers changed, in a few lines, or that they changed nothing.",
  ].join("\n");

/** What goes with a message to a session whose proposal the analyst has: where a new version goes, if the message asks for one. */
export const redraftNote = ({ from, to }: RedraftPaths): string =>
  `(From the Host: the analyst has your proposal, ${from}, and it stays as it is. If this message asks for changes to it, write the whole new version to ${to}, starting from a copy of ${from}, with status: proposed and no dismiss_reason: keep the ids and the questions with their answers, and put any new calculation in a calc file of its own. If it only asks something, answer in your reply and write no file.)`;

/** What a session that ends in a proposal is sent when it starts again with nothing from the analyst. */
export const proposalResumePrompt = (kind: Proposal, dossierId: string, redraftPath?: string) => {
  const dossier = `dossiers/${dossierId}`;
  const work = kind._tag === "ThesisDraft" ? `drafting the Thesis for the Mandate “${kind.mandate.name}” (${kind.mandate.path})` : `drafting the Decision proposal (${kind.action}) on ${dossier}/${kind.thesis.path}`;
  const redraft = redraftPath === undefined ? "" : ` This is a new version of ${dossier}/${kind.proposalPath}, which the analyst has and which stays as it is.`;
  return `Continue ${work} where you stopped. The proposal goes in ${dossier}/${redraftPath ?? kind.proposalPath}.${redraft} Write only in ${dossier}/proposals/, ${dossier}/calcs/ and ${dossier}/.scratch/. Don't stop to ask the analyst anything: finish on your own assumptions and say them in the proposal.`;
};
