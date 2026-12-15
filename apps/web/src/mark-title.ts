import type { NoteAuthor } from "@capinaut/contracts";
import { formatDay, formatTime, harnessName } from "./format.ts";

/** Who wrote a passage, when and on which device: a margin mark's hover. */
export const markTitle = (authors: ReadonlyArray<NoteAuthor>, at: string, devices: Readonly<Record<string, string>>) =>
  `${authors
    .map((a) =>
      a._tag === "Agent"
        ? `${harnessName(a.harness)}${a.sessionId ? `, session ${a.sessionId}` : ""}`
        : a._tag === "Analyst"
          ? `You${a.device ? ` on ${devices[a.device] ?? a.device}` : ""}`
          : "Changed on disk, outside Capinaut",
    )
    .join(" and ")} · ${formatDay(at)} ${formatTime(at)}`;
