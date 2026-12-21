import { test } from "node:test";
import assert from "node:assert/strict";
import { decidePermission } from "../src/harness/permission-policy.ts";

const where = { researchFolder: "/home/a/research", dossierId: "MICB", dataProviderServer: "capinaut" };
const decide = (tool: string, input: Record<string, unknown>) => decidePermission({ tool, input }, where).kind;

test("only questions go to the analyst; tools run without asking", () => {
  assert.equal(decide("AskUserQuestion", { questions: [] }), "ask");
  assert.equal(decide("mcp__capinaut__get_facts", { issuer_id: "ceewire:iss_1" }), "allow");
  assert.equal(decide("Bash", { command: "jq '.filings[]' tool-results/x.txt" }), "allow");
  assert.equal(decide("WebFetch", { url: "https://example.com" }), "allow");
  assert.equal(decide("WebSearch", { query: "MICB dividend" }), "allow");
  assert.equal(decide("TodoWrite", { todos: [] }), "allow");
  assert.equal(decide("Task", { prompt: "run a Playbook" }), "allow");
  assert.equal(decide("mcp__other__anything", {}), "allow");
});

test("reads run anywhere, except private Field Notes", () => {
  assert.equal(decide("Read", { file_path: "/home/a/research/methods/banks.md" }), "allow");
  assert.equal(decide("Read", { file_path: "/home/a/.claude/projects/x/tool-results/mcp-capinaut-list_filings-1.txt" }), "allow");
  assert.equal(decide("Grep", { pattern: "MICB", path: "/home/a/research/notes" }), "allow");
  assert.equal(decide("Glob", { pattern: "**/*.md" }), "allow");
  assert.equal(decide("Read", { file_path: "/home/a/research/dossiers/MICB/field-notes/private/x.md" }), "deny");
  assert.equal(decide("Grep", { pattern: "x", path: "/home/a/research/dossiers/OTHER/field-notes/private" }), "deny");
});

test("writes inside the company's Dossier run, including .scratch data packs", () => {
  assert.equal(decide("Write", { file_path: "/home/a/research/dossiers/MICB/notes/2026-12-08-capital.md" }), "allow");
  assert.equal(decide("Write", { file_path: "/home/a/research/dossiers/MICB/.scratch/2026-12-08-data-pack.md" }), "allow");
  assert.equal(decide("Edit", { file_path: "dossiers/MICB/calcs/2026-12-08-capital.md" }), "allow");
  assert.equal(decide("MultiEdit", { file_path: "/home/a/research/dossiers/MICB/proposals/x.md" }), "allow");
  // Scratch files outside the research folder are the harness's business.
  assert.equal(decide("Write", { file_path: "/tmp/scratch/table.csv" }), "allow");
});

test("forked subagents are refused so Playbooks run in fresh contexts; general-purpose subagents run", () => {
  assert.equal(decide("Agent", { description: "Valuation", subagent_type: "general-purpose", prompt: "run" }), "allow");
  assert.equal(decide("Agent", { description: "Valuation", prompt: "run" }), "allow");
  for (const tool of ["Agent", "Task"]) {
    for (const subagentType of ["fork", "Fork", " FORK "]) {
      const decision = decidePermission({ tool, input: { description: "Valuation", subagent_type: subagentType, prompt: "run" } }, where);
      assert.equal(decision.kind, "deny", `${tool}:${subagentType}`);
      assert.match(decision.message, /dossiers\/MICB\/\.scratch\//);
    }
  }
});

test("analyst-only files are refused, never asked", () => {
  for (const path of ["thesis.md", "decisions/2026-12-08-buy.md", "history/thesis-v1.md", "field-notes/2026-12-01-call.md"]) {
    const decision = decidePermission({ tool: "Write", input: { file_path: `/home/a/research/dossiers/MICB/${path}` } }, where);
    assert.equal(decision.kind, "deny", path);
  }
  for (const path of ["methods/banks.md", "mandates/value.md", "notes/idea.md", "dossiers/OTHER/notes/x.md", "capinaut.yaml"]) {
    assert.equal(decide("Write", { file_path: `/home/a/research/${path}` }), "deny", path);
  }
  assert.equal(decide("Edit", { file_path: "/home/a/research/dossiers/MICB/../../methods/banks.md" }), "deny");
});
