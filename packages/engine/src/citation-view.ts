import {
  type CalcInput,
  type CalcView,
  type Citation,
  type CitationHealth,
  type CitationView,
  type DocumentPage,
  calcRefOf,
  describeLocator,
  locatorOf,
  placeOf,
  quoteOf,
  researchPathOf,
} from "@capinaut/contracts";
import {
  type CheckResult,
  type DocumentReader,
  type ReadResult,
  calcRowsOf,
  figuresIn,
  footnotes,
  markersIn,
  highlightsIn,
  isDataset,
  makeChecker,
  marksIn,
  noProviders,
  pagesOf,
  readSource,
  wontOpen,
} from "./citation-check.ts";
import { type CitationHealthService, healthOf, markerResult } from "./citation-health.ts";
import { noteNamed } from "./note-home.ts";
import { describeNote } from "./notes.ts";
import type { Store } from "./store.ts";

// The document viewer's reads (docs/ui/notes-and-citations.md#the-document-viewer):
// the text at a citation's locator, read through the same cached reader the
// citation check uses, with the strings to highlight. Nothing is kept on disk.

export interface CitationViewerOptions {
  readonly store: Store;
  /** Undefined when the Host has no Data Providers. */
  readonly reader: DocumentReader | undefined;
  readonly health?: CitationHealthService | undefined;
  readonly now?: () => Date;
}

/** What in a citation was opened, beyond its footnote. */
export interface OpenedAt {
  /** The figure to highlight: a calc input's value, for a calc file's footnote. */
  readonly figure?: string | undefined;
  /**
   * The marker opened, by its key (`Marker.key`, `MarkerHealth.key`). Its own
   * health, figures and found spot are shown.
   */
  readonly marker?: string | undefined;
  /** The files as they were at another time; as they are now without. */
  readonly filesAt?: FilesAt | undefined;
}
/** A file's text at a time, and the version History has it as, when it has changed since. */
export type FilesAt = (dossierId: string, path: string) => { readonly text: string | undefined; readonly version?: string };

export interface CitationViewer {
  /**
   * A footnote of a note or calc file, or a row of a calc file (`#c3`).
   * Undefined when the file has no such citation.
   */
  readonly read: (dossierId: string, path: string, citationId: string, opened?: OpenedAt) => Promise<CitationView | undefined>;
}

/** Shown when no provider citation in the cited document can be found by figure: the opening of the text. */
const OPENING_CHARS = 20_000;

const titleOf = (fields: ReadonlyMap<string, string> | undefined, fallback: string) =>
  fields?.get("title") ?? fields?.get("dataset") ?? fields?.get("doc") ?? fields?.get("url") ?? fallback;

