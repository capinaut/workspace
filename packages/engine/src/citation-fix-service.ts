import { ANALYST_NOTES, isNotePath, placeOf, researchPathOf } from "@capinaut/contracts";
import type { CitationFixPreview, CitationFixRefused, CitePick, FoundSpot, PreviewFixPayload, TextChange } from "@capinaut/contracts";
import {
  type Checker,
  type CheckResult,
  type DocumentReader,
  footnotes,
  inputsCiting,
  makeChecker,
  markersIn,
  noProviders,
  sourceFields,
} from "./citation-check.ts";
import { type FixPlan, inputMarkers, planFix, planPick, reachOf, relocate, sourceBlocks } from "./citation-fix.ts";
import { type CitationHealthService, FLAGGED, markerResult } from "./citation-health.ts";
import { type CitePicker, labelFor, ownCalcsOf, PREFIX } from "./cite-picker.ts";
import { isCalcFile } from "./analyst-notes.ts";
import { noteTitle } from "./note-home.ts";
import type { Store } from "./store.ts";

// Fixing a flagged citation (docs/ui/slice-2.md#5-fix-a-flagged-citation), by
// Use this spot or by a pick from the cite picker (§6): works out what a fix
// writes, from the opened marker's health and the file's text. The workspace
// previews it, and applies it as the analyst's change.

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
   * What Use this spot, or a pick, writes for a footnote of a note (its opened
   * marker, by key), in the file it changes as that file is when it's called.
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
    const marker = target.marker === undefined ? undefined : markersIn(text, target.citationId, (p) => store.fileText(target.dossierId, p)).find((m) => m.key === target.marker);
    if (target.marker !== undefined && marker === undefined) return refused("stale");
    const footnote = options.health?.results(target.dossierId, target.path)?.byId.get(target.citationId);
    const health = marker === undefined ? footnote : markerResult(footnote, marker.key);
    if (health?.mismatch !== undefined) return refused("mismatch");
    if (!flagged(health)) return refused("notFlagged");
    // Use this spot needs the spot the check found, and a calc mark's comes from its calc file's footnote; a pick needs neither.
    const usesSpot = target.how._tag === "UseSpot";
    const spot = health!.found;
    if (usesSpot && spot === undefined) return refused("noSpot");
    const calc = fields.get("calc");
    if (calc !== undefined && health!.source !== undefined)
      // A calc mark: the calc file's footnote its health comes from.
      return { ok: true as const, kind: "calc" as const, file: health!.source.path, label: health!.source.citationId, spot, marker, footnote };
    if (calc !== undefined && usesSpot) return refused("noSpot");
    return { ok: true as const, kind: "note" as const, file: target.path, label: target.citationId, spot, marker, footnote };
  };

  /** Where the fix sends the moving markers: Use this spot's re-anchored footnote, or a picked source. */
  interface Destination {
    readonly ok: true;
    /**
     * Whether a failing marker other than the one opened (or a calc file's
     * failing input) with these figures moves there. `markerOpened`: the fix
     * was opened from a marker, not from Sources.
     */
    readonly takes: (figures: ReadonlyArray<string>, markerOpened: boolean) => Promise<boolean>;
    /** When none would move: a pick still takes every failing one, the analyst's choice; Use this spot has nowhere to go. */
    readonly takesAllWhenNone: boolean;
    readonly plan: (input: { readonly markers?: ReadonlyArray<number>; readonly failing: ReadonlyArray<number>; readonly moving: ReadonlyArray<number> }) => FixPlan;
    readonly shown: Pick<CitationFixPreview, "spot" | "picked">;
  }

  type Planning = { readonly dossierId: string; readonly file: string; readonly text: string; readonly label: string; readonly checker: Checker; readonly date: string };

  /** Use this spot: the footnote, re-anchored where the check found the figure; failing markers it shows there move. */
  const toSpot = ({ text, label, checker, date }: Planning, footnote: string, spot: FoundSpot | undefined): Destination | FixRefusal => {
    if (spot === undefined) return refused("noSpot");
    const relocated = relocate(footnote, spot);
    // Already at the spot: the recheck hasn't caught up with an applied fix, or an edit. A split would add a copy of it.
    if (relocated === footnote) return refused("notFlagged");
    const after = footnotes(relocated).get(label)!;
    return {
      ok: true,
      takes: async (figures) => (await checker.checkSource(after, figures)).state === "verified",
      takesAllWhenNone: false,
      plan: (moves) => planFix({ text, label, ...moves, spot, date }),
      shown: { spot },
    };
  };

  /** Pick another source: a document source takes the failing markers it shows; a note, calc or own statement can't be checked, and vouches for what it's picked for. */
  const toPick = ({ dossierId, file, text, label, checker, date }: Planning, pick: CitePick): Destination | FixRefusal => {
    const source = options.picker?.source(dossierId, pick, file);
    if (source === undefined) return refused("notRecorded");
    const to = labelFor(text, source, !isCalcFile(file) ? ownCalcsOf(store, dossierId, file) : []);
    // The footnote is that source already.
    if (to.label === label) return refused("notRecorded");
    const after = sourceFields(source.body);
    const keepsLabel = source.kind !== "calc" && new RegExp(`^${PREFIX[source.kind]}\\d+$`).test(label);
    return {
      ok: true,
      takes:
        source.kind === "provider"
          ? async (figures) => (await checker.checkSource(after, figures)).state === "verified"
          : // Picked for the opened marker only; from Sources (or for a calc file's inputs), for every failing one.
            async (_, markerOpened) => !markerOpened,
      takesAllWhenNone: true,
      plan: ({ markers, moving }) => planPick({ text, label, ...(markers ? { markers } : {}), moving, body: source.body, to, keepsLabel, date }),
      shown: { picked: source.title },
    };
  };

  /** The notes a calc file's results can be cited in: its Dossier's, and the Analyst notes. Their paths start at the research folder. */
  const notesCiting = (dossierId: string, file: string) => {
    const at = placeOf(researchPathOf(dossierId, file));
    return [at.dossierId, ANALYST_NOTES].flatMap((id) =>
      store
        .files(id)
        .filter(isNotePath)
        .flatMap((p) => {
          const text = store.fileText(id, p);
          return text === undefined ? [] : [{ path: researchPathOf(id, p), text, calcPath: id === ANALYST_NOTES ? researchPathOf(at.dossierId, at.path) : at.path }];
        }),
    );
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
    const checker = makeChecker({ reader, calcFile: (p) => store.fileText(dossierId, p), now });
    const planning: Planning = { dossierId, file, text, label, checker, date: now().toISOString().slice(0, 10) };
    const to = target.how._tag === "UseSpot" ? toSpot(planning, footnote, spot) : toPick(planning, target.how.pick);
    if (!to.ok) return to;

    // workspace#54 rule 3: markers that still verify where the footnote points stay on it; failing ones the
    // destination shows move. When none still verifies, the footnote itself changes.
    let failing: Array<number>;
    let moving: Array<number>;
    let markers: Array<number> | undefined;
    let failingInputs: Array<string> | undefined;
    let movingInputs: Array<string> | undefined;
    let movingKeys: Array<string>;
    if (subject.kind === "note") {
      // A marker fails by its stored health; one still checking, or that couldn't be checked, may still verify.
      const all = markersIn(text, label, (p) => store.fileText(dossierId, p));
      // A Thesis draft's fields cite it too, by its label alone.
      if (all.some((m) => !text.startsWith("[^", m.at))) markers = all.map((m) => m.at);
      if (subject.marker !== undefined && !all.some((m) => m.key === subject.marker!.key)) return refused("stale");
      // Opened from Sources, with no marker: the one the footnote's spot was found for.
      const opened = subject.marker ?? all.find((m) => sameSpot(markerResult(subject.footnote, m.key)?.found, spot));
      const fails = all.map((m) => m.key === opened?.key || flagged(markerResult(subject.footnote, m.key)));
      let moves = await Promise.all(all.map(async (m, i) => fails[i]! && (m.key === opened?.key || (await to.takes(m.figures, opened !== undefined)))));
      if (to.takesAllWhenNone && !moves.includes(true)) moves = fails;
      failing = all.filter((_, i) => fails[i]).map((m) => m.at);
      moving = all.filter((_, i) => moves[i]).map((m) => m.at);
      movingKeys = all.filter((_, i) => moves[i]).map((m) => m.key);
      if (all.length > 0 && moving.length === 0) return refused("noSpot");
    } else {
      // A calc file's inputs on that footnote, checked now: failing where it points, and shown where the fix sends them.
      const rows = inputsCiting(text, label);
      const checked = await Promise.all(
        rows.map(async ({ figures }) => {
          const fails = flagged(await checker.checkSource(before, figures));
          return { fails, moves: fails && (await to.takes(figures, false)) };
        }),
      );
      failingInputs = rows.filter((_, i) => checked[i]!.fails).map(({ id }) => id);
      movingInputs = rows.filter((_, i) => checked[i]!.moves).map(({ id }) => id);
      if (to.takesAllWhenNone && movingInputs.length === 0) movingInputs = failingInputs;
      if (movingInputs.length === 0) return refused(to.takesAllWhenNone ? "notFlagged" : "noSpot");
      // Its markers are the inputs' source cells: a [^label] in a name or the file's prose isn't one.
      markers = inputMarkers(text, label, rows.map(({ id }) => id));
      failing = inputMarkers(text, label, failingInputs);
      moving = inputMarkers(text, label, movingInputs);
      movingKeys = movingInputs;
    }

    const planned = to.plan({ ...(markers ? { markers } : {}), failing, moving });
    // The inputs whose source changes: every failing one when the footnote changes itself.
    const inputs = planned.inPlace ? failingInputs : movingInputs;
    const reach =
      inputs === undefined
        ? undefined
        : reachOf({
            calcPath: file,
            calcText: text,
            inputs,
            notes: notesCiting(dossierId, file),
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
          ...to.shown,
          ...(reach
            ? {
                reach: {
                  calcs: [...reach.calcs],
                  notes: reach.notes.map(({ path: researchPath, marks }) => {
                    const at = placeOf(researchPath);
                    const noteText = store.fileText(at.dossierId, at.path) ?? "";
                    return { path: at.path, marks, title: noteTitle(at.dossierId, at.path, noteText) };
                  }),
                },
              }
            : {}),
        },
      },
    };
  };

  return { plan };
};
