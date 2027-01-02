import assert from "node:assert/strict";
import { test } from "node:test";
import { applyTextChanges, type ThesisEdit } from "@capinaut/contracts";
import { confirmItems, editThesis, highestIds, nextItemId, setKeys, withAnswers } from "../src/thesis-edit.ts";
import { readThesis } from "../src/thesis-file.ts";
import { answersIn, blankDraft, deskItems, deskParts, deskPrint, draftOfProposal, isEdited, proseSections } from "../src/thesis-desk.ts";
import { proposalText } from "./thesis-fixture.ts";

const draft = draftOfProposal(proposalText(), "proposals/p.md", []);
const edited = (text: string, edit: ThesisEdit, id?: string) => {
  const made = editThesis(text, edit, { ...(id === undefined ? {} : { newId: id }), today: "2027-01-02" });
  assert.ok(made.ok, made.ok ? "" : made.reason);
  return applyTextChanges(text, made.changes);
};
/** The lines that differ: those taken out, then those put in. */
const differs = (before: string, after: string) => {
  const [a, b] = [before.split("\n"), after.split("\n")];
  return [a.filter((l) => !b.includes(l)), b.filter((l) => !a.includes(l))];
};

test("a field's new text is written over the old one, and every other line stays as it was", () => {
  const cases: ReadonlyArray<readonly [ThesisEdit, string, string]> = [
    [{ _tag: "SetField", field: "verdict", value: "hold" }, "verdict: buy", "verdict: hold"],
    [{ _tag: "SetField", field: "low", value: "11.90" }, '  fair_value: { low: "12.70", high: "17.31", currency: EUR, per: share }', '  fair_value: { low: "11.90", high: "17.31", currency: EUR, per: share }'],
    [{ _tag: "SetField", field: "price", value: "10.40" }, "  price: { value: 10.20, currency: EUR, date: 2026-12-23, cite: s1 }", '  price: { value: "10.40", currency: EUR, date: 2026-12-23, cite: s1 }'],
    [{ _tag: "SetField", field: "objection", value: 'Cheap for a reason: "no" growth' }, "  text: 'It''s cheap for a reason'", '  text: "Cheap for a reason: \\"no\\" growth"'],
    [{ _tag: "SetItem", list: "pillars", id: "p2", field: "text", value: "Deposits hold\n above 55%" }, "    claim: The deposit franchise holds", '    claim: "Deposits hold above 55%"'],
    [{ _tag: "SetItem", list: "killCriteria", id: "x1", field: "status", value: "triggered" }, "status: watch", "status: triggered"],
    [{ _tag: "SetCites", of: "objection", labels: ["s2", "c6"] }, "  cites: [s2]", "  cites: [s2, c6]"],
    [{ _tag: "SetCites", of: { list: "pillars", id: "p2" }, labels: ["c6"] }, "    cites: []", "    cites: [c6]"],
  ];
  for (const [edit, before, after] of cases) {
    assert.ok(draft.includes(before), before);
    assert.equal(edited(draft, edit), draft.replace(before, () => after));
  }
});

test("changing an item takes the agent's suggestion flag off it, and only it", () => {
  assert.match(draft, /suggested: true/);
  const after = edited(draft, { _tag: "SetItem", list: "pillars", id: "p1", field: "text", value: "ROTCE stays above 14%" });
  assert.deepEqual(differs(draft, after), [
    ['  - { id: p1, claim: "ROTCE without gains stays above 13% (13.8%)", cites: [c6, s2], suggested: true }'],
    ['  - { id: p1, claim: "ROTCE stays above 14%", cites: [c6, s2] }'],
  ]);
  const block = draft.replace("    cites: []\n", "    suggested: true\n    cites: []\n");
  assert.equal(applyTextChanges(block, confirmItems(block, [{ list: "pillars", id: "p2" }])), draft);
  const first = draft.replace("  - id: p2\n", "  - suggested: true\n    id: p2\n");
  assert.equal(applyTextChanges(first, confirmItems(first, [{ list: "pillars", id: "p2" }])), draft);
});

