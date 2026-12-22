import { after, test } from "node:test";
import assert from "node:assert/strict";
import { spawn, execFileSync, type ChildProcess } from "node:child_process";
import { once } from "node:events";
import { existsSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { tempDir } from "../../../packages/gateway/test/temp-dir.ts";

const cli = fileURLToPath(new URL("../src/cli.ts", import.meta.url));
const children: Array<ChildProcess> = [];
// Waits for each Host to end, so none writes to a folder the test process removes on exit.
after(() =>
  Promise.all(children.map((child) => {
    if (child.exitCode !== null || child.signalCode !== null) return;
    const ended = once(child, "exit");
    child.kill("SIGTERM");
    return ended;
  })));

const startCli = (dataDir: string, extraArgs: ReadonlyArray<string> = []) =>
  new Promise<{ output: string; child: ChildProcess }>((resolve, reject) => {
    const child = spawn(process.execPath, [
      cli,
      "--port", "0",
      "--name", "test-box",
      "--data-dir", dataDir,
      "--gateway-config", join(dataDir, "no-gateway.json"),
      "--research-folder", join(dataDir, "research"),
      "--temporary",
      ...extraArgs,
    ]);
    children.push(child);
    let output = "";
    child.stdout.on("data", (chunk) => {
      output += String(chunk);
      if (output.includes("Ctrl+C")) resolve({ output, child });
    });
    child.stderr.on("data", (chunk) => (output += String(chunk)));
    child.on("exit", (code) => reject(new Error(`exited ${code}: ${output}`)));
  });

const linkIn = (output: string) => output.match(/http:\/\/127\.0\.0\.1:\d+\/#token=[\w-]+/)?.[0];

test("start prints a one-time link to this machine; link prints another", async () => {
  const dataDir = tempDir("capinaut-cli-");
  const { output } = await startCli(dataDir);
  assert.match(output, /Capinaut Host "test-box" is running on this machine only/);
  assert.match(output, /Data Providers: +none yet\. Finding companies needs .*no-gateway\.json/);
  assert.match(output, /Research folder: +.*research/);
  assert.match(output, /Claude Code: +opus \(effort: medium\)/);
  const first = linkIn(output);
  assert.ok(first, output);
  const again = execFileSync(process.execPath, [cli, "link", "--data-dir", dataDir], { encoding: "utf8" });
  const second = linkIn(again);
  assert.ok(second, again);
  assert.notEqual(first, second);
  assert.equal(new URL(first).origin, new URL(second).origin);
});

test("link without a running Host says how to start one", () => {
  const dataDir = tempDir("capinaut-cli-");
  assert.throws(
    () => execFileSync(process.execPath, [cli, "link", "--data-dir", dataDir], { encoding: "utf8", stdio: "pipe" }),
    (error: { stderr: string }) => error.stderr.includes("Start one with: capinaut-host"),
  );
});

test("a gateway configuration names the Data Providers and the research folder", async () => {
  const dataDir = tempDir("capinaut-cli-");
  const config = join(dataDir, "gateway.json");
  writeFileSync(config, JSON.stringify({
    data_dir: join(dataDir, "gw"),
    research_folder: join(dataDir, "my-research"),
    providers: [{ id: "ceewire", url: "https://mcp.example.com/mcp" }, { id: "capinaut-sec", command: "capinaut-sec" }],
  }));
  const output = await new Promise<string>((resolve, reject) => {
    const child = spawn(process.execPath, [cli, "--port", "0", "--data-dir", dataDir, "--gateway-config", config, "--temporary"]);
    children.push(child);
    let text = "";
    child.stdout.on("data", (chunk) => {
      text += String(chunk);
      if (text.includes("Ctrl+C")) resolve(text);
    });
    child.stderr.on("data", (chunk) => (text += String(chunk)));
    child.on("exit", (code) => reject(new Error(`exited ${code}: ${text}`)));
  });
  assert.match(output, /Data Providers: +ceewire, capinaut-sec/);
  assert.match(output, /Research folder: +.*my-research/);
});

test("an invalid gateway configuration stops the Host with the reason", () => {
  const dataDir = tempDir("capinaut-cli-");
  const config = join(dataDir, "gateway.json");
  writeFileSync(config, JSON.stringify({ providers: [] }));
  assert.throws(
    () => execFileSync(process.execPath, [cli, "--port", "0", "--data-dir", dataDir, "--gateway-config", config, "--temporary"], { encoding: "utf8", stdio: "pipe" }),
    (error: { stderr: string }) => error.stderr.includes("is invalid") && error.stderr.includes("providers"),
  );
});

const refusal = (args: Array<string>) => {
  try {
    execFileSync(process.execPath, [cli, "--port", "0", ...args], { encoding: "utf8", stdio: "pipe" });
  } catch (error) {
    const { status, stderr } = error as { status: number; stderr: string };
    return { status, stderr };
  }
  assert.fail("the Host started");
};

test("a data directory in a temporary directory is refused, with how to fix it", () => {
  const dataDir = tempDir("capinaut-cli-");
  const { status, stderr } = refusal(["--data-dir", dataDir, "--gateway-config", join(dataDir, "none.json")]);
  assert.equal(status, 1);
  assert.match(stderr, /The Host's data directory .*capinaut-cli-.* is inside the temporary directory/);
  assert.match(stderr, /--data-dir \(default ~\/\.capinaut\/host\)/);
  assert.match(stderr, /--temporary/);
});

// The data directory must be lasting for these, so they use one under the user's home that a
// test run creates and removes.
const lastingDataDir = () => {
  const dir = join(homedir(), ".capinaut", `test-host-${process.pid}-${Math.random().toString(36).slice(2)}`);
  after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
};

test("a research folder in a temporary directory is refused, naming where it came from", () => {
  const dataDir = lastingDataDir();
  const research = tempDir("capinaut-research-");
  const flag = refusal(["--data-dir", dataDir, "--gateway-config", join(research, "none.json"), "--research-folder", research]);
  assert.equal(flag.status, 1);
  assert.match(flag.stderr, /The Host's research folder .*capinaut-research-.* is inside the temporary directory/);
  assert.match(flag.stderr, /It comes from --research-folder\./);

  const config = join(research, "gateway.json");
  writeFileSync(config, JSON.stringify({
    data_dir: join(research, "gw"),
    research_folder: join(research, "from-gateway"),
    providers: [{ id: "ceewire", url: "https://mcp.example.com/mcp" }],
  }));
  const fromGateway = refusal(["--data-dir", dataDir, "--gateway-config", config]);
  assert.equal(fromGateway.status, 1);
  assert.match(fromGateway.stderr, /research folder .*from-gateway/);
  assert.match(fromGateway.stderr, /It comes from research_folder in .*gateway\.json\./);
  assert.ok(!existsSync(dataDir), "a refused Host writes nothing");
});

test("model and effort flags override the Claude Code defaults and reject invalid effort levels", async () => {
  const dataDir = tempDir("capinaut-cli-");
  const { output } = await startCli(dataDir, ["--model", "sonnet", "--effort", "high"]);
  assert.match(output, /Claude Code: +sonnet \(effort: high\)/);

  const bad = refusal(["--data-dir", dataDir, "--gateway-config", join(dataDir, "none.json"), "--temporary", "--effort", "turbo"]);
  assert.equal(bad.status, 2);
  assert.match(bad.stderr, /Not an effort level: turbo/);

  const emptyModel = refusal(["--data-dir", dataDir, "--gateway-config", join(dataDir, "none.json"), "--temporary", "--model", "   "]);
  assert.equal(emptyModel.status, 2);
  assert.match(emptyModel.stderr, /--model cannot be empty/);
});
