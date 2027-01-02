import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, realpathSync, utimesSync, writeFileSync } from "node:fs";
import { join, relative } from "node:path";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import { ANALYST_NOTES, type DraftEvidence, type SessionKind, sessionName, type SessionView } from "@capinaut/contracts";
import { makeClaudeCode } from "../src/harness/claude-code.ts";
import { makeResearchFiles, type ResearchFiles } from "../src/research-files.ts";
import { makeSessions, type Sessions } from "../src/sessions.ts";
import { openStore, type Store } from "../src/store.ts";
import { draftOfProposal } from "../src/thesis-desk.ts";
import { proposalText } from "./thesis-fixture.ts";
import { tempDir } from "../../gateway/test/temp-dir.ts";

const FAKE = join(import.meta.dirname, "fixtures", "fake-claude.ts");
const temp = (name: string) => tempDir(`capinaut-${name}-`);
const analyst = { deviceId: "dev-1", requestId: "r_0123456789abcdef" };

const capitalNote = [
  "---",
  "kind: note",
  "company: MICB",
  'playbook: "Capital, Leverage & Solvency"',
  "---",
  "CET1 was 18.2%[^s1].",
  "",
  "## Open questions",
  "",
  "- Why did RWA fall?",
  "",
  "## Contradictions",
  "",
  "None found.",
  "",
  "[^s1]: provider=ceewire; doc=doc_1; as_of=2026-11-21; redistribution=allowed; origin=as_filed",
].join("\n");

interface Fixture {
  readonly store: Store;
  readonly sessions: Sessions;
  readonly dataDir: string;
  readonly researchFolder: string;
  readonly log: string;
  readonly files: ResearchFiles;
  readonly reopen: () => Promise<Sessions>;
}

const setUp = async (
  options: { script?: unknown[]; nextScript?: unknown[]; evidence?: ReadonlyArray<DraftEvidence>; resumeScript?: unknown[]; onProposal?: Parameters<typeof makeSessions>[0]["onProposal"]; onMandateDrafted?: Parameters<typeof makeSessions>[0]["onMandateDrafted"]; cap?: number; signedOut?: boolean; gatewayConfig?: object; relativePaths?: boolean } = {},
): Promise<Fixture> => {
  const dataDir = temp("host");
  const researchFolder = temp("research");
  mkdirSync(join(researchFolder, "methods", "playbooks"), { recursive: true });
  writeFileSync(
    join(researchFolder, "methods", "banks-short.md"),
    '---\nkind: method\nname: "Banks short"\nplaybooks:\n  - playbooks/capital.md\n  - playbooks/valuation.md\n---\n',
  );
  writeFileSync(join(researchFolder, "methods", "playbooks", "capital.md"), '---\nkind: playbook\nname: "Capital, Leverage & Solvency"\n---\n');
  writeFileSync(join(researchFolder, "methods", "playbooks", "valuation.md"), '---\nkind: playbook\nname: "Valuation"\n---\n');
  const gatewayConfigPath = join(dataDir, "gateway.json");
  writeFileSync(gatewayConfigPath, JSON.stringify(options.gatewayConfig ?? {}));
  const log = join(dataDir, "claude-argv.jsonl");
  const store = await openStore(dataDir);
  store.createDossier(
    {
      id: "MICB",
      name: "Moldindconbank",
      legalName: "B.C. Moldindconbank S.A.",
      country: "MD",
      lei: "254900PYNM3EF0UBU393",
      issuerIds: ["ceewire:iss_1"],
      listings: [{ listingId: "ceewire:lst_1", mic: "XMOL", ticker: "MICB", isin: "MD14MICB1008" }],
      primaryListingId: "ceewire:lst_1",
      createdAt: "2026-12-08T10:00:00.000Z",
    },
    analyst,
  );
  // What sessions write comes into the store, as the Host wires it.
  let current: Sessions | undefined;
  const files = makeResearchFiles({
    researchFolder,
    store,
    attribute: (dossierId, path, mtime) => current?.authorOf(dossierId, path, mtime) ?? { _tag: "Disk" },
    mayWrite: (sessionId, path) => current?.mayWrite(sessionId, path) ?? true,
    // Long enough that only the before-tool flush writes edits in these tests.
    writeDelayMs: 60_000,
  });
  const open = () =>
    makeSessions({
      dataDir,
      // As given on the Host's command line, relative to where it was started.
      researchFolder: options.relativePaths ? relative(process.cwd(), researchFolder) : researchFolder,
      hostName: "studio-mac",
      store,
      harness: makeClaudeCode({
        command: [process.execPath, FAKE],
        env: {
          ...process.env,
          FAKE_CLAUDE_SCRIPT: JSON.stringify(options.script ?? []),
          ...(options.resumeScript ? { FAKE_CLAUDE_RESUME_SCRIPT: JSON.stringify(options.resumeScript) } : {}),
          ...(options.nextScript ? { FAKE_CLAUDE_NEXT_SCRIPT: JSON.stringify(options.nextScript) } : {}),
          FAKE_CLAUDE_LOG: log,
          ...(options.signedOut ? { FAKE_CLAUDE_SIGNED_OUT: "1" } : {}),
        },
      }),
      gatewayConfigPath: options.relativePaths ? relative(process.cwd(), gatewayConfigPath) : gatewayConfigPath,
      gatewayCommand: ["capinaut-gateway"],
      idleEndMs: 50,
      onFilesWritten: (dossierId) => [dossierId, ANALYST_NOTES].forEach((id) => files.sync(id)),
      beforeTool: (dossierId) => files.flush(dossierId),
      ...(options.onMandateDrafted ? { onMandateDrafted: options.onMandateDrafted } : {}),
      ...(options.onProposal ? { onProposal: options.onProposal } : {}),
      ...(options.evidence ? { evidence: () => options.evidence! } : {}),
      ...(options.cap !== undefined ? { cap: options.cap } : {}),
    }).then((s) => (current = s));
  const sessions = await open();
  return { store, sessions, dataDir, researchFolder, log, files, reopen: open };
};

const start = (sessions: Sessions) =>
  Effect.runPromise(sessions.start({ dossierId: "MICB", methodPath: "methods/banks-short.md", harness: "claude-code" }, analyst)).then(
    (r) => r.sessionId,
  );

const waitFor = async <A>(read: () => A | undefined | false, what: string, ms = 8000): Promise<A> => {
  const until = Date.now() + ms;
  for (;;) {
    const value = read();
    if (value !== undefined && value !== false) return value;
    if (Date.now() > until) throw new Error(`Timed out waiting for ${what}`);
    await new Promise((r) => setTimeout(r, 20));
  }
};

const view = (sessions: Sessions, id: string) => sessions.view(id)!;
const statusIs = (sessions: Sessions, id: string, status: SessionView["status"]) =>
  waitFor(() => view(sessions, id).status === status && view(sessions, id), `status ${status}`);

/** The MCP configuration claude was started with (`--mcp-config`). */
const mcpConfigOf = (run: { argv: string[] }) => JSON.parse(readFileSync(run.argv[run.argv.indexOf("--mcp-config") + 1]!, "utf8"));

test("a session's gateway writes calcs under the Host's research folder, not the gateway configuration's", async (t) => {
  const elsewhere = temp("configured-research");
  const { sessions, researchFolder, log } = await setUp({ gatewayConfig: { research_folder: elsewhere }, script: [{ text: "Nothing to do." }] });
  t.after(() => sessions.close());
  await statusIs(sessions, await start(sessions), "finished");

  const [run] = readFileSync(log, "utf8").trim().split("\n").map((l) => JSON.parse(l)).filter((l) => l.argv.includes("-p"));
  const { args } = mcpConfigOf(run).mcpServers.capinaut;
  assert.equal(args[args.indexOf("--research-folder") + 1], researchFolder);
});

test("a Host given relative paths hands its session's gateway absolute ones, as the gateway runs inside the research folder", async (t) => {
  const { sessions, researchFolder, dataDir, log } = await setUp({ relativePaths: true, script: [{ text: "Nothing to do." }] });
  t.after(() => sessions.close());
  await statusIs(sessions, await start(sessions), "finished");

  const [run] = readFileSync(log, "utf8").trim().split("\n").map((l) => JSON.parse(l)).filter((l) => l.argv.includes("-p"));
  const { args } = mcpConfigOf(run).mcpServers.capinaut;
  assert.equal(args[args.indexOf("--research-folder") + 1], researchFolder);
  assert.equal(args[args.indexOf("--config") + 1], join(dataDir, "gateway.json"));
});

test("a deep dive runs the Method; its tool calls need no one; notes show under Results", async (t) => {
  const { sessions, researchFolder, log } = await setUp({
    script: [
      { usage: 0.41 },
      { text: "Plan: capital first, then valuation." },
      { tool: "mcp__capinaut__get_facts", input: { issuer_id: "ceewire:iss_1", concepts: ["CET1"] }, output: '{"facts":[]}' },
      {
        tool: "Write",
        input: { file_path: "dossiers/MICB/notes/2026-12-08-capital.md" },
        writeFile: { path: "dossiers/MICB/notes/2026-12-08-capital.md", content: capitalNote },
      },
    ],
  });
  t.after(() => sessions.close());
  const id = await start(sessions);
  assert.match(id, /^s_/);
  const done = await statusIs(sessions, id, "finished");

  assert.equal(sessionName(done.kind), "Banks short");
  assert.equal(done.dossierName, "Moldindconbank");
  assert.deepEqual(
    done.playbooks.map((p) => [p.name, p.state, p.citations]),
    [
      ["Capital, Leverage & Solvency", "written", 1],
      ["Valuation", "waiting", 0],
    ],
  );
  assert.equal(done.playbooks[0]?.notePath, "dossiers/MICB/notes/2026-12-08-capital.md");
  assert.deepEqual(done.collected, { notes: 1, calcs: 0, citations: 1, openQuestions: 1, contradictions: 0 });
  assert.deepEqual(done.needs, []);
  assert.deepEqual(
    done.transcript.map((e) => (e._tag === "Tool" ? `${e._tag}:${e.name}:${e.status}` : e._tag)),
    ["Analyst", "Text", "Tool:mcp__capinaut__get_facts:ok", "Tool:Write:ok", "Notice"],
  );
  assert.deepEqual(done.usage, { inputTokens: 115, outputTokens: 20, costUsd: 0.01 });

  // claude ran in the research folder with only the Host's Data Providers.
  const [run] = readFileSync(log, "utf8").trim().split("\n").map((l) => JSON.parse(l)).filter((l) => l.argv.includes("-p"));
  assert.equal(run.cwd, realpathSync(researchFolder)); // macOS's temporary folder is behind a link
  assert.equal(run.argv.includes("--strict-mcp-config"), true);
  assert.deepEqual(Object.keys(mcpConfigOf(run).mcpServers), ["capinaut"]);

  // The usage window claude reported shows in the dialog.
  const options = await Effect.runPromise(sessions.options("MICB"));
  assert.equal(options.harness.state, "ready");
  assert.equal(options.harness.windowUsed, 0.41);
  assert.deepEqual(options.slots, { used: 0, cap: 3, queued: 0 });
  assert.deepEqual(options.methods.map((m) => m.name), ["Banks short"]);
});

