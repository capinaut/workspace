import type { ReactNode } from "react";

/** A key hint. Hints show by default; a setting will hide them (slice 8). */
export function Kbd({ children }: { children: ReactNode }) {
  return (
    <kbd className="rounded border border-b-2 border-line bg-panel px-1 font-mono text-[10.5px] text-muted">
      {children}
    </kbd>
  );
}
