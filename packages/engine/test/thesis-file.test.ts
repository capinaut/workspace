import { test } from "node:test";
import assert from "node:assert/strict";
import { checkNote, type DocumentReader, markersIn } from "../src/citation-check.ts";
import { describeNote } from "../src/notes.ts";
import { readThesis } from "../src/thesis-file.ts";
import { thesisCalcs, thesisText } from "./thesis-fixture.ts";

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
    .replace("  - id: p2\n    claim: The deposit franchise holds", "  - id: p1\n  - just words")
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