test("what a session writes comes into the store as that session's changes", async (t) => {
  const { sessions, store } = await setUp({
    script: [
      {
        tool: "Write",
        input: { file_path: "dossiers/MICB/notes/2026-12-08-capital.md" },
        writeFile: { path: "dossiers/MICB/notes/2026-12-08-capital.md", content: capitalNote },
      },
      { sleep: 100 },
    ],
  });
  t.after(() => sessions.close());
  const id = await start(sessions);
  await waitFor(() => store.fileText("MICB", "notes/2026-12-08-capital.md") !== undefined, "the note in the store");
  assert.equal(store.fileText("MICB", "notes/2026-12-08-capital.md"), capitalNote);
  assert.deepEqual(
    store.fileHistory("MICB", "notes/2026-12-08-capital.md").map((c) => c.author),
    [{ _tag: "Agent", harness: "claude-code", sessionId: id }],
  );
  await statusIs(sessions, id, "finished");
  // Once the session has ended, a change to the file is no longer its.
  assert.equal(sessions.authorOf("MICB", "notes/2026-12-08-capital.md", new Date()), undefined);
});

test("a change is a session's only when it wrote the file: other changes while it runs are changed on disk", async (t) => {
  const { sessions, store, researchFolder, files } = await setUp({
    script: [
      {
        tool: "Write",
        input: { file_path: "dossiers/MICB/notes/2026-12-08-capital.md", content: capitalNote },
        writeFile: { path: "dossiers/MICB/notes/2026-12-08-capital.md", content: capitalNote },
      },
      { sleep: 400 },
    ],
  });
  t.after(() => sessions.close());
  const id = await start(sessions);
  await waitFor(() => store.fileText("MICB", "notes/2026-12-08-capital.md") !== undefined, "the session's note");
  // A text editor saves another note while the session runs.
  mkdirSync(join(researchFolder, "dossiers/MICB/notes"), { recursive: true });
  writeFileSync(join(researchFolder, "dossiers/MICB/notes/2026-12-08-mine.md"), "---\nkind: note\n---\nMine.\n");
  files.sync("MICB");
  assert.deepEqual(store.fileHistory("MICB", "notes/2026-12-08-mine.md").map((c) => c.author), [{ _tag: "Disk" }]);
  assert.deepEqual(
    store.fileHistory("MICB", "notes/2026-12-08-capital.md").map((c) => c.author),
    [{ _tag: "Agent", harness: "claude-code", sessionId: id }],
  );
  // A change to the file the session wrote, timed during its call, is its own; others in the Dossier aren't.
  const during = store.fileHistory("MICB", "notes/2026-12-08-capital.md")[0]!.at;
  assert.deepEqual(sessions.authorOf("MICB", "notes/2026-12-08-capital.md", new Date(during)), { _tag: "Agent", harness: "claude-code", sessionId: id });
  assert.deepEqual(sessions.authorOf("MICB", "notes/2026-12-08-capital.md", new Date(during), capitalNote), { _tag: "Agent", harness: "claude-code", sessionId: id });
  // Timed during the call but without the text the Write puts there: a text editor's save, not the call's.
  assert.equal(sessions.authorOf("MICB", "notes/2026-12-08-capital.md", new Date(during), "An editor's save.\n"), undefined);
  assert.equal(sessions.authorOf("MICB", "notes/2026-12-08-mine.md", new Date()), undefined);
  assert.equal(sessions.authorOf("OTHER", "notes/2026-12-08-capital.md", new Date()), undefined);
  await statusIs(sessions, id, "finished");
});

test("a text editor's save to the file a session just wrote is changed on disk, not the session's", async (t) => {
  const { sessions, store, researchFolder, files } = await setUp({
    script: [
      {
        tool: "Write",
        input: { file_path: "dossiers/MICB/notes/2026-12-08-capital.md" },
        writeFile: { path: "dossiers/MICB/notes/2026-12-08-capital.md", content: capitalNote },
      },
      { sleep: 2500 },
    ],
  });
  t.after(() => sessions.close());
  const id = await start(sessions);
  await waitFor(() => store.fileText("MICB", "notes/2026-12-08-capital.md") !== undefined, "the session's note");
  // Past the clock slack after the Write ended, while the session still runs.
  await new Promise((r) => setTimeout(r, 1300));
  writeFileSync(join(researchFolder, "dossiers/MICB/notes/2026-12-08-capital.md"), `${capitalNote}\nMine.\n`);
  files.sync("MICB");
  assert.deepEqual(
    store.fileHistory("MICB", "notes/2026-12-08-capital.md").map((c) => c.author),
    [{ _tag: "Agent", harness: "claude-code", sessionId: id }, { _tag: "Disk" }],
  );
  await statusIs(sessions, id, "finished");
});

test("an Edit that only deletes is the session's where its old text is gone, not where it's still there", async (t) => {
  const path = "dossiers/MICB/notes/2026-12-08-capital.md";
  const { sessions, store } = await setUp({
    script: [
      { tool: "Write", input: { file_path: path, content: `${capitalNote}Extra line.\n` }, writeFile: { path, content: `${capitalNote}Extra line.\n` } },
      { tool: "Edit", input: { file_path: path, old_string: "Extra line.\n", new_string: "" }, writeFile: { path, content: capitalNote } },
      { sleep: 400 },
    ],
  });
  t.after(() => sessions.close());
  const id = await start(sessions);
  await waitFor(() => store.fileText("MICB", "notes/2026-12-08-capital.md") === capitalNote, "the session's deletion");
  const during = store.fileHistory("MICB", "notes/2026-12-08-capital.md").at(-1)!.at;
  const agent = { _tag: "Agent", harness: "claude-code", sessionId: id };
  assert.deepEqual(sessions.authorOf("MICB", "notes/2026-12-08-capital.md", new Date(during), capitalNote), agent);
  // A text editor's save with the line still there, while the Edit waited: not the Edit's.
  assert.equal(sessions.authorOf("MICB", "notes/2026-12-08-capital.md", new Date(during), `${capitalNote}Extra line.\nMine.\n`), undefined);
  await statusIs(sessions, id, "finished");
});

test("an Edit leaving only markers in place of its old text deletes it: the session's where it's gone", async (t) => {
  const path = "dossiers/MICB/notes/2026-12-08-capital.md";
  const { sessions, store } = await setUp({
    script: [
      { tool: "Write", input: { file_path: path, content: `${capitalNote}Extra line.\n` }, writeFile: { path, content: `${capitalNote}Extra line.\n` } },
      { tool: "Edit", input: { file_path: path, old_string: "Extra line.\n", new_string: "<!-- analyst 2026-12-14 --><!-- /analyst -->" }, writeFile: { path, content: capitalNote } },
      { sleep: 400 },
    ],
  });
  t.after(() => sessions.close());
  const id = await start(sessions);
  await waitFor(() => store.fileText("MICB", "notes/2026-12-08-capital.md") === capitalNote, "the session's deletion");
  const during = store.fileHistory("MICB", "notes/2026-12-08-capital.md").at(-1)!.at;
  assert.deepEqual(sessions.authorOf("MICB", "notes/2026-12-08-capital.md", new Date(during), capitalNote), { _tag: "Agent", harness: "claude-code", sessionId: id });
  assert.equal(sessions.authorOf("MICB", "notes/2026-12-08-capital.md", new Date(during), `${capitalNote}Extra line.\nMine.\n`), undefined);
  await statusIs(sessions, id, "finished");
});

test("an Edit deleting the analyst's marked text is the session's, though the same words are elsewhere in the note", async (t) => {
  const path = "dossiers/MICB/notes/2026-12-08-capital.md";
  const marked = "<!-- analyst 2026-12-14 --> Revenue<!-- /analyst -->";
  const before = `${capitalNote}Net Revenue grew.\nMargins:${marked} thin.\n`;
  const after = `${capitalNote}Net Revenue grew.\nMargins: thin.\n`;
  const { sessions, store } = await setUp({
    script: [
      { tool: "Write", input: { file_path: path, content: before }, writeFile: { path, content: before } },
      { tool: "Edit", input: { file_path: path, old_string: marked, new_string: "" }, writeFile: { path, content: after } },
      { sleep: 400 },
    ],
  });
  t.after(() => sessions.close());
  const id = await start(sessions);
  await waitFor(() => store.fileText("MICB", "notes/2026-12-08-capital.md")?.includes("Margins: thin.") === true, "the session's deletion");
  const during = store.fileHistory("MICB", "notes/2026-12-08-capital.md").at(-1)!.at;
  assert.deepEqual(sessions.authorOf("MICB", "notes/2026-12-08-capital.md", new Date(during), after), { _tag: "Agent", harness: "claude-code", sessionId: id });
  assert.equal(sessions.authorOf("MICB", "notes/2026-12-08-capital.md", new Date(during), `${before}Mine.\n`), undefined);
  await statusIs(sessions, id, "finished");
});

test("a file changed during a Bash call, or just after it, is the session's", async (t) => {
  const { sessions, store } = await setUp({
    script: [
      {
        tool: "Bash",
        input: { command: "cp draft.md dossiers/MICB/notes/2026-12-08-capital.md" },
        writeFile: { path: "dossiers/MICB/notes/2026-12-08-capital.md", content: capitalNote },
      },
      { sleep: 200 },
    ],
  });
  t.after(() => sessions.close());
  const id = await start(sessions);
  await waitFor(() => store.fileText("MICB", "notes/2026-12-08-capital.md") !== undefined, "the note in the store");
  assert.deepEqual(
    store.fileHistory("MICB", "notes/2026-12-08-capital.md").map((c) => c.author),
    [{ _tag: "Agent", harness: "claude-code", sessionId: id }],
  );
  // Within the window after the call, any file in the Dossier; long after it, none.
  const agent = { _tag: "Agent", harness: "claude-code", sessionId: id };
  assert.deepEqual(sessions.authorOf("MICB", "notes/other.md", new Date()), agent);
  assert.equal(sessions.authorOf("MICB", "notes/other.md", new Date(Date.now() + 60_000)), undefined);
  await statusIs(sessions, id, "finished");
});

test("a rerun that keeps an earlier note shows that Playbook as kept, not waiting", async (t) => {
  const { sessions, researchFolder } = await setUp({ script: [{ text: "The data hasn't changed, so I kept the existing note." }] });
  t.after(() => sessions.close());
  const earlier = join(researchFolder, "dossiers/MICB/notes/2026-12-01-capital.md");
  mkdirSync(join(researchFolder, "dossiers/MICB/notes"), { recursive: true });
  writeFileSync(earlier, capitalNote);
  const then = new Date(Date.now() - 3600_000);
  utimesSync(earlier, then, then);

  const id = await start(sessions);
  const done = await statusIs(sessions, id, "finished");
  assert.deepEqual(
    done.playbooks.map((p) => [p.name, p.state, p.citations]),
    [
      ["Capital, Leverage & Solvency", "kept", 1],
      ["Valuation", "waiting", 0],
    ],
  );
  assert.equal(done.playbooksDone, 1);
  assert.equal(done.collected.notes, 1);
});

