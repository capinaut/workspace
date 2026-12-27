import { test } from "node:test";
import assert from "node:assert/strict";
import { Worker } from "node:worker_threads";
import { checkNote, figuresIn, highlightsIn, markersIn, type DocumentReader } from "../src/citation-check.ts";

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
  // A row's figures that another mark vouches for aren't this one's.
  assert.deepEqual(figuresIn("| Commercial paper | 2,300[^s26] | 1,450 | 0[^r1] |", "r1"), ["1,450"]);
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
    { state: results.get("s1")?.state, page: results.get("s1")?.found?.page },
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

  const row = "| Loans | 111,111 | 222,222 | 333,333 | 444,444 | 555,555 | reported[^s1] |\n\n[^s1]: provider=ceewire; doc=d1; page=4; as_of=x; redistribution=unknown";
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

// ---- Slice 2: each marker on its own (docs/ui/slice-2.md#5-fix-a-flagged-citation) ----

test("each marker is judged by its own figure: one failing figure flags only its own marker", async () => {
  const body = [
    "| Loans | 33,784[^s1] | 42,604[^s1] |",
    "| Deposits | 1,856,434[^s1] | 26,136[^s1] |",
    "",
    "Not referenced at all, the source is still checked.",
    "",
    "[^s1]: provider=ceewire; doc=d1; page=107; as_of=x; redistribution=unknown; origin=as_filed",
  ].join("\n");
  const results = await checkNote(body, { reader: reader(), calcFile: () => undefined, now });
  const s1 = results.get("s1")!;
  assert.deepEqual(s1.markers.map((m) => m.state), ["verified", "verified", "broken", "verified"]);
  assert.match(s1.markers[2]!.detail, /1,856,434 not found/);
  // The footnote as a whole is the worst of its markers.
  assert.equal(s1.state, "broken");
  assert.match(s1.detail, /1,856,434/);
});

test("the check records the spot where it found the figure: a page when there is one, else a character range", async () => {
  const paged = "Floating-rate loans were 33,142.[^s1]\n\n[^s1]: provider=ceewire; doc=d1; page=107; as_of=x; redistribution=unknown; origin=as_filed";
  assert.deepEqual((await checkNote(paged, { reader: reader(), calcFile: () => undefined, now })).get("s1")!.found, { page: 152 });

  // A document with no pages, cited by a chunk: the paragraph with the figure, counted from the start of the whole document.
  const filler = "Lorem ipsum dolor sit amet.\n\n".repeat(40);
  const whole = `${filler}Note 2. Revenues\nGoogle Cloud revenue was 58,705 in 2025.\n\n${filler}`;
  const unpaged: DocumentReader = {
    read: async (_provider, _doc, locator) =>
      locator === undefined ? { ok: true, text: whole } : { ok: true, text: "Chunk text without the figure." },
  };
  const chunked = "Cloud 58,705.[^s1]\n\n[^s1]: provider=capinaut-sec; doc=d2; chunk_id=1b961de0-7331-443d-b16e-6cccf5e015b1; as_of=x";
  const s1 = (await checkNote(chunked, { reader: unpaged, calcFile: () => undefined, now })).get("s1")!;
  assert.equal(s1.state, "toCheck");
  const { charStart, charEnd } = s1.found!;
  assert.ok(charStart !== undefined && charEnd !== undefined);
  const passage = whole.slice(charStart, charEnd);
  assert.equal(passage, "Note 2. Revenues\nGoogle Cloud revenue was 58,705 in 2025.");

  // In a long paragraph, the lines around the figure, at most about a thousand characters.
  const long = `${"x".repeat(60)}\n`.repeat(100);
  const dense = `${long}Cloud revenue 58,705.\n${long}`;
  const one: DocumentReader = { read: async (_p, _d, locator) => ({ ok: true, text: locator === undefined ? dense : "" }) };
  const spot = (await checkNote(chunked, { reader: one, calcFile: () => undefined, now })).get("s1")!.found!;
  const lines = dense.slice(spot.charStart, spot.charEnd);
  assert.ok(lines.includes("Cloud revenue 58,705.") && lines.length <= 1_100, `${lines.length} characters`);
  assert.ok(dense[spot.charStart! - 1] === "\n" && dense[spot.charEnd!] === "\n");
});

