import { type CitationsAtSigning, placeOf, researchPathOf, signedVersionOf, signedVersionPath } from "@capinaut/contracts";
import type { Signature, Signatures } from "./signatures.ts";
import type { Store } from "./store.ts";
import { readThesis } from "./thesis-file.ts";

// The signed versions of a Mandate's Thesis (docs/ui/slice-3.md#6-revise-it): the live one and those before it, with the
// text that was signed and the files it cites as they were then. Those signed here are in the Host's records; one
// signed by hand, or on another Host, is what its file says.

export interface SignedVersion {
  readonly version: number;
  /** Where it's read: the signed file for the live one, else its file in `history/`, there or not. */
  readonly path: string;
  /** What was signed, whatever the file says now. */
  readonly text: string;
  readonly mandatePath: string | undefined;
  readonly signedAt: string | undefined;
  readonly citations: CitationsAtSigning | undefined;
  /** What signing it recorded; none when it wasn't signed on this Host. */
  readonly signature: Signature | undefined;
}

export interface ThesisVersions {
  /** Those of a signed file (`thesis.md`, `thesis-<mandate-slug>.md`), newest first. */
  readonly of: (dossierId: string, thesisPath: string) => ReadonlyArray<SignedVersion>;
  /** The one at a path in `history/`. */
  readonly at: (dossierId: string, path: string) => SignedVersion | undefined;
  /** The one that's live: none when the file isn't signed, or isn't there. */
  readonly live: (dossierId: string, thesisPath: string) => SignedVersion | undefined;
  /** A file as it was when a version was signed, and the version of it History has that as, once it has changed since. */
  readonly fileAsSigned: (signed: SignedVersion, dossierId: string, path: string) => { readonly text: string | undefined; readonly version?: string } | undefined;
}

export const makeThesisVersions = ({ store, signatures }: { readonly store: Store; readonly signatures: Signatures | undefined }): ThesisVersions => {
  const ofText = (path: string, text: string, version: number, signature?: Signature): SignedVersion | undefined => {
    const fields = readThesis(text);
    if (!fields?.signed) return undefined;
    return { version, path, text, mandatePath: fields.mandatePath, signedAt: signature?.signedAt ?? fields.signedAt, citations: fields.citationsAtSigning, signature };
  };

  const of = (dossierId: string, thesisPath: string): ReadonlyArray<SignedVersion> => {
    const records = signatures?.of(dossierId, thesisPath) ?? [];
    const file = store.fileText(dossierId, thesisPath);
    const last = records.at(-1);
    const found = new Map<number, SignedVersion>();
    const add = (signed: SignedVersion | undefined) => signed !== undefined && !found.has(signed.version) && found.set(signed.version, signed);
    for (const record of records) add(ofText(record === last && file !== undefined ? thesisPath : signedVersionPath(thesisPath, record.version), record.text, record.version, record));
    for (const path of store.files(dossierId)) {
      const named = signedVersionOf(path);
      if (named?.thesisPath === thesisPath) add(ofText(path, store.fileText(dossierId, path)!, named.version));
    }
    // With a record, another text in the file is a change outside Sign, not a version.
    if (last === undefined && file !== undefined) add(ofText(thesisPath, file, readThesis(file)?.version ?? Math.max(0, ...found.keys()) + 1));
    return [...found.values()].sort((a, b) => b.version - a.version);
  };

  return {
    of,
    at: (dossierId, path) => {
      const named = signedVersionOf(path);
      return named && of(dossierId, named.thesisPath).find((v) => v.path === path);
    },
    live: (dossierId, thesisPath) => of(dossierId, thesisPath).find((v) => v.path === thesisPath),
    fileAsSigned: ({ signature, signedAt }, dossierId, path) => {
      const named = placeOf(researchPathOf(dossierId, path));
      const versions = store.fileVersions(named.dossierId, named.path);
      // A file the Thesis reaches only through another isn't in the record: as it was that day.
      const heads = signature?.restsOn[researchPathOf(named.dossierId, named.path)] ?? (signature === undefined || signedAt === undefined ? undefined : versions.findLast((v) => v.at <= signedAt)?.heads);
      if (heads === undefined) return undefined;
      const same = (v: { readonly heads: ReadonlyArray<string> }) => v.heads.join() === [...heads].sort().join();
      const index = versions.findIndex(same);
      return { text: store.fileTextAt(named.dossierId, named.path, heads), ...(index >= 0 && index < versions.length - 1 ? { version: versions[index]!.id } : {}) };
    },
  };
};
