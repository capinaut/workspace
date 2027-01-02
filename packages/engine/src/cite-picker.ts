import { existsSync, readFileSync, readdirSync } from "node:fs";
import { basename, join } from "node:path";
import {
  type AddCitationRefused,
  ANALYST_NOTES,
  calcRefOf,
  type CiteCandidate,
  type CiteCandidates,
  type CiteCandidatesPayload,
  type CitationPick,
  type CitedPassage,
  type CitePick,
  describeLocator,
  FIELD_NOTES,
  isFieldNote,
  lineBreakOf,
  LOCATOR_KEYS,
  locatorOf,
  isProposalPath,
  THESIS_PATH,
  placeOf,
  QUOTE_LIMIT,
  quoteLength,
  quoteOfSelection,
  quotePlaces,
  researchPathOf,
  type TextChange,
} from "@capinaut/contracts";
import { formatFields } from "@capinaut/gateway";
import { dossiersOf, isAnalystNoteFile, isCalcFile, isReadablePath } from "./analyst-notes.ts";
import { analystNameOf } from "./analyst-name.ts";
import {
  type Checker,
  type DocumentReader,
  calcRowsOf,
  footnotes,
  inputsCiting,
  isDataset,
  makeChecker,
  markersIn,
  noProviders,
  numbersIn,
  pagesOf,
  placeQuote,
  rowValue,
  showsFigure,
  withoutPageMarks,
} from "./citation-check.ts";
import { keyRank, nextLabel, type PickedLabel, relocate, sameFields, sourceBlocks, type SourceField, type Spot, spotFields } from "./citation-fix.ts";
import { type CitationHealthService, FLAGGED, markerResult } from "./citation-health.ts";
import { fieldNoteFootnote, isPrivateFile } from "./field-notes.ts";
import { readFrontMatter, stringField } from "./front-matter.ts";
import { noteNamed, noteTitle } from "./note-home.ts";
import { parseCitations } from "./notes.ts";
import { isSignedOrDraft } from "./session-kinds.ts";
import type { Store } from "./store.ts";

/** Files whose sources aren't offered: proposals, drafts, earlier versions, Decisions and other Mandates' Theses repeat what `thesis.md` and the notes have. */
const repeatsThesis = (path: string) => isProposalPath(path) || (isSignedOrDraft(path) && path !== THESIS_PATH);

// The cite picker (docs/ui/slice-2.md#6-the-cite-picker): what it offers, only
// what's recorded, ranked by a figure; and what a pick writes, by the naming
// rules of workspace#54 (rule 13): the next label of its kind, a calc row's
// id, an identical source reused, existing labels never renamed.

export interface CitePickerOptions {
  readonly store: Store;
  /** Checks which recorded sources show the figure. Undefined when the Host has no Data Providers. */
  readonly reader: DocumentReader | undefined;
  readonly health: CitationHealthService | undefined;
  /** Where Analyst notes (`notes/`) are. */
  readonly researchFolder: string;
  /** Who My own statement names: the Host's setting; without one, `analystNameOf` finds a name. */
  readonly analyst?: string | undefined;
  readonly now?: () => Date;
}

/** A source block a pick writes: its kind (the first key) and its body, `key=value; …`. */
export interface PickedSource {
  readonly kind: "provider" | "calc" | "note" | "analyst";
  readonly body: string;
  /** What the picker calls it. */
  readonly title: string;
}

export interface CitePicker {
  /** Undefined when the note, or the footnote being fixed, isn't there. */
  readonly candidates: (payload: CiteCandidatesPayload) => Promise<CiteCandidates | undefined>;
  /** The source block a pick names, as it would go into `file` (none: a Field Note not saved yet); undefined when it names nothing recorded, or can't go there. */
  readonly source: (dossierId: string, pick: CitePick, file?: string) => PickedSource | undefined;
  /**
   * The source block Add citation writes into `file`: the one a pick names, or
   * one quoting a passage of a recorded source's document, found in the
   * document where it was selected. Else why it can't be cited.
   */
  readonly toAdd: (dossierId: string, pick: CitationPick, file?: string) => Promise<Picked>;
}