test("shell and web run without asking; nothing shows as Needs you", async (t) => {
  const { sessions } = await setUp({
    script: [
      { tool: "Bash", input: { command: "jq '.filings[]' tool-results/list_filings.txt" }, output: "doc_1" },
      { tool: "WebFetch", input: { url: "https://example.com" }, output: "<html>" },
    ],
  });
  t.after(() => sessions.close());
  const id = await start(sessions);
  const done = await statusIs(sessions, id, "finished");
  assert.deepEqual(done.needs, []);
  assert.deepEqual(
    done.transcript.filter((e) => e._tag === "Tool").map((e) => e._tag === "Tool" && [e.summary, e.status]),
    [
      ["Shell: jq '.filings[]' tool-results/list_filings.txt", "ok"],
      ["Fetch https://example.com", "ok"],
    ],
  );
});

test("a question shows as Needs you and the analyst's answer goes back to the harness", async (t) => {
  const { sessions } = await setUp({
    script: [{ question: { question: "Which share count?", header: "Shares", options: [{ label: "Basic" }, { label: "Diluted" }] } }],
  });
  t.after(() => sessions.close());
  const id = await start(sessions);
  const need = await waitFor(() => view(sessions, id).needs[0], "the question");
  assert.equal(need._tag, "Question");
  assert.equal(need.playbook, "Capital, Leverage & Solvency");
  assert.equal(sessions.list().sessions[0]?.needsYou, 1);
  assert.deepEqual(need._tag === "Question" && need.questions[0]?.options.map((o) => o.label), ["Basic", "Diluted"]);
  await Effect.runPromise(sessions.answer(id, need.id, { _tag: "Answers", answers: { "Which share count?": "Diluted" } }, analyst));
  const done = await statusIs(sessions, id, "finished");
  assert.equal(done.transcript.some((e) => e._tag === "Text" && e.text === "Answer: Diluted"), true);
  assert.equal(sessions.list().sessions[0]?.needsYou, 0);
  // An answered card can't be answered twice.
  const again = await Effect.runPromiseExit(sessions.answer(id, need.id, { _tag: "Answers", answers: { "Which share count?": "Basic" } }, analyst));
  assert.equal(Exit.isFailure(again), true);
  assert.equal(done.transcript.some((e) => e._tag === "Analyst" && e.text === "Answered: Which share count? → Diluted"), true);
});

test("a run waits for background subagents before it ends", async (t) => {
  const { sessions } = await setUp({
    script: [
      { text: "Starting the four Playbooks as background subagents." },
      { background: { after: 300, tool: "mcp__capinaut__get_facts", input: { issuer_id: "ceewire:iss_1" } } },
    ],
  });
  t.after(() => sessions.close());
  const id = await start(sessions);
  const done = await statusIs(sessions, id, "finished");
  const subagentCall = done.transcript.find((e) => e._tag === "Tool" && e.name === "mcp__capinaut__get_facts");
  assert.equal(subagentCall?._tag === "Tool" && subagentCall.status, "ok");
  assert.equal(done.transcript.some((e) => e._tag === "Text" && e.text === "The subagent finished: ok."), true);
});

test("a card with two questions sends both answers together", async (t) => {
  const { sessions } = await setUp({
    script: [
      {
        questions: [
          { question: "Which share count?", options: [{ label: "Basic" }, { label: "Diluted" }] },
          { question: "Which peers?", options: [{ label: "OTP" }, { label: "PKO" }], multiSelect: true },
        ],
      },
    ],
  });
  t.after(() => sessions.close());
  const id = await start(sessions);
  const need = await waitFor(() => view(sessions, id).needs[0], "the questions");
  assert.equal(need._tag === "Question" && need.questions.length, 2);
  assert.equal(need._tag === "Question" && need.questions[1]?.multiSelect, true);
  await Effect.runPromise(
    sessions.answer(id, need.id, { _tag: "Answers", answers: { "Which share count?": "Diluted", "Which peers?": "OTP, PKO" } }, analyst),
  );
  const done = await statusIs(sessions, id, "finished");
  assert.equal(done.transcript.some((e) => e._tag === "Text" && e.text === "Answer: Diluted, OTP, PKO"), true);
});

test("analyst-only files are refused without asking anyone", async (t) => {
  const { sessions, researchFolder } = await setUp({
    script: [
      {
        tool: "Write",
        input: { file_path: "dossiers/MICB/thesis.md" },
        writeFile: { path: "dossiers/MICB/thesis.md", content: "verdict: buy" },
      },
    ],
  });
  t.after(() => sessions.close());
  const id = await start(sessions);
  const done = await statusIs(sessions, id, "finished");
  assert.equal(existsSync(join(researchFolder, "dossiers/MICB/thesis.md")), false);
  assert.equal(done.transcript.some((e) => e._tag === "Tool" && e.status === "denied"), true);
});

test("a session reads the analyst's notes but never writes them, with a file tool or from the shell", async (t) => {
  const mine = "notes/idea.md";
  const { sessions, researchFolder } = await setUp({
    script: [
      { tool: "Read", input: { file_path: mine }, output: "Mine." },
      { tool: "Write", input: { file_path: mine }, writeFile: { path: mine, content: "Not mine." } },
      { tool: "Bash", input: { command: `echo "Not mine." > ${mine}` }, writeFile: { path: mine, content: "Not mine." } },
      { tool: "Bash", input: { command: `rm ${mine}` }, writeFile: { path: mine, content: "" }, noAskPermission: true },
    ],
  });
  t.after(() => sessions.close());
  mkdirSync(join(researchFolder, "notes"), { recursive: true });
  writeFileSync(join(researchFolder, mine), "Mine.");
  const id = await start(sessions);
  const done = await statusIs(sessions, id, "finished");
  assert.deepEqual(done.transcript.flatMap((e) => (e._tag === "Tool" ? [[e.name, e.status]] : [])), [["Read", "ok"], ["Write", "denied"], ["Bash", "denied"], ["Bash", "denied"]]);
  assert.equal(readFileSync(join(researchFolder, mine), "utf8"), "Mine.");
});

test("a script's change to another Dossier's Field Note is the session's, so the Host can undo it; to that Dossier's other notes it isn't", async (t) => {
  const { sessions } = await setUp({ script: [{ tool: "Bash", input: { command: "python3 -c pass" }, run: true }, { sleep: 1000 }] });
  t.after(() => sessions.close());
  const id = await start(sessions);
  await waitFor(() => view(sessions, id).transcript.some((e) => e._tag === "Tool" && e.status !== "running"), "the script to end");
  const now = new Date();
  assert.deepEqual(sessions.authorOf("OTP", "field-notes/2026-12-21-call.md", now), { _tag: "Agent", harness: "claude-code", sessionId: id });
  assert.equal(sessions.authorOf("OTP", "notes/2026-12-08-capital.md", now), undefined);
  await statusIs(sessions, id, "finished");
});

test("a message to a finished session continues it in the same harness session", async (t) => {
  const { sessions, log } = await setUp({ script: [{ text: "All done." }] });
  t.after(() => sessions.close());
  const id = await start(sessions);
  await statusIs(sessions, id, "finished");
  await Effect.runPromise(sessions.message(id, "And the dividend policy?", analyst));
  await waitFor(() => view(sessions, id).transcript.some((e) => e._tag === "Text" && e.text === "Heard: And the dividend policy?"), "the reply");
  await statusIs(sessions, id, "finished");

  const runs = readFileSync(log, "utf8").trim().split("\n").map((l) => JSON.parse(l)).filter((l) => l.argv.includes("-p"));
  assert.equal(runs.length, 2);
  const harnessSessionId = runs[1].argv[runs[1].argv.indexOf("--resume") + 1];
  assert.equal(typeof harnessSessionId, "string");
  assert.equal(runs[0].argv.includes("--resume"), false);
});

test("Stop ends a running session and frees its slot", async (t) => {
  const { sessions } = await setUp({ script: [{ wait: "interrupt" }] });
  t.after(() => sessions.close());
  const id = await start(sessions);
  await waitFor(() => view(sessions, id).transcript.some((e) => e._tag === "Text"), "the session to start working");
  assert.equal(sessions.list().slots.used, 1);
  await Effect.runPromise(sessions.stop(id, analyst));
  assert.equal(view(sessions, id).status, "stopped");
  await waitFor(() => sessions.list().slots.used === 0, "the slot to free");
  assert.equal(view(sessions, id).status, "stopped");
});

test("beyond the cap a session queues, and starts when a slot frees", async (t) => {
  const { sessions } = await setUp({ script: [{ wait: "interrupt" }], cap: 2 });
  t.after(() => sessions.close());
  const a = await start(sessions);
  const b = await start(sessions);
  const c = await start(sessions);
  assert.deepEqual([a, b, c].map((id) => view(sessions, id).status), ["running", "running", "queued"]);
  assert.deepEqual(sessions.list().slots, { used: 2, cap: 2, queued: 1 });
  await Effect.runPromise(sessions.stop(a, analyst));
  await statusIs(sessions, c, "running");
  // Stopping a queued session just takes it off the queue.
  await Effect.runPromise(sessions.stop(b, analyst));
  await Effect.runPromise(sessions.stop(c, analyst));
});

test("a usage limit stops the session with its reset time; nothing resumes until the analyst says so", async (t) => {
  const resetsAt = Math.ceil(Date.now() / 1000) + 2;
  const { sessions, log } = await setUp({ script: [{ limit: { resetsAt } }], resumeScript: [{ text: "Picking up where I stopped." }], cap: 1 });
  t.after(() => sessions.close());
  const a = await start(sessions);
  const b = await start(sessions);
  const limited = await statusIs(sessions, a, "limit");
  assert.equal(limited.resetsAt, new Date(resetsAt * 1000).toISOString());
  assert.equal(sessions.list().queuePaused, true);
  // The slot is free, but the queue waits for the analyst.
  await new Promise((r) => setTimeout(r, 200));
  assert.equal(view(sessions, b).status, "queued");

  const options = await Effect.runPromise(sessions.options("MICB"));
  assert.equal(options.harness.state, "limit");
  // A new session can't start before the reset.
  assert.equal(
    Exit.isFailure(await Effect.runPromiseExit(sessions.start({ dossierId: "MICB", methodPath: "methods/banks-short.md", harness: "claude-code" }, analyst))),
    true,
  );

  await Effect.runPromise(sessions.resume(a, "reset", analyst));
  assert.equal(view(sessions, a).resumeAt, limited.resetsAt);
  await waitFor(() => view(sessions, a).transcript.some((e) => e._tag === "Text" && e.text === "Picking up where I stopped."), "the resumed run");
  await statusIs(sessions, a, "finished");
  // Resuming unpauses the queue.
  await waitFor(() => view(sessions, b).status !== "queued", "the queued session to start");
  const runs = readFileSync(log, "utf8").trim().split("\n").map((l) => JSON.parse(l)).filter((l) => l.argv.includes("-p"));
  assert.equal(runs.filter((r) => r.argv.includes("--resume")).length >= 1, true);
});

