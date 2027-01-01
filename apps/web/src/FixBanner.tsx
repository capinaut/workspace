import { useCallback, useEffect, useRef, useState } from "react";
import {
  calcFileName,
  fixDiffLines,
  fixDone,
  fixFlow,
  fixFlowAway,
  fixOffer,
  fixProblem,
  fixSummary,
  healthHeading,
  idleFix,
  noSpotReason,
  ownFootnote,
  reachNoteLine,
  reachText,
  type FixError,
  type FixEvent,
  type FixOffer,
  type FixState,
  type ViewerTarget,
} from "@capinaut/client-runtime";
import type { CitationFixPreview, CitationHealth, CiteCandidatesPayload, CitePick, FixReach, PreviewFixPayload } from "@capinaut/contracts";
import { CitePicker } from "./CitePicker.tsx";
import { Kbd } from "./components/Kbd.tsx";
import { useConnection } from "./connection.tsx";
import { overlayOpen, typing } from "./keys.ts";

// Fixing a flagged citation in the viewer's banner (docs/ui/slice-2.md#5-fix-a-flagged-citation,
// variant A): the banner says what's wrong and offers Use this spot, and P picks another source
// (§6); ⏎ shows the change, ⏎ again applies it, Esc cancels; after it's applied, ⏎ goes to the
// next flagged citation.

export interface CitationFixContext {
  readonly dossierId: string;
  readonly notePath: string;
  readonly target: ViewerTarget;
  /** The opened citation's health, as the banner shows it. */
  readonly health: CitationHealth | undefined;
  /** Why none of the file's citations are fixed here. */
  readonly notFixedHere: string | undefined;
  /** Makes a file it can be fixed in, which is then what's read here. */
  readonly onFixInDraft?: (() => void) | undefined;
  /** Opens the next flagged citation in the note (Review flagged's next); undefined when no other is flagged. */
  readonly onNextFlagged: (() => void) | undefined;
  readonly onOpen: (target: ViewerTarget) => void;
  /** After a fix: what the viewer read before is stale. */
  readonly onFixed: () => void;
}

export interface CitationFix {
  readonly state: FixState;
  readonly offer: FixOffer;
  /** Said in place of a fix. */
  readonly notFixedHere: string | undefined;
  /** Offered with it while the citation is flagged: ⏎ makes the draft it can be fixed in. */
  readonly fixInDraft: (() => void) | undefined;
  /** A calc file's reach, read before ⏎ so it shows first. */
  readonly reach: { readonly file: string; readonly reach: FixReach } | undefined;
  /** Another flagged citation for ⏎ to go to once the fix is applied. */
  readonly nextFlagged: boolean;
  /** What the cite picker asks the Host for: candidates ranked by the figures this citation fails on. */
  readonly ask: CiteCandidatesPayload;
  readonly send: (event: FixEvent) => void;
}

/** A focused button or link other than the banner's ⏎ one (`data-primary`): ⏎ is its own. */
const otherControl = (target: EventTarget | null) =>
  target instanceof HTMLElement && target.matches("button:not([data-primary]), a[href]");

const keyOf = (target: ViewerTarget) => [target.path, target.citationId, target.marker ?? ""].join("\u0000");

/**
 * The fix of the opened marker of a note's own footnote, what the preview and the fix both name:
 * Use this spot, or the source picked for it.
 */
const fixOf = (dossierId: string, notePath: string, target: Pick<ViewerTarget, "citationId" | "marker">, pick?: CitePick): PreviewFixPayload => ({
  dossierId,
  path: notePath,
  citationId: target.citationId,
  marker: target.marker,
  how: pick === undefined ? { _tag: "UseSpot" } : { _tag: "Pick", pick },
});

