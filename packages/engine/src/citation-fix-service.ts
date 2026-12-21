import type { CitationFixPreview, CitationFixRefused, FoundSpot, PreviewFixPayload, TextChange } from "@capinaut/contracts";
import {
  type CheckResult,
  type DocumentReader,
  calcRowsOf,
  footnotes,
  makeChecker,
  markersIn,
  marksIn,
  noProviders,
  numbersIn,
} from "./citation-check.ts";
import { inputMarkers, planFix, reachOf, relocate, sourceBlocks } from "./citation-fix.ts";
import { type CitationHealthService, FLAGGED, markerResult } from "./citation-health.ts";
import { describeNote } from "./notes.ts";
import type { Store } from "./store.ts";

// Use this spot (docs/ui/slice-2.md#5-fix-a-flagged-citation): works out what
// a fix writes, from the opened marker's health and the file's text. The
// workspace previews it, and applies it as the analyst's change.

export interface CitationFixerOptions {
  readonly store: Store;
  /** Re-checks which markers verify at the new spot. Undefined when the Host has no Data Providers. */
  readonly reader: DocumentReader | undefined;
  readonly health: CitationHealthService | undefined;
  readonly now?: () => Date;
}

/** What a fix writes, with the changes to make. */
export interface PlannedFix {
  readonly preview: Omit<CitationFixPreview, "base" | "fingerprint">;
  /** At the file's text it was planned on. */
  readonly changes: ReadonlyArray<TextChange>;
  /** The file's version it was planned on: read before any live read, so an edit while they run comes after it. */
  readonly heads: ReadonlyArray<string>;
  /** The old footnote definition, as written. */
  readonly footnote: string;
  /** Which markers move to the new footnote: a note's by key, a calc file's by input id. */
  readonly moving: ReadonlyArray<string>;
}

/** Why there's no fix: a refusal, or no such footnote in the note. */
export interface FixRefusal {
  readonly ok: false;
  readonly reason: CitationFixRefused["reason"] | "citationNotFound";
}

export type FixPlanned = { readonly ok: true; readonly fix: PlannedFix } | FixRefusal;

export interface CitationFixer {
  /**
   * What Use this spot writes for a footnote of a note (its opened marker, by
   * key), in the file it changes as that file is when it's called.
   */
  readonly plan: (target: PreviewFixPayload) => Promise<FixPlanned>;
}

const flagged = (r: CheckResult | undefined) => r !== undefined && FLAGGED.has(r.state) && r.mismatch === undefined;

const sameSpot = (a: FoundSpot | undefined, b: FoundSpot | undefined) =>
  a !== undefined && b !== undefined && a.page === b.page && a.charStart === b.charStart && a.charEnd === b.charEnd;

const refused = (reason: FixRefusal["reason"]): FixRefusal => ({ ok: false, reason });

