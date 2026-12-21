import type { CitationFixPreview } from "@capinaut/contracts";
import type { FixOffer } from "./note-display.ts";

// Fixing a flagged citation from the viewer's banner
// (docs/ui/slice-2.md#5-fix-a-flagged-citation): ⏎ shows the change, ⏎ again
// applies it, Esc cancels; after it's applied, ⏎ goes to the next flagged
// citation. Pure, so every Client steps the same.

export type FixState =
  | { readonly step: "idle"; readonly problem?: string }
  | { readonly step: "previewing" }
  | { readonly step: "confirm"; readonly preview: CitationFixPreview }
  | { readonly step: "applying"; readonly preview: CitationFixPreview }
  | { readonly step: "done"; readonly preview: CitationFixPreview };

export type FixEvent =
  | { readonly _tag: "Enter" }
  | { readonly _tag: "Escape" }
  | { readonly _tag: "Previewed"; readonly preview: CitationFixPreview }
  | { readonly _tag: "Applied" }
  | { readonly _tag: "Failed"; readonly problem: string };

export interface FixTransition {
  readonly state: FixState;
  /** What to ask the Host for, or `next`: open the next flagged citation. */
  readonly run?: "preview" | "apply" | "next";
  /** The key was the banner's: it mustn't also do what it does elsewhere (Esc closing the viewer). */
  readonly handled: boolean;
}

export const idleFix: FixState = { step: "idle" };

export const fixFlow = (state: FixState, event: FixEvent, offer: FixOffer): FixTransition => {
  const stay = (handled: boolean): FixTransition => ({ state, handled });
  switch (event._tag) {
    case "Enter":
      switch (state.step) {
        case "idle":
          return offer === "useSpot" ? { state: { step: "previewing" }, run: "preview", handled: true } : stay(false);
        case "confirm":
          return { state: { step: "applying", preview: state.preview }, run: "apply", handled: true };
        case "done":
          return { state, run: "next", handled: true };
        default:
          return stay(true);
      }
    case "Escape":
      return state.step === "confirm" || state.step === "previewing" ? { state: idleFix, handled: true } : stay(false);
    // A result that comes after Esc cancelled (or for a step it isn't waiting on) is dropped.
    case "Previewed":
      return state.step === "previewing" ? { state: { step: "confirm", preview: event.preview }, handled: false } : stay(false);
    case "Applied":
      return state.step === "applying" ? { state: { step: "done", preview: state.preview }, handled: false } : stay(false);
    case "Failed":
      return state.step === "previewing" || state.step === "applying" ? { state: { step: "idle", problem: event.problem }, handled: false } : stay(false);
  }
};
