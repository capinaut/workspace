import { after, test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import * as Http from "node:http";
import * as Net from "node:net";
import { dirname, join } from "node:path";
import { connectToHost, newRequestId, signIn, tokenFromHash, type HostConnection } from "@capinaut/client-runtime";
import { ANALYST_NOTES, type SessionKind, sessionName, sessionProtocols, type ThesisEdit } from "@capinaut/contracts";
import { makeClaudeCode } from "../src/harness/claude-code.ts";
import { startHost, type HostOptions, type RunningHost } from "../src/host.ts";
import { openStore } from "../src/store.ts";
import { fakeGateway } from "./fake-providers.ts";
import { proposalText, thesisCalcs } from "./thesis-fixture.ts";
import { tempDir } from "../../gateway/test/temp-dir.ts";

const hosts: Array<RunningHost> = [];
const connections: Array<HostConnection> = [];
after(async () => {
  for (const c of connections) c.close();
  for (const h of hosts) await h.stop();
});

const temp = (prefix: string) => tempDir(prefix);
const FAKE_CLAUDE = join(import.meta.dirname, "fixtures", "fake-claude.ts");
const fakeClaude = (script: unknown[] = []) =>
  makeClaudeCode({ command: [process.execPath, FAKE_CLAUDE], env: { ...process.env, FAKE_CLAUDE_SCRIPT: JSON.stringify(script) } });

const hostOptions = (options: Partial<HostOptions> = {}): HostOptions => ({
  dataDir: temp("capinaut-host-"),
  port: 0,
  hostName: "test-box",
  researchFolder: temp("capinaut-research-"),
  gatewayConfigPath: "/nowhere/gateway.json",
  dataProviders: fakeGateway([{ id: "ceewire" }]).dataProviders,
  harness: fakeClaude(),
  ...options,
});

const start = async (options: Partial<HostOptions> = {}) => {
  const host = await startHost(hostOptions(options));
  hosts.push(host);
  return host;
};

const tokenOf = (link: string) => tokenFromHash(new URL(link).hash)!;

const until = async (check: () => boolean, what: string, timeoutMs = 5000) => {
  const deadline = Date.now() + timeoutMs;
  while (!check()) {
    if (Date.now() > deadline) throw new Error(`Timed out waiting for ${what}`);
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
};

const connect = (origin: string, sessionSecret: string) => {
  const connection = connectToHost({ origin, sessionSecret, reconnectDelayMs: { min: 20, max: 100 } });
  connections.push(connection);
  return connection;
};

/** Opens a WebSocket and reports whether the Host accepted it. */
const tryWebSocket = (url: string, protocols: Array<string>) =>
  new Promise<"open" | "refused">((resolve) => {
    const ws = new WebSocket(url, protocols);
    ws.onopen = () => {
      ws.close();
      resolve("open");
    };
    ws.onerror = () => resolve("refused");
  });

test("the printed link signs in once; a wrong or reused token is refused", async () => {
  const host = await start();
  const link = host.issueLink();
  assert.match(link, /^http:\/\/127\.0\.0\.1:\d+\/#token=[\w-]+$/);
  const grant = await signIn(host.origin, tokenOf(link));
  assert.notEqual(grant, "refused");
  assert.equal(await signIn(host.origin, tokenOf(link)), "refused");
  assert.equal(await signIn(host.origin, "wrong-token"), "refused");
});

test("the WebSocket refuses a missing or unknown session", async () => {
  const host = await start();
  const ws = `${host.origin.replace("http", "ws")}/ws`;
  assert.equal(await tryWebSocket(ws, ["capinaut.v1"]), "refused");
  assert.equal(await tryWebSocket(ws, sessionProtocols("unknown-secret")), "refused");
  const grant = await signIn(host.origin, tokenOf(host.issueLink()));
  assert.notEqual(grant, "refused");
  if (grant === "refused") return;
  assert.equal(await tryWebSocket(ws, sessionProtocols(grant.sessionSecret)), "open");
});

test("requests addressed to another hostname are refused", async () => {
  const host = await start();
  const response = await new Promise<number>((resolve, reject) => {
    const req = Http.request(
      { host: "127.0.0.1", port: host.port, path: "/api/session", headers: { host: `evil.example:${host.port}` } },
      (res) => resolve(res.statusCode ?? 0),
    );
    req.on("error", reject);
    req.end();
  });
  assert.equal(response, 421);
});

test("a connected Client gets the Host's info and a status snapshot", async () => {
  const host = await start();
  const grant = await signIn(host.origin, tokenOf(host.issueLink()));
  if (grant === "refused") throw new Error("refused");
  const connection = connect(host.origin, grant.sessionSecret);
  await until(() => connection.getSnapshot().hostStatus.value !== undefined, "status");
  const snapshot = connection.getSnapshot();
  assert.equal(snapshot.status, "connected");
  assert.equal(snapshot.host?.hostName, "test-box");
  assert.equal(snapshot.host?.hostId, host.hostId);
  assert.deepEqual(snapshot.host?.connection, { deviceId: grant.deviceId, onHost: true });
  assert.equal(snapshot.hostStatus.value?.clients, 1);
  assert.equal(snapshot.hostStatus.snapshots, 1);
});

test("a dropped connection resumes with the missed updates and no new snapshot", async () => {
  const host = await start();
  // A proxy between the Client and the Host, so the test can cut the network.
  // It rewrites the Host header, which names the proxy's port, to the Host's.
  let open = true;
  const sockets = new Set<Net.Socket>();
  const proxy = Net.createServer((client) => {
    if (!open) return client.destroy();
    const upstream = Net.connect(host.port, "127.0.0.1");
    for (const s of [client, upstream]) {
      sockets.add(s);
      s.on("close", () => sockets.delete(s));
      s.on("error", () => s.destroy());
    }
    let first = true;
    client.on("data", (chunk: Buffer) => {
      upstream.write(first ? chunk.toString("latin1").replace(`127.0.0.1:${proxyPort}`, `127.0.0.1:${host.port}`) : chunk, first ? "latin1" : undefined);
      first = false;
    });
    upstream.pipe(client);
  });
  await new Promise<void>((resolve) => proxy.listen(0, "127.0.0.1", resolve));
  after(() => proxy.close());
  const proxyPort = (proxy.address() as Net.AddressInfo).port;

  const grant = await signIn(host.origin, tokenOf(host.issueLink()));
  if (grant === "refused") throw new Error("refused");
  const watched = connect(`http://127.0.0.1:${proxyPort}`, grant.sessionSecret);
  await until(() => watched.getSnapshot().hostStatus.value?.clients === 1, "first snapshot");

  // Cut the network, and change the Host's status while the Client is away.
  open = false;
  for (const s of sockets) s.destroy();
  await until(() => watched.getSnapshot().status === "disconnected", "the drop to show");
  const other = connect(host.origin, grant.sessionSecret);
  await until(() => other.getSnapshot().status === "connected", "another Client");

  open = true;
  await until(() => watched.getSnapshot().status === "connected", "reconnect");
  await until(() => watched.getSnapshot().hostStatus.value?.clients === 2, "the missed updates");
  assert.equal(watched.getSnapshot().hostStatus.snapshots, 1, "resumed without a new snapshot");
});

test("a Client whose device the Host no longer knows is told it's signed out", async () => {
  const dataDir = tempDir("capinaut-host-");
  const first = await startHost(hostOptions({ dataDir }));
  const grant = await signIn(first.origin, tokenOf(first.issueLink()));
  if (grant === "refused") throw new Error("refused");
  await first.stop();
  // Same port, but a Host with a fresh data directory: the device is unknown.
  const second = await startHost(hostOptions({ port: first.port }));
  hosts.push(second);
  const connection = connect(second.origin, grant.sessionSecret);
  await until(() => connection.getSnapshot().status === "refused", "refused");
});

test("the Host serves the web build, with unknown paths falling back to the app", async () => {
  const webRoot = tempDir("capinaut-web-");
  mkdirSync(join(webRoot, "assets"));
  writeFileSync(join(webRoot, "index.html"), "<!doctype html><title>Capinaut</title>");
  writeFileSync(join(webRoot, "assets", "app.js"), "console.log(1)");
  const host = await start({ webRoot });
  const index = await fetch(`${host.origin}/`);
  assert.equal(index.status, 200);
  assert.match(await index.text(), /Capinaut/);
  assert.equal(await (await fetch(`${host.origin}/assets/app.js`)).text(), "console.log(1)");
  assert.match(await (await fetch(`${host.origin}/sessions/s1`, { headers: { accept: "text/html" } })).text(), /Capinaut/);
  // A note's URL ends in .md, and is still the app's.
  const note = await fetch(`${host.origin}/dossiers/DUH/notes/2026-12-08-valuation.md`, { headers: { accept: "text/html" } });
  assert.equal(note.status, 200);
  assert.match(await note.text(), /Capinaut/);
  const mine = await fetch(`${host.origin}/notes/2026-12-21-duh.md`, { headers: { accept: "text/html" } });
  assert.equal(mine.status, 200);
});

const signedIn = async (host: RunningHost) => {
  const grant = await signIn(host.origin, tokenOf(host.issueLink()));
  if (grant === "refused") throw new Error("refused");
  return { grant, connection: connect(host.origin, grant.sessionSecret) };
};

/** Keeps a watch running and returns a function reading its latest snapshot. */
const keep = <A, E>(watch: { subscribe: (l: () => void) => () => void; getSnapshot: () => A }) => {
  const stop = watch.subscribe(() => {});
  after(stop);
  return () => watch.getSnapshot();
};

test("find a company, create its Dossier and pin it: the sidebar and the Dossier update", async () => {
  const dataDir = temp("capinaut-host-");
  const researchFolder = temp("capinaut-research-");
  const host = await start({ dataDir, researchFolder });
  const { grant, connection } = await signedIn(host);

  const found = await connection.findCompany("Example");
  assert.ok(found.ok);
  const match = found.value.matches[0]!;
  assert.equal(match.dossierId, undefined);

  const created = await connection.createDossier({ issuerId: match.issuerId, listingId: match.listings[0]?.listingId });
  assert.deepEqual(created, { ok: true, value: { dossierId: "EXB" } });
  const again = await connection.findCompany("Example");
  assert.equal(again.ok && again.value.matches[0]?.dossierId, "EXB");

  const sidebar = keep(connection.watchSidebar());
  const dossier = keep(connection.watchDossier("EXB"));
  await until(() => dossier().state.value?.price != null, "the Dossier with its price");
  assert.equal(dossier().state.value?.name, "Example Bank AD (ceewire)");
  assert.equal(dossier().state.value?.pinned, false);

  assert.deepEqual(await connection.setPinned("EXB", true), { ok: true, value: undefined });
  await until(() => sidebar().state.value?.pinned.length === 1, "the pinned Dossier in the sidebar");
  await until(() => dossier().state.value?.pinned === true, "the Dossier marked pinned");
  assert.deepEqual(sidebar().state.value?.pinned, [{ dossierId: "EXB", name: "Example Bank AD (ceewire)", ticker: "EXB" }]);

  // The Host stamped the connection's device on the change, and wrote the readable copy.
  await host.stop();
  hosts.splice(hosts.indexOf(host), 1);
  const store = await openStore(dataDir);
  assert.equal(store.history("EXB")[0]?.device, grant.deviceId);
  await store.close();
  assert.ok(existsSync(join(researchFolder, "dossiers", "EXB", "dossier.md")));
});

test("watching a Dossier that doesn't exist says so", async () => {
  const host = await start();
  const { connection } = await signedIn(host);
  const missing = keep(connection.watchDossier("NOPE"));
  await until(() => missing().error !== undefined, "the error");
  assert.equal(missing().error?._tag, "DossierNotFound");
});

test("without a gateway configuration, ⌘K says where the Host looked for one", async () => {
  const host = await start({ dataProviders: "none", gatewayConfigPath: "/home/me/.capinaut/gateway.json" });
  const { connection } = await signedIn(host);
  const found = await connection.findCompany("Example");
  assert.equal(found.ok, false);
  const error = !found.ok ? found.error : undefined;
  assert.equal(error?._tag, "DataProvidersNotSetUp");
  assert.equal(error?._tag === "DataProvidersNotSetUp" && error.configPath, "/home/me/.capinaut/gateway.json");
});

test("run a Method from a Dossier: the session asks, the analyst answers over the contract, it finishes", async () => {
  const researchFolder = temp("capinaut-research-");
  mkdirSync(join(researchFolder, "methods", "playbooks"), { recursive: true });
  writeFileSync(join(researchFolder, "methods", "quick.md"), "---\nkind: method\nname: Quick look\nplaybooks:\n  - playbooks/valuation.md\n---\n");
  writeFileSync(join(researchFolder, "methods", "playbooks", "valuation.md"), "---\nkind: playbook\nname: Valuation\n---\n");
  const host = await start({
    researchFolder,
    harness: fakeClaude([{ question: { question: "Which share count?", options: [{ label: "Basic" }, { label: "Diluted" }] } }]),
  });
  const { grant, connection } = await signedIn(host);
  const found = await connection.findCompany("Example");
  assert.ok(found.ok);
  const created = await connection.createDossier({ issuerId: found.value.matches[0]!.issuerId });
  assert.ok(created.ok);

  const options = await connection.sessionOptions("EXB");
  assert.ok(options.ok);
  assert.equal(options.value.harness.state, "ready");
  assert.deepEqual(options.value.methods.map((m) => m.path), ["methods/quick.md"]);

  const list = keep(connection.watchSessions());
  const started = await connection.startSession({ dossierId: "EXB", methodPath: "methods/quick.md", harness: "claude-code" });
  assert.ok(started.ok);
  const session = keep(connection.watchSession(started.value.sessionId));
  await until(() => (session().state.value?.needs.length ?? 0) === 1, "the question");
  await until(() => list().state.value?.sessions[0]?.needsYou === 1, "the Needs you badge in the list");
  const need = session().state.value!.needs[0]!;
  assert.deepEqual(
    await connection.answer(started.value.sessionId, need.id, { _tag: "Answers", answers: { "Which share count?": "Basic" } }),
    { ok: true, value: undefined },
  );
  await until(() => session().state.value?.status === "finished", "the session to finish");
  const answered = session().state.value!.transcript.find((e) => e._tag === "Analyst" && e.text.startsWith("Answered"));
  assert.equal(answered?._tag === "Analyst" && answered.deviceId, grant.deviceId);

  const missing = keep(connection.watchSession("s_doesnotexist"));
  await until(() => missing().error !== undefined, "the error");
  assert.equal(missing().error?._tag, "SessionNotFound");
});

test("Navigate to source on uncited text: candidate sources over the contract, each opening at its passage", async () => {
  const researchFolder = temp("capinaut-research-");
  const host = await start({ researchFolder, dataProviders: fakeGateway([{ id: "ceewire", passages: 2 }]).dataProviders });
  const { connection } = await signedIn(host);
  const found = await connection.findCompany("Example");
  assert.ok(found.ok);
  await connection.createDossier({ issuerId: found.value.matches[0]!.issuerId });
  mkdirSync(join(researchFolder, "dossiers", "EXB", "notes"), { recursive: true });
  writeFileSync(join(researchFolder, "dossiers", "EXB", "notes", "2026-12-08-income.md"), "---\nkind: note\n---\n\n# Income\n\nNet interest income rose.\n");
  const dossier = keep(connection.watchDossier("EXB"));
  await until(() => (dossier().state.value?.evidence.length ?? 0) === 1, "the note on the Evidence tab");

  const searched = await connection.searchDocuments({ dossierId: "EXB", path: "notes/2026-12-08-income.md", query: "Net interest income rose." });
  assert.ok(searched.ok);
  assert.deepEqual(searched.value.candidates.map((c) => [c.documentId, c.where]), [["ceewire:doc-1", "p. 41"], ["ceewire:doc-2", "p. 42"]]);
  const [top] = searched.value.candidates;
  const opened = await connection.readPassage({ documentId: top!.documentId, locator: top!.locator, passage: top!.passage });
  assert.ok(opened.ok);
  assert.equal(opened.value._tag, "Document");
  assert.equal(opened.value._tag === "Document" && opened.value.pages[0]?.highlights.length, 1);

  const elsewhere = await connection.searchDocuments({ dossierId: "NOPE", path: "notes/x.md", query: "x" });
  assert.equal(!elsewhere.ok && elsewhere.error._tag, "DossierNotFound");
});

test("Navigate to source on an Analyst note searches the documents of the companies it names; naming none with a Dossier, it can't search", async () => {
  const researchFolder = temp("capinaut-research-");
  const { dataProviders, calls } = fakeGateway([{ id: "ceewire", passages: 2 }]);
  mkdirSync(join(researchFolder, "notes"), { recursive: true });
  writeFileSync(join(researchFolder, "notes", "idea.md"), "---\nkind: analyst-note\ncompanies:\n  - NOPE\n  - EXB\n---\n\nNet interest income rose.\n");
  writeFileSync(join(researchFolder, "notes", "musing.md"), "---\nkind: analyst-note\ncompanies:\n  - NOPE\n---\n\nRates fall.\n");
  const host = await start({ researchFolder, dataProviders });
  const { connection } = await signedIn(host);
  const found = await connection.findCompany("Example");
  assert.ok(found.ok);
  await connection.createDossier({ issuerId: found.value.matches[0]!.issuerId });
  const idea = keep(connection.watchNote(ANALYST_NOTES, "notes/idea.md"));
  const musing = keep(connection.watchNote(ANALYST_NOTES, "notes/musing.md"));
  await until(() => idea().state.value !== undefined && musing().state.value !== undefined, "the notes");

  const searched = await connection.searchDocuments({ dossierId: ANALYST_NOTES, path: "notes/idea.md", query: "Net interest income rose." });
  assert.ok(searched.ok, JSON.stringify(searched));
  assert.deepEqual(searched.value.candidates.map((c) => c.documentId), ["ceewire:doc-1", "ceewire:doc-2"]);
  assert.equal(calls.find((c) => c.tool === "search_documents")?.args["issuer_id"], "iss-1", "under EXB's issuer");

  const nowhere = await connection.searchDocuments({ dossierId: ANALYST_NOTES, path: "notes/musing.md", query: "Rates fall." });
  assert.equal(!nowhere.ok && nowhere.error._tag, "NoCompanyToSearch");
});

test("ask a Side question over the contract: it runs read-only on the Host's harness and lists as a Side question", async () => {
  const researchFolder = temp("capinaut-research-");
  const host = await start({
    researchFolder,
    harness: fakeClaude([
      { tool: "Write", input: { file_path: "dossiers/EXB/notes/answer.md" }, writeFile: { path: "dossiers/EXB/notes/answer.md", content: "No." } },
      { text: "The annual report says so." },
    ]),
  });
  const { connection } = await signedIn(host);
  const found = await connection.findCompany("Example");
  assert.ok(found.ok);
  await connection.createDossier({ issuerId: found.value.matches[0]!.issuerId });
  mkdirSync(join(researchFolder, "dossiers", "EXB", "notes"), { recursive: true });
  writeFileSync(join(researchFolder, "dossiers", "EXB", "notes", "2026-12-08-valuation.md"), "---\nkind: note\n---\n\n# Valuation\n\nP/B is 0.6x.\n");
  const dossier = keep(connection.watchDossier("EXB"));
  await until(() => (dossier().state.value?.evidence.length ?? 0) === 1, "the note on the Evidence tab");
  const opened = keep(connection.watchNote("EXB", "notes/2026-12-08-valuation.md"));
  await until(() => opened().state.value !== undefined, "the note");

  const context = {
    note: { dossierId: "EXB", path: "notes/2026-12-08-valuation.md", kind: "evidence" as const, title: "Valuation", version: [...opened().state.value!.version] },
    heading: "Valuation",
    selection: { text: "P/B is 0.6x.", from: 32, to: 44 },
    paragraph: "P/B is 0.6x.",
    cites: [],
  };
  const list = keep(connection.watchSessions());
  const started = await connection.askSideQuestion({ dossierId: "EXB", question: "What supports this?", context });
  assert.ok(started.ok);
  const session = keep(connection.watchSession(started.value.sessionId));
  await until(() => session().state.value?.status === "finished", "the Side question to finish");
  const write = session().state.value!.transcript.find((e) => e._tag === "Tool" && e.name === "Write");
  assert.equal(write?._tag === "Tool" && write.status, "denied");
  assert.equal(existsSync(join(researchFolder, "dossiers", "EXB", "notes", "answer.md")), false);
  await until(() => list().state.value?.sessions[0]?.id === started.value.sessionId, "the Side question in the list");
  const listed = list().state.value!.sessions[0]!;
  assert.equal(sessionName(listed.kind), "Side question");
  assert.equal(listed.harness, "claude-code");
  assert.deepEqual(listed.kind, { _tag: "SideQuestion", question: "What supports this?", context });

  const missing = await connection.askSideQuestion({ dossierId: "EXB", question: "Why?", context: { ...context, note: { ...context.note, path: "notes/nope.md" } } });
  assert.equal(!missing.ok && missing.error._tag, "NoteNotFound");
});

test("a note the harness writes shows on the Evidence tab and opens over the contract, credited to its session", async () => {
  const researchFolder = temp("capinaut-research-");
  mkdirSync(join(researchFolder, "methods", "playbooks"), { recursive: true });
  writeFileSync(join(researchFolder, "methods", "quick.md"), "---\nkind: method\nname: Quick look\nplaybooks:\n  - playbooks/valuation.md\n---\n");
  writeFileSync(join(researchFolder, "methods", "playbooks", "valuation.md"), "---\nkind: playbook\nname: Valuation\n---\n");
  const note = '---\nkind: note\nplaybook: "Valuation"\n---\n\n# Valuation\n\nP/B is 0.6x[^s1].\n\n[^s1]: provider=ceewire; doc=d1; page=4\n';
  const host = await start({
    researchFolder,
    harness: fakeClaude([
      {
        tool: "Write",
        input: { file_path: "dossiers/EXB/notes/2026-12-08-valuation.md" },
        writeFile: { path: "dossiers/EXB/notes/2026-12-08-valuation.md", content: note },
      },
    ]),
  });
  const { connection } = await signedIn(host);
  const found = await connection.findCompany("Example");
  assert.ok(found.ok);
  await connection.createDossier({ issuerId: found.value.matches[0]!.issuerId });
  const dossier = keep(connection.watchDossier("EXB"));
  const started = await connection.startSession({ dossierId: "EXB", methodPath: "methods/quick.md", harness: "claude-code" });
  assert.ok(started.ok);
  await until(() => (dossier().state.value?.evidence.length ?? 0) === 1, "the note on the Evidence tab");
  assert.equal(dossier().state.value!.evidence[0]!.latest.path, "notes/2026-12-08-valuation.md");

  const opened = keep(connection.watchNote("EXB", "notes/2026-12-08-valuation.md"));
  await until(() => opened().state.value !== undefined, "the note");
  const view = opened().state.value!;
  assert.equal(view.title, "Valuation");
  assert.equal(view.text, note);
  assert.deepEqual(view.writtenBy, { _tag: "Agent", harness: "claude-code", sessionId: started.value.sessionId });
  assert.deepEqual(view.citations.map((c) => c.id), ["s1"]);
  // The Host checks it through the gateway; this provider doesn't know document d1.
  await until(() => {
    const state = opened().state.value?.citations[0]?.health?.state;
    return state !== undefined && state !== "checking";
  }, "the citation check");
  assert.equal(opened().state.value!.citations[0]!.health?.state, "broken");
  await until(() => dossier().state.value?.citations.broken === 1, "the Dossier's count");

  // The viewer asks for the cited spot; the provider doesn't know the document.
  const read = await connection.readCitation({ dossierId: "EXB", path: "notes/2026-12-08-valuation.md", citationId: "s1" });
  assert.ok(read.ok);
  assert.deepEqual(read.value._tag === "Unavailable" && [read.value.reason, read.value.citation.health?.state], ["notFound", "broken"]);
  const unknown = await connection.readCitation({ dossierId: "EXB", path: "notes/2026-12-08-valuation.md", citationId: "s9" });
  assert.equal(!unknown.ok && unknown.error._tag, "CitationNotFound");

  const missing = keep(connection.watchNote("EXB", "notes/nope.md"));
  await until(() => missing().error !== undefined, "the error");
  assert.equal(missing().error?._tag, "NoteNotFound");
});

test("the analyst edits a note over the contract: view updates, disk follows, and invalid edits are refused", async () => {
  const researchFolder = temp("capinaut-research-");
  const { grant, connection } = await signedIn(await start({ researchFolder }));
  const found = await connection.findCompany("Example");
  assert.ok(found.ok);
  await connection.createDossier({ issuerId: found.value.matches[0]!.issuerId });
  const notes = join(researchFolder, "dossiers", "EXB", "notes"), path = "notes/2026-12-08-valuation.md";
  const note = "---\nkind: note\n---\n\n# Valuation\n\nP/B is 0.6x.\n";
  for (const d of ["notes", "calcs"]) mkdirSync(join(researchFolder, "dossiers", "EXB", d), { recursive: true });
  writeFileSync(join(notes, "2026-12-08-valuation.md"), note);
  writeFileSync(join(researchFolder, "dossiers", "EXB", "calcs", "2026-12-08-valuation.md"), "# Calcs\n");
  const dossier = keep(connection.watchDossier("EXB"));
  await until(() => (dossier().state.value?.evidence.length ?? 0) === 1, "evidence");
  const opened = keep(connection.watchNote("EXB", path));
  await until(() => opened().state.value !== undefined, "note");
  const base = opened().state.value!;
  const at = note.indexOf("0.6x.") + "0.6x.".length;
  const edited = await connection.editNote({ dossierId: "EXB", path, base: base.version, changes: [{ from: at, to: at, insert: " Cheap." }] });
  assert.ok(edited.ok); assert.equal(edited.value.revision, base.revision + 1);
  await until(() => opened().state.value!.revision >= edited.value.revision, "edited view");
  const view = opened().state.value!;
  assert.equal(view.text, note.replace("0.6x.", "0.6x. Cheap."));
  assert.deepEqual(view.authorship.filter((r) => r.author._tag === "Analyst").map((r) => [view.text.slice(r.from, r.to), r.author]), [[" Cheap.", { _tag: "Analyst", device: grant.deviceId }]]);
  await until(() => readFileSync(join(notes, "2026-12-08-valuation.md"), "utf8").includes("Cheap."), "disk");
  assert.match(readFileSync(join(notes, "2026-12-08-valuation.md"), "utf8"), /0\.6x\.<!-- analyst [\d-]+ --> Cheap\.<!-- \/analyst -->/);
  for (const [p, b, c, reason] of [
    ["calcs/2026-12-08-valuation.md", base.version, [], "notEditable"],
    [path, ["00".repeat(32)], [], "unknownVersion"],
    [path, base.version, [{ from: 4, to: 8, insert: "calc" }], "badChanges"],
  ] as const) {
    const res = await connection.editNote({ dossierId: "EXB", path: p, base: [...b], changes: [...c] });
    assert.deepEqual(!res.ok && [res.error._tag, "reason" in res.error && res.error.reason], ["NoteEditRefused", reason]);
  }
});

test("History over the contract: the analyst reads an earlier version and restores it", async () => {
  const researchFolder = temp("capinaut-research-");
  const { grant, connection } = await signedIn(await start({ researchFolder }));
  const found = await connection.findCompany("Example");
  assert.ok(found.ok);
  await connection.createDossier({ issuerId: found.value.matches[0]!.issuerId });
  const notes = join(researchFolder, "dossiers", "EXB", "notes"), path = "notes/2026-12-08-business-model.md";
  const note = "---\nkind: note\n---\n\n# Business model\n\nDUH holds 78% of MICB.\n";
  mkdirSync(notes, { recursive: true });
  writeFileSync(join(notes, "2026-12-08-business-model.md"), note);
  const dossier = keep(connection.watchDossier("EXB"));
  await until(() => (dossier().state.value?.evidence.length ?? 0) === 1, "evidence");
  const opened = keep(connection.watchNote("EXB", path));
  await until(() => opened().state.value !== undefined, "note");
  const at = note.indexOf("MICB.") + "MICB.".length;
  const edited = await connection.editNote({ dossierId: "EXB", path, base: opened().state.value!.version, changes: [{ from: at, to: at, insert: " Cheap." }] });
  assert.ok(edited.ok);

  const history = keep(connection.watchNoteHistory("EXB", path));
  await until(() => history().state.value?.versions.length === 2, "two versions");
  const [mine, original] = history().state.value!.versions;
  assert.deepEqual([mine!.author, mine!.kind, original!.kind], [{ _tag: "Analyst", device: grant.deviceId }, "edited", "created"]);

  const earlier = keep(connection.watchNoteVersion("EXB", path, original!.id));
  await until(() => earlier().state.value !== undefined, "the earlier version");
  assert.equal(earlier().state.value!.text, note);
  assert.equal(earlier().state.value!.latest, false);

  const restored = await connection.restoreVersion("EXB", path, original!.id);
  assert.ok(restored.ok);
  await until(() => history().state.value?.versions.length === 3, "the restore");
  assert.deepEqual(history().state.value!.versions[0]!.restoredFrom?.id, original!.id);
  await until(() => opened().state.value!.text === note, "the note as it was");
  await until(() => !readFileSync(join(notes, "2026-12-08-business-model.md"), "utf8").includes("Cheap."), "disk");

  const missing = await connection.restoreVersion("EXB", path, "nope");
  assert.equal(!missing.ok && missing.error._tag, "NoteVersionNotFound");
});

test("the analyst edits a note while a deep dive rewrites it: both changes survive, with the right marks", async () => {
  const researchFolder = temp("capinaut-research-");
  mkdirSync(join(researchFolder, "methods", "playbooks"), { recursive: true });
  writeFileSync(join(researchFolder, "methods", "quick.md"), "---\nkind: method\nname: Quick look\nplaybooks:\n  - playbooks/valuation.md\n---\n");
  writeFileSync(join(researchFolder, "methods", "playbooks", "valuation.md"), "---\nkind: playbook\nname: Valuation\n---\n");
  const path = "notes/2026-12-08-valuation.md";
  const file = join(researchFolder, "dossiers", "EXB", path);
  const note = '---\nkind: note\nplaybook: "Valuation"\n---\n\n# Valuation\n\nP/B is 0.6x.\n';
  // The session rewrites the whole file from the copy it read before the analyst's edit.
  const rewrite = `${note}\n## Peers\n\nPeers trade at 0.9x.\n`;
  const { grant, connection } = await signedIn(await start({
    researchFolder,
    harness: fakeClaude([
      { tool: "Write", input: { file_path: `dossiers/EXB/${path}` }, writeFile: { path: `dossiers/EXB/${path}`, content: rewrite } },
      { sleep: 1500 },
      { tool: "Read", input: { file_path: `dossiers/EXB/${path}` } },
    ]),
  }));
  const found = await connection.findCompany("Example");
  assert.ok(found.ok);
  await connection.createDossier({ issuerId: found.value.matches[0]!.issuerId });
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, note);
  const dossier = keep(connection.watchDossier("EXB"));
  await until(() => (dossier().state.value?.evidence.length ?? 0) === 1, "evidence");
  const opened = keep(connection.watchNote("EXB", path));
  await until(() => opened().state.value !== undefined, "note");
  const before = opened().state.value!;
  assert.equal(before.removed, false);

  // The analyst's edit, then the deep dive.
  const at = note.indexOf("0.6x.") + "0.6x.".length;
  const edited = await connection.editNote({ dossierId: "EXB", path, base: before.version, changes: [{ from: at, to: at, insert: " Cheap." }] });
  assert.ok(edited.ok);
  const started = await connection.startSession({ dossierId: "EXB", methodPath: "methods/quick.md", harness: "claude-code" });
  assert.ok(started.ok);
  await until(() => opened().state.value!.text.includes("Peers trade"), "the session's rewrite", 10_000);
  // The session's write would have dropped the analyst's text: it was kept, and the note says so.
  await until(() => opened().state.value!.analystTextKept !== undefined, "the note's notice");
  assert.equal(opened().state.value!.analystTextKept!.sessionId, started.value.sessionId);
  assert.ok(opened().state.value!.text.includes("0.6x. Cheap."));
  // The analyst keeps typing against the version they last saw, while the session works.
  const end = note.indexOf("# Valuation") + "# Valuation".length;
  const heading = await connection.editNote({ dossierId: "EXB", path, base: [...edited.value.version], changes: [{ from: end, to: end, insert: " and peers" }] });
  assert.ok(heading.ok);

  await until(() => opened().state.value!.text.includes(" and peers"), "the analyst's second edit");
  const view = opened().state.value!;
  assert.equal(view.text, `---\nkind: note\nplaybook: "Valuation"\n---\n\n# Valuation and peers\n\nP/B is 0.6x. Cheap.\n\n## Peers\n\nPeers trade at 0.9x.\n`);
  const by = (tag: string) => view.authorship.filter((r) => r.author._tag === tag).map((r) => view.text.slice(r.from, r.to));
  assert.deepEqual(by("Analyst"), [" and peers", " Cheap."]);
  assert.match(by("Agent").join(""), /## Peers\n\nPeers trade at 0\.9x\./);
  assert.deepEqual(view.authorship.filter((r) => r.author._tag === "Analyst").map((r) => r.author), [
    { _tag: "Analyst", device: grant.deviceId }, { _tag: "Analyst", device: grant.deviceId },
  ]);
  assert.deepEqual(view.authorship.find((r) => r.author._tag === "Agent")?.author, { _tag: "Agent", harness: "claude-code", sessionId: started.value.sessionId });
  // The session says so too.
  const session = keep(connection.watchSession(started.value.sessionId));
  await until(() => session().state.value?.transcript.some((e) => e._tag === "Notice" && e.text.includes("analyst's text")) === true, "the session's notice");
  // Typed before the notice showed: it stays.
  assert.equal(view.analystTextKept?.sessionId, started.value.sessionId);
  // An edit on the note as it is with the notice clears it.
  const later = await connection.editNote({ dossierId: "EXB", path, base: [...view.version], changes: [{ from: view.text.length, to: view.text.length, insert: "Read it.\n" }] });
  assert.ok(later.ok);
  await until(() => opened().state.value!.analystTextKept === undefined, "the notice cleared");
  // Before the session's next tool call, the file got the analyst's text back.
  await until(() => readFileSync(file, "utf8").includes("Cheap."), "the analyst's text on disk", 10_000);
  assert.match(readFileSync(file, "utf8"), /Peers trade at 0\.9x\./);
});

test("the analyst marks a note reviewed, a session then changes it, and the Evidence tab says so", async () => {
  const researchFolder = temp("capinaut-research-");
  mkdirSync(join(researchFolder, "methods", "playbooks"), { recursive: true });
  writeFileSync(join(researchFolder, "methods", "quick.md"), "---\nkind: method\nname: Quick look\nplaybooks:\n  - playbooks/valuation.md\n---\n");
  writeFileSync(join(researchFolder, "methods", "playbooks", "valuation.md"), "---\nkind: playbook\nname: Valuation\n---\n");
  const path = "notes/2026-12-08-valuation.md";
  const file = join(researchFolder, "dossiers", "EXB", path);
  const note = (status: string) => `---\nkind: note\nplaybook: "Valuation"\nstatus: ${status}\n---\n\n# Valuation\n\nP/B is 0.6x.\n`;
  const { grant, connection } = await signedIn(await start({
    researchFolder,
    harness: fakeClaude([
      // Written from the copy it read before the mark: its front matter still says draft.
      { tool: "Write", input: { file_path: `dossiers/EXB/${path}` }, writeFile: { path: `dossiers/EXB/${path}`, content: `${note("draft")}\nPeers trade at 0.9x.\n` } },
      { sleep: 300 },
      { tool: "Read", input: { file_path: `dossiers/EXB/${path}` } },
    ]),
  }));
  const found = await connection.findCompany("Example");
  assert.ok(found.ok);
  await connection.createDossier({ issuerId: found.value.matches[0]!.issuerId });
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, note("draft"));
  const dossier = keep(connection.watchDossier("EXB"));
  await until(() => (dossier().state.value?.evidence.length ?? 0) === 1, "evidence");
  const opened = keep(connection.watchNote("EXB", path));
  await until(() => opened().state.value !== undefined, "note");

  const marked = await connection.setReview({ dossierId: "EXB", path, base: opened().state.value!.version, status: "reviewed" });
  assert.ok(marked.ok);
  await until(() => opened().state.value!.review !== undefined, "the review");
  const review = opened().state.value!.review!;
  assert.deepEqual([opened().state.value!.status, review.device, review.changedSince], ["reviewed", grant.deviceId, false]);
  // On disk as the analyst's change, with no analyst markers in the front matter.
  await until(() => readFileSync(file, "utf8") === note("reviewed"), "the status on disk");
  // The Host's own write-back isn't read in as a change on disk.
  await new Promise((resolve) => setTimeout(resolve, 200));
  assert.equal(opened().state.value!.review?.changedSince, false);

  const started = await connection.startSession({ dossierId: "EXB", methodPath: "methods/quick.md", harness: "claude-code" });
  assert.ok(started.ok);
  await until(() => dossier().state.value?.evidence[0]?.latest.review?.changedSince === true, "changed since on the Evidence tab", 10_000);
  const latest = dossier().state.value!.evidence[0]!.latest;
  assert.deepEqual([latest.status, latest.review?.version], ["reviewed", review.version]);
  // The session's write keeps the analyst's status, quietly: no notice about kept text.
  await until(() => opened().state.value!.text === `${note("reviewed")}\nPeers trade at 0.9x.\n`, "the session's change");
  assert.equal(opened().state.value!.analystTextKept, undefined);
  await until(() => readFileSync(file, "utf8") === `${note("reviewed")}\nPeers trade at 0.9x.\n`, "the status back on disk", 10_000);

  // ⇧R marks the new version reviewed.
  const again = await connection.setReview({ dossierId: "EXB", path, base: opened().state.value!.version, status: "reviewed" });
  assert.ok(again.ok);
  await until(() => dossier().state.value?.evidence[0]?.latest.review?.changedSince === false, "the line cleared");
  // A file the Dossier doesn't have (calc files are refused as notEditable: review.test.ts).
  const missing = await connection.setReview({ dossierId: "EXB", path: "calcs/x.md", base: opened().state.value!.version, status: "reviewed" });
  assert.equal(!missing.ok && missing.error._tag, "NoteNotFound");
});

test("a note deleted on disk while open shows as removed, refuses edits, and Restore the file puts it back", async () => {
  const researchFolder = temp("capinaut-research-");
  const { connection } = await signedIn(await start({ researchFolder }));
  const found = await connection.findCompany("Example");
  assert.ok(found.ok);
  await connection.createDossier({ issuerId: found.value.matches[0]!.issuerId });
  const path = "notes/2026-12-08-valuation.md";
  const file = join(researchFolder, "dossiers", "EXB", path);
  const note = "---\nkind: note\n---\n\n# Valuation\n\nP/B is 0.6x.\n";
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, note);
  const dossier = keep(connection.watchDossier("EXB"));
  await until(() => (dossier().state.value?.evidence.length ?? 0) === 1, "evidence");
  const opened = keep(connection.watchNote("EXB", path));
  await until(() => opened().state.value !== undefined, "note");
  const base = opened().state.value!;
  rmSync(file);
  await until(() => opened().state.value!.removed, "removed");
  assert.equal(opened().state.value!.text, note, "the last text stays");
  const refused = await connection.editNote({ dossierId: "EXB", path, base: base.version, changes: [{ from: note.length, to: note.length, insert: "x" }] });
  assert.deepEqual(!refused.ok && [refused.error._tag, "reason" in refused.error && refused.error.reason], ["NoteEditRefused", "removed"]);
  const restored = await connection.restoreNote("EXB", path);
  assert.ok(restored.ok);
  await until(() => !opened().state.value!.removed, "restored");
  assert.equal(readFileSync(file, "utf8"), note);
  assert.equal(opened().state.value!.text, note);
  const again = await connection.restoreNote("EXB", path);
  assert.ok(again.ok, "restoring a note that's there does nothing");
  const missing = await connection.restoreNote("EXB", "notes/nope.md");
  assert.equal(!missing.ok && missing.error._tag, "NoteNotFound");
});

test("Use this spot over the connection: the preview, then the fix, which the recheck verifies", async () => {
  const researchFolder = temp("capinaut-research-");
  const providers = fakeGateway([{ id: "ceewire" }]).dataProviders;
  // Document d1 has the figure on p. 85, not on p. 8 where the note cites it.
  const pages: Record<number, string> = { 8: "Contents.", 85: "Loans 33,784." };
  const { connection } = await signedIn(await start({
    researchFolder,
    dataProviders: {
      ...providers,
      readDocument: async (_id, options = {}) => {
        const chosen = options.locator === undefined ? [8, 85] : [Number(options.locator["page"])];
        return { text: chosen.map((p) => `<!-- PAGE:${p} -->\n${pages[p] ?? ""}`).join("\n") };
      },
    },
  }));
  const found = await connection.findCompany("Example");
  assert.ok(found.ok);
  await connection.createDossier({ issuerId: found.value.matches[0]!.issuerId });
  const path = "notes/2026-12-08-valuation.md";
  const file = join(researchFolder, "dossiers", "EXB", path);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, "# Valuation\n\nLoans 33,784.[^s1]\n\n[^s1]: provider=ceewire; doc=d1; page=8; as_of=2026-12-03\n");
  const dossier = keep(connection.watchDossier("EXB"));
  await until(() => (dossier().state.value?.evidence.length ?? 0) === 1, "evidence");
  const opened = keep(connection.watchNote("EXB", path));
  await until(() => opened().state.value?.citations[0]?.markers?.[0]?.health?.state === "toCheck", "the check", 10_000);
  const marker = opened().state.value!.citations[0]!.markers![0]!.key;

  const target = { dossierId: "EXB", path, citationId: "s1", marker, how: { _tag: "UseSpot" } as const };
  const preview = await connection.previewFix(target);
  assert.ok(preview.ok);
  assert.deepEqual([preview.value.file, preview.value.inPlace, preview.value.spot], [path, true, { page: 85 }]);
  const fixed = await connection.fixCitation({ ...target, base: preview.value.base, fingerprint: preview.value.fingerprint });
  assert.ok(fixed.ok);
  assert.equal(fixed.value.path, path);
  await until(() => opened().state.value?.citations[0]?.markers?.[0]?.health?.state === "verified", "the recheck", 10_000);
  await until(() => readFileSync(file, "utf8").includes("page=85"), "the fix on disk");

  // Fixed already: nothing to fix.
  const again = await connection.previewFix(target);
  assert.equal(!again.ok && again.error._tag === "CitationFixRefused" && again.error.reason, "notFlagged");
});

