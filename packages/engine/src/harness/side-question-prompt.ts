import { calcRefOf, calcRows, formulaRefs, placeOf, researchPathOf, type SideQuestion } from "@capinaut/contracts";
import { footnoteBodies, sourceFields } from "../citation-check.ts";
import type { DossierRecord } from "../store.ts";
import type { LiveThesis } from "../thesis.ts";

// The first message of a Side question (docs/ui/notes-and-citations.md#ask-a-side-question): the
// question, the selection and where it came from, the company, and what the selection cites,
// resolved. The rest of the Dossier, the full note included, is read on demand.

export interface SideQuestionCompany {
  /** The Dossier, with the Issuer details the Host keeps for it. */
  readonly dossier: Pick<DossierRecord, "id" | "name" | "legalName" | "sector" | "country" | "lei" | "issuerIds" | "listings" | "primaryListingId">;
  /** Its live Thesis, with its Mandate, when it has one. */
  readonly thesis?: LiveThesis | undefined;
}

/** The company as the session starts with it: the Dossier, its Issuer and its Listings, then its live Thesis and Mandate. */
const companyLines = ({ dossier, thesis }: SideQuestionCompany): Array<string> => {
  const issuer = [
    dossier.legalName && dossier.legalName !== dossier.name ? `legal name ${dossier.legalName}` : undefined,
    dossier.sector && `sector ${dossier.sector}`,
    dossier.country && `country ${dossier.country}`,
    dossier.lei && `LEI ${dossier.lei}`,
  ].filter(Boolean);
  const listings = dossier.listings.map(
    (l) => `${l.ticker} on ${l.mic}${l.isin ? `, ISIN ${l.isin}` : ""}${l.currency ? `, in ${l.currency}` : ""}${l.listingId === dossier.primaryListingId ? " (primary)" : ""}: ${l.listingId}`,
  );
  return [
    `The company: ${dossier.name}, Dossier dossiers/${dossier.id}/.`,
    `- Issuer: ${dossier.issuerIds.join(", ") || "unknown"}${issuer.length > 0 ? `; ${issuer.join("; ")}` : ""}.`,
    ...(listings.length > 0 ? [`- Listings: ${listings.join("; ")}.`] : []),
    ...(thesis === undefined
      ? ["- It has no live Thesis (none signed)."]
      : [
          `- Its live Thesis (${thesis.path}, signed), structured fields:`,
          thesis.fields,
          ...(thesis.mandate !== undefined
            ? [`- The Mandate it is judged against: "${thesis.mandate.name}" (${thesis.mandate.path}):`, thesis.mandate.text]
            : thesis.mandateNamed !== undefined
              ? [`- Its Mandate, "${thesis.mandateNamed}", isn't in mandates/.`]
              : []),
        ]),
  ];
};

/** A footnote the selection cites: its source block as written, and for a calc, its row and the rows its formula names. */
export interface CitedSource {
  readonly label: string;
  /** The footnote definition's text; undefined when the note has no such footnote. */
  readonly source?: string | undefined;
  readonly calc?: { readonly path: string; readonly rows: ReadonlyArray<string> } | undefined;
}

/**
 * The footnotes `labels` names in a note (its text without markers), resolved: each source block as
 * written, with continuation lines (four spaces) joined; for a calc, its row and the rows its formula
 * names, read with `fileText` (a Dossier's file, or with `ANALYST_NOTES`, the research folder's).
 */