export const makeCitationFixer = (options: CitationFixerOptions): CitationFixer => {
  const { store } = options;
  const now = options.now ?? (() => new Date());
  const reader = options.reader ?? noProviders;

  /** The opened citation, its health, and where a fix of it goes. */
  const subjectOf = (target: PreviewFixPayload) => {
    const text = store.fileText(target.dossierId, target.path);
    if (text === undefined) return refused("removed");
    const fields = footnotes(text).get(target.citationId);
    if (fields === undefined) return refused("citationNotFound");
    // The marker opened is named by its passage: one that names no marker now changed since it was shown.
    const marker = target.marker === undefined ? undefined : markersIn(text, target.citationId).find((m) => m.key === target.marker);
    if (target.marker !== undefined && marker === undefined) return refused("stale");
    const footnote = options.health?.results(target.dossierId, target.path)?.byId.get(target.citationId);
    const health = marker === undefined ? footnote : markerResult(footnote, marker.key);
    if (health?.mismatch !== undefined) return refused("mismatch");
    if (!flagged(health)) return refused("notFlagged");
    const spot = health!.found;
    if (spot === undefined) return refused("noSpot");
    const calc = fields.get("calc");
    if (calc !== undefined) {
      // A calc mark: the calc file's footnote its health comes from.
      if (health!.source === undefined) return refused("noSpot");
      return { ok: true as const, kind: "calc" as const, file: health!.source.path, label: health!.source.citationId, spot, marker, footnote };
    }
    return { ok: true as const, kind: "note" as const, file: target.path, label: target.citationId, spot, marker, footnote };
  };

  const plan: CitationFixer["plan"] = async (target) => {
    const subject = subjectOf(target);
    if (!subject.ok) return subject;
    const { dossierId } = target;
    const { file, label, spot } = subject;
    // The version planned on, read with its text before the first live read.
    const heads = store.fileHeads(dossierId, file);
    const text = store.fileText(dossierId, file);
    if (text === undefined || heads === undefined) return refused("removed");
    const block = sourceBlocks(text).find((b) => b.label === label);
    const before = footnotes(text).get(label);
    if (block === undefined || before === undefined) return refused("stale");
    const footnote = text.slice(block.from, block.to);
    const relocated = relocate(footnote, spot);
    // Already at the spot: the recheck hasn't caught up with an applied fix, or an edit. A split would add a copy of it.
    if (relocated === footnote) return refused("notFlagged");
    const after = footnotes(relocated).get(label)!;
    const checker = makeChecker({ reader, calcFile: (p) => store.fileText(dossierId, p), now });
    const verifiesThere = async (figures: ReadonlyArray<string>) => (await checker.checkSource(after, figures)).state === "verified";

    // workspace#54 rule 3: markers that still verify where the footnote points stay on it; failing ones the
    // spot shows move. When none still verifies, the footnote itself changes (planFix).
    let failing: Array<number>;
    let moving: Array<number>;
    let markers: Array<number> | undefined;
    let failingInputs: Array<string> | undefined;
    let movingInputs: Array<string> | undefined;
    let movingKeys: Array<string>;
    if (subject.kind === "note") {
      // A marker fails by its stored health; one still checking, or that couldn't be checked, may still verify.
      const markers = markersIn(text, label);
      if (subject.marker !== undefined && !markers.some((m) => m.key === subject.marker!.key)) return refused("stale");
      // Opened from Sources, with no marker: the one the footnote's spot was found for.
      const opened = subject.marker ?? markers.find((m) => sameSpot(markerResult(subject.footnote, m.key)?.found, spot));
      const fails = markers.map((m) => m.key === opened?.key || flagged(markerResult(subject.footnote, m.key)));
      const moves = await Promise.all(markers.map(async (m, i) => fails[i]! && (m.key === opened?.key || (await verifiesThere(m.figures)))));
      failing = markers.filter((_, i) => fails[i]).map((m) => m.at);
      moving = markers.filter((_, i) => moves[i]).map((m) => m.at);
      movingKeys = markers.filter((_, i) => moves[i]).map((m) => m.key);
      if (markers.length > 0 && moving.length === 0) return refused("noSpot");
    } else {
      // A calc file's inputs on that footnote, checked now: failing where it points, and shown at the new spot.
      const rows = [...calcRowsOf(text)].filter(([, row]) => row.kind === "input" && marksIn(row.cells[5] ?? "").includes(label));
      const checked = await Promise.all(
        rows.map(async ([, row]) => {
          const value = row.cells[2] ?? "";
          const figures = numbersIn(value).length > 0 ? [value] : [];
          const fails = flagged(await checker.checkSource(before, figures));
          return { fails, moves: fails && (await verifiesThere(figures)) };
        }),
      );
      failingInputs = rows.filter((_, i) => checked[i]!.fails).map(([id]) => id);
      movingInputs = rows.filter((_, i) => checked[i]!.moves).map(([id]) => id);
      if (movingInputs.length === 0) return refused("noSpot");
      // Its markers are the inputs' source cells: a [^label] in a name or the file's prose isn't one.
      markers = inputMarkers(text, label, rows.map(([id]) => id));
      failing = inputMarkers(text, label, failingInputs);
      moving = inputMarkers(text, label, movingInputs);
      movingKeys = movingInputs;
    }

    const planned = planFix({ text, label, ...(markers ? { markers } : {}), failing, moving, spot, date: now().toISOString().slice(0, 10) });
    // The inputs whose source changes: every failing one when the footnote changes itself.
    const inputs = planned.inPlace ? failingInputs : movingInputs;
    const reach =
      inputs === undefined
        ? undefined
        : reachOf({
            calcPath: file,
            calcText: text,
            inputs,
            notes: store
              .files(dossierId)
              .filter((p) => p.startsWith("notes/"))
              .flatMap((p) => {
                const noteText = store.fileText(dossierId, p);
                return noteText === undefined ? [] : [{ path: p, text: noteText }];
              }),
          });
    return {
      ok: true,
      fix: {
        changes: planned.changes,
        heads: [...heads],
        footnote,
        moving: planned.inPlace ? [] : movingKeys,
        preview: {
          file,
          removed: [...planned.removed],
          added: [...planned.added],
          ...(planned.newLabel !== undefined ? { moves: { from: label, to: planned.newLabel, count: moving.length } } : {}),
          inPlace: planned.inPlace,
          spot,
          ...(reach
            ? {
                reach: {
                  calcs: [...reach.calcs],
                  notes: reach.notes.map((n) => ({ ...n, title: describeNote(n.path, store.fileText(dossierId, n.path) ?? "").title })),
                },
              }
            : {}),
        },
      },
    };
  };

  return { plan };
};
