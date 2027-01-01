import { test } from "node:test";
import assert from "node:assert/strict";
import { checkNote, type DocumentReader, markersIn } from "../src/citation-check.ts";
import { describeNote } from "../src/notes.ts";
import { readThesis } from "../src/thesis-file.ts";
import { thesisCalcs, thesisText, proposalText } from "./thesis-fixture.ts";

const fields = (text = thesisText) => {
  const thesis = readThesis(text);
  assert.ok(thesis);
  return thesis;
};
const messages = (text: string) => fields(text).problems.map((p) => p.message);
const page = "Page 4. Revenue 33,784. CET1 20.7%.";
const reader: DocumentReader = { read: async () => ({ ok: true, text: page }) };
const options = { reader, calcFile: (path: string) => (path === "calcs/thesis.md" ? thesisCalcs : undefined), now: () => new Date("2026-12-28T16:00:00Z") };

test("a Thesis's structured fields are read as written, in either YAML style", () => {
  const t = fields();
  assert.deepEqual(t.problems, []);
  assert.deepEqual([t.signed, t.version, t.verdict, t.conviction, t.mandatePath, t.signedAt], [true, 2, "buy", "low", "mandates/banks-quality.md", "2026-12-28T16:00:00Z"]);
  assert.equal(t.valuation?.method?.text, "Justified P/TBV = (ROTCE - g) / (k_e - g)");
  const { low, high, currency, per } = t.valuation!.fairValue!;
  assert.deepEqual([low?.text, high?.text, currency, per], ["12.70", "17.31", "EUR", "share"]);
  // Not quoted in the file: still the digits written, its last zero with them.
  assert.deepEqual([t.valuation?.price?.value.text, t.valuation?.price?.date], ["10.20", "2026-12-23"]);
  assert.deepEqual(t.pillars.map((p) => [p.id, p.text.text, p.cites.map((c) => c.label)]), [
    ["p1", "ROTCE without gains stays above 13% (13.8%)", ["c6", "s2"]],
    ["p2", "The deposit franchise holds", []],
  ]);
  assert.deepEqual(t.killCriteria.map((x) => [x.id, x.status]), [["x1", "watch"]]);
  assert.deepEqual(t.catalysts.map((k) => [k.id, k.expected]), [["k1", "2027-04"]]);
  assert.equal(t.objection?.text.text, "It's cheap for a reason");
  const [q1] = t.questions;
  assert.deepEqual([q1?.assumed?.text, q1?.answer?.text, q1?.changesVerdict, q1?.status, q1?.answeredAt], ["Yes", "Yes at this price", true, "answered", "2026-12-27"]);
  assert.deepEqual(t.citationsAtSigning, { broken: 2, toCheck: 0, unreachable: 0, cannotCheck: 1 });
  assert.deepEqual(t.other, [{ name: "x_desk", text: "kept here" }]);
});

test("a field says where its text and its citations are in the file, whatever its line endings", () => {
  for (const text of [thesisText, thesisText.replace(/\n/g, "\r\n"), `\uFEFF${thesisText}`]) {
    const t = fields(text);
    const slice = ({ from, to }: { from: number; to: number }) => text.slice(from, to);
    assert.equal(slice(t.pillars[0]!.text), "ROTCE without gains stays above 13% (13.8%)");
    assert.equal(slice(t.pillars[1]!.text), "The deposit franchise holds");
    assert.equal(slice(t.valuation!.price!.value), "10.20");
    // Escaped in the file, so what's there isn't what it reads.
    assert.equal(slice(t.objection!.text), "It''s cheap for a reason");
    for (const { label, at } of t.cited.flatMap((f) => f.cites)) assert.equal(text.slice(at, at + label.length), label);
  }
});