test("the cite picker over the connection: candidates ranked by the figure, a citation added, and a pick fixing a flagged one", async () => {
  const researchFolder = temp("capinaut-research-");
  const providers = fakeGateway([{ id: "ceewire" }]).dataProviders;
  // d1 shows 33,784 on p. 85; d2 doesn't know it.
  const docs: Record<string, Record<number, string>> = { d1: { 8: "Contents.", 85: "Loans 33,784." }, d2: { 1: "Nothing." } };
  const { connection } = await signedIn(await start({
    researchFolder,
    analystName: "Niki",
    dataProviders: {
      ...providers,
      readDocument: async (id, options = {}) => {
        const pages = docs[id.replace(/^.*:/, "")] ?? {};
        const chosen = options.locator === undefined ? Object.keys(pages).map(Number) : [Number(options.locator["page"])];
        return { text: chosen.map((p) => `<!-- PAGE:${p} -->\n${pages[p] ?? ""}`).join("\n") };
      },
    },
  }));
  const found = await connection.findCompany("Example");
  assert.ok(found.ok);
  await connection.createDossier({ issuerId: found.value.matches[0]!.issuerId });
  const path = "notes/2026-12-08-valuation.md";
  const file = join(researchFolder, "dossiers", "EXB", path);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(
    file,
    "# Valuation\n\nLoans 33,784.[^s1] Again 33,784.[^s2]\n\n[^s1]: provider=ceewire; doc=d1; page=85; as_of=2026-12-03\n[^s2]: provider=ceewire; doc=d2; page=1; as_of=2026-12-03\n",
  );
  const dossier = keep(connection.watchDossier("EXB"));
  await until(() => (dossier().state.value?.evidence.length ?? 0) === 1, "evidence");
  const opened = keep(connection.watchNote("EXB", path));
  await until(() => opened().state.value?.citations.find((c) => c.id === "s2")?.markers?.[0]?.health?.state === "broken", "the check", 10_000);

  const offered = await connection.citeCandidates({ dossierId: "EXB", path, before: "Loans were 33,784" });
  assert.ok(offered.ok);
  assert.deepEqual(offered.value.candidates[0], {
    pick: { _tag: "Source", path, citationId: "s1" },
    group: "source",
    title: "d1",
    detail: "p. 85 · [^s1] in 2026-12-08-valuation",
    contains: ["33,784"],
    verified: true,
  });
  assert.equal(offered.value.ownStatement.analyst, "Niki");

  const added = await connection.addCitation({ dossierId: "EXB", path, pick: { _tag: "OwnStatement" } });
  assert.ok(added.ok);
  assert.equal(added.value.label, "a1");

  const marker = opened().state.value!.citations.find((c) => c.id === "s2")!.markers![0]!.key;
  const fixing = await connection.citeCandidates({ dossierId: "EXB", path, fixing: { citationId: "s2", marker } });
  assert.ok(fixing.ok);
  const target = { dossierId: "EXB", path, citationId: "s2", marker, how: { _tag: "Pick", pick: fixing.value.candidates[0]!.pick } } as const;
  const preview = await connection.previewFix(target);
  assert.ok(preview.ok);
  assert.deepEqual([preview.value.moves, preview.value.removed], [{ from: "s2", to: "s1", count: 1 }, ["[^s2]: provider=ceewire; doc=d2; page=1; as_of=2026-12-03"]]);
  const fixed = await connection.fixCitation({ ...target, base: preview.value.base, fingerprint: preview.value.fingerprint });
  assert.ok(fixed.ok);
  await until(() => readFileSync(file, "utf8").includes("Again 33,784.[^s1]"), "the fix on disk");
  assert.doesNotMatch(readFileSync(file, "utf8"), /\[\^s2\]/);
});