test("Resume now runs again before the reset time, for an analyst whose limit was lifted early", async (t) => {
  const resetsAt = Math.ceil(Date.now() / 1000) + 3600;
  const { sessions } = await setUp({ script: [{ limit: { resetsAt } }], resumeScript: [{ text: "Picking up where I stopped." }] });
  t.after(() => sessions.close());
  const id = await start(sessions);
  await statusIs(sessions, id, "limit");
  await Effect.runPromise(sessions.resume(id, "now", analyst));
  await waitFor(() => view(sessions, id).transcript.some((e) => e._tag === "Text" && e.text === "Picking up where I stopped."), "the resumed run");
  await statusIs(sessions, id, "finished");
  assert.equal((await Effect.runPromise(sessions.options("MICB"))).harness.state, "ready");
});

test("Resume now while the limit is still on stops at the limit again", async (t) => {
  const resetsAt = Math.ceil(Date.now() / 1000) + 3600;
  const { sessions } = await setUp({ script: [{ limit: { resetsAt } }], resumeScript: [{ limit: { resetsAt } }] });
  t.after(() => sessions.close());
  const id = await start(sessions);
  await statusIs(sessions, id, "limit");
  await Effect.runPromise(sessions.resume(id, "now", analyst));
  await waitFor(() => view(sessions, id).transcript.some((e) => e._tag === "Analyst" && e.text === "Resumed"), "the resume");
  const again = await statusIs(sessions, id, "limit");
  assert.equal(again.resetsAt, new Date(resetsAt * 1000).toISOString());
  assert.equal((await Effect.runPromise(sessions.options("MICB"))).harness.state, "limit");
});

test("sessions survive a Host restart; one that was running shows as stopped, ready to resume", async () => {
  const { sessions, reopen } = await setUp({ script: [{ text: "Starting." }, { wait: "interrupt" }] });
  const id = await start(sessions);
  await waitFor(() => view(sessions, id).transcript.some((e) => e._tag === "Text"), "the session to start working");
  await sessions.close();

  const again = await reopen();
  try {
    const restored = view(again, id);
    assert.equal(restored.status, "stopped");
    assert.match(restored.statusDetail ?? "", /Host stopped/);
    assert.equal(restored.transcript.some((e) => e._tag === "Text" && e.text === "Starting."), true);
    assert.deepEqual(again.list().sessions.map((s) => s.id), [id]);
  } finally {
    await again.close();
  }
});

test("a session needs a known Method and a harness that is signed in", async (t) => {
  const { sessions } = await setUp({ signedOut: true });
  t.after(() => sessions.close());
  const notSignedIn = await Effect.runPromiseExit(
    sessions.start({ dossierId: "MICB", methodPath: "methods/banks-short.md", harness: "claude-code" }, analyst),
  );
  assert.equal(Exit.isFailure(notSignedIn) && JSON.stringify(notSignedIn.cause).includes("HarnessNotReady"), true);
  const unknown = await Effect.runPromiseExit(
    sessions.start({ dossierId: "MICB", methodPath: "methods/nope.md", harness: "claude-code" }, analyst),
  );
  assert.equal(Exit.isFailure(unknown) && JSON.stringify(unknown.cause).includes("MethodNotFound"), true);
  const noDossier = await Effect.runPromiseExit(sessions.options("NOPE"));
  assert.equal(Exit.isFailure(noDossier), true);
});

test("the analyst's edit not written yet is on disk before the session's next tool call", async (t) => {
  const { sessions, store, files, researchFolder } = await setUp({ script: [{ tool: "Bash", input: { command: "cat dossiers/MICB/notes/2026-12-08-capital.md" }, output: "" }] });
  t.after(() => sessions.close());
  const path = "notes/2026-12-08-capital.md", full = join(researchFolder, "dossiers", "MICB", path);
  mkdirSync(join(researchFolder, "dossiers", "MICB", "notes"), { recursive: true });
  writeFileSync(full, capitalNote);
  files.sync();
  const at = capitalNote.indexOf("None found.") + "None found.".length;
  store.editFile("MICB", path, store.fileHeads("MICB", path)!, [{ from: at, to: at, insert: " Checked the call notes." }], { _tag: "Analyst" });
  files.edited("MICB", path);
  await statusIs(sessions, await start(sessions), "finished");
  assert.match(readFileSync(full, "utf8"), /None found\.<!-- analyst [\d-]+ --> Checked the call notes\./);
});

test("a tool call doesn't run while the analyst's edit can't be written to disk", async (t) => {
  const { sessions, store, files, researchFolder } = await setUp({ script: [{ tool: "Bash", input: { command: "cat dossiers/MICB/notes/2026-12-08-capital.md" }, output: "" }] });
  t.after(() => sessions.close());
  const path = "notes/2026-12-08-capital.md", full = join(researchFolder, "dossiers", "MICB", path);
  mkdirSync(join(researchFolder, "dossiers", "MICB", "notes"), { recursive: true });
  writeFileSync(full, capitalNote);
  files.sync();
  mkdirSync(`${full}.capinaut-write`); // writing the note now fails
  const at = capitalNote.indexOf("None found.") + "None found.".length;
  store.editFile("MICB", path, store.fileHeads("MICB", path)!, [{ from: at, to: at, insert: " Checked the call notes." }], { _tag: "Analyst" });
  files.edited("MICB", path);
  const done = await statusIs(sessions, await start(sessions), "finished");
  const bash = done.transcript.find((e) => e._tag === "Tool" && e.name === "Bash");
  assert.equal(bash?._tag === "Tool" && bash.status, "error");
  assert.equal(readFileSync(full, "utf8"), capitalNote);
});

test("a session's write still running when another call writes the analyst's edits first is the session's, and keeps their text", async (t) => {
  const path = "notes/2026-12-08-capital.md";
  const { sessions, store, files, researchFolder } = await setUp({
    script: [
      // A subagent's call comes while the main agent's Write is still running.
      { background: { after: 300, tool: "Bash", input: { command: "ls" } } },
      { tool: "Write", input: { file_path: `dossiers/MICB/${path}` }, writeFile: { path: `dossiers/MICB/${path}`, content: capitalNote }, hold: 1000 },
    ],
  });
  t.after(() => sessions.close());
  const full = join(researchFolder, "dossiers", "MICB", path);
  mkdirSync(join(researchFolder, "dossiers", "MICB", "notes"), { recursive: true });
  writeFileSync(full, capitalNote);
  files.sync();
  // On disk, so the session read it, and its Write drops it.
  const at = capitalNote.indexOf("None found.") + "None found.".length;
  store.editFile("MICB", path, store.fileHeads("MICB", path)!, [{ from: at, to: at, insert: " Checked the call notes." }], { _tag: "Analyst" });
  files.edited("MICB", path);
  files.flush("MICB");
  const id = await start(sessions);
  // Another edit of theirs while the Write runs, waiting to be written when the subagent's call comes.
  await waitFor(() => readFileSync(full, "utf8") === capitalNote, "the session's write");
  const text = store.fileText("MICB", path)!;
  store.editFile("MICB", path, store.fileHeads("MICB", path)!, [{ from: text.length, to: text.length, insert: "Mine.\n" }], { _tag: "Analyst" });
  files.edited("MICB", path);
  await statusIs(sessions, id, "finished");
  assert.match(store.fileText("MICB", path)!, /None found\. Checked the call notes\./);
  assert.match(store.fileText("MICB", path)!, /Mine\.\n$/);
});

test("session usage includes subagent modelUsage and never double-counts across background wakeups or resumes", async (t) => {
  const { sessions } = await setUp({
    script: [
      {
        report: {
          totalCostUsd: 1.5,
          modelUsage: {
            "claude-opus-5-5": { inputTokens: 100, cacheCreationInputTokens: 20_000, cacheReadInputTokens: 100_000, outputTokens: 5_000, costUSD: 1.5 },
          },
        },
      },
      {
        background: {
          after: 50,
          tool: "Read",
          input: { file_path: "dossiers/MICB/dossier.md" },
          report: {
            totalCostUsd: 8.75,
            modelUsage: {
              "claude-opus-5-5": { inputTokens: 250, cacheCreationInputTokens: 80_000, cacheReadInputTokens: 2_000_000, outputTokens: 45_000, costUSD: 8.5 },
              "claude-haiku-5-5": { inputTokens: 50, cacheCreationInputTokens: 5_000, cacheReadInputTokens: 50_000, outputTokens: 1_200, costUSD: 0.25 },
            },
          },
        },
      },
    ],
    resumeScript: [
      {
        report: {
          totalCostUsd: 9.25,
          modelUsage: {
            "claude-opus-5-5": { inputTokens: 300, cacheCreationInputTokens: 85_000, cacheReadInputTokens: 2_200_000, outputTokens: 48_000, costUSD: 9.0 },
            "claude-haiku-5-5": { inputTokens: 50, cacheCreationInputTokens: 5_000, cacheReadInputTokens: 50_000, outputTokens: 1_200, costUSD: 0.25 },
          },
        },
      },
      { text: "Continued." },
    ],
  });
  t.after(() => sessions.close());
  const id = await start(sessions);
  const first = await statusIs(sessions, id, "finished");
  // Exact cumulative totals after main + background subagent wakeup (not 1.5 + 8.75).
  assert.deepEqual(first.usage, {
    inputTokens: 2_135_300,
    outputTokens: 46_200,
    costUsd: 8.75,
  });

  // Resuming the same session in a new process carries cumulative totals without double-counting.
  await Effect.runPromise(sessions.message(id, "Double check the table.", analyst));
  const second = await waitFor(
    () => {
      const v = sessions.view(id);
      return v?.status === "finished" && v.transcript.some((e) => e._tag === "Text" && e.text === "Continued.") ? v : undefined;
    },
    "resumed turn finished",
  );
  assert.deepEqual(second.usage, {
    inputTokens: 2_340_350,
    outputTokens: 49_200,
    costUsd: 9.25,
  });
});

