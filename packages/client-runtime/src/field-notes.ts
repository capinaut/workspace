import {
  type AnalystNotesView, type CaptureFieldNotePayload, type CaptureFieldNoteResult, type Citation, codeAt, type CompanyMatch, FIELD_NOTE_TYPES, type FieldNoteInfo, type FieldNotesView, type FieldNoteSummary, type FieldNoteType,
  footnoteDefinitions, type NoteCompany, type RequestId,
} from "@capinaut/contracts";
import { analystNoteProblem, findAnalystNotes, type FoundAnalystNote } from "./analyst-notes.ts";
import { newRequestId } from "./command.ts";

// Field Notes on a Client (docs/ui/slice-2.md#9-field-note-capture): what the
// capture overlay needs before it saves, how a save that fails keeps the note
// to one, and what ⌘K and the note itself say.

/** The kinds the overlay offers, in its order. */
export const FIELD_NOTE_KINDS = Object.entries(FIELD_NOTE_TYPES).map(([type, label]) => ({ type: type as FieldNoteType, label }));

export const fieldNoteKind = (type: FieldNoteType | undefined): string => (type === undefined ? "Field Note" : FIELD_NOTE_TYPES[type]);

/** When it happened, on the analyst's calendar and clock; undefined when the note doesn't say. */
export const fieldNoteWhen = ({ date, happenedAt }: Pick<FieldNoteSummary, "date" | "happenedAt">, locale?: string): string | undefined => {
  if (date === undefined) return undefined;
  const [year, month, day] = date.split("-").map(Number);
  const shown = new Intl.DateTimeFormat(locale, { dateStyle: "long" }).format(new Date(year!, month! - 1, day));
  if (happenedAt === undefined) return shown;
  return new Intl.DateTimeFormat(locale, { dateStyle: "long", timeStyle: "short" }).format(new Date(happenedAt));
};

export interface FoundFieldNote {
  readonly note: FieldNoteSummary;
  readonly deleted: boolean;
}

/** The Field Notes with every word typed in their title, company, kind, day or file name: those there, then deleted ones. Nothing typed: the latest. */
export const findFieldNotes = (view: FieldNotesView | undefined, query: string): ReadonlyArray<FoundFieldNote> => {
  if (view === undefined) return [];
  const words = query.toLowerCase().split(/\s+/).filter((w) => w !== "");
  const holds = (note: FieldNoteSummary) => {
    const text = [note.title, note.path, note.dossierId, note.dossierName, fieldNoteKind(note.type), note.date ?? ""].join("\n").toLowerCase();
    return words.every((w) => text.includes(w));
  };
  return [
    ...view.notes.filter(holds).map((note) => ({ note, deleted: false })),
    ...(words.length === 0 ? [] : view.deleted.filter(holds).map((note) => ({ note, deleted: true }))),
  ];
};

export type FoundYourNote = ({ readonly kind: "analyst" } & FoundAnalystNote) | ({ readonly kind: "field" } & FoundFieldNote);

/** Analyst notes and Field Notes together, as ⌘K lists them: the last written first, then deleted ones. */
export const findYourNotes = (analyst: AnalystNotesView | undefined, fields: FieldNotesView | undefined, query: string): ReadonlyArray<FoundYourNote> =>
  [
    ...findAnalystNotes(analyst, query).map((f) => ({ kind: "analyst" as const, ...f })),
    ...findFieldNotes(fields, query).map((f) => ({ kind: "field" as const, ...f })),
  ].sort((a, b) => Number(a.deleted) - Number(b.deleted) || Date.parse(b.note.writtenAt) - Date.parse(a.note.writtenAt));

/** Why the Host didn't change or delete a Field Note. */
export const fieldNoteProblem = analystNoteProblem;

/** On a private note: what sessions may still read of it, in the footnotes of notes that cite it. None when those say only its kind and day, as the Host writes them. */
export const privateCitedLine = (citedBy: FieldNoteInfo["citedBy"]): string | undefined => {
  const telling = citedBy.filter((note) => note.keepsWords);
  if (telling.length === 0) return undefined;
  const cites = telling.length === 1 ? `${telling[0]!.title} cites this note, and its footnote` : `${telling.length} notes cite this one, and their footnotes`;
  return `${cites} may hold some of its words. Sessions can read those.`;
};

// ---- Capture --------------------------------------------------------------------

export type CaptureCompany = CaptureFieldNotePayload["company"];

/** A moment as `datetime-local` takes it: the analyst's own clock, to the minute. */
export const localMinute = (at: Date): string => {
  const two = (n: number) => String(n).padStart(2, "0");
  return `${at.getFullYear()}-${two(at.getMonth() + 1)}-${two(at.getDate())}T${two(at.getHours())}:${two(at.getMinutes())}`;
};

/** When it happened, as the Host takes it: the analyst's day, and the time in UTC. Undefined when it isn't a moment. */
export const captureWhen = (local: string): { readonly date: string; readonly happenedAt: string } | undefined => {
  const day = /^(\d{4}-\d{2}-\d{2})T\d{2}:\d{2}/.exec(local)?.[1];
  const at = new Date(local);
  return day === undefined || Number.isNaN(at.getTime()) ? undefined : { date: day, happenedAt: at.toISOString() };
};

/** What's missing before a capture can be saved; undefined when nothing is. */
export const captureBlocked = ({ company, when, text }: { readonly company: CaptureCompany | undefined; readonly when: string; readonly text: string }): string | undefined =>
  company === undefined
    ? "Choose the company it’s about."
    : captureWhen(when) === undefined
      ? "Say when it happened."
      : text.trim() === ""
        ? "Write the note first."
        : undefined;

