import { test } from "node:test";
import assert from "node:assert/strict";
import type { Citation, CitationHealth, DeskItem, FieldText, Thesis } from "@capinaut/contracts";
import { deskChecking, deskItemAt, deskItemMarks, deskItemName, deskProblems, deskProgress, nextOpenItem, onlySection, restsOn, withEdits } from "../src/desk-display.ts";
import type { MarkInText } from "../src/document-display.ts";

const words = (text: string): FieldText => ({ text, from: 0, to: text.length });
const thesis: Thesis = {
  signed: false,
  verdict: "hold",
  conviction: "low",
  valuation: { fairValue: { low: words("12.70"), high: words("17.31") }, price: { value: words("10.20"), cites: [{ label: "s1", at: 20 }] }, cites: [{ label: "c9", at: 10 }] },
  pillars: [{ id: "p1", text: words("Capital stays above 18%"), cites: [{ label: "c3", at: 30 }] }, { id: "p2", text: words(""), cites: [] }],
  killCriteria: [], catalysts: [], questions: [], problems: [], other: [],
};
const item = (key: string, more: Partial<DeskItem> = {}): DeskItem => ({ key, kind: key.split(":")[0] as DeskItem["kind"], ...(key.includes(":") ? { id: key.split(":")[1]! } : {}), empty: false, ...more });
const mark = (id: string, at: number, state: CitationHealth["state"], ordinal = -1): MarkInText => ({ citation: { id, number: 1, kind: "calc", fields: {}, text: "" } as Citation, at, ordinal, health: { state } });
const order = [mark("c9", 10, "verified"), mark("s1", 20, "toCheck"), mark("c3", 30, "broken"), mark("c3", 110, "verified", 0), mark("c9", 210, "toCheck", 0)];

test("an item is called by what it says", () => {
  assert.equal(deskItemName(item("verdict"), thesis), "Hold, low conviction");
  assert.equal(deskItemName(item("valuation"), thesis), "Fair value 12.70–17.31");
  assert.equal(deskItemName(item("valuation"), { ...thesis, valuation: { fairValue: null, cites: [] } }), "No fair value");
  assert.equal(deskItemName(item("pillar:p2"), thesis), "Nothing written yet");
  assert.equal(deskItemName(item("section", { title: "Main risks" }), thesis), "Main risks");
  assert.equal(deskItemName(item("section"), thesis), "Opening");
});

test("an item's marks are its own fields', or those in its section", () => {
  const ats = (i: DeskItem) => deskItemMarks(i, thesis, order).map((m) => m.at);
  assert.deepEqual(ats(item("valuation")), [10, 20]);
  assert.deepEqual(ats(item("pillar:p1")), [30]);
  assert.deepEqual(ats(item("section", { range: { from: 100, to: 200 } })), [110]);
  assert.deepEqual(ats(item("verdict")), []);
});

test("problem citations come first, the broken before those to check, each source once for each state", () => {
  const rests = restsOn([mark("a", 1, "verified"), mark("b", 2, "toCheck"), mark("a", 3, "verified"), mark("a", 4, "broken"), mark("c", 5, "verified")]);
  assert.deepEqual(rests.map((m) => m.at), [4, 2, 1, 5]);
});

test("the counts say what's reviewed and what's flagged", () => {
  assert.equal(deskProgress({ items: [item("verdict", { state: "right" }), item("pillar:p1", { state: "edited" }), item("pillar:p2")] }).text, "2 of 3 reviewed");
  const revised = { items: [item("verdict", { state: "signed" }), item("pillar:p1", { state: "edited" })], revises: { version: 1, changed: 0 } };
  assert.equal(deskProgress(revised).text, "Nothing changed from v1");
  // One taken out counts, and one added and not written yet is left.
  assert.equal(deskProgress({ items: [...revised.items, item("pillar:p3")], revises: { version: 1, changed: 2 } }).text, "2 changed from v1 · 1 open");
  assert.deepEqual(deskProblems(order), { text: "1 broken citation, 2 to check", broken: true });
  assert.deepEqual(deskProblems([mark("a", 1, "toCheck")]), { text: "1 citation to check", broken: false });
  assert.equal(deskProblems([mark("a", 1, "couldntCheck")]), undefined);
  assert.equal(deskChecking(order), undefined);
  assert.equal(deskChecking([mark("a", 1, "checking"), mark("b", 2, "checking")]), "Checking 2 citations…");
});

test("the next open item is after this one, then from the top; never this one", () => {
  const items = [item("question:q1"), item("verdict", { state: "right" }), item("valuation"), item("objection", { state: "edited" })];
  assert.equal(nextOpenItem(items, 0)?.key, "valuation");
  assert.equal(nextOpenItem(items, 2)?.key, "question:q1");
  assert.equal(nextOpenItem([item("verdict")], 0), undefined);
});

test("an item that's gone gives way to the one in its place", () => {
  const items = [item("pillar:p1"), item("pillar:p3")];
  assert.equal(deskItemAt(items, { key: "pillar:p3", index: 0 })?.index, 1);
  assert.equal(deskItemAt(items, { key: "pillar:p2", index: 1 })?.item.key, "pillar:p3");
  assert.equal(deskItemAt(items, { key: "pillar:p4", index: 7 })?.item.key, "pillar:p3");
  assert.equal(deskItemAt([], { key: undefined, index: 0 }), undefined);
});

test("a section by itself stays where it is in the file", () => {
  const text = "---\na: b\n---\n# T\n\n## One\nText.[^s1]\n\n## Two\nMore.\n\n[^s1]: x\n";
  const [body, one, two, foot] = [13, text.indexOf("## One"), text.indexOf("## Two"), text.indexOf("[^s1]: x")];
  const shown = onlySection(text, body, [{ from: foot, to: text.length }, { from: one, to: two }]);
  assert.equal(shown.length, text.length - body);
  assert.equal(shown.slice(one - body, two - body), text.slice(one, two));
  assert.equal(shown.slice(foot - body), text.slice(foot));
  assert.match(shown.slice(two - body, foot - body), /^\s+$/);
});

test("what was typed shows before the Host has it", () => {
  const suggested = { ...thesis, pillars: [{ ...thesis.pillars[0]!, suggested: true }, thesis.pillars[1]!] } as Thesis;
  const now = withEdits(suggested, [
    { _tag: "SetField", field: "verdict", value: "buy" },
    { _tag: "SetField", field: "low", value: "" },
    { _tag: "SetItem", list: "pillars", id: "p1", field: "text", value: "Capital stays above 19%" },
    { _tag: "SetCites", of: { list: "pillars", id: "p1" }, labels: ["c3", "c8"] },
    { _tag: "RemoveItem", list: "pillars", id: "p2" },
  ]);
  assert.equal(now.verdict, "buy");
  assert.equal(now.valuation?.fairValue?.low, undefined);
  assert.equal(now.valuation?.fairValue?.high?.text, "17.31");
  assert.equal(now.pillars.length, 1);
  // The analyst's words now, and no longer the agent's suggestion.
  assert.deepEqual(now.pillars[0], { id: "p1", text: { text: "Capital stays above 19%", from: 0, to: 23 }, cites: [{ label: "c3", at: 30 }, { label: "c8", at: -1 }] });
  assert.equal(withEdits(thesis, [{ _tag: "SetNoFairValue", none: true }]).valuation?.fairValue, null);
  assert.equal(thesis.verdict, "hold");
});