test("cite from a document over the connection: a passage of a Bulgarian filing cited into a note, its marker put in, and it verifies", async () => {
  const researchFolder = temp("capinaut-research-");
  const providers = fakeGateway([{ id: "ceewire" }]).dataProviders;
  // DUH's annual report as filed in Bulgarian, with the provider's English translation of each page.
  const pages: Record<number, [string, string]> = {
    8: ["Съдържание.", "Contents."],
    107: ["Банката отчита депозити от клиенти в размер на 617 636 хил. лв.", "The bank reports customer deposits of BGN 617,636 thousand."],
  };
  const { connection } = await signedIn(await start({
    researchFolder,
    dataProviders: {
      ...providers,
      readDocument: async (_id, options = {}) => {
        const chosen = options.locator === undefined ? Object.keys(pages).map(Number) : [Number(options.locator["page"])];
        const text = (i: 0 | 1) => chosen.map((p) => `<!-- PAGE:${p} -->\n${pages[p]?.[i] ?? ""}`).join("\n");
        return { text: text(0), origin: { kind: "as_filed" }, translation: { text: text(1), origin: { kind: "translated", method: "machine" } } };
      },
    },
  }));
  const found = await connection.findCompany("Example");
  assert.ok(found.ok);
  await connection.createDossier({ issuerId: found.value.matches[0]!.issuerId });
  const path = "notes/2026-12-08-business-model.md";
  const file = join(researchFolder, "dossiers", "EXB", path);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(
    file,
    "# Business model\n\nDeposits are the funding base.[^s1]\n\n[^s1]: provider=ceewire; doc=duh-ar-2025; title=\"Годишен доклад 2025\"; page=8; as_of=2026-03-31; redistribution=allowed; origin=as_filed\n",
  );
  const dossier = keep(connection.watchDossier("EXB"));
  await until(() => (dossier().state.value?.evidence.length ?? 0) === 1, "evidence");
  const opened = keep(connection.watchNote("EXB", path));
  await until(() => opened().state.value?.citations.find((c) => c.id === "s1")?.health !== undefined, "the check", 10_000);

  // Selected in the original column of p. 107, as the viewer reads it from the opened s1.
  const quote = "депозити от клиенти в размер на 617 636 хил. лв.";
  const notTranslated = await connection.addCitation({ dossierId: "EXB", path, pick: { _tag: "Passage", path, citationId: "s1", quote: "customer deposits of BGN 617,636 thousand", page: 107 } });
  assert.equal(!notTranslated.ok && notTranslated.error._tag === "AddCitationRefused" && notTranslated.error.reason, "notInDocument");
  const note = opened().state.value!;
  const added = await connection.addCitation({ dossierId: "EXB", path, pick: { _tag: "Passage", path, citationId: "s1", quote, page: 107 } });
  assert.ok(added.ok);
  assert.equal(added.value.label, "s2");
  // Into this note, not being edited: the marker at the end of the paragraph the analyst came from, on the note as they saw it.
  const at = note.text.indexOf("base.[^s1]") + "base.[^s1]".length;
  const marked = await connection.editNote({ dossierId: "EXB", path, base: note.version, changes: [{ from: at, to: at, insert: "[^s2]" }] });
  assert.ok(marked.ok);
  await until(() => readFileSync(file, "utf8").includes("base.[^s1][^s2]"), "the marker on disk");
  assert.match(readFileSync(file, "utf8"), new RegExp(`\\[\\^s2\\]: provider=ceewire; doc=duh-ar-2025; title="Годишен доклад 2025"; page=107; as_of=2026-03-31; redistribution=allowed; origin=as_filed; x_quote="${quote}"`));
  await until(() => opened().state.value?.citations.find((c) => c.id === "s2")?.markers?.[0]?.health?.state === "verified", "s2 verified", 10_000);
});