test("a one-digit figure is placed only at the cited place, where it's written as itself, never in any number with enough zeros", async () => {
  const cover = "Commission file number: 001-37580\n\nGoogle LLC";
  const document = (whole: string, chunk = "Chunk text without the figure."): DocumentReader => ({
    read: async (_provider, _doc, locator) => ({ ok: true, text: locator === undefined ? whole : chunk }),
  });
  const file = [
    "## Inputs",
    "",
    "| id | input | value | unit | period | source |",
    "|---|---|---|---|---|---|",
    "| i1 | Shares repurchased | 1,000 | USD m | 2025 | [^s1] |",
    "",
    "## Calculations",
    "",
    "| id | what | formula | result | unit |",
    "|---|---|---|---|---|",
    "| c1 | Buyback | i1 | 1,000 | USD m |",
    "",
    "[^s1]: provider=capinaut-sec; doc=10-k; chunk_id=1b961de0-7331-443d-b16e-6cccf5e015b1; as_of=x",
  ].join("\n");
  const check = async (whole: string, chunk?: string) =>
    (await checkNote("Buyback 1,000.[^c1]\n\n[^c1]: calc=calcs/b.md#c1", { reader: document(whole, chunk), calcFile: () => file, now })).get("c1")!;

  // `001` is 1,000 in thousands, but a file number isn't the figure: it can't be placed, and no spot is offered.
  const unplaced = await check(cover);
  assert.equal(unplaced.state, "toCheck");
  assert.equal(unplaced.found, undefined);
  assert.match(unplaced.detail, /Can’t place 1,000/);
  // Nor does the file number vouch for it at the cited place.
  assert.equal((await check(cover, cover)).state, "toCheck");
  assert.equal((await check(cover, "Repurchases: 1,000")).state, "verified");

  // Elsewhere in the document, written as itself is no more specific (`$1,000 per share`): it can't be placed there either.
  const elsewhere = await check(`${cover}\n\nA liquidation preference of $1,000 per share.`);
  assert.equal(elsewhere.state, "toCheck");
  assert.equal(elsewhere.found, undefined);
  assert.match(elsewhere.detail, /Can’t place 1,000/);
});

test("a one-digit figure is placed at the cited place in another scale when a word names it, and a structured fact stays unchecked", async () => {
  const filing = (atPlace: string): DocumentReader => ({
    read: async (_provider, _doc, locator) => ({ ok: true, text: locator === undefined ? `Cover 001-37580.\n\nCrux AI backstops of up to $10.0 billion.\n\n${atPlace}` : atPlace }),
  });
  const check = async (atPlace: string, source = "char_start=100; char_end=200") =>
    (await checkNote(`Facilities 10,000.[^s1]\n\n[^s1]: provider=capinaut-sec; doc=10-q; ${source}`, { reader: filing(atPlace), calcFile: () => undefined, now })).get("s1")!;
  assert.equal((await check("We had $10.0 billion of revolving credit facilities.")).state, "verified");
  // Without its scale word, 10.0 is just another number.
  assert.equal((await check("We had 10.0 of them.")).state, "toCheck");
  // A structured fact needn't be in the text as written, however loosely its figure is there.
  const fact = await check("Nothing.", "row=us-gaap:LineOfCredit; column=2026-09-30");
  assert.equal(fact.state, "couldntCheck");
  assert.match(fact.detail, /structured fact/);
});

test("a page marker isn't the document's words: a figure only in one isn't in the document, at its place or anywhere", async () => {
  const paged = (atPlace: string): DocumentReader => ({
    read: async (_provider, _doc, locator) => ({ ok: true, text: locator === undefined ? "<!-- PAGE:100 -->\nNothing here.\n<!-- PAGE:1234 -->\nNor here." : atPlace }),
  });
  const check = async (body: string, atPlace: string) =>
    (await checkNote(`${body}[^s1]\n\n[^s1]: provider=ceewire; doc=d1; page=3`, { reader: paged(atPlace), calcFile: () => undefined, now })).get("s1")!;
  // A one-digit figure isn't "there only as other numbers" because a page is numbered with it.
  assert.equal((await check("It is 100.", "Nothing here.")).state, "broken");
  // Nor does a page's marker in the text at the cited place vouch for a figure.
  assert.equal((await check("It is 1,234.", "<!-- PAGE:1234 -->\nNor here.")).state, "broken");
});

