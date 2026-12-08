import { test } from "node:test";
import assert from "node:assert/strict";
import { checkNote, figuresIn, type DocumentReader } from "../src/citation-check.ts";

// A provider with one document of three pages, the way CEEWire marks pages.
const pages: Record<number, string> = {
  4: "Statement of financial position. Total liabilities 2,028,569. Equity 509 351.",
  107: "40. LIABILITIES TO FINANCIAL INSTITUTIONS\nTotal: 33,784  \n42,604\nnon-current 26,136 and current 7,648 thousand euro.",
  152: "Interest-rate risk: bank loans 33,784 of which floating 33,142.",
};
const fullText = Object.entries(pages)
  .map(([page, text]) => `<!-- PAGE:${page} -->\n${text}`)
  .join("\n");

const reads: Array<string> = [];
const reader = (overrides: { unreachable?: boolean } = {}): DocumentReader => ({
  read: async (provider, doc, locator) => {
    reads.push(`${provider}:${doc}:${JSON.stringify(locator ?? null)}`);
    if (overrides.unreachable) return { ok: false, reason: "unreachable", message: "ceewire: connection refused" };
    if (doc !== "d1") return { ok: false, reason: "not-found", message: "unknown document" };
    if (locator === undefined) return { ok: true, text: fullText };
    const from = Number(locator["page"]);
    const to = Number(locator["page_end"] ?? from);
    const text = Object.entries(pages)
      .filter(([p]) => Number(p) >= from && Number(p) <= to)
      .map(([, t]) => t)
      .join("\n");
    return { ok: true, text };
  },
});

const now = () => new Date("2026-12-08T20:00:00Z");

test("the figures next to a mark are what's checked; dates, years and small numbers aren't figures", () => {
  const body = "Debt A was EUR 65,608k at 30.09.2026, up 12.5% since 2025 (note 40).[^s1] Then 7,648 current.[^s2]";
  assert.deepEqual(figuresIn(body, "s1"), ["65,608", "12.5"]);
  assert.deepEqual(figuresIn(body, "s2"), ["7,648"]);
  // In a table, the figure is in the same cell, or else in the same row.
  assert.deepEqual(figuresIn("| Bank loans | 33,784[^s1] | 42,604 |", "s1"), ["33,784"]);
  assert.deepEqual(figuresIn("| Bank loans | 33,784 | 42,604 | reported[^s1] |", "s1"), ["33,784", "42,604"]);
});

test("a citation is verified when its figure is at the cited page, wherever the separators differ", async () => {
  const body = [
    "Bank loans were EUR 33,784k.[^s1] Equity was 509,351.[^s2] Current part 7 648.[^s3]",
    "",
    "[^s1]: provider=ceewire; doc=d1; title=\"Q3 report\"; page=107; as_of=2026-12-03; redistribution=unknown; origin=as_filed",
    "[^s2]: provider=ceewire; doc=d1; page=4; as_of=2026-12-03; redistribution=unknown; origin=as_filed",
    "[^s3]: provider=ceewire; doc=d1; page=106; page_end=107; as_of=2026-12-03; redistribution=unknown; origin=as_filed",
  ].join("\n");
  const results = await checkNote(body, { reader: reader(), calcFile: () => undefined, now });
  assert.equal(results.get("s1")?.state, "verified");
  assert.match(results.get("s1")!.detail, /33,784.*p\. 107/);
  assert.equal(results.get("s2")?.state, "verified");
  assert.equal(results.get("s3")?.state, "verified");
});

test("a figure found elsewhere in the document is 'not at this locator', with the page it's on", async () => {
  const body = "Floating-rate loans were 33,142.[^s1]\n\n[^s1]: provider=ceewire; doc=d1; page=107; as_of=x; redistribution=unknown; origin=as_filed";
  const results = await checkNote(body, { reader: reader(), calcFile: () => undefined, now });
  assert.deepEqual(
    { state: results.get("s1")?.state, page: results.get("s1")?.suggestedPage },
    { state: "toCheck", page: 152 },
  );
});

test("a figure nowhere in the document, or a document the provider doesn't know, is broken", async () => {
  const body = [
    "Deposits were 1,856,434.[^s1] Loans 33,784.[^s2]",
    "",
    "[^s1]: provider=ceewire; doc=d1; page=107; as_of=x; redistribution=unknown; origin=as_filed",
    "[^s2]: provider=ceewire; doc=nope; page=1; as_of=x; redistribution=unknown; origin=as_filed",
  ].join("\n");
  const results = await checkNote(body, { reader: reader(), calcFile: () => undefined, now });
  assert.equal(results.get("s1")?.state, "broken");
  assert.match(results.get("s1")!.detail, /not found in the document/);

  const row = "| Loans | 111,111[^s1] | 222,222[^s1] | 333,333[^s1] | 444,444[^s1] | 555,555[^s1] |\n\n[^s1]: provider=ceewire; doc=d1; page=4; as_of=x; redistribution=unknown";
  const many = await checkNote(row, { reader: reader(), calcFile: () => undefined, now });
  assert.equal(many.get("s1")?.detail, "111,111, 222,222, 333,333 and 2 more not found in the document.");
  assert.equal(results.get("s2")?.state, "broken");
  assert.match(results.get("s2")!.detail, /doesn’t know this document/);
});

