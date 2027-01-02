import {
  type Desk, type DismissProposalPayload, DossierNotFound, type EditThesisDraftPayload, type EditThesisDraftResult, isDraftPath, isMandatePath, isProposalPath, isThesisPath, MandateNotFound,
  type MarkDeskItemPayload, type NoteAuthor, type ReplaceThesisDraftPayload, type StartThesisDraftPayload, type TextChange, ThesisDraftEditRefused,
} from "@capinaut/contracts";
import * as Effect from "effect/Effect";
import type { CitationHealthService } from "./citation-health.ts";
import type { DeskMarks } from "./desk-marks.ts";
import { mandateSlug } from "./mandates.ts";
import type { Stamp, Store } from "./store.ts";
import { mandateRef } from "./thesis.ts";
import { answersIn, answersMissing, blankDraft, changedFrom, deskItems, deskParts, deskPrint, draftOfProposal, draftOfSigned, isEdited, listItemsOf } from "./thesis-desk.ts";
import { type Answered, confirmItems, editThesis, highestIds, nextItemId, setKeys, withAnswers } from "./thesis-edit.ts";
import { readThesis } from "./thesis-file.ts";
import { isOpenProposal } from "./thesis-proposal.ts";
import type { MandateTheses } from "./mandate-theses.ts";
import type { ThesisVersions } from "./thesis-versions.ts";

// The analyst's draft of a Thesis (docs/ui/slice-3.md#3-the-review-desk, FORMAT.md §3.7): made from a proposal or from
// blank, changed a field at a time, and discarded; and what the desk shows of it. One for each Dossier and Mandate.

type Input<P extends { readonly requestId: unknown }> = Omit<P, "requestId">;

export interface ThesisDrafts {
  /** The desk of an open proposal or a draft. */
  readonly desk: (dossierId: string, path: string, text: string) => Desk;
  readonly start: (input: Input<typeof StartThesisDraftPayload.Type>, stamp: Stamp) => Effect.Effect<{ readonly path: string }, DossierNotFound | MandateNotFound | ThesisDraftEditRefused>;
  /** Puts a proposal in the place of the draft for its Mandate, with the analyst's answers. */
  readonly replace: (input: Input<typeof ReplaceThesisDraftPayload.Type>, stamp: Stamp) => Effect.Effect<{ readonly path: string }, DossierNotFound | ThesisDraftEditRefused>;
  /**
   * A session's new proposal (`path`) has passed the Host's check. Until the analyst has edited, it takes the place of
   * the one before (`previous`, else the Mandate's newest), at its path, and a draft with only their answers is made
   * from it again; once they have, or with none before, it stays where it is. `answers` are those it was given, which it has even if the agent left one out. Says where it is now.
   */
  readonly arrived: (input: { readonly dossierId: string; readonly path: string; readonly previous?: string | undefined; readonly answers?: ReadonlyArray<Answered>; readonly by: NoteAuthor }) => string;
  readonly edit: (input: Input<typeof EditThesisDraftPayload.Type>, stamp: Stamp) => Effect.Effect<EditThesisDraftResult, DossierNotFound | ThesisDraftEditRefused>;
  readonly mark: (input: Input<typeof MarkDeskItemPayload.Type>, stamp: Stamp) => Effect.Effect<void, DossierNotFound | ThesisDraftEditRefused>;
  readonly discard: (input: { readonly dossierId: string; readonly path: string }, stamp: Stamp) => Effect.Effect<void, DossierNotFound | ThesisDraftEditRefused>;
  readonly dismiss: (input: Input<typeof DismissProposalPayload.Type>, stamp: Stamp) => Effect.Effect<void, DossierNotFound | ThesisDraftEditRefused>;
}

export interface ThesisDraftsOptions {
  readonly store: Store;
  readonly marks: DeskMarks;
  readonly health: CitationHealthService | undefined;
  readonly versions: ThesisVersions;
  readonly theses: MandateTheses;
  readonly researchFolder: string;
  /** Makes a file, or a deleted one again; false when there's one by that name. `by`: whose words are in it, when they aren't the analyst's. */
  readonly create: (dossierId: string, path: string, text: string, stamp: Stamp, by?: NoteAuthor) => boolean;
  /** Changes the file as it is now, as the analyst's. */
  readonly change: (dossierId: string, path: string, changes: ReadonlyArray<TextChange>, stamp: Stamp) => void;
  readonly rewrite: (dossierId: string, path: string, text: string, by: NoteAuthor, stamp?: Stamp) => void;
  readonly remove: (dossierId: string, path: string, by: NoteAuthor) => void;
  /** Whether a proposal can be shown (`Sessions.offers`). */
  readonly offered: (dossierId: string, path: string) => boolean;
  /** The session that wrote a proposal, and the last one it wrote. */
  readonly draftedBy: (dossierId: string, path: string) => { readonly sessionId: string; readonly proposalPath: string } | undefined;
  readonly today: () => string;
}