test("an added item goes last with the next id, and a removed one takes its lines with it", () => {
  const added = edited(draft, { _tag: "AddItem", list: "pillars" }, "p3");
  assert.deepEqual(differs(draft, added), [[], ['  - { id: p3, claim: "", cites: [] }']]);
  assert.deepEqual(readThesis(added)?.pillars.map((p) => [p.id, p.text.text]), [["p1", "ROTCE without gains stays above 13% (13.8%)"], ["p2", "The deposit franchise holds"], ["p3", ""]]);
  assert.deepEqual(readThesis(added)?.problems, []);
  assert.equal(edited(added, { _tag: "RemoveItem", list: "pillars", id: "p3" }), draft);
  const fewer = edited(draft, { _tag: "RemoveItem", list: "pillars", id: "p2" });
  assert.deepEqual(differs(draft, fewer), [["  - id: p2", "    claim: The deposit franchise holds", "    cites: []"], []]);
  const none = edited(draft, { _tag: "RemoveItem", list: "catalysts", id: "k1" });
  assert.match(none, /^catalysts: \[\]$/m);
  assert.equal(readThesis(edited(none, { _tag: "AddItem", list: "catalysts" }, "k2"))?.catalysts[0]?.id, "k2");
  const flow = draft.replace(/catalysts:\n.*\n/, 'catalysts: [{ id: k1, event: "A" }, { id: k2, event: "B" }]\n');
  assert.match(edited(flow, { _tag: "RemoveItem", list: "catalysts", id: "k1" }), /^catalysts: \[\{ id: k2, event: "B" \}\]$/m);
  assert.match(edited(flow, { _tag: "RemoveItem", list: "catalysts", id: "k2" }), /^catalysts: \[\{ id: k1, event: "A" \}\]$/m);
  assert.match(edited(flow, { _tag: "AddItem", list: "catalysts" }, "k3"), /event: "B" \}, \{ id: k3, event: "", expected: "", cites: \[\] \}\]$/m);
});

test("an id is one past the highest there ever was", () => {
  const highest = highestIds([draft, "---\nkind: thesis\npillars:\n  - { id: p7, claim: x }\n  - { id: other, claim: y }\n---\n"]);
  assert.deepEqual(highest, { pillars: 7, killCriteria: 1, catalysts: 1 });
  assert.equal(nextItemId("pillars", highest), "p8");
  assert.equal(nextItemId("killCriteria", highest), "x2");
});

test("a field that isn't there yet is added where the format has it", () => {
  let text = blankDraft({ dossierId: "EXB", name: "Example Bank", mandatePath: "mandates/banks-quality.md", againstVersion: 2 });
  text = edited(text, { _tag: "SetField", field: "high", value: "17" });
  text = edited(text, { _tag: "SetField", field: "low", value: "12" });
  text = edited(text, { _tag: "SetField", field: "method", value: "P/TBV" });
  text = edited(text, { _tag: "SetField", field: "price", value: "10.20" });
  text = edited(text, { _tag: "SetCites", of: "price", labels: ["s1"] });
  text = edited(text, { _tag: "SetField", field: "conviction", value: "low" });
  text = edited(text, { _tag: "SetField", field: "verdict", value: "buy" });
  text = edited(text, { _tag: "SetField", field: "objection", value: "No: it's a trap" });
  text = edited(text, { _tag: "AddItem", list: "killCriteria" }, "x1");
  const fields = readThesis(text)!;
  assert.deepEqual(fields.problems.filter((p) => !p.message.includes("s1")), []);
  assert.deepEqual([fields.verdict, fields.conviction, fields.valuation?.method?.text, fields.valuation?.fairValue?.low?.text, fields.valuation?.fairValue?.high?.text, fields.valuation?.price?.value.text, fields.objection?.text.text], ["buy", "low", "P/TBV", "12", "17", "10.20", "No: it's a trap"]);
  assert.deepEqual(text.match(/^[a-z_]+(?=:)/gm), ["kind", "company", "mandate", "status", "against_version", "verdict", "conviction", "valuation", "pillars", "catalysts", "kill_criteria", "objection", "questions"]);
  assert.match(edited(text, { _tag: "SetField", field: "verdict", value: "" }), /against_version: 2\nconviction: low/);
  assert.equal(readThesis(edited(text, { _tag: "SetNoFairValue", none: true }))?.valuation?.fairValue, null);
});

