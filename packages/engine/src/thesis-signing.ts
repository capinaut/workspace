import { createHash } from "node:crypto";
import { existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  type CitationsAtSigning, DossierNotFound, isDraftPath, isProposalPath, isThesisPath, type MandateRef, type NoteAuthor, placeOf, researchPathOf, type SignCheck, type SignProblem,
  type SignThesisPayload, signedVersionPath, SignThesisRefused, type SignThesisResult, type SignWarning,
} from "@capinaut/contracts";
import * as Effect from "effect/Effect";
import { footnotes } from "./citation-check.ts";
import type { CitationHealthService } from "./citation-health.ts";
import type { DeskMarks } from "./desk-marks.ts";
import { numbered } from "./field-notes.ts";
import { listField, readFrontMatter } from "./front-matter.ts";
import { noteNamed } from "./note-home.ts";
import type { MandateTheses } from "./mandate-theses.ts";
import type { ResearchFiles } from "./research-files.ts";
import { RESEARCH_FOLDER_MARKER } from "./research-folder.ts";
import type { FileChange, Signature, Signatures } from "./signatures.ts";
import type { Stamp, Store } from "./store.ts";
import { mandateRef } from "./thesis.ts";
import { setKeys } from "./thesis-edit.ts";
import { readThesis } from "./thesis-file.ts";
import { isOpenProposal } from "./thesis-proposal.ts";
import { incomplete, proseCall, signedText } from "./thesis-sign.ts";

// Sign (docs/ui/slice-3.md#5-sign): what signing a draft, a proposal or a changed signed file would do, and doing it.
// There's one signed Thesis for each of a Dossier's Mandates, in its own file.

/** One mark of a file, for what its citation's check said of it. */
export interface CheckedMark {
  readonly citationId: string;
  readonly at: number;
  /** None when its check hasn't said anything of it. */
  readonly result?: { readonly state: string; readonly detail?: string | undefined; readonly unreachable?: true | undefined } | undefined;
}

export interface ThesisSigning {
  /** What Sign would do; undefined for a file that isn't to be signed. */
  readonly check: (dossierId: string, path: string) => SignCheck | undefined;
  readonly sign: (input: Omit<typeof SignThesisPayload.Type, "requestId">, stamp: Stamp) => Effect.Effect<SignThesisResult, DossierNotFound | SignThesisRefused>;
  /** Puts a signed file changed outside Sign back. */
  readonly restore: (input: { readonly dossierId: string; readonly path: string }, stamp: Stamp) => Effect.Effect<void, DossierNotFound | SignThesisRefused>;
  /** The version that was signed, when the file says something else now. */
  readonly changedSince: (dossierId: string, path: string) => Signature | undefined;
}

export interface ThesisSigningOptions {
  readonly store: Store;
  readonly files: Pick<ResearchFiles, "sync" | "flush" | "read" | "set">;
  readonly signatures: Signatures;
  readonly theses: MandateTheses;
  readonly marks: DeskMarks;
  readonly health: CitationHealthService | undefined;
  readonly researchFolder: string;
  /** The marks of a file whose citations are checked. */
  readonly checked: (dossierId: string, path: string) => ReadonlyArray<CheckedMark>;
  /** What the page would say is wrong with a signed Thesis's text. */
  readonly problemsOf: (text: string) => ReadonlyArray<string>;
  /** The name to suggest the first time. */
  readonly suggestedSigner: () => string;
  readonly now: () => Date;
}

/** `analyst` in the research folder's `capinaut.yaml`: who signs. */
export const readSigner = (researchFolder: string): string | undefined => {
  const file = join(researchFolder, RESEARCH_FOLDER_MARKER);
  if (!existsSync(file)) return undefined;
  const written = /^analyst:[ \t]*(.*?)[ \t]*\r?$/m.exec(readFileSync(file, "utf8"))?.[1] ?? "";
  const quoted = /^(?:"((?:[^"\\]|\\.)*)"|'((?:[^']|'')*)')/.exec(written);
  const name = quoted ? (quoted[1]?.replace(/\\(.)/g, "$1") ?? quoted[2]!.replaceAll("''", "'")) : written.replace(/(^|\s)#.*$/, "");
  return name.trim() || undefined;
};
const writeSigner = (researchFolder: string, name: string) => {
  const file = join(researchFolder, RESEARCH_FOLDER_MARKER);
  const text = existsSync(file) ? readFileSync(file, "utf8") : "format: capinaut-research-folder/0\n";
  const line = `analyst: ${JSON.stringify(name)}`;
  const has = /^analyst:.*?(?=\r?$)/m;
  const now = has.test(text) ? text.replace(has, () => line) : `${text}${text === "" || text.endsWith("\n") ? "" : "\n"}${line}\n`;
  writeFileSync(`${file}.tmp`, now);
  renameSync(`${file}.tmp`, file);
};