test("what can't be read is said, and the rest is still read", () => {
  const bad = thesisText
    .replace("verdict: buy", "verdict: strong buy")
    .replace("version: 2", "version: two")
    .replace("status: watch", "status: amber")
    .replace("  - id: p2\n    claim: The deposit franchise holds\n    cites: []", "  - id: p1\n  - just words")
    .replace('{ low: "12.70", high: "17.31", currency: EUR, per: share }', "about fifteen")
    .replace("cites: [s2] }\nkill", 'cites: [s2, "s 9"] }\nkill');
  assert.deepEqual(messages(bad), [
    "The version is “two”, which isn’t a whole number.",
    "The verdict is “strong buy”, which isn’t strong-buy, buy, accumulate, hold, trim, sell or avoid.",
    "The fair value can’t be read: it isn’t a set of fields.",
    "Two of the Pillars are called p1.",
    "Number 3 of the Pillars can’t be read.",
    "Pillar p1 has no text (claim).",
    "The status of Kill criterion x1 is “amber”, which isn’t clear, watch or triggered.",
    "A citation of Catalyst k1 can’t be read: “s 9”.",
  ]);
  const t = fields(bad);
  assert.equal(t.verdict, undefined);
  assert.equal(t.pillars.length, 1);
  assert.equal(t.killCriteria[0]?.text.text, "CET1 falls below 8.5%");
});

test("front matter that isn't YAML names the line, and keeps what comes before it", () => {
  const bad = thesisText.replace("    claim: The deposit franchise holds", "    claim: The franchise: it holds");
  const line = bad.split("\n").findIndex((l) => l.includes("it holds")) + 1;
  const [first] = messages(bad);
  assert.match(first!, new RegExp(`^Line ${line} can’t be read as YAML: `));
  assert.equal(fields(bad).verdict, "buy");
});

test("a signed Thesis that lacks what signing needs says so; one that isn't signed says that", () => {
  const bare = "---\nkind: thesis\nstatus: signed\npillars: []\nvaluation:\n  fair_value: null\n---\n\nText.\n";
  assert.deepEqual(messages(bare), [
    "The valuation has no price. “price: null” says there is none.", "The valuation has no method or cites.",
    "It has no company.", "It has no Mandate.", "It has no version.", "It has no verdict.", "It has no Pillars.", "It has no Catalysts.", "It has no Kill criteria.",
    "It doesn’t say what it’s based on.", "It doesn’t say who signed it.", "It has no signing date.",
  ]);
  // None, with the reason in the prose, is an answer.
  assert.equal(fields(bare).valuation?.fairValue, null);
  assert.deepEqual(messages("---\nkind: thesis\nstatus: draft\n---\n"), ["Its status is “draft”, so it isn’t signed."]);
  assert.equal(readThesis("---\nkind: note\n---\n\nA note on the thesis.\n"), undefined);
  assert.equal(readThesis("No front matter.\n"), undefined);
});

test("a value of the wrong kind, an empty one and a missing fair value are said", () => {
  const line = (text: string, start: string) => text.split("\n").findIndex((l) => l.startsWith(start)) + 1;
  const list = thesisText.replace("verdict: buy", "verdict: [buy]");
  assert.deepEqual(messages(list), [`Line ${line(list, "verdict:")}: “verdict” should be one value, not a list or a set of fields.`]);
  assert.deepEqual(messages(thesisText.replace("verdict: buy", 'verdict: ""')), ["It has no verdict."]);
  const noValue = thesisText.replace('  fair_value: { low: "12.70", high: "17.31", currency: EUR, per: share }\n', "");
  assert.match(messages(noValue)[0]!, /^The valuation has no fair value\. /);
  // A rule right after the front matter is the prose's.
  assert.deepEqual(messages(thesisText.replace("---\n\n# Example", "---\n---\n\n# Example")), []);
});

test("what the format requires inside a field is said on a signed Thesis only", () => {
  const bare = thesisText
    .replace("currency: EUR, per: share }", "currency: EUR }")
    .replace(", date: 2026-12-23, cite: s1 }", " }")
    .replace("    cites: []\n", "")
    .replace("status: watch, ", "")
    .replace("expected: 2027-04, ", "")
    .replace("    status: answered\n", "");
  assert.deepEqual(messages(bare), [
    "The fair value has no per.", "The price has no date or cite.", "Pillar p2 has no cites.", "Kill criterion x1 has no status.", "Catalyst k1 has no expected.",
    "Question q1 has no status.",
  ]);
  assert.deepEqual(messages(bare.replace("status: signed", "status: draft")), ["Its status is “draft”, so it isn’t signed."]);
  assert.deepEqual(messages(thesisText.replace(/  price: .*/, "  price: null")), []);
});

