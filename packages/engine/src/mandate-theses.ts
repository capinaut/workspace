import { existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { isDraftPath, isMandatePath, isProposalPath, isThesisPath, mandateThesisPath, THESIS_PATH } from "@capinaut/contracts";
import { listField, readFrontMatter } from "./front-matter.ts";
import { mandateSlug } from "./mandates.ts";
import { writeDossierFile } from "./research-folder.ts";
import type { Signatures } from "./signatures.ts";
import type { Store } from "./store.ts";
import { addTo } from "./thesis-edit.ts";
import { readThesis } from "./thesis-file.ts";
import { isOpenProposal } from "./thesis-proposal.ts";

// A Dossier's Mandates, and the file each one's Thesis is signed as (docs/ui/slice-3.md#7-several-mandates, FORMAT.md
// §3.1): `thesis.md` for the primary one, the first `dossier.md` lists, and `thesis-<mandate-slug>.md` for the others.
// A signed file keeps its name, whatever the order is later.

export interface MandateFile {
  /** None for a `thesis.md` that doesn't say whose it is. */
  readonly mandatePath: string | undefined;
  /** The signed file, there or not yet. */
  readonly path: string;
}

export interface MandateTheses {
  /** In `dossier.md`'s order, then those only a Thesis, a draft or an open proposal names. */
  readonly of: (dossierId: string) => ReadonlyArray<MandateFile>;
  /** The file a Mandate's Thesis is, or would be, signed as. */
  readonly fileFor: (dossierId: string, mandatePath: string | undefined) => string;
  /** The signed files there are, or were. */
  readonly files: (dossierId: string) => ReadonlyArray<string>;
  /** Writes a Mandate at the end of `dossier.md`'s `mandates`, after those it has signed Theses for; false when it can't. */
  readonly add: (dossierId: string, mandatePath: string) => boolean;
}

export const makeMandateTheses = ({ store, signatures, researchFolder }: { readonly store: Store; readonly signatures: Signatures | undefined; readonly researchFolder: string }): MandateTheses => {
  const dossierFile = (dossierId: string) => join(researchFolder, "dossiers", dossierId, "dossier.md");
  const read = (file: string) => {
    try {
      return readFileSync(file, "utf8");
    } catch {
      return undefined;
    }
  };

  const listed = (dossierId: string): ReadonlyArray<string> => [...new Set(listField(readFrontMatter(read(dossierFile(dossierId)) ?? ""), "mandates").filter(isMandatePath))];

  const files: MandateTheses["files"] = (dossierId) => [THESIS_PATH, ...store.files(dossierId, { removed: true }).filter((path) => isThesisPath(path) && path !== THESIS_PATH).sort()];
  /** Whose a signed file is: as it was signed, whatever it says since. */
  const ownerOf = (dossierId: string, path: string): string | undefined => {
    const text = signatures?.of(dossierId, path).at(-1)?.text ?? store.fileText(dossierId, path);
    const thesis = text === undefined ? undefined : readThesis(text);
    return thesis?.signed ? thesis.mandatePath : undefined;
  };

  const known = (dossierId: string) => {
    const inFile = listed(dossierId);
    const owned = files(dossierId).flatMap((path) => ownerOf(dossierId, path) ?? []);
    // Drafts first, then proposals.
    const begun = [...store.files(dossierId)].sort().flatMap((path) => {
      const text = isDraftPath(path) || isProposalPath(path) ? store.fileText(dossierId, path) : undefined;
      return text === undefined || (isProposalPath(path) && !isOpenProposal(text)) ? [] : (readThesis(text)?.mandatePath ?? []);
    });
    return { inFile, owned, all: [...new Set([...inFile, ...owned, ...begun])] };
  };

  const fileIn = (dossierId: string, { inFile, all }: ReturnType<typeof known>, mandatePath: string): string => {
    const signed = files(dossierId).find((path) => ownerOf(dossierId, path) === mandatePath);
    if (signed !== undefined) return signed;
    // The first listed that's still in the research folder.
    const primary = inFile.find((path) => existsSync(join(researchFolder, path))) ?? inFile[0] ?? all[0] ?? mandatePath;
    return mandatePath === primary && ownerOf(dossierId, THESIS_PATH) === undefined ? THESIS_PATH : mandateThesisPath(mandateSlug(mandatePath));
  };

  const of: MandateTheses["of"] = (dossierId) => {
    const mandates = known(dossierId);
    const found: Array<MandateFile> = mandates.all.map((mandatePath) => ({ mandatePath, path: fileIn(dossierId, mandates, mandatePath) }));
    return found.some(({ path }) => path === THESIS_PATH) || store.fileText(dossierId, THESIS_PATH) === undefined ? found : [{ mandatePath: undefined, path: THESIS_PATH }, ...found];
  };

  return {
    of,
    files,
    fileFor: (dossierId, mandatePath) => (mandatePath === undefined ? THESIS_PATH : fileIn(dossierId, known(dossierId), mandatePath)),
    add: (dossierId, mandatePath) => {
      const { inFile, owned } = known(dossierId);
      if (inFile.includes(mandatePath)) return true;
      const record = store.dossier(dossierId);
      if (record === undefined) return false;
      const file = dossierFile(dossierId);
      try {
        writeDossierFile(researchFolder, record);
        const text = addTo(readFileSync(file, "utf8"), "mandates", [...owned.filter((path) => path !== mandatePath), mandatePath]);
        // Front matter that isn't YAML the Host can change stays as it is.
        if (!listField(readFrontMatter(text), "mandates").includes(mandatePath)) return false;
        writeFileSync(`${file}.tmp`, text);
        renameSync(`${file}.tmp`, file);
        return true;
      } catch {
        return false;
      }
    },
  };
};