export const makeCitationViewer = (options: CitationViewerOptions): CitationViewer => {
  const { store } = options;
  const shared = options.reader ?? noProviders;
  // Someone is waiting on the viewer: its reads go ahead of queued checks.
  const reader: DocumentReader = { read: (provider, doc, locator) => shared.read(provider, doc, locator, { urgent: true }) };
  const now = options.now ?? (() => new Date());
  /** The note a footnote names, by the path it opens at: a Field Note's file can have moved since. */
  const notePathOf = (named: string): string | undefined => {
    const note = noteNamed(store, named);
    return note && researchPathOf(note.dossierId, note.path);
  };

  return {
    read: async (dossierId, path, citationId, opened = {}) => {
      const filesAt: FilesAt = opened.filesAt ?? ((dossierId, path) => ({ text: store.fileText(dossierId, path) }));
      const { text } = filesAt(dossierId, path);
      if (text === undefined) return undefined;
      const calcFile = (p: string) => filesAt(dossierId, p).text;
      const checker = makeChecker({ reader, calcFile, now });

      // A calc row has no footnote of its own: `#c3` in a calc file.
      if (citationId.startsWith("#")) {
        const calc = calcView(filesAt, dossierId, path, citationId.slice(1));
        if (calc === undefined) return undefined;
        const result = await checker.checkCalc(`${path}${citationId}`);
        const citation: Citation = {
          id: citationId,
          number: 0,
          kind: "calc",
          fields: { calc: `${path}${citationId}` },
          text: "",
          ...(result ? { health: healthOf(result) } : {}),
        };
        return { _tag: "Calc", citation, calc };
      }

      const described = describeNote(path, text).citations.find((c) => c.id === citationId);
      const fields = footnotes(text).get(citationId);
      if (described === undefined || fields === undefined) return undefined;
      // The opened marker, judged on its own; without one, the footnote as a whole.
      const marker = opened.marker === undefined ? undefined : markersIn(text, citationId, calcFile).find((m) => m.key === opened.marker);
      // A key that names no marker now (its passage changed since it was opened) is checking, with no figures:
      // the footnote's other markers aren't its own.
      const gone = opened.marker !== undefined && marker === undefined;
      // The note's own check, when there is one; otherwise checked now (a calc file's footnote). A marker
      // that check didn't judge (added, or its passage changed, since) is checking until the recheck.
      const noteHealth = options.health?.results(dossierId, path);
      const footnote = noteHealth?.byId.get(citationId);
      const own = marker === undefined ? footnote : markerResult(footnote, marker.key);
      const stored: CitationHealth | undefined = gone
        ? { state: "checking" }
        : own !== undefined
          ? healthOf(own)
          : marker !== undefined && noteHealth !== undefined && opened.filesAt === undefined
            ? { state: "checking" }
            : undefined;
      const withHealth = (health: CitationHealth): Citation => ({ ...described, health });

      if (described.kind === "note" || described.kind === "analyst") {
        const note = fields.get("note");
        const notePath = note ? notePathOf(note) : undefined;
        const place = notePath === undefined ? undefined : placeOf(notePath);
        const version = place && filesAt(place.dossierId, place.path).version;
        return { _tag: "Analyst", citation: described, ...(notePath ? { notePath } : {}), ...(version ? { version } : {}) };
      }

      const cited = calcRefOf((key) => fields.get(key));
      if (cited !== undefined) {
        // In a calc file opened from an Analyst note, a calc is in that file's Dossier, as when it's checked.
        const calcRef = researchPathOf(placeOf(path).dossierId, cited);
        const [calcPath = "", rowId = ""] = calcRef.split("#");
        const calc = calcView(filesAt, dossierId, calcPath, rowId);
        const live = async (): Promise<CheckResult | undefined> =>
          (marker && checker.compareWithCalc(calcRef, marker.values)) ?? (await checker.checkCalc(calcRef));
        const result = stored ?? (await live().then((r) => r && healthOf(r)));
        const citation = result === undefined ? described : withHealth(result);
        if (calc === undefined) {
          return { _tag: "Unavailable", citation, reason: "notFound", message: `${calcRef} isn’t in the Dossier.` };
        }
        return { _tag: "Calc", citation, calc };
      }

      const provider = fields.get("provider");
      if (provider === undefined) {
        return { _tag: "Unavailable", citation: described, reason: "dataset", message: "Not a source the Host can open." };
      }
      const url = fields.get("url");
      if (provider === "web") {
        return {
          _tag: "Unavailable",
          citation: described,
          reason: "web",
          message: "A web page: open it at its address.",
          ...(url ? { url } : {}),
        };
      }
      const figures = opened.figure !== undefined ? [opened.figure] : gone ? [] : (marker?.figures ?? figuresIn(text, citationId, calcFile));
      const citation = withHealth(stored ?? healthOf(await checker.checkSource(fields, figures)));
      if (isDataset(fields)) {
        return {
          _tag: "Unavailable",
          citation,
          reason: "dataset",
          message: "A dataset, not a document: there’s no text to show.",
          ...(url ? { url } : {}),
        };
      }

      const doc = fields.get("doc")!;
      const quote = quoteOf(fields);
      const locator = locatorOf(fields);
      const { text: atLocator, place } = await readSource(reader.read, provider, doc, locator);
      if (!atLocator.ok) {
        return {
          _tag: "Unavailable",
          citation,
          reason: atLocator.reason === "not-found" ? "notFound" : atLocator.reason,
          message:
            atLocator.reason === "not-found"
              ? `${provider} doesn’t know this document.`
              : atLocator.reason === "refused"
                ? wontOpen(provider, atLocator.message)
                : `Couldn’t reach ${provider}, and the Host keeps no copy of document text: ${atLocator.message}`,
        };
      }

      const { paired, startOf } = pageReader(figures, quote);
      const pages = pagesRead(atLocator, place, figures, quote);

      // Where the check found the figure: the passage Use this spot would cite.
      let found: DocumentPage | undefined;
      const spot = citation.health?.state === "toCheck" ? citation.health.found : undefined;
      const spotLocator: Record<string, number> | undefined =
        spot?.page !== undefined
          ? { page: spot.page }
          : spot?.charStart !== undefined && spot.charEnd !== undefined
            ? { char_start: spot.charStart, char_end: spot.charEnd }
            : undefined;
      if (spotLocator !== undefined) {
        const elsewhere = await reader.read(provider, doc, spotLocator);
        if (elsewhere.ok) found = paired(elsewhere.text, elsewhere.translation?.text, startOf(spotLocator))[0];
        if (found !== undefined && found.page === undefined && spot?.page !== undefined) found = { ...found, page: spot.page };
      }

      const meta = atLocator.document;
      return {
        _tag: "Document",
        citation,
        provider,
        // The source block's title first: it's what the note shows, and providers' titles can be garbled.
        title: fields.get("title") ?? meta?.title ?? doc,
        where: describeLocator(locator),
        ...(meta?.url ?? url ? { url: meta?.url ?? url } : {}),
        ...(meta?.language ? { language: meta.language } : {}),
        ...(atLocator.origin ? { origin: atLocator.origin } : {}),
        ...(atLocator.translation?.origin ? { translationOrigin: atLocator.translation.origin } : {}),
        ...(atLocator.asOf ?? fields.get("as_of") ? { asOf: atLocator.asOf ?? fields.get("as_of") } : {}),
        pages,
        ...(found ? { found } : {}),
      };
    },
  };
};