const digest = (value: unknown) => createHash("sha256").update(JSON.stringify(value)).digest("hex").slice(0, 32);
const refuse = (reason: SignThesisRefused["reason"]) => new SignThesisRefused({ reason });

export const makeThesisSigning = (options: ThesisSigningOptions): ThesisSigning => {
  const { store, files, signatures, researchFolder, theses } = options;

  const lastOf = (dossierId: string, signedPath: string) => signatures.of(dossierId, signedPath).at(-1);
  const changedSince: ThesisSigning["changedSince"] = (dossierId, path) => {
    const signed = isThesisPath(path) ? lastOf(dossierId, path) : undefined;
    const text = store.fileText(dossierId, path);
    return signed !== undefined && text !== undefined && text !== signed.text ? signed : undefined;
  };

  /** Everything signing a file goes by; undefined when it isn't to be signed. */
  const plan = (dossierId: string, path: string) => {
    const text = store.fileText(dossierId, path);
    const changed = changedSince(dossierId, path);
    if (text === undefined || !(isDraftPath(path) || changed || (isProposalPath(path) && isOpenProposal(text)))) return undefined;
    const fields = readThesis(text);
    const mandatePath = fields?.mandatePath;

    const signedPath = isThesisPath(path) ? path : theses.fileFor(dossierId, mandatePath);

    // What's signed now: as it was signed, whatever the file says since.
    const file = store.fileText(dossierId, signedPath);
    const record = lastOf(dossierId, signedPath);
    const live = file === undefined ? undefined : readThesis(file);
    const signed = record ?? (live?.signed ? { version: live.version, text: file! } : undefined);
    const signedMandate = signed && readThesis(signed.text)?.mandatePath;
    const sameMandate = signedMandate === mandatePath || isThesisPath(path);
    const previous = sameMandate ? signed : undefined;
    const otherMandate: MandateRef | undefined = file !== undefined && !sameMandate && signedMandate !== undefined ? mandateRef(researchFolder, signedMandate) : undefined;
    const earlier = store.files(dossierId).flatMap((p) => {
      const of = /^history\/thesis(-[^/]+)?\.md$/.test(p) ? readThesis(store.fileText(dossierId, p) ?? "") : undefined;
      return of?.version !== undefined && of.mandatePath === mandatePath ? [of.version] : [];
    });
    const highest = Math.max(0, ...earlier, sameMandate ? (live?.version ?? 0) : 0);
    const previousVersion = previous && (previous.version ?? highest + 1);
    const version = Math.max(highest, previousVersion ?? 0) + 1;

    // ---- Its citations
    const counts = { broken: 0, toCheck: 0, unreachable: 0, cannotCheck: 0 };
    const problems: Array<SignProblem> = [];
    const checking = options.health !== undefined && options.health.results(dossierId, path)?.checking !== false;
    for (const { citationId, at, result } of options.checked(dossierId, path)) {
      if (result?.state === "verified" || (result === undefined && checking)) continue;
      const state = result?.state === "broken" || result?.state === "toCheck" ? result.state : result === undefined || result.unreachable ? "unreachable" : "cannotCheck";
      counts[state] += 1;
      if (state !== "cannotCheck") problems.push({ citationId, at, state, detail: result?.detail ?? "Its check didn’t finish." });
    }

    const missing = incomplete(text, fields);
    const warnings: Array<SignWarning> = [];
    const signedAs = (signing: { readonly signedBy: string; readonly signedAt: string }) => {
      const cited = [...footnotes(text).values()].flatMap((f) => {
        const note = f.get("note");
        const place = note === undefined ? undefined : noteNamed(store, note);
        return place?.dossierId === dossierId ? [place.path] : [];
      });
      const from = fields?.fromProposal ?? (isProposalPath(path) ? path : undefined);
      return signedText(text, { company: dossierId, version, citations: counts satisfies CitationsAtSigning, basedOn: from !== undefined ? [from] : isThesisPath(path) ? [] : cited, ...signing });
    };
    if (fields !== undefined) {
      if (fields.objection === undefined) warnings.push({ _tag: "NoObjection" });
      if (!isThesisPath(path)) {
        const against = fields.againstVersion;
        if (previousVersion !== undefined && against !== previousVersion) warnings.push({ _tag: "SignedSince", version: previousVersion, ...(against === undefined ? {} : { against }) });
        if (changedSince(dossierId, signedPath) && previousVersion !== undefined) warnings.push({ _tag: "SignedFileChanged", version: previousVersion });
        if (file !== undefined && signed === undefined) warnings.push({ _tag: "UnsignedFileReplaced" });
      }
      const call = proseCall(text);
      if (call !== undefined && fields.verdict !== undefined && call.verdict !== fields.verdict) warnings.push({ _tag: "ProseVerdict", says: call.verdict, field: fields.verdict });
      if (call?.conviction !== undefined && call.conviction !== fields.conviction) warnings.push({ _tag: "ProseConviction", says: call.conviction, ...(fields.conviction ? { field: fields.conviction } : {}) });
      if (missing.length === 0) for (const message of options.problemsOf(signedAs({ signedBy: "analyst", signedAt: "2027-01-01T00:00:00Z" }))) warnings.push({ _tag: "Lacks", message });
    }

    const seen = digest([text, version, file, problems.map(({ citationId, at, state }) => [citationId, at, state])]);
    return { text, fields, signedPath, file, previous: previous && { version: previousVersion!, text: previous.text }, version, otherMandate, problems, checking, counts, missing, warnings, seen, signedAs };
  };

  /** What a signed text rests on, as it is now. */
  const restsOn = (dossierId: string, text: string): Signature["restsOn"] => {
    const own = (path: string) => researchPathOf(dossierId, path);
    const named = [
      ...[...footnotes(text).values()].flatMap((f) => {
        const [note, calc] = [f.get("note"), f.get("calc")];
        const place = note === undefined ? undefined : noteNamed(store, note);
        return [...(place ? [researchPathOf(place.dossierId, place.path)] : []), ...(calc === undefined ? [] : [own(calc.split("#")[0]!)])];
      }),
      ...listField(readFrontMatter(text), "based_on").map(own),
      readThesis(text)?.mandatePath ?? "",
    ];
    return Object.fromEntries(
      [...new Set(named)].flatMap((path) => {
        const place = placeOf(path);
        const heads = store.fileHeads(place.dossierId, place.path);
        return heads === undefined ? [] : [[path, [...heads]] as const];
      }),
    );
  };

  const changesOf = (dossierId: string, path: string, { text, signedPath, file, previous, fields }: NonNullable<ReturnType<typeof plan>>, signed: string): ReadonlyArray<FileChange> => {
    const changes: Array<FileChange> = [{ path: signedPath, before: file, after: signed }];
    if (previous !== undefined) {
      const name = signedVersionPath(signedPath, previous.version);
      for (let n = 1; ; n++) {
        const kept = numbered(name, n);
        const there = store.fileText(dossierId, kept);
        if (there === undefined) changes.push({ path: kept, after: previous.text });
        // The analyst may have copied it there; another text by that name stays.
        if (there === undefined || there === previous.text) break;
      }
    }
    const proposal = isProposalPath(path) ? path : fields?.fromProposal;
    const proposed = proposal === undefined ? undefined : store.fileText(dossierId, proposal);
    if (proposed !== undefined && isOpenProposal(proposed)) changes.push({ path: proposal!, before: proposed, after: setKeys(proposed, { status: "accepted" }) });
    if (isDraftPath(path)) changes.push({ path, before: text });
    return changes;
  };

  /** What's on disk and what's typed are in the store, and the other way round. */
  const inStep = (dossierId: string) =>
    Effect.gen(function* () {
      if (store.dossier(dossierId) === undefined) return yield* new DossierNotFound({ dossierId });
      yield* Effect.tryPromise({ try: () => signatures.ready(), catch: () => refuse("notWritten") });
      if (!files.flush(dossierId)) return yield* refuse("notWritten");
      files.sync(dossierId);
    });

  return {
    changedSince,

    check: (dossierId, path) => {
      const found = plan(dossierId, path);
      if (found === undefined) return undefined;
      const { signedPath, version, missing, otherMandate, problems, checking, counts, warnings, seen } = found;
      const signer = readSigner(researchFolder);
      return {
        file: signedPath, version, missing, ...(otherMandate ? { otherMandate: { path: otherMandate.path, name: otherMandate.name } } : {}), problems, checking, cannotCheck: counts.cannotCheck, warnings,
        signer: { name: signer ?? options.suggestedSigner(), set: signer !== undefined }, seen,
      };
    },

    sign: ({ dossierId, path, seen, withProblems, signer: given }, stamp) =>
      Effect.gen(function* () {
        yield* inStep(dossierId);
        // A retry of one that was signed, before the Host stopped.
        for (const signedPath of theses.files(dossierId)) {
          const signedBefore = signatures.of(dossierId, signedPath).find((s) => s.request !== undefined && s.request === stamp.requestId);
          if (signedBefore !== undefined) return { path: signedPath, version: signedBefore.version };
        }
        const found = plan(dossierId, path);
        if (found === undefined) return yield* refuse("notOpen");
        if (found.otherMandate !== undefined) return yield* refuse("otherMandate");
        if (found.seen !== seen) return yield* refuse("changed");
        if (found.checking) return yield* refuse("checking");
        if (found.missing.length > 0) return yield* refuse("incomplete");
        if (found.problems.length !== withProblems) return yield* refuse("unconfirmed");
        const known = readSigner(researchFolder);
        const signer = known ?? given?.replace(/\s+/g, " ").trim();
        if (!signer) return yield* refuse("noSigner");

        const signedAt = options.now().toISOString().replace(/\.\d+Z$/, "Z");
        const text = found.signedAs({ signedBy: signer, signedAt });
        const author: NoteAuthor = { _tag: "Analyst", device: stamp.deviceId };
        const { signedPath } = found;
        const changes = changesOf(dossierId, path, found, text);
        yield* Effect.try({
          try: () => {
            if (known === undefined) writeSigner(researchFolder, signer);
            // What's said of its citations now stays with the version, which isn't checked again once it's an earlier one.
            options.health?.startFrom(dossierId, signedVersionPath(signedPath, found.version), path);
            const before = found.previous && signedVersionPath(signedPath, found.previous.version);
            if (before !== undefined && options.health?.results(dossierId, before) === undefined) options.health?.startFrom(dossierId, before, signedPath);
            if (!isThesisPath(path)) options.health?.startFrom(dossierId, signedPath, path);
            signatures.write({
              dossierId, path: signedPath, changes, author,
              signature: { version: found.version, signedAt, device: stamp.deviceId, text, restsOn: restsOn(dossierId, text), from: path, ...(stamp.requestId ? { request: stamp.requestId } : {}) },
            });
          },
          catch: (error) => error,
        }).pipe(
          Effect.tapError((error) => Effect.logWarning(`Couldn't sign ${dossierId}'s Thesis, so nothing was changed: ${String(error)}`)),
          Effect.mapError(() => refuse("notWritten")),
        );
        for (const { path: gone } of changes) if (isDraftPath(gone) || isProposalPath(gone)) options.marks.set(dossierId, gone, undefined);
        return { path: signedPath, version: found.version };
      }),

    restore: ({ dossierId, path }, stamp) =>
      Effect.gen(function* () {
        yield* inStep(dossierId);
        const signed = isThesisPath(path) ? lastOf(dossierId, path) : undefined;
        if (signed === undefined) return yield* refuse("notOpen");
        yield* Effect.try({ try: () => files.set(dossierId, path, signed.text, { _tag: "Analyst", device: stamp.deviceId }), catch: () => refuse("notWritten") });
      }),
  };
};