/** Why a pick or a passage can't be cited (`AddCitationRefused.reason`). */
export type PickRefused = Extract<AddCitationRefused["reason"], "notRecorded" | "tooLong" | "notInDocument" | "unreachable" | "repeated">;

/** What Add citation writes, or why it won't. */
export type Picked = { readonly ok: true; readonly source: PickedSource } | { readonly ok: false; readonly reason: PickRefused };

/** Where in its document a source points: a passage's own spot replaces them all. */
const LOCATION = new Set(LOCATOR_KEYS);
/** How the source's text was produced: a translation's isn't the original's, which the quote is of. */
const ORIGIN = new Set(["origin", "method", "from_lang", "to_lang"]);

/** Keys a copied source leaves behind: the quote is of another passage, and two copies quoting differently are the same source. */
const QUOTES = new Set(["x_quote", "quote"]);
const unquoted = <F extends { readonly key: string }>(fields: ReadonlyArray<F>): Array<F> => fields.filter((f) => !QUOTES.has(f.key));
const unquotedMap = (fields: Iterable<readonly [string, string]>): Map<string, string> => new Map([...fields].filter(([key]) => !QUOTES.has(key)));
const GROUPS = ["source", "calc", "note"] as const;

/** `calcs/2026-12-08-business-model.md` → `2026-12-08-business-model`. */
const fileName = (path: string) => {
  const at = placeOf(path);
  const name = basename(at.path, ".md");
  // From an Analyst note, which can name several companies: whose it is.
  return at.dossierId === ANALYST_NOTES ? name : `${at.dossierId} · ${name}`;
};

/** Where in its document a source points (`describeLocator`, "p. 107"); nothing for no locator. */
const whereOf = (fields: ReadonlyMap<string, string>) => {
  const locator = locatorOf(fields);
  return locator === undefined ? "" : describeLocator(locator);
};

/** What the picker calls a recorded source: its title, else its document, dataset or web page, else its label. */
const titleOf = (fields: ReadonlyMap<string, string>, label: string) =>
  fields.get("title") ?? fields.get("doc") ?? fields.get("dataset") ?? fields.get("url") ?? label;

const bodyOf = (text: string, fields: ReadonlyArray<SourceField>) => fields.map((f) => text.slice(f.from, f.to)).join("; ");

/** In place of the path of a Field Note that isn't saved yet: no file has it. */
const DRAFT = FIELD_NOTES;