test("a figure that differs from the result of the calc it cites, beyond rounding, doesn't match its calc", async () => {
  const body = [
    "Debt was 33,786.5,[^c1] about 33,787,[^c1] or EUR 33.8m.[^c1] Debt was 34,786.5.[^c1] Debt rose.[^c1]",
    "Bank loans 33,784.[^c4] Bank loans 33,794.[^c4]",
    "",
    "[^c1]: calc=calcs/x.md#c1",
    "[^c4]: calc=calcs/x.md#i1",
  ].join("\n");
  const results = await checkNote(body, { reader: reader(), calcFile: (path) => (path === "calcs/x.md" ? calcs : undefined), now });
  const c1 = results.get("c1")!;
  assert.deepEqual(c1.markers.map((m) => m.state), ["verified", "verified", "verified", "broken", "verified"]);
  assert.deepEqual(c1.markers[3]!.mismatch, { figure: "34,786.5", result: "33,786.5", unit: "EUR k" });
  assert.match(c1.markers[3]!.detail, /34,786\.5.*33,786\.5/);
  assert.equal(c1.markers[0]!.mismatch, undefined);
  // An input row's value is its result.
  assert.deepEqual(results.get("c4")!.markers.map((m) => m.mismatch?.result), [undefined, "33,784"]);
});

test("a calc mark is compared with the numbers in its own stretch of text or cell, small ones too, never its row's", async () => {
  const shares = [
    "## Calculations",
    "",
    "| id | what | formula | result | unit | exact |",
    "|---|---|---|---|---|---|",
    "| c10 | Network share FY2023 | 1 | 10.2 | % | 10.18 |",
    "| c11 | Network share FY2024 | 1 | 8.7 | % | 8.6740 |",
    "| c12 | EBITDA | 1 | 119.176 | EUR m | 119.1763156764495347172512526843236 |",
  ].join("\n");
  const body = [
    "| Google Network | 31,312[^s1] | 30,359[^s1] | 10.2%[^c10] / 8.7%[^c11] |",
    "",
    "The share fell from 10.2% in 2023 to 8.7%[^c11]. EBITDA was EUR 119.18m.[^c12] It was 9.1%.[^c11]",
    "",
    "[^s1]: provider=ceewire; doc=d1; page=4; as_of=x",
    "[^c10]: calc=calcs/s.md#c10",
    "[^c11]: calc=calcs/s.md#c11",
    "[^c12]: calc=calcs/s.md#c12",
  ].join("\n");
  const results = await checkNote(body, { reader: reader(), calcFile: () => shares, now });
  assert.deepEqual(results.get("c10")!.markers.map((m) => m.state), ["verified"]);
  assert.deepEqual(results.get("c11")!.markers.map((m) => m.mismatch?.figure ?? m.state), ["verified", "verified", "9.1"]);
  assert.deepEqual(results.get("c12")!.markers.map((m) => m.state), ["verified"]);
});

test("a calc flagged through an input says which calc file footnote it comes from, with its found spot", async () => {
  const file = [
    "## Inputs",
    "",
    "| id | input | value | unit | period | source |",
    "|---|---|---|---|---|---|",
    "| i1 | Floating loans | 33,142 | EUR k | 2026 | [^s7] |",
    "",
    "## Calculations",
    "",
    "| id | what | formula | result | unit |",
    "|---|---|---|---|---|",
    "| c1 | Floating | i1 | 33,142 | EUR k |",
    "",
    "[^s7]: provider=ceewire; doc=d1; page=107; as_of=x",
  ].join("\n");
  const body = "Floating 33,142.[^c1]\n\n[^c1]: calc=calcs/f.md#c1";
  const c1 = (await checkNote(body, { reader: reader(), calcFile: () => file, now })).get("c1")!;
  assert.equal(c1.state, "toCheck");
  assert.deepEqual(c1.found, { page: 152 });
  assert.deepEqual(c1.source, { path: "calcs/f.md", citationId: "s7" });
});

