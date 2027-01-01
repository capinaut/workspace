import { test } from "node:test";
import assert from "node:assert/strict";
import type { Citation, CitationHealth, FieldText, Thesis } from "@capinaut/contracts";
import { nextFlagged } from "../src/document-display.ts";
import { sideQuestionContext } from "../src/side-question.ts";
import { expectedWords, fairValueUnit, fieldSaysAt, oneField, signedWith, thesisDate, thesisMarks, thesisPassages, valueBar, verdictWord } from "../src/thesis-display.ts";

// Kill criteria come after Catalysts in the file, and before them on the page.
const text = [
  "---",
  "kind: thesis",
  "valuation:",
  '  fair_value: { low: "12.70", high: "17.31", currency: EUR, per: share }',
  '  price: { value: "10.20", cite: s1 }',
  "  cites: [c9]",
  "pillars:",
  '  - { id: p1, claim: "Capital stays above 18%", cites: [c3, gone] }',
  "catalysts:",
  '  - { id: k1, event: "Annual report", cites: [s2] }',
  "kill_criteria:",
  '  - { id: x1, condition: "Below 6.0%", cites: [c3] }',
  "---",
  "",
  "## The case",
  "",
  "Cheap.[^c9] Safe.[^c3]",
  "",
].join("\n");
const bodyStart = text.indexOf("\n## The case");
const field = (words: string): FieldText => ({ text: words, from: text.indexOf(words), to: text.indexOf(words) + words.length });
/** A label in the `cite` or `cites` after `marker`. */
const cite = (marker: string, label: string) => ({ label, at: text.indexOf(label, text.indexOf("cite", text.indexOf(marker))) });

const thesis: Thesis = {
  signed: true,
  valuation: {
    fairValue: { low: field("12.70"), high: field("17.31"), currency: "EUR", per: "share" },
    price: { value: field("10.20"), cites: [cite("price:", "s1")] },
    cites: [cite("  cites: [c9]", "c9")],
  },
  pillars: [{ id: "p1", text: field("Capital stays above 18%"), cites: [cite("id: p1", "c3"), cite("id: p1", "gone")] }],
  catalysts: [{ id: "k1", text: field("Annual report"), cites: [cite("id: k1", "s2")] }],
  killCriteria: [{ id: "x1", text: field("Below 6.0%"), cites: [cite("id: x1", "c3")] }],
  questions: [{ id: "q1", question: field("Cheap"), changesVerdict: false }],
  problems: [],
  other: [],
};
const marker = (at: number, state: CitationHealth["state"]) => ({ at, key: `k${at}`, health: { state } });
const at = (words: string) => text.indexOf(words);
const citation = (id: string, number: number, ...markers: ReadonlyArray<ReturnType<typeof marker>>): Citation => ({ id, number, kind: "calc", fields: {}, text: "", markers });
const [pillarC3, killC3, catalystS2] = [thesis.pillars[0]!.cites[0]!.at, thesis.killCriteria[0]!.cites[0]!.at, thesis.catalysts[0]!.cites[0]!.at];
const citations = [
  citation("c9", 1, marker(thesis.valuation!.cites[0]!.at, "verified"), marker(at("[^c9]"), "verified")),
  citation("s1", 2, marker(thesis.valuation!.price!.cites[0]!.at, "verified")),
  citation("c3", 3, marker(pillarC3, "verified"), marker(killC3, "broken"), marker(at("[^c3]"), "verified")),
  citation("s2", 4, marker(catalystS2, "toCheck")),
];
const order = thesisMarks({ text, citations, thesis });

test("the marks go in the page's order, the fields' before the prose's; a label without a footnote has none", () => {
  assert.deepEqual(
    order.map((m) => [m.citation.id, m.at, m.ordinal]),
    [
      ["c9", thesis.valuation!.cites[0]!.at, -1],
      ["s1", thesis.valuation!.price!.cites[0]!.at, -1],
      ["c3", pillarC3, -1],
      ["c3", killC3, -1],
      ["s2", catalystS2, -1],
      ["c9", at("[^c9]"), 0],
      ["c3", at("[^c3]"), 0],
    ],
  );
  // Each has its own health, not its footnote's.
  assert.deepEqual(order.map((m) => m.health?.state), ["verified", "verified", "verified", "broken", "toCheck", "verified", "verified"]);
});