test("forked subagents are blocked in PreToolUse even when claude never sends can_use_tool", async (t) => {
  const { sessions } = await setUp({
    script: [
      { tool: "Agent", input: { description: "Valuation", subagent_type: "fork", prompt: "run" }, noAskPermission: true },
      { tool: "Agent", input: { description: "Indebtedness", subagent_type: " Fork ", prompt: "run" }, noAskPermission: true },
      { tool: "Agent", input: { description: "Business Model", subagent_type: "general-purpose", prompt: "run" }, noAskPermission: true },
    ],
  });
  t.after(() => sessions.close());
  const done = await statusIs(sessions, await start(sessions), "finished");
  const agents = done.transcript.filter((e) => e._tag === "Tool" && e.name === "Agent");
  assert.equal(agents.length, 3);
  assert.equal(agents[0]!._tag === "Tool" && agents[0]!.status, "denied");
  assert.equal(agents[1]!._tag === "Tool" && agents[1]!.status, "denied");
  assert.equal(agents[2]!._tag === "Tool" && agents[2]!.status, "ok");
});

test("a zero-cost or empty-usage error turn never regresses recorded session usage", async (t) => {
  const { sessions } = await setUp({
    script: [
      {
        report: {
          totalCostUsd: 4.5,
          modelUsage: {
            "claude-opus-5-5": { inputTokens: 100, cacheCreationInputTokens: 10_000, cacheReadInputTokens: 50_000, outputTokens: 2_000, costUSD: 4.5 },
          },
        },
      },
      { text: "First turn." },
    ],
    resumeScript: [{ report: { totalCostUsd: 0, modelUsage: {} } }, { text: "Empty report." }],
  });
  t.after(() => sessions.close());
  const id = await start(sessions);
  const first = await statusIs(sessions, id, "finished");
  assert.deepEqual(first.usage, { inputTokens: 60_100, outputTokens: 2_000, costUsd: 4.5 });

  await Effect.runPromise(sessions.message(id, "Follow up", analyst));
  const second = await waitFor(
    () => {
      const v = sessions.view(id);
      return v?.status === "finished" && v.transcript.some((e) => e._tag === "Text" && e.text === "Empty report.") ? v : undefined;
    },
    "second turn finished",
  );
  assert.equal(second.usage.costUsd, 4.5);
  assert.ok(second.usage.inputTokens >= 60_100);
  assert.ok(second.usage.outputTokens >= 2_000);
});

test("with two sessions, a change in the analyst's notes is the one's whose call is running, not one's that just ended", async (t) => {
  const { sessions } = await setUp({ script: [{ tool: "Bash", input: { command: "ls" } }, { sleep: 8000 }], cap: 2 });
  t.after(() => sessions.close());
  const first = await start(sessions);
  const ended = await waitFor(() => sessions.authorOf(ANALYST_NOTES, "notes/idea.md", new Date()), "the first call");
  assert.equal(ended._tag === "Agent" && ended.sessionId, first);
  await new Promise((r) => setTimeout(r, 300));
  const second = await start(sessions);
  await waitFor(() => {
    const author = sessions.authorOf(ANALYST_NOTES, "notes/idea.md", new Date());
    return author?._tag === "Agent" && author.sessionId === second;
    // Within the 5 s in which the first one's call still counts.
  }, "the second session's change", 4000);
});

test("what's found as a session's call ends is that session's, though another's call is still running", async (t) => {
  // The first session to get here waits; the next one writes.
  const command = "if mkdir taken 2>/dev/null; then sleep 6; else python3 -c \"open('notes/idea.md','w').write('x')\"; fi";
  const { sessions, store, researchFolder } = await setUp({ script: [{ tool: "Bash", input: { command }, run: true }, { sleep: 8000 }], cap: 2 });
  t.after(() => sessions.close());
  mkdirSync(join(researchFolder, "notes"));
  await start(sessions);
  await waitFor(() => existsSync(join(researchFolder, "taken")), "the first call");
  const second = await start(sessions);
  await waitFor(() => store.fileText(ANALYST_NOTES, "notes/idea.md") !== undefined, "the note", 4000);
  assert.deepEqual(store.fileHistory(ANALYST_NOTES, "notes/idea.md").map((c) => c.author), [{ _tag: "Agent", harness: "claude-code", sessionId: second }]);
});

test("a file changed by another tool that runs shell commands is the session's, as with Bash", async (t) => {
  const command = "python3 -c \"open('notes/idea.md','w').write('x')\"";
  const { sessions, store, researchFolder } = await setUp({ script: [{ tool: "Monitor", input: { description: "the build", command }, run: true }, { sleep: 500 }] });
  t.after(() => sessions.close());
  mkdirSync(join(researchFolder, "notes"));
  const id = await start(sessions);
  const done = await statusIs(sessions, id, "finished");
  assert.deepEqual(done.transcript.flatMap((e) => (e._tag === "Tool" ? [e.summary] : [])), [`Shell: ${command}`]);
  assert.deepEqual(store.fileHistory(ANALYST_NOTES, "notes/idea.md").map((c) => c.author), [{ _tag: "Agent", harness: "claude-code", sessionId: id }]);
});

// ---- Side questions --------------------------------------------------------------

const capitalCalcs = [
  "## Inputs",
  "",
  "| id | input | value | unit | period | source |",
  "|---|---|---|---|---|---|",
  "| i1 | CET1 capital | 1820 | MDL m | FY2025 | [^s1] |",
  "| i2 | Risk-weighted assets | 10000 | MDL m | FY2025 | [^s1] |",
  "",
  "## Calculations",
  "",
  "| id | what | formula | result | unit | exact |",
  "|---|---|---|---|---|---|",
  "| c1 | CET1 ratio | i1 / i2 | 18.2 | % | 18.2 |",
].join("\n");

const citedNote = capitalNote.replace("CET1 was 18.2%[^s1].", "CET1 was 18.2%[^s1], well above peers[^c1].") + "\n[^c1]: calc=calcs/2026-12-08-capital.md#c1\n";

const sideContext = {
  note: { dossierId: "MICB", path: "notes/2026-12-08-capital.md", kind: "evidence" as const, title: "Capital, Leverage & Solvency", version: ["abc123"] },
  heading: "Capital",
  selection: { text: "well above peers", from: 120, to: 136 },
  paragraph: "CET1 was 18.2%, well above peers.",
  cites: ["c1", "s1"],
};

const ask = (sessions: Sessions, question = "What supports this?", context: unknown = sideContext) =>
  Effect.runPromise(sessions.askSideQuestion({ dossierId: "MICB", question, context: context as typeof sideContext }, analyst)).then((r) => r.sessionId);

const withCitedNote = (fixture: Fixture) => {
  const dossier = join(fixture.researchFolder, "dossiers", "MICB");
  mkdirSync(join(dossier, "notes"), { recursive: true });
  mkdirSync(join(dossier, "calcs"), { recursive: true });
  writeFileSync(join(dossier, "notes", "2026-12-08-capital.md"), citedNote);
  writeFileSync(join(dossier, "calcs", "2026-12-08-capital.md"), capitalCalcs);
  fixture.files.sync();
  return dossier;
};

test("a Side question starts from a question and its context, reads, and is refused every write", async (t) => {
  const fixture = await setUp({
    script: [
      { echoPrompt: true },
      { tool: "mcp__capinaut__read_document", input: { document_id: "doc_1" }, output: "CET1 18.2%" },
      { tool: "Read", input: { file_path: "dossiers/MICB/notes/2026-12-08-capital.md" }, output: "CET1 was 18.2%" },
      {
        tool: "Write",
        input: { file_path: "dossiers/MICB/notes/2026-12-27-answer.md", content: "Peers are lower." },
        writeFile: { path: "dossiers/MICB/notes/2026-12-27-answer.md", content: "Peers are lower." },
      },
      { tool: "Bash", input: { command: "echo x > /tmp/side.txt" }, output: "" },
      { text: "The 2025 annual report, p. 12, puts peers at 14%." },
    ],
  });
  const { sessions, log } = fixture;
  t.after(() => sessions.close());
  const dossier = withCitedNote(fixture);
  writeFileSync(join(dossier, "thesis.md"), '---\nkind: thesis\nstatus: signed\nmandate: "Quality value"\nverdict: buy\n---\nLong prose the session reads on demand.\n');
  const id = await ask(sessions);
  const done = await statusIs(sessions, id, "finished");

  // It answers from the documents and the Dossier's notes; nothing it tried to write was written.
  assert.deepEqual(done.transcript.flatMap((e) => (e._tag === "Tool" ? [[e.name, e.status]] : [])), [
    ["mcp__capinaut__read_document", "ok"],
    ["Read", "ok"],
    ["Write", "denied"],
    ["Bash", "denied"],
  ]);
  assert.equal(existsSync(join(dossier, "notes", "2026-12-27-answer.md")), false);
  assert.equal(done.transcript[0]?._tag === "Analyst" && done.transcript[0].text, "What supports this?");

  // It starts primed: the question, the selection and where it came from, the company, and what the selection cites, resolved.
  const prompt = done.transcript.find((e) => e._tag === "Text")!;
  assert.equal(prompt._tag, "Text");
  const text = prompt._tag === "Text" ? prompt.text : "";
  for (const expected of [
    "What supports this?",
    "well above peers",
    "CET1 was 18.2%, well above peers.",
    "dossiers/MICB/notes/2026-12-08-capital.md",
    "Capital, Leverage & Solvency",
    "Moldindconbank",
    "ceewire:iss_1",
    "provider=ceewire; doc=doc_1",
    "| c1 | CET1 ratio | i1 / i2 | 18.2 | % | 18.2 |",
    "| i1 | CET1 capital | 1820 | MDL m | FY2025 | [^s1] |",
    "read-only",
    'mandate: "Quality value"',
  ])
    assert.equal(text.includes(expected), true, expected);
  assert.equal(text.includes("Long prose"), false);

  // It runs on the Host's harness, with only the Host's Data Providers.
  const [run] = readFileSync(log, "utf8").trim().split("\n").map((l) => JSON.parse(l)).filter((l) => l.argv.includes("-p"));
  assert.equal(run.argv.includes("--strict-mcp-config"), true);

  // The session list shows it as a Side question, its context kept to link back to the passage.
  const listed = sessions.list().sessions.find((s) => s.id === id)!;
  assert.equal(listed.harness, "claude-code");
  assert.equal(sessionName(listed.kind), "Side question");
  assert.deepEqual(listed.kind, { _tag: "SideQuestion", question: "What supports this?", context: sideContext });
  assert.equal(listed.playbooksTotal, 0);
  assert.deepEqual(done.playbooks, []);
});

