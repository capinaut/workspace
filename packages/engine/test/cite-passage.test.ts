import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import type { AddCitationRefused, CitedPassage } from "@capinaut/contracts";
import { type DocumentReader, footnotes, makeChecker } from "../src/citation-check.ts";
import { makeCitationFixer } from "../src/citation-fix-service.ts";
import { makeCitePicker } from "../src/cite-picker.ts";
import { openStore } from "../src/store.ts";
import { makeWorkspace } from "../src/workspace.ts";

// Cite from a document (docs/ui/slice-2.md#7-cite-from-a-document): a passage
// selected in the viewer's original column becomes a footnote quoting it
// (`x_quote`), at the page it was selected on, or at the character offsets
// it's at from the start of the whole document; and that citation verifies.

const temp = () => mkdtempSync(join(tmpdir(), "capinaut-passage-"));
const agent = { _tag: "Agent", harness: "claude-code", sessionId: "s_bbbbbbbbbb" } as const;
const notePath = "notes/2026-12-08-business-model.md";

// DUH's annual report in Bulgarian, as filed, with the provider's English translation; and an unpaged press release.
const paged: Record<string, Record<number, string>> = {
  d1: {
    4: "Общо пасиви 2 028 569 хил. лв.",
    107: "Банката отчита депозити от клиенти в размер на 617 636 хил. лв.\n\nКредитите нарастват",
    108: "с 12% през годината.\n\nЛиквидността е висока.",
  },
  d5: { 3: "Нетна печалба 41 200 хил. лв." },
};
const unpaged: Record<string, string> = {
  d4: "Съобщение за медиите.\n\nДружеството обяви дивидент от 0,42 лв. на акция.\n\nКрай.",
  // The same words twice: the analyst selects the second.
  d6: "Дивидентът е 0,42 лв. на акция за 2024.\n\nЗа 2025 дивидентът е 0,42 лв. на акция отново.",
  // The provider's own page heading inside the text, and no page marks.
  d9: "Първо: дивидент 0,42 лв.\n\n## Page 2\n\nВторо: дивидент 0,42 лв.",
};
/** Chunks of the unpaged documents, by `chunk_id`: the second sentence of d6, and a stretch it holds twice. */
const chunks: Record<string, Record<string, string>> = {
  d6: { c2: "За 2025 дивидентът е 0,42 лв. на акция отново.", twice: "0,42 лв. на акция" },
  d9: { p2: "## Page 2\n\nВторо: дивидент 0,42 лв." },
};
/** A document whose provider doesn't mark its pages. */
const unmarked: Record<string, Record<number, string>> = { d8: { 9: "Дивидент 0,42 лв.", 10: "Изплаща се през май." } };
/** Documents whose provider says nothing of how the text was produced. */
const noOrigin = new Set(["d5"]);
const reads: Array<{ doc: string; locator: Record<string, string | number> | undefined }> = [];
const reader: DocumentReader = {
  read: async (_provider, doc, locator) => {
    reads.push({ doc, locator });
    if (doc === "gone") return { ok: false, reason: "unreachable", message: "timed out" };
    const chunk = locator?.["chunk_id"];
    if (chunk === "down") return { ok: false, reason: "unreachable", message: "timed out" };
    if (chunk !== undefined) return { ok: true, text: chunks[doc]?.[chunk]! };
    if (unmarked[doc] !== undefined) {
      const from = Number(locator?.["page"]);
      return { ok: true, text: Object.entries(unmarked[doc]).filter(([p]) => from <= Number(p) && Number(p) <= Number(locator?.["page_end"] ?? from)).map(([, t]) => t).join("\n\n") };
    }
    const text = unpaged[doc];
    if (text !== undefined) {
      const start = Number(locator?.["char_start"] ?? 0);
      return { ok: true, text: text.slice(start, Number(locator?.["char_end"] ?? text.length)), origin: { kind: "as_filed" } };
    }
    const pages = paged[doc];
    if (pages === undefined) return { ok: false, reason: "not-found", message: "unknown" };
    const from = Number(locator?.["page"]);
    const chosen = locator === undefined ? Object.keys(pages).map(Number) : Object.keys(pages).map(Number).filter((p) => from <= p && p <= Number(locator["page_end"] ?? from));
    // As CEEWire returns a page: its mark, then its own `## Page n` heading, which the viewer doesn't show.
    const original = chosen.map((p) => `<!-- PAGE:${p} -->\n## Page ${p}\n\n${pages[p] ?? ""}`).join("\n");
    if (noOrigin.has(doc)) return { ok: true, text: original };
    return { ok: true, text: original, origin: { kind: "as_filed" }, translation: { text: "Customer deposits of BGN 617,636 thousand.", origin: { kind: "translated", method: "machine" } } };
  },
};

