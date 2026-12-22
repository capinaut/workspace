import type { HealthCounts } from "@capinaut/contracts";
import { health as states } from "@capinaut/tokens";

/** A note list's cell: shows something only when a citation needs checking, is broken or is being checked. */
export function NeedsALook({ health }: { health: HealthCounts }) {
  return (
    <td className="py-2 pr-4 align-top font-mono whitespace-nowrap">
      {health.toCheck > 0 && (
        <span className="mr-2 text-to-check">
          {health.toCheck} {states.toCheck.symbol}
        </span>
      )}
      {health.broken > 0 && (
        <span className="text-broken">
          {health.broken} {states.broken.symbol}
        </span>
      )}
      {health.checking > 0 && health.toCheck + health.broken === 0 && <span className="font-ui text-[11.5px] text-muted">checking…</span>}
    </td>
  );
}