export const citedIn = (
  note: { readonly dossierId: string; readonly text: string },
  labels: ReadonlyArray<string>,
  fileText: (dossierId: string, path: string) => string | undefined,
): Array<CitedSource> => {
  const definitions = footnoteBodies(note.text);
  return [...new Set(labels)].map((label) => {
    const source = definitions.get(label)?.trim();
    if (source === undefined) return { label };
    const fields = sourceFields(source);
    const ref = calcRefOf((key) => fields.get(key));
    if (ref === undefined) return { label, source };
    const [file = "", rowId = ""] = ref.split("#");
    // With `x_dossier`, the path given starts at the research folder.
    const place = placeOf(fields.has("x_dossier") ? file : researchPathOf(note.dossierId, file));
    const rows = calcRows(fileText(place.dossierId, place.path) ?? "");
    const row = rows.find((r) => r.id === rowId);
    const named = row === undefined ? [] : formulaRefs(row.kind === "calc" ? (row.cells[2] ?? "") : "");
    const shown = [row, ...named.map((id) => rows.find((r) => r.id === id))].filter((r) => r !== undefined);
    return {
      label,
      source,
      calc: { path: researchPathOf(place.dossierId, place.path), rows: shown.length > 0 ? shown.map((r) => `| ${r.cells.join(" | ")} |`) : [`No row ${rowId} in the file.`] },
    };
  });
};

const KINDS: Record<SideQuestion["context"]["note"]["kind"], string> = { evidence: "evidence note", analyst: "Analyst note", field: "Field Note", thesis: "signed Thesis", proposal: "Thesis proposal", draft: "analyst's draft of a Thesis" };

export const sideQuestionPrompt = (options: {
  readonly ask: SideQuestion;
  readonly company: SideQuestionCompany;
  readonly cited: ReadonlyArray<CitedSource>;
  /** The MCP server name the Data Provider tools come under, or undefined when none is set up. */
  readonly dataProviderServer: string | undefined;
}): string => {
  const { ask, company, cited } = options;
  const { note } = ask.context;
  const dossier = `dossiers/${company.dossier.id}`;
  const primary = company.dossier.listings.find((l) => l.listingId === company.dossier.primaryListingId) ?? company.dossier.listings[0];
  const listing = primary === undefined ? "" : `${primary.ticker} · ${primary.mic}`;
  const tools =
    options.dataProviderServer === undefined
      ? "No Data Providers are set up on this Host: answer from the Dossier's files, and say what you couldn't source."
      : `Use the Data Provider tools (mcp__${options.dataProviderServer}__search_documents, read_document, get_facts, list_filings and the others) for the company's documents and figures.`;
  const quote = (text: string) => text.split(/\r?\n/).map((line) => `> ${line}`).join("\n");
  const citedLines = cited.flatMap((c) => [
    c.source === undefined ? `- [^${c.label}]: not in the note.` : `- [^${c.label}]: ${c.source}`,
    ...(c.calc === undefined ? [] : [`  From ${c.calc.path}:`, ...c.calc.rows.map((row) => `  ${row}`)]),
  ]);
  return [
    `The analyst asks a Side question about ${company.dossier.name}${listing ? ` (${listing})` : ""}. Answer it briefly, citing the documents or notes the answer rests on (provider, document, page).`,
    "",
    "Question:",
    quote(ask.question),
    "",
    "The selection it is about:",
    quote(ask.context.selection.text),
    "",
    `From the ${KINDS[note.kind]} "${note.title}" (${researchPathOf(note.dossierId, note.path)})` +
      `${ask.context.heading ? `, under the heading "${ask.context.heading}"` : ""}, characters ${ask.context.selection.from}–${ask.context.selection.to}. The paragraph around it:`,
    quote(ask.context.paragraph),
    "",
    ...(citedLines.length > 0 ? ["What the selection cites:", ...citedLines, ""] : ["The selection cites nothing.", ""]),
    ...companyLines(company),
    "",
    "How to work:",
    `- ${tools}`,
    `- Read the rest of the Dossier on demand with Read, Grep and Glob: the full note, ${dossier}/notes/, ${dossier}/calcs/ and ${dossier}/dossier.md.`,
    "- This session is read-only. It writes nothing, in the Dossier or anywhere else, and has no shell or web tools; such calls are refused. Give the whole answer in your reply.",
    "- Say plainly when the documents don't support the selection, or when you found nothing.",
  ].join("\n");
};

export const sideQuestionResumePrompt = "Continue answering the Side question where you stopped. You are still read-only: give the answer in your reply.";