test("only a Thesis, a proposal or a draft is read as one", () => {
  assert.equal(fields(thesisText.replace("kind: thesis", 'kind: "thesis-proposal" # mine')).kind, "thesis-proposal");
  assert.equal(readThesis(thesisText.replace("kind: thesis", "kind: thesis-notes")), undefined);
  assert.equal(readThesis('---\nkind: note\nabout: "a line of\nkind: thesis\n  in it"\n---\n\nText.\n'), undefined);
});

test("keys the format doesn't have are kept as written, wherever they are", () => {
  const more = thesisText.replace("  cites: [c9, c10, c6]", "  cites: [c9, c10, c6]\n  scenarios: { bear: 8 }").replace("    claim: The deposit franchise holds", "    claim: The deposit franchise holds\n    weight: high");
  assert.deepEqual(fields(more).other, [{ name: "Valuation: scenarios", text: "{ bear: 8 }" }, { name: "Pillar p2: weight", text: "high" }, { name: "x_desk", text: "kept here" }]);
});

test("a mark written in a field's text isn't one of its citations, and a label without a footnote is said", async () => {
  const marked = thesisText.replace("(13.8%)", "(13.8%)[^c6]").replace("Is 13.8% enough?", "Is 13.8%[^c6] enough?");
  assert.deepEqual(messages(marked), ["Pillar p1 has [^c6] in its text. A field’s citations go in its cites."]);
  // The same markers, judged the same.
  const key = (text: string) => markersIn(text, "c6", options.calcFile).map((m) => m.key);
  assert.deepEqual(key(marked), key(thesisText));
  assert.equal((await checkNote(marked, options)).get("c6")?.markers.length, 4);
  assert.deepEqual(messages(thesisText.replace("cites: [c6, s2]", "cites: [c6, gone]")), ["Pillar p1 cites gone, which has no footnote in the file."]);
});

test("a field's citations are markers, in the page's order before the prose, and numbered so", () => {
  const t = fields();
  const c6 = markersIn(thesisText, "c6", options.calcFile);
  const at = (name: string) => t.cited.find((f) => f.name === name)!.cites.find((c) => c.label === "c6")!.at;
  assert.deepEqual(c6.map((m) => m.at), [at("Fair value"), at("Pillar p1"), at("Kill criterion x1"), thesisText.indexOf("[^c6]")]);
  assert.equal(new Set(c6.map((m) => m.key)).size, 4);
  const p1 = t.pillars[0]!.text;
  assert.deepEqual(c6[1]!.stretch, { from: p1.from, to: p1.to });
  const numbers = new Map(describeNote("thesis.md", thesisText).citations.map((c) => [c.id, c.number]));
  assert.deepEqual([...numbers].sort((a, b) => a[1] - b[1]).map(([id]) => id), ["c9", "c10", "c6", "s1", "s2", "s3"]);
});

test("a field's citation keeps its key when another field changes, and not when its own text does", () => {
  const key = (text: string) => markersIn(text, "s2").map((m) => m.key);
  const before = key(thesisText);
  assert.deepEqual(key(thesisText.replace("CET1 falls below 8.5%", "CET1 falls under the Mandate's floor")), before);
  const after = key(thesisText.replace("stays above 13%", "stays above 14%"));
  assert.notEqual(after[0], before[0]);
  assert.deepEqual(after.slice(1), before.slice(1));
});

test("a field's whole text is judged, whatever is written in it", () => {
  for (const claim of ["ROTCE stays above 13.8% [adjusted]", "``` ROTCE 13.8%", "|ROTCE 13.8%| stays above 10%", "~~~ 13.8%"]) {
    const [found, ...others] = markersIn(thesisText.replace("ROTCE without gains stays above 13% (13.8%)", claim).replace("cites: [c6, s2]", "cites: [s2]"), "s2");
    assert.ok(others.length > 0, claim);
    assert.ok(found!.figures.includes("13.8"), claim);
    assert.equal(found!.passage, claim);
  }
});