test("a Side question starts with the company's Issuer details, its live Thesis and that Thesis's Mandate; an unsigned Thesis isn't live", async (t) => {
  const fixture = await setUp({ script: [{ echoPrompt: true }] });
  t.after(() => fixture.sessions.close());
  const dossier = withCitedNote(fixture);
  mkdirSync(join(fixture.researchFolder, "mandates"), { recursive: true });
  writeFileSync(
    join(fixture.researchFolder, "mandates", "quality-value.md"),
    '---\nkind: mandate\nname: "Banks: Long-Term Quality Value"\n---\n\n# Banks: Long-Term Quality Value\n\nAvoid any bank with CET1 below 8.5%.\n',
  );
  const promptOf = async (thesis?: string) => {
    const { sessionId: id } = await Effect.runPromise(fixture.sessions.askSideQuestion({ dossierId: "MICB", question: "What supports this?", context: sideContext, ...(thesis ? { thesis } : {}) }, analyst));
    const done = await statusIs(fixture.sessions, id, "finished");
    const echoed = done.transcript.find((e) => e._tag === "Text");
    return echoed?._tag === "Text" ? echoed.text : "";
  };

  writeFileSync(join(dossier, "thesis.md"), "---\nkind: thesis\nstatus: proposed\nmandate: mandates/quality-value.md\nverdict: sell\n---\n");
  const unsigned = await promptOf();
  for (const expected of ["Moldindconbank", "B.C. Moldindconbank S.A.", "MD", "254900PYNM3EF0UBU393", "ceewire:iss_1", "MICB", "XMOL", "MD14MICB1008"])
    assert.equal(unsigned.includes(expected), true, expected);
  assert.equal(unsigned.includes("verdict: sell"), false, "a Thesis not signed isn't live");
  assert.equal(unsigned.includes("CET1 below 8.5%"), false);
  assert.match(unsigned, /no live Thesis/);

  writeFileSync(join(dossier, "thesis.md"), "---\nkind: thesis\nstatus: signed\nmandate: mandates/quality-value.md\nverdict: buy\n---\n");
  const signed = await promptOf();
  for (const expected of ["verdict: buy", "mandates/quality-value.md", "Banks: Long-Term Quality Value", "Avoid any bank with CET1 below 8.5%."])
    assert.equal(signed.includes(expected), true, expected);

  // A Mandate named, not given as its file: found by its name.
  writeFileSync(join(dossier, "thesis.md"), '---\nkind: thesis\nstatus: signed\nmandate: "Banks: Long-Term Quality Value"\nverdict: buy\n---\n');
  assert.equal((await promptOf()).includes("Avoid any bank with CET1 below 8.5%."), true, "the Mandate by its name");

  // The Thesis of the Mandate the analyst has picked, when it isn't the first.
  writeFileSync(join(dossier, "thesis-growth.md"), "---\nkind: thesis\nstatus: signed\nmandate: mandates/growth.md\nverdict: avoid\n---\n");
  const picked = await promptOf("thesis-growth.md");
  assert.deepEqual([picked.includes("thesis-growth.md, signed"), picked.includes("verdict: avoid"), picked.includes("verdict: buy")], [true, true, false]);
  assert.ok((await promptOf("../../secret.md")).includes("verdict: buy"));
});

test("a Side question keeps its context across a Host restart, and a message continues it read-only", async (t) => {
  const fixture = await setUp({
    script: [{ text: "Looking." }],
    resumeScript: [{ tool: "Edit", input: { file_path: "dossiers/MICB/notes/2026-12-08-capital.md", old_string: "CET1", new_string: "Core" } }],
  });
  withCitedNote(fixture);
  const id = await ask(fixture.sessions);
  await statusIs(fixture.sessions, id, "finished");
  await fixture.sessions.close();
  const again = await fixture.reopen();
  t.after(() => again.close());
  assert.deepEqual(again.list().sessions.find((s) => s.id === id)?.kind, { _tag: "SideQuestion", question: "What supports this?", context: sideContext });
  await Effect.runPromise(again.message(id, "And the peers?", analyst));
  const done = await waitFor(() => {
    const v = view(again, id);
    return v.status === "finished" && v.transcript.some((e) => e._tag === "Tool") && v;
  }, "the follow-up to finish");
  assert.deepEqual(done.transcript.flatMap((e) => (e._tag === "Tool" ? [[e.name, e.status]] : [])), [["Edit", "denied"]]);
});

test("a Side question needs a known Dossier and note, and never sends a private Field Note", async (t) => {
  const fixture = await setUp();
  const { sessions, researchFolder, files } = fixture;
  t.after(() => sessions.close());
  withCitedNote(fixture);
  const failure = async (dossierId: string, context: unknown) => {
    const exit = await Effect.runPromiseExit(sessions.askSideQuestion({ dossierId, question: "Why?", context: context as typeof sideContext }, analyst));
    return Exit.isFailure(exit) ? JSON.stringify(exit.cause) : "succeeded";
  };
  assert.match(await failure("NOPE", sideContext), /DossierNotFound/);
  assert.match(await failure("MICB", { ...sideContext, note: { ...sideContext.note, path: "notes/missing.md" } }), /NoteNotFound/);
  mkdirSync(join(researchFolder, "dossiers/MICB/field-notes/private"), { recursive: true });
  writeFileSync(join(researchFolder, "dossiers/MICB/field-notes/private/2026-12-02-call.md"), "---\nkind: field-note\ncompany: MICB\ndate: 2026-12-02\ntype: call\n---\nThe CFO is leaving.\n");
  files.sync();
  const privateNote = { ...sideContext, note: { dossierId: "MICB", path: "field-notes/2026-12-02-call.md", kind: "field" as const, title: "Call" }, cites: [] };
  assert.match(await failure("MICB", privateNote), /SideQuestionRefused/);
  assert.deepEqual(sessions.list().sessions, []);
});

test("a session stored before there were kinds still opens, as the Method or Side question it was", async (t) => {
  const fixture = await setUp({ resumeScript: [{ text: "More." }] });
  const common = { dossierId: "MICB", dossierName: "Moldindconbank", ticker: "MICB", harness: "claude-code", createdAt: "2026-12-08T10:00:00.000Z", status: "finished", usage: { inputTokens: 1, outputTokens: 2 } };
  const transcript = [{ _tag: "Text", at: "2026-12-08T10:00:00.000Z", text: "Done." }];
  const playbooks = [{ path: "methods/playbooks/capital.md", name: "Capital, Leverage & Solvency" }];
  const store = (id: string, record: object) => writeFileSync(join(fixture.dataDir, "sessions", `${id}.json`), JSON.stringify({ id, ...common, transcript, harnessSessionId: "h-1", ...record }));
  store("s_oldmethod1", { methodPath: "methods/banks-short.md", methodName: "Banks short", playbooks });
  store("s_oldquestion", { methodPath: "", methodName: "Side question", playbooks: [], sideQuestion: { question: "Why?", context: sideContext } });
  await fixture.sessions.close();
  const sessions = await fixture.reopen();
  t.after(() => sessions.close());

  const method = view(sessions, "s_oldmethod1");
  assert.deepEqual(method.kind, { _tag: "Method", path: "methods/banks-short.md", name: "Banks short", playbooks });
  assert.deepEqual([sessionName(method.kind), method.playbooksTotal, method.playbooks[0]?.name, method.transcript.length], ["Banks short", 1, "Capital, Leverage & Solvency", 1]);
  assert.deepEqual(view(sessions, "s_oldquestion").kind, { _tag: "SideQuestion", question: "Why?", context: sideContext });
  // It goes on, and is saved with its kind.
  await Effect.runPromise(sessions.message("s_oldmethod1", "Go on", analyst));
  await waitFor(() => view(sessions, "s_oldmethod1").status === "finished" && view(sessions, "s_oldmethod1").transcript.some((e) => e._tag === "Text" && e.text === "More."), "the follow-up");
  await sessions.close();
  const saved = JSON.parse(readFileSync(join(fixture.dataDir, "sessions", "s_oldmethod1.json"), "utf8"));
  assert.deepEqual([saved.kind, saved.methodPath, saved.playbooks], [method.kind, undefined, undefined]);
});

test("a Thesis draft and a Decision proposal have their own names, and run with their kind's limits", async (t) => {
  const write = (path: string) => ({ tool: "Write", input: { file_path: `dossiers/MICB/${path}`, content: "x" }, writeFile: { path: `dossiers/MICB/${path}`, content: "x" } });
  const fixture = await setUp({ script: ["proposals/a.md", "calcs/a.md", ".scratch/a.md", "notes/a.md", "drafts/a.md", "thesis-value.md", "dossier.md"].map(write) });
  await fixture.sessions.close();
  const kinds: Record<string, SessionKind> = {
    s_thesisdraft: { _tag: "ThesisDraft", mandate: { path: "mandates/quality.md", name: "Quality compounders" }, readsDraft: false, proposalPath: "proposals/a.md" },
    s_decisionprop: { _tag: "DecisionProposal", action: "buy", thesis: { path: "thesis.md", version: 1 }, proposalPath: "proposals/a.md" },
  };
  for (const [id, kind] of Object.entries(kinds)) {
    writeFileSync(
      join(fixture.dataDir, "sessions", `${id}.json`),
      JSON.stringify({ id, kind, dossierId: "MICB", dossierName: "Moldindconbank", harness: "claude-code", createdAt: "2026-12-08T10:00:00.000Z", status: "queued", nextPrompt: "Draft it.", transcript: [], usage: { inputTokens: 0, outputTokens: 0 } }),
    );
  }
  const sessions = await fixture.reopen();
  t.after(() => sessions.close());
  assert.deepEqual(Object.values(kinds).map(sessionName), ["Draft a Thesis · Quality compounders", "Propose a Decision · Buy"]);
  for (const id of Object.keys(kinds)) {
    const done = await statusIs(sessions, id, "finished");
    assert.deepEqual(done.transcript.flatMap((e) => (e._tag === "Tool" ? [e.status] : [])), ["ok", "ok", "ok", "denied", "denied", "denied", "denied"], id);
    assert.deepEqual([done.playbooksTotal, done.playbooks], [0, []]);
  }
});

test("a note changed while a deep dive's shell and a Thesis draft's both run is the deep dive's, which may write it", async (t) => {
  const fixture = await setUp({ script: [{ tool: "Bash", input: { command: "echo" }, writeFile: { path: "dossiers/MICB/.scratch/x", content: "x" }, hold: 1500 }] });
  await fixture.sessions.close();
  const kinds: Record<string, SessionKind> = {
    s_thedeepdive: { _tag: "Method", path: "methods/banks-short.md", name: "Banks short", playbooks: [] },
    // Starts later, so it would otherwise be taken for the last to have written.
    s_thesisdraft: { _tag: "ThesisDraft", mandate: { path: "mandates/quality.md", name: "Quality" }, readsDraft: false, proposalPath: "proposals/a.md" },
  };
  Object.entries(kinds).forEach(([id, kind], i) =>
    writeFileSync(
      join(fixture.dataDir, "sessions", `${id}.json`),
      JSON.stringify({ id, kind, dossierId: "MICB", dossierName: "Moldindconbank", harness: "claude-code", createdAt: `2026-12-08T10:00:0${i}.000Z`, status: "queued", nextPrompt: "Go.", transcript: [], usage: { inputTokens: 0, outputTokens: 0 } }),
    ),
  );
  const sessions = await fixture.reopen();
  t.after(() => sessions.close());
  const running = (id: string) => view(sessions, id).transcript.some((e) => e._tag === "Tool" && e.status === "running");
  await waitFor(() => Object.keys(kinds).every(running), "both shells");
  const author = await waitFor(() => sessions.authorOf("MICB", "notes/a.md", new Date()), "an author");
  assert.equal(author._tag === "Agent" && author.sessionId, "s_thedeepdive");
  assert.deepEqual([sessions.mayWrite("s_thedeepdive", "notes/a.md"), sessions.mayWrite("s_thesisdraft", "notes/a.md"), sessions.mayWrite("s_gone", "notes/a.md")], [true, false, true]);
});

