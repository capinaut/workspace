import { test } from "node:test";
import assert from "node:assert/strict";
import { decidePermission } from "../src/harness/permission-policy.ts";

const where = { researchFolder: "/home/a/research", dossierId: "MICB", dataProviderServer: "capinaut" };
const decide = (tool: string, input: Record<string, unknown>) => decidePermission({ tool, input }, where).kind;

test("Data Provider tools run without asking", () => {
  assert.equal(decide("mcp__capinaut__get_facts", { issuer_id: "ceewire:iss_1" }), "allow");
  // Another MCP server is not a Data Provider.
  assert.equal(decide("mcp__other__get_facts", {}), "ask");
});

test("writes inside the company's Dossier run without asking", () => {
  assert.equal(decide("Write", { file_path: "/home/a/research/dossiers/MICB/notes/2026-12-08-capital.md" }), "allow");
  assert.equal(decide("Edit", { file_path: "dossiers/MICB/calcs/2026-12-08-capital.md" }), "allow");
  assert.equal(decide("MultiEdit", { file_path: "/home/a/research/dossiers/MICB/proposals/x.md" }), "allow");
});

test("analyst-only files in the Dossier are refused, not asked", () => {
  for (const path of ["thesis.md", "decisions/2026-12-08-buy.md", "history/thesis-v1.md", "field-notes/2026-12-01-call.md"]) {
    const decision = decidePermission({ tool: "Write", input: { file_path: `/home/a/research/dossiers/MICB/${path}` } }, where);
    assert.equal(decision.kind, "deny", path);
  }
});

test("writes outside the Dossier ask", () => {
  assert.equal(decide("Write", { file_path: "/home/a/research/dossiers/OTHER/notes/x.md" }), "ask");
  assert.equal(decide("Write", { file_path: "/home/a/research/methods/banks.md" }), "ask");
  assert.equal(decide("Edit", { file_path: "/home/a/research/dossiers/MICB/../../methods/banks.md" }), "ask");
  assert.equal(decide("Write", { file_path: "/etc/hosts" }), "ask");
});

test("reading the research folder runs without asking, except private Field Notes", () => {
  assert.equal(decide("Read", { file_path: "/home/a/research/methods/banks.md" }), "allow");
  assert.equal(decide("Grep", { pattern: "MICB", path: "/home/a/research/notes" }), "allow");
  assert.equal(decide("Glob", { pattern: "**/*.md" }), "allow");
  assert.equal(decide("Read", { file_path: "/home/a/research/dossiers/MICB/field-notes/private/x.md" }), "deny");
  assert.equal(decide("Read", { file_path: "/home/a/.ssh/id_ed25519" }), "ask");
});

test("shell and web ask; questions go to the analyst", () => {
  assert.equal(decide("Bash", { command: "ls" }), "ask");
  assert.equal(decide("WebFetch", { url: "https://example.com" }), "ask");
  assert.equal(decide("WebSearch", { query: "MICB" }), "ask");
  assert.equal(decide("AskUserQuestion", { questions: [] }), "ask");
});

test("the harness's own bookkeeping runs without asking", () => {
  assert.equal(decide("TodoWrite", { todos: [] }), "allow");
  assert.equal(decide("Task", { prompt: "run a Playbook" }), "allow");
});