export const makeCitePicker = (options: CitePickerOptions): CitePicker => {
  const { store, researchFolder } = options;
  const now = options.now ?? (() => new Date());
  const reader = options.reader ?? noProviders;
  const today = () => now().toISOString().slice(0, 10);
  let named: string | undefined;
  const analyst = () => (named ??= analystNameOf(options.analyst));

  /** A footnote's stored health, kept under the Dossier its file is in: an Analyst note names a Dossier's file by its research path. */
  const stored = (dossierId: string, path: string, label: string) => {
    const at = placeOf(researchPathOf(dossierId, path));
    return options.health?.results(at.dossierId, at.path)?.byId.get(label);
  };

  /** The Dossiers whose sources and calcs a file may cite: its own, or those an Analyst note names. */
  const dossiersFor = (dossierId: string, file: string): ReadonlyArray<string> => {
    const at = placeOf(researchPathOf(dossierId, file));
    return dossiersOf(store, at);
  };

  /**
   * Whether other files may use what's in a file: not a private Field Note's. What cites it, or copies
   * a source from it, is read by sessions.
   */
  const offered = (dossierId: string, path: string) => {
    const at = placeOf(researchPathOf(dossierId, path));
    return !isPrivateFile(store.fileAt(at.dossierId, at.path));
  };

  /** Analyst notes, and the Dossiers' Field Notes (not private ones): paths from the research folder. A note isn't offered to itself. */
  const notesOf = (dossierId: string, file: string): Array<string> => {
    const own = placeOf(researchPathOf(dossierId, file));
    const fieldNotes = dossiersFor(dossierId, file).flatMap((id) =>
      store
        .files(id)
        .filter((p) => isFieldNote(p) && offered(id, p) && !(id === own.dossierId && p === own.path))
        // Where its file is, so a session or another tool finds it.
        .map((p) => researchPathOf(id, store.fileAt(id, p))),
    );
    const folder = join(researchFolder, "notes");
    const analystNotes = existsSync(folder)
      ? readdirSync(folder, { withFileTypes: true })
          .filter((e) => e.isFile() && isAnalystNoteFile(e.name))
          .map((e) => `notes/${e.name}`)
          .sort()
      : [];
    return [...fieldNotes, ...analystNotes.filter((p) => p !== researchPathOf(dossierId, file))];
  };

  /** A Field Note's own title counts too. */
  const titleOfNote = (path: string, text: string) => stringField(readFrontMatter(text), "title") ?? noteTitle(ANALYST_NOTES, path, text);

  /** A note's text as the Host has it, with edits not on disk yet; an Analyst note it doesn't have yet, from the disk. */
  const noteText = (researchPath: string) => {
    const at = noteNamed(store, researchPath);
    if (at === undefined) return "";
    return store.fileText(at.dossierId, at.path) ?? (at.dossierId === ANALYST_NOTES ? readFileSync(join(researchFolder, researchPath), "utf8") : "");
  };

  /** The figures a flagged citation fails on, and the file its fix goes to. */
  const fixingOf = async (dossierId: string, text: string, fixing: NonNullable<CiteCandidatesPayload["fixing"]>, path: string, checker: Checker) => {
    const fields = footnotes(text).get(fixing.citationId);
    if (fields === undefined) return undefined;
    const markers = markersIn(text, fixing.citationId, (p) => store.fileText(dossierId, p));
    const opened = fixing.marker === undefined ? undefined : markers.find((m) => m.key === fixing.marker);
    const footnote = stored(dossierId, path, fixing.citationId);
    const source = (opened === undefined ? footnote : markerResult(footnote, opened.key))?.source;
    if (fields.has("calc") && source !== undefined) {
      // A calc mark: its fix goes to the calc file's footnote, whose inputs fail, checked now (a calc file has no stored health).
      const calcText = store.fileText(dossierId, source.path) ?? "";
      const cited = footnotes(calcText).get(source.citationId);
      const inputs = cited === undefined ? [] : inputsCiting(calcText, source.citationId);
      const fails = await Promise.all(inputs.map(async ({ figures }) => FLAGGED.has((await checker.checkSource(cited!, figures)).state)));
      const values = inputs.filter((_, i) => fails[i]).flatMap(({ figures }) => figures);
      return { figures: unique(values), file: source.path, label: source.citationId, key: cited === undefined ? undefined : sourceKey(cited) };
    }
    const flagged = markers.filter((m) => FLAGGED.has(markerResult(footnote, m.key)?.state ?? ""));
    const figures = (opened ? [opened] : flagged.length > 0 ? flagged : markers).flatMap((m) => m.figures);
    return { figures: unique(figures), file: path, label: fixing.citationId, key: sourceKey(fields) };
  };

  const candidates: CitePicker["candidates"] = async ({ dossierId, path: saved, before, fixing }) => {
    const path = saved ?? DRAFT;
    const text = saved === undefined ? "" : store.fileText(dossierId, saved);
    if (text === undefined) return undefined;
    const checker = makeChecker({ reader, calcFile: (p) => store.fileText(dossierId, p), now });
    const fix = fixing === undefined ? undefined : await fixingOf(dossierId, text, fixing, path, checker);
    if (fixing !== undefined && fix === undefined) return undefined;
    const last = before === undefined ? undefined : numbersIn(before).at(-1);
    const figures = fix?.figures ?? (last === undefined ? [] : [last]);
    // The file the citation goes into says whose sources it may have. An Analyst note's own come first, then its companies'.
    const target = fix?.file ?? path;
    const files = (
      dossierId === ANALYST_NOTES
        ? dossiersFor(dossierId, target).flatMap((id) => store.files(id).map((p) => researchPathOf(id, p)))
        : store.files(dossierId)
    )
      .filter((p) => p === target || offered(dossierId, p))
      .filter((p) => p === target || !repeatsThesis(placeOf(researchPathOf(dossierId, p)).path));
    const notes = [...(dossierId === ANALYST_NOTES && target === path && saved !== undefined ? [path] : []), ...files.filter((p) => !isCalcFile(p)).sort()];
    const calcFiles = files.filter(isCalcFile).sort();

    // Each recorded provider source once (its quote aside), a note's first; verified where any copy of it is.
    type Source = { path: string; citationId: string; fields: ReadonlyMap<string, string>; verified: boolean };
    const sources = new Map<string, Source>();
    // By path from the research folder: a Dossier's own notes name a calc file from the Dossier's.
    const calcVerified = new Set<string>();
    for (const p of [...notes, ...calcFiles]) {
      for (const citation of parseCitations(store.fileText(dossierId, p) ?? "")) {
        const verified = stored(dossierId, p, citation.id)?.state === "verified";
        if (citation.kind === "calc" && verified) {
          const ref = calcRefOf((key) => citation.fields[key]) ?? "";
          const own = placeOf(researchPathOf(dossierId, p)).dossierId;
          calcVerified.add(ref.startsWith("calcs/") ? researchPathOf(own, ref) : ref);
        }
        if (citation.kind !== "provider") continue;
        const fields = unquotedMap(Object.entries(citation.fields));
        const key = sourceKey(fields);
        // The footnote being fixed, wherever it's recorded: picking it would change nothing.
        if (key === fix?.key || (p === fix?.file && citation.id === fix.label)) continue;
        const seen = sources.get(key);
        if (seen === undefined) sources.set(key, { path: p, citationId: citation.id, fields, verified });
        else if (verified) seen.verified = true;
      }
    }

    type Ranked = CiteCandidate & { readonly elsewhere: boolean };
    const checkable = (fields: ReadonlyMap<string, string>) => fields.get("provider") !== "web" && fields.has("doc") && !isDataset(fields);
    const ranked: Array<Ranked> = await Promise.all(
      [...sources.values()].map(async (s) => {
        const results = figures.length === 0 || !checkable(s.fields) ? [] : await Promise.all(figures.map((f) => checker.checkSource(s.fields, [f])));
        const contains = figures.filter((_, i) => results[i] !== undefined && (results[i].state === "verified" || results[i].found !== undefined));
        const atLocator = results.some((r) => r.state === "verified");
        const spot = atLocator ? undefined : results.find((r) => r.found !== undefined)?.found;
        const where = whereOf(s.fields);
        return {
          pick: { _tag: "Source" as const, path: s.path, citationId: s.citationId, ...(spot ? { spot } : {}) },
          group: "source" as const,
          title: titleOf(s.fields, s.citationId),
          detail: [where, `[^${s.citationId}] in ${fileName(s.path)}`].filter((part) => part !== "").join(" · "),
          contains,
          verified: s.verified,
          elsewhere: spot !== undefined,
        };
      }),
    );
    // A calc file's fix can't cite another calc (a cross-file input is Model work).
    if (fix === undefined || !isCalcFile(fix.file)) {
      for (const p of calcFiles) {
        for (const [id, row] of calcRowsOf(store.fileText(dossierId, p) ?? "")) {
          const { value, unit } = rowValue(row);
          ranked.push({
            pick: { _tag: "Calc", path: p, id },
            group: "calc",
            title: row.cells[1] ?? id,
            detail: `${id} · ${[value, unit].filter((part) => part !== "").join(" ")} · ${fileName(p)}`,
            contains: figures.filter((f) => showsFigure(f, value)),
            verified: calcVerified.has(`${researchPathOf(dossierId, p)}#${id}`),
            elsewhere: false,
          });
        }
      }
    }
    // Those the file the fix goes to may cite; not the note being written itself.
    for (const p of notesOf(dossierId, target).filter((p) => p !== researchPathOf(dossierId, path))) {
      const text = noteText(p);
      // A note has no citation health of its own: it ranks by the figures it states.
      const contains = figures.filter((f) => showsFigure(f, text));
      ranked.push({ pick: { _tag: "Note", researchPath: p }, group: "note", title: titleOfNote(p, text), detail: p, contains, verified: false, elsewhere: false });
    }

    const order = new Map(ranked.map((c, i) => [c, i]));
    ranked.sort(
      (a, b) =>
        b.contains.length - a.contains.length ||
        Number(a.elsewhere) - Number(b.elsewhere) ||
        Number(b.verified) - Number(a.verified) ||
        GROUPS.indexOf(a.group) - GROUPS.indexOf(b.group) ||
        order.get(a)! - order.get(b)!,
    );
    return {
      figures,
      candidates: ranked.map(({ elsewhere: _, ...c }) => c),
      ownStatement: { analyst: analyst(), asOf: today() },
    };
  };

  const source: CitePicker["source"] = (dossierId, pick, file = DRAFT) => {
    switch (pick._tag) {
      case "Source": {
        if (!isReadablePath(dossierId, pick.path) || (pick.path !== file && !offered(dossierId, pick.path))) return undefined;
        const text = store.fileText(dossierId, pick.path);
        const block = text === undefined ? undefined : sourceBlocks(text).find((b) => b.label === pick.citationId);
        if (text === undefined || block === undefined || block.fields[0]?.key !== "provider") return undefined;
        const kept = unquoted(block.fields);
        const body = bodyOf(text, kept);
        const title = titleOf(new Map(kept.map((f) => [f.key, f.value])), pick.citationId);
        if (pick.spot === undefined) return { kind: "provider", body, title };
        const moved = relocate(`[^${pick.citationId}]: ${body}`, pick.spot);
        return { kind: "provider", body: moved.slice(`[^${pick.citationId}]: `.length), title };
      }
      case "Calc": {
        // A calc file's input from another calc file is Model work, not a fix.
        if (isCalcFile(file) || !isCalcFile(pick.path)) return undefined;
        const row = calcRowsOf(store.fileText(dossierId, pick.path) ?? "").get(pick.id);
        if (row === undefined) return undefined;
        // An Analyst note is in no Dossier: its calc citation names the calc's (`calcRefOf`).
        const at = placeOf(pick.path);
        const dossier: Array<[string, string]> = at.dossierId === ANALYST_NOTES ? [] : [["x_dossier", at.dossierId]];
        return { kind: "calc", body: formatFields([["calc", `${at.path}#${pick.id}`], ...dossier]), title: row.cells[1] ?? pick.id };
      }
      case "Note": {
        // Only what's offered: not itself, not a private Field Note, nor another Dossier's.
        if (!notesOf(dossierId, file).includes(pick.researchPath)) return undefined;
        const at = noteNamed(store, pick.researchPath);
        if (at === undefined) return undefined;
        const text = noteText(pick.researchPath);
        const fm = readFrontMatter(text);
        // What the picker calls it, for the analyst.
        const title = titleOfNote(pick.researchPath, text);
        const changed = store.fileHistory(at.dossierId, at.path).at(-1)?.at.slice(0, 10);
        if (isFieldNote(at.path)) return { kind: "note", body: formatFields([["note", pick.researchPath], ...fieldNoteFootnote(at.path, text, changed)]), title };
        // An Analyst note's front matter says when it was begun; the Host knows when it last changed.
        const updated = stringField(fm, "updated") ?? changed ?? stringField(fm, "date");
        const fields: Array<[string, string]> = [["note", pick.researchPath], ["title", title], ...(updated ? [["updated", updated] as [string, string]] : []), ["origin", "as_filed"]];
        return { kind: "note", body: formatFields(fields), title };
      }
      case "OwnStatement":
        return { kind: "analyst", body: formatFields([["analyst", analyst()], ["as_of", today()]]), title: "your own statement" };
    }
  };

  /**
   * Where the text read at `locator` (a chunk, a section) starts in the document's text `whole` (page marks
   * and headings blanked): known only when it's there once. Unreachable when the provider can't be reached.
   */
  const startIn = async (whole: string, provider: string, doc: string, locator: Record<string, string | number>): Promise<number | "unreachable" | undefined> => {
    const shown = await reader.read(provider, doc, locator, { urgent: true });
    if (!shown.ok) return shown.reason === "unreachable" ? "unreachable" : undefined;
    // Blanked as `whole` is, so a chunk holding the provider's own page heading is still found.
    const text = withoutPageMarks(shown.text).trim();
    if (text === "") return undefined;
    const first = whole.indexOf(text);
    if (first < 0 || whole.indexOf(text, first + 1) >= 0) return undefined;
    // Back over what the trim took, so the offset is where the shown text starts.
    return first - (withoutPageMarks(shown.text).length - withoutPageMarks(shown.text).trimStart().length);
  };

  /** The source block quoting a passage of a recorded source's document, or why it can't be cited. */
  const passage = async (dossierId: string, { path, citationId, quote: selected, page, pageEnd, shownFrom, shownAt, occurrence }: CitedPassage): Promise<Picked> => {
    const refused = (reason: PickRefused): Picked => ({ ok: false, reason });
    const quote = quoteOfSelection(selected);
    if (quoteLength(quote) > QUOTE_LIMIT) return refused("tooLong");
    if (!isReadablePath(dossierId, path)) return refused("notRecorded");
    const text = store.fileText(dossierId, path);
    const block = text === undefined ? undefined : sourceBlocks(text).find((b) => b.label === citationId);
    if (block === undefined || block.fields[0]?.key !== "provider") return refused("notRecorded");
    const fields = new Map(block.fields.map((f) => [f.key, f.value]));
    const provider = fields.get("provider")!;
    const doc = fields.get("doc");
    if (provider === "web" || doc === undefined || isDataset(fields)) return refused("notRecorded");
    if (quote === "") return refused("notInDocument");

    // Read where it was selected: its pages, else the whole document from where the viewer showed it.
    const pages: Record<string, number> | undefined = page === undefined ? undefined : pageEnd !== undefined && pageEnd > page ? { page, page_end: pageEnd } : { page };
    const read = await reader.read(provider, doc, pages, { urgent: true });
    if (!read.ok) return refused(read.reason === "unreachable" ? "unreachable" : "notInDocument");
    /** The provider's page `offset` of the read is on, by its page marks. */
    const pageAt = (offset: number) => pagesOf(read.text).find((p) => p.page !== undefined && p.start <= offset && offset < p.start + p.text.length)?.page;
    /** The pages holding the quote at `from`–`to` of the read: the one, or the first and the last. */
    const pagesHolding = (from: number, to: number): Spot | undefined => {
      const [first, last] = [pageAt(from), pageAt(to - 1)];
      if (first === undefined) return undefined;
      return { page: first, ...(last !== undefined && last > first ? { pageEnd: last } : {}) };
    };
    let spot: Spot;
    if (page !== undefined) {
      const at = placeQuote(read.text, quote);
      if (at === undefined) return refused("notInDocument");
      // Selected over more pages than it's on: the pages that hold it.
      spot = pagesHolding(at.from, at.to) ?? { page, ...(pageEnd !== undefined ? { pageEnd } : {}) };
    } else {
      // The repeat the analyst selected: counted from where the viewer's text starts. Where that is unknown,
      // only a quote that's in the document once says which it is.
      const whole = withoutPageMarks(read.text);
      const shown = shownFrom ?? (shownAt === undefined ? undefined : await startIn(whole, provider, doc, shownAt));
      if (shown === "unreachable") return refused("unreachable");
      const from = Math.max(0, shown ?? 0);
      const places = quotePlaces(whole.slice(from), quote);
      if (shown === undefined && places.length > 1) return refused("repeated");
      const at = places[occurrence ?? 0];
      if (at === undefined) return refused("notInDocument");
      spot = pagesHolding(from + at.from, from + at.to) ?? { charStart: from + at.from, charEnd: from + at.to };
    }

    // The document's identity is the source's; where in it, the quote and its origin are the passage's. A
    // translation's origin isn't the original's: the original's is what the provider reports, if it does.
    const origin = read.origin;
    const replacesOrigin = origin !== undefined || fields.get("origin") === "translated";
    const kept = [...fields].filter(([key]) => !LOCATION.has(key) && !QUOTES.has(key) && !(replacesOrigin && ORIGIN.has(key)));
    const reported: Array<[string, string]> = origin === undefined ? [] : [["origin", origin.kind], ...(origin.method !== undefined ? [["method", origin.method] as [string, string]] : [])];
    const written = [...kept, ...reported, ...spotFields(spot)].sort(([a], [b]) => keyRank(a) - keyRank(b));
    return { ok: true, source: { kind: "provider", body: formatFields([...written, ["x_quote", quote]]), title: titleOf(fields, citationId) } };
  };

  const toAdd: CitePicker["toAdd"] = async (dossierId, pick, file) => {
    if (pick._tag === "Passage") return passage(dossierId, pick);
    const picked = source(dossierId, pick, file);
    return picked === undefined ? { ok: false, reason: "notRecorded" } : { ok: true, source: picked };
  };

  return { candidates, source, toAdd };
};

