#!/usr/bin/env node
import { homedir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { linkUrl, openDeviceAuth, readHostFile, startHost } from "@capinaut/engine";

const USAGE = `Usage:
  capinaut-host [start] [--port 7317] [--name <host name>] [--data-dir <dir>]
      Start the Host. It listens on this machine only and prints a one-time sign-in link.
  capinaut-host link [--data-dir <dir>]
      Print a new one-time link for another browser on this machine, while the Host runs.`;

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    port: { type: "string", default: "7317" },
    name: { type: "string" },
    "data-dir": { type: "string", default: join(homedir(), ".capinaut", "host") },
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
  try {
    const host = await startHost({ dataDir, port, webRoot, ...(values.name ? { hostName: values.name } : {}) });
    console.log(`Capinaut Host "${host.hostName}" is running on this machine only (127.0.0.1:${host.port}).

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
