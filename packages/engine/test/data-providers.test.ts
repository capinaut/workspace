import { test } from "node:test";
import assert from "node:assert/strict";
import { ProvidersError } from "../src/data-providers.ts";
import { fakeGateway } from "./fake-providers.ts";

test("finding a company returns each provider's matches with namespaced ids", async () => {
  const { dataProviders } = fakeGateway([{ id: "ceewire" }]);
  const { matches, problems } = await dataProviders.findCompany("Example");
  assert.deepEqual(problems, []);
  const [match] = matches;
  assert.equal(match?.issuerId, "ceewire:iss-1");
  assert.equal(match?.provider, "ceewire");
  assert.equal(match?.country, "BG");
  assert.deepEqual(match?.listings[0], {
    listingId: "ceewire:lst-1",
    mic: "XBUL",
    ticker: "EXB",
    isin: "BG1100000007",
    currency: "EUR",
  });
});

test("one failing provider is reported while the others' matches still show", async () => {
  const { dataProviders } = fakeGateway([{ id: "ceewire" }, { id: "capinaut-sec", failTools: { resolve: "unavailable" } }]);
  const { matches, problems } = await dataProviders.findCompany("Example");
  assert.equal(matches.length, 1);
  assert.equal(problems[0]?.provider, "capinaut-sec");
});

test("when every provider fails, the error names them", async () => {
  const { dataProviders } = fakeGateway([{ id: "ceewire", failTools: { resolve: "unavailable" } }]);
  await assert.rejects(dataProviders.findCompany("Example"), (e: unknown) => {
    assert.ok(e instanceof ProvidersError);
    assert.equal(e.problems[0]?.provider, "ceewire");
    return true;
  });
});

test("issuer details come from get_issuer", async () => {
  const { dataProviders } = fakeGateway([{ id: "ceewire" }]);
  const issuer = await dataProviders.issuer("ceewire:iss-1");
  assert.equal(issuer.issuerId, "ceewire:iss-1");
  assert.equal(issuer.lei, "529900T8BM49AURSDO55");
  assert.equal(issuer.listings[0]?.listingId, "ceewire:lst-1");
});

test("the latest close is the price shown", async () => {
  const { dataProviders } = fakeGateway([{ id: "ceewire" }]);
  const price = await dataProviders.latestPrice("ceewire:lst-1");
  assert.ok(price);
  assert.match(price.close, /^\d+(\.\d+)?$/);
  assert.equal(price.provider, "ceewire");
});

test("a search across providers keeps, for one out of credits among them, how long until they reset", async () => {
  const { dataProviders } = fakeGateway([{ id: "ceewire", passages: 1 }, { id: "sec", failTools: { search_documents: "rate_limited" } }]);
  const { passages, problems } = await dataProviders.searchDocuments("Net interest income");
  assert.equal(passages.length, 1);
  assert.deepEqual(
    problems.map((p) => [p.provider, p.retryAfterSeconds]),
    [["sec", 30]],
  );
});
