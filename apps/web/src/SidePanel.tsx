import type { ReactNode } from "react";
import type { SearchPart } from "@capinaut/client-runtime";
import { Kbd } from "./components/Kbd.tsx";

/**
 * What every side panel has (docs/ui/notes-and-citations.md#selecting-text-in-a-note): the document viewer,
 * candidate sources and a Side question each sit beside the note or as the page, and close with Esc.
 */
export interface PanelControls {
  /** What it sits beside, in its buttons' words. */
  readonly file: "note" | "Thesis";
  readonly mode: "beside" | "page";
  /** Back beside the note; undefined when the window is too narrow for both. */
  readonly onBeside: (() => void) | undefined;
  /** As the page, or back beside the note. */
  readonly onPage: () => void;
  /** ← Back to what the panel held before this replaced it (browser Back). Undefined when it replaced nothing. */
  readonly onBack: (() => void) | undefined;
  readonly onClose: () => void;
}

/**
 * The panel's top row: ⇤ beside the note, ← Back, then on the right ⤢ and Close. `lead` goes before Back,
 * `pills` before ⤢, `links` between ⤢ and Close.
 */
export function PanelBar({ controls, lead, pills, links }: { controls: PanelControls; lead?: ReactNode; pills?: ReactNode; links?: ReactNode }) {
  const { file, mode, onBeside, onPage, onBack, onClose } = controls;
  return (
    <div className="flex flex-wrap items-center gap-2">
      {mode === "page" && onBeside !== undefined && (
        <button type="button" onClick={onBeside} className="viewer-button">
          ⇤ Show the {file} beside it
        </button>
      )}
      {lead}
      {onBack !== undefined && (
        <button type="button" className="viewer-button" onClick={onBack} title="Back (browser Back)">
          ← Back
        </button>
      )}
      <span className="flex-1" />
      {pills}
      <button type="button" onClick={onPage} className="viewer-icon" title={mode === "page" ? `Show the ${file} beside it` : "Open as the document page"}>
        ⤢
      </button>
      {links}
      <button type="button" onClick={onClose} className="viewer-button">
        Close <Kbd>Esc</Kbd>
      </button>
    </div>
  );
}

/**
 * Search instead (docs/ui/notes-and-citations.md#navigate-to-source, step 4): the company's documents searched
 * for the selection on purpose, its uncited part or the whole of it. `current`: what the open search is for.
 */
export function SearchInstead({ parts, current, onSearch }: { parts: ReadonlyArray<SearchPart>; current?: SearchPart | undefined; onSearch: (part: SearchPart) => void }) {
  const label = (part: SearchPart) => (part === "uncited" ? "The uncited part" : parts.length > 1 ? "All of it" : "The whole selection");
  return (
    <p className="flex shrink-0 flex-wrap items-center gap-2 border-b border-line px-3 py-1.5 text-[12px] text-muted">
      <span>{current === undefined ? "Search instead:" : "Searched for:"}</span>
      {parts.map((part) => (
        <button
          key={part}
          type="button"
          aria-pressed={current === undefined ? undefined : part === current}
          className="viewer-button"
          onClick={part === current ? undefined : () => onSearch(part)}
        >
          {label(part)}
        </button>
      ))}
    </p>
  );
}