test("what the page says at a field's mark: the range for the fair value's, else the field's text", () => {
  assert.deepEqual(order.slice(0, 5).map((m) => fieldSaysAt(thesis, m.at)), ["Fair value 12.70 to 17.31 EUR a share", "Price 10.20", "Capital stays above 18%", "Below 6.0%", "Annual report"]);
  assert.equal(fieldSaysAt(thesis, order[5]!.at), undefined);
});

test("Review flagged goes from a Kill criterion to a Catalyst, which the file has first", () => {
  assert.ok(catalystS2 < killC3);
  const first = nextFlagged(order, undefined)!;
  assert.equal(first.at, killC3);
  const second = nextFlagged(order, first)!;
  assert.equal(second.at, catalystS2);
  assert.equal(nextFlagged(order, second)!.at, killC3);
  // From an unflagged mark between them in the file, by its place on the page.
  assert.equal(nextFlagged(order, order[5])!.at, killC3);
});

test("a selection is asked about within one field, with the field's name and text, or in the prose", () => {
  const passages = thesisPassages(thesis);
  const range = (from: string, to = from) => ({ from: at(from), to: at(to) + to.length });
  assert.equal(oneField(passages, bodyStart, range("above 18%")).ok, true);
  assert.equal(oneField(passages, bodyStart, range("Cheap.", "Safe.")).ok, true);
  assert.equal(oneField(passages, bodyStart, range("12.70", "17.31")).ok, false);
  const asked = sideQuestionContext({ dossierId: "duh", path: "thesis.md", title: "DUH", text, passages }, order, range("18%"));
  assert.deepEqual([asked.note.kind, asked.heading, asked.paragraph, asked.selection.text], ["thesis", "Pillar p1", "Capital stays above 18%", "18%"]);
  const prose = sideQuestionContext({ dossierId: "duh", path: "thesis.md", title: "DUH", text, passages }, order, range("Safe."));
  assert.deepEqual([prose.note.kind, prose.heading, prose.cites], ["thesis", "The case", []]);
});

test("what it was signed with: one kind of problem in a phrase, several as a list, and nothing for none", () => {
  const none = { broken: 0, toCheck: 0, unreachable: 0, cannotCheck: 0 };
  assert.equal(signedWith(undefined), undefined);
  assert.equal(signedWith({ ...none, cannotCheck: 9 }), undefined);
  assert.equal(signedWith({ ...none, broken: 2 }), "signed with 2 broken citations");
  assert.equal(signedWith({ ...none, toCheck: 1 }), "signed with 1 citation to check");
  assert.equal(signedWith({ ...none, broken: 2, toCheck: 1 }), "signed with 3 problem citations: 2 broken, 1 to check");
});

test("dates have their year: a day and a month as written, anything else as it is", () => {
  assert.equal(thesisDate("2027-02-11", "en-US"), "Feb 11, 2027");
  assert.equal(thesisDate("2027-04", "en-US"), "April 2027");
  assert.equal(thesisDate("H2 2027", "en-US"), "H2 2027");
  assert.equal(thesisDate("2027-13-40", "en-US"), "2027-13-40");
  assert.match(thesisDate("2026-12-28T16:00:00Z", "en-US"), /^Dec 2[89], 2026$/);
});

const number = (words: string): FieldText => ({ text: words, from: 0, to: words.length });
test("the bar has the price against the range, and isn't drawn when they can't be compared", () => {
  const bar = valueBar(thesis.valuation)!;
  assert.ok(0 < bar.price && bar.price < bar.low && bar.low < bar.high && bar.high < 1);
  const value = (low: string, high: string, price: string, currency?: string) =>
    valueBar({ fairValue: { low: number(low), high: number(high), currency: "EUR" }, price: { value: number(price), ...(currency ? { currency } : {}), cites: [] }, cites: [] });
  assert.ok(value("1,264.50", "1,300", "1,100"));
  assert.ok(value("10", "10", "10"));
  assert.equal(value("12,70", "17,31", "10,20"), undefined);
  assert.equal(value("17.31", "12.70", "10.20"), undefined);
  assert.equal(value("12.70", "17.31", "10.20", "USD"), undefined);
  assert.equal(valueBar({ fairValue: null, cites: [] }), undefined);
});

test("words", () => {
  assert.equal(expectedWords("2027-04", "en-US"), "Expected April 2027");
  assert.equal(expectedWords("during 2027", "en-US"), "During 2027");
  assert.equal(verdictWord("strong-buy"), "Strong buy");
  assert.equal(fairValueUnit({ currency: "EUR", per: "share" }), "EUR a share");
  assert.equal(fairValueUnit({ currency: "EUR" }), "EUR");
});
