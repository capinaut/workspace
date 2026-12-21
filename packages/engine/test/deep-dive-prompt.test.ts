import { test } from "node:test";
import assert from "node:assert/strict";
import type { MethodSummary } from "@capinaut/contracts";
import { deepDivePrompt, resumePrompt } from "../src/harness/deep-dive-prompt.ts";

const target = { dossierId: "UBER", name: "Uber Technologies, Inc.", ticker: "UBER", mic: "XNYS" };

const shortMethod: MethodSummary = {
  path: "methods/fundamental-research-non-banks-short-v1.md",
  name: "Basic Fundamental Research non-banks short v1",
  depth: "small",
  sector: "non-banks",
  playbooks: [
    { path: "methods/playbooks/business-model.md", name: "Business Model" },
    { path: "methods/playbooks/valuation.md", name: "Valuation" },
  ],
};

const singlePlaybookMethod: MethodSummary = {
  path: "methods/smoke-test.md",
  name: "Smoke test",
  playbooks: [{ path: "methods/playbooks/smoke-latest-price.md", name: "Latest price" }],
};

test("multi-playbook deepDivePrompt instructs a shared data pack pre-fetch and fresh non-forked subagents", () => {
  const prompt = deepDivePrompt({
    method: shortMethod,
    target,
    cutoff: "2026-12-21",
    dataProviderServer: "capinaut",
  });
  assert.match(prompt, /dossiers\/UBER\/\.scratch\/2026-12-21-data-pack\.md/);
  assert.match(prompt, /Pre-fetch shared company data ONCE/);
  assert.match(prompt, /Run the Playbooks in order — in parallel where Playbooks don't depend on each other's notes/);
  assert.match(prompt, /fresh, non-forked subagent per Playbook/);
  assert.match(prompt, /subagent_type "general-purpose", never "fork"/);
  assert.match(prompt, /instead of re-calling resolve\/get_issuer\/list_filings\/get_facts/);
  assert.match(prompt, /without inspecting other companies' dossiers/);
  assert.match(prompt, /mcp__capinaut__calc_batch/);
});

test("multi-playbook deepDivePrompt without Data Providers still shares a brief in .scratch", () => {
  const prompt = deepDivePrompt({
    method: shortMethod,
    target,
    cutoff: "2026-12-21",
    dataProviderServer: undefined,
  });
  assert.match(prompt, /No Data Providers are set up/);
  assert.match(prompt, /dossiers\/UBER\/\.scratch\/2026-12-21-data-pack\.md/);
  assert.match(prompt, /never "fork"/);
});

test("single-playbook deepDivePrompt stays direct without shared data pack or subagents", () => {
  const prompt = deepDivePrompt({
    method: singlePlaybookMethod,
    target,
    cutoff: "2026-12-21",
    dataProviderServer: "capinaut",
  });
  assert.doesNotMatch(prompt, /data-pack\.md/);
  assert.doesNotMatch(prompt, /subagent/);
  assert.match(prompt, /For the Playbook:/);
});

test("resumePrompt reuses an existing shared data pack and avoids forked subagents", () => {
  const prompt = resumePrompt("UBER");
  assert.match(prompt, /dossiers\/UBER\/\.scratch\//);
  assert.match(prompt, /fresh, non-forked subagents/);
});