test("in running text a calc mark is compared only when a number is attached to it: prose about a calc isn't a mismatch", async () => {
  const file = [
    "## Calculations",
    "",
    "| id | what | formula | result | unit |",
    "|---|---|---|---|---|",
    "| c1 | Growth | 1 | 52.14 | % |",
    "| c2 | Cost of funds | 1 | 2.01 | % |",
    "| c3 | Gross margin | 1 | 37.1 | % |",
    "| c4 | EV | 1 | 1,642,621 | USD m |",
    "| c5 | EBITDA | 1 | 119.176 | EUR m |",
  ].join("\n");
  const lines = [
    "Construction and real estate: each up more than 50% in nine months.[^c1]", // not attached
    "Up more than 50%[^c1] in nine months.", // qualified
    "The 9M 2026 increase came mainly from non-loan assets.[^c1]", // a label, not a value
    "The cost of funds rose 19bp (2.01% to 2.20%)[^c2]", // from A to B: the result is within
    "A stable gross margin of 37.0–38.1%[^c3] over three years.", // a range
    "The later-filed USD 13,000m was used in the 2023 EV[^c4]", // an input, not attached
    "EBITDA was EUR 119.18m (computed).[^c5]", // attached, matches
    "EBITDA was EUR 129.18m.[^c5]", // attached, differs
    "Margin 39.1%[^c3]", // attached, differs
    "MDL 119.2m in H1 2026 vs MDL 98.4m in H1 2025, +21.1%[^c5]", // a clause the mark covers: one of its numbers is the result
    "EBITDA rose 6.6% (EUR 119.18m vs EUR 111.80m)[^c5]",
  ];
  const body = [...lines, "", ...["c1", "c2", "c3", "c4", "c5"].map((id) => `[^${id}]: calc=calcs/x.md#${id}`)].join("\n");
  const results = await checkNote(body, { reader: reader(), calcFile: () => file, now });
  const mismatches = ["c1", "c2", "c3", "c4", "c5"].flatMap((id) => results.get(id)!.markers.flatMap((m) => (m.mismatch ? [`${id} ${m.mismatch.figure}`] : [])));
  assert.deepEqual(mismatches, ["c3 39.1", "c5 129.18"]);
});

test("a quote matched loosely is always placed, even where lower-casing changes its length (İ → i̇)", async () => {
  const whole = `${"Lorem ipsum.\n\n".repeat(5)}Listed on BORSA İSTANBUL since 1990.\n\n${"Dolor sit.\n\n".repeat(5)}`;
  const unpaged: DocumentReader = {
    read: async (_provider, _doc, locator) => ({ ok: true, text: locator === undefined ? whole : "A chunk without it." }),
  };
  // A harness lower-cased the quote: JavaScript writes İ as i + a combining dot.
  const quote = "borsa İstanbul".toLowerCase();
  const body = `Listed in Istanbul.[^s1]\n\n[^s1]: provider=capinaut-sec; doc=d3; chunk_id=c1; as_of=x; x_quote="${quote}"\n`;
  const s1 = (await checkNote(body, { reader: unpaged, calcFile: () => undefined, now })).get("s1")!;
  assert.equal(s1.state, "toCheck");
  const at = whole.indexOf("Listed on");
  assert.deepEqual(s1.found, { charStart: at, charEnd: at + "Listed on BORSA İSTANBUL since 1990.".length });
});

const calcFileOf = (rows: ReadonlyArray<string>) =>
  ["## Calculations", "", "| id | what | formula | result | unit |", "|---|---|---|---|---|", ...rows].join("\n");
const calcMismatches = async (lines: ReadonlyArray<string>, file: string, ids: ReadonlyArray<string>) => {
  const body = [...lines, "", ...ids.map((id) => `[^${id}]: calc=calcs/x.md#${id}`)].join("\n");
  const results = await checkNote(body, { reader: reader(), calcFile: () => file, now });
  return ids.flatMap((id) => results.get(id)!.markers.map((m) => `${id} ${m.mismatch ? `≠ ${m.mismatch.figure}` : m.state}`));
};

test("a zero matches only a zero: a calc of 0 isn't any figure, and a figure of 0 isn't a result scaled down to round to it", async () => {
  const file = calcFileOf(["| c1 | Write-offs | 1 | 0 | EUR m |", "| c2 | EBITDA | 1 | 119.176 | EUR m |", "| c3 | Fees | 1 | 0.00 | % |"]);
  const lines = ["Write-offs were EUR 129.18m.[^c1]", "EBITDA margin moved 0.00%.[^c2]", "Fees were 0%.[^c3]"];
  assert.deepEqual(await calcMismatches(lines, file, ["c1", "c2", "c3"]), ["c1 ≠ 129.18", "c2 ≠ 0.00", "c3 verified"]);
});

test("a zero figure in the note isn't found in a document by any number scaled down to it", async () => {
  const body = "Impairment 0.00.[^s1]\n\n[^s1]: provider=ceewire; doc=d1; page=107; as_of=x\n";
  const s1 = (await checkNote(body, { reader: reader(), calcFile: () => undefined, now })).get("s1")!;
  assert.equal(s1.state, "broken");
});