test("an Analyst note over the connection: written about a company, listed, given companies, deleted and restored", async () => {
  const researchFolder = temp("capinaut-research-");
  const host = await start({ researchFolder });
  const { connection, grant } = await signedIn(host);
  const found = await connection.findCompany("Example");
  assert.ok(found.ok);
  await connection.createDossier({ issuerId: found.value.matches[0]!.issuerId });
  const dossier = keep(connection.watchDossier("EXB"));
  const list = keep(connection.watchAnalystNotes());
  await until(() => list().state.value !== undefined, "the list");

  const made = await connection.createAnalystNote({ companies: ["EXB"] });
  assert.ok(made.ok);
  const { path } = made.value;
  await until(() => dossier().state.value?.yourNotes[0]?.path === path, "Your notes");
  const opened = keep(connection.watchNote(ANALYST_NOTES, path));
  await until(() => opened().state.value !== undefined, "the note");
  const view = opened().state.value!;
  // The Host says who wrote it: the device signed in.
  assert.deepEqual(view.writtenBy, { _tag: "Analyst", device: grant.deviceId });
  const typed = await connection.editNote({ dossierId: ANALYST_NOTES, path, base: view.version, changes: [{ from: view.text.length, to: view.text.length, insert: "# Capital\n" }] });
  assert.ok(typed.ok);
  await until(() => readFileSync(join(researchFolder, path), "utf8").endsWith("# Capital\n"), "the file");
  await until(() => list().state.value!.notes[0]?.title === "Capital", "the title in the list");

  assert.ok((await connection.setNoteCompanies({ path, base: opened().state.value!.version, companies: [] })).ok);
  await until(() => dossier().state.value!.yourNotes.length === 0, "no company");
  assert.ok((await connection.deleteAnalystNote(path)).ok);
  await until(() => list().state.value!.deleted[0]?.path === path && opened().state.value!.removed, "deleted");
  assert.equal(existsSync(join(researchFolder, path)), false);
  assert.ok((await connection.restoreNote(ANALYST_NOTES, path)).ok);
  await until(() => list().state.value!.notes[0]?.path === path, "restored");

  // One written in another editor comes in as it's saved.
  writeFileSync(join(researchFolder, "notes", "idea.md"), "An idea.\n");
  await until(() => list().state.value!.notes.some((n) => n.title === "An idea."), "the note from disk");
  const outside = await connection.deleteAnalystNote("../secrets.md");
  assert.equal(!outside.ok && outside.error._tag, "NoteNotFound");
});

