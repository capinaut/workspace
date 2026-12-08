import { after, test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync } from "node:fs";
import * as Http from "node:http";
import * as Net from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { connectToHost, signIn, tokenFromHash, type HostConnection } from "@capinaut/client-runtime";
import { sessionProtocols } from "@capinaut/contracts";
import { startHost, type RunningHost } from "../src/host.ts";

const hosts: Array<RunningHost> = [];
const connections: Array<HostConnection> = [];
after(async () => {
  for (const c of connections) c.close();
  for (const h of hosts) await h.stop();
});

const start = async (options: { webRoot?: string } = {}) => {
  const host = await startHost({ dataDir: mkdtempSync(join(tmpdir(), "capinaut-host-")), port: 0, hostName: "test-box", ...options });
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
  const dataDir = mkdtempSync(join(tmpdir(), "capinaut-host-"));
  const first = await startHost({ dataDir, port: 0 });
  const grant = await signIn(first.origin, tokenOf(first.issueLink()));
  if (grant === "refused") throw new Error("refused");
  await first.stop();
  // Same port, but a Host with a fresh data directory: the device is unknown.
  const second = await startHost({ dataDir: mkdtempSync(join(tmpdir(), "capinaut-host-")), port: first.port });
  hosts.push(second);
  const connection = connect(second.origin, grant.sessionSecret);
  await until(() => connection.getSnapshot().status === "refused", "refused");
});

test("the Host serves the web build, with unknown paths falling back to the app", async () => {
  const webRoot = mkdtempSync(join(tmpdir(), "capinaut-web-"));
  mkdirSync(join(webRoot, "assets"));
  writeFileSync(join(webRoot, "index.html"), "<!doctype html><title>Capinaut</title>");
  writeFileSync(join(webRoot, "assets", "app.js"), "console.log(1)");
  const host = await start({ webRoot });
  const index = await fetch(`${host.origin}/`);
  assert.equal(index.status, 200);
  assert.match(await index.text(), /Capinaut/);
  assert.equal(await (await fetch(`${host.origin}/assets/app.js`)).text(), "console.log(1)");
  assert.match(await (await fetch(`${host.origin}/sessions/s1`, { headers: { accept: "text/html" } })).text(), /Capinaut/);
});
