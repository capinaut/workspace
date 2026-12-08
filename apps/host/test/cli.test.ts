import { after, test } from "node:test";
import assert from "node:assert/strict";
import { spawn, execFileSync, type ChildProcess } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const cli = fileURLToPath(new URL("../src/cli.ts", import.meta.url));
const children: Array<ChildProcess> = [];
after(() => {
  for (const child of children) child.kill("SIGTERM");
});

const startCli = (dataDir: string) =>
  new Promise<{ output: string; child: ChildProcess }>((resolve, reject) => {
    const child = spawn(process.execPath, [
      cli,
      "--port", "0",
      "--name", "test-box",
      "--data-dir", dataDir,
      "--gateway-config", join(dataDir, "no-gateway.json"),
      "--research-folder", join(dataDir, "research"),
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
  const dataDir = mkdtempSync(join(tmpdir(), "capinaut-cli-"));
  const { output } = await startCli(dataDir);
  assert.match(output, /Capinaut Host "test-box" is running on this machine only/);
  assert.match(output, /Data Providers: +none yet\. Finding companies needs .*no-gateway\.json/);
  assert.match(output, /Research folder: +.*research/);
  const first = linkIn(output);
  assert.ok(first, output);
  const again = execFileSync(process.execPath, [cli, "link", "--data-dir", dataDir], { encoding: "utf8" });
  const second = linkIn(again);
  assert.ok(second, again);
  assert.notEqual(first, second);
  assert.equal(new URL(first).origin, new URL(second).origin);
});

test("link without a running Host says how to start one", () => {
  const dataDir = mkdtempSync(join(tmpdir(), "capinaut-cli-"));
  assert.throws(
    () => execFileSync(process.execPath, [cli, "link", "--data-dir", dataDir], { encoding: "utf8", stdio: "pipe" }),
    (error: { stderr: string }) => error.stderr.includes("Start one with: capinaut-host"),
  );
});

test("a gateway configuration names the Data Providers and the research folder", async () => {
  const dataDir = mkdtempSync(join(tmpdir(), "capinaut-cli-"));
  const config = join(dataDir, "gateway.json");
  writeFileSync(config, JSON.stringify({
    data_dir: join(dataDir, "gw"),
    research_folder: join(dataDir, "my-research"),
    providers: [{ id: "ceewire", url: "https://mcp.example.com/mcp" }, { id: "capinaut-sec", command: "capinaut-sec" }],
  }));
  const output = await new Promise<string>((resolve, reject) => {
    const child = spawn(process.execPath, [cli, "--port", "0", "--data-dir", dataDir, "--gateway-config", config]);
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
  const dataDir = mkdtempSync(join(tmpdir(), "capinaut-cli-"));
  const config = join(dataDir, "gateway.json");
  writeFileSync(config, JSON.stringify({ providers: [] }));
  assert.throws(
    () => execFileSync(process.execPath, [cli, "--port", "0", "--data-dir", dataDir, "--gateway-config", config], { encoding: "utf8", stdio: "pipe" }),
    (error: { stderr: string }) => error.stderr.includes("is invalid") && error.stderr.includes("providers"),
  );
});