test("a session that gets past the shell check into notes/ can't undo the analyst's notes: their text stays, on disk too, and the change is named the session's", async () => {
  // Each reads as harmless to the check (shell-writes.ts), and writes: the Host's guard holds.
  const mine = "# Deposits\n\nSticky, in my view.\n";
  const cases: Array<{ command: string; text?: string }> = [
    { command: "find notes -name '*.md' | xargs rm" },
    { command: "ls notes/*.md | xargs sed -i.bak 's/Sticky/Flighty/'" },
    { command: "for f in notes/*.md; do echo x > \"$f\"; done", text: `${mine}x\n` },
    { command: "python3 -c \"open('notes/idea.md','w').write('')\"" },
    { command: "python3 - <<'EOF'\nimport os\nos.remove('notes/' + 'idea.md')\nEOF" },
    { command: "find . -name 'idea.md' -exec rm {} \\;" },
    // Keeps the old file's time.
    { command: "printf 'Other.\\n' > /tmp/$$.md; touch -t 202001010000 /tmp/$$.md; python3 -c \"import os,shutil,sys; shutil.move(sys.argv[1], 'no'+'tes/idea.md')\" /tmp/$$.md", text: `${mine}Other.\n` },
  ];
  for (const { command, text = mine } of cases) {
    const researchFolder = temp("capinaut-research-");
    mkdirSync(join(researchFolder, "methods", "playbooks"), { recursive: true });
    writeFileSync(join(researchFolder, "methods", "quick.md"), "---\nkind: method\nname: Quick look\nplaybooks:\n  - playbooks/valuation.md\n---\n");
    writeFileSync(join(researchFolder, "methods", "playbooks", "valuation.md"), "---\nkind: playbook\nname: Valuation\n---\n");
    const file = join(researchFolder, "notes", "idea.md");
    mkdirSync(dirname(file));
    writeFileSync(file, mine);
    const host = await start({ researchFolder, harness: fakeClaude([{ sleep: 1200 }, { tool: "Bash", input: { command }, run: true }, { sleep: 300 }]) });
    const { connection } = await signedIn(host);
    const found = await connection.findCompany("Example");
    assert.ok(found.ok);
    await connection.createDossier({ issuerId: found.value.matches[0]!.issuerId });
    const opened = keep(connection.watchNote(ANALYST_NOTES, "notes/idea.md"));
    await until(() => opened().state.value !== undefined, "the note");
    const started = await connection.startSession({ dossierId: "EXB", methodPath: "methods/quick.md", harness: "claude-code" });
    assert.ok(started.ok);
    const { sessionId } = started.value;
    await until(() => opened().state.value!.analystTextKept !== undefined, `the note's notice: ${command}`, 10_000);
    const view = opened().state.value!;
    assert.equal(view.analystTextKept!.sessionId, sessionId, command);
    assert.deepEqual([view.text, view.removed], [text, false], command);
    // What the session did add is its own.
    const added = view.authorship.filter((r) => r.author._tag === "Agent").map((r) => view.text.slice(r.from, r.to)).join("");
    assert.equal(added, text.slice(mine.length), command);
    await until(() => existsSync(file) && readFileSync(file, "utf8") === text, `the file, written again: ${command}`);
    const session = keep(connection.watchSession(sessionId));
    await until(() => session().state.value?.transcript.some((e) => e._tag === "Notice" && e.text.includes("notes/idea.md")) === true, "the session's notice");
  }
});

