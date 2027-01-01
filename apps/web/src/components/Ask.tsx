import { type ReactNode, useEffect } from "react";

/** A question before something that isn't undone with a key, in its place on the page. Esc cancels it, and nothing else. */
export function Ask({
  label,
  yes,
  busy = false,
  problem,
  onYes,
  onNo,
  children,
}: {
  label: string;
  yes: string;
  busy?: boolean;
  problem?: string | undefined;
  onYes: () => void;
  onNo: () => void;
  children: ReactNode;
}) {
  // In the capture phase: Esc mustn't also close what's open beside it.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      // ⌘K's own Esc, opened over the question.
      if (event.key !== "Escape" || (event.target instanceof Element && event.target.closest('[aria-modal="true"]'))) return;
      event.stopImmediatePropagation();
      onNo();
    };
    window.addEventListener("keydown", onKey, { capture: true });
    return () => window.removeEventListener("keydown", onKey, { capture: true });
  }, [onNo]);
  return (
    <div role="alertdialog" aria-label={label} className="mb-5 rounded border border-line bg-panel px-3 py-2.5 font-ui text-[13px] leading-normal shadow-sm">
      {children}
      {problem && <p className="mt-1.5 text-broken">{problem}</p>}
      <div className="mt-2.5 flex gap-2">
        <button
          type="button"
          autoFocus
          onClick={onYes}
          disabled={busy}
          className="flex h-7 items-center rounded border border-accent bg-accent-bg px-2.5 font-medium hover:bg-selected disabled:opacity-60"
        >
          {yes}
        </button>
        <button type="button" onClick={onNo} className="flex h-7 items-center rounded border border-line bg-bg px-2.5 hover:bg-selected">
          Cancel
        </button>
      </div>
    </div>
  );
}
