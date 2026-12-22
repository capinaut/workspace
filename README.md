# Capinaut

**T3 Code for fundamental research.** Capinaut is an open-source, local-first workspace where a fundamental analyst researches companies with an agent. The thinking is done by a harness the user already pays for and is signed in to (Claude Code and Codex in v1); Capinaut adds Dossiers, signed Theses, checked click-through citations, re-runnable calculations and event-driven monitoring across the user's own desktops, servers and phone.

It comes with an open contract for financial data, the **Capinaut Data Provider Protocol**, and a free reference provider for US SEC filings, **Capinaut SEC**.

Website: [capinaut.com](https://capinaut.com)

## Status

**Founding spec, first code.** The spec is accepted. The gateway is in progress, and slice 1 of the Workspace is being built ([#27](https://github.com/capinaut/workspace/issues/27)).

- [SPEC.md](SPEC.md): the founding spec: principles, research flow, architecture, plugins, protocol, v1 scope, governance, build order, open questions.
- [GLOSSARY.md](GLOSSARY.md): the domain vocabulary.
- [docs/adr/](docs/adr/): decisions that are hard to reverse.

The spec was worked out in the wayfinder map [CeeWire/ceewire-app#472](https://github.com/CeeWire/ceewire-app/issues/472) and its tickets #473–#492.

## Code

An npm workspaces monorepo (`apps/*`, `packages/*`). TypeScript runs directly in Node.js 22.19 or newer (type stripping; Node 26 LTS recommended, see `.node-version`). Only the web UI has a build step. `npm install` refuses an older Node. The layout is described in [docs/ui/codebase.md](docs/ui/codebase.md).

| Package | What it is |
|---|---|
| [`apps/host`](apps/host) | The headless Host: the engine as a command line, `capinaut-host`. |
| [`apps/web`](apps/web) | The web UI (Vite, React, Tailwind v4, React Compiler). A Host serves it to the browser. |
| [`packages/contracts`](packages/contracts) | The one typed Client–Host contract: Effect Schema shapes and the RPC group. |
| [`packages/client-runtime`](packages/client-runtime) | What every Client shares: sign-in, the connection, snapshot and numbered updates, resume, request ids, display wording. |
| [`packages/tokens`](packages/tokens) | Colours, type and health symbols, shared by the web UI and the iPhone app. |
| [`packages/engine`](packages/engine) | The Host engine. It serves the contract over one WebSocket, holds the devices allowed in, keeps Dossiers in Automerge and runs Harness sessions through its Claude Code adapter. |
| [`packages/gateway`](packages/gateway) | The gateway (spec §3.10): one local Data Provider in front of all of the user's providers. It holds the keys, namespaces ids across providers, records every result in a provenance log, and offers the `calc` tool that writes the Dossier's calculation ledger. |

```sh
npm install
npm run typecheck
npm test
```

### Run a Host

```sh
npm run build   # the web UI, once and after UI changes
npm run host    # prints a one-time link; open it in a browser on this machine
```

The Host listens on `127.0.0.1` only. Each link works once, within an hour.

- **Data Providers:** ⌘K finds companies through the gateway. The Host reads the gateway configuration at `~/.capinaut/gateway.json` (or `--gateway-config <file>`); see [the gateway's README](packages/gateway/README.md#configuration). Without one, the Host runs, and ⌘K says where to add it.
- **Research folder:** each new Dossier also gets `dossiers/<ID>/dossier.md` in the research folder, a readable copy for harnesses. The folder is `--research-folder`, else the gateway configuration's `research_folder`, else `~/capinaut-research`. Existing files are never overwritten.
- **Harness sessions:** **Run a Method** (`R` on a Dossier) runs one of the research folder's Methods (`methods/*.md`, format v0) with Claude Code. The Host spawns your own `claude` CLI in the research folder (`claude -p` with stream-json) and uses only the sign-in `claude` already has; sign in by running `claude` in a terminal on the Host. Capinaut never reads or keeps that sign-in. The session gets your Data Providers through the gateway and nothing else from MCP. The session asks you only about the research, as Needs you cards; tool calls, shell and web included, run without asking. Two limits hold: it can't write outside the company's Dossier in the research folder or to its analyst-only files (`thesis.md`, `decisions/`, `history/`, `field-notes/`), and it's refused private Field Notes. Both are checks on each tool call, not a sandbox ([what they don't cover](docs/ui/slice-2.md#chosen-while-building-slice-2)). At most 3 sessions run at once; more queue. When Claude Code reports a usage limit, the session stops with the reset time and nothing resumes until you choose **Resume** or **Resume at <time>**. Sessions are kept under the Host's data directory in `sessions/`. To start, copy the Harness Pack's `methods/` folder into the research folder, or write your own Methods.
- **The store:** Dossiers live in Automerge documents under the Host's data directory. For another browser, run `node apps/host/src/cli.ts link` while the Host runs. The Host keeps its identity and the devices allowed in under `~/.capinaut/host` (change it with `--data-dir`).
- **Lasting folders only:** the Host refuses to start when its data directory or its research folder is inside a temporary directory (`/tmp`, `/var/tmp`, `$TMPDIR`, and macOS's `/private/var/folders`), where a reboot or a cleanup can wipe it. `--temporary` allows it, for tests and throwaway demos.

To work on the UI with hot reload, keep the Host running and start `npm run dev -w @capinaut/web`. Vite passes the API and the WebSocket through to the Host. Open the Host's link with Vite's port in place of the Host's.

## Disclosure

Capinaut is maintained by the people behind CEEWire, a commercial Data Provider for CEE and Turkey. CEEWire is one optional provider among others and pays the project's running costs. Capinaut is fully usable without it, has no telemetry and no referral tracking. Capinaut is not affiliated with Anthropic or OpenAI.

## Licence

[Apache-2.0](LICENSE). Contributions use DCO sign-off; there is no CLA.