test("a Field Note over the connection: captured about a company with no Dossier, made private, deleted and restored; no provider sees its text", async () => {
  const researchFolder = temp("capinaut-research-");
  const { dataProviders, calls } = fakeGateway([{ id: "ceewire" }]);
  const host = await start({ researchFolder, dataProviders });
  const { connection, grant } = await signedIn(host);
  const list = keep(connection.watchFieldNotes());
  await until(() => list().state.value !== undefined, "the list");
  const found = await connection.findCompany("Example");
  assert.ok(found.ok);
  assert.equal(found.value.matches[0]!.dossierId, undefined);
  const note = {
    requestId: newRequestId(), company: { issuerId: found.value.matches[0]!.issuerId }, date: "2026-12-21", happenedAt: "2026-12-21T09:30:00.000Z",
    type: "channel-check" as const, text: "The CFO is leaving in March.", private: true,
  };
  const captured = await connection.captureFieldNote(note);
  assert.deepEqual(captured.ok && captured.value, { dossierId: "EXB", path: "field-notes/2026-12-21-channel-check.md" });
  // Sent again, as after a dropped connection: the same note.
  assert.deepEqual(await connection.captureFieldNote(note), captured);
  await until(() => list().state.value!.notes.length === 1, "the note in the list");
  assert.deepEqual(readdirSync(join(researchFolder, "dossiers/EXB/field-notes"), { recursive: true }), ["private", "private/2026-12-21-channel-check.md"]);

  const path = "field-notes/2026-12-21-channel-check.md";
  const file = join(researchFolder, "dossiers/EXB", path);
  const dossier = keep(connection.watchDossier("EXB"));
  const opened = keep(connection.watchNote("EXB", path));
  await until(() => opened().state.value !== undefined && dossier().state.value !== undefined, "the note");
  assert.deepEqual(opened().state.value!.writtenBy, { _tag: "Analyst", device: grant.deviceId });
  assert.deepEqual([dossier().state.value!.fieldNotes[0]?.title, dossier().state.value!.fieldNotes[0]?.private], ["The CFO is leaving in March.", true]);

  assert.ok((await connection.setPrivate("EXB", path, false)).ok);
  await until(() => opened().state.value!.fieldNote?.private === false && existsSync(file), "no longer private");
  assert.ok((await connection.deleteFieldNote("EXB", path)).ok);
  await until(() => list().state.value!.deleted[0]?.path === path && opened().state.value!.removed, "deleted");
  assert.equal(existsSync(file), false);
  assert.ok((await connection.restoreNote("EXB", path)).ok);
  await until(() => list().state.value!.notes[0]?.path === path && existsSync(file), "restored");

  // Moved in another program: the note follows.
  renameSync(file, join(researchFolder, "dossiers/EXB/field-notes/private/2026-12-21-channel-check.md"));
  await until(() => opened().state.value!.fieldNote?.private === true, "private on disk");
  assert.ok(calls.length > 0);
  assert.doesNotMatch(JSON.stringify(calls), /CFO|March/);
});

test("a session can't read a private Field Note, by any tool; one that isn't private it can, and what it gets past the shell check is put right", async () => {
  const researchFolder = temp("capinaut-research-");
  mkdirSync(join(researchFolder, "methods", "playbooks"), { recursive: true });
  writeFileSync(join(researchFolder, "methods", "quick.md"), "---\nkind: method\nname: Quick look\nplaybooks:\n  - playbooks/valuation.md\n---\n");
  writeFileSync(join(researchFolder, "methods", "playbooks", "valuation.md"), "---\nkind: playbook\nname: Valuation\n---\n");
  writeFileSync(join(researchFolder, "methods", "move.py"), "import os\nos.rename('dossiers/EXB/field-notes/private/2026-12-21-call.md', 'dossiers/EXB/field-notes/2026-12-21-call.md')\n");
  const hidden = "dossiers/EXB/field-notes/private/2026-12-21-call.md";
  const dataDir = temp("capinaut-host-");
  const refused = [
    { tool: "Read", input: { file_path: join(researchFolder, hidden) } },
    { tool: "Grep", input: { pattern: "CFO" } },
    { tool: "Glob", input: { pattern: "**/*.md" } },
    { tool: "Read", input: { file_path: join(dataDir, "disk-versions.json") } },
    ...["cat", "wc -c <", "cp -t dossiers/EXB/.scratch"].map((read) => ({ tool: "Bash", input: { command: `${read} ${hidden}` }, run: true })),
    { tool: "Bash", input: { command: "grep -rh CFO dossiers > dossiers/EXB/found.txt" }, run: true },
  ];
  const allowed = [
    { tool: "Read", input: { file_path: join(researchFolder, "dossiers/EXB/field-notes/2026-12-21-meeting.md") } },
    { tool: "Bash", input: { command: "cat dossiers/EXB/field-notes/*.md > dossiers/EXB/found.txt" }, run: true },
    // A script's own doing: not seen by the check. The file goes back to where the analyst put it.
    { tool: "Bash", input: { command: "python3 methods/move.py" }, run: true },
  ];
  const host = await start({ researchFolder, dataDir, harness: fakeClaude([{ sleep: 300 }, ...refused, ...allowed, { sleep: 300 }]) });
  const { connection } = await signedIn(host);
  const found = await connection.findCompany("Example");
  assert.ok(found.ok);
  await connection.createDossier({ issuerId: found.value.matches[0]!.issuerId });
  const capture = async (type: "call" | "meeting", text: string, isPrivate: boolean) =>
    connection.captureFieldNote({ requestId: newRequestId(), company: { dossierId: "EXB" }, date: "2026-12-21", type, text, private: isPrivate });
  assert.ok((await capture("call", "The CFO is leaving in March.", true)).ok);
  assert.ok((await capture("meeting", "Branches are full.", false)).ok);
  const opened = keep(connection.watchNote("EXB", "field-notes/2026-12-21-call.md"));

  const started = await connection.startSession({ dossierId: "EXB", methodPath: "methods/quick.md", harness: "claude-code" });
  assert.ok(started.ok);
  const session = keep(connection.watchSession(started.value.sessionId));
  await until(() => session().state.value?.status === "finished", "the session", 15_000);
  const tools = session().state.value!.transcript.flatMap((e) => (e._tag === "Tool" ? [e] : []));
  assert.deepEqual(tools.map((e) => e.status), [...refused.map(() => "denied"), ...allowed.map(() => "ok")]);
  assert.match(readFileSync(join(researchFolder, "dossiers/EXB/found.txt"), "utf8"), /Branches are full\./);
  assert.doesNotMatch(readFileSync(join(researchFolder, "dossiers/EXB/found.txt"), "utf8"), /CFO/);
  assert.doesNotMatch(JSON.stringify(session().state.value), /CFO is leaving/);
  // The move is undone, and the session named.
  await until(() => existsSync(join(researchFolder, hidden)) && !existsSync(join(researchFolder, "dossiers/EXB/field-notes/2026-12-21-call.md")), "the note back in private");
  await until(() => opened().state.value?.analystTextKept?.sessionId === started.value.sessionId, "the note's notice");
  assert.equal(opened().state.value!.fieldNote?.private, true);
});