test("a word that ends like a qualifier (turnover, cover) doesn't make a number loose", async () => {
  const file = calcFileOf(["| c1 | Turnover | 1 | 119.176 | EUR m |", "| c2 | Interest cover | 1 | 3.9 | x |"]);
  const lines = ["Turnover 129.18m.[^c1]", "Interest cover 4.5x[^c2]", "Turnover over 129.18m.[^c1]"];
  assert.deepEqual(await calcMismatches(lines, file, ["c1", "c2"]), ["c1 ≠ 129.18", "c1 verified", "c2 ≠ 4.5"]);
});

test("a range is matched in the usual reporting scales too", async () => {
  const file = calcFileOf(["| c1 | Bank loans | 1 | 33,784 | EUR k |", "| c2 | Bank loans | 1 | 35,784 | EUR k |"]);
  const lines = ["Bank loans were EUR 33.0–34.0m.[^c1]", "Bank loans were EUR 33.0–34.0m.[^c2]"];
  assert.deepEqual(await calcMismatches(lines, file, ["c1", "c2"]), ["c1 verified", "c2 ≠ 33.0–34.0"]);
});

test("a range's two ends are read the same way: not one end with a comma as decimal mark and the other as thousands", async () => {
  const file = calcFileOf(["| c1 | Revenue | 1 | 50 | EUR m |", "| c2 | Revenue | 1 | 1,250 | EUR m |", "| c3 | Rate | 1 | 1.25 | % |"]);
  const lines = ["Revenue was EUR 1,200–1,300m.[^c1]", "Revenue was EUR 1,200–1,300m.[^c2]", "Rate was 1,200–1,300.[^c3]"];
  // Both ends with `,` as a decimal mark (1.2–1.3) holds 1.25; both as thousands (1200–1300) holds 1,250; neither holds 50.
  assert.deepEqual(await calcMismatches(lines, file, ["c1", "c2", "c3"]), ["c1 ≠ 1,200–1,300", "c2 verified", "c3 verified"]);
});

test("a range whose low end would read above its high end isn't a range: 900–1,200 isn't 1.2 to 900", async () => {
  const file = calcFileOf(["| c1 | Revenue | 1 | 50 | EUR m |", "| c2 | Revenue | 1 | 1,000 | EUR m |"]);
  const lines = ["Revenue was EUR 900–1,200m.[^c1]", "Revenue was EUR 900–1,200m.[^c2]"];
  assert.deepEqual(await calcMismatches(lines, file, ["c1", "c2"]), ["c1 ≠ 900–1,200", "c2 verified"]);
});

test("in running text, the other numbers a calc mark covers are those of its own clause, or of the stretch it shares with marks stacked after it", async () => {
  const file = calcFileOf(["| c1 | Before | 1 | 100 | EUR m |", "| c2 | Total | 1 | 65,608 | EUR k |", "| c3 | Net | 1 | 57,548 | EUR k |", "| c4 | PPNR | 1 | 880.7 | MDL m |"]);
  const lines = [
    "It was 100; now 120.[^c1]",
    "It was 100. Now 120.[^c1]",
    "Total: **EUR 65,608k**; net of non-bank cash of EUR 8,060k, EUR 57,548k (computed).[^c2][^c3]",
    "MICB PPNR was MDL 880.7m in H1 2026 vs MDL 816.2m, +7.9%[^c4]",
  ];
  assert.deepEqual(await calcMismatches(lines, file, ["c1", "c2", "c3", "c4"]), ["c1 ≠ 120", "c1 ≠ 120", "c2 verified", "c3 verified", "c4 verified"]);
});

test("every mark of a stack shares the leader's stretch for its values and passage; in running text only the leader has figures", async () => {
  const file = calcFileOf(["| c1 | Total | 1 | 65,608 | EUR k |", "| c2 | Net | 1 | 50,000 | EUR k |", "| c3 | Net | 1 | 57,548 | EUR k |"]);
  const lines = ["Net was EUR 57,548k (computed).[^c1][^c2]", "Net was EUR 57,548k (computed).[^c3] [^c2]"];
  assert.deepEqual(await calcMismatches(lines, file, ["c1", "c2", "c3"]), ["c1 ≠ 57,548", "c2 ≠ 57,548", "c2 ≠ 57,548", "c3 verified"]);
  const text = "Debt was EUR 65,608k.[^s1][^s2] Then 7,648.[^s1] [^s2]";
  const [s1, s2] = [markersIn(text, "s1"), markersIn(text, "s2")];
  // Which figure a stacked source vouches for can't be told: the leader is checked against them all.
  assert.deepEqual(s1.map((m) => m.figures), [["65,608"], ["7,648"]]);
  assert.deepEqual(s2.map((m) => m.figures), [[], []]);
  assert.deepEqual(s2.map((m) => m.passage), s1.map((m) => m.passage));
  assert.deepEqual(s2.map((m) => m.passage), ["Debt was EUR 65,608k.", "Then 7,648."]);
  // In a table cell too.
  assert.deepEqual(markersIn("| Net | 57,548[^c1][^c2] |", "c2").map((m) => m.values), [["57,548"]]);
});