const note = (body: string) => `---\nkind: note\nstatus: draft\n---\n\n# Business model\n\n${body}`;

const setUp = async (body: string) => {
  const store = await openStore(temp());
  const now = () => new Date(Date.UTC(2026, 11, 21, 9, 30));
  store.createDossier({ id: "DUH", name: "DUH", issuerIds: [], listings: [], createdAt: "2026-12-08T09:00:00Z" }, { deviceId: "dev-1" });
  store.writeFile("DUH", notePath, note(body), agent, now());
  const researchFolder = temp();
  const picker = makeCitePicker({ store, reader, health: undefined, researchFolder, analyst: "Niki", now });
  const workspace = await Effect.runPromise(
    makeWorkspace({
      store,
      dataProviders: undefined,
      gatewayConfigPath: "/nowhere/gateway.json",
      researchFolder,
      now,
      picker,
      fixer: makeCitationFixer({ store, reader, health: undefined, now, picker }),
    }),
  );
  let request = 0;
  const cite = (passage: Omit<CitedPassage, "_tag" | "path">, p = notePath) =>
    Effect.runPromiseExit(
      workspace.addCitation({ dossierId: "DUH", path: p, pick: { _tag: "Passage", path: notePath, ...passage } }, { deviceId: "dev-1", requestId: `r_${String(request++).padStart(16, "0")}` }),
    );
  /** The footnote's line in the note as it is now. */
  const line = (label: string) => store.fileText("DUH", notePath)!.split("\n").find((l) => l.startsWith(`[^${label}]:`));
  /** The footnote checked as the citation check reads it: the quote at its locator. */
  const check = (label: string) =>
    makeChecker({ reader, calcFile: () => undefined, now }).checkSource(footnotes(store.fileText("DUH", notePath)!).get(label)!, []);
  return { store, cite, line, check };
};

const ok = <A, E>(exit: Exit.Exit<A, E>): A => {
  if (Exit.isSuccess(exit)) return exit.value;
  throw new Error(`Expected success, got ${String(exit.cause)}`);
};
/** Why the Host refused to add it. */
const refusal = <A, E>(exit: Exit.Exit<A, E>): AddCitationRefused["reason"] | undefined => {
  if (Exit.isSuccess(exit)) return undefined;
  return /"_tag":"AddCitationRefused".*?"reason":"(\w+)"/.exec(JSON.stringify(exit.cause))?.[1] as AddCitationRefused["reason"] | undefined;
};

const BODY = [
  "Deposits 617,636.[^s1]",
  "",
  '[^s1]: provider=ceewire; doc=d1; title="Годишен доклад 2025"; page=8 (provider locator); table=Debt; as_of=2026-03-31; redistribution=allowed; origin=translated; method=machine; from_lang=bg; to_lang=en; x_quote="Customer deposits"',
  "",
].join("\n");