test("what a session's kind may not write is as it was after its shell wrote there, and the session says so; what was written is kept aside", async () => {
  const signed = "---\nkind: thesis\nstatus: signed\nverdict: buy\n---\n\nThe case.\n";
  const files = {
    "thesis.md": signed,
    "thesis-value.md": signed,
    "drafts/thesis-value.md": "My draft.\n",
    "history/thesis-v1.md": signed,
    "decisions/2026-12-01-buy.md": "Bought.\n",
    "notes/2026-12-08-capital.md": "# Capital\n\nStrong.\n",
    "notes/2026-12-08-valuation.md": "# Valuation\n\nCheap.\n",
  };
  // Worked out as it runs, so the check on a command's text can't tell where it writes.
  const python = `
import os, shutil
d = 'dossiers/' + 'EXB/'
def put(path, text): open(d + path, 'w').write(text)
put('thesis.md', open(d + 'thesis.md').read().replace('buy', 'sell'))
open(d + 'thesis-value.md', 'a').write('Added.')
os.remove(d + 'drafts/thesis-value.md')
open('/tmp/' + str(os.getpid()), 'w').write('Old.')
os.utime('/tmp/' + str(os.getpid()), (1577836800, 1577836800))
shutil.move('/tmp/' + str(os.getpid()), d + 'history/thesis-v1.md')
put('decisions/2026-12-01-buy.md', '')
put('thesis-new.md', 'Mine now.')
put('notes/2026-12-08-capital.md', 'Weak.')
os.remove(d + 'notes/2026-12-08-valuation.md')
put('notes/new.md', 'New.')
put('proposals/a.md', 'Proposed.')
`;
  const kinds: ReadonlyArray<SessionKind> = [
    { _tag: "Method", path: "methods/quick.md", name: "Quick look", playbooks: [] },
    { _tag: "ThesisDraft", mandate: { path: "mandates/value.md", name: "Value" }, readsDraft: false, proposalPath: "proposals/a.md" },
    { _tag: "DecisionProposal", action: "add", thesis: { path: "thesis.md", version: 1 }, proposalPath: "proposals/a.md" },
  ];
  await Promise.all(
    kinds.map(async (kind) => {
      const options = { dataDir: temp("capinaut-host-"), researchFolder: temp("capinaut-research-") };
      const before = await start(options);
      const first = await signedIn(before);
      const found = await first.connection.findCompany("Example");
      assert.ok(found.ok);
      await first.connection.createDossier({ issuerId: found.value.matches[0]!.issuerId });
      const dossier = join(options.researchFolder, "dossiers", "EXB");
      for (const [path, text] of Object.entries({ ...files, "proposals/old.md": "" })) {
        mkdirSync(dirname(join(dossier, path)), { recursive: true });
        writeFileSync(join(dossier, path), text);
      }
      first.connection.close();
      await before.stop();
      // No command starts a draft yet: one waiting to run does when the Host starts.
      const id = "s_ofthiskind";
      writeFileSync(
        join(options.dataDir, "sessions", `${id}.json`),
        JSON.stringify({ id, kind, dossierId: "EXB", dossierName: "Example Bank", harness: "claude-code", createdAt: new Date().toISOString(), status: "queued", nextPrompt: "Go.", transcript: [], usage: { inputTokens: 0, outputTokens: 0 } }),
      );
      const host = await start({ ...options, harness: fakeClaude([{ sleep: 1500 }, { tool: "Bash", input: { command: `python3 - <<'EOF'\n${python}EOF` }, run: true }, { sleep: 300 }]) });
      const { connection } = await signedIn(host);
      const session = keep(connection.watchSession(id));
      await until(() => session().state.value?.status === "finished", `${kind._tag} to finish`, 15_000);

      const at = (path: string) => (existsSync(join(dossier, path)) ? readFileSync(join(dossier, path), "utf8") : undefined);
      const own = Object.keys(files).filter((path) => kind._tag !== "Method" || !path.startsWith("notes/"));
      for (const path of own) assert.equal(at(path), files[path as keyof typeof files], `${kind._tag}: ${path}`);
      assert.equal(at("thesis-new.md"), undefined);
      assert.equal(at("proposals/a.md"), "Proposed.");
      // Evidence is a Method's to write.
      assert.equal(at("notes/new.md"), kind._tag === "Method" ? "New." : undefined);
      if (kind._tag === "Method") assert.deepEqual([at("notes/2026-12-08-capital.md"), at("notes/2026-12-08-valuation.md")], ["Weak.", undefined]);

      // Each is said once on the session, and what was written is where it says.
      const notices = session().state.value!.transcript.flatMap((e) => (e._tag === "Notice" && e.text.includes("may not change") ? [e.text] : []));
      for (const path of [...own, "thesis-new.md", ...(kind._tag === "Method" ? [] : ["notes/new.md"])]) {
        assert.equal(notices.filter((text) => text.includes(` ${path}, `)).length, 1, `${kind._tag}: ${path}: ${notices.join("\n")}`);
      }
      assert.match(at(".scratch/undone/thesis.md") ?? "", /verdict: sell/);
      assert.equal(at(".scratch/undone/thesis-new.md"), "Mine now.");
      assert.equal(at(".scratch/undone/history-thesis-v1.md"), "Old.");

      // The Thesis's page says so too, and its history has no change of the session's.
      const thesis = keep(connection.watchNote("EXB", "thesis.md"));
      await until(() => thesis().state.value !== undefined, "the Thesis");
      const view = thesis().state.value!;
      assert.deepEqual([view.text, view.analystTextKept?.sessionId, view.analystTextKept?.undone], [signed, id, { savedAs: ".scratch/undone/thesis.md" }]);
      assert.deepEqual(view.authorship.filter((r) => r.author._tag === "Agent"), []);
      const list = keep(connection.watchSessions());
      await until(() => list().state.value !== undefined, "the list");
      assert.equal(sessionName(list().state.value!.sessions[0]!.kind), { Method: "Quick look", ThesisDraft: "Draft a Thesis · Value", DecisionProposal: "Propose a Decision · Add", SideQuestion: "" }[kind._tag]);
    }),
  );
});

