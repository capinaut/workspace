import type { CitationFixPreview, CitePick } from "@capinaut/contracts";
import type { FixOffer } from "./note-display.ts";

// Fixing a flagged citation from the viewer's banner
// (docs/ui/slice-2.md#5-fix-a-flagged-citation): ⏎ shows the change, ⏎ again
// applies it, Esc cancels; after it's applied, ⏎ goes to the next flagged
// citation. P opens the cite picker (§6), and a pick shows its change the same
// way. Pure, so every Client steps the same.

/** The fix being shown or applied: `pick` for another source from the picker, else Use this spot (the contract's `FixCitationHow`). */
type WithPick = { readonly pick?: CitePick };

export type FixState =
  | { readonly step: "idle"; readonly problem?: string }
  | { readonly step: "picking" }
  | ({ readonly step: "previewing" } & WithPick)
  | ({ readonly step: "confirm"; readonly preview: CitationFixPreview } & WithPick)
  | ({
      readonly step: "applying";
      readonly preview: CitationFixPreview;
      /** The citation's health as last checked while the fix was on its way. */
      readonly checked?: { readonly checkedAt: string; readonly flagged: boolean };
    } & WithPick)
  | {
      readonly step: "done";
      readonly preview: CitationFixPreview;
      /** When the citation's health shown at the fix was checked; none for a footnote the fix put in. */
      readonly checkedAt: string | undefined;
    };

export type FixEvent =
  /** `onOtherControl`: focus is on a button or link other than the banner's ⏎ one, whose key it is. */
  | { readonly _tag: "Enter"; readonly onOtherControl?: boolean }
  | { readonly _tag: "Escape" }
  /** P: Pick another source. */
  | { readonly _tag: "Pick" }
  /** The analyst picked a candidate in the picker. */
  | { readonly _tag: "Picked"; readonly pick: CitePick }
  | { readonly _tag: "Previewed"; readonly preview: CitationFixPreview }
  /** `checkedAt`: when the citation's health shown at the fix, as it was sent, was checked. */
  | { readonly _tag: "Applied"; readonly checkedAt: string | undefined }
  /** The opened citation's health, as it is now. */
  | { readonly _tag: "Checked"; readonly checkedAt: string | undefined; readonly flagged: boolean }
  | { readonly _tag: "Failed"; readonly problem: string };

export interface FixTransition {
  readonly state: FixState;
  /** What to ask the Host for, or `next`: open the next flagged citation. */
  readonly run?: "preview" | "apply" | "next";
  /** The key was the banner's: it mustn't also do what it does elsewhere (Esc closing the viewer). */
  readonly handled: boolean;
}

export const idleFix: FixState = { step: "idle" };

const pickOf = (state: WithPick): WithPick => (state.pick !== undefined ? { pick: state.pick } : {});

/**
 * The banner's next step. `nextFlagged`: there's another flagged citation in
 * the note for ⏎ to go to once the fix is applied.
 */
export const fixFlow = (state: FixState, event: FixEvent, offer: FixOffer, nextFlagged = false): FixTransition => {
  const stay = (handled: boolean): FixTransition => ({ state, handled });
  switch (event._tag) {
    case "Enter":
      // While the Host works, ⏎ is still the banner's; otherwise a focused Cancel or reach line takes it.
      if (event.onOtherControl === true && state.step !== "previewing" && state.step !== "applying") return stay(false);
      switch (state.step) {
        case "idle":
          return offer === "useSpot" ? { state: { step: "previewing" }, run: "preview", handled: true } : stay(false);
        case "confirm":
          return { state: { step: "applying", preview: state.preview, ...pickOf(state) }, run: "apply", handled: true };
        case "done":
          return nextFlagged ? { state, run: "next", handled: true } : stay(false);
        // The picker's own: it picks the candidate it's on.
        case "picking":
          return stay(false);
        default:
          return stay(true);
      }
    case "Escape":
      // A pick's change goes back to the picker, to pick another.
      if ((state.step === "confirm" || state.step === "previewing") && state.pick !== undefined) return { state: { step: "picking" }, handled: true };
      if (state.step === "confirm" || state.step === "previewing" || state.step === "picking") return { state: idleFix, handled: true };
      // The fix is on its way: Esc can't take it back, nor close the viewer under it.
      return stay(state.step === "applying");
    case "Pick":
      return state.step === "idle" && offer !== "none" ? { state: { step: "picking" }, handled: true } : stay(false);
    case "Picked":
      return state.step === "picking" ? { state: { step: "previewing", pick: event.pick }, run: "preview", handled: false } : stay(false);
    // A result that comes after Esc cancelled (or for a step it isn't waiting on) is dropped.
    case "Previewed":
      return state.step === "previewing" ? { state: { step: "confirm", preview: event.preview, ...pickOf(state) }, handled: false } : stay(false);
    case "Applied":
      if (state.step !== "applying") return stay(false);
      // Checked again while it was on its way, and still flagged: the banner says what's wrong again.
      if (state.checked?.flagged === true && state.checked.checkedAt !== event.checkedAt) return { state: idleFix, handled: false };
      return { state: { step: "done", preview: state.preview, checkedAt: event.checkedAt }, handled: false };
    // Checked again since the fix and still flagged: the banner says what's wrong again (once it's applied).
    case "Checked":
      if (state.step === "applying" && event.checkedAt !== undefined)
        return { state: { ...state, checked: { checkedAt: event.checkedAt, flagged: event.flagged } }, handled: false };
      return state.step === "done" && event.flagged && event.checkedAt !== undefined && event.checkedAt !== state.checkedAt
        ? { state: idleFix, handled: false }
        : stay(false);
    case "Failed":
      return state.step === "previewing" || state.step === "applying" ? { state: { step: "idle", problem: event.problem }, handled: false } : stay(false);
  }
};

/**
 * The step a citation is left at when the Host answers after the analyst opened
 * another one: the fix landed or was refused, so coming back never finds it
 * stuck on "Applying…". A change shown to no one isn't kept.
 */
export const fixFlowAway = (state: FixState, event: Extract<FixEvent, { _tag: "Previewed" | "Applied" | "Failed" }>): FixState =>
  event._tag === "Previewed" ? (state.step === "previewing" ? idleFix : state) : fixFlow(state, event, "none").state;