test("a figure stated in another unit, or rounded, still matches; a different figure doesn't", async () => {
  const body = [
    "Liabilities were EUR 2,028,569,000[^s1] or EUR 2,028.6m.[^s2] Current part EUR 7.6m.[^s3] Liabilities 2,028,570.[^s4]",
    "",
    "[^s1]: provider=ceewire; doc=d1; page=4; as_of=x; redistribution=unknown; origin=as_filed",
    "[^s2]: provider=ceewire; doc=d1; page=4; as_of=x; redistribution=unknown; origin=as_filed",
    "[^s3]: provider=ceewire; doc=d1; page=107; as_of=x; redistribution=unknown; origin=as_filed",
    "[^s4]: provider=ceewire; doc=d1; page=4; as_of=x; redistribution=unknown; origin=as_filed",
  ].join("\n");
  const results = await checkNote(body, { reader: reader(), calcFile: () => undefined, now });
  assert.equal(results.get("s1")?.state, "verified");
  assert.equal(results.get("s2")?.state, "verified");
  assert.equal(results.get("s3")?.state, "verified"); // "7.6" is too short to be a figure: only the page is checked
  assert.equal(results.get("s4")?.state, "broken");
});

test("a dataset written into the doc field isn't read as a document", async () => {
  const body = [
    "Close 4.20 on 7 Dec.[^s1] No estimates.[^s2] Close 1,234.5.[^s3]",
    "",
    "[^s1]: provider=ceewire; doc=bse-sofia:trading-sessions (listing ceewire:XBUL:DUH); page=n/a; as_of=x; redistribution=unknown",
    "[^s2]: provider=ceewire; doc=get_estimates; as_of=x; redistribution=unknown",
    "[^s3]: provider=ceewire; doc=d9; tool=get_prices; as_of=x; redistribution=unknown",
  ].join("\n");
  const results = await checkNote(body, { reader: reader(), calcFile: () => undefined, now });
  assert.deepEqual([...results.values()].map((r) => r.state), ["couldntCheck", "couldntCheck", "couldntCheck"]);
});

test("a structured fact whose figure isn't in the text is 'couldn't check', not broken", async () => {
  const body = [
    "Operating profit was 1,234,567.[^s1]",
    "",
    "[^s1]: provider=ceewire; doc=d1; concept=ifrs-full:ProfitLossFromOperatingActivities; tool=get_facts; as_of=x; redistribution=unknown; origin=as_filed",
  ].join("\n");
  const results = await checkNote(body, { reader: reader(), calcFile: () => undefined, now });
  assert.equal(results.get("s1")?.state, "couldntCheck");
  assert.match(results.get("s1")!.detail, /structured fact/);
});

test("a quote, when given, is matched instead of the figures, loosely", async () => {
  const body = [
    "It has floating-rate loans.[^s1] And something else.[^s2]",
    "",
    '[^s1]: provider=ceewire; doc=d1; page=152; as_of=x; redistribution=unknown; origin=as_filed; x_quote="interest-rate RISK:  bank loans"',
    '[^s2]: provider=ceewire; doc=d1; page=152; as_of=x; redistribution=unknown; origin=as_filed; x_quote="not in there"',
  ].join("\n");
  const results = await checkNote(body, { reader: reader(), calcFile: () => undefined, now });
  assert.equal(results.get("s1")?.state, "verified");
  assert.equal(results.get("s2")?.state, "broken");
});

test("with no figure and no quote, the check is that the cited page exists", async () => {
  const body = "The bond is unsecured.[^s1]\n\n[^s1]: provider=ceewire; doc=d1; page=4; as_of=x; redistribution=unknown; origin=as_filed";
  const results = await checkNote(body, { reader: reader(), calcFile: () => undefined, now });
  assert.equal(results.get("s1")?.state, "verified");
  assert.match(results.get("s1")!.detail, /no figure to match/);
});

test("a provider that can't be reached is 'couldn't check', never broken", async () => {
  const body = "Loans 33,784.[^s1]\n\n[^s1]: provider=ceewire; doc=d1; page=107; as_of=x; redistribution=unknown; origin=as_filed";
  const results = await checkNote(body, { reader: reader({ unreachable: true }), calcFile: () => undefined, now });
  assert.equal(results.get("s1")?.state, "couldntCheck");
  assert.equal(results.get("s1")?.checkedAt, "2026-12-08T20:00:00.000Z");
});