const evidence: ReadonlyArray<DraftEvidence> = [{ path: "notes/2026-12-08-capital.md", title: "Capital", playbook: "Capital, Leverage & Solvency", date: "2026-12-08" }];
const today = new Date().toISOString().slice(0, 10);
const PROPOSAL = `proposals/${today}-thesis-proposal-value.md`;
const writes = (content: string, path = `dossiers/MICB/${PROPOSAL}`) => ({ tool: "Write", input: { file_path: path, content }, writeFile: { path, content } });
const draftSetUp = async (options: Parameters<typeof setUp>[0]) => {
  const fixture = await setUp({ evidence, ...options });
  mkdirSync(join(fixture.researchFolder, "mandates"));
  writeFileSync(join(fixture.researchFolder, "mandates/value.md"), "---\nkind: mandate\nname: Quality value\n---\n");
  return fixture;
};
const draft = (sessions: Sessions, instructions?: string) =>
  Effect.runPromise(sessions.draftThesis({ dossierId: "MICB", mandatePath: "mandates/value.md", ...(instructions ? { instructions } : {}) }, analyst)).then((r) => r.sessionId);
const notices = (v: SessionView) => v.transcript.flatMap((e) => (e._tag === "Notice" ? [e.text] : []));
const whole = proposalText("mandates/value.md");

test("a Thesis draft is told its Mandate, evidence and the analyst's instructions, and ends in a proposal", async (t) => {
  const { sessions, researchFolder } = await draftSetUp({ script: [{ echoPrompt: true }, writes(whole)] });
  t.after(() => sessions.close());
  const options = await Effect.runPromise(sessions.options("MICB"));
  assert.deepEqual([options.mandates, options.mandate, options.evidence, options.exampleMandates.length], [[{ path: "mandates/value.md", name: "Quality value" }], undefined, evidence, 2]);
  const id = await draft(sessions, "  Doubt the loan growth.  ");
  const done = await statusIs(sessions, id, "finished");
  assert.deepEqual(done.kind, { _tag: "ThesisDraft", mandate: { path: "mandates/value.md", name: "Quality value" }, readsDraft: false, proposalPath: PROPOSAL });
  assert.deepEqual([sessionName(done.kind), done.proposal, notices(done)], ["Draft a Thesis · Quality value", { state: "ready", problems: [] }, ["Finished."]]);
  const prompt = done.transcript.flatMap((e) => (e._tag === "Text" ? [e.text] : []))[0]!;
  for (const part of ["mandates/value.md", "dossiers/MICB/notes/2026-12-08-capital.md", "Doubt the loan growth.", PROPOSAL, 'issuer: { ceewire: "iss_1" }', "suggested: true", "questions: []"]) assert.ok(prompt.includes(part), part);
  assert.ok(!prompt.includes("against_version"));
  const text = readFileSync(join(researchFolder, "dossiers/MICB", PROPOSAL), "utf8");
  assert.equal(sessions.offers("MICB", PROPOSAL), true);
  // The next one that day has a file of its own.
  const next = await statusIs(sessions, await draft(sessions), "finished");
  assert.equal(next.kind._tag === "ThesisDraft" && next.kind.proposalPath, PROPOSAL.replace(".md", "-2.md"));
});

test("a proposal that isn't whole is sent back once: fixed, it's offered", async (t) => {
  const { sessions } = await draftSetUp({ script: [writes(whole.replace(/^objection:\n(  .*\n)+/m, ""))], nextScript: [{ echoPrompt: true }, writes(whole)] });
  t.after(() => sessions.close());
  const done = await statusIs(sessions, await draft(sessions), "finished");
  assert.deepEqual(done.proposal, { state: "ready", problems: [] });
  assert.match(notices(done)[0]!, /asked the agent to fix it:\n- It has no strongest objection\.$/);
  assert.match(done.transcript.flatMap((e) => (e._tag === "Text" ? [e.text] : []))[0]!, /It has no strongest objection/);
});

test("a proposal still not whole after that, or never written, is never offered, and the session says why", async (t) => {
  const { sessions } = await draftSetUp({ script: [writes("Buy it.")] });
  t.after(() => sessions.close());
  const done = await statusIs(sessions, await draft(sessions), "finished");
  assert.equal(done.proposal?.state, "unusable");
  assert.match(done.proposal!.problems[0]!, /^Its fields can’t be read/);
  assert.equal(notices(done).filter((n) => n.includes("asked the agent to fix it")).length, 1);
  assert.match(notices(done).at(-1)!, /^Finished, but the proposal can’t be used/);
  assert.equal(sessions.offers("MICB", PROPOSAL), false);
  const none = await draftSetUp({ script: [{ text: "I can't." }] });
  t.after(() => none.sessions.close());
  assert.deepEqual((await statusIs(none.sessions, await draft(none.sessions), "finished")).proposal, { state: "unusable", problems: ["The agent wrote no proposal."] });
});

test("a stopped draft's file is never offered", async (t) => {
  const stopped = await draftSetUp({ script: [writes(whole), { wait: "interrupt" }] });
  t.after(() => stopped.sessions.close());
  const id = await draft(stopped.sessions);
  await waitFor(() => view(stopped.sessions, id).transcript.some((e) => e._tag === "Text" && e.text === "Working on it…"), "the draft to wait");
  // One at a time for a company and Mandate.
  const again = await Effect.runPromiseExit(stopped.sessions.draftThesis({ dossierId: "MICB", mandatePath: "mandates/value.md" }, analyst));
  assert.match(JSON.stringify(again), new RegExp(`"ThesisDraftRefused".*"running".*${id}|${id}.*"running"`));
  await Effect.runPromise(stopped.sessions.stop(id, analyst));
  await waitFor(() => stopped.sessions.list().slots.used === 0, "the stop");
  assert.deepEqual([view(stopped.sessions, id).proposal, stopped.sessions.offers("MICB", PROPOSAL)], [undefined, false]);
});

const NEXT = PROPOSAL.replace(".md", "-2.md");
const bolder = whole.replace("conviction: low", "conviction: high");
const texts = (v: SessionView) => v.transcript.flatMap((e) => (e._tag === "Text" ? [e.text] : []));
const redone = (sessions: Sessions, id: string) => waitFor(() => view(sessions, id).status === "finished" && view(sessions, id).redraftedAt !== undefined && view(sessions, id), "the redraft");

test("a message that changes a ready proposal gets a new one in a file of its own; the ready one can't be changed", async (t) => {
  const { sessions, researchFolder } = await draftSetUp({
    script: [writes(whole)],
    resumeScript: [{ echoPrompt: true }, writes("Worse."), { tool: "Bash", input: { command: `echo x > dossiers/MICB/${PROPOSAL}` }, run: true }, writes(bolder, `dossiers/MICB/${NEXT}`), { sleep: 300 }],
  });
  t.after(() => sessions.close());
  const id = await draft(sessions);
  assert.equal((await statusIs(sessions, id, "finished")).redraft, undefined);
  await Effect.runPromise(sessions.message(id, "Be bolder.", analyst));
  await waitFor(() => view(sessions, id).transcript.filter((e) => e._tag === "Tool" && e.status === "ok").length === 2, "the new version");
  const running = view(sessions, id);
  assert.deepEqual([running.status, running.redraft?.asked, sessions.offers("MICB", PROPOSAL), sessions.offers("MICB", NEXT), sessions.mayWrite(id, PROPOSAL), sessions.mayWrite(id, NEXT)], ["running", "message", true, false, false, true]);
  const done = await redone(sessions, id);
  assert.match(texts(done).find((x) => x.startsWith("Be bolder."))!, new RegExp(`From the Host: the analyst has your proposal, dossiers/MICB/${PROPOSAL}.*to dossiers/MICB/${NEXT}`));
  assert.deepEqual(done.transcript.flatMap((e) => (e._tag === "Tool" ? [e.status] : [])), ["ok", "denied", "denied", "ok"]);
  assert.equal(readFileSync(join(researchFolder, "dossiers/MICB", PROPOSAL), "utf8"), whole);
  assert.deepEqual([done.kind._tag === "ThesisDraft" && done.kind.proposalPath, done.redraft, done.proposal], [NEXT, undefined, { state: "ready", problems: [] }]);
  // Both are the analyst's now.
  assert.deepEqual([PROPOSAL, NEXT].map((path) => [sessions.offers("MICB", path), sessions.mayWrite(id, path), sessions.draftedBy("MICB", path)]), [PROPOSAL, NEXT].map(() => [true, false, { sessionId: id, proposalPath: NEXT }]));
});

test("a question to a session whose proposal is ready makes no new one", async (t) => {
  const { sessions } = await draftSetUp({ script: [writes(whole)] });
  t.after(() => sessions.close());
  const id = await draft(sessions);
  await statusIs(sessions, id, "finished");
  await Effect.runPromise(sessions.message(id, "Why low conviction?", analyst));
  const done = await waitFor(() => view(sessions, id).status === "finished" && notices(view(sessions, id)).length === 2 && view(sessions, id), "the answer");
  assert.deepEqual([done.redraft, done.redraftedAt, done.proposal?.state, done.kind._tag === "ThesisDraft" && done.kind.proposalPath, notices(done)], [undefined, undefined, "ready", PROPOSAL, ["Finished.", "Finished."]]);
});

/** The analyst's draft from the proposal, with its question answered. */
const DRAFT = "drafts/thesis-value.md";
const answeredDraft = draftOfProposal(whole, PROPOSAL, []).replace("    status: open\n", '    status: answered\n    answer: "No: I want 15%"\n    answered_at: "2027-01-02"\n');