/** Pages of a read, each with the strings to highlight: `figures`' numbers, or the `quote` as the text writes it. */
const pageReader = (figures: ReadonlyArray<string>, quote: string | undefined) => {
  const pageOf = (page: { page?: number; text: string; start?: number }, translation: string | undefined): DocumentPage => {
    const highlights = highlightsIn(page.text, figures, quote);
    const translationHighlights =
      translation === undefined
        ? undefined
        : highlightsIn(translation, figures, quote).length > 0
          ? highlightsIn(translation, figures, quote)
          : highlightsIn(translation, figures);
    return {
      ...(page.page !== undefined ? { page: page.page } : page.start !== undefined ? { start: page.start } : {}),
      text: page.text,
      highlights,
      ...(translation !== undefined ? { translation, translationHighlights: translationHighlights ?? [] } : {}),
    };
  };
  /**
   * A read's pages, each paired with its translation. `from`: where the read starts in the whole
   * document, when it's known (the whole document, or a character range), for a page without a number.
   */
  const paired = (original: string, translation: string | undefined, from: number | undefined) => {
    const pages = pagesOf(original);
    const translated = translation === undefined ? [] : pagesOf(translation);
    return pages.map((page, i) => {
      const match =
        translated.find((t) => t.page !== undefined && t.page === page.page) ??
        (translated.length === pages.length ? translated[i] : pages.length === 1 ? { text: translation! } : undefined);
      return pageOf({ ...page, start: from === undefined ? undefined : from + page.start }, match?.text);
    });
  };
  /** Where a read at a locator starts in the whole document: known for none, or for a character range alone. */
  const startOf = (at: Record<string, string | number> | undefined) =>
    at === undefined ? 0 : Object.keys(at).every((key) => key === "char_start" || key === "char_end") ? Number(at["char_start"] ?? 0) : undefined;
  return { pageOf, paired, startOf };
};