test("a folder with no Mandate gets the examples or a new one, and a draft's proposal opens on the Thesis tab", async () => {
  const researchFolder = temp("capinaut-research-");
  const day = new Date().toISOString().slice(0, 10);
  const path = `dossiers/EXB/proposals/${day}-thesis-proposal-non-banks-growth-v1.md`;
  const content = proposalText("mandates/non-banks-growth-v1.md");
  const host = await start({ researchFolder, harness: fakeClaude([{ tool: "Write", input: { file_path: path, content }, writeFile: { path, content } }]) });
  const { connection } = await signedIn(host);
  const created = await connection.createDossier({ issuerId: "ceewire:iss-1" });
  assert.ok(created.ok, JSON.stringify(created));
  const { dossierId } = created.value;
  const at = path.replace("dossiers/EXB/", "");
  const signed = keep(connection.watchThesis(dossierId));
  const proposal = keep(connection.watchThesis(dossierId, at));
  const library = keep(connection.watchAnalystNotes());
  await until(() => signed().state.value !== undefined && proposal().state.value !== undefined && library().state.value !== undefined, "the Thesis tab");
  assert.deepEqual(signed().state.value, { dossierId, file: "thesis.md", proposals: [], drafts: [], versions: [] });

  const options = async () => {
    const read = await connection.sessionOptions(dossierId);
    assert.ok(read.ok);
    return read.value;
  };
  assert.deepEqual((await options()).mandates, []);
  assert.ok((await connection.addExampleMandates()).ok);
  const made = await connection.createMandate("Small caps: Bulgaria");
  assert.deepEqual(made.ok && made.value, { path: "mandates/small-caps-bulgaria.md" });
  assert.match(readFileSync(join(researchFolder, "mandates/small-caps-bulgaria.md"), "utf8"), /^---\nkind: mandate\nname: "Small caps: Bulgaria"\n---\n\n# Small caps: Bulgaria\n/);
  assert.deepEqual((await options()).mandates.map((m) => m.path).sort(), ["mandates/banks-long-term-quality-value.md", "mandates/non-banks-growth-v1.md", "mandates/small-caps-bulgaria.md"]);
  // It's written in the note editor, and isn't one of the Library's notes.
  const mandate = keep(connection.watchNote(ANALYST_NOTES, "mandates/small-caps-bulgaria.md"));
  await until(() => mandate().state.value !== undefined, "the Mandate");
  const open = mandate().state.value!;
  assert.deepEqual([open.title, open.companies, library().state.value!.notes], ["Small caps: Bulgaria", undefined, []]);
  assert.ok((await connection.editNote({ dossierId: ANALYST_NOTES, path: open.path, base: open.version, changes: [{ from: open.text.length, to: open.text.length, insert: "Only cheap ones.\n" }] })).ok);
  await until(() => readFileSync(join(researchFolder, "mandates/small-caps-bulgaria.md"), "utf8").includes("Only cheap ones."), "the Mandate on disk");
  assert.equal((await fetch(`${host.origin}/mandates/small-caps-bulgaria.md`, { headers: { accept: "text/html" } })).status, (await fetch(`${host.origin}/notes/a.md`, { headers: { accept: "text/html" } })).status);

  const draft = () => connection.draftThesis({ dossierId, mandatePath: "mandates/non-banks-growth-v1.md" });
  const refused = await draft();
  assert.equal(!refused.ok && refused.error._tag, "ThesisDraftRefused");
  mkdirSync(join(researchFolder, "dossiers", dossierId, "notes"), { recursive: true });
  writeFileSync(join(researchFolder, "dossiers", dossierId, "notes/2026-12-08-moat.md"), "---\nkind: note\nplaybook: Moat\nresearch_cutoff: 2026-12-08\n---\n# Moat\n");
  const dossier = keep(connection.watchDossier(dossierId));
  await until(() => dossier().state.value?.evidence.length === 1, "the evidence note");
  assert.deepEqual((await options()).evidence.map((n) => [n.path, n.playbook, n.date]), [["notes/2026-12-08-moat.md", "Moat", "2026-12-08"]]);
  const started = await draft();
  assert.ok(started.ok, JSON.stringify(started));
  await until(() => proposal().state.value!.document !== undefined, "the proposal", 10_000);
  const { document } = proposal().state.value!;
  assert.deepEqual([document!.path, document!.thesis.problems, document!.thesis.mandate?.path, document!.thesis.pillars[0]!.suggested], [at, [], "mandates/non-banks-growth-v1.md", true]);
  await until(() => signed().state.value!.proposals.length === 1, "the proposal in the list");
  assert.deepEqual([signed().state.value!.document, signed().state.value!.proposals[0]!.path, signed().state.value!.proposals[0]!.verdict], [undefined, at, "buy"]);
  // A fix is refused, as on a signed Thesis: a proposal stays as the agent wrote it.
  const fix = await connection.previewFix({ dossierId, path: at, citationId: "s1", how: { _tag: "UseSpot" } });
  assert.equal(!fix.ok && fix.error._tag === "CitationFixRefused" && fix.error.reason, "proposal");

  // Dealt with, it's no longer offered.
  writeFileSync(join(researchFolder, path), content.replace("status: proposed", "status: dismissed"));
  await until(() => signed().state.value!.proposals.length === 0 && proposal().state.value!.document === undefined, "the proposal to go");
});

test("a redraft of an unedited draft replaces its proposal, one of an edited draft waits beside it, and the answers survive both", async () => {
  const researchFolder = temp("capinaut-research-");
  const day = new Date().toISOString().slice(0, 10);
  const [first, second, third] = ["", "-2", "-3"].map((n) => `proposals/${day}-thesis-proposal-non-banks-growth-v1${n}.md`) as [string, string, string];
  const content = proposalText("mandates/non-banks-growth-v1.md");
  const written = (path: string, text: string) => [{ tool: "Write", input: { file_path: `dossiers/EXB/${path}`, content: text }, writeFile: { path: `dossiers/EXB/${path}`, content: text } }];
  // What the agent writes, run by run.
  const runs = [written(first, content), written(second, content.replace("verdict: buy", "verdict: hold")), written(third, content.replace("verdict: buy", "verdict: sell"))];
  const harness = {
    ...fakeClaude(),
    start: (run: Parameters<ReturnType<typeof fakeClaude>["start"]>[0]) => {
      const script = JSON.stringify(runs.shift());
      return makeClaudeCode({ command: [process.execPath, FAKE_CLAUDE], env: { ...process.env, FAKE_CLAUDE_SCRIPT: script, FAKE_CLAUDE_RESUME_SCRIPT: script } }).start(run);
    },
  };
  const host = await start({ researchFolder, harness });
  const { connection } = await signedIn(host);
  assert.ok((await connection.createDossier({ issuerId: "ceewire:iss-1" })).ok);
  assert.ok((await connection.addExampleMandates()).ok);
  mkdirSync(join(researchFolder, "dossiers/EXB/notes"), { recursive: true });
  writeFileSync(join(researchFolder, "dossiers/EXB/notes/2026-12-08-moat.md"), "---\nkind: note\nplaybook: Moat\nresearch_cutoff: 2026-12-08\n---\n# Moat\n");
  const dossier = keep(connection.watchDossier("EXB"));
  await until(() => dossier().state.value?.evidence.length === 1, "the evidence note");
  const tab = keep(connection.watchThesis("EXB"));
  const sessions = keep(connection.watchSessions());
  const session = () => sessions().state.value?.sessions[0];
  const started = await connection.draftThesis({ dossierId: "EXB", mandatePath: "mandates/non-banks-growth-v1.md" });
  assert.ok(started.ok, JSON.stringify(started));
  await until(() => tab().state.value?.proposals.length === 1, "the proposal", 10_000);

  const made = await connection.startThesisDraft("EXB", { _tag: "Proposal", path: first });
  assert.ok(made.ok);
  const draft = made.value.path;
  const desk = keep(connection.watchThesis("EXB", draft));
  const thesis = () => desk().state.value?.document?.thesis;
  const edit = async (change: ThesisEdit) => assert.ok((await connection.editThesisDraft({ dossierId: "EXB", path: draft, edit: change })).ok);
  const answer = () => thesis()?.questions.map((q) => [q.status, q.answer?.text]);
  await edit({ _tag: "SetAnswer", id: "q1", answer: "No: I want 15%" });
  await until(() => desk().state.value?.document?.desk?.redraft?.answers === 1, "an answer to redraft with");
  const redraft = async () => {
    const before = session()?.redraftedAt;
    const asked = await connection.redraftThesis("EXB", draft);
    assert.ok(asked.ok, JSON.stringify(asked));
    assert.equal(asked.value.sessionId, started.value.sessionId);
    await until(() => session()?.status === "finished" && session()?.redraftedAt !== undefined && session()?.redraftedAt !== before, "the redraft", 10_000);
  };
  await redraft();
  await until(() => thesis()?.verdict === "hold", "the draft made from it");
  assert.deepEqual([answer(), thesis()?.fromProposal, tab().state.value!.proposals.map((p) => p.path)], [[["answered", "No: I want 15%"]], first, [first]]);
  await until(() => /verdict: hold[\s\S]*answer: "No: I want 15%"/.test(readFileSync(join(researchFolder, "dossiers/EXB", first), "utf8")), "the proposal on disk");
  await until(() => !existsSync(join(researchFolder, "dossiers/EXB", second)), "the file it came in to go");
  await until(() => desk().state.value?.document?.desk?.redraft?.answers === 0, "no answer left to redraft with");

  await edit({ _tag: "SetField", field: "conviction", value: "high" });
  await edit({ _tag: "SetAnswer", id: "q1", answer: "No: I want 16%" });
  const onDisk = () => readFileSync(join(researchFolder, "dossiers/EXB", draft), "utf8");
  await until(() => onDisk().includes("16%"), "the draft on disk");
  const mine = onDisk();
  await redraft();
  await until(() => tab().state.value!.proposals.length === 2, "the second proposal beside the first");
  assert.equal(onDisk(), mine);
  assert.deepEqual([thesis()?.verdict, thesis()?.conviction, answer()], ["hold", "high", [["answered", "No: I want 16%"]]]);
  assert.equal((session()?.kind as { proposalPath?: string }).proposalPath, third);
  const replaced = await connection.replaceThesisDraft("EXB", third);
  assert.ok(replaced.ok);
  await until(() => thesis()?.verdict === "sell", "the draft replaced");
  assert.deepEqual([answer(), thesis()?.conviction, thesis()?.fromProposal, tab().state.value!.proposals.map((p) => p.path)], [[["answered", "No: I want 16%"]], "low", third, [third]]);
});

test("a Thesis is signed over the connection with the problems it was shown, and a change from outside is offered back", async () => {
  const researchFolder = temp("capinaut-research-");
  const host = await start({ researchFolder });
  const { connection } = await signedIn(host);
  const created = await connection.createDossier({ issuerId: "ceewire:iss-1" });
  assert.ok(created.ok);
  const { dossierId } = created.value;
  assert.ok((await connection.addExampleMandates()).ok);
  const folder = join(researchFolder, "dossiers", dossierId);
  const path = "proposals/2027-01-01-thesis-proposal-non-banks-growth-v1.md";
  mkdirSync(join(folder, "proposals"), { recursive: true });
  writeFileSync(join(folder, path), proposalText("mandates/non-banks-growth-v1.md").replace("against_version: 1\n", ""));
  const proposal = keep(connection.watchThesis(dossierId, path));
  const signed = keep(connection.watchThesis(dossierId));
  const check = () => proposal().state.value?.document?.sign;
  await until(() => check()?.checking === false, "what Sign would do", 10_000);
  const { seen, problems, missing, version } = check()!;
  assert.deepEqual([version, missing, problems.length > 0], [1, [], true]);
  const sign = (withProblems: number) => connection.signThesis({ dossierId, path, seen, withProblems, signer: "Niki" });
  const unconfirmed = await sign(0);
  assert.equal(!unconfirmed.ok && unconfirmed.error._tag === "SignThesisRefused" && unconfirmed.error.reason, "unconfirmed");
  assert.deepEqual([existsSync(join(folder, "thesis.md")), (await connection.restoreSignedThesis(dossierId, "thesis.md")).ok], [false, false]);

  assert.deepEqual(await sign(problems.length), { ok: true, value: { path: "thesis.md", version: 1 } });
  await until(() => signed().state.value?.document?.thesis.signed === true, "the signed Thesis");
  const text = readFileSync(join(folder, "thesis.md"), "utf8");
  assert.match(text, /\nsigned_by: "?Niki"?\n/);
  assert.match(readFileSync(join(folder, path), "utf8"), /\nstatus: accepted/);

  writeFileSync(join(folder, "thesis.md"), text.replace("verdict: buy", "verdict: sell"));
  await until(() => signed().state.value!.document!.changedSinceSigning?.version === 1, "the change to be noticed");
  assert.equal(signed().state.value!.document!.sign?.version, 2);
  assert.ok((await connection.restoreSignedThesis(dossierId, "thesis.md")).ok);
  await until(() => signed().state.value!.document!.changedSinceSigning === undefined, "v1 again");
  assert.equal(readFileSync(join(folder, "thesis.md"), "utf8"), text);
});

test("the next version is drafted and signed over the connection, and v1 is read with the calc row it was signed on", async () => {
  const researchFolder = temp("capinaut-research-");
  const { connection } = await signedIn(await start({ researchFolder }));
  const created = await connection.createDossier({ issuerId: "ceewire:iss-1" });
  assert.ok(created.ok);
  const { dossierId } = created.value;
  assert.ok((await connection.addExampleMandates()).ok);
  const folder = join(researchFolder, "dossiers", dossierId);
  for (const name of ["proposals", "calcs"]) mkdirSync(join(folder, name), { recursive: true });
  writeFileSync(join(folder, "calcs/thesis.md"), thesisCalcs);
  const proposal = "proposals/2027-01-01-thesis-proposal-non-banks-growth-v1.md";
  writeFileSync(join(folder, proposal), proposalText("mandates/non-banks-growth-v1.md").replace("against_version: 1\n", ""));
  const signed = keep(connection.watchThesis(dossierId));
  const sign = async (path: string) => {
    const open = keep(connection.watchThesis(dossierId, path));
    const check = () => open().state.value?.document?.sign;
    await until(() => check()?.checking === false, `what signing ${path} would do`, 10_000);
    return connection.signThesis({ dossierId, path, seen: check()!.seen, withProblems: check()!.problems.length, signer: "Niki" });
  };
  assert.ok((await sign(proposal)).ok);
  const text = readFileSync(join(folder, "thesis.md"), "utf8");
  const draft = await connection.startThesisDraft(dossierId, { _tag: "Signed", path: "thesis.md" });
  assert.ok(draft.ok);
  await until(() => signed().state.value?.drafts.length === 1, "the draft of v2");
  writeFileSync(join(folder, "calcs/thesis.md"), thesisCalcs.replaceAll("13.8", "11.1"));
  const calcs = keep(connection.watchNote(dossierId, "calcs/thesis.md"));
  await until(() => calcs().state.value?.text.includes("11.1") === true, "the calc file changed");
  assert.deepEqual(await sign(draft.value.path), { ok: true, value: { path: "thesis.md", version: 2 } });
  await until(() => signed().state.value?.versions.length === 2, "both versions");

  const path = "history/thesis-v1.md";
  assert.equal(readFileSync(join(folder, path), "utf8"), text);
  const earlier = keep(connection.watchThesis(dossierId, path));
  await until(() => earlier().state.value?.document !== undefined, "v1");
  assert.deepEqual([earlier().state.value!.document!.text, earlier().state.value!.document!.earlier], [text, { version: 1, kept: true }]);
  const then = await connection.readCitation({ dossierId, path, citationId: "c6", asSigned: path });
  assert.equal(then.ok && then.value._tag === "Calc" && then.value.calc.result, "13.8");
  const history = keep(connection.watchNoteHistory(dossierId, "thesis.md"));
  await until(() => history().state.value !== undefined, "its History");
  assert.deepEqual(history().state.value!.versions.filter((v) => v.kind === "signed").map((v) => v.signed), [{ version: 2, path: "thesis.md" }, { version: 1, path }]);
});

test("a Dossier made for a company whose folder already has notes opens with them", async () => {
  const researchFolder = temp("capinaut-research-");
  mkdirSync(join(researchFolder, "dossiers/EXB/notes"), { recursive: true });
  writeFileSync(join(researchFolder, "dossiers/EXB/notes/2026-12-08-moat.md"), "---\nkind: note\nplaybook: Moat\n---\n# Moat\n");
  const { connection } = await signedIn(await start({ researchFolder }));
  const created = await connection.createDossier({ issuerId: "ceewire:iss-1" });
  assert.deepEqual(created, { ok: true, value: { dossierId: "EXB" } });
  const dossier = keep(connection.watchDossier("EXB"));
  await until(() => dossier().state.value?.evidence.length === 1, "the note");
});
