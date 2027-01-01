import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import type { MandateRef } from "@capinaut/contracts";
import { isAnalystNoteFile } from "./analyst-notes.ts";
import { listField, readFrontMatter, stringField } from "./front-matter.ts";

// The analyst's Mandates in the research folder's `mandates/`, and the Harness
// Pack's examples, which the Host carries so a folder without any has
// something to start from.

const EXAMPLES = fileURLToPath(new URL("../mandates/", import.meta.url));

const read = (file: string): string | undefined => {
  try {
    return readFileSync(file, "utf8");
  } catch {
    return undefined;
  }
};

/** A Mandate's name: its front matter's `name`, else its file name. */
export const mandateName = (path: string, text: string): string => stringField(readFrontMatter(text), "name") ?? mandateSlug(path);

/** What a Mandate's Theses, proposals and drafts are named with (FORMAT.md §3.1): its file name without `.md`. */
export const mandateSlug = (path: string): string => path.replace(/^mandates\//, "").replace(/\.md$/, "");

const mandatesIn = (folder: string): Array<MandateRef & { readonly text: string }> =>
  (existsSync(folder) ? readdirSync(folder) : [])
    .filter(isAnalystNoteFile)
    .flatMap((file) => {
      const text = read(join(folder, file));
      return text === undefined ? [] : [{ path: `mandates/${file}`, name: mandateName(`mandates/${file}`, text), text }];
    })
    .sort((a, b) => a.name.localeCompare(b.name));

export const listMandates = (researchFolder: string): ReadonlyArray<MandateRef> =>
  mandatesIn(join(researchFolder, "mandates")).map(({ path, name }) => ({ path, name }));

/** The Harness Pack's examples, with their text. */
export const exampleMandates = (): ReadonlyArray<MandateRef & { readonly text: string }> => mandatesIn(EXAMPLES);

/** The first Mandate `dossier.md` names that's there: the company's primary one. */
export const primaryMandate = (researchFolder: string, dossierId: string, mandates: ReadonlyArray<MandateRef>): MandateRef | undefined => {
  const named = listField(readFrontMatter(read(join(researchFolder, "dossiers", dossierId, "dossier.md")) ?? ""), "mandates");
  return named.map((path) => mandates.find((m) => m.path === path)).find((m) => m !== undefined);
};

/** A new Mandate's file, the `n`th try. Its name stays in its Theses' file names, so it's only letters, digits and `-`. */
export const newMandatePath = (name: string, n: number): string => {
  const slug = name.normalize("NFKD").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 60).replace(/-+$/, "") || "mandate";
  return `mandates/${slug}${n === 1 ? "" : `-${n}`}.md`;
};

export const newMandateText = (name: string): string => {
  const title = name.replace(/\s+/g, " ").trim();
  return `---\nkind: mandate\nname: ${JSON.stringify(title)}\n---\n\n# ${title}\n\n`;
};
