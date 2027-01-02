import { test } from "node:test";
import assert from "node:assert/strict";
import { providerReader } from "../src/document-reader.ts";
import { fakeGateway } from "./fake-providers.ts";

test("documents are read through the gateway by their namespaced id, and reused", async () => {
  const { dataProviders, calls } = fakeGateway([{ id: "ceewire" }]);
  const reader = providerReader(dataProviders);
  const first = await reader.read("ceewire", "doc-1", { page: 41 });
  assert.equal(first.ok, true);
  assert.match(first.ok ? first.text : "", /\w/);
  // What the viewer shows with the text: the document and how the text was made.
  assert.deepEqual(first.ok && [first.document?.title, first.document?.language, first.origin?.kind], ["Annual report 2025", "en", "as_filed"]);
  await reader.read("ceewire", "doc-1", { page: 41 });
  assert.equal(calls.filter((c) => c.tool === "read_document").length, 1);
  const whole = await reader.read("ceewire", "doc-1");
  assert.equal(whole.ok, true);
});

test("a document the provider doesn't know is not-found; a provider that fails is unreachable", async () => {
  const known = providerReader(fakeGateway([{ id: "ceewire" }]).dataProviders);
  assert.deepEqual(
    await known.read("ceewire", "nope", { page: 1 }).then((r) => (r.ok ? "ok" : r.reason)),
    "not-found",
  );
  const failing = providerReader(fakeGateway([{ id: "ceewire", failTools: { read_document: "upstream_unavailable" } }]).dataProviders);
  assert.equal(await failing.read("ceewire", "doc-1", { page: 1 }).then((r) => (r.ok ? "ok" : r.reason)), "unreachable");
  // An unknown provider isn't the document's fault either.
  assert.equal(await known.read("other", "doc-1", { page: 1 }).then((r) => (r.ok ? "ok" : r.reason)), "unreachable");
});

test("a provider's rate limit is waited out, then the read goes on", async () => {
  let calls = 0;
  const { ProvidersError } = await import("../src/data-providers.ts");
  const slept: Array<number> = [];
  const reader = providerReader(
    {
      readDocument: async () => {
        calls++;
        if (calls === 1) throw new ProvidersError([{ provider: "ceewire", message: "Rate limit of 30 calls per minute reached." }], "rate_limited", 7);
        return { text: "page text 33,784" };
      },
    } as never,
    { sleep: async (ms) => void slept.push(ms), now: () => 0 },
  );
  const read = await reader.read("ceewire", "d1", { page: 1 });
  assert.equal(read.ok, true);
  assert.deepEqual(slept, [7000]);
  assert.equal(calls, 2);
});

test("an urgent read (the viewer's) goes ahead of reads already waiting for the provider", async () => {
  const order: Array<string> = [];
  const gates = new Map<string, () => void>();
  const reader = providerReader(
    {
      readDocument: (documentId: string) =>
        new Promise((resolve) => {
          order.push(documentId);
          gates.set(documentId, () => resolve({ text: documentId }));
        }),
    } as never,
    { concurrency: 1 },
  );
  const running = reader.read("ceewire", "check-1", { page: 1 });
  const queued = reader.read("ceewire", "check-2", { page: 1 });
  const viewer = reader.read("ceewire", "viewer", { page: 1 }, { urgent: true });
  await new Promise((resolve) => setImmediate(resolve));
  gates.get("ceewire:check-1")!();
  await running;
  await new Promise((resolve) => setImmediate(resolve));
  gates.get("ceewire:viewer")?.();
  await viewer;
  await new Promise((resolve) => setImmediate(resolve));
  gates.get("ceewire:check-2")!();
  await queued;
  assert.deepEqual(order, ["ceewire:check-1", "ceewire:viewer", "ceewire:check-2"]);
});