const unique = <A>(values: ReadonlyArray<A>) => [...new Set(values)];

/** A provider source, its quote aside: the same key is the same source. */
const sourceKey = (fields: ReadonlyMap<string, string>) => JSON.stringify([...unquotedMap(fields)]);

// ---- Naming and writing a picked source --------------------------------------------

/** A kind's label prefix (FORMAT.md §4.1). */
export const PREFIX = { provider: "s", note: "n", analyst: "a" } as const;

const valueIn = (fields: ReadonlyArray<SourceField>) => (key: string) => fields.find((f) => f.key === key)?.value;

/** The same source: the same fields, quotes aside; a calc row or a note by the row or note it names. */
export const sameSource = (a: ReadonlyArray<SourceField>, b: ReadonlyArray<SourceField>): boolean => {
  const [x, y] = [unquoted(a), unquoted(b)];
  if (x[0] === undefined || y[0] === undefined || x[0].key !== y[0].key) return false;
  if (x[0].key === "calc") return calcRefOf(valueIn(x)) === calcRefOf(valueIn(y));
  if (x[0].key === "note") return x[0].value === y[0].value;
  return sameFields(x, y);
};

/**
 * The label a picked source takes in a file (workspace#54 rule 13): an
 * identical source's already there; else the next number of its kind, `s`,
 * `n` or `a`; a calc row of the file's own calc file (`ownCalcs`) its row id,
 * of another calc file the next `cf<N>`.
 */
