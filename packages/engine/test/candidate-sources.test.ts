import { test } from "node:test";
import assert from "node:assert/strict";
import { makeCandidateSources } from "../src/candidate-sources.ts";
import { providerReader } from "../src/document-reader.ts";
import { openStore } from "../src/store.ts";
import { fakeGateway } from "./fake-providers.ts";
import { tempDir } from "../../gateway/test/temp-dir.ts";

const agent = { _tag: "Agent", harness: "claude-code" } as const;

// The note cites doc-2; the search finds doc-1, doc-2 and doc-3, in that order.
const note = [
  "# Income",
  "",
  "Net interest income rose strongly in 2025. Loans grew.[^s1]",
  "",
  "[^s1]: provider=ceewire; doc=doc-2; title=\"Annual report 2025\"; page=12; as_of=2026-12-03; redistribution=unknown; origin=as_filed",
  "",
].join("\n");

const setUp = async (providers: Parameters<typeof fakeGateway>[0] = [{ id: "ceewire", passages: 3 }], issuerIds = ["ceewire:iss-1"]) => {
  const gateway = fakeGateway(providers);
  const store = await openStore(tempDir("capinaut-candidates-"));
  store.createDossier({ id: "EXB", name: "Example Bank", issuerIds, listings: [], createdAt: "2026-12-08T10:00:00Z" }, { deviceId: "d" });
  store.writeFile("EXB", "notes/income.md", note, agent);
  const candidates = makeCandidateSources({
    store,
    providers: gateway.dataProviders,
    reader: providerReader(gateway.dataProviders),
    now: () => new Date("2026-12-08T12:00:00Z"),
  });
  return { ...gateway, store, candidates };
};

test("a search finds candidate sources in the Dossier Issuer's documents, those the note cites first", async () => {
  const { candidates, calls } = await setUp();
  const found = (await candidates.search({ dossierId: "EXB", path: "notes/income.md" }, ["EXB"], "Net interest income rose strongly in 2025."))!;
  assert.deepEqual(
    found.candidates.map((c) => [c.documentId, c.citedInNote]),
    [
      ["ceewire:doc-2", true],
      ["ceewire:doc-1", false],
      ["ceewire:doc-3", false],
    ],
  );
  const [first] = found.candidates;
  assert.equal(first?.provider, "ceewire");
  assert.equal(first?.title, "Annual report 2025");
  assert.equal(first?.where, "p. 42");
  assert.match(first?.passage ?? "", /Net interest income rose 18%/);
  assert.deepEqual(found.problems, []);
  const search = calls.find((c) => c.tool === "search_documents");
  assert.equal(search?.args["issuer_id"], "iss-1", "scoped to the Dossier's issuer");
  assert.equal(search?.args["query"], "Net interest income rose strongly in 2025.");
});

test("a provider out of credits says when they reset, and the other providers' candidate sources still show", async () => {
  const { candidates } = await setUp(
    [
      { id: "ceewire", passages: 2 },
      { id: "sec", failTools: { search_documents: "rate_limited" } },
    ],
    ["ceewire:iss-1", "sec:iss-1"],
  );
  const found = (await candidates.search({ dossierId: "EXB", path: "notes/income.md" }, ["EXB"], "Net interest income"))!;
  assert.deepEqual(found.candidates.map((c) => c.documentId), ["ceewire:doc-2", "ceewire:doc-1"]);
  assert.equal(found.problems.length, 1);
  assert.equal(found.problems[0]?.provider, "sec");
  assert.equal(found.problems[0]?.resetsAt, "2026-12-08T12:00:30.000Z", "30 s after now, as the provider asked");
});

test("searching again for the same text reuses the search: no more credits spent", async () => {
  const { candidates, calls } = await setUp();
  await candidates.search({ dossierId: "EXB", path: "notes/income.md" }, ["EXB"], "Net interest income");
  await candidates.search({ dossierId: "EXB", path: "notes/income.md" }, ["EXB"], "Net interest income");
  assert.equal(calls.filter((c) => c.tool === "search_documents").length, 1);
});

test("a candidate source opens in its document at its passage, highlighted", async () => {
  const { candidates } = await setUp();
  const [first] = (await candidates.search({ dossierId: "EXB", path: "notes/income.md" }, ["EXB"], "Net interest income"))!.candidates;
  const view = await candidates.read(first!.documentId, first!.locator, first!.passage);
  assert.equal(view._tag, "Document");
  if (view._tag !== "Document") return;
  assert.equal(view.provider, "ceewire");
  assert.equal(view.title, "Annual report 2025");
  assert.equal(view.where, "p. 42");
  // The passage as the document writes it: the search's "(ceewire 1)" isn't in the document.
  assert.deepEqual(view.pages.map((p) => p.highlights), [["Net interest income rose 18% to EUR 412.5 million in 2025"]]);
});

test("a document the provider doesn't know is unavailable, said as such", async () => {
  const { candidates } = await setUp();
  const view = await candidates.read("ceewire:nope", { page: 3 }, "anything");
  assert.equal(view._tag, "Unavailable");
  assert.equal(view._tag === "Unavailable" && view.reason, "notFound");
});

test("a provider out of credits among several the gateway asked at once still says when they reset", async () => {
  const { store, dataProviders } = await setUp();
  const candidates = makeCandidateSources({
    store,
    // The gateway answered for one provider and reported the other's refusal alongside (`gateway_errors`).
    providers: {
      ...dataProviders,
      searchDocuments: async () => ({ passages: [], problems: [{ provider: "sec", message: "Rate limit reached.", retryAfterSeconds: 90 }] }),
    },
    reader: undefined,
    now: () => new Date("2026-12-08T12:00:00Z"),
  });
  const found = await candidates.search({ dossierId: "EXB", path: "notes/income.md" }, ["EXB"], "Net interest income");
  assert.deepEqual(found.problems, [{ provider: "sec", message: "Rate limit reached.", resetsAt: "2026-12-08T12:01:30.000Z" }]);
});