/** The banner's fix for the opened citation: its step, kept per opened citation, and ⏎ / Esc while it's shown. */
export const useCitationFix = (context: CitationFixContext): CitationFix => {
  const connection = useConnection();
  const { dossierId, notePath, target, health, notFixedHere } = context;
  const key = keyOf(target);
  // Only a note's own citation is fixed from here; a calc mark's fix goes to its calc file on the Host.
  const fixable = notFixedHere === undefined && ownFootnote(target, notePath) && health !== undefined;
  const offer: FixOffer = fixable ? fixOffer(health) : "none";

  const [held, setHeld] = useState<{ key: string; state: FixState }>({ key, state: idleFix });
  const latest = useRef({ held, offer, context });
  latest.current = { held, offer, context };
  const state = held.key === key ? held.state : idleFix;

  const send = useCallback(
    (event: FixEvent, forKey: string = keyOf(latest.current.context.target)): boolean => {
      const { held, offer, context } = latest.current;
      // A result for a citation no longer opened isn't shown, but still settles that citation's step.
      if (forKey !== keyOf(context.target)) {
        if (held.key === forKey && (event._tag === "Previewed" || event._tag === "Applied" || event._tag === "Failed")) {
          const settled = { key: forKey, state: fixFlowAway(held.state, event) };
          latest.current = { ...latest.current, held: settled };
          setHeld(settled);
        }
        return false;
      }
      const now = held.key === forKey ? held.state : idleFix;
      const next = fixFlow(now, event, offer, context.onNextFlagged !== undefined);
      const kept = { key: forKey, state: next.state };
      latest.current = { ...latest.current, held: kept };
      setHeld(kept);
      const { dossierId, notePath, target } = context;
      // The fix the step is about: the pick it shows or applies, else Use this spot.
      const step = next.state;
      const subject = fixOf(dossierId, notePath, target, step.step === "previewing" || step.step === "applying" ? step.pick : undefined);
      const failed = (error: FixError) => send({ _tag: "Failed", problem: fixProblem(error) }, forKey);
      if (next.run === "preview") {
        connection.previewFix(subject).then(
          (result) => (result.ok ? send({ _tag: "Previewed", preview: result.value }, forKey) : failed(result.error)),
          () => failed({ _tag: "Defect" }),
        );
      } else if (next.run === "apply" && next.state.step === "applying") {
        const preview = next.state.preview;
        // The health shown at the fix: a result after it, while it's on its way, is the recheck.
        const checkedAt = context.health?.checkedAt;
        connection.fixCitation({ ...subject, base: preview.base, fingerprint: preview.fingerprint }).then(
          (result) => {
            if (!result.ok) return failed(result.error);
            context.onFixed();
            send({ _tag: "Applied", checkedAt }, forKey);
            // Markers that moved now cite the new footnote: open it, still saying it's fixed, if the analyst is still on this citation.
            const stillOpen = forKey === keyOf(latest.current.context.target);
            if (stillOpen && preview.moves !== undefined && !preview.inPlace && preview.file === notePath) {
              const moved = { path: notePath, citationId: preview.moves.to };
              const done = { key: keyOf(moved), state: { step: "done", preview, checkedAt: undefined } as const };
              latest.current = { ...latest.current, held: done };
              setHeld(done);
              context.onOpen(moved);
            }
          },
          () => failed({ _tag: "Defect" }),
        );
      } else if (next.run === "next") context.onNextFlagged?.();
      return next.handled;
    },
    [connection],
  );

  // ⏎, Esc and P, in the capture phase: Esc cancelling the change mustn't also close the viewer.
  const shown = offer !== "none" || state.step !== "idle";
  useEffect(() => {
    if (!shown) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.metaKey || event.ctrlKey || event.altKey || event.shiftKey || typing(event.target)) return;
      // A question over the note is cancelled first.
      if (event.key === "Escape" && document.querySelector('[role="alertdialog"]') !== null) return;
      // A dialog's own keys: ⌘K, or a question asked over the note.
      if (event.target instanceof Element && event.target.closest('[aria-modal="true"], [role="alertdialog"]')) return;
      const key = event.key === "p" || event.key === "P" ? "P" : event.key;
      if (key !== "Enter" && key !== "Escape" && key !== "P") return;
      const fixEvent: FixEvent = key === "Enter" ? { _tag: "Enter", onOtherControl: otherControl(event.target) } : key === "P" ? { _tag: "Pick" } : { _tag: "Escape" };
      if (send(fixEvent)) {
        event.preventDefault();
        event.stopPropagation();
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [shown, send]);

  const flaggedNow = health?.state === "toCheck" || health?.state === "broken";
  const fixInDraft = notFixedHere !== undefined && flaggedNow && ownFootnote(target, notePath) ? context.onFixInDraft : undefined;
  useEffect(() => {
    if (fixInDraft === undefined) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Enter" || event.metaKey || event.ctrlKey || event.altKey || event.shiftKey || typing(event.target) || otherControl(event.target) || overlayOpen()) return;
      event.preventDefault();
      event.stopPropagation();
      if (!event.repeat) fixInDraft();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [fixInDraft]);

  // Checked again after the fix: still flagged, the banner says what's wrong again.
  const checkedAt = health?.checkedAt;
  useEffect(() => {
    if (checkedAt !== undefined) send({ _tag: "Checked", checkedAt, flagged: flaggedNow }, key);
  }, [send, key, checkedAt, flaggedNow]);

  // A calc mark's fix changes its calc file: its reach shows before ⏎.
  const [reach, setReach] = useState<{ key: string; file: string; reach: FixReach } | undefined>(undefined);
  const calcFix = offer === "useSpot" && health?.source !== undefined;
  const stamp = `${key}\u0000${health?.checkedAt ?? ""}`;
  const { citationId, marker } = target;
  useEffect(() => {
    if (!calcFix) return;
    let current = true;
    connection
      .previewFix(fixOf(dossierId, notePath, { citationId, marker }))
      .then(
        (result) => {
          if (current && result.ok && result.value.reach !== undefined) setReach({ key: stamp, file: result.value.file, reach: result.value.reach });
        },
        () => undefined,
      );
    return () => {
      current = false;
    };
  }, [connection, calcFix, stamp, dossierId, notePath, citationId, marker]);

  const previewed = state.step === "confirm" || state.step === "applying" || state.step === "done" ? state.preview : undefined;
  const shownReach =
    previewed?.reach !== undefined
      ? { file: previewed.file, reach: previewed.reach }
      : reach !== undefined && reach.key === stamp
        ? { file: reach.file, reach: reach.reach }
        : undefined;
  const ask = { dossierId, path: notePath, fixing: { citationId, ...(marker !== undefined ? { marker } : {}) } };
  return { state, offer, notFixedHere, fixInDraft, reach: shownReach, nextFlagged: context.onNextFlagged !== undefined, ask, send: (event) => void send(event) };
};

const showingPick = (state: FixState) => (state.step === "previewing" || state.step === "confirm") && state.pick !== undefined;

/** The viewer's flagged banner, grown into the fix. */
export function Banner({ health, fix }: { health: CitationHealth | undefined; fix: CitationFix }) {
  const { state, offer } = fix;
  const done = state.step === "done";
  const tone = done ? "analyst" : health?.state === "toCheck" ? "to-check" : health?.state === "broken" ? "broken" : "muted";
  const flagged = health?.state === "toCheck" || health?.state === "broken";
  const reason = health === undefined ? undefined : fix.notFixedHere !== undefined ? (flagged ? fix.notFixedHere : undefined) : noSpotReason(health);
  const showing = state.step === "confirm" || state.step === "applying" ? state.preview : undefined;
  return (
    <div className="viewer-banner mx-4 mt-4 rounded border px-3 py-2.5 text-[12.5px]" data-tone={tone}>
      <p className="font-semibold">{done ? fixDone(state.preview).heading : health ? healthHeading(health) : ""}</p>
      {!done && health?.detail && <p className="mt-0.5 text-muted">{health.detail}</p>}
      {fix.reach && <ReachLine file={fix.reach.file} reach={fix.reach.reach} />}
      {!done && fix.notFixedHere === undefined && health?.mismatch !== undefined && (
        <p className="mt-1 text-muted">A fix never changes a number: correcting it is your own edit in the note.</p>
      )}
      {state.step === "idle" && reason && <p className="mt-1 text-muted">{reason}</p>}
      {fix.fixInDraft !== undefined && (
        <button type="button" className="viewer-button mt-2" data-primary onClick={fix.fixInDraft}>
          Fix it in your draft <Kbd>⏎</Kbd>
        </button>
      )}
      {state.step === "idle" && state.problem !== undefined && <p className="mt-1 text-broken">{state.problem}</p>}

      {(state.step === "idle" || state.step === "previewing") && offer !== "none" && (
        <div className="mt-2 flex flex-wrap items-center gap-2">
          {offer === "useSpot" && (
            <button type="button" className="viewer-button" data-primary disabled={state.step === "previewing"} onClick={() => fix.send({ _tag: "Enter" })}>
              {state.step === "previewing" && !showingPick(state) ? "Reading the change…" : "Use this spot"} <Kbd>⏎</Kbd>
            </button>
          )}
          <button type="button" className="viewer-button" disabled={state.step === "previewing"} onClick={() => fix.send({ _tag: "Pick" })}>
            {state.step === "previewing" && showingPick(state) ? "Reading the change…" : "Pick another source"} <Kbd>P</Kbd>
          </button>
        </div>
      )}

      {state.step === "picking" && (
        <div className="mt-2">
          <CitePicker ask={fix.ask} onPick={(pick) => fix.send({ _tag: "Picked", pick })} onClose={() => fix.send({ _tag: "Escape" })} />
        </div>
      )}

      {showing && (
        <>
          <p className="mt-2 font-semibold">
            This is the change. Press <Kbd>⏎</Kbd> again to apply it, <Kbd>Esc</Kbd> to cancel.
          </p>
          <p className="mt-0.5 text-muted">{fixSummary(showing)}</p>
          {(showing.removed.length > 0 || showing.added.length > 0) && <Diff preview={showing} />}
          <div className="mt-2 flex gap-2">
            <button type="button" className="viewer-button" data-primary disabled={state.step === "applying"} onClick={() => fix.send({ _tag: "Enter" })}>
              {state.step === "applying" ? "Applying…" : "Apply"} <Kbd>⏎</Kbd>
            </button>
            <button type="button" className="viewer-button" disabled={state.step === "applying"} onClick={() => fix.send({ _tag: "Escape" })}>
              Cancel <Kbd>Esc</Kbd>
            </button>
          </div>
        </>
      )}

      {done && (
        <div className="mt-2 flex flex-wrap items-center gap-2">
          <span className="text-muted">{fixDone(state.preview).detail}</span>
          {fix.nextFlagged && (
            <button type="button" className="viewer-button" onClick={() => fix.send({ _tag: "Enter" })}>
              Next flagged <Kbd>⏎</Kbd>
            </button>
          )}
        </div>
      )}
    </div>
  );
}

function Diff({ preview }: { preview: CitationFixPreview }) {
  return (
    <div className="mt-2 rounded border border-line bg-panel text-[11.5px]">
      <p className="border-b border-line px-2 py-1 font-mono text-muted">{preview.file}</p>
      <pre className="overflow-x-auto px-2 py-1.5 font-mono leading-snug break-all whitespace-pre-wrap">
        {fixDiffLines(preview).map((line, i) => (
          <span key={i} className="block" data-diff={line.kind}>
            {line.text}
          </span>
        ))}
      </pre>
    </div>
  );
}

function ReachLine({ file, reach }: { file: string; reach: FixReach }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="mt-2 rounded border border-line bg-bg px-2 py-1.5 text-[12px]">
      <button type="button" className="text-left" onClick={() => setOpen(!open)} aria-expanded={open}>
        This source is in the calc file <span className="font-mono">{calcFileName(file)}</span>.{" "}
        <span className="font-semibold">{reachText(reach)}</span>. {open ? "▾" : "▸"}
      </button>
      {open && (
        <div className="mt-1 text-muted">
          {reach.calcs.length > 0 && (
            <ul className="mt-1">
              {reach.calcs.map((calc) => (
                <li key={calc.id}>
                  <span className="font-mono text-fg">{calc.id}</span> {calc.what}
                </li>
              ))}
            </ul>
          )}
          {reach.notes.length > 0 && (
            <ul className="mt-1">
              {reach.notes.map((note) => (
                <li key={note.path} title={note.path}>
                  {reachNoteLine(note)}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}
