import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { DocumentReader } from "../src/citation-check.ts";
import { searchSources } from "../src/figure-search.ts";
import { openStore } from "../src/store.ts";

// The cite picker ranks by figure (docs/ui/slice-2.md#6-the-cite-picker): which of
// the Dossier's recorded sources show it, and where.

const agent = { _tag: "Agent", harness: "claude-code" } as const;
const pages: Record<string, Record<number, string>> = {
  d1: { 4: "Total liabilities 2,028,569.", 107: "Bank loans 33,784 and 617,636." },
  d2: { 1: "Dividend 0.42 per share.", 2: "Deposits 617,636 thousand." },
};
const reads: Array<string> = [];
const reader: DocumentReader = {
  read: async (_provider, doc, locator) => {
    reads.push(`${doc}:${JSON.stringify(locator ?? null)}`);
    const doc_ = pages[doc];
    if (doc_ === undefined) return { ok: false, reason: "not-found", message: "unknown" };
    if (locator === undefined) return { ok: true, text: Object.entries(doc_).map(([p, t]) => `<!-- PAGE:${p} -->\n${t}`).join("\n") };
    return { ok: true, text: doc_[Number(locator["page"])] ?? "" };
  },
};

test("the Dossier's sources that show a figure: at their own locator first, then elsewhere in their document with the spot; and the calc rows with it", async () => {
  const store = await openStore(mkdtempSync(join(tmpdir(), "capinaut-search-")));
  store.createDossier({ id: "DUH", name: "DUH", issuerIds: [], listings: [], createdAt: "2026-12-08T10:00:00Z" }, { deviceId: "d" });
  store.writeFile(
    "DUH",
    "notes/a.md",
    [
      "Loans 33,784.[^s1] Liabilities 2,028,569.[^s2] Price.[^s3] Mine.[^a1]",
      "",
      "[^s1]: provider=ceewire; doc=d1; page=107; as_of=x",
      "[^s2]: provider=ceewire; doc=d1; page=4; as_of=x",
      "[^s3]: provider=ceewire; doc=get_prices; as_of=x",
      "[^a1]: analyst=Niki; date=2026-12-08",
    ].join("\n"),
    agent,
  );
  store.writeFile(
    "DUH",
    "calcs/b.md",
    [
      "## Inputs",
      "",
      "| id | input | value | unit | period | source |",
      "|---|---|---|---|---|---|",
      "| i7 | Deposits | 617,636 | BGN k | 2024 | [^s1] |",
      "",
      "## Calculations",
      "",
      "| id | what | formula | result | unit |",
      "|---|---|---|---|---|",
      "| c1 | Deposits | i7 | 617,636 | BGN k |",
      "",
      // The same source as the note's s2, and one with a quote, which the search doesn't need.
      "[^s1]: provider=ceewire; doc=d2; page=1; as_of=x",
      "[^s2]: provider=ceewire; doc=d1; page=4; as_of=x",
      '[^s3]: provider=ceewire; doc=d1; page=107; as_of=x; x_quote="Bank loans"',
    ].join("\n"),
    agent,
  );

  const found = await searchSources({ store, reader, dossierId: "DUH", figure: "617,636", now: () => new Date("2026-12-08T20:00:00Z") });
  assert.deepEqual(
    found.sources.map((s) => [s.path, s.citationId, s.found ?? "at its locator"]),
    [
      ["notes/a.md", "s1", "at its locator"],
      ["calcs/b.md", "s3", "at its locator"],
      ["notes/a.md", "s2", { page: 107 }],
      ["calcs/b.md", "s1", { page: 2 }],
    ],
  );
  assert.equal(found.sources[1]!.text, 'provider=ceewire; doc=d1; page=107; as_of=x; x_quote="Bank loans"');
  assert.deepEqual(found.calcs, [
    { path: "calcs/b.md", id: "i7", value: "617,636", unit: "BGN k" },
    { path: "calcs/b.md", id: "c1", value: "617,636", unit: "BGN k" },
  ]);
  // Each document spot is read once, however many sources point at it.
  assert.equal(new Set(reads).size, reads.length);
  await store.close();
});