test("a passage selected on a page is cited at that page, quoted in the original language, and verifies", async () => {
  const { cite, line, check } = await setUp(BODY);
  const quote = "депозити от клиенти в размер на 617 636 хил. лв.";
  assert.deepEqual(ok(await cite({ citationId: "s1", quote, page: 107 })).label, "s2");
  // The document's identity is the source's; where in it and the quote are the passage's, and its origin is the original text's.
  assert.equal(
    line("s2"),
    `[^s2]: provider=ceewire; doc=d1; title="Годишен доклад 2025"; page=107; as_of=2026-03-31; redistribution=allowed; origin=as_filed; x_quote="${quote}"`,
  );
  assert.equal((await check("s2")).state, "verified");
  // The source it came from stays as it was.
  assert.match(line("s1")!, /page=8 \(provider locator\); table=Debt/);
});

test("citing the same passage again reuses its footnote; another passage of the same page gets its own", async () => {
  const { cite } = await setUp(BODY);
  const quote = "депозити от клиенти в размер на 617 636 хил. лв.";
  assert.equal(ok(await cite({ citationId: "s1", quote, page: 107 })).label, "s2");
  assert.equal(ok(await cite({ citationId: "s1", quote, page: 107 })).label, "s2");
  assert.equal(ok(await cite({ citationId: "s1", quote: "Кредитите нарастват", page: 107 })).label, "s3");
});

test("a passage of a document without pages is cited at its character offsets from the start of the whole document", async () => {
  const { cite, line, check } = await setUp(
    [
      "Dividend 0.42.[^s1]",
      "",
      '[^s1]: provider=ceewire; doc=d4; title="Press release"; char_start=0; char_end=20; as_of=2026-04-02; redistribution=allowed; origin=as_filed',
      "",
    ].join("\n"),
  );
  assert.equal(ok(await cite({ citationId: "s1", quote: "дивидент от 0,42 лв. на акция" })).label, "s2");
  const start = unpaged["d4"]!.indexOf("дивидент");
  assert.equal(
    line("s2"),
    `[^s2]: provider=ceewire; doc=d4; title="Press release"; char_start=${start}; char_end=${start + "дивидент от 0,42 лв. на акция".length}; as_of=2026-04-02; redistribution=allowed; origin=as_filed; x_quote="дивидент от 0,42 лв. на акция"`,
  );
  assert.equal((await check("s2")).state, "verified");
});

test("a passage the Host won't cite says why, and writes nothing", async () => {
  const { cite, store } = await setUp(
    [
      BODY.trimEnd(),
      "[^s2]: provider=ceewire; dataset=prices; as_of=2026-03-31",
      '[^s3]: provider=ceewire; doc=gone; title="Gone"; page=1; as_of=2026-03-31',
      "[^a1]: analyst=Niki; as_of=2026-12-08",
      "",
    ].join("\n"),
  );
  const before = store.fileText("DUH", notePath);
  assert.equal(refusal(await cite({ citationId: "s1", quote: "д".repeat(501), page: 107 })), "tooLong");
  assert.equal(refusal(await cite({ citationId: "s1", quote: "Общо пасиви", page: 107 })), "notInDocument");
  // The translation isn't the document as filed.
  assert.equal(refusal(await cite({ citationId: "s1", quote: "Customer deposits of BGN 617,636 thousand.", page: 107 })), "notInDocument");
  assert.equal(refusal(await cite({ citationId: "s2", quote: "Close 3.20" })), "notRecorded");
  assert.equal(refusal(await cite({ citationId: "a1", quote: "My view" })), "notRecorded");
  assert.equal(refusal(await cite({ citationId: "s9", quote: "Anything", page: 1 })), "notRecorded");
  assert.equal(refusal(await cite({ citationId: "s3", quote: "Anything", page: 1 })), "unreachable");
  assert.equal(store.fileText("DUH", notePath), before);
});