/**
 * What the viewer shows of a read at `place` (`readSource`'s): its pages, the strings to highlight in
 * each. With no place to read, it's the whole document: the page with a highlight, or the opening.
 */
export const pagesRead = (
  read: Extract<ReadResult, { ok: true }>,
  place: Record<string, string | number> | undefined,
  figures: ReadonlyArray<string>,
  quote: string | undefined,
): Array<DocumentPage> => {
  const { pageOf, paired, startOf } = pageReader(figures, quote);
  /** A page without a number can be a whole filing: the lines around its first highlight, and where they start. */
  const aroundHighlight = (page: DocumentPage): DocumentPage => {
    if (page.page !== undefined || page.start === undefined || page.text.length <= OPENING_CHARS) return page;
    const at = page.text.indexOf(page.highlights[0]!);
    const line = page.text.indexOf("\n", Math.max(0, at - OPENING_CHARS / 2));
    const from = at <= OPENING_CHARS / 2 ? 0 : line >= 0 && line < at ? line + 1 : at - OPENING_CHARS / 2;
    return pageOf({ text: page.text.slice(from, from + OPENING_CHARS), start: page.start + from }, undefined);
  };
  let pages = paired(read.text, read.translation?.text, startOf(place));
  if (pages.length === 1 && pages[0]!.page === undefined && pages[0]!.start === undefined && place !== undefined) {
    // A page read whose text has no page mark is still the page, or the pages, it was read at. Any other
    // read (a chunk, a section) says where it was read: where that is in the document is found on citing.
    const [readAt, readTo] = [place["page"], place["page_end"]];
    pages = [
      typeof readAt === "number"
        ? { ...pages[0]!, page: readAt, ...(typeof readTo === "number" && readTo > readAt ? { pageEnd: readTo } : {}) }
        : { ...pages[0]!, at: place },
    ];
  }
  if (place === undefined) {
    const hit = pages.find((p) => p.highlights.length > 0);
    pages = hit !== undefined ? [aroundHighlight(hit)] : [{ ...pages[0]!, text: pages[0]!.text.slice(0, OPENING_CHARS), highlights: [] }];
  }
  return pages;
};

/** A calc row and the rows it rests on, each input with the sources it cites. */
const calcView = (filesAt: FilesAt, dossierId: string, path: string, rowId: string): CalcView | undefined => {
  const { text: file, version } = filesAt(dossierId, path);
  if (file === undefined) return undefined;
  const rows = calcRowsOf(file);
  const row = rows.get(rowId);
  if (row === undefined) return undefined;
  const notes = footnotes(file);
  const optional = (key: string, value: string | undefined) => (value ? { [key]: value } : {});

  const inputOf = (id: string): CalcInput | undefined => {
    const input = rows.get(id);
    if (input === undefined) return undefined;
    const [, label = id, value = "", unit, period, source = ""] = input.cells;
    if (input.kind === "calc") {
      const [, calcLabel = id, formula = "", result = "", calcUnit] = input.cells;
      return { id, kind: "calc", label: calcLabel, value: result, ...optional("unit", calcUnit), formula, sources: [], assumption: false };
    }
    return {
      id,
      kind: "input",
      label,
      value,
      ...optional("unit", unit),
      ...optional("period", period),
      sources: marksIn(source).map((label) => ({ id: label, title: titleOf(notes.get(label), label) })),
      assumption: /^assumption\b/i.test(source),
    };
  };

  if (row.kind === "input") {
    const input = inputOf(rowId)!;
    return { path, id: rowId, what: input.label, formula: rowId, result: input.value, ...optional("unit", input.unit), inputs: [input], ...optional("version", version) };
  }
  const [, what = rowId, formula = "", result = "", unit] = row.cells;
  const ids = [...new Set([...formula.matchAll(/\b([ic]\d+[a-z]?)\b/g)].map((m) => m[1]!))];
  return {
    path,
    id: rowId,
    what,
    formula,
    result,
    ...optional("unit", unit),
    inputs: ids.map(inputOf).filter((i): i is CalcInput => i !== undefined),
    ...optional("version", version),
  };
};