test("a source stacked after an Analyst note checks the stack's figure against its own document", async () => {
  const owned = (page: string) => `Owned 78.21%[^n1][^s1].\n\n[^n1]: note=notes/call.md; origin=as_filed\n[^s1]: provider=ceewire; doc=d1; page=${page}; as_of=x`;
  const document: DocumentReader = {
    read: async (_provider, _doc, locator) => ({ ok: true, text: locator?.["page"] === 3 ? "The group owns 78.21% of MICB." : "Nothing to see." }),
  };
  assert.deepEqual(figuresIn(owned("3"), "s1"), ["78.21"]);
  const there = (await checkNote(owned("3"), { reader: document, calcFile: () => undefined, now })).get("s1")!;
  assert.equal(there.state, "verified");
  assert.match(there.detail, /78\.21 found on p\. 3/);
  // Not in s1's document at all: the source is flagged, where before it was verified with "no figure to match".
  assert.equal((await checkNote(owned("4"), { reader: document, calcFile: () => undefined, now })).get("s1")!.state, "broken");
});

test("a source stacked after an Analyst note or statement is judged by the stack's figures, as if it led; after a source it isn't", async () => {
  const body = [
    "Owned 33,142[^n1][^s1]. Said 7,648[^a1] [^s3][^s4].",
    "",
    "[^n1]: note=notes/call.md; origin=as_filed",
    "[^a1]: analyst=analyst; as_of=x",
    "[^s1]: provider=ceewire; doc=d1; page=107; as_of=x; redistribution=unknown; origin=as_filed",
    "[^s3]: provider=ceewire; doc=d1; page=107; as_of=x; redistribution=unknown; origin=as_filed",
    "[^s4]: provider=ceewire; doc=d1; page=4; as_of=x; redistribution=unknown; origin=as_filed",
  ].join("\n");
  assert.deepEqual(["s1", "s3", "s4"].map((id) => figuresIn(body, id)), [["33,142"], ["7,648"], []]);
  const results = await checkNote(body, { reader: reader(), calcFile: () => calcs, now });
  // 33,142 is looked for in s1's document, and found on another page.
  assert.deepEqual({ state: results.get("s1")?.state, page: results.get("s1")?.found?.page }, { state: "toCheck", page: 152 });
  assert.equal(results.get("s3")?.state, "verified");
  // A source after the first source of the stack still has no figures of its own.
  assert.equal(results.get("s4")?.state, "verified");
});

test("a source stacked after a calc is judged by the figures of the calc's clause it didn't compute: not tagged (computed), and not its result alone", async () => {
  const body = [
    "Debt 33,786.5 (computed), of which loans 33,784[^c1][^s1].",
    "Debt was 33,786.5[^c1][^s2].",
    "Shares 42,604 units (computed)[^c5][^s3].",
    "Leases 99,999 (reported), so debt with leases 55,398 (computed)[^c2][^s4].",
    "Debt 33,786.5 reconciles with the table's 7,648[^c1][^s5].",
    "An earlier run had 77,777. Debt is 33,786.5 (computed)[^c1][^s6].",
    "",
    "[^c1]: calc=calcs/x.md#c1",
    "[^c2]: calc=calcs/x.md#c2",
    "[^c5]: calc=calcs/x.md#c3",
    ...["s1", "s2", "s3", "s5", "s6"].map((id) => `[^${id}]: provider=ceewire; doc=d1; page=107; as_of=x; redistribution=unknown; origin=as_filed`),
    "[^s4]: provider=ceewire; doc=d1; page=4; as_of=x; redistribution=unknown; origin=as_filed",
  ].join("\n");
  const calcFile = (path: string) => (path === "calcs/x.md" ? calcs : undefined);
  const ids = ["s1", "s2", "s3", "s4", "s5", "s6"];
  // The note alone tells what's tagged (computed); the calc file, which figure is the calc's result.
  assert.deepEqual(ids.map((id) => figuresIn(body, id)), [["33,784"], ["33,786.5"], [], ["99,999"], ["33,786.5", "7,648"], []]);
  assert.deepEqual(ids.map((id) => figuresIn(body, id, calcFile)), [["33,784"], [], [], ["99,999"], ["33,786.5", "7,648"], []]);
  const results = await checkNote(body, { reader: reader(), calcFile, now });
  // A reported figure is checked against the source, and the calc's result with it: a source may report both.
  assert.match(results.get("s1")!.detail, /33,784 found on p\. 107/);
  assert.match(results.get("s4")!.detail, /99,999 not found/);
  assert.match(results.get("s5")!.detail, /7,648 found on p\. 107/);
  // With only the calc's result left, or nothing, the source vouches for an input: it's judged by its spot.
  for (const id of ["s2", "s3", "s6"]) assert.match(results.get(id)!.detail, /no figure to match/);
});