test("exactly 500 characters is still a passage to cite", async () => {
  const long = `${"Банката отчита. ".repeat(31)}Банка`;
  assert.equal([...long].length, 501);
  paged["d1"]![200] = long;
  const { cite } = await setUp(BODY);
  assert.equal(refusal(await cite({ citationId: "s1", quote: long, page: 200 })), "tooLong");
  assert.equal(ok(await cite({ citationId: "s1", quote: long.slice(0, 500), page: 200 })).label, "s2");
});

test("a passage running onto the next page is cited at the two pages, page and page_end, and verifies", async () => {
  const { cite, line, check } = await setUp(BODY);
  const quote = "Кредитите нарастват с 12% през годината.";
  assert.equal(ok(await cite({ citationId: "s1", quote, page: 107, pageEnd: 108 })).label, "s2");
  assert.equal(
    line("s2"),
    `[^s2]: provider=ceewire; doc=d1; title="Годишен доклад 2025"; page=107; page_end=108; as_of=2026-03-31; redistribution=allowed; origin=as_filed; x_quote="${quote}"`,
  );
  assert.equal((await check("s2")).state, "verified");
});

test("a passage of a document whose provider reports no origin records none", async () => {
  const { cite, line } = await setUp(
    [
      "Profit 41,200.[^s1]",
      "",
      '[^s1]: provider=ceewire; doc=d5; title="Отчет"; page=3; as_of=2026-03-31; origin=translated; method=machine; from_lang=bg; to_lang=en; x_quote="Net profit"',
      "",
    ].join("\n"),
  );
  assert.equal(ok(await cite({ citationId: "s1", quote: "Нетна печалба 41 200 хил. лв.", page: 3 })).label, "s2");
  // The translation's origin isn't the original's, and nobody reported the original's.
  assert.equal(line("s2"), '[^s2]: provider=ceewire; doc=d5; title=Отчет; page=3; as_of=2026-03-31; x_quote="Нетна печалба 41 200 хил. лв."');
});

test("a quote that appears more than once in a document without pages is cited where the analyst selected it", async () => {
  const { cite, line, check } = await setUp(
    [
      "Dividend 0.42.[^s1]",
      "",
      '[^s1]: provider=ceewire; doc=d6; title="Press release"; as_of=2026-04-02; redistribution=allowed; origin=as_filed',
      "",
    ].join("\n"),
  );
  const text = unpaged["d6"]!;
  const quote = "0,42 лв. на акция";
  // The viewer showed the whole document from its start, and the analyst selected the quote after one more like it.
  assert.equal(ok(await cite({ citationId: "s1", quote, shownFrom: 0, occurrence: 1 })).label, "s2");
  const second = text.lastIndexOf(quote);
  assert.match(line("s2")!, new RegExp(`char_start=${second}; char_end=${second + quote.length};`));
  assert.equal((await check("s2")).state, "verified");
  // Shown from further in, the first it shows is the one after that point.
  assert.equal(ok(await cite({ citationId: "s1", quote: "лв. на акция", shownFrom: text.indexOf("За 2025"), occurrence: 0 })).label, "s3");
  const third = text.lastIndexOf("лв. на акция");
  assert.match(line("s3")!, new RegExp(`char_start=${third}; char_end=${third + "лв. на акция".length};`));
});

test("a passage selected over more pages than it's on is cited at the pages that hold it", async () => {
  const { cite, line } = await setUp(BODY);
  // A triple-click at the end of p. 107 ends the selection at the start of p. 108.
  const quote = "депозити от клиенти в размер на 617 636 хил. лв.";
  assert.equal(ok(await cite({ citationId: "s1", quote, page: 107, pageEnd: 108 })).label, "s2");
  assert.match(line("s2")!, /; page=107; as_of=/);
  assert.equal(ok(await cite({ citationId: "s1", quote: "Ликвидността е висока.", page: 107, pageEnd: 108 })).label, "s3");
  assert.match(line("s3")!, /; page=108; as_of=/);
});

