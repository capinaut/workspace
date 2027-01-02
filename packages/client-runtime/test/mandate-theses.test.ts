import assert from "node:assert/strict";
import { test } from "node:test";
import type { MandateThesis } from "@capinaut/contracts";
import { nextThesis, thesisBadge, thesisInView } from "../src/mandate-theses.ts";

const value: MandateThesis = {
  file: "thesis.md", mandate: { path: "mandates/value.md", name: "Quality value" }, live: { verdict: "buy", conviction: "low", version: 2 }, draft: "drafts/thesis-value.md", proposals: ["proposals/a.md"],
};
const growth: MandateThesis = { file: "thesis-growth.md", mandate: { path: "mandates/growth.md", name: "Growth" }, proposals: ["proposals/b.md"] };
const both = [value, growth];

test("the Mandate in view is the one whose Thesis, draft, proposal or earlier version is open, else the one picked last", () => {
  const at = (path?: string, picked?: string) => thesisInView(both, path, picked)?.file;
  for (const path of ["thesis.md", "drafts/thesis-value.md", "proposals/a.md", "history/thesis-v1.md"]) assert.equal(at(path, "thesis-growth.md"), "thesis.md", path);
  for (const path of ["thesis-growth.md", "proposals/b.md", "history/thesis-growth-v1.md"]) assert.equal(at(path, "thesis.md"), "thesis-growth.md", path);
  // One that's gone, or nothing open.
  assert.deepEqual([at("proposals/gone.md", "thesis-growth.md"), at(undefined, "thesis-growth.md"), at(), at(undefined, "thesis-income.md")], ["thesis-growth.md", "thesis-growth.md", "thesis.md", "thesis.md"]);
  assert.equal(thesisInView([], "thesis.md", undefined), undefined);
});

test("M goes round the Mandates, and nowhere with one", () => {
  assert.deepEqual([nextThesis(both, "thesis.md")?.file, nextThesis(both, "thesis-growth.md")?.file], ["thesis-growth.md", "thesis.md"]);
  assert.equal(nextThesis([value], "thesis.md"), undefined);
});

test("a badge has the signed verdict, and what's under way, the analyst's draft first", () => {
  assert.deepEqual(thesisBadge(value, true), {
    verdict: "Buy", mandate: "Quality value", next: { says: "your draft of the next version isn’t signed yet", whose: "analyst" },
    title: "Signed Thesis · v2 · low conviction · mandates/value.md · your draft of the next version isn’t signed yet",
  });
  assert.deepEqual(thesisBadge(growth, false), { verdict: undefined, mandate: "Growth", next: { says: "the agent proposes a Thesis", whose: "agent" }, title: "No signed Thesis · mandates/growth.md · the agent proposes a Thesis" });
  assert.deepEqual(thesisBadge({ ...growth, proposals: [] }, true).next, { says: "the agent is drafting a Thesis", whose: "agent" });
  assert.equal(thesisBadge({ ...growth, proposals: [] }, false).next, undefined);
});