test("a redraft carries on the draft's session with the analyst's answers, and arrives with them", async (t) => {
  const arrived: Array<Parameters<NonNullable<Parameters<typeof makeSessions>[0]["onProposal"]>>[0]> = [];
  const { sessions, store } = await draftSetUp({ script: [writes(whole)], resumeScript: [{ echoPrompt: true }, writes(bolder, `dossiers/MICB/${NEXT}`)], onProposal: (input) => (arrived.push(input), input.previous ?? input.path) });
  t.after(() => sessions.close());
  const redraft = async () => JSON.stringify(await Effect.runPromiseExit(sessions.redraftThesis({ dossierId: "MICB", path: DRAFT }, analyst)));
  assert.match(await redraft(), /noSession/);
  const id = await draft(sessions);
  await statusIs(sessions, id, "finished");
  store.writeFile("MICB", DRAFT, draftOfProposal(whole, PROPOSAL, []), { _tag: "Disk" });
  assert.match(await redraft(), /noAnswers/);
  store.writeFile("MICB", DRAFT, answeredDraft, { _tag: "Disk" });
  const asked = await Effect.runPromise(sessions.redraftThesis({ dossierId: "MICB", path: DRAFT }, analyst));
  assert.equal(asked.sessionId, id);
  assert.equal(view(sessions, id).redraft?.asked, "answers");
  assert.match(await redraft(), /"running"/);
  const done = await redone(sessions, id);
  const prompt = texts(done).find((x) => x.includes("The analyst has answered"))!;
  for (const part of ["- Is 13.8% enough?", "You assumed: Yes", "The analyst's answer (2027-01-02): No: I want 15%", `dossiers/MICB/${PROPOSAL}`, `dossiers/MICB/${NEXT}`, `dossiers/MICB/${NEXT.replace("proposals/", "calcs/")}`]) assert.ok(prompt.includes(part), part);
  assert.ok(done.transcript.some((e) => e._tag === "Analyst" && e.text === "Redraft with my answers\n\nIs 13.8% enough?\n→ No: I want 15%"));
  assert.deepEqual(arrived.map((a) => [a.path, a.previous, a.answers?.map((x) => x.answer)]), [[PROPOSAL, undefined, undefined], [NEXT, PROPOSAL, ["No: I want 15%"]]]);
  // It took the old one's place, as the Host said.
  assert.deepEqual([done.kind._tag === "ThesisDraft" && done.kind.proposalPath, sessions.draftedBy("MICB", PROPOSAL)?.proposalPath, sessions.draftedBy("MICB", NEXT)], [PROPOSAL, PROPOSAL, undefined]);
});

test("a redraft that fails or stops leaves the proposal, says why, and goes on in the same file", async (t) => {
  const failed = await draftSetUp({ script: [writes(whole)], resumeScript: [writes("Buy it.", `dossiers/MICB/${NEXT}`)] });
  t.after(() => failed.sessions.close());
  const ask = (sessions: Sessions) => Effect.runPromise(sessions.redraftThesis({ dossierId: "MICB", path: DRAFT }, analyst));
  const first = await draft(failed.sessions);
  await statusIs(failed.sessions, first, "finished");
  failed.store.writeFile("MICB", DRAFT, answeredDraft, { _tag: "Disk" });
  await ask(failed.sessions);
  const done = await waitFor(() => view(failed.sessions, first).redraft?.problems !== undefined && view(failed.sessions, first), "the failure");
  assert.match(done.redraft!.problems![0]!, /^Its fields can’t be read/);
  assert.match(notices(done).at(-1)!, /^Finished, but the new proposal can’t be used/);
  assert.deepEqual([done.status, done.proposal?.state, done.kind._tag === "ThesisDraft" && done.kind.proposalPath, failed.sessions.offers("MICB", PROPOSAL), failed.sessions.offers("MICB", NEXT)], ["finished", "ready", PROPOSAL, true, false]);

  const stopped = await draftSetUp({ script: [writes(whole)], resumeScript: [{ echoPrompt: true }, { wait: "interrupt" }] });
  t.after(() => stopped.sessions.close());
  const second = await draft(stopped.sessions);
  await statusIs(stopped.sessions, second, "finished");
  stopped.store.writeFile("MICB", DRAFT, answeredDraft, { _tag: "Disk" });
  const waits = (n: number) => waitFor(() => texts(view(stopped.sessions, second)).filter((x) => x === "Working on it…").length === n, "the redraft to wait");
  await ask(stopped.sessions);
  await waits(1);
  await Effect.runPromise(stopped.sessions.stop(second, analyst));
  await waitFor(() => stopped.sessions.list().slots.used === 0, "the stop");
  assert.deepEqual([view(stopped.sessions, second).status, view(stopped.sessions, second).redraft?.asked, stopped.sessions.offers("MICB", PROPOSAL)], ["stopped", "answers", true]);
  await Effect.runPromise(stopped.sessions.resume(second, "now", analyst));
  await waits(2);
  assert.match(texts(view(stopped.sessions, second)).findLast((x) => x.startsWith("Continue"))!, new RegExp(`goes in dossiers/MICB/${NEXT}\\. This is a new version of dossiers/MICB/${PROPOSAL}`));
});

test("a draft that builds on the analyst's reads it; any other can't", async (t) => {
  const read = { tool: "Read", input: { file_path: `dossiers/MICB/${DRAFT}` } };
  const { sessions, researchFolder, files } = await draftSetUp({ script: [{ echoPrompt: true }, read, { tool: "Bash", input: { command: `cat dossiers/MICB/${DRAFT}` } }, writes(whole)] });
  t.after(() => sessions.close());
  mkdirSync(join(researchFolder, "dossiers/MICB/drafts"), { recursive: true });
  writeFileSync(join(researchFolder, "dossiers/MICB", DRAFT), answeredDraft);
  files.sync();
  const run = async (buildOnDraft: boolean) => {
    const { sessionId } = await Effect.runPromise(sessions.draftThesis({ dossierId: "MICB", mandatePath: "mandates/value.md", buildOnDraft }, analyst));
    return waitFor(() => view(sessions, sessionId).transcript.filter((e) => e._tag === "Tool" && e.status !== "running").length === 3 && view(sessions, sessionId), "its calls").then(async (v) => {
      await Effect.runPromise(sessions.stop(sessionId, analyst));
      await waitFor(() => sessions.list().slots.used === 0, "the end");
      return v;
    });
  };
  const statuses = (v: SessionView) => v.transcript.flatMap((e) => (e._tag === "Tool" ? [e.status] : []));
  const fresh = await run(false);
  assert.deepEqual([fresh.kind._tag === "ThesisDraft" && fresh.kind.readsDraft, statuses(fresh).slice(0, 2), texts(fresh)[0]!.includes("Form your own view")], [false, ["denied", "denied"], true]);
  const built = await run(true);
  assert.deepEqual([built.kind._tag === "ThesisDraft" && built.kind.readsDraft, statuses(built).slice(0, 2), texts(built)[0]!.includes(`read dossiers/MICB/${DRAFT} closely`)], [true, ["ok", "ok"], true]);
});

test("a proposal the analyst has accepted stays so when its session is asked something", async (t) => {
  const { sessions, researchFolder } = await draftSetUp({ script: [writes(whole)] });
  t.after(() => sessions.close());
  const id = await draft(sessions);
  await statusIs(sessions, id, "finished");
  writeFileSync(join(researchFolder, "dossiers/MICB", PROPOSAL), whole.replace("status: proposed", "status: accepted"));
  await Effect.runPromise(sessions.message(id, "Why low conviction?", analyst));
  const done = await waitFor(() => view(sessions, id).status === "finished" && notices(view(sessions, id)).length === 2 && view(sessions, id), "the answer");
  assert.deepEqual([done.proposal, notices(done)], [{ state: "ready", problems: [] }, ["Finished.", "Finished."]]);
});

test("a Thesis isn't drafted without evidence notes, or for a Mandate that isn't there; one stopped in the queue keeps its instructions", async (t) => {
  const none = await draftSetUp({ evidence: [] });
  t.after(() => none.sessions.close());
  const refused = async (mandatePath: string, sessions: Sessions) => JSON.stringify(await Effect.runPromiseExit(sessions.draftThesis({ dossierId: "MICB", mandatePath }, analyst)));
  assert.match(await refused("mandates/value.md", none.sessions), /noEvidence/);
  assert.match(await refused("mandates/gone.md", none.sessions), /MandateNotFound/);
  const { sessions } = await draftSetUp({ cap: 1, script: [{ echoPrompt: true }, { sleep: 300 }] });
  t.after(() => sessions.close());
  const first = await start(sessions);
  const id = await draft(sessions, "Doubt the loan growth.");
  assert.equal(view(sessions, id).status, "queued");
  await Effect.runPromise(sessions.stop(id, analyst));
  await statusIs(sessions, first, "finished");
  await Effect.runPromise(sessions.resume(id, "now", analyst));
  const done = await statusIs(sessions, id, "finished");
  assert.ok(done.transcript.some((e) => e._tag === "Text" && e.text.includes("Doubt the loan growth.")));
});

test("a draft for a Mandate with a signed Thesis says which version it's against", async (t) => {
  const { sessions, store } = await draftSetUp({ script: [{ echoPrompt: true }, writes(whole)] });
  t.after(() => sessions.close());
  store.writeFile("MICB", "thesis.md", whole.replace("kind: thesis-proposal", "kind: thesis").replace(/status: proposed\nagainst_version: 1/, "status: signed\nversion: 3"), { _tag: "Disk" });
  assert.equal((await Effect.runPromise(sessions.options("MICB"))).mandate, "mandates/value.md");
  const done = await statusIs(sessions, await draft(sessions), "finished");
  assert.equal(done.kind._tag === "ThesisDraft" && done.kind.against, 3);
  assert.ok(done.transcript.some((e) => e._tag === "Text" && e.text.includes("against_version: 3") && e.text.includes("thesis.md (v3)")));
});

test("two Mandates are drafted for at once, each against its own signed Thesis, and the Dossier is told of both", async (t) => {
  const listed: Array<string> = [];
  const { sessions, store, researchFolder } = await draftSetUp({ script: [{ echoPrompt: true }, { wait: "interrupt" }], onMandateDrafted: (dossierId, mandatePath) => void listed.push(`${dossierId} ${mandatePath}`) });
  t.after(() => sessions.close());
  writeFileSync(join(researchFolder, "mandates/growth.md"), "---\nkind: mandate\nname: Growth\n---\n");
  const signed = (mandate: string, version: number) => proposalText(mandate).replace("kind: thesis-proposal", "kind: thesis").replace(/status: proposed\nagainst_version: 1/, `status: signed\nversion: ${version}`);
  store.writeFile("MICB", "thesis.md", signed("mandates/value.md", 3), { _tag: "Disk" });
  store.writeFile("MICB", "thesis-growth.md", signed("mandates/growth.md", 1), { _tag: "Disk" });
  const value = await statusIs(sessions, await draft(sessions), "running");
  const { sessionId } = await Effect.runPromise(sessions.draftThesis({ dossierId: "MICB", mandatePath: "mandates/growth.md" }, analyst));
  const growth = await statusIs(sessions, sessionId, "running");
  const kinds = [value, growth].map(({ kind }) => kind._tag === "ThesisDraft" && [kind.mandate.name, kind.against, kind.proposalPath]);
  assert.deepEqual(kinds, [["Quality value", 3, PROPOSAL], ["Growth", 1, PROPOSAL.replace("value", "growth")]]);
  assert.deepEqual(listed, ["MICB mandates/value.md", "MICB mandates/growth.md"]);
});