test("a quote is matched without combining marks, and placed right after a character outside the BMP", () => {
  assert.deepEqual(highlightsIn("Listed on BORSA İSTANBUL since 1990.", [], "borsa istanbul"), ["BORSA İSTANBUL"]);
  assert.deepEqual(highlightsIn("Listed on BORSA ISTANBUL since 1990.", [], "borsa i̇stanbul"), ["BORSA ISTANBUL"]);
  assert.deepEqual(highlightsIn("𝐌𝐈𝐂𝐁 is listed on BORSA ISTANBUL since 1990.", [], "borsa istanbul"), ["BORSA ISTANBUL"]);
  // Decomposed: the mark after the quote's last letter is part of the highlight.
  assert.deepEqual(highlightsIn("Sold to Royal Cafe\u0301.", [], "royal cafe"), ["Royal Cafe\u0301"]);
});

test("a [^id] in a code span or block isn't a marker", () => {
  const text = ["Write `[^s1]` after 1,234.", "", "~~~", "Loans 5,678.[^s1]", "~~~", "", "Loans were 33,784.[^s1]", "", "[^s1]: provider=ceewire; doc=d1"].join("\n");
  assert.deepEqual(markersIn(text, "s1").map((m) => [m.at, m.figures]), [[text.indexOf("33,784.[^s1]") + "33,784.".length, ["33,784"]]]);
});

/** `markersIn` run in a worker, so a regex that never finishes fails the test after `ms` instead of hanging it. */
const markersWithin = (ms: number, text: string, id: string) =>
  new Promise<ReturnType<typeof markersIn>>((resolve, reject) => {
    const worker = new Worker(
      `const { parentPort, workerData } = require("node:worker_threads");
       import(workerData.module).then((m) => parentPort.postMessage(m.markersIn(workerData.text, workerData.id)));`,
      { eval: true, workerData: { module: new URL("../src/citation-check.ts", import.meta.url).href, text, id } },
    );
    const timer = setTimeout(() => void worker.terminate().then(() => reject(new Error(`markersIn took over ${ms} ms`))), ms);
    worker.once("message", (markers) => {
      clearTimeout(timer);
      void worker.terminate();
      resolve(markers);
    });
    worker.once("error", (error) => {
      clearTimeout(timer);
      reject(error);
    });
  });

test("a stretch with several dates in a row, then more text, is read in linear time", async () => {
  const dates = "Most sales follow RSU/PSU vesting dates (2026-06-15, 2026-09-15, 2026-10-01, 2026-10-15) and were made under";
  const text = [
    `${dates} Rule 10b5-1 plans: Cook's plan dated May 28, 2026[^s1], Ternus May 21, 2026[^s2].`,
    `${dates} plans; they sold EUR 1,234.5m.[^s1]`,
    "",
    "[^s1]: provider=ceewire; doc=d1",
    "[^s2]: provider=ceewire; doc=d1",
  ].join("\n");
  const markers = await markersWithin(5000, text, "s1");
  assert.deepEqual(
    markers.map((m) => [m.figures, m.values]),
    [
      [[], []],
      [["1,234.5"], ["1,234.5"]],
    ],
  );
});

/**
 * EDGAR as capinaut-sec serves it: no pages, and a table cell is data, not text. `down` can't be reached;
 * `closed` won't open at all.
 */
