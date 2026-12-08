import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { DossierRecord } from "./store.ts";

/**
 * The research folder (format v0) is a readable copy of the store on disk,
 * so harnesses can read and write plain Markdown. A file that is already
 * there is never overwritten here: overwriting is always a knowing act.
 */
export const RESEARCH_FOLDER_MARKER = "capinaut.yaml";

/** JSON strings are valid YAML scalars, and safe for any name. */
const yamlString = (value: string) => JSON.stringify(value);

const splitId = (namespaced: string) => {
  const at = namespaced.indexOf(":");
  return at < 0 ? undefined : { provider: namespaced.slice(0, at), id: namespaced.slice(at + 1) };
};

export const dossierMarkdown = (record: DossierRecord): string => {
  const lines = ["---", "kind: dossier", `id: ${record.id}`, `name: ${yamlString(record.name)}`, "issuer:"];
  if (record.lei) lines.push(`  lei: ${record.lei}`);
  for (const issuerId of record.issuerIds) {
    const parts = splitId(issuerId);
    if (parts) lines.push(`  ${parts.provider}: ${yamlString(parts.id)}`);
  }
  lines.push(record.listings.length === 0 ? "listings: []" : "listings:");
  for (const listing of record.listings) {
    lines.push(`  - mic: ${listing.mic}`, `    ticker: ${yamlString(listing.ticker)}`);
    if (listing.isin) lines.push(`    isin: ${listing.isin}`);
    const parts = splitId(listing.listingId);
    if (parts) lines.push(`    ${parts.provider}: ${yamlString(parts.id)}`);
  }
  lines.push("---", "");
  return lines.join("\n");
};

/** Writes `dossiers/<id>/dossier.md`, unless one is already there. */
export const writeDossierFile = (researchFolder: string, record: DossierRecord): "written" | "kept" => {
  mkdirSync(researchFolder, { recursive: true });
  const marker = join(researchFolder, RESEARCH_FOLDER_MARKER);
  if (!existsSync(marker)) writeFileSync(marker, "format: capinaut-research-folder/0\n");
  const folder = join(researchFolder, "dossiers", record.id);
  const file = join(folder, "dossier.md");
  if (existsSync(file)) return "kept";
  mkdirSync(folder, { recursive: true });
  writeFileSync(file, dossierMarkdown(record));
  return "written";
};
