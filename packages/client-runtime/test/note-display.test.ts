import { test } from "node:test";
import assert from "node:assert/strict";
import type { AuthorshipRange, Citation } from "@capinaut/contracts";
import {
  foundDivider,
  healthHeading,
  healthLabel,
  healthLine,
  healthText,
  marginMark,
  nextReviewStatus,
  passageLabel,
  reviewLine,
  sourceLabel,
} from "../src/note-display.ts";

const agent = { _tag: "Agent", harness: "claude-code", sessionId: "s_0123456789" } as const;
const analyst = { _tag: "Analyst", device: "laptop" } as const;
const ranges: Array<AuthorshipRange> = [
  { from: 0, to: 10, author: agent, at: "2026-12-08T10:00:00.000Z", version: "v1" },
  { from: 10, to: 20, author: analyst, at: "2026-12-08T12:00:00.000Z", version: "v3" },
  { from: 20, to: 30, author: agent, at: "2026-12-08T11:00:00.000Z", version: "v2" },
];

test("a block's margin mark says who wrote it, and the latest change in it", () => {
  assert.deepEqual(marginMark(ranges, 2, 8), { kind: "agent", authors: [agent], at: "2026-12-08T10:00:00.000Z", version: "v1" });
  assert.deepEqual(marginMark(ranges, 12, 18), { kind: "analyst", authors: [analyst], at: "2026-12-08T12:00:00.000Z", version: "v3" });
  assert.deepEqual(marginMark(ranges, 5, 25), { kind: "mixed", authors: [agent, analyst], at: "2026-12-08T12:00:00.000Z", version: "v3" });
  // Two agent changes are still the agent's.
  assert.equal(marginMark(ranges, 0, 30)?.kind, "mixed");
  assert.equal(marginMark([ranges[0]!, ranges[2]!], 0, 30)?.kind, "agent");
  assert.equal(marginMark(ranges, 40, 50), undefined);
  assert.equal(marginMark([{ from: 0, to: 5, author: { _tag: "Disk" }, at: "2026-12-08T10:00:00.000Z", version: "v" }], 0, 5)?.kind, "disk");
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

test("a source's label shows its v0 quote, x_quote, and still reads a legacy quote", () => {
  assert.deepEqual(
    sourceLabel(citation("s1", { provider: "ceewire", doc: "d1", title: "Annual report 2025", page: "12", x_quote: "Net revenue rose 8%" })),
    { title: "Annual report 2025", detail: "p. 12 · “Net revenue rose 8%”" },
  );
  assert.equal(sourceLabel(citation("s2", { provider: "ceewire", doc: "d1", x_quote: "new", quote: "old" })).detail, "“new”");
});

test("a source's label reads where it points from the v0 locator keys", () => {
  const detail = (fields: Record<string, string>) => sourceLabel(citation("s1", { provider: "ceewire", doc: "d1", ...fields })).detail;
  assert.equal(detail({ page: "4", page_end: "5" }), "pp. 4–5");
  // As real notes write it: free text after the page, and a range in it.
  assert.equal(detail({ page: "4-5 (consolidated statement of financial position)" }), "pp. 4–5");
  assert.equal(detail({ section: "Risk factors", period: "FY2025" }), "section “Risk factors” · FY2025");
  assert.equal(detail({ table: "Segment revenue" }), "table “Segment revenue”");
  // No page, or only a chunk id, says nothing about where; `locator` isn't a v0 key.
  assert.equal(detail({ page: "n/a" }), undefined);
  assert.equal(detail({ page: "n/a (chunk 1b96c0de-0000-4000-8000-000000000000)" }), undefined);
  assert.equal(detail({ locator: "p. 3" }), undefined);
});

const counts = (c: Partial<Record<"verified" | "toCheck" | "broken" | "couldntCheck" | "checking", number>>) => ({
  verified: 0, toCheck: 0, broken: 0, couldntCheck: 0, checking: 0, ...c,
});

test("the health line is quiet when nothing is flagged, and says what is when something is", () => {
  assert.deepEqual(healthLine(counts({ verified: 7 })), { flagged: false, text: "7 of 7 citations verified" });
  assert.deepEqual(healthLine(counts({ verified: 5, couldntCheck: 2 })), { flagged: false, text: "5 of 7 citations verified · 2 couldn’t be checked" });
  assert.deepEqual(healthLine(counts({ checking: 3 })), { flagged: false, text: "Checking 3 citations…" });
  assert.deepEqual(healthLine(counts({ verified: 4, checking: 3 })), { flagged: false, text: "4 of 7 citations verified · checking 3" });
  assert.deepEqual(healthLine(counts({ verified: 4, toCheck: 1, broken: 2 })), { flagged: true, text: "1 to check · 2 broken" });
  assert.deepEqual(healthLine(counts({})), { flagged: false, text: "No citations to check" });
});

test("the review line: draft, reviewed by someone else, reviewed by you and changed since", () => {
  const review = { device: "laptop", at: "2026-12-15T14:02:00.000Z", version: "v7", changedSince: false };
  assert.deepEqual(reviewLine({ status: "draft" }), { text: "Draft", changedSince: false });
  assert.deepEqual(reviewLine({ status: "reviewed" }), { text: "Reviewed", changedSince: false });
  const mine = reviewLine({ status: "reviewed", review }, "en-US", new Date("2026-12-16T09:00:00.000Z"));
  assert.match(mine.text, /^Reviewed by you · [A-Z][a-z]{2} \d{1,2}:\d{2}\s[AP]M$/);
  assert.deepEqual([mine.changedSince, mine.version], [false, "v7"]);
  assert.equal(reviewLine({ status: "reviewed", review: { ...review, changedSince: true } }).changedSince, true);
  // Older than a week: the date, so it doesn't read as this week.
  assert.match(reviewLine({ status: "reviewed", review }, "en-US", new Date("2027-01-05T09:00:00.000Z")).text, /^Reviewed by you · Dec 1[45], \d{1,2}:\d{2}\s[AP]M$/);
});

test("⇧R marks a draft or a note that changed since reviewed, and sets any other reviewed note back to draft", () => {
  const review = { at: "2026-12-15T14:02:00.000Z", version: "v7", changedSince: false };
  assert.equal(nextReviewStatus({ status: "draft" }), "reviewed");
  assert.equal(nextReviewStatus({ status: "reviewed", review: { ...review, changedSince: true } }), "reviewed");
  assert.equal(nextReviewStatus({ status: "reviewed", review }), "draft");
  assert.equal(nextReviewStatus({ status: "reviewed" }), "draft");
});

test("a citation's state is worded once for every Client: the mark, the sources, the viewer's pill and banner", () => {
  const mismatch = { state: "broken", detail: "Doesn’t match", mismatch: { figure: "36,000", result: "34,784", unit: "EUR k" } } as const;
  assert.equal(healthLabel({ state: "toCheck" }), "? not at this locator");
  assert.equal(healthLabel(mismatch), "✗ doesn’t match its calc");
  assert.equal(healthText({ state: "broken", detail: "33,784 not found in the document." }), "✗ not found: 33,784 not found in the document.");
  assert.equal(healthHeading(mismatch), "✗ Doesn’t match its calc: the note says 36,000, the calc 34,784 EUR k.");
  assert.equal(healthHeading({ state: "toCheck", found: { page: 152 } }), "? Not at the cited spot. Found on p. 152.");
  assert.equal(healthHeading({ state: "toCheck", found: { charStart: 1, charEnd: 9 } }), "? Not at the cited spot. Found elsewhere in the document.");
  assert.equal(healthHeading({ state: "couldntCheck" }), "Couldn’t check.");
});

test("the viewer says where it found a figure: on a page, or for a character range, elsewhere in the document, with that passage", () => {
  assert.equal(foundDivider({ page: 152 }), "found on p. 152");
  assert.equal(foundDivider({}), "found elsewhere in the document");
  assert.equal(passageLabel({ page: 107 }, "cited"), "p. 107");
  assert.equal(passageLabel({}, "cited"), "the cited text");
  assert.equal(passageLabel({ page: 152 }, "found"), "p. 152");
  assert.equal(passageLabel({}, "found"), "the passage where it was found");
});