test("comments, CRLF, a folded text and an empty value are kept around what changes", () => {
  const text = ["---", "kind: thesis-draft", "verdict:   # not yet", "status: draft  # mine", "objection:", "  text: >", "    It is cheap", "    for a reason", "  cites:", "    - s1 # why", "    - s2", "# the end", "---", "", "Prose", ""].join("\r\n");
  const verdict = edited(text, { _tag: "SetField", field: "verdict", value: "strong-buy" });
  assert.equal(verdict, text.replace("verdict:   # not yet", "verdict: strong-buy   # not yet"));
  const objection = edited(text, { _tag: "SetField", field: "objection", value: "Other" });
  assert.equal(objection, text.replace(">\r\n    It is cheap\r\n    for a reason", "Other"));
  assert.match(edited(text, { _tag: "SetCites", of: "objection", labels: ["s3"] }), /\r\n {2}cites: \[s3\]\r\n# the end\r\n---/);
  assert.match(edited(text, { _tag: "AddItem", list: "pillars" }, "p1"), /# mine\r\npillars:\r\n {2}- \{ id: p1, claim: "", cites: \[\] \}\r\n/);
});

test("what can't be changed is refused", () => {
  const reason = (text: string, edit: ThesisEdit) => {
    const made = editThesis(text, edit);
    return made.ok ? undefined : made.reason;
  };
  assert.equal(reason("no front matter", { _tag: "SetField", field: "verdict", value: "buy" }), "unreadable");
  assert.equal(reason("---\nkind: [\n---\n", { _tag: "SetField", field: "verdict", value: "buy" }), "unreadable");
  assert.equal(reason(draft, { _tag: "SetField", field: "verdict", value: "maybe" }), "badValue");
  assert.equal(reason(draft, { _tag: "SetItem", list: "pillars", id: "p1", field: "status", value: "watch" }), "badValue");
  assert.equal(reason(draft, { _tag: "SetItem", list: "pillars", id: "p9", field: "text", value: "x" }), "notFound");
  assert.equal(reason(draft, { _tag: "SetCites", of: "price", labels: ["s1", "s2"] }), "badValue");
  assert.equal(reason(draft, { _tag: "SetCites", of: "objection", labels: ["a b"] }), "badValue");
});

test("any text a field is given reads back the same", () => {
  for (const value of ["yes", "null", "12", "a: b", "# no", "- x", "it's \"q\" \\ end", "{a}", "“ROTCE” ≥ 13%", "~", "*a", "&b", "!c", "%d", "@e", "`f`", "|", ">", "a #b"]) {
    assert.equal(readThesis(edited(draft, { _tag: "SetField", field: "objection", value }))?.objection?.text.text, value);
    assert.equal(readThesis(edited(draft, { _tag: "SetItem", list: "pillars", id: "p1", field: "text", value }))?.pillars[0]?.text.text, value);
  }
});

test("a draft from a proposal is the agent's text, but for what it is and where it's from", () => {
  const proposal = proposalText();
  assert.deepEqual(differs(proposal, draft), [["kind: thesis-proposal", "status: proposed", "written_by: agent"], ["kind: thesis-draft", "status: draft", "from_proposal: \"proposals/p.md\""]]);
  assert.equal(readThesis(draft)?.fromProposal, "proposals/p.md");
  assert.doesNotMatch(draftOfProposal(proposal, "proposals/p.md", ["pillar:p1", "verdict"]), /suggested/);
  assert.match(setKeys(proposal, { status: "dismissed", dismiss_reason: "Too early: wait" }), /^status: dismissed$[\s\S]*^dismiss_reason: "Too early: wait"$/m);
});

const PROSE = "---\nkind: thesis-draft\n---\n\n# Bank: cheap\n\nIt is cheap[^s1].\n\n## Main risks\n\nMany.\n\n```\n## not one\n```\n\n## Main risks\n\n## Last ##\n\nEnd.\n\n[^s1]: provider=x; doc=1\n<!-- analyst 2026-12-01 -->\n[^s2]: provider=x; doc=2\n<!-- /analyst -->\n";

test("the prose is an opening and its sections, without the footnotes at the end", () => {
  assert.deepEqual(
    proseSections(PROSE).map(({ title, from, to, empty }) => [title, PROSE.slice(from, to).trim().split("\n").at(-1), empty]),
    [["Bank: cheap", "It is cheap[^s1]."], ["Main risks", "```"], ["Main risks", "## Main risks"], ["Last", "End."]].map(([t, e], i) => [t, e, i === 2]),
  );
  assert.deepEqual(deskParts(PROSE).filter((p) => p.kind === "section").map((p) => p.key), ["section:", "section:main risks", "section:main risks#2", "section:last"]);
});

test("the desk says what the analyst changed from the proposal, and what they said is right", () => {
  const proposal = proposalText();
  const state = (text: string, before: string | null | undefined, right = {}) => Object.fromEntries(deskItems(text, before, right).flatMap((i) => (i.state ? [[i.key, i.state]] : [])));
  assert.deepEqual(deskItems(proposal, undefined, {}).map((i) => i.key), ["question:q1", "verdict", "valuation", "objection", "pillar:p1", "pillar:p2", "killCriterion:x1", "catalyst:k1", "section:"]);
  assert.deepEqual(state(draft, proposal), {});
  const right = Object.fromEntries(deskParts(proposal).filter((p) => p.key === "pillar:p1" || p.key === "verdict").map((p) => [p.key, deskPrint(p)]));
  assert.deepEqual(state(proposal, undefined, right), { verdict: "right", "pillar:p1": "right" });
  const changed = edited(edited(draft, { _tag: "SetField", field: "verdict", value: "hold" }), { _tag: "AddItem", list: "pillars" }, "p3").replace("ROTCE is 13.8%", "ROTCE is about 13.8%");
  // Changed since it was marked right; one added with nothing in it isn't done.
  assert.deepEqual(state(changed, proposal, right), { verdict: "edited", "pillar:p1": "right", "section:": "edited" });
  const blank = blankDraft({ dossierId: "EXB", name: "Example Bank", mandatePath: "mandates/m.md" });
  assert.deepEqual(state(blank, null), {});
  assert.deepEqual(state(edited(blank, { _tag: "SetField", field: "verdict", value: "buy" }), null), { verdict: "edited" });
});

test("a question is answered, skipped and opened again in its own lines", () => {
  const answered = edited(draft, { _tag: "SetAnswer", id: "q1", answer: "No:\nI want 15%" });
  assert.deepEqual(differs(draft, answered), [["    status: open"], ["    status: answered", '    answer: "No: I want 15%"', '    answered_at: "2027-01-02"']]);
  const [question] = readThesis(answered)!.questions;
  assert.deepEqual([question?.status, question?.answer?.text, question?.answeredAt], ["answered", "No: I want 15%", "2027-01-02"]);
  assert.equal(edited(answered, { _tag: "SetAnswer", id: "q1", answer: " " }), draft);
  const skipped = edited(answered, { _tag: "SkipQuestion", id: "q1", skip: true });
  assert.equal(skipped, draft.replace("status: open", "status: skipped"));
  assert.equal(edited(skipped, { _tag: "SkipQuestion", id: "q1", skip: false }), draft);
  assert.equal(editThesis(draft, { _tag: "SetAnswer", id: "q9", answer: "x" }).ok, false);
});

test("answers aren't edits; anything else of the analyst's is, a footnote too", () => {
  const proposal = proposalText();
  assert.equal(isEdited(draft, proposal), false);
  assert.equal(isEdited(draftOfProposal(proposal, "proposals/p.md", ["pillar:p1"]), proposal), false);
  assert.equal(isEdited(edited(draft, { _tag: "SetAnswer", id: "q1", answer: "No" }), proposal), false);
  assert.equal(isEdited(edited(draft, { _tag: "SetField", field: "verdict", value: "hold" }), proposal), true);
  assert.equal(isEdited(draft.replace("page=4", "page=5"), proposal), true);
  assert.equal(isEdited(draft.replace("Revenue was", "Sales were"), proposal), true);
  assert.equal(isEdited(draft, undefined), true);
});

test("answers go into another text by their question, which is added when it isn't asked there", () => {
  const answers = answersIn(edited(draft, { _tag: "SetAnswer", id: "q1", answer: "No" }));
  assert.equal(answersIn(draft).length, 0);
  const renumbered = draft.replace("id: q1", "id: q4");
  assert.deepEqual(readThesis(withAnswers(renumbered, answers))?.questions.map((q) => [q.id, q.status, q.answer?.text]), [["q4", "answered", "No"]]);
  const asksNothing = draft.replace(/^questions:\n(?: .*\n)+/m, "questions: []\n");
  const added = readThesis(withAnswers(asksNothing, answers))!;
  assert.deepEqual([added.problems, added.questions.map((q) => [q.id, q.question.text, q.assumed?.text, q.changesVerdict, q.status, q.answer?.text, q.answeredAt])], [[], [["q1", "Is 13.8% enough?", "Yes", true, "answered", "No", "2027-01-02"]]]);
});