/** Whether a note cites calcs, which its footnotes name from its own Dossier: under another company they'd be another's. */
export const citesCalcs = (text: string): boolean => footnoteDefinitions(text).some((d) => /^calc=/.test(text.slice(d.bodyFrom, d.to)));

/** A draft's footnotes, for its marks' numbers and titles. The Host checks them once the note is saved. */
export const draftCitations = (text: string): ReadonlyArray<Citation> => {
  const inCode = codeAt(text);
  const order = [...new Set([...text.matchAll(/\[\^([A-Za-z0-9][A-Za-z0-9_-]*)\](?!:)/g)].filter((m) => !inCode(m.index)).map((m) => m[1]!))];
  return footnoteDefinitions(text).map((d) => {
    const block = text.slice(d.bodyFrom, d.to).trim();
    const kind = /^(provider|calc|note|analyst)=/.exec(block)?.[1] as Citation["kind"] | undefined;
    return { id: d.label, number: order.indexOf(d.label) + 1, kind: kind ?? "other", fields: {}, text: block };
  });
};

export interface CaptureMatch {
  readonly name: string;
  readonly company: CaptureCompany;
  readonly detail: string;
}

/**
 * What a company search offers the overlay: those with a Dossier first. `here`: the Dossiers on this
 * Host, which are offered by name or id with no Data Provider needed.
 */
export const companyMatchesFor = (
  matches: ReadonlyArray<CompanyMatch>,
  here: { readonly dossiers: ReadonlyArray<NoteCompany>; readonly query: string } = { dossiers: [], query: "" },
): ReadonlyArray<CaptureMatch> => {
  const typed = here.query.trim().toLowerCase();
  const local = here.dossiers.filter((d) => `${d.dossierId} ${d.name}`.toLowerCase().includes(typed));
  const isLocal = new Set(local.map((d) => d.dossierId));
  const listed = (m: CompanyMatch) => (m.listings[0] ? `${m.listings[0].ticker} · ${m.listings[0].mic}` : (m.country ?? m.provider));
  return [
    ...local.map((d) => ({ name: d.name, company: { dossierId: d.dossierId }, detail: d.dossierId })),
    ...matches.flatMap((m) => (m.dossierId === undefined || isLocal.has(m.dossierId) ? [] : [{ name: m.name, company: { dossierId: m.dossierId }, detail: m.dossierId }])),
    ...matches.flatMap((m) =>
      m.dossierId !== undefined
        ? []
        : [{ name: m.name, company: { issuerId: m.issuerId, ...(m.listings[0] ? { listingId: m.listings[0].listingId } : {}) }, detail: `${listed(m)} · no Dossier yet` }],
    ),
  ];
};

export type CaptureInput = Omit<CaptureFieldNotePayload, "requestId">;

/**
 * - `writing`: it can be typed and saved; `problem` is why the last save didn't make the note.
 * - `saving`: it's on its way.
 * - `unknown`: the Host was lost while it was on its way, so the note may be saved or not. It isn't
 *   changed until that's known: saving again sends the same note, which the Host makes once.
 */
export type CaptureState = { readonly state: "writing"; readonly problem?: string } | { readonly state: "saving" } | { readonly state: "unknown" };

export interface FieldNoteCapture {
  readonly getSnapshot: () => CaptureState;
  readonly subscribe: (listener: () => void) => () => void;
  /** Where the note is once it's saved; undefined when it isn't (the state says why). */
  readonly save: (input: CaptureInput) => Promise<CaptureFieldNoteResult | undefined>;
}

const captureProblem = (error: { readonly _tag: string }): string => {
  switch (error._tag) {
    case "ProvidersFailed":
      return "The Data Provider didn’t answer, so the company’s Dossier couldn’t be created. The note is still here: try again.";
    case "DataProvidersNotSetUp":
      return "The Host has no Data Provider to create this company’s Dossier from. Choose a company with a Dossier.";
    case "DossierNotFound":
      return "That company has no Dossier on this Host any more. Choose it again.";
    default:
      return "The Host couldn’t save the note. It’s still here: try again.";
  }
};

export const makeFieldNoteCapture = (
  send: (
    payload: CaptureInput & { readonly requestId: RequestId },
  ) => Promise<{ readonly ok: true; readonly value: CaptureFieldNoteResult } | { readonly ok: false; readonly error: { readonly _tag: string } }>,
): FieldNoteCapture => {
  const listeners = new Set<() => void>();
  let snapshot: CaptureState = { state: "writing" };
  const set = (next: CaptureState) => {
    snapshot = next;
    for (const listener of listeners) listener();
  };
  let pending: (CaptureInput & { readonly requestId: RequestId }) | undefined;
  return {
    getSnapshot: () => snapshot,
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    save: async (input) => {
      if (snapshot.state === "saving") return undefined;
      pending = snapshot.state === "unknown" && pending !== undefined ? pending : { ...input, requestId: newRequestId() };
      set({ state: "saving" });
      const result = await send(pending).catch(() => ({ ok: false as const, error: { _tag: "Defect" } }));
      if (result.ok) {
        pending = undefined;
        set({ state: "writing" });
        return result.value;
      }
      set(result.error._tag === "Disconnected" ? { state: "unknown" } : { state: "writing", problem: captureProblem(result.error) });
      return undefined;
    },
  };
};
