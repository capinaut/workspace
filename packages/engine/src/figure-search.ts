import { type FoundSpot, type DocumentReader, calcRowsOf, isDataset, makeChecker, showsFigure } from "./citation-check.ts";
import { parseCitations } from "./notes.ts";
import type { Store } from "./store.ts";

// Searching a Dossier's recorded sources for a figure, for the cite picker's
// ranking (docs/ui/slice-2.md#6-the-cite-picker): "contains 617,636" comes
// first. Only what's recorded is offered, so only sources already cited in
// the Dossier's notes and calc files are searched, through the same reader
// and matching as the citation check.

export interface SourceMatch {
  /** The note or calc file whose footnote it is; a note's comes before an identical one in a calc file. */
  readonly path: string;
  readonly citationId: string;
  /** The source block as written. */
  readonly text: string;
  /** Where the figure is when it isn't at the source's own locator. */
  readonly found?: FoundSpot;
}

/** A calc row whose result (or an input's value) is the figure. */
export interface CalcMatch {
  readonly path: string;
  readonly id: string;
  readonly value: string;
  readonly unit?: string;
}

export interface FigureSearch {
  /** Sources showing the figure at their locator first, then those showing it elsewhere in their document. */
  readonly sources: ReadonlyArray<SourceMatch>;
  readonly calcs: ReadonlyArray<CalcMatch>;
}

export interface FigureSearchOptions {
  readonly store: Store;
  readonly reader: DocumentReader;
  readonly dossierId: string;
  /** The figure as the note writes it, e.g. `617,636`. */
  readonly figure: string;
  readonly now?: () => Date;
}

export const searchSources = async (options: FigureSearchOptions): Promise<FigureSearch> => {
  const { store, dossierId, figure } = options;
  const files = store.files(dossierId);
  const kinds = [files.filter((p) => p.startsWith("notes/")), files.filter((p) => p.startsWith("calcs/"))].map((paths) => paths.sort());
  const checker = makeChecker({
    reader: options.reader,
    calcFile: (path) => store.fileText(dossierId, path),
    now: options.now ?? (() => new Date()),
  });

  // Each distinct source once, a note's first.
  const seen = new Set<string>();
  const candidates: Array<{ path: string; citationId: string; text: string; fields: Map<string, string> }> = [];
  for (const path of kinds.flat()) {
    for (const citation of parseCitations(store.fileText(dossierId, path) ?? "")) {
      const fields = new Map(Object.entries(citation.fields));
      if (citation.kind !== "provider" || fields.get("provider") === "web" || isDataset(fields) || seen.has(citation.text)) continue;
      seen.add(citation.text);
      candidates.push({ path, citationId: citation.id, text: citation.text, fields });
    }
  }

  // The figure is what's looked for, not a source's quote.
  const checked = await Promise.all(
    candidates.map(async (candidate) => {
      const fields = new Map([...candidate.fields].filter(([key]) => key !== "x_quote" && key !== "quote"));
      return { candidate, result: await checker.checkSource(fields, [figure]) };
    }),
  );
  const match = ({ candidate, result }: (typeof checked)[number]): SourceMatch => ({
    path: candidate.path,
    citationId: candidate.citationId,
    text: candidate.text,
    ...(result.found !== undefined ? { found: result.found } : {}),
  });
  const sources = [
    ...checked.filter((c) => c.result.state === "verified").map(match),
    ...checked.filter((c) => c.result.state === "toCheck").map(match),
  ];

  const calcs: Array<CalcMatch> = [];
  for (const path of kinds[1]!) {
    for (const [id, row] of calcRowsOf(store.fileText(dossierId, path) ?? "")) {
      const [value = "", unit = ""] = row.kind === "calc" ? [row.cells[3], row.cells[4]] : [row.cells[2], row.cells[3]];
      if (showsFigure(figure, value)) calcs.push({ path, id, value, ...(unit ? { unit } : {}) });
    }
  }
  return { sources, calcs };
};
