#!/usr/bin/env node
import { homedir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import {
  CLAUDE_EFFORT_LEVELS,
  DEFAULT_CLAUDE_EFFORT,
  DEFAULT_CLAUDE_MODEL,
  type ClaudeEffort,
  linkUrl,
  openDeviceAuth,
  readGatewaySetUp,
  readHostFile,
  startHost,
} from "@capinaut/engine";
import { temporaryRootOf } from "./temporary-dir.ts";

const USAGE = `Usage:
  capinaut-host [start] [--port 7317] [--name <host name>] [--analyst <your name>] [--data-dir <dir>]
                       [--gateway-config <file>] [--research-folder <dir>]
                       [--model <model>] [--effort <level>] [--temporary]
      Start the Host. It listens on this machine only and prints a one-time sign-in link.
      --analyst          the name My own statement cites you by (default: your git user.name,
                         else your account name)
      --data-dir         the Host's own data (default ~/.capinaut/host)
      --gateway-config   your Data Providers (default ~/.capinaut/gateway.json)
      --research-folder  the readable copy on disk (default: the gateway's research_folder,
                         else ~/capinaut-research)
      --model            Claude Code model for sessions (default ${DEFAULT_CLAUDE_MODEL})
      --effort           Claude Code effort level: ${CLAUDE_EFFORT_LEVELS.join(", ")} (default ${DEFAULT_CLAUDE_EFFORT})
      --temporary        allow the data directory and the research folder in a temporary
                         directory, for tests and throwaway demos
  capinaut-host link [--data-dir <dir>]
      Print a new one-time link for another browser on this machine, while the Host runs.`;

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    port: { type: "string", default: "7317" },
    name: { type: "string" },
    analyst: { type: "string" },
    "data-dir": { type: "string", default: join(homedir(), ".capinaut", "host") },
    "gateway-config": { type: "string", default: join(homedir(), ".capinaut", "gateway.json") },
    "research-folder": { type: "string" },
    model: { type: "string" },
    effort: { type: "string" },
    temporary: { type: "boolean", default: false },
    help: { type: "boolean", short: "h" },
  },
});

const command = positionals[0] ?? "start";
const dataDir = values["data-dir"];
const webRoot = fileURLToPath(new URL("../../web/dist", import.meta.url));

const isRunning = (pid: number | undefined) => {
  if (pid === undefined) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

const linkBlock = (link: string) => `Open this link in a browser on this machine. It works once, within an hour:

  ${link}
`;

if (values.help === true) {
  console.log(USAGE);
} else if (command === "start") {
  const port = Number(values.port);
  if (!Number.isInteger(port) || port < 0 || port > 65535) {
    console.error(`Not a port: ${values.port}`);
    process.exit(2);
  }
  const effort = values.effort;
  if (effort !== undefined && !(CLAUDE_EFFORT_LEVELS as ReadonlyArray<string>).includes(effort)) {
    console.error(`Not an effort level: ${effort}. Choose one of: ${CLAUDE_EFFORT_LEVELS.join(", ")}`);
    process.exit(2);
  }
  if (values.model !== undefined && values.model.trim() === "") {
    console.error("Not a model: --model cannot be empty");
    process.exit(2);
  }
  const claudeModel = values.model?.trim() ?? DEFAULT_CLAUDE_MODEL;
  const claudeEffort = (effort as ClaudeEffort | undefined) ?? DEFAULT_CLAUDE_EFFORT;
  const gatewayConfigPath = values["gateway-config"];
  let gateway: ReturnType<typeof readGatewaySetUp>;
  try {
    gateway = readGatewaySetUp(gatewayConfigPath);
  } catch (error) {
    console.error(`The gateway configuration ${gatewayConfigPath} is invalid: ${(error as Error).message}`);
    process.exit(1);
  }
  const researchFolder = values["research-folder"] ?? gateway?.researchFolder ?? join(homedir(), "capinaut-research");
  if (values.temporary !== true) {
    const researchFrom =
      values["research-folder"] !== undefined
        ? "--research-folder"
        : gateway?.researchFolder !== undefined
          ? `research_folder in ${gatewayConfigPath}`
          : "the default";
    const places = [
      { what: "data directory", path: dataDir, fix: "Use a lasting folder with --data-dir (default ~/.capinaut/host)" },
      {
        what: "research folder",
        path: researchFolder,
        fix: `It comes from ${researchFrom}. Use a lasting folder there (default ~/capinaut-research)`,
      },
    ];
    for (const { what, path, fix } of places) {
      const root = temporaryRootOf(path);
      if (root === undefined) continue;
      console.error(
        `The Host's ${what} ${path} is inside the temporary directory ${root}, where a reboot or a cleanup can wipe it.\n` +
          `${fix}, or add --temporary for a test or a throwaway demo.`,
      );
      process.exit(1);
    }
  }
  try {
    const host = await startHost({
      dataDir,
      port,
      webRoot,
      researchFolder,
      gatewayConfigPath,
      claudeModel,
      claudeEffort,
      ...(values.name ? { hostName: values.name } : {}),
      ...(values.analyst ? { analystName: values.analyst } : {}),
    });
    const providers =
      gateway === undefined
        ? `none yet. Finding companies needs ${gatewayConfigPath} (see packages/gateway/README.md).`
        : `${gateway.providers.join(", ")} (${gatewayConfigPath})`;
    console.log(`Capinaut Host "${host.hostName}" is running on this machine only (127.0.0.1:${host.port}).
  Data Providers:   ${providers}
  Research folder:  ${researchFolder}
  Claude Code:      ${claudeModel} (effort: ${claudeEffort})

${linkBlock(host.issueLink())}
For another browser later: capinaut-host link
Stop with Ctrl+C.`);
    const stop = () => {
      void host.stop().then(() => process.exit(0));
    };
    process.once("SIGINT", stop);
    process.once("SIGTERM", stop);
  } catch (error) {
    const reason = String((error as { cause?: unknown }).cause ?? error);
    console.error(
      reason.includes("EADDRINUSE")
        ? `Port ${port} is taken. Is a Host already running? Try --port <another>.`
        : `The Host couldn't start: ${reason}`,
    );
    process.exit(1);
  }
} else if (command === "link") {
  const running = readHostFile(dataDir);
  if (running?.port === undefined || !isRunning(running.pid)) {
    console.error("No Host is running with this data directory. Start one with: capinaut-host");
    process.exit(1);
  }
  console.log(linkBlock(linkUrl(`http://127.0.0.1:${running.port}`, openDeviceAuth(dataDir).issueLinkToken())));
} else {
  console.error(USAGE);
  process.exit(2);
}
