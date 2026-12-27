import { calcRefOf, calcRows, formulaRefs, placeOf, researchPathOf, type SideQuestion } from "@capinaut/contracts";
import { sourceFields } from "../citation-check.ts";

// The first message of a Side question (docs/ui/notes-and-citations.md#ask-a-side-question): the
// question, the selection and where it came from, the company, and what the selection cites,
// resolved. The rest of the Dossier, the full note included, is read on demand.

export interface SideQuestionCompany {
  readonly dossierId: string;
  readonly name: string;
  readonly issuerIds: ReadonlyArray<string>;
  readonly ticker?: string | undefined;
  readonly mic?: string | undefined;
  /** The Thesis file's structured fields (its front matter), when the Dossier has one. */
  readonly thesis?: string | undefined;
}

/** A footnote the selection cites: its source block as written, and for a calc, its row and the rows its formula names. */
export interface CitedSource {
  readonly label: string;
  /** The footnote definition's text; undefined when the note has no such footnote. */
  readonly source?: string | undefined;
  readonly calc?: { readonly path: string; readonly rows: ReadonlyArray<string> } | undefined;
}

const DEFINITION = /^\[\^([A-Za-z0-9][A-Za-z0-9_-]*)\]:\s?(.*)$/;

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
  const definitions = new Map<string, string>();
  const lines = note.text.split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    const def = DEFINITION.exec(lines[i]!);
    if (!def) continue;
    let body = def[2]!.trim();
    while (i + 1 < lines.length && /^ {4}\S/.test(lines[i + 1]!)) body += ` ${lines[++i]!.trim()}`;
    definitions.set(def[1]!, body);
  }
  return [...new Set(labels)].map((label) => {
    const source = definitions.get(label);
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

export const sideQuestionPrompt = (options: {
  readonly ask: SideQuestion;
  readonly company: SideQuestionCompany;
  readonly cited: ReadonlyArray<CitedSource>;
  /** The MCP server name the Data Provider tools come under, or undefined when none is set up. */
  readonly dataProviderServer: string | undefined;
}): string => {
  const { ask, company, cited } = options;
  const { note } = ask.context;
  const dossier = `dossiers/${company.dossierId}`;
  const listing = [company.ticker, company.mic].filter(Boolean).join(" · ");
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
    `The analyst asks a Side question about ${company.name}${listing ? ` (${listing})` : ""}. Answer it briefly, citing the documents or notes the answer rests on (provider, document, page).`,
    "",
    "Question:",
    quote(ask.question),
    "",
    "The selection it is about:",
    quote(ask.context.selection.text),
    "",
    `From the ${note.kind === "evidence" ? "evidence note" : note.kind === "analyst" ? "Analyst note" : "Field Note"} "${note.title}" (${researchPathOf(note.dossierId, note.path)})` +
      `${ask.context.heading ? `, under the heading "${ask.context.heading}"` : ""}, characters ${ask.context.selection.from}–${ask.context.selection.to}. The paragraph around it:`,
    quote(ask.context.paragraph),
    "",
    ...(citedLines.length > 0 ? ["What the selection cites:", ...citedLines, ""] : ["The selection cites nothing.", ""]),
    `The company: Dossier ${dossier}/, Issuer ${company.issuerIds.join(", ") || "unknown"}.`,
    ...(company.thesis !== undefined ? ["Its Thesis (thesis.md), structured fields:", company.thesis] : ["It has no Thesis yet."]),
    "",
    "How to work:",
    `- ${tools}`,
    `- Read the rest of the Dossier on demand with Read, Grep and Glob: the full note, ${dossier}/notes/, ${dossier}/calcs/ and ${dossier}/dossier.md.`,
    "- This session is read-only. It writes nothing, in the Dossier or anywhere else, and has no shell or web tools; such calls are refused. Give the whole answer in your reply.",
    "- Say plainly when the documents don't support the selection, or when you found nothing.",
  ].join("\n");
};

export const sideQuestionResumePrompt = "Continue answering the Side question where you stopped. You are still read-only: give the answer in your reply.";