const filing = `${"Item 7. Liquidity.\n\n".repeat(40)}We are targeting a total of $2.60 in declared dividends.\n\n${"Item 8.\n\n".repeat(40)}Operating income 2,214 million.`;
const edgar: DocumentReader = {
  read: async (_provider, doc, locator) => {
    if (doc === "down") return { ok: false, reason: "unreachable", message: "connection refused" };
    if (doc === "closed") return { ok: false, reason: "refused", message: "Not in your plan." };
    const refused = Object.keys(locator ?? {}).filter((key) => ["page", "table", "row", "column", "cell"].includes(key));
    if (refused.length > 0) return { ok: false, reason: "refused", message: `can't follow a locator with ${refused.join(", ")}` };
    return { ok: true, text: locator?.["char_start"] === undefined ? filing : filing.slice(Number(locator["char_start"]), Number(locator["char_end"])) };
  },
};
const onEdgar = async (figure: string, source: string) =>
  (await checkNote(`It is ${figure}.[^s1]\n\n[^s1]: provider=capinaut-sec; ${source}`, { reader: edgar, calcFile: () => undefined, now })).get("s1")!;

test("a source with a character range is checked there, whatever table or page it also names", async () => {
  const range = `char_start=${filing.indexOf("We are")}; char_end=${filing.indexOf("Item 8")}`;
  for (const also of ['section="Item 7"; table="MD&A - Cash Dividends"; ', "page=41; ", ""]) {
    const s1 = await onEdgar("2.60", `doc=10-k; ${also}${range}`);
    assert.equal(s1.state, "verified", also);
  }
  // Only the range vouches: the same figure's absence there is still seen.
  assert.equal((await onEdgar("2,214", `doc=10-k; table="Income"; ${range}`)).state, "toCheck");
});

test("a source naming only a data cell is checked against the whole document, and says the cell wasn't", async () => {
  const cell = 'doc=10-k; table="XBRL financial data"; row=us-gaap:OperatingIncomeLoss; column=2025-01-01/2025-12-31';
  const s1 = await onEdgar("2,214", cell);
  assert.equal(s1.state, "verified");
  assert.match(s1.detail, /2,214 found in the document, but table “XBRL financial data” can’t be opened/);
  // Not in the text as written: a structured fact, not a broken citation, with or without its concept.
  for (const concept of ["", "; concept=us-gaap:OperatingIncomeLoss"]) {
    const missing = await onEdgar("9,876", cell + concept);
    assert.equal(missing.state, "couldntCheck");
    assert.match(missing.detail, /structured fact \(us-gaap:OperatingIncomeLoss\)/);
  }
});

test("a place the provider won't open: the figure is looked for in the document, and its spot offered", async () => {
  const s1 = await onEdgar("2.60", "doc=10-k; page=41");
  assert.equal(s1.state, "toCheck");
  assert.match(s1.detail, /^capinaut-sec can’t open p\. 41; 2\.60 found at characters/);
  assert.match(filing.slice(s1.found!.charStart, s1.found!.charEnd), /total of \$2\.60/);
  assert.equal((await onEdgar("9,876", "doc=10-k; page=41")).state, "broken");
  // Nothing to look for: it says why, in the provider's words.
  const bare = await onEdgar("unsecured", "doc=10-k; page=41");
  assert.equal(bare.state, "couldntCheck");
  assert.match(bare.detail, /^capinaut-sec can’t open p\. 41: can't follow a locator with page/);
});

test("a refusal isn't 'couldn't reach', and only a provider that can't be reached is marked to try again", async () => {
  const closed = await onEdgar("2.60", "doc=closed");
  assert.equal(closed.state, "couldntCheck");
  assert.equal(closed.detail, "capinaut-sec won’t open this document: Not in your plan.");
  assert.equal(closed.unreachable, undefined);
  assert.equal((await onEdgar("2.60", "doc=down")).unreachable, true);
});

test("each marker's stretch: the text since the previous stack of marks, or its table row", () => {
  const text = [
    "Loans were 33,784.[^s1] Deposits rose to 1,856,434.[^s1][^s2] Unused.",
    "",
    "| Loans | 33,784[^s1] | 42,604 |",
    "",
    "[^s1]: provider=ceewire; doc=d1",
    "[^s2]: provider=ceewire; doc=d1",
  ].join("\n");
  const slice = (m: { stretch: { from: number; to: number } }) => text.slice(m.stretch.from, m.stretch.to);
  assert.deepEqual(markersIn(text, "s1").map(slice), ["Loans were 33,784.[^s1]", " Deposits rose to 1,856,434.[^s1]", "| Loans | 33,784[^s1] | 42,604 |"]);
  // A mark stacked after another shares its stretch, up to its own mark.
  assert.deepEqual(markersIn(text, "s2").map(slice), [" Deposits rose to 1,856,434.[^s1][^s2]"]);
});
