import { test } from "node:test";
import assert from "node:assert/strict";
import type { CiteCandidate } from "@capinaut/contracts";
import { candidateNote, citeOpenerBefore, searchCandidates, sentenceBefore } from "../src/cite-picker.ts";

// The cite picker (docs/ui/slice-2.md#6-the-cite-picker): what each candidate
// says, searching them, and where the editor opens it.

const source = (title: string, detail: string, contains: ReadonlyArray<string> = [], verified = false): CiteCandidate => ({
  pick: { _tag: "Source", path: "notes/a.md", citationId: "s1" },
  group: "source",
  title,
  detail,
  contains,
  verified,
});

test("a candidate says which figures it contains, else whether it's verified", () => {
  assert.equal(candidateNote(source("FY2025 report", "p. 107", ["617,636"], true)), "contains 617,636");
  assert.equal(candidateNote(source("FY2025 report", "p. 107", ["33,784", "617,636", "9,876", "1,234"])), "contains 33,784, 617,636 and 2 more");
  assert.equal(candidateNote(source("FY2025 report", "p. 107", [], true)), "verified");
  assert.equal(candidateNote(source("FY2025 report", "p. 107")), "");
});

test("search keeps the ranking and matches every word, in the title or where it is", () => {
  const all = [source("FY2025 annual report", "p. 107 · [^s1] in business-model"), source("H1 2026 report", "p. 4"), source("Press release", "p. 1 · annual")];
  assert.deepEqual(searchCandidates(all, "").map((c) => c.title), ["FY2025 annual report", "H1 2026 report", "Press release"]);
  assert.deepEqual(searchCandidates(all, "annual").map((c) => c.title), ["FY2025 annual report", "Press release"]);
  assert.deepEqual(searchCandidates(all, "Report 107").map((c) => c.title), ["FY2025 annual report"]);
});

test("the editor asks with the text before the cursor in its sentence, and opens the picker on a typed [^", () => {
  const text = "Revenue grew.\nDeposits were 617,636[^";
  assert.equal(sentenceBefore(text, text.length - 2), "Deposits were 617,636");
  // A figure already cited, or in an earlier sentence, isn't the one being cited.
  const cited = "Revenue 617,636.[^s1] Margin 12.5% [^";
  assert.equal(sentenceBefore(cited, cited.length - 2), " Margin 12.5% ");
  const earlier = "Revenue was 617,636. Margin was 12.5%.[^";
  assert.equal(sentenceBefore(earlier, earlier.length - 2), " Margin was 12.5%.");
  // The sentence the cursor ends, and a decimal point, keep the figure.
  const ended = "Revenue was 617,636. [^";
  assert.equal(sentenceBefore(ended, ended.length - 2), "Revenue was 617,636. ");
  assert.equal(citeOpenerBefore(text, text.length), true);
  assert.equal(citeOpenerBefore("617,636[^s1]", 9), false);
  assert.equal(citeOpenerBefore("[", 1), false);
});
