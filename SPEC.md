# Capinaut: founding spec

| | |
|---|---|
| Status | Founding spec, pre-code. Accepted 2026-12-03. |
| Origin | Wayfinder map [CeeWire/ceewire-app#472](https://github.com/CeeWire/ceewire-app/issues/472) and its tickets #473–#492 |
| Licence | Apache-2.0 |
| Vocabulary | [GLOSSARY.md](GLOSSARY.md) |
| Hard-to-reverse decisions | [docs/adr/](docs/adr/) |

**Conventions.** "(#NNN)" after a statement means it was decided or found in ticket NNN of the map (links in the [decision log](#13-decision-log)). Where a later ticket changed an earlier one, the later one is followed and the change is noted. Anything marked **Open** is listed again in [§12](#12-open-questions-and-deferred-items). Domain terms are capitalised as in the glossary (Host, Dossier, Thesis…).

---

## 1. Purpose and principles

### 1.1 What Capinaut is

Capinaut is "T3 Code for fundamental research": an open-source, local-first **Analyst Workspace** where a fundamental analyst researches companies with an agent. It does no reasoning of its own: the thinking is done by a **Harness** (Claude Code, Codex, …) the user already pays for and is signed in to (#472, #480).

The project has two halves (#472, #482):

| Component | Name | What it is |
|---|---|---|
| The workspace | **Capinaut** | Desktop, iPhone and browser Clients over the user's own Hosts. Drives the user's harnesses. |
| The contract | **Capinaut Data Provider Protocol** | An open, versioned spec on MCP that any data vendor can implement for its Regions, with a conformance suite. |
| The reference provider | **Capinaut SEC** | A free provider of US SEC data, so the workspace works out of the box and the protocol is proven open. |

CEEWire is a separate commercial company and one paid Data Provider among others (for CEE & Turkey). It is not part of the open project ([§10](#10-ceewire-the-commercial-data-provider)).

### 1.2 Who it is for

Small investors, individual professionals, small buy-side and boutique shops: everyone priced out of the incumbent terminals. Single user, on their own machines (#472). Team collaboration is roadmap, not v1 (#481), but today's design must not close it off (#483, #487).

### 1.3 Hard rules

These are constraints, not preferences. A change to any of them is a change to the project.

1. **Local-first only.** There is no hosted Capinaut. Harnesses run only on the user's own Hosts; the project never offers or runs Hosts (#472, #487, #490). A hosted workspace is out of scope because it would run harnesses on users' subscriptions on our machines (#472). See [ADR 0001](docs/adr/0001-local-first-harness-driven-no-hosted-workspace.md).
2. **Subscriptions within vendor terms.** Users can use their harness subscriptions, not just API keys. Capinaut spawns the vendor's unmodified, official binary, signed in by the user through the vendor's own flow (#473, #490).
3. **Never touch harness credentials.** Capinaut never reads, stores, syncs or proxies harness tokens, never builds a vendor sign-in, and never calls private vendor endpoints (#473, #474, #480). Harness logins never sync between Hosts (#487). Plugins never see them (#486).
4. **Agent proposes, analyst signs.** Anything the agent wrote is marked as such until accepted. A Thesis becomes live only when the analyst signs it. Changes to a Thesis or Decision from the agent or a plugin are Update Proposals, never direct edits, even when the agent goes around the workspace and writes files (#483, #486, #487).
5. **Provenance is mandatory.** Every figure and claim traces to a source document location, a calculation with recorded inputs, or the analyst's own judgement. Language models narrate; numbers come from data or deterministic calculation (#483). Every fact, passage and price from a Data Provider carries a `source` block (#479).
6. **Privacy first towards providers.** A provider serves data and learns as little as possible: it never learns the user's Coverage or price levels (#479). Field Notes never go to a Data Provider (#483). No telemetry, no referral tracking (#482).
7. **Apache-2.0, for good.** DCO sign-off, no CLA (#472, #482).
8. **User plugins from day one.** Unlike T3 Code, the client is extensible by users from the first release. Our own features ship as plugins; if one can't be, the plugin API has a gap (#480, #486).
9. **Free and unhosted.** Capinaut has no paid tier and the CEEWire subscription is never bundled into one; this is what keeps the Codex permission (#490, #492).

---

## 2. The research flow and domain objects

### 2.1 Stages

Discover → Deep dive (small or full) → Thesis → Decision → Monitor → Revisit. Peer comparison runs across all of them (#483).

| Stage | Analyst | Agent (harness) | Data Providers | What Capinaut adds beyond a plain harness chat |
|---|---|---|---|---|
| Discover | Captures ideas, saves screens | Runs short Methods across lists | Feed, screening data | Idea list; promoting an idea to a deep dive |
| Deep dive | Picks the Method, steers, reads | Runs Playbooks, writes evidence notes, builds the Model | Filings, facts, prices, estimates | Dossier; running Methods; document viewer resolving every citation; pluggable Model |
| Thesis | Edits and signs against a Mandate | Drafts from evidence through the Mandate | none | Structured Thesis + prose + history; nothing changes without sign-off |
| Decision | Action, size, levels | Can test it against Thesis and Model | Prices | Decision log, optional Positions |
| Monitor | Reviews the Inbox | Turns every Event into an Update Proposal or a "no impact" note | Event streams | Event timeline, Field Notes, Inbox first on any device |
| Revisit | Accepts or rejects; kills the Thesis; exits; drops coverage | Drafts revisions | none | Thesis history; Coverage changes |

(#483)

### 2.2 Domain objects

All 13 objects ship in v1, each in a simple form (#481).

| Object | Definition and rules | v1 form (#481) |
|---|---|---|
| **Coverage** | The companies the analyst actively follows. Belongs to an identity, not a device (#483). | Coverage lists |
| **Dossier** | Everything about one company the analyst has researched, covered or not; the hub of the workspace. Adding the company to Coverage moves nothing. Every Event lands in its timeline (#483, [workspace#8](https://github.com/capinaut/workspace/issues/8)). | Folder per Dossier (research folder format) |
| **Method** | A reusable research procedure: an ordered set of **Playbooks**. Depth is a property of the Method (small vs full deep dive); promoting a small deep dive to a full one keeps its evidence (#483). | "Run a Method": parallel deep dives in threads |
| **Mandate** | The investment lens a Thesis is judged against (e.g. "long-term quality value"). Several per analyst. Replaces CEEWire's "investment thesis" (#483). | Example Mandate shipped |
| **Thesis** | The current view on one company against one Mandate: structured part (verdict, valuation, **Pillars**, **Catalysts**, **Kill criteria**), free prose, history. One live Thesis per Dossier and Mandate; live only when signed (#483). Signed versions are milestones in version history (#487). | Structured fields + prose, real sign-off |
| **Model** | Forecasts and valuation, every input sourced or marked as an assumption. Form is pluggable (#483). | Jupyter Model backend; `.xlsx` export |
| **Decision** | buy / add / hold / trim / sell / watch, with size and entry or exit levels, logged with reasons (#483). | Action, size, price, rationale, link to the signed Thesis version acted on |
| **Position** | A holding; optional. No broker sync, no trading (#483). | Entered by hand or CSV import; value from provider prices; plain return; no performance analytics |
| **Event** | Anything new about a covered company, from a Data Provider, a Field Note or a plugin source (#483). | Three v1 sources ([§2.4](#24-monitoring)) |
| **Field Note** | An Event the analyst enters (meetings, calls, channel checks). Stays on the user's devices, never sent to a Data Provider; can be marked "never send to the agent" (off by default) (#483). Voice notes keep the audio as the source (#487). | Typed or voice |
| **Update Proposal** | The agent's (or a plugin's) suggested change to a Thesis after an Event, with sources. Accept, edit then accept, or dismiss (#483). Accepting is a signature (#481). | Inbox card |
| **Inbox** | Where Update Proposals (urgent ones flagged), monitoring errors and conflict items wait. Shown first on opening the app, on any device (#483, #487). | Desktop and iPhone |
| **Idea list** | Candidates from the Idea inbox, saved screens and the provider feed (#483). | List; no screening screen |

### 2.3 Rules across every stage (#483)

- Agent proposes, analyst signs ([§1.3](#13-hard-rules)).
- Hard provenance ([§1.3](#13-hard-rules)).
- Every change records who made it (analyst, agent, plugin, later a colleague), when, and from which device. Objects have stable identifiers (#483, #487).
- Investment memo export with citations resolved (Markdown and PDF in v1, #481).

### 2.4 Monitoring

- **Event-driven, no pre-filter, no budget.** Every Event for a company with a live Thesis goes to the agent (#483).
- **Runs on the user's Monitoring Host** (a desktop left running or a server the user owns, never ours). Providers keep Events in a stream, so the Host catches up when it starts (#483, #487).
- **Subscription limits stop it explicitly.** When a harness limit is hit, monitoring stops with an Inbox error saying which limit, when it resets and how many Events are waiting. Events stay queued (#483).
- **v1 Event sources** (#481): Data Provider Event streams (CEEWire, EDGAR); Field Notes (typed or voice); scheduled `/monitor` runs. Scheduling is modelled on T3 Code's scheduled tasks (#485).
- **Price-level Events** (price crossing analyst-set levels) are computed locally from prices, so levels never leave the user's devices (#479; this changed #483's request for provider-side price-level Events).

---

## 3. Architecture

### 3.1 Overview

```
 Clients (screens)                         Hosts (the user's own machines)
 ┌──────────────┐                          ┌──────────────────────────────────────────┐
 │ Desktop UI   │◄── same process ────────►│ Host engine (TypeScript / Effect 4)      │
 │ (Electron)   │                          │  ├─ Automerge store (full copy)          │
 └──────────────┘                          │  ├─ research folder (readable copy)      │
 ┌──────────────┐   HTTPS/WebSocket,       │  ├─ harness adapters ──► claude, codex   │
 │ iPhone app   │◄─ device-key encrypted ─►│  ├─ gateway ──► Data Providers (MCP)     │
 │ (Expo / RN)  │   over VPN, LAN or relay │  ├─ plugin runtimes (Deno, sandbox-rt)   │
 └──────────────┘                          │  └─ monitoring (Monitoring Host only)    │
 ┌──────────────┐                          └──────────────────────────────────────────┘
 │ Browser      │◄── served by a Host ──►        ▲  sync between Hosts (Automerge)
 └──────────────┘                                ▼
                                           other Hosts: desktops, a headless Linux server
```

### 3.2 Hosts, Clients and the Network (#487)

| Term | Definition |
|---|---|
| **Host** | Runs the engine, the harnesses and the gateway; holds the keys; stores a full copy of the data. A Mac or Windows desktop, or a server the user owns. |
| **Client** | A screen onto a Host: desktop UI, iPhone app, browser. A desktop app is both Host and Client; the iPhone is only a Client. |
| **Network** | All of one user's paired Hosts and Clients. |
| **Monitoring Host** | The one Host that pulls Events and runs monitoring and scheduled tasks. A user setting. |

- **Monitoring Host.** Only it pulls Events and runs monitoring, scheduled tasks and plugin background work. Its position marker in each Event stream syncs. If it is off, nothing takes over; it catches up on start. The role can be moved at any time (#487, #486).
- **Harness sessions.** A session runs on one Host, picked from the phone (default: the Monitoring Host). The transcript syncs everywhere; continuing it happens on the Host where it started (#487).
- **Rented servers.** Supported but not recommended, with a terms warning in the app. Docs recommend an always-on home machine (#487).

### 3.3 Data model and sync

**Requirements** (#487):
- Every Host keeps a full copy. Every change is an operation recording who, when and which device.
- Structured fields merge field by field; prose merges as text. Everything works offline.
- Every item has a version history (Thesis, Mandate, Model, Decision, Dossier, Method, …) that can be browsed and restored. Signed Thesis versions are milestones.
- Model files (notebooks, spreadsheets) are versioned as whole files.
- The research folder (format v0, [§6.2](#62-research-folder-format-v0)) is a readable copy on disk. Harness edits to those files come back in as operations.

**Conflicts** (#487):
- Anything that can merge does so automatically.
- If the same structured field on a Thesis or Decision changed two ways, both versions are kept and a **conflict item** goes to the Inbox. Nothing is resolved silently.

**Agent edits** (#487):
- A harness writing directly to a Thesis or Decision file produces an Update Proposal; the change is not applied.
- Edits to evidence notes, the Model and working files are applied directly and marked as written by the agent.

**Technology: Automerge (automerge-repo) on every Host** (#488). See [ADR 0003](docs/adr/0003-one-typescript-engine-automerge-on-hosts.md).
- Chosen because it keeps both values of a concurrent write to the same field (`getConflicts`), which conflict items need; full history; a per-document layer that scales to thousands of documents.
- Built on top by us:
  - **milestones**: saved points in a document's history (e.g. "signed");
  - **permanent deletion**: rebuild the document without the purged data, retire the old ID, send a signed purge instruction to every Host (Automerge can't delete from history in place);
  - a **binary file store** keyed by content hash.
- Data at rest on Hosts relies on OS disk encryption (FileVault, BitLocker, LUKS).
- Rejected: Yjs (silent last-writer-wins on maps; history only with GC off everywhere); Loro (last-writer-wins maps, no many-document layer; runner-up for its purge tools).
- Later: Ink & Switch's Keyhive/Subduction for end-to-end encrypted sync and access control, once production-ready (currently pre-alpha).

### 3.4 Identity and pairing (#487, #488)

- No project account. Identity is a cryptographic key held on the user's own devices.
- **Device keys:** Ed25519 in the OS key store (Keychain, DPAPI, a locked-down file on servers). Secure Enclave and Windows TPM don't support Ed25519, so hardware keys don't dictate the wire algorithm.
- **Pairing** by QR code or a typed code, then the fastest working route (T3 Code's model). Any device can revoke another.
- Collaboration later means adding other people's identities to the Network.

### 3.5 Connections (#487, #488)

- **One protocol on every route:** HTTPS/WebSocket outside, with an inner connection encrypted and authenticated by device keys (Noise, or mutual TLS with pinned keys: **Open**). This fits the browser Client and lets the iPhone use Apple's HTTPS-only background transfers.
- **Clients hold no replica:** every Client (browser, iPhone, the desktop window) talks to a Host through one typed contract over one WebSocket: subscriptions (a snapshot, then numbered updates, resumable after a drop) and commands. The Host stamps who and which device on every write. Adding a Client, on any route, is one more connection on the same contract ([workspace#10](https://github.com/capinaut/workspace/issues/10)). See [ADR 0010](docs/adr/0010-clients-hold-no-replica.md).
- **Routes**, in order of preference:
  1. **The user's own VPN** (Tailscale-style; also Headscale, WireGuard, ZeroTier) is the main, documented route. It is just the network underneath; no Tailscale API is used, and Tailscale is not embedded (that would force a control server).
  2. The **local network**.
  3. A **relay**: forwards bytes, can't read anything, stores nothing (Syncthing-style). Open source and cheap to self-host; the project runs a small default one, capped by usage, paid for by CEEWire (#482).
- **Browser Client certificate:** on Tailscale, a real certificate for the Host's `*.ts.net` name; otherwise the user's own certificate, or a self-signed one whose fingerprint is confirmed on first visit against the desktop app. Native apps check the Host by device key instead.
- Later: **iroh** (direct peer-to-peer) as an extra route with the same key. Not libp2p (no usable Swift; relay limited by design).

### 3.6 Secrets (#487, #486)

| Secret | Where it lives | Syncs? | Who can read it |
|---|---|---|---|
| Harness logins | Each harness's own store on each Host, created by the vendor's own sign-in flow | **Never** | The harness only. Never Capinaut, never plugins. |
| Data Provider keys | Encrypted store on Hosts | Between Hosts only, end-to-end encrypted | The gateway. **Never plugins**; plugins call providers through the gateway. |
| A provider plugin's own secrets | Encrypted, synced store | Between Hosts | That plugin only |
| Device keys | OS key store per device | Never (one per device) | That device |

- The phone never holds harness logins or provider keys.
- Pinning a provider key to one machine is handled only if a provider turns out to require it (#487).

### 3.7 The phone (#481, #487, #488)

- **Can:** read Dossiers, Theses, notes and transcripts; go through the Inbox (accept or dismiss Update Proposals, resolve conflict items); write Field Notes, typed or voice; start a deep dive or `/monitor` on a chosen Host and watch it run; turn a plugin on or off.
- **Cannot:** edit Thesis text or Models; change Plugin or Network settings beyond on/off; run downloaded plugin code (App Store 2.5.2).
- **Offline:** an encrypted copy of Dossiers, Theses and the Inbox for reading; Field Notes and accept/dismiss queue on the phone and go to a Host on reconnect. A queued proposal that went stale becomes a conflict item.
- **Voice Field Notes:** audio kept as the source; transcribed on the device by default (iOS speech recognition, offline and private); a Transcription plugin can replace this step. The agent sees the transcript; "never send to the agent" applies as usual.
- **No sync engine on the phone:** ready-made snapshots from a Host in an encrypted SQLite (SQLCipher) cache, keys in the Keychain, offline actions as a command queue. Automerge's JS build needs WebAssembly, which Hermes lacks, and the phone doesn't need a replica (#488).
- Foreground-first sync: iOS gives apps only seconds in the background (#488).

### 3.8 Stack per platform (#488)

| Platform | Stack | Distribution |
|---|---|---|
| Host engine | TypeScript on **Effect 4**, on Node. One program: headless on Linux, embedded in the desktop app ("engine + window", never a separate code path). Bundles Deno, `uv`, sandbox-runtime. | npm package and Docker image (headless) |
| Web UI | One **React + TypeScript** codebase, shown in the desktop window and served by Hosts to browsers ([`docs/ui/`](docs/ui/README.md)) | Served by the Host |
| macOS | **Electron**, embedding the engine | Direct download, Developer ID + notarization, Homebrew. **No Mac App Store.** |
| Windows | Electron | Microsoft Artifact Signing (organisation), winget. Microsoft Store later. |
| Linux desktop | Electron, best-effort | AppImage |
| iPhone | **Expo / React Native**; shares contracts and client code with the web UI; declarative views drawn with native components; on-device speech-to-text via Apple's SpeechAnalyzer through a small Expo module copied from T3 Code | App Store and TestFlight |
| Android | Later | |

Why these choices (#488):
- **Electron over Tauri 2:** one Chromium engine everywhere; per-plugin browser sessions with request filters enforce each plugin's declared domains. Tauri 2 can't filter a web view's ordinary requests and renders with three engines. Cost: installers of about 240–400 MB.
- **No Mac App Store:** its sandbox is inherited by child processes, so harness CLIs couldn't read `~/.claude` and similar, and runtime downloads of plugins and Python environments break its rules.
- **Own thin shell, not a fork** of T3 Code or Open Science Desktop (#480); see [ADR 0002](docs/adr/0002-own-thin-shell-not-a-t3-code-fork.md).
- **Reuse from T3 Code (MIT):** the ACP layer, client runtime, desktop backend manager, pairing model, the Expo speech module; with the MIT notice kept and under our own name, as T3 Code's trademark policy requires (#475, #480, #488).
- The **plugin API is plain TypeScript with promises**; plugin authors never need Effect.
- Desktop and Windows signing need a **legal entity** ([§9](#9-name-governance-entity-licence)).

### 3.9 Harness layer and adapters

**Shape** (#480, #490): the engine speaks **ACP** internally. Each supported harness has an adapter into that interface plus a thin per-harness add-on that:
- reads usage and limits from **documented signals only**;
- registers the gateway in the harness's native config where ACP can't pass it (Antigravity);
- runs one-shot structured jobs.

| Harness | Release | Adapter route | Documented usage signals |
|---|---|---|---|
| **Claude Code** | v1 | Our own adapter spawning the user's `claude` CLI: `-p --output-format stream-json`, `--resume` (#480). **No Agent SDK and no `claude-agent-acp`** (#480; this replaced #474's adapter suggestion). | Statusline JSON `rate_limits.five_hour` / `seven_day` used % and reset times; stream-json cost, token usage and `api_retry` on rate limits. Whether `claude -p` emits the rate-limit events is **unverified** (#490). |
| **Codex** | v1 | Codex's documented **app-server** protocol (JSON-RPC) against the user's installed `codex`, using only an existing sign-in (#490). This replaced `codex-acp`, named in #480 and #481, because only app-server exposes plan limits. See [ADR 0007](docs/adr/0007-codex-via-app-server.md). | `account/rateLimits/read`, `account/rateLimits/updated`, `account/read` (plan), `thread/tokenUsage/updated`, `usageLimitExceeded` error (#490) |
| **Antigravity** | v1.x | Native ACP: `agy acp`. Accepts only stdio MCP over ACP, so the gateway is registered in its own `mcp_config.json` (#474, #480). | `/usage` only (#474) |
| **Grok Build** (formerly Cursor, renamed 2026-11-30) | v1.x | Native ACP: `grok agent stdio` (#473, #474, #480) | `/usage` only (#474) |
| Other ACP agents | n/a | Work generically, unsupported (#480) | n/a |

Rules:
- Login always happens inside `claude` / `codex`; first run walks the user through each vendor's own sign-in (#481, #490).
- **Harness adapters are core**, not a plugin point: reviewed against each vendor's terms and contributed through the main repo (#486).
- No request to Anthropic for Agent SDK approval; the CLI route is enough (#480).
- Capinaut leaves web search, running code, planning and context management to the harness (#481).

### 3.10 Gateway

One local Data Provider on each Host, in front of all of the user's providers (#479).

- **Speaks the Capinaut Data Provider Protocol to the harness** and fans out to all configured providers, remote and local (#479).
- **Holds the provider keys**; harnesses and plugins never see them (#479, #486).
- **Records every result** for provenance and the calculation trail (#479).
- **Works around harness MCP limits**, e.g. Antigravity's stdio-only MCP (#479).
- **Offers workspace tools to the agent:** `calc` ([§3.11](#311-calc-and-the-calculation-ledger)) and tools offered by plugins. The gateway is the single route by which plugins reach the agent (#481, #486).
- **Registers plugin-provided Data Providers** (e.g. a local provider over the user's own spreadsheets or CSVs) like any remote provider (#479, #486).
- **On the Monitoring Host, pulls the per-Region Event streams** and filters them against Coverage locally; computes price-level Events locally (#479, #487).
- The Harness Pack can be pointed at the gateway for its CEEWire key instead of an environment variable (#491).

### 3.11 `calc` and the calculation ledger

(#481)

- The gateway gives the agent a **`calc`** tool. Each entry is a formula with named inputs; every input points to a source block or another calc.
- The workspace evaluates the formula itself, deterministically, and stores it in the Dossier's **calculation ledger**. Notes cite the calc id.
- Changing an input re-runs everything that depends on it.
- Bigger work (full Models, scenarios) goes to the built-in **Jupyter Model backend**, which reads and writes the same ledger. Jupyter Models run in sandbox-runtime with the Dossier's Model folder and network off by default (#488).
- A Model exports to `.xlsx` with values, formulas and source references.

### 3.12 Citations and the document viewer

(#481, #479)

The headline v1 feature: checked citations you can click through.
- Every footnote's source block is checked against its provider through `read_document(doc_id, locator)`.
- Footnotes that don't resolve are flagged in the note.
- Each note shows its **citation health**, e.g. "34 of 35 citations verified".
- Clicking a footnote opens the **document viewer** at the cited page or passage, highlighted. When the origin is *translated*, original and translation are shown side by side.

### 3.13 Chart blocks (#481)

- One mechanism replaces generative UI: the **chart block**, a fenced JSON chart spec in a note whose data points cite source blocks or calc ids.
- One built-in Renderer draws it on every Client, the iPhone included (through declarative views). Plugins can add Renderers.
- There are no special "show chart" tools. The chart spec schema is **Open**.

### 3.14 Usage view and session limits (#490, #484)

- Shows only documented signals ([§3.9](#39-harness-layer-and-adapters)). Anything else shows "unknown".
- Default cap: **3 parallel harness sessions per Host**, changeable, to stay within "ordinary, individual usage".
- When a limit is hit, the affected work stops with an explicit error (monitoring: an Inbox error with the limit, reset time and waiting Events) (#483).
- Never reads private endpoints with the user's tokens, which T3 Code does (`api.anthropic.com/api/oauth/usage`, `chatgpt.com/backend-api/wham/usage`) (#474).

---

## 4. Workspace Plugins (#486)

### 4.1 One format

- A **Workspace Plugin** is one package with a manifest. It can contribute any mix of:
  - **content**: Methods, Playbooks, Mandates, skills;
  - **Data Providers**: MCP servers, registered with the gateway;
  - **code** for the extension points.
- Skills in a plugin are installed into harnesses with the Harness Pack installer. A content-only plugin contains no code.
- The **Harness Pack** stays a separate package, for stock harnesses used outside the workspace ([§6](#6-harness-pack-research-folder-format-and-citation-syntax)).
- The manifest schema is **Open**. See [ADR 0005](docs/adr/0005-workspace-plugin-model.md).

### 4.2 Extension points in v1

| Extension point | Examples |
|---|---|
| Data Providers | A local provider over the user's CSVs; CEEWire, Capinaut SEC |
| Event sources | Email forwarding, RSS (after v1) |
| Model backends | Jupyter (v1), spreadsheet (after v1) |
| Transcription | Default on-device transcription |
| Importers | CSV Positions, CEEWire import |
| Exporters | Memo exporter (Markdown, PDF); DOCX later |
| Views | Dossier tab, panel, Inbox card |
| Renderers | Chart block Renderer |
| Commands | None named for v1; broker actions are a user-built example |
| Content | Methods, Playbooks, Mandates, skills |

- Broker sync and trading are not core; users can build them from Importers, Commands and Views (#483, #486).
- **Harness adapters are not an extension point** (core; [§3.9](#39-harness-layer-and-adapters)).

### 4.3 Built-in plugins

Our own features are built-in plugins, preinstalled and signed by the project (#486, #482): CEEWire and Capinaut SEC Data Providers; Jupyter Model backend; default transcription; memo exporter; chart Renderer; flow skills and the owner's Methods; CEEWire import Importer (#491). The spreadsheet Model backend was listed as built-in in #486 but moved after v1 by #481.

The **core** keeps: Dossier, Thesis, Inbox, sync, harness adapters, gateway (#486).

### 4.4 Where code runs

| Part | Runs | Language | Sandbox (#488) |
|---|---|---|---|
| **Host part** (TypeScript/JS) | Own process on every qualifying Host | TypeScript/JavaScript | One **Deno** process per plugin: network limited to declared domains (`--allow-net=host`), declared folders only, no starting programs, no native code. Permission checks can be routed to the Host for decisions and an audit log. |
| **Program plugin** | Own program on every qualifying Host; speaks the plugin interface over stdin/stdout | Any; **Python first-class** (bundled `uv`, one isolated environment per plugin from declared dependencies) | **sandbox-runtime** (Anthropic, Apache-2.0, beta): Seatbelt on macOS, bubblewrap on Linux; declared domains via its proxy; declared folders plus the plugin's `uv` environment. Package installation runs once outside the sandbox and reaches only the package index. **Windows: full-trust warning for now.** Behind our own small interface so it can be swapped. |
| Background work | Monitoring Host only | either | as above |
| **UI part** | Sandboxed web view on desktop and browser Clients | HTML/JS | Per-plugin browser session; no network except declared domains; data only through the plugin API |
| **Declarative view** | Drawn by every Client's own code, including iPhone | n/a (data) | Fixed component set: cards, tables, charts, Markdown, buttons, forms |

- Node's permission model (on/off for network, "does not protect against malicious code") and Bun (none) were rejected for TypeScript sandboxing (#488).
- The installed-plugin list and settings sync across the Network; each Host fetches code at the same pinned commit.
- A plugin declares its requirements (OS, installed apps, hardware) and runs only on Hosts that meet them. If the Monitoring Host doesn't qualify for a plugin's background work, the user is warned and offered to move the role.
- The **browser Client on the phone**, served by the user's Host, runs full plugin UIs; the iPhone app shows declarative views only (App Store 2.5.2).

### 4.5 Permissions and trust

- The manifest declares permissions, approved at install: objects read/written, web domains, folders, starting programs, starting agent jobs, offering tools to the agent.
- **Starting programs (every program plugin) is effectively full trust** and gets a loud warning.
- **Harness logins: never. Data Provider keys: never.** A plugin that is a Data Provider keeps its own secrets in the encrypted synced store, readable only by it.
- **Sign-off rule:** a plugin can only *propose* changes to a Thesis or Decision (Update Proposal). Everything else it writes is applied, marked "written by plugin X", and kept in version history.
- **Agent use:** plugins may start agent jobs through the monitoring queue, labelled with the plugin, subject to the same explicit subscription-limit error; they can't read sessions they didn't start. Plugins may offer tools to the agent only through the gateway.

### 4.6 Plugin data

- Plugins may define their own object types (synced, versioned, authorship recorded) and add fields to core objects under the plugin's own name. They can't change core fields.
- **Uninstall** keeps the data hidden; the dialog says where to find it (Settings → Plugins → Data from removed plugins), where it can be restored by reinstalling, or exported.
- **Delete** is a separate explicit action there: purges the data from every Host and from version history, behind a warning.
- Changes the plugin made to core objects stay, with their "written by plugin X" mark.

### 4.7 Installing, updating, community index

- Install from the desktop **Plugins page** (search the community index, plain-language permissions, one click, installs across the Network), from the index web page via **"Open in Workspace"** links, or from a git URL, folder or npm.
- No store controlled by us; in the spirit of Obsidian's community plugins.
- **Community index:** a public repo (`capinaut/plugins`) plus a web page on the project domain with universal links; each entry pins an exact commit (#482, #486).

| Level | Meaning |
|---|---|
| **Listed** | Automatic checks pass: valid manifest, open-source licence, reproducible build, declared permissions shown. One-click install shows a "not reviewed" warning. |
| **Reviewed** | A human read the source at the pinned commit against the declared permissions. Reviewers are the maintainers plus community reviewers they invite. **Each new pinned version needs a fresh review.** One-click install offers Reviewed by default. |

- Anyone can report a plugin; maintainers can delist one (#482).
- Updates are by choice, with new permissions shown before approval. The plugin API has semantic versions.
- The phone lists, enables and disables plugins; it has no store (App Store 3.2.2).
- **Built-in plugin signing:** an offline root key signs a rotating release key; the app pins the root key (#482).

### 4.8 App Store facts used (checked 2026-12-02, #486)

2.5.2 forbids downloading code that adds or changes features. 4.7 allows HTML5/JS plug-ins only with content filtering, reporting and blocking (4.7.1), no native APIs without permission (4.7.2), consent per data share (4.7.3), an in-app index with universal links to every plugin (4.7.4) and age gating (4.7.5). 3.2.2 forbids App Store-like plugin browsers. The client stack doesn't change this. Running index plugins' UI parts inside the iPhone app under 4.7, after asking Apple, is a later option.

---

## 5. Capinaut Data Provider Protocol (#479)

See [ADR 0004](docs/adr/0004-open-data-provider-protocol-on-stateless-mcp.md).

### 5.1 Why it exists

There is no de-facto financial MCP tool shape and no provenance standard; vendors converge on operations (resolve → statements → filings → read section → search) but not on names, identifiers or citations (#476). A written provenance schema is the protocol's differentiator (#476, #479).

### 5.2 Form

- A written spec plus an open conformance test suite, owned by the open project, Apache-2.0, in repo `capinaut/protocol`, versioned separately from the workspace (#479, #482).
- **Semantic versioning:** new tools, optional capabilities and optional fields are minor; changing or removing core is major. The tool set is a starting base, not fixed.
- Built on **MCP `2026-07-28` (stateless) over Streamable HTTP**, using `outputSchema` / `structuredContent` and `readOnlyHint`.
- Implementable by an outside team (#478, #479).

### 5.3 Entities and identifiers

| Entity | What it is | Owns | Shared keys |
|---|---|---|---|
| **Issuer** | The company | Filings, financial facts, the Dossier | LEI |
| **Listing** | One security on one exchange | Prices | ISIN; MIC + local ticker |

- Provider-specific IDs (CIK, MKK member id, …) are carried alongside.
- Every result echoes the resolved identifiers.

### 5.4 Tools

**Core (8):** every conforming provider implements them.

| Tool | Purpose |
|---|---|
| `describe_provider` | Contract version, Regions, exchanges, capabilities, authentication, licence, privacy declaration |
| `resolve` | Resolve a name or identifier to Issuer/Listing |
| `get_issuer` | Issuer details |
| `list_filings` | Filings for an Issuer |
| `search_documents` | Search; returns passages |
| `read_document` | Read a document by section or page; `read_document(doc_id, locator)` returns the exact cited spot |
| `list_concepts` | Concepts available as facts |
| `get_facts` | Facts as reported |

**Optional capabilities:** declared in `describe_provider`.

| Capability | Tools / meaning |
|---|---|
| Prices | `get_prices` (one Listing, end of day), `get_fx` |
| Estimates | `get_estimates` |
| Events | `list_events` |
| Screening | `screen` |
| Statements | Standardised statements; every figure has origin *computed*, pointing to the as-reported facts it maps from |

Exact input and output schemas per tool are **Open** (to be written in `capinaut/protocol`).

### 5.5 The `source` block

Required on every fact, passage and price:

| Field | Content |
|---|---|
| provider | Which provider |
| document | Document id and URL |
| locator | Page / table / cell / character range |
| dates | Filing date, period, as-of time |
| licence | Licence and redistribution terms |
| **origin** | *as filed*, *extracted*, *computed* (with its inputs), or *translated* (model or human, and which one) |

### 5.6 Conventions

- Explicit unit, currency and scale on every value.
- Periods carry start and end dates, a label (FY2025, Q3 2025) and whether they are cumulative.
- Values come in the reported currency. Conversion only through `get_fx`, marked *computed*. Nothing is silently converted, annualised or restated.
- Original language is kept; translations are marked.
- Position-marker paging, a stated size cap per response, documents read by section or page.

### 5.7 Access

- Each provider declares its authentication: **none** (e.g. local Capinaut SEC), **API key** (bearer) or **OAuth 2.1**.
- One tool list for everyone. Region access is checked inside each call.

### 5.8 Errors

| Error | Meaning |
|---|---|
| `not_entitled` | Call outside the user's Regions; carries the Region and a subscribe URL |
| `not_found` | No such entity or document |
| `unsupported_capability` | Optional capability not offered |
| `rate_limited` | With a retry time |

Errors are typed and surfaced explicitly to the user.

### 5.9 Events

- `list_events` is a **stream per Region** with a position marker.
- The Host pulls it and filters against Coverage locally; the provider never learns the user's Coverage. (#483 had asked for a per-subscriber queue; #479 replaced it with per-Region streams for privacy.)
- Price-level Events are computed locally, not by the provider.

### 5.10 Privacy declaration

- `describe_provider` declares logging, retention and use.
- **Baseline every conforming provider accepts:** queries are used only to serve and bill, and are never sold, shared or used for training.

### 5.11 Topology

- Defined for direct use, as the Harness Pack and third-party MCP clients use it.
- Inside Capinaut the gateway sits in front ([§3.10](#310-gateway)).

### 5.12 Governance of the protocol (#479, #482)

- Changes by **public RFC** with a comment period. Independent provider authors who pass the conformance suite get a vote.
- Commitment to a **neutral home** once there are two or more independent providers.
- After v1 ships and is implemented by CEEWire and Capinaut SEC, propose the provenance block to the **MCP Financial Services Interest Group** (chartered 2026-06-25; "data lineage and citation" in scope; nothing published yet).
- Providers that pass the conformance suite may say "Capinaut-compatible".

### 5.13 Capinaut SEC, the reference provider (#478)

- Apache-2.0, repo `capinaut/provider-sec` (#482).
- Built on **EdgarTools** (MIT) as a library, calling SEC EDGAR's free endpoints from the user's machine. No key, no account, no hosted third party. Auth: none.
- Adds the source block to every result: accession number, document URL, section and character span.
- SEC rules: 10 requests/second per user and a declared User-Agent. SEC material may be redistributed. (What User-Agent it declares is **Open**.)
- Declares **Prices unsupported** (no free US source has them).
- On by default at first run (#481, #482).
- Avoid `sec-edgar-mcp` (AGPL-3.0) (#476).
- **datamule** (John Friedman; the "DataMew" the owner recalled): MIT code, but everything distinctive is hosted and paid, no MCP. Invite it to publish a Datamule provider for the protocol as the first independent provider; optionally a fast path when the user brings their own key. Not the default (#478).
- **ESEF via filings.xbrl.org** stays a possible second reference provider (annual reports only, lags, overlaps CEEWire's Region) (#478).

---

## 6. Harness Pack, research folder format and citation syntax

### 6.1 Harness Pack (#485)

What installs into a **stock harness** used outside the workspace: skills, Data Provider connections and standing instructions. It ships first (#480).

**Contents**
1. **Data Provider connections:** CEEWire (remote, user's key from an environment variable or the gateway, #491) and Capinaut SEC (local, no key).
2. **Flow skills:** `deep-dive` (runs a chosen Method), `thesis` (drafts a Thesis against a Mandate, with the structured fields), `monitor` (Events since the saved position marker → Update Proposals), `decision`, `comps`, `memo` (export).
3. **Content:** the owner's "Banks Research v1" and "Basic Fundamental Research non-banks v1" Methods plus a short version; an example Mandate.
4. **Standing instructions** (an `AGENTS.md` / `CLAUDE.md` section): cite every figure with its source; the agent proposes and the analyst signs; never silently convert or restate numbers.

**Packaging**
- One source repo, `capinaut/harness-pack`, Apache-2.0, semantically versioned and pinned to the protocol's major version (#485, #482).
- Skills use only the open `SKILL.md` standard.
- **Claude Code:** a plugin marketplace listing.
- **Codex, Antigravity, Grok Build, T3 Code:** an installer (`npx <package> install --harness …`; package name **Open**) that copies skills into the harness's folder and writes provider config, prompting for keys.
- **Skills from anywhere:** the installer also adds skills from any git URL or folder (Anthropic `financial-services`, community, the user's own). Nothing assumes ours are the only skills present.
- Updates through the same channels. Offering the CEEWire connector to Anthropic's `financial-services` set is optional.

**Monitoring in the pack:** `/monitor` runs on demand, with ready-made recipes for scheduling it via T3 Code's scheduled tasks or a harness's own scheduler. The pack builds no scheduler; always-on monitoring with an Inbox is a workspace feature.

**Not in v1:** skills served by Data Providers (Claude Code only, beta). Providers stay pure data servers.

**Starting point:** the prototype's `pack/` (throwaway branch `prototype/t3-harness-pack` in ceewire-app) proved workable as-is (#481, #484).

### 6.2 Research folder format v0

(#485, #487)

- One research folder, with **one folder per Dossier**, plain Markdown:
  - `thesis.md`: structured fields at the top, prose below;
  - evidence notes;
  - decisions;
  - Field Notes;
  - an events log with its position marker;
  - the model.
- Inside Capinaut, the research folder is a readable copy of the store on disk; harness edits come back in as operations, and direct edits to Thesis or Decision files become Update Proposals (#487).
- Capinaut adopts this format so Harness Pack users migrate without doing anything (#485). CEEWire's export produces it (#491).
- Exact file names (beyond `thesis.md`), the structured-field syntax and the calc file layout are **Open**; the prototype's `pack/` is the reference.

### 6.3 Citation syntax v0 (#485, #484)

- An inline marker on each figure links to a footnote that holds the full `source` block (provider, document, locator, origin, as-of).
- The skills require it; Capinaut resolves it into the document viewer and citation health.
- In the prototype, it was followed from instructions alone: 179 source blocks across three notes, no bare `[cite-N]` markers (#484).
- The normative text is Harness Pack [`FORMAT.md` §4](https://github.com/capinaut/harness-pack/blob/main/FORMAT.md#4-citation-syntax-v0), with the additions for analyst-written citations decided in [workspace#54](https://github.com/capinaut/workspace/issues/54) ([harness-pack#6](https://github.com/capinaut/harness-pack/issues/6)). Capinaut writes strictly and reads leniently. For orientation only, a footnote-based shape looks like:

```markdown
Net interest margin fell to 4.1%[^s12].

[^s12]: source: provider=ceewire; doc=…; locator=page 34, table 5, cell C7;
        origin=extracted (model …); as-of=2026-11-30
```

### 6.4 What the prototype showed (#484)

Stock T3 Code with a stub Harness Pack (standing instructions, three skills, one stub CEEWire MCP) ran the owner's Playbooks on three companies in parallel; the owner rated the notes good. The comparison mixes harness and model, so it shows feasibility, not superiority. **Gaps Capinaut must fill**, which drive v1:
1. validated citations that open the cited page, from provider `source` blocks;
2. a re-runnable calculation trail;
3. Thesis and Update Proposal objects with real sign-off (an unanchored harness deny rule blocked the first note);
4. monitoring as a system (Event stream, Monitoring Host, Inbox, triggers);
5. a real provider with cross-company tools and prices, so the agent isn't pushed to the web;
6. usage display from documented signals.

---

## 7. v1 scope

### 7.1 In v1 (#481)

The whole buy-side loop, end to end, with a minimal version of each stage. Its value is in the #484 gaps, not in matching CEEWire's feature list.

| Area | v1 |
|---|---|
| Stages | All six. Discover = Coverage list, Idea list, company lookup through providers. No screening screen (screening stays a provider capability). |
| Objects | All 13, simple forms ([§2.2](#22-domain-objects)) |
| Harnesses | Claude Code (direct CLI adapter), Codex (app-server, per #490) |
| Headline | Checked click-through citations, citation health, document viewer ([§3.12](#312-citations-and-the-document-viewer)) |
| Calculations | `calc` + calculation ledger; Jupyter Model backend; `.xlsx` export |
| Sign-off | Thesis sign-off, Update Proposals, Inbox, conflict items |
| Monitoring | Provider Event streams (CEEWire, EDGAR), Field Notes (typed/voice), scheduled `/monitor`, on the Monitoring Host |
| Charts | Chart blocks with one built-in Renderer |
| Memo export | Markdown and PDF from the signed Thesis, its Pillars and the cited notes, footnotes kept |
| Plugins | Plugin system, ten extension points, desktop Plugins page with community index, built-in plugins ([§4.3](#43-built-in-plugins)) (#486) |
| Platforms | macOS, Windows, iPhone, Linux headless Host, browser Client; Linux desktop best-effort (#488) |
| Network | Pairing by QR, VPN/LAN/relay, Automerge sync, Monitoring Host (#487, #488) |
| Usage | Usage view from documented signals; 3 sessions/Host default (#490) |

### 7.2 First run (desktop, under 10 minutes to a first deep dive) (#481, #482, #490)

1. Find the installed harness CLIs; walk the user through each vendor's own sign-in. Show the disclosures ([§8.3](#83-first-run-disclosures)).
2. Add providers: listed by Region, from those that pass the conformance suite; Capinaut SEC on by default; CEEWire optional, marked "built by the maintainers' company".
3. Install the Harness Pack's skills, plus example Methods and a Mandate.
4. Create the first Coverage list.
5. Pair the phone by QR.

### 7.3 What happens to CEEWire's features (#481)

| CEEWire | Capinaut v1 |
|---|---|
| Notes and links between them | Markdown links in the research folder |
| Playbooks and workflows | Methods |
| Company research workflow (Playbooks in parallel) | "Run a Method": parallel deep dives in threads |
| Tracked theses | Thesis + monitoring |
| Watchlists | Coverage and Idea lists |
| Document viewer with citations | Citation viewer |
| Calculation ledger | `calc` |
| Generative UI chart tools | Chart blocks |
| PDF reports | Memo exporter |

- **Dropped:** CEEWire's own agent loop, model catalogue and chat completions (the harness does this); team and organisation sharing; the datasets extraction screens (they become the provider's job).
- **Left to the harness:** web search, running code, planning, context management.
- No CEEWire code moves into Capinaut; Capinaut reimplements in TypeScript (#491).

### 7.4 Not in v1

- Push notifications (roadmap).
- Plugin web UIs inside the iPhone app (#486).
- Windows plugin sandboxing (full-trust warning instead) (#488).
- Mac App Store, Microsoft Store, Android (#488).
- Skills served by Data Providers (#485).
- Spreadsheet Model backend (#481; #486 had listed it as a built-in).

### 7.5 Roadmap after v1 (map Notes, #481, #488)

| Item | Notes |
|---|---|
| Antigravity and Grok Build adapters | v1.x, same adapter interface |
| Email forwarding Event source, then RSS | As Event source plugins |
| Spreadsheet Model backend (built-in) | Engine and file format **Open** |
| DOCX memo export | Exporter plugin |
| Knowledge-graph view | |
| Clip browser extension | As a plugin |
| Team collaboration | Add other identities to the Network |
| Push notifications to the phone | For urgent Update Proposals. Only the App Store publisher's key can send pushes, so a small project-run sender that sees only encrypted content and stores nothing; paid by CEEWire |
| iroh route | Direct peer-to-peer reusing the device key |
| Keyhive/Subduction | End-to-end encrypted sync, once production-ready |
| Android; Microsoft Store | |
| Windows plugin sandboxing | Once sandbox-runtime's Windows support matures |

---

## 8. Terms of service and disclosures

### 8.1 Per-harness verdicts

Prior findings #460 and #461 judged a *CEEWire-run* service; #473 re-judged them for a local open-source app, and #490 settled Codex and Claude for Capinaut as designed.

| Harness | Verdict | Conditions | Source |
|---|---|---|---|
| Claude Code | **Conditional** | Unmodified `claude` binary signed in with the user's own subscription is permitted. Banned: in-app Claude login, routing requests through users' plans, collecting credentials. Agent SDK on a claude.ai login needs Anthropic's approval (we don't use it). "Running Claude Code in your products" formally asks for acceptance of the Commercial Terms (to settle with Anthropic). | #473, #490 |
| Claude Pro/Max for professional use in the EEA and Switzerland | **Not allowed** | Consumer Terms §11 "Non-commercial use only". The workspace tells the user; the user decides (Team, Enterprise or API key for professional use). | #473, #490 |
| Codex | **Allowed** | OpenAI: a "local or open-source application using Codex app-server authentication … can continue using it". Not allowed: hosting it, or a paid or remotely hosted app. Personal plans allow commercial use. | #473, #490 |
| The optional CEEWire upsell vs Codex | **Unclear, probably fine** | "Commercial" undefined; OpenAI draws the line at a "paid or remotely hosted app". Keep CEEWire optional and separate, never bundled. | #490, #492 |
| Antigravity | **Allowed** | Terms permit "wrapping it with a third-party UI (e.g., via agent client protocol)" and headless use. No token access, no raw model proxy, no shared logins. | #473 |
| Grok Build | **Allowed with conditions** | Headless `grok -p` and ACP `grok agent stdio` are documented for use from other apps. No account sharing. AUP bans "unauthorized" automated access (documented interfaces are not) and has a securities-advice clause. | #473 |

Precedents: OpenAI's directory lists T3 Code, OpenCode, OpenClaw and Pi as open-source integrations (#490). T3 Code goes further than our rules (Agent SDK, holds Codex and Grok sign-ins) (#473).

### 8.2 Rules that keep us within terms

- Free, local, Apache-2.0, never hosted; harnesses only on the user's own Hosts; the iPhone controls a Host remotely (#490).
- Unmodified official binaries; the user's own sign-in inside the harness; no token handling; no proxying of model calls; no private endpoints (#473, #474, #480).
- Harness logins never sync between Hosts (#487).
- Default cap of 3 parallel harness sessions per Host (#490).
- CEEWire is an optional, separate first-run step; its provider is a removable built-in plugin (#490).
- Rented-server Hosts carry an in-app terms warning (#487).

### 8.3 First-run disclosures

(#490, #482)

The first run tells users:
- they use their own account and its limits, and Capinaut never sees their credentials;
- Pro/Max is non-commercial in the EEA and Switzerland, and the user decides;
- vendors may throttle heavy automated use;
- Capinaut is not affiliated with Anthropic or OpenAI;
- CEEWire is built by the maintainers' company (at the provider step).

### 8.4 Actions for the foundation (#490)

- Apply for OpenAI's open-source directory listing, disclosing the CEEWire link.
- Open an Anthropic Console account or email Anthropic sales to settle the Commercial Terms point.
- Keep a build without CEEWire ready in case either vendor objects.

---

## 9. Name, governance, entity, licence

### 9.1 Name (#482)

- **Capinaut** (capital + captain + -naut): a brand separate from CEEWire, so the protocol stays neutral for other providers and the name reaches users outside CEE.
- Family: **Capinaut** (workspace), **Capinaut Data Provider Protocol**, **Capinaut SEC**.
- CEEWire appears only as the maintainer's company and as one provider among others.
- **Condition (Open):** a manual TMview search for Capinaut and Kapinaut in classes 9, 35, 36 and 42 must come back clear (automated EU checks timed out). If it finds a conflict the name reopens; fallback **Prospecteer**. (Equinaut was preferred but is taken.)

### 9.2 Legal entities (#482)

| Entity | Role |
|---|---|
| **The foundation**: a Bulgarian private-benefit foundation (фондация в частна полза) under ЗЮЛНЦ | Owns the name, domain, GitHub org, trademark and signing keys. Owner is sole founder and manager (Art. 33, 35, 36), with a successor named in the founding act. About €13 online registration plus notary; annual financial statements published. Bylaws lock trademark, domain and keys to the open-source purpose (not sellable, not even to CEEWire) and require CEEWire's funding to be disclosed yearly. Becomes public-benefit, with a real board and seats for independent provider authors, once there are people to fill it. |
| **CEEWire EOOD**: a separate Bulgarian single-owner company | The paid data business, created when the Data Provider starts charging. A non-profit may not run it (Art. 3). |

Rejected: Estonian MTÜ (cost, 2 members, banking), Estonian SA (about 4 people), Estonian OÜ (assets can't be locked; risk of taxable presence in Bulgaria), umbrella foundations Commonhaus/SFC/OSC (none will be the Apple or Microsoft publisher). See [ADR 0006](docs/adr/0006-foundation-ownership-and-separate-ceewire.md).

### 9.3 What the foundation holds; signing (#482, #488)

- Domain (capinaut.com, capinaut.dev), GitHub org `capinaut`, EU trademark.
- Apple Developer account (Developer ID, notarization, App Store, later APNs; $99/yr; free D-U-N-S number).
- Microsoft Artifact Signing (about $10/month; requires an organisation in the EU). If it refuses a new entity (one April 2026 page asks for 3 years of tax history; current docs don't), use SignPath Foundation's free open-source signing, then a paid certificate as last resort. Windows doesn't block v1.
- Built-in plugin signing key (offline root key → rotating release key; app pins the root).
- **Signing only in CI**, on release tags, with a second maintainer's approval in a protected GitHub environment.
- **At least two people** can reach each key; before a board exists, the second is a trusted person.

### 9.4 Trademark (#482)

- EU trademark (EUIPO Fast Track), classes 9 and 42, €900, **filed in the owner's name** as soon as the name clears, then transferred to the foundation for free. Domains registered the same day. SME Fund closed for 2026; CEEWire can apply in 2027.
- Policy: code is free to fork, but forks must rename; plugins and providers may call themselves "X for Capinaut"; providers passing the conformance suite may say "Capinaut-compatible".

### 9.5 Licence and contributions (#482)

- Apache-2.0 for the workspace, protocol, provider, Harness Pack, for good.
- **DCO sign-off, no CLA.**
- **Workspace:** maintainer-led; the owner is lead maintainer; public roadmap; maintainership through sustained contributions.
- **Protocol:** public RFCs ([§5.12](#512-governance-of-the-protocol-479-482)).
- **Owed to T3 Code and Open Science Desktop** for copied MIT code: the MIT notice, our own name, and an "unofficial" statement where T3 Code's trademark policy requires it (#475, #480).

### 9.6 Repositories: GitHub org `capinaut` (#482)

| Repo | Contents |
|---|---|
| `workspace` | Monorepo: engine, desktop, web, iPhone, built-in plugins |
| `protocol` | Spec + conformance suite, versioned separately |
| `provider-sec` | Capinaut SEC |
| `harness-pack` | Ships first; backs the Claude marketplace listing |
| `plugins` | Community index; entries pinned to commits; web page on the project domain with universal links |

This spec lives in the `workspace` repo. Its layout ([workspace#24](https://github.com/capinaut/workspace/issues/24)): `apps/` for what runs or ships (`web`, `desktop`, `host`, `mobile`), `packages/` for libraries (`contracts`, `client-runtime`, `tokens`, `engine`, `gateway`), `plugins/` for built-in Workspace Plugins. Clients depend on `contracts` and `client-runtime`, never on `engine`; the iPhone app shares those two and `tokens` with the web UI.

### 9.7 Disclosure of CEEWire's interest, running costs (#482)

- Disclosed in the README, the About screen, the website, and the first-run provider step.
- No referral tracking, no telemetry; fully usable without CEEWire.
- CEEWire pays, and says so in `GOVERNANCE.md`, for: the default relay, the push sender (later), the domain, the Apple and Microsoft fees, the index site. No donations at the start; GitHub Sponsors or Open Collective later.

---

## 10. CEEWire: the commercial Data Provider

> **This section describes a separate commercial company, not the open project.** It is here because CEEWire is the first paid provider, funds the project and must implement the protocol. Nothing from CEEWire's code moves into Capinaut; only the protocol schemas and the conformance suite are shared (#491).

### 10.1 Becoming a Data Provider (#491)

| Topic | Decision |
|---|---|
| Server | Separate `ceewire-mcp` service, same repo and Docker image, own container; read-only Postgres role; stateless Streamable HTTP at `mcp.ceewire.com` |
| Data layer | The inline closures in `prepare_ask` (`api/routes.py`) move into one shared `data_api` module: async functions, typed results, source blocks. Request scoping becomes explicit parameters; silent defaults removed. About 20–25 queries behind 12 data tools ported once. |
| Tool mapping | `resolve` ← `resolve_company` + `resolve_instrument`; `list_filings` ← `query_filings_db`; `search_documents` ← `search_filings` + `search_document`; `read_document` ← `fetch_document`; `list_concepts` / `get_facts` ← the two XBRL tools; `get_prices` / `get_fx` / `get_estimates` ← `get_price` / `convert_currency` / `query_analyst_estimates`. `describe_provider` and `list_events` are new; `scan_filing_events` stays an optional extra. The ~35 app tools (notes, watchlists, charts, generative UI, ledger, python, web) stay app-side. |
| Access | API keys from the portal as bearer tokens; Region check in each call; OAuth 2.1 later. Basic rate limit per key with typed `rate_limited`. Existing HMAC user tokens stay for the web app. |
| Events | New append-only `provider_events` table: incrementing `seq` (the position marker), region, kind (filing, price-EOD, FX, corporate action), issuer or listing, pointer to the record. Written when `worker_download` completes a filing and on each EOD and FX load. Backfills marked so monitoring can skip them. `pg_notify` → `/ws/feed` stays for the web app. |
| Listings | New `listings` table keyed by ISIN (exchange code, ticker, `issuer_id`), seeded from `listed_security`; `eod_prices` gains `listing_id`; LEIs filled where known. |
| Origin | ESEF/XBRL facts *as filed*. Gemini-extracted KAP/PAP/MSE tables and LLM-extracted estimates *extracted*, model named, `XbrlFact.source_locator` passed through. `summary_en` / `key_events_en` and other translations *translated* or *computed*, never presented as filing text. Ratios and FX conversions *computed* with inputs. `Document.source_url` and chunk ids passed to `read_document`; a licence field on every document. |
| Prices | WSE and BVB EOD prices stored (not fetched live from EODHD) and served free for now; source blocks record EODHD origin and "redistribution not yet licensed", so one switch can relabel or cut them off (#491, refined by #492: still free during the beta). |
| Web app | Frozen now. Ask and the research UI retired after Capinaut v1. A slim account portal stays: sign-in, API keys, Region subscriptions, billing, coverage pages, export. |
| Migration | A documented, versioned **export** in the portal producing the research folder format: notes → Markdown; Playbooks → Methods; investment theses → Mandates; tracked theses → unsigned Thesis drafts; citations → source blocks. Capinaut's built-in **CEEWire import** plugin pulls it with the user's key. The owner uses the same path as every user. |

**Order of work** (conformance suite in CEEWire CI from step 1):
1. Data layer, source blocks, `describe_provider`, `resolve`, `get_issuer`, `list_filings`, `search_documents`, `read_document`. **The Harness Pack switches from the stub to the real server here.**
2. Facts, concepts, prices, FX.
3. `list_events`.
4. Estimates and `screen`.

### 10.2 The business (#492)

- **One bundle, "CEE & Turkey":** BSE, WSE, BVB, BIST/KAP and MSE (five exchanges; this extends the map's example Region of four exchanges). Sold to **any MCP client** (Capinaut, Claude Code, Codex, Claude and ChatGPT connectors, Cursor). Individuals first, professional use included; firm plans "contact us", negotiated.
- **Why people pay:** English CEE and Turkish disclosures; facts extracted from filings without XBRL (KAP, PAP, MSE tables) with cell locators; a per-Region Events stream; provenance on everything. "The CEE & Turkey data layer for your AI analyst."
- **No hosted research product;** Ask is retired. People without a harness use the free tier through Claude's or ChatGPT's own apps.

| | Free | Paid: $49/mo or $490/yr |
|---|---|---|
| Core tools | all | all |
| Budget | 300 credits/day | 30,000 credits/month |
| Price history | 1 year | full |
| Events | no | yes |
| Source blocks | always | always |

- **Credits per call:** 1 for `resolve`, `get_issuer`, `list_filings`, `get_fx`; 2 for `search_documents`, `get_prices`, `list_events`; 5 for `read_document` (per page or section), `get_facts`, `get_estimates`. Tuned from beta usage.
- **No overage:** an exhausted budget returns `rate_limited` with the reset time. Each result reports the remaining budget; the portal shows usage by day.
- USD pricing, local currencies at checkout; beta users keep 30% off while subscribed. No trial.
- The provider's home page and account portal: coverage per exchange, pricing, setup per MCP client, keys/usage/billing/export, status and data freshness, a link to Capinaut as the recommended workspace. The domain is ceewire.com.

### 10.3 Licensing (#477, #492)

Resale status today (#477; research, not legal advice):

| Data | Status |
|---|---|
| ECB FX | Green (cite the ECB, don't alter, tell buyers it's free at ecb.europa.eu) |
| CEEWire's own extracted facts and summaries in its own words | Green, if the source document was obtained lawfully |
| All prices, most disclosures (KAP, PAP ESPI/EBI, BVB current reports) | Needs a licence |
| Yahoo (BIST prices), x3news (BSE), broker research | No; for research, metadata plus link only |

Facts are not copyrightable in BG/RO/PL; channel terms block resale and are enforceable (CJEU *Ryanair*, C-30/14), so the fix is mainly sourcing (issuer websites, OAMs, ESAP from 2027).

**The free public beta runs until all of these hold** (#492):
1. CEEWire EOOD exists, with **чл. 97а** VAT registration from day one; **Stripe Managed Payments** approved (Paddle fallback; selling directly with our own OSS returns rejected).
2. Price licences for all five exchanges, via one EODHD display agreement or direct licences (about €22–25k/yr direct): GPW 10,100 PLN/yr once access is paid (free with a signed agreement while access is free); BVB €3,220/yr; Borsa Istanbul $190/mo incl. KAP; BSE €1,117/mo via Deutsche Börse or its own EOD product; MSE directly. EODHD's personal and internal plans ban showing data to others, even free.
3. Disclosures cleared: written consent from MKK (KAP), BSE/x3news and bvb.ro, or a stable reduced form.
4. Events (#491 step 3) and Capinaut v1 are out.

If licences cost more than early subscribers carry, launch with the cheap or free exchanges and add the rest as revenue grows.

**Starting now, at no cost:** sign GPW's free licence; ask EODHD for a display-agreement quote; write to MKK, BSE and Borsa Istanbul; serve disclosure text as short passages with a link, plus own extracted facts and translations. Whole documents only from regulators' registers and from **ESAP** from July 2027 (BG, PL, RO; not Turkey or Moldova).

---

## 11. Build order and first milestones

Only orders that were decided are stated as such; dependencies that follow from them are marked "implied". The internal order of workspace v1 features is decided as eight vertical slices in [workspace#12](https://github.com/capinaut/workspace/issues/12): (1) headline: Dossier, one Method run, checked citations, document viewer; (2) write your own; (3) Thesis and sign-off; (4) monitoring and the Inbox; (5) lists at scale; (6) many devices; (7) Models, charts, memo; (8) plugins, settings, first run. Slice 6 is done when a phone on mobile data and a browser on another network both use a Host through the relay on the unchanged Client–Host contract, and a dropped connection resumes without a full reload; speed targets come later ([workspace#10](https://github.com/capinaut/workspace/issues/10)). The web UI for these slices, with slice 1 in full, is specified in [`docs/ui/`](docs/ui/README.md).

| # | Milestone | Basis |
|---|---|---|
| M0 | Owner's steps, in order: TMview search → register capinaut.com and capinaut.dev → file EU trademark (9, 42) → register the foundation → D-U-N-S → enrol with Apple → apply for Artifact Signing | Decided (#482) |
| M1 | **Protocol v0** spec and conformance suite in `capinaut/protocol` | Implied: the Harness Pack pins to the protocol's major version (#485) and CEEWire runs the suite in CI from its step 1 (#491) |
| M2 | **Capinaut SEC** passing the suite | Implied: the Harness Pack connects to it (#485) |
| M3 | **CEEWire step 1** (core document tools on `mcp.ceewire.com`) | Decided order (#491) |
| M4 | **Harness Pack** release: Claude marketplace listing + installer; switches from stub to the real CEEWire server | Decided: ships first (#480, #485); switch at CEEWire step 1 (#491) |
| M5 | CEEWire steps 2–4: facts/prices/FX → `list_events` → estimates/`screen` | Decided order (#491) |
| M6 | **Capinaut v1** ([§7](#7-v1-scope)) | Decided: the workspace follows the pack and must earn its place (#480) |
| After v1 | CEEWire Ask retired (#491); CEEWire beta ends once [§10.3](#103-licensing-477-492) conditions hold (#492); propose the provenance block to the MCP FSIG (#479); v1.x adapters and roadmap ([§7.5](#75-roadmap-after-v1-map-notes-481-488)) | Decided |

Parallel tracks during M1–M6: foundation actions after it exists (#490, [§8.4](#84-actions-for-the-foundation-490)); CEEWire licensing conversations (#492).

---

## 12. Open questions and deferred items

### 12.1 Left open by the map ("Not yet specified")

| Item | State |
|---|---|
| Spreadsheet Model backend | Arrives as a built-in plugin after v1 (#486, #481); v1 exports `.xlsx`. Engine and file format open. |
| Broker sync and trading | Candidate plugins users build from Importers, Commands and Views. Never core (#486). |
| Plugin web UIs in the iPhone app | Under App Store 4.7 (index with universal links, report/block, consent per data share, age gating), after asking Apple. Not v1; meanwhile declarative views and the browser Client. |
| Live multi-user collaboration | Future option. Must stay possible: authorship on every change, stable identifiers, mergeable storage. |

### 12.2 Pending checks and unverified facts

| Item | Source |
|---|---|
| Manual TMview search for Capinaut and Kapinaut (classes 9, 35, 36, 42); fallback name Prospecteer | #482 |
| Whether Microsoft Artifact Signing accepts a new entity (fallback SignPath Foundation) | #482 |
| Anthropic Commercial Terms point for "running Claude Code in your products" | #490 |
| Non-EEA Anthropic terms text; Sign in with ChatGPT terms | #490 |
| Codex rate-limit payload schema | #490 |
| Whether `claude -p` emits rate-limit events | #490 |
| Which plans cover Grok Build; Grok Build's terms on third-party wrapping in detail (v1.x) | #474 |
| Whether a provider will require pinning its key to one machine | #487 |
| MSE price licence, "resolved directly with the exchange" | #492 |

### 12.3 Design details not yet written

| Item | Notes |
|---|---|
| Inner connection encryption: Noise or mutual TLS with pinned keys | #488 named both |
| Per-tool input/output schemas of the protocol | #479 fixed the tool set and conventions only |
| Research folder file names and structured-field syntax | Prototype `pack/` is the reference (#484, #485). Citation syntax v0 is written: Harness Pack `FORMAT.md` §4 ([workspace#54](https://github.com/capinaut/workspace/issues/54)) |
| Chart block JSON schema | #481 |
| Workspace Plugin manifest schema and plugin API surface | #486 fixed the model, not the schema |
| Harness Pack installer npm package name | #485 wrote `npx <name>` before the name was chosen |
| User-Agent Capinaut SEC declares to SEC | #478 (SEC requires a declared User-Agent) |
| Internal build order of workspace v1 features | Decided in [workspace#12](https://github.com/capinaut/workspace/issues/12) (see §11) |
| Relay usage cap | #482 says "capped by usage" |

### 12.4 Deferred by decision

- ESEF (filings.xbrl.org) as a second reference provider (#478).
- Inviting datamule as the first independent provider (#478).
- Protocol's neutral home once two or more independent providers exist (#482).
- Foundation becomes public-benefit with a board (#482).
- GitHub Sponsors / Open Collective (#482).
- OpenAI open-source directory listing; CEEWire-free build kept ready (#490).

---

## 13. Decision log

| # | Ticket | Outcome |
|---|---|---|
| [473](https://github.com/CeeWire/ceewire-app/issues/473) | Harness terms for a local OSS workspace | All four allowed with conditions when spawning the user's own signed-in binary; Claude Pro/Max non-commercial in the EEA; Cursor renamed Grok Build. |
| [474](https://github.com/CeeWire/ceewire-app/issues/474) | Harness programmatic surfaces; ACP | ACP reaches all four; lacks rate limits, structured output, uniform MCP transport, so ACP plus a thin per-harness add-on. |
| [475](https://github.com/CeeWire/ceewire-app/issues/475) | T3 Code licence, architecture, extension surface | MIT, strict trademark, no plugin API, outside features refused, too large and fast to fork; our provider and skills already run in stock T3 Code. |
| [476](https://github.com/CeeWire/ceewire-app/issues/476) | Existing financial workspaces and MCP servers | No de-facto tool shape or provenance standard; EdgarTools fits a US provider; nothing covers CEE or Turkey. |
| [477](https://github.com/CeeWire/ceewire-app/issues/477) | What CEEWire may resell | Only ECB FX and own extracted facts clear today; prices and disclosures need licences; Yahoo, x3news, broker research cannot be resold. |
| [478](https://github.com/CeeWire/ceewire-app/issues/478) | Free reference Data Provider | Our own Apache-2.0 provider on EdgarTools + SEC's free APIs (Capinaut SEC); datamule invited as partner, not default. |
| [479](https://github.com/CeeWire/ceewire-app/issues/479) | The Data Provider contract | Versioned spec on stateless MCP with conformance suite; Issuer/Listing; 8 core tools + capabilities; mandatory `source` block with origin; per-call Region check; per-Region Events filtered locally. |
| [480](https://github.com/CeeWire/ceewire-app/issues/480) | Build on T3 Code or fresh; harness layer | Own thin shell copying MIT parts; ACP inside; direct `claude` CLI adapter; Harness Pack ships first. |
| [481](https://github.com/CeeWire/ceewire-app/issues/481) | Analyst Workspace v1 | Whole loop, thin, all 13 objects; Claude Code + Codex; checked citations, `calc`, sign-off, Inbox, monitoring; chart blocks; iPhone triage; under-10-minute first run. |
| [482](https://github.com/CeeWire/ceewire-app/issues/482) | Name and governance | Capinaut; Bulgarian private-benefit foundation; separate CEEWire EOOD; DCO, Apache-2.0; org `capinaut` with five repos; CEEWire disclosed and pays running costs. |
| [483](https://github.com/CeeWire/ceewire-app/issues/483) | The research flow | Buy-side flow around a per-company Dossier; agent proposes, analyst signs; hard provenance; event-driven monitoring into an Inbox. |
| [484](https://github.com/CeeWire/ceewire-app/issues/484) | Prototype in stock T3 Code | Feasible, notes rated good; six gaps for the workspace to fill. |
| [485](https://github.com/CeeWire/ceewire-app/issues/485) | The Harness Pack | Provider connections, flow skills, Methods, standing instructions; research folder format v0 and citation syntax v0; marketplace listing + installer. |
| [486](https://github.com/CeeWire/ceewire-app/issues/486) | Workspace plugin model | One plugin format; ten extension points; built-in plugins; sandboxed Host and UI parts; propose-only for Thesis/Decision; community index Listed/Reviewed. |
| [487](https://github.com/CeeWire/ceewire-app/issues/487) | Device network | Full copy per Host from operations; version history; conflict items; key-held identity, QR pairing; VPN first, LAN, content-blind relay; one Monitoring Host; logins never sync. |
| [488](https://github.com/CeeWire/ceewire-app/issues/488) | Stack | Electron + one TypeScript/Effect 4 engine, also headless; React web UI; Automerge on Hosts; Expo iPhone without sync engine; Deno and sandbox-runtime sandboxes; direct signed downloads. |
| [489](https://github.com/CeeWire/ceewire-app/issues/489) | (PR, not a wayfinder ticket) Label pre-2026 BSE price history as EUR | Fixes the EUBG BGN/EUR side finding from #484 in CEEWire's data. No effect on the spec. |
| [490](https://github.com/CeeWire/ceewire-app/issues/490) | Codex "commercial or hosted" clause; usage signals | Codex allowed; Claude conditional; first-run disclosures; Codex via app-server (replacing `codex-acp`); documented usage signals only; 3 sessions per Host. |
| [491](https://github.com/CeeWire/ceewire-app/issues/491) | CEEWire becomes a Data Provider | `ceewire-mcp` over a shared `data_api`; tool mapping; four-step order; `provider_events` and `listings`; origin rules; web app frozen, Ask retired after v1; export + import plugin. |
| [492](https://github.com/CeeWire/ceewire-app/issues/492) | CEEWire's Data Provider business | One "CEE & Turkey" bundle; freemium $49/mo or $490/yr with credits; free beta until entity, VAT, payments, licences, Events and Capinaut v1 are in place. |

### 13.1 Conflicts between tickets, and how they were resolved here

| Earlier | Later | Followed |
|---|---|---|
| #474 suggested `claude-agent-acp` for Claude Code | #480: own adapter on the `claude` CLI, no Agent SDK | #480 |
| #480, #481: Codex via `codex-acp` | #490: Codex app-server protocol | #490 |
| Map standing decision: v1 harnesses Claude Code, Codex, Antigravity, Cursor | #481: Claude Code + Codex in v1, others v1.x; #473/#474: Cursor is now Grok Build | #481, Grok Build |
| #486 (and its input to #481): spreadsheet Model backend is a v1 built-in | #481 resolution: spreadsheet backend after v1, `.xlsx` export in v1 | #481 |
| #483: Event feed queued per subscriber; provider-side price-level Events | #479: per-Region streams filtered locally; price-level Events computed locally | #479 |
| Map vocabulary: CEE Region = BSE + WSE + BVB + BIST | #492: "CEE & Turkey" bundle of five exchanges incl. MSE | #492 |
| #491 point 12: WSE/BVB prices served free "for now" | #492: still free during beta; licences required before charging | #492 (refinement) |
| #487 left sync technology to #488 | #488: Automerge | #488 |
