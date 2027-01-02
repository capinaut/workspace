import assert from "node:assert/strict";
import { test } from "node:test";
import { compareTheses, type ComparePart } from "@capinaut/client-runtime";
import { describeNote } from "../src/notes.ts";
import { deskItems, draftOfProposal, draftOfSigned } from "../src/thesis-desk.ts";
import { readThesis } from "../src/thesis-file.ts";
import { proposalText, thesisText } from "./thesis-fixture.ts";

// Compare (docs/ui/slice-3.md#4-answer-the-agent-and-redraft), on files as the Host reads them.

const side = (text: string) => ({ text, thesis: readThesis(text)!, citations: describeNote("drafts/thesis-x.md", text).citations, desk: { items: deskItems(text, undefined, {}) } });
const show = (part: ComparePart) => {
  if (part._tag === "Same") return `${part.paragraphs} same`;
  if (part._tag === "Sources") return `${part.name}: ${part.mine.length} | ${part.theirs.length}, ${part.same} same`;
  const said = (spans: typeof part.mine) => spans?.map((s) => (s.changed ? `*${s.text}*` : s.text)).join("") ?? "–";
  return `${part.name ? `${part.name}: ` : ""}${said(part.mine)} | ${said(part.theirs)}`;
};
const compared = (mine: string, theirs: string) => compareTheses(side(mine), side(theirs)).map((g) => [g.name, ...g.items.map((i) => [i.name, i.only, ...i.parts.map(show)])]);
const draft = draftOfProposal(proposalText(), "proposals/p.md", []);

test("a draft and the proposal it's from don't differ, whatever was answered or how the sources are labelled", () => {
  assert.deepEqual(compared(draft, proposalText()), []);
  assert.deepEqual(compared(draft.replace("status: open", "status: answered\n    answer: No"), proposalText()), []);
  assert.deepEqual(compared(draft, proposalText().replaceAll("s3]", "s7]").replace("cites: [c6, s2], sugg", "cites: [s2, c6], sugg")), []);
});

test("fields that differ are shown side by side with the words that changed, and what only one side has says so", () => {
  const theirs = proposalText()
    .replace("verdict: buy", "verdict: hold")
    .replace('low: "12.70"', 'low: "11.90"')
    .replace("stays above 13% (13.8%)", "stays above 14% (13.8%)")
    .replace("  - id: p2\n    claim: The deposit franchise holds\n    cites: []\n", "  - { id: p3, claim: Fees grow, cites: [s2] }\n")
    .replace("status: watch, cites: [c6]", "status: clear, cites: [s2]")
    .replace("based_on:", '  - { id: q2, question: "Is 2027 too soon?", assumed: "No", changes_verdict: false, status: open }\nbased_on:');
  const groups = compared(draft.replace("conviction: low", "conviction: high"), theirs);
  assert.deepEqual(groups.map(([name]) => name), ["New questions", "The call", "Pillars", "Kill criteria"]);
  const [asked, call, pillars, criteria] = groups.map(([, ...items]) => items);
  assert.deepEqual(asked, [["q2", "theirs", "– | *Is 2027 too soon?*", "It assumed: – | *No*"]]);
  assert.deepEqual(call, [
    ["The verdict", undefined, "Verdict: *Buy* | *Hold*", "Conviction: *high* conviction | *low* conviction"],
    ["Valuation", undefined, "Fair value: *12.70* to 17.31 EUR a share | *11.90* to 17.31 EUR a share"],
  ]);
  assert.deepEqual(pillars!.map((p) => p.slice(0, 3)), [
    ["p1", undefined, "ROTCE without gains stays above *13%* (13.8%) | ROTCE without gains stays above *14%* (13.8%)"],
    ["p2", "mine", "*The deposit franchise holds* | –"],
    ["p3", "theirs", "– | *Fees grow*"],
  ]);
  assert.match(String(criteria![0]![2]), /^Status: \*Watch\* \| \*Clear\*$/);
  assert.equal(criteria![0]![3], "Sources: 1 | 1, 0 same");
});

test("only the sources that differ are listed, and the ones both cite are counted", () => {
  const cites = (text: string, labels: string) => text.replace("status: watch, cites: [c6]", `status: watch, cites: [${labels}]`);
  const [group] = compareTheses(side(cites(draft, "c6")), side(cites(proposalText(), "c6, s2")));
  const [part, ...rest] = group!.items[0]!.parts;
  assert.ok(part?._tag === "Sources" && rest.length === 0);
  assert.deepEqual([part.mine, part.theirs.length, part.same], [[], 1, 1]);
});

test("the prose is compared paragraph by paragraph, its lists and tables too, and the rest is counted", () => {
  const body = (main: string) => `\n# T\n\nIntro.\n\n## The case\n\nFirst one.\n\nSecond one.\n\n${main}\n\n- a point\n- another point\n\n| x | y |\n|---|---|\n| 1 | 2 |\n\nLast.\n\n[^s2]`;
  const prose = (text: string, main: string) => text.replace(/\n# Example Bank: Thesis\n[\s\S]*?\n\[\^s1\]/, () => `${body(main)}: provider=ceewire; doc=d1; page=4; as_of=2026-12-23\n[^s1]`).replace(/(\[\^s2\]: [^\n]*\n)([\s\S]*)\[\^s2\]: [^\n]*\n/, "$1$2");
  const mine = prose(draft, "The bank earns **13.8%** on its tangible book[^s2], more than its peers do.");
  const theirs = prose(proposalText(), "The bank earns **14.1%** on its tangible book[^s2], more than its peers do.").replace("- another point", "- another point\n- a third point").replace("| 1 | 2 |", "| 1 | 3 |");
  assert.deepEqual(compared(mine, theirs), [
    ["The full case", ["The case", undefined, "2 same", "The bank earns *13.8%* on its tangible book, more than its peers do. | The bank earns *14.1%* on its tangible book, more than its peers do.", "2 same", "– | *a third point*", "1 same", "1 · *2* | 1 · *3*", "1 same"]],
  ]);
  const elsewhere = compared(mine, mine.replace("tangible book[^s2]", "tangible book[^c6]"));
  assert.match(String(elsewhere[0]?.[1]?.[3]), /^Sources of “The bank earns 13\.8% on its tangible book.*…”: 1 \| 1, 0 same$/);
  // A paragraph with little in common isn't read as one changed.
  assert.ok(compared(mine, mine.replace("Second one.", "Something else entirely was put here instead."))[0]?.[1]?.includes("*Second one.* | *Something else entirely was put here instead.*"));
});

test("a signed version is compared with its next draft, the analyst's answers too", () => {
  const { desk, ...of } = side(thesisText);
  const signed = { ...of, parts: desk.items };
  const next = side(draftOfSigned(thesisText, 2).replace("verdict: buy", "verdict: hold").replace("Yes at this price", "Not at this price"));
  const groups = compareTheses(signed, next, { answers: true });
  assert.deepEqual(groups.map((g) => [g.name, ...g.items.map((i) => i.parts.map(show))]), [
    ["Your answers", ["Your answer: *Yes* at this price | *Not* at this price"]],
    ["The call", ["Verdict: *Buy* | *Hold*"]],
  ]);
  assert.deepEqual(compareTheses(signed, side(draftOfSigned(thesisText, 2)), { answers: true }), []);
});