/** The draft for a Mandate: one for each. */
export const draftPath = (mandatePath: string) => `drafts/thesis-${mandateSlug(mandatePath)}.md`;
const analyst = (stamp: Stamp): NoteAuthor => ({ _tag: "Analyst", device: stamp.deviceId });
const refuse = (reason: ThesisDraftEditRefused["reason"], path?: string) => new ThesisDraftEditRefused({ reason, ...(path ? { draftPath: path } : {}) });

export const makeThesisDrafts = (options: ThesisDraftsOptions): ThesisDrafts => {
  const { store, marks } = options;

  const dossierOf = (dossierId: string) => {
    const record = store.dossier(dossierId);
    return record === undefined ? Effect.fail(new DossierNotFound({ dossierId })) : Effect.succeed(record);
  };
  /** A proposal waiting for the analyst, or a draft, as it is now. */
  const openAt = (dossierId: string, path: string, kinds: ReadonlyArray<"proposal" | "draft">) =>
    Effect.gen(function* () {
      yield* dossierOf(dossierId);
      const text = store.fileText(dossierId, path);
      const there = text !== undefined && ((kinds.includes("draft") && isDraftPath(path)) || (kinds.includes("proposal") && isProposalPath(path) && isOpenProposal(text)));
      return there ? text : yield* refuse("notOpen");
    });

  /** The signed Thesis for a Mandate, and its earlier versions: their items' ids are taken. */
  const signedFor = (dossierId: string, mandatePath: string) =>
    store
      .files(dossierId)
      .filter((path) => /^(history\/)?thesis(-[^/]+)?\.md$/.test(path))
      .flatMap((path) => {
        const text = store.fileText(dossierId, path) ?? "";
        const fields = readThesis(text);
        return fields?.signed && fields.mandatePath === mandatePath ? [{ path, text, version: fields.version }] : [];
      });

  const draftOf = (dossierId: string, mandatePath: string | undefined) => {
    const path = mandatePath === undefined ? undefined : draftPath(mandatePath);
    const text = path === undefined ? undefined : store.fileText(dossierId, path);
    return path === undefined || text === undefined ? undefined : { path, text, fromProposal: readThesis(text)?.fromProposal };
  };
  /** A proposal as it is, or was when it was deleted. */
  const proposalText = (dossierId: string, path: string) => store.fileText(dossierId, path) ?? store.removedText(dossierId, path);

  /** Who wrote a proposal: what's taken from it into a draft stays theirs, and only what the analyst changes is shown as the analyst's. */
  const writerOf = (dossierId: string, path: string) => store.authorship(dossierId, path).find((r) => r.author._tag === "Agent")?.author;

  /** Makes the analyst's draft again from another proposal, with their answers. What they'd said is right still is where it says the same. */
  const remake = (dossierId: string, draft: { readonly path: string; readonly text: string }, proposal: { readonly path: string; readonly text: string }, by: NoteAuthor, stamp?: Stamp) => {
    const record = marks.of(dossierId, draft.path);
    const right = { ...marks.of(dossierId, proposal.path).right, ...record.right };
    const same = deskParts(proposal.text).filter((part) => right[part.key] === deskPrint(part)).map((part) => part.key);
    const text = withAnswers(draftOfProposal(proposal.text, proposal.path, same), answersIn(draft.text));
    options.health?.startFrom(dossierId, draft.path, proposal.path);
    marks.set(dossierId, draft.path, { right: Object.fromEntries(same.map((key) => [key, right[key]!])), highest: highestIds([draft.text, text], record.highest) });
    options.rewrite(dossierId, draft.path, text, by, stamp);
  };

  return {
    desk: (dossierId, path, text) => {
      const fields = readThesis(text);
      const { right } = marks.of(dossierId, path);
      if (isDraftPath(path)) {
        const from = fields?.fromProposal;
        // From no proposal, it revises the signed version it says it's against, or starts from blank.
        const revises = from === undefined ? options.versions.of(dossierId, options.theses.fileFor(dossierId, fields?.mandatePath)).find((v) => v.version === fields?.againstVersion && v.mandatePath === fields?.mandatePath) : undefined;
        const items = deskItems(text, from === undefined ? (revises?.text ?? null) : (proposalText(dossierId, from) ?? null), right, revises !== undefined);
        const session = from === undefined ? undefined : options.draftedBy(dossierId, from);
        if (revises !== undefined && items.some((i) => i.state === "signed")) return { items, revises: { version: revises.version, changed: changedFrom(text, revises.text) } };
        if (session === undefined) return { items };
        return { items, redraft: { sessionId: session.sessionId, answers: answersMissing(text, proposalText(dossierId, session.proposalPath) ?? "").length, edited: isEdited(text, proposalText(dossierId, from!)) } };
      }
      const draft = draftOf(dossierId, fields?.mandatePath);
      return { items: deskItems(text, undefined, right), ...(draft !== undefined && draft.fromProposal !== path ? { otherDraft: draft.path } : {}) };
    },

    start: ({ dossierId, from }, stamp) =>
      Effect.gen(function* () {
        const { name } = yield* dossierOf(dossierId);
        const proposal = from._tag === "Proposal" ? yield* openAt(dossierId, from.path, ["proposal"]) : undefined;
        const live = from._tag === "Signed" ? options.versions.live(dossierId, from.path) : undefined;
        if (from._tag === "Signed" && live === undefined) return yield* refuse("notOpen");
        const mandatePath = from._tag === "Blank" ? from.mandatePath : live !== undefined ? live.mandatePath : readThesis(proposal!)?.mandatePath;
        // The file's name comes from it: nothing but a file directly in `mandates/`.
        if (mandatePath === undefined || !isMandatePath(mandatePath)) return yield* from._tag === "Blank" ? new MandateNotFound({ mandatePath: from.mandatePath }) : refuse("unreadable");
        if (from._tag === "Blank" && !mandateRef(options.researchFolder, mandatePath).found) return yield* new MandateNotFound({ mandatePath });
        const existing = draftOf(dossierId, mandatePath);
        if (existing !== undefined) {
          const same = from._tag === "Proposal" ? existing.fromProposal === from.path : live !== undefined && existing.fromProposal === undefined && readThesis(existing.text)?.againstVersion === live.version;
          return same ? { path: existing.path } : yield* refuse("draftExists", existing.path);
        }
        const path = draftPath(mandatePath);
        const signed = signedFor(dossierId, mandatePath);
        const { right } = from._tag === "Proposal" ? marks.of(dossierId, from.path) : { right: {} };
        const text =
          from._tag === "Proposal"
            ? draftOfProposal(proposal!, from.path, Object.keys(right))
            : live !== undefined
              ? draftOfSigned(live.text, live.version)
              : blankDraft({ dossierId, name, mandatePath, againstVersion: signed.find((s) => isThesisPath(s.path))?.version });
        if (readThesis(text)?.kind !== "thesis-draft") return yield* refuse("unreadable");
        // Before the file is there, so it never shows without them.
        if (from._tag !== "Blank") options.health?.startFrom(dossierId, path, from.path);
        // Starting one under a Mandate the Dossier doesn't list adds it there; a draft is made all the same when it can't be.
        options.theses.add(dossierId, mandatePath);
        marks.set(dossierId, path, { right, highest: highestIds([text, ...signed.map((s) => s.text)]) });
        return options.create(dossierId, path, text, stamp, from._tag === "Proposal" ? writerOf(dossierId, from.path) : undefined) ? { path } : yield* refuse("draftExists", path);
      }),

    replace: ({ dossierId, path }, stamp) =>
      Effect.gen(function* () {
        const text = yield* openAt(dossierId, path, ["proposal"]);
        const draft = draftOf(dossierId, readThesis(text)?.mandatePath);
        if (draft === undefined) return yield* refuse("notOpen");
        const { fromProposal: from } = draft;
        if (from === path) return { path: draft.path };
        remake(dossierId, draft, { path, text }, writerOf(dossierId, path) ?? analyst(stamp), stamp);
        // The one it was made from would wait again, though the analyst has gone on from it.
        const before = from === undefined ? undefined : store.fileText(dossierId, from);
        if (before !== undefined && isOpenProposal(before)) options.rewrite(dossierId, from!, setKeys(before, { status: "dismissed", dismiss_reason: `Replaced by ${path}` }), analyst(stamp));
        return { path: draft.path };
      }),

    arrived: ({ dossierId, path, previous, answers = [], by }) => {
      const wrote = store.fileText(dossierId, path);
      const mandatePath = wrote === undefined ? undefined : readThesis(wrote)?.mandatePath;
      if (wrote === undefined || mandatePath === undefined) return path;
      const text = withAnswers(wrote, answers);
      const draft = draftOf(dossierId, mandatePath);
      const edited = draft !== undefined && isEdited(draft.text, draft.fromProposal === undefined ? undefined : proposalText(dossierId, draft.fromProposal));
      const waits = (other: string | undefined): other is string => {
        const there = other === undefined || other === path ? undefined : store.fileText(dossierId, other);
        return there !== undefined && isOpenProposal(there) && readThesis(there)?.mandatePath === mandatePath && options.offered(dossierId, other!);
      };
      const newest = () => store.files(dossierId).filter((p) => isProposalPath(p) && waits(p)).sort((a, b) => (store.fileHistory(dossierId, b).at(-1)?.at ?? "").localeCompare(store.fileHistory(dossierId, a).at(-1)?.at ?? ""))[0];
      // The one under an edited draft stays as it was; one of this session's the analyst hasn't taken up doesn't.
      const before = edited ? (waits(previous) && previous !== draft.fromProposal ? previous : undefined) : draft !== undefined ? (waits(draft.fromProposal) ? draft.fromProposal : undefined) : waits(previous) ? previous : newest();
      if (before === undefined) {
        if (text !== wrote) options.rewrite(dossierId, path, text, by);
        return path;
      }
      options.health?.startFrom(dossierId, before, path);
      options.rewrite(dossierId, before, text, by);
      if (draft?.fromProposal === before) remake(dossierId, draft, { path: before, text }, by);
      options.remove(dossierId, path, by);
      return before;
    },

    edit: ({ dossierId, path, edit }, stamp) =>
      Effect.gen(function* () {
        const text = yield* openAt(dossierId, path, ["draft"]);
        // A retry of an edit already made: made again, it could undo another since, or add a second item.
        if (stamp.requestId && store.madeFor(dossierId, path, [], stamp.requestId) !== undefined) return {};
        const record = marks.of(dossierId, path);
        const highest = highestIds([text], record.highest);
        const id = edit._tag === "AddItem" ? nextItemId(edit.list, highest) : undefined;
        const made = editThesis(text, edit, { ...(id === undefined ? {} : { newId: id }), today: options.today() });
        if (!made.ok) return yield* refuse(made.reason);
        if (edit._tag === "AddItem" || edit._tag === "RemoveItem") marks.set(dossierId, path, { ...record, highest: highestIds([text], id === undefined ? highest : { ...highest, [edit.list]: highest[edit.list] + 1 }) });
        if (made.changes.length > 0) options.change(dossierId, path, made.changes, stamp);
        return id === undefined ? {} : { id };
      }),

    mark: ({ dossierId, path, key, right }, stamp) =>
      Effect.gen(function* () {
        const text = yield* openAt(dossierId, path, ["proposal", "draft"]);
        const part = deskParts(text).find((p) => p.key === key);
        if (part === undefined || part.kind === "question") return yield* refuse("notFound");
        const record = marks.of(dossierId, path);
        const { [key]: _, ...others } = record.right;
        marks.set(dossierId, path, { ...record, right: right ? { ...others, [key]: deskPrint(part) } : others });
        // In a proposal the flag stays as the agent wrote it, and goes when the draft is made.
        const changes = right && isDraftPath(path) ? confirmItems(text, listItemsOf([key])) : [];
        if (changes.length > 0) options.change(dossierId, path, changes, stamp);
      }),

    discard: ({ dossierId, path }, stamp) =>
      Effect.gen(function* () {
        yield* dossierOf(dossierId);
        if (!isDraftPath(path)) return yield* refuse("notOpen");
        if (store.fileText(dossierId, path) !== undefined) options.remove(dossierId, path, analyst(stamp));
        marks.set(dossierId, path, undefined);
      }),

    dismiss: ({ dossierId, path, reason }, stamp) =>
      Effect.gen(function* () {
        const text = yield* openAt(dossierId, path, ["proposal"]);
        const why = reason?.replace(/\s+/g, " ").trim();
        const dismissed = setKeys(text, { status: "dismissed", ...(why ? { dismiss_reason: why } : {}) });
        if (isOpenProposal(dismissed)) return yield* refuse("unreadable");
        options.rewrite(dossierId, path, dismissed, analyst(stamp), stamp);
        marks.set(dossierId, path, undefined);
      }),
  };
};