test("a read that's already waiting goes ahead once someone asks for it urgently", async () => {
  const order: Array<string> = [];
  let open = () => {};
  const first = new Promise<void>((resolve) => (open = resolve));
  const reader = providerReader(
    {
      readDocument: async (documentId: string) => {
        order.push(documentId);
        if (order.length === 1) await first;
        return { text: documentId };
      },
    } as never,
    { concurrency: 1 },
  );
  const notes = ["a", "b", "c"].map((doc) => reader.read("ceewire", doc));
  const urgent = reader.read("ceewire", "c", undefined, { urgent: true });
  open();
  await Promise.all([...notes, urgent]);
  assert.deepEqual(order, ["ceewire:a", "ceewire:c", "ceewire:b"]);
});

test("a whole document read in parts is the document's text as it is, so character offsets count from its start", async () => {
  const text = "Note 2. Revenues\nGoogle Cloud 58,705.\n".repeat(10);
  const reader = providerReader({
    readDocument: async (_documentId: string, options: { cursor?: string; maxChars?: number }) => {
      const from = Number(options.cursor ?? 0);
      const to = Math.min(text.length, from + 50);
      return { text: text.slice(from, to), ...(to < text.length ? { nextCursor: String(to) } : {}) };
    },
  } as never);
  const whole = await reader.read("capinaut-sec", "10-k");
  assert.equal(whole.ok && whole.text, text);
});

test("a rate limit that lasts longer than a short wait (a month's budget used up) is unreachable now, not a wait of days", async () => {
  const { ProvidersError } = await import("../src/data-providers.ts");
  const slept: Array<number> = [];
  const reader = providerReader(
    {
      readDocument: async () => {
        throw new ProvidersError([{ provider: "ceewire", message: "Your paid plan's 30,000 credits for this month are used up." }], "rate_limited", 950_000);
      },
    } as never,
    { sleep: async (ms) => void slept.push(ms), now: () => 0 },
  );
  const read = await reader.read("ceewire", "d1", { page: 1 });
  assert.equal(read.ok ? "ok" : read.reason, "unreachable");
  assert.deepEqual(slept, []);
});

test("a read at a locator goes on to the end of the cited range, its translation with it", async () => {
  const text = "Liquidity and capital resources.\n".repeat(4) + "We are targeting a total of $2.60.";
  const asked: Array<Record<string, unknown>> = [];
  const reader = providerReader({
    readDocument: async (_documentId: string, options: { locator?: object; cursor?: string }) => {
      asked.push({ locator: options.locator });
      const from = Number(options.cursor ?? 0);
      const to = Math.min(text.length, from + 50);
      const part = text.slice(from, to);
      return { text: part, translation: { text: part.toUpperCase(), origin: { kind: "translated" } }, ...(to < text.length ? { nextCursor: String(to) } : {}) };
    },
  } as never);
  const locator = { char_start: 190_000, char_end: 190_166 };
  const read = await reader.read("capinaut-sec", "10-k", locator);
  assert.ok(read.ok);
  assert.equal(read.text, text);
  assert.deepEqual(read.translation, { text: text.toUpperCase(), origin: { kind: "translated" } });
  // A cursor belongs to its query: every part is asked for at the same locator.
  assert.ok(asked.length > 1 && asked.every((a) => JSON.stringify(a["locator"]) === JSON.stringify(locator)));
});

test("a provider that answers but won't read there has refused; that's kept, not asked again", async () => {
  const { ProvidersError } = await import("../src/data-providers.ts");
  for (const code of ["invalid_argument", "unsupported_capability", "not_entitled"]) {
    let calls = 0;
    const reader = providerReader({
      readDocument: async () => {
        calls++;
        throw new ProvidersError([{ provider: "capinaut-sec", message: "EDGAR documents have no page numbers." }], code);
      },
    } as never);
    for (let i = 0; i < 2; i++) {
      const read = await reader.read("capinaut-sec", "10-k", { page: 4 });
      assert.equal(read.ok ? "ok" : read.reason, "refused", code);
    }
    assert.equal(calls, 1, code);
  }
});