test("two items with the same id and text have markers of their own", () => {
  const twice = thesisText.replace("  - id: p2\n    claim: The deposit franchise holds\n    cites: []", '  - { id: p1, claim: "ROTCE without gains stays above 13% (13.8%)", cites: [s2] }');
  const keys = markersIn(twice, "s2").map((m) => m.key);
  assert.equal(keys.length, 4);
  assert.equal(new Set(keys).size, 4);
});

test("a price written between the method and the fair value keeps its own citation", () => {
  const price = /  price: .*\n/.exec(thesisText)![0];
  const between = thesisText.replace(price, "").replace("  fair_value:", `${price}  fair_value:`);
  const t = fields(between);
  const { from, to } = markersIn(between, "c9", options.calcFile)[0]!.stretch;
  assert.ok(to <= t.valuation!.price!.value.from || from >= t.valuation!.price!.value.to);
  assert.ok(from <= t.valuation!.fairValue!.low!.from && t.valuation!.fairValue!.high!.to <= to);
});

test("a label without a footnote takes no citation number", () => {
  const numbers = describeNote("thesis.md", thesisText.replace("cites: [c6, s2]", "cites: [c6, gone, s2]")).citations.map((c) => c.number);
  assert.deepEqual([...numbers].sort((a, b) => a - b), [1, 2, 3, 4, 5, 6]);
});

test("a Kill criterion's threshold isn't compared with its calc, but today's figure after it is", async () => {
  const state = async (condition: string) => {
    const text = thesisText.replace("CET1 falls below 8.5%", condition);
    const at = fields(text).cited.find((f) => f.name === "Kill criterion x1")!.cites[0]!.at;
    const marker = markersIn(text, "c6", options.calcFile).find((m) => m.at === at)!;
    return (await checkNote(text, options)).get("c6")?.markers.find((m) => m.key === marker.key)?.state;
  };
  for (const condition of ["falls below 8.5%", "falls to 10.0%", "ROTCE ≤ 10.0%", "lower than 10.0%", "below the hurdle of 10.0%", "below 10.0% (13.8%)"]) assert.equal(await state(condition), "verified", condition);
  assert.equal(await state("ROTCE below 10.0% (15.8%)"), "broken");
});

test("a fair value per share isn't compared with the whole company's value", async () => {
  const at = (calcs: string) => checkNote(thesisText, { ...options, calcFile: () => calcs }).then((r) => r.get("c9")?.markers[0]?.state);
  assert.equal(await at(thesisCalcs.replace("| 17.31 | EUR per share | 17.313 |", "| 812 | EUR m | 812.4 |")), "verified");
  assert.equal(await at(thesisCalcs.replace("| 17.31 | EUR per share | 17.313 |", "| 18.40 | EUR/share | 18.4 |")), "broken");
  assert.equal(await at(thesisCalcs.replace("| 17.31 | EUR per share | 17.313 |", "| 18.40 | EUR | 18.4 |")), "broken");
  assert.equal(await at(thesisCalcs.replace("| 17.31 | EUR per share | 17.313 |", "| 18.40 | EUR (estimate) | 18.4 |")), "broken");
  assert.equal(await at(thesisCalcs.replace("| 17.31 | EUR per share | 17.313 |", "| 812 | EUR m (estimate) | 812.4 |")), "verified");
});

test("a Kill criterion's threshold isn't looked for in the filing it cites, but today's figure after it is", async () => {
  const state = async (condition: string) => {
    const text = thesisText.replace('"CET1 falls below 8.5%", status: watch, cites: [c6]', `"${condition}", status: watch, cites: [s3]`);
    return (await checkNote(text, options)).get("s3")?.markers[0]?.state;
  };
  assert.equal(await state("CET1 falls below 15.5%"), "verified");
  assert.equal(await state("CET1 falls below 15.5% (20.7%)"), "verified");
  assert.equal(await state("CET1 falls below 15.5% (21.9%)"), "broken");
  assert.equal(await state("CET1 falls below 15.5% (now 20.7%)"), "verified");
  assert.equal(await state("CET1 falls below 15.5% (now 21.9%)"), "broken");
});

