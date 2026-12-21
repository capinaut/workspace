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
  sourceFields,
} from "./citation-check.ts";
import { inputMarkers, planFix, planPick, reachOf, relocate, sourceBlocks } from "./citation-fix.ts";
import { type CitationHealthService, FLAGGED, markerResult } from "./citation-health.ts";
import { type CitePicker, labelFor, ownCalcsOf, PREFIX, type PickedSource } from "./cite-picker.ts";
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
  /** What a pick from the cite picker writes. */
  readonly picker?: CitePicker;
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
    // A pick needs no spot; Use this spot does.
    const spot = health!.found;
    if (target.how._tag === "UseSpot" && spot === undefined) return refused("noSpot");
    const calc = fields.get("calc");
    if (calc !== undefined && health!.source !== undefined)
      // A calc mark: the calc file's footnote its health comes from.
      return { ok: true as const, kind: "calc" as const, file: health!.source.path, label: health!.source.citationId, spot, marker, footnote };
    if (calc !== undefined && target.how._tag === "UseSpot") return refused("noSpot");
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
    const how = target.how;
    // What the moving markers will cite: the footnote at the spot, or the picked source.
    let after: Map<string, string>;
    let picked: (PickedSource & { readonly to: { readonly label: string; readonly reused: boolean } }) | undefined;
    if (how._tag === "UseSpot") {
      const relocated = relocate(footnote, spot!);
      // Already at the spot: the recheck hasn't caught up with an applied fix, or an edit. A split would add a copy of it.
      if (relocated === footnote) return refused("notFlagged");
      after = footnotes(relocated).get(label)!;
    } else {
      const source = options.picker?.source(dossierId, how.pick, file);
      if (source === undefined) return refused("notRecorded");
      const to = labelFor(text, source, file.startsWith("notes/") ? ownCalcsOf(store, dossierId, file) : []);
      // The footnote is that source already.
      if (to.label === label) return refused("notRecorded");
      picked = { ...source, to };
      after = sourceFields(source.body);
    }
    const checker = makeChecker({ reader, calcFile: (p) => store.fileText(dossierId, p), now });
    // A picked note, calc or own statement can't be checked against a document: it takes every failing marker it's picked for.
    const verifiesThere = async (figures: ReadonlyArray<string>) =>
      (picked !== undefined && picked.kind !== "provider") || (await checker.checkSource(after, figures)).state === "verified";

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
      // A picked note or own statement vouches for the marker it's picked for, not for the others failing.
      const others = async (m: (typeof markers)[number]) => (picked !== undefined && picked.kind !== "provider" ? opened === undefined : verifiesThere(m.figures));
      let moves = await Promise.all(markers.map(async (m, i) => fails[i]! && (m.key === opened?.key || (await others(m)))));
      // Opened from Sources, and the picked source shows none of them: still the analyst's choice for all of them.
      if (picked !== undefined && !moves.includes(true)) moves = fails;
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
      // A picked source that shows none of them is still the analyst's choice for all of them.
      if (picked !== undefined && movingInputs.length === 0) movingInputs = failingInputs;
      if (movingInputs.length === 0) return refused(picked === undefined ? "noSpot" : "notFlagged");
      // Its markers are the inputs' source cells: a [^label] in a name or the file's prose isn't one.
      markers = inputMarkers(text, label, rows.map(([id]) => id));
      failing = inputMarkers(text, label, failingInputs);
      moving = inputMarkers(text, label, movingInputs);
      movingKeys = movingInputs;
    }

    const date = now().toISOString().slice(0, 10);
    const planned =
      picked === undefined
        ? planFix({ text, label, ...(markers ? { markers } : {}), failing, moving, spot: spot!, date })
        : planPick({
            text,
            label,
            ...(markers ? { markers } : {}),
            moving,
            body: picked.body,
            to: picked.to,
            keepsLabel: picked.kind !== "calc" && new RegExp(`^${PREFIX[picked.kind]}\\d+$`).test(label),
            date,
          });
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
          ...(picked === undefined ? { spot: spot! } : { picked: picked.title }),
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