test("a passage selected where the viewer showed no page, running onto the next page, is cited at both", async () => {
  const { cite, line, check } = await setUp(BODY);
  const quote = "Кредитите нарастват с 12% през годината.";
  assert.equal(ok(await cite({ citationId: "s1", quote })).label, "s2");
  assert.match(line("s2")!, /; page=107; page_end=108; as_of=/);
  assert.equal((await check("s2")).state, "verified");
});

test("a quote that appears more than once, selected where the Host doesn't know the shown text starts, isn't cited at a guess", async () => {
  const { cite, store } = await setUp(
    [
      "Dividend 0.42.[^s1]",
      "",
      '[^s1]: provider=ceewire; doc=d6; title="Press release"; chunk_id=c2; as_of=2026-04-02; redistribution=allowed; origin=as_filed',
      "",
    ].join("\n"),
  );
  const before = store.fileText("DUH", notePath);
  assert.equal(refusal(await cite({ citationId: "s1", quote: "0,42 лв. на акция" })), "repeated");
  assert.equal(store.fileText("DUH", notePath), before);
  // Once in the document: no guess to make.
  assert.equal(ok(await cite({ citationId: "s1", quote: "отново" })).label, "s2");
});

test("a passage of a chunk is cited where the analyst selected it, the chunk found in the document on citing", async () => {
  const { cite, line } = await setUp(
    [
      "Dividend 0.42.[^s1]",
      "",
      '[^s1]: provider=ceewire; doc=d6; title="Press release"; chunk_id=c2; as_of=2026-04-02; redistribution=allowed; origin=as_filed',
      "",
    ].join("\n"),
  );
  const text = unpaged["d6"]!;
  const quote = "0,42 лв. на акция";
  assert.equal(ok(await cite({ citationId: "s1", quote, shownAt: { chunk_id: "c2" }, occurrence: 0 })).label, "s2");
  const second = text.lastIndexOf(quote);
  assert.match(line("s2")!, new RegExp(`char_start=${second}; char_end=${second + quote.length};`));
  // A chunk whose text is in the document twice: which one was shown, and so which quote, is a guess.
  assert.equal(refusal(await cite({ citationId: "s1", quote: "лв. на акция", shownAt: { chunk_id: "twice" }, occurrence: 0 })), "repeated");
});

test("a chunk holding the provider's own page heading is found in the document, and a chunk that can't be read is unreachable, not a guess", async () => {
  const { cite, line } = await setUp(
    [
      "Dividend 0.42.[^s1]",
      "",
      '[^s1]: provider=ceewire; doc=d9; title="Press release"; chunk_id=p2; as_of=2026-04-02; redistribution=allowed; origin=as_filed',
      "",
    ].join("\n"),
  );
  const text = unpaged["d9"]!;
  const quote = "дивидент 0,42 лв";
  assert.equal(ok(await cite({ citationId: "s1", quote, shownAt: { chunk_id: "p2" }, occurrence: 0 })).label, "s2");
  const second = text.lastIndexOf(quote);
  assert.match(line("s2")!, new RegExp(`char_start=${second}; char_end=${second + quote.length};`));
  assert.equal(refusal(await cite({ citationId: "s1", quote, shownAt: { chunk_id: "down" }, occurrence: 0 })), "unreachable");
});

test("a passage selected in pages read without page marks is cited at those pages", async () => {
  const { cite, line, check } = await setUp(
    ["Paid in May.[^s1]", "", '[^s1]: provider=ceewire; doc=d8; title="Отчет"; page=9; page_end=10; as_of=2026-04-02; origin=as_filed', ""].join("\n"),
  );
  assert.equal(ok(await cite({ citationId: "s1", quote: "Изплаща се през май.", page: 9, pageEnd: 10 })).label, "s2");
  assert.match(line("s2")!, /; page=9; page_end=10; /);
  assert.equal((await check("s2")).state, "verified");
});
