import { useEffect } from "react";

export const isMac = /Mac|iPhone|iPad/.test(navigator.userAgent);

/** The palette key as the analyst's platform writes it. */
export const paletteKey = isMac ? "⌘K" : "Ctrl K";

/** Focus is in a field: single-key shortcuts leave the key to it. */
export const typing = (target: EventTarget | null) =>
  target instanceof HTMLElement && (target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName));

/** A dialog, a question or the cite picker is open: a key that works from anywhere waits for it. */
export const overlayOpen = () => document.querySelector('[role="dialog"], [role="alertdialog"], [aria-modal="true"]') !== null;

/**
 * A single-key shortcut such as `P`. It doesn't fire while typing in a
 * field or with a modifier held. Every shortcut will be changeable (slice 8).
 */
export const useKey = (key: string, action: () => void, enabled = true) => {
  useEffect(() => {
    if (!enabled) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.metaKey || event.ctrlKey || event.altKey || typing(event.target)) return;
      if (event.key.toLowerCase() === key.toLowerCase()) {
        event.preventDefault();
        action();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [key, action, enabled]);
};

/** A Shift shortcut such as `⇧C`. Like `useKey`, it doesn't fire while typing or with another modifier held. */
export const useShiftKey = (key: string, action: () => void, enabled = true) => {
  useEffect(() => {
    if (!enabled) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.metaKey || event.ctrlKey || event.altKey || !event.shiftKey || typing(event.target)) return;
      if (event.key.toLowerCase() === key.toLowerCase()) {
        event.preventDefault();
        action();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [key, action, enabled]);
};

/** ⌘K or Ctrl+K, which works even while typing. */
export const usePaletteKey = (action: () => void) => {
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        action();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [action]);
};