test("web pages and datasets aren't documents to read; analyst notes aren't checked at all", async () => {
  const body = [
    "Price 11.35.[^s1] NBM says 18.2%.[^w1] As I said.[^n1] Size given.[^a1]",
    "",
    "[^s1]: provider=ceewire; dataset=eod; as_of=x; redistribution=unknown; origin=as_filed",
    "[^w1]: provider=web; url=https://bnm.md; as_of=x; redistribution=unknown; origin=extracted; method=x",
    "[^n1]: note=notes/call.md; origin=as_filed",
    "[^a1]: analyst=analyst; as_of=x",
  ].join("\n");
  const results = await checkNote(body, { reader: reader(), calcFile: () => undefined, now });
  assert.equal(results.get("s1")?.state, "couldntCheck");
  assert.equal(results.get("w1")?.state, "couldntCheck");
  assert.equal(results.has("n1"), false);
  assert.equal(results.has("a1"), false);
});

const calcs = [
  "---",
  "kind: calcs",
  "---",
  "## Inputs",
  "",
  "| id | input | value | unit | period | source |",
  "|---|---|---:|---|---|---|",
  "| i1 | Bank loans | 33,784 | EUR k | 30.09.2026 | [^s1] |",
  "| i2 | Leases | 21,612 | EUR k | 30.09.2026 | [^s2] |",
  "| i3 | Buffer | 2.5% | % | 2026 | assumption: Basel III standard rate |",
  "| i4 | Equity | 509,351 | EUR k | 30.09.2026 | [^s1] |",
  "",
  "## Calculations",
  "",
  "| id | what | formula | result | unit |",
  "|---|---|---|---:|---|",
  "| c1 | Debt | i1 + i3 | 33,786.5 | EUR k |",
  "| c2 | Debt with leases | c1 + i2 | 55,398 | EUR k |",
  "| c3 | Debt / equity | i1 / i4 | 6.6% | % |",
  "",
  "[^s1]: provider=ceewire; doc=d1; page=107; as_of=x; redistribution=unknown; origin=as_filed",
  "[^s2]: provider=ceewire; doc=d1; page=4; as_of=x; redistribution=unknown; origin=as_filed",
].join("\n");

test("a calc is verified when every input it rests on is; an assumption isn't checked", async () => {
  const body = [
    "Debt was 33,786.5.[^c1] With leases 55,398.[^c2] Bank loans 33,784.[^c4] Gone.[^c5]",
    "",
    "[^c1]: calc=calcs/x.md#c1",
    "[^c2]: calc=calcs/x.md#c2",
    "[^c4]: calc=calcs/x.md#i1",
    "[^c5]: calc=calcs/missing.md#c1",
  ].join("\n");
  const results = await checkNote(body, { reader: reader(), calcFile: (path) => (path === "calcs/x.md" ? calcs : undefined), now });
  assert.equal(results.get("c1")?.state, "verified");
  // i2 (21,612) isn't on p. 4: the calc that rests on it needs a look.
  assert.equal(results.get("c2")?.state, "broken");
  assert.match(results.get("c2")!.detail, /i2/);
  assert.equal(results.get("c4")?.state, "verified");
  assert.equal(results.get("c5")?.state, "broken");
  assert.match(results.get("c5")!.detail, /calcs\/missing\.md/);
});

test("a chunk written into the page field is the locator", async () => {
  reads.length = 0;
  const body = "Loans 33,784.[^s1]\n\n[^s1]: provider=ceewire; doc=d1; page=n/a (chunk f9e339bc-d6bf-4e7b-b289-276dc2cea673); as_of=x; redistribution=unknown";
  await checkNote(body, { reader: reader(), calcFile: () => undefined, now });
  assert.equal(reads[0], 'ceewire:d1:{"chunk_id":"f9e339bc-d6bf-4e7b-b289-276dc2cea673"}');
});

test("the same document page is read once for many citations", async () => {
  reads.length = 0;
  const body = [
    "A 33,784.[^s1] B 42,604.[^s2] C 26,136.[^s3]",
    "",
    "[^s1]: provider=ceewire; doc=d1; page=107; as_of=x; redistribution=unknown; origin=as_filed",
    "[^s2]: provider=ceewire; doc=d1; page=107; as_of=x; redistribution=unknown; origin=as_filed",
    "[^s3]: provider=ceewire; doc=d1; page=107; as_of=y; redistribution=unknown; origin=as_filed",
  ].join("\n");
  const results = await checkNote(body, { reader: reader(), calcFile: () => undefined, now });
  assert.deepEqual([...results.values()].map((r) => r.state), ["verified", "verified", "verified"]);
  assert.equal(reads.length, 1);
});
