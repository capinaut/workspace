import { test } from "node:test";
import assert from "node:assert/strict";
import type { Citation, SignCheck, SignProblem, SignWarning, Thesis } from "@capinaut/contracts";
import { signAccepts, signButton, signProblems, signRefusal, signSummary, signWarning } from "../src/sign-display.ts";
import { thesisMarks } from "../src/thesis-display.ts";

const text = ["---", "pillars:", '  - { id: p1, claim: "Capital stays above 18%", cites: [c3] }', "---", "", "Cheap.[^c9] Safe.[^c3]", ""].join("\n");
const bodyStart = text.indexOf("\nCheap");
const claim = { text: "Capital stays above 18%", from: text.indexOf("Capital"), to: text.indexOf("18%") + 3 };
const inField = text.indexOf("c3]");
const thesis: Thesis = {
  signed: false,
  verdict: "hold",
  conviction: "low",
  pillars: [{ id: "p1", text: claim, cites: [{ label: "c3", at: inField }], suggested: true }],
  killCriteria: [],
  catalysts: [],
  questions: [
    { id: "q1", question: claim, changesVerdict: false },
    { id: "q2", question: claim, changesVerdict: false, status: "answered" },
    { id: "q3", question: claim, changesVerdict: false, status: "skipped" },
  ],
  problems: [],
  other: [],
};
const citation = (id: string, number: number, ...at: ReadonlyArray<number>): Citation => ({
  id, number, kind: "calc", fields: {}, text: "", markers: at.map((a) => ({ at: a, key: `k${a}`, health: { state: "verified" } })),
});
const order = thesisMarks({ text, citations: [citation("c9", 1, text.indexOf("[^c9]")), citation("c3", 2, inField, text.indexOf("[^c3]"))], thesis });
const problem = (citationId: string, at: number, state: SignProblem["state"]): SignProblem => ({ citationId, at, state });
const check = (input: Partial<SignCheck> = {}): SignCheck => ({ file: "thesis.md", version: 1, missing: [], problems: [], checking: false, cannotCheck: 0, warnings: [], signer: { name: "Niki", set: true }, seen: "s", ...input });

test("problem citations are listed with what they're cited for, the broken ones first and then in the page's order", () => {
  const problems = [problem("c3", text.indexOf("[^c3]"), "toCheck"), problem("c9", text.indexOf("[^c9]"), "broken"), problem("c3", inField, "toCheck"), problem("gone", 3, "unreachable")];
  const lines = signProblems({ thesis, text, bodyStart }, check({ problems }), order);
  assert.deepEqual(lines.map((l) => [l.problem.citationId, l.problem.state, l.mark?.at]), [["c9", "broken", text.indexOf("[^c9]")], ["c3", "toCheck", inField], ["c3", "toCheck", text.indexOf("[^c3]")], ["gone", "unreachable", undefined]]);
  assert.match(lines[0]!.claim, /Cheap\./);
  assert.equal(lines[1]!.claim, "Capital stays above 18%");
});

test("the button says which version, and how many problem citations it's signed with", () => {
  assert.equal(signButton(check({ cannotCheck: 4 })), "Sign v1");
  assert.equal(signButton(check({ problems: [problem("a", 1, "broken"), problem("b", 2, "broken")] })), "Sign v1 with 2 broken citations");
  assert.equal(signButton(check({ version: 2, problems: [problem("a", 1, "broken"), problem("b", 2, "toCheck"), problem("c", 3, "unreachable")] })), "Sign v2 with 3 problem citations");
});

test("the call in a line, with a fair value, a reason for none, or nothing yet", () => {
  const field = (words: string) => ({ text: words, from: 0, to: 0 });
  assert.deepEqual(signSummary(thesis), { verdict: "Hold with low conviction", fairValue: "None yet" });
  const valued = (fairValue: NonNullable<Thesis["valuation"]>["fairValue"]) => signSummary({ ...thesis, valuation: { fairValue, cites: [] } }).fairValue;
  assert.equal(valued({ low: field("12.53"), high: field("17.08"), currency: "EUR", per: "share" }), "12.53 to 17.08 EUR a share");
  assert.match(valued(null), /^None\./);
  const { verdict: _, ...undecided } = thesis;
  assert.equal(signSummary(undecided).verdict, "None yet");
});

test("signing also accepts what can't be checked, the agent's thresholds and the questions left open", () => {
  assert.deepEqual(signAccepts(thesis, check({ cannotCheck: 2 })), [
    "2 citations can’t be checked: their sources have no passage to compare",
    "1 threshold the agent chose itself: signing says it’s right",
    "1 question of the agent’s you haven’t answered: it stays open in the signed version",
  ]);
  assert.deepEqual(signAccepts({ ...thesis, pillars: [], questions: [] }, check()), []);
});

test("warnings and refusals say what happened", () => {
  const warnings: ReadonlyArray<SignWarning> = [
    { _tag: "SignedFileChanged", version: 1 }, { _tag: "NoObjection" }, { _tag: "SignedSince", version: 2, against: 1 }, { _tag: "SignedSince", version: 2 }, { _tag: "ProseVerdict", says: "buy", field: "hold" }, { _tag: "ProseConviction", says: "high" },
  ];
  assert.deepEqual(warnings.map((w) => signWarning(w, "thesis.md")), [
    "thesis.md was changed after v1 was signed. This replaces it, without that change.",
    "The strongest objection is empty.",
    "v2 was signed since this was started, which was written against v1.",
    "v2 is signed already, and this wasn’t written against it.",
    "The full case says Buy, and the verdict is Hold.",
    "The full case says high conviction, and the field is empty.",
  ]);
  assert.equal(signRefusal({ _tag: "Disconnected" }), "The Host isn’t connected.");
  assert.equal(signRefusal({ _tag: "SignThesisRefused", reason: "unconfirmed" }), signRefusal({ _tag: "SignThesisRefused", reason: "changed" }));
  assert.match(signRefusal({ _tag: "SignThesisRefused", reason: "notWritten" }), /nothing was signed/);
});