test("what a fair value rests on isn't compared with it, once its calcs give both ends", async () => {
  const states = async (text: string, calcs = thesisCalcs) => {
    const results = await checkNote(text, { ...options, calcFile: () => calcs });
    return fields(text).cited[0]!.cites.map(({ label, at }) => {
      const key = markersIn(text, label, () => calcs).find((m) => m.at === at)!.key;
      return `${label} ${results.get(label)?.markers.find((m) => m.key === key)?.state}`;
    });
  };
  const eps = thesisCalcs.replace("| 13.8 | % | 13.8 |", "| 1.15 | EUR per share | 1.15 |");
  assert.deepEqual(await states(thesisText, eps), ["c9 verified", "c10 verified", "c6 verified"]);
  // A filing it rests on, first in the list.
  assert.deepEqual(await states(thesisText.replace("cites: [c9, c10, c6]", "cites: [s3, c9, c10]")), ["s3 verified", "c9 verified", "c10 verified"]);
  // A calc outside the range is still found, when an end isn't given.
  assert.deepEqual((await states(thesisText.replace('high: "17.31"', 'high: "15.31"'), eps))[0], "c9 broken");
  // No fair value: the method's multiple isn't what its calcs give.
  const none = thesisText.replace(/fair_value: \{.*\}/, "fair_value: null").replace(/method: ".*"/, 'method: "P/E of 15.0x"');
  assert.deepEqual(await states(none), ["c9 verified", "c10 verified", "c6 verified"]);
});

test("a field's citations are checked like marks stacked after its text", async () => {
  const states = async (text: string) => {
    const results = await checkNote(text, options);
    return Object.fromEntries(
      fields(text).cited.map((f) => [
        f.name,
        f.cites.map(({ label, at }) => {
          const marker = markersIn(text, label, options.calcFile).find((m) => m.at === at)!;
          return `${label} ${results.get(label)?.markers.find((m) => m.key === marker.key)?.state}`;
        }),
      ]),
    );
  };
  const checked = await states(thesisText);
  // c6 is the ROTCE the method uses, in %: it isn't compared with a value per share.
  assert.deepEqual(checked["Fair value"], ["c9 verified", "c10 verified", "c6 verified"]);
  assert.deepEqual(checked["Price"], ["s1 couldntCheck"]);
  assert.deepEqual(checked["Pillar p1"], ["c6 verified", "s2 verified"]);
  // A threshold isn't a claim of what the calc gives.
  assert.deepEqual(checked["Kill criterion x1"], ["c6 verified"]);
  const wrong = await states(thesisText.replace('high: "17.31"', 'high: "15.31"').replace("(13.8%)", "(15.8%)"));
  assert.deepEqual(wrong["Fair value"], ["c9 broken", "c10 verified", "c6 verified"]);
  // The figure isn't the calc's, so the source beside it is checked for it too, as in the prose.
  assert.deepEqual(wrong["Pillar p1"], ["c6 broken", "s2 broken"]);
});

test("a proposal says which version it's against and what the agent suggested, and what it lacks", () => {
  const whole = readThesis(proposalText())!;
  assert.deepEqual([whole.kind, whole.signed, whole.againstVersion, whole.problems, whole.other], ["thesis-proposal", false, 1, [], []]);
  assert.deepEqual(whole.pillars.map((p) => p.suggested), [true, undefined]);
  const without = (pattern: RegExp) => readThesis(proposalText().replace(pattern, ""))!.problems.map((p) => p.message);
  assert.deepEqual(without(/^objection:\n(  .*\n)+/m), ["It has no strongest objection."]);
  assert.deepEqual(without(/^questions:\n(  .*\n)+/m), ["It has no questions (“questions: []” says there are none)."]);
  assert.deepEqual(without(/^based_on:\n(  .*\n)+/m), ["It doesn’t say what it’s based on."]);
  assert.deepEqual(without(/^conviction: .*\n/m), ["It has no conviction."]);
  assert.deepEqual(readThesis(proposalText().replace(/^questions:\n(  .*\n)+/m, "questions: []\n"))!.problems, []);
  // A draft is still being written: what it lacks isn't said.
  assert.deepEqual(readThesis(proposalText().replace("thesis-proposal", "thesis-draft").replace(/^objection:\n(  .*\n)+/m, ""))!.problems, []);
});