export const labelFor = (text: string, source: PickedSource, ownCalcs: ReadonlyArray<string>): PickedLabel => {
  const fields = sourceBlocks(`[^x]: ${source.body}`)[0]!.fields;
  // A quoted passage is the same only with the same quote; a pick carries none.
  const quoted = fields.some((f) => QUOTES.has(f.key));
  const same = sourceBlocks(text).find((b) => (quoted ? sameFields(b.fields, fields) : sameSource(b.fields, fields)));
  if (same !== undefined) return { label: same.label, reused: true };
  if (source.kind !== "calc") return { label: nextLabel(text, PREFIX[source.kind]), reused: false };
  const [path = "", id = ""] = (fields[0]?.value ?? "").split("#");
  const taken = sourceBlocks(text).some((b) => b.label === id) || text.includes(`[^${id}]`);
  return { label: ownCalcs.includes(path) && !taken ? id : nextLabel(text, "cf"), reused: false };
};

/** The calc files a note owns: those whose front matter `note:` names it (FORMAT.md §4.4). */
export const ownCalcsOf = (store: Store, dossierId: string, notePath: string): Array<string> =>
  store
    .files(dossierId)
    .filter((p) => p.startsWith("calcs/") && stringField(readFrontMatter(store.fileText(dossierId, p) ?? ""), "note") === notePath);

/** Puts a footnote definition in: after the last one, else at the end after a blank line. */
export const addDefinition = (text: string, label: string, body: string): TextChange => {
  const line = `[^${label}]: ${body}`;
  const eol = lineBreakOf(text);
  const last = sourceBlocks(text).at(-1);
  if (last !== undefined) return { from: last.to, to: last.to, insert: `${eol}${line}` };
  // Nothing the analyst wrote changes: the blank line before it is added only when it's missing.
  const breaks = (/(?:\r?\n)*$/.exec(text)?.[0] ?? "").split("\n").length - 1;
  const before = text.length === 0 || breaks >= 2 ? "" : breaks === 1 ? eol : `${eol}${eol}`;
  return { from: text.length, to: text.length, insert: `${before}${line}${eol}` };
};
