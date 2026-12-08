import { test } from "node:test";
import assert from "node:assert/strict";
import type { AuthorshipRange, Citation } from "@capinaut/contracts";
import { marginMark, sourceLabel } from "../src/note-display.ts";

const agent = { _tag: "Agent", harness: "claude-code", sessionId: "s_0123456789" } as const;
const analyst = { _tag: "Analyst", device: "laptop" } as const;
const ranges: Array<AuthorshipRange> = [
  { from: 0, to: 10, author: agent, at: "2026-12-08T10:00:00.000Z" },
  { from: 10, to: 20, author: analyst, at: "2026-12-08T12:00:00.000Z" },
  { from: 20, to: 30, author: agent, at: "2026-12-08T11:00:00.000Z" },
];

test("a block's margin mark says who wrote it, and the latest change in it", () => {
  assert.deepEqual(marginMark(ranges, 2, 8), { kind: "agent", authors: [agent], at: "2026-12-08T10:00:00.000Z" });
  assert.deepEqual(marginMark(ranges, 12, 18), { kind: "analyst", authors: [analyst], at: "2026-12-08T12:00:00.000Z" });
  assert.deepEqual(marginMark(ranges, 5, 25), { kind: "mixed", authors: [agent, analyst], at: "2026-12-08T12:00:00.000Z" });
  // Two agent changes are still the agent's.
  assert.equal(marginMark(ranges, 0, 30)?.kind, "mixed");
  assert.equal(marginMark([ranges[0]!, ranges[2]!], 0, 30)?.kind, "agent");
  assert.equal(marginMark(ranges, 40, 50), undefined);
  assert.equal(marginMark([{ from: 0, to: 5, author: { _tag: "Disk" }, at: "2026-12-08T10:00:00.000Z" }], 0, 5)?.kind, "disk");
});

const citation = (id: string, fields: Record<string, string>, kind: Citation["kind"] = "provider"): Citation => ({
  id,
  number: 1,
  kind,
  fields,
  text: Object.entries(fields).map(([k, v]) => `${k}=${v}`).join("; "),
});

test("a source block reads as a short label", () => {
  assert.deepEqual(
    sourceLabel(citation("s1", { provider: "ceewire", doc: "d1", title: "Q3 2026 interim report", page: "4", quote: "Revenue" })),
    { title: "Q3 2026 interim report", detail: "p. 4 · “Revenue”" },
  );
  assert.deepEqual(sourceLabel(citation("s2", { provider: "ceewire", doc: "d2", period: "2026-12-07" })), { title: "d2", detail: "2026-12-07" });
  assert.deepEqual(sourceLabel(citation("c1", { calc: "calcs/2026-12-08-capital.md#c1" }, "calc")), {
    title: "Calculation",
    detail: "calcs/2026-12-08-capital.md#c1",
  });
  assert.deepEqual(sourceLabel(citation("n1", { note: "notes/call.md" }, "note")), { title: "Analyst note", detail: "notes/call.md" });
  assert.deepEqual(sourceLabel({ ...citation("x", {}, "other"), text: "see the AGM minutes" }), { title: "see the AGM minutes" });
});
