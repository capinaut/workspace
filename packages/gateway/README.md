# @capinaut/gateway

The gateway is **one local Data Provider in front of all of the user's providers** (founding spec [§3.10](../../SPEC.md#310-gateway)). A harness (Claude Code, Codex, Antigravity…) connects to the gateway only. The gateway:

- speaks the [Capinaut Data Provider Protocol](https://github.com/capinaut/protocol) to the harness: the 8 core tools, plus capability tools (`get_prices`, `get_fx`, `get_estimates`, `list_events`) when an upstream declares them, with the protocol's own bundled definitions;
- fans out to the configured upstream providers, remote (Streamable HTTP + bearer key, e.g. CEEWire) or local (a stdio command, e.g. Capinaut SEC), and merges their answers;
- **holds the provider keys**: harnesses and plugins never see them;
- **records every result** in a local, append-only provenance log;
- offers the workspace tool **`calc`** (and `recalc`), which evaluates formulas deterministically in decimal arithmetic and writes the Dossier's calculation ledger in the research folder format ([§3.11](../../SPEC.md#311-calc-and-the-calculation-ledger)).

Status: **v0**, protocol 0.1.0. Passes the protocol conformance suite when fronting providers.

## Run it

Requires Node.js 22.18 or later (TypeScript runs directly through Node's type stripping; there is no build step yet).

```sh
npm install                       # at the repository root
node packages/gateway/src/cli.ts serve --config ~/.capinaut/gateway.json --stdio
node packages/gateway/src/cli.ts serve --config ~/.capinaut/gateway.json --http --port 8765
```

### Connecting a harness

The gateway is the only MCP server the harness needs for data.

| Harness | stdio (the harness spawns the gateway) | HTTP (one gateway, several harnesses) |
|---|---|---|
| Claude Code | `claude mcp add capinaut -- node /path/to/packages/gateway/src/cli.ts serve --config /path/to/gateway.json --stdio` | `claude mcp add --transport http capinaut http://127.0.0.1:8765/mcp` |
| Codex (`~/.codex/config.toml`) | `[mcp_servers.capinaut]` with `command = "node"` and `args = ["/path/to/packages/gateway/src/cli.ts", "serve", "--config", "/path/to/gateway.json", "--stdio"]` | `[mcp_servers.capinaut]` with `url = "http://127.0.0.1:8765/mcp"` |
| Antigravity (stdio only) | its `mcp_config.json`, same command and args | n/a |

With `http.token_env` set, HTTP clients must send `Authorization: Bearer <token>` (e.g. Codex `bearer_token_env_var`). Without it, the gateway warns at startup: any local process can use your provider keys through it.

## Configuration

A JSON file. Relative paths resolve against the file's folder; `~/` is the home folder.

```json
{
  "data_dir": "~/.capinaut/gateway",
  "research_folder": "~/research",
  "providers": [
    {
      "id": "ceewire",
      "url": "https://mcp.ceewire.com/mcp",
      "auth": { "type": "bearer", "key_env": "CEEWIRE_API_KEY" }
    },
    {
      "id": "capinaut-sec",
      "command": "capinaut-sec",
      "args": ["serve", "--stdio"],
      "env": { "CAPINAUT_SEC_IDENTITY": "Jane Doe jane@example.com" }
    }
  ],
  "routing": { "fx": "ceewire" },
  "http": { "host": "127.0.0.1", "port": 8765, "token_env": "CAPINAUT_GATEWAY_TOKEN" },
  "discovery_ttl_seconds": 300
}
```

| Field | Meaning |
|---|---|
| `data_dir` | Where the provenance log lives (default `~/.capinaut/gateway`). |
| `research_folder` | A research folder ([FORMAT.md](https://github.com/capinaut/harness-pack/blob/main/FORMAT.md)). When set, `calc` and `recalc` are offered. `serve --research-folder <dir>` overrides it; the Host passes its own research folder this way to the gateway it starts for a session. |
| `providers[].id` | The provider's id in the gateway: lower-case letters, digits, `.`, `_`, `-`; no `:`. Use the provider's own declared id (`ceewire`, `capinaut-sec`) so citations map back directly. |
| `providers[].url` | Remote provider (Streamable HTTP). Must be `https`, except on `127.0.0.1`/`localhost`. Must not contain credentials: no user or password, and no query parameter whose name contains `key`, `token`, `secret`, `password` or `auth` (use `auth`). |
| `providers[].auth` (remote) | `{"type": "bearer", "key_env": "VAR"}` or `{"type": "bearer", "key_file": "path"}`; `{"type": "none"}` by default. |
| `providers[].command`, `args`, `cwd`, `env` | Local provider over stdio. `env` is plain, non-secret configuration. |
| `providers[].auth` (local) | `{"type": "env", "var": "CHILD_VAR", "key_env" \| "key_file": …}`: the key is handed to the child in that one variable. |
| `providers[].timeout_ms` | Per-request timeout (default 60 000). |
| `routing.fx` | Which provider answers `get_fx` (default: the first provider declaring `prices`). |
| `http` | Loopback host only (`127.0.0.1`, `localhost`, `::1`), port, optional `token_env`. |
| `discovery_ttl_seconds` | How long upstream `describe_provider` answers are reused (15 s after a failure). Discovery calls give up after 5 s (or the provider's `timeout_ms`, if shorter); a provider's first discovery attempt, which the gateway starts at launch, gets up to 8 s so a slow-starting provider still has its tools on the harness's first `tools/list` (8 s stays under Codex's default 10 s MCP startup timeout). A provider that takes longer to start is missing its capability tools (prices, estimates, events, FX) until the harness restarts; its core tools work once it is up. |

## Routing and id namespacing

The main design decision: [ADR 0008](../../docs/adr/0008-gateway-id-namespacing.md).

Provider-scoped ids must stay unambiguous across providers, so **ids the gateway returns are namespaced `<providerId>:<id>`** and un-namespaced on the way in. Only the id fields of results (`issuer_id`, `listing_id`, `document_id`) and cursors are namespaced. **Source blocks are never rewritten**: `source.provider`, `source.document_id` and every other field stay as the provider sent them, so citations name the real provider and its own ids. The gateway id of a cited document is `<source.provider>:<source.document_id>` (see `gatewayDocumentId()`).

| Tool | Route |
|---|---|
| `describe_provider` | The gateway's own (`provider.id = "capinaut-gateway"`): the union of upstream Regions and capabilities, plus `upstream[]` (each provider's status, declared id, protocol version, capabilities) and `gateway_errors` for upstreams that failed. |
| `resolve` | Fan out to every provider; matches merged by score (ties keep config order), cut to `limit`, each tagged `gateway_provider`. |
| `search_documents` | With `issuer_id`: that provider (`document_ids` of another provider are `invalid_argument`). With `document_ids`: grouped per provider. Otherwise: fan out; passages interleaved round-robin in config order (scores from different providers are not comparable); one composite cursor `capinaut-gateway:<base64url>` pages all providers that have more. `limit` is split across the providers queried, so a page never holds more than `limit` passages; with `limit` below the number of providers, the rest are queried on later pages (providers not queried yet go before those that already answered, so each gets a turn), except that when every provider queried fails, the next ones are queried in the same call (an error only when all have failed). A provider that fails keeps its place in the cursor. |
| `get_issuer`, `list_filings`, `list_concepts`, `get_facts`, `get_estimates` | The provider in `issuer_id`. |
| `get_prices` | The provider in `listing_id`. |
| `read_document` | The provider in `document_id`. |
| `get_fx` | `routing.fx`, else the first provider declaring `prices`. |
| `list_events` | The provider that declares the `region`. Region ids stay as declared unless two providers declare the same one; then both become `<providerId>:<region>`. |

- Routed results carry `gateway_provider`; their cursors are `<providerId>:<cursor>` and must come back to the same provider (`invalid_argument` otherwise).
- An id that is not a gateway id, or names an unconfigured provider, is `not_found` (so the conformance suite's "unknown id" check sees the right code).
- **Response-size bounds (`limits`).** `capinaut-gateway serve` applies agent-session bounds by default (`max_read_chars: 12000`, `max_page_size: 25`, `trim_document_sections: true`), clamping `read_document.max_chars` and paginated list/fact/search `limit` parameters (`list_filings`, `list_concepts`, `get_facts`, `get_estimates`, `list_events`, `search_documents`) before routing upstream so providers paginate cleanly via `next_cursor`, stripping repeated `document.sections` on located or paged `read_document` calls, and advertising the effective limits in `describe_provider`. `get_prices` and `resolve` are intentionally excluded from `max_page_size` so multi-year price series aren't fragmented into tiny pages. Override via `limits` in `gateway.json` or `--max-read-chars` / `--max-page-size`. In-process Host citation verification (`createGatewayFromFile(..., { ignoreLimits: true })`) stays unbounded.
- Inputs are validated against the tool's input schema before any upstream is called.
- A capability tool is listed only when at least one upstream declares the capability; otherwise a call gets `unsupported_capability`.

### Errors and partial failure

- An upstream error passes through **unchanged** as a typed error (`_meta["dev.capinaut/error"]`, same JSON in the text content, no `structuredContent`), with `_meta["dev.capinaut/gateway"].provider` naming the provider.
- An unreachable or broken upstream becomes `internal` with `provider <id> unavailable: …`.
- Every upstream answer is checked against the protocol's output schema before the gateway reads it; one that does not match is that provider's failure, `internal` with `provider <id> returned data that doesn't match the protocol schema …` (in a fan-out, in `gateway_errors`; a `describe_provider` that does not match leaves that provider out of discovery until the next try).
- Fan-out with some failures: the other providers' results plus **`gateway_errors: [{provider, error}]`** in the result. The protocol's output schemas set `additionalProperties: false` only on inputs, never on outputs, so the extra field validates. Nothing is ever dropped silently, and there is no fallback from one provider to another.
- Fan-out where every provider fails: one typed error. With a single provider, its error as is; with several sharing a code, that code (details in `error.details.gateway_errors`); otherwise `internal`.

## Provenance log

`<data_dir>/provenance/<YYYY-MM-DD>.jsonl` (UTC day), append-only, one JSON object per tool call, written before the result is returned (a result that cannot be recorded is not served; when `calc` or `recalc` has already written, the error names what was written and says not to retry). Folder `0700`, files `0600`.

```json
{
  "v": 1,
  "ts": "2026-12-03T10:15:02.114Z",
  "call_id": "6c0d…",
  "tool": "get_facts",
  "providers": ["ceewire"],
  "arguments": { "issuer_id": "ceewire:iss_01HXYZ", "concepts": ["ifrs-full:Revenue"] },
  "upstream_arguments": { "ceewire": { "issuer_id": "iss_01HXYZ", "concepts": ["ifrs-full:Revenue"] } },
  "outcome": "ok",
  "result_sha256": "9b1f…",
  "sources": [{ "provider": "ceewire", "path": "/facts/0/source", "source": { "provider": "ceewire", "document_id": "…", "locator": { "page": 6 }, "…": "…" } }],
  "errors": [{ "provider": "capinaut-sec", "error": { "code": "internal", "message": "…" } }],
  "extra": { "calc_id": "c3", "file": "calcs/2026-11-21-capital.md" }
}
```

- `outcome` is `ok`, `partial` (fan-out with some errors) or `error`.
- `result_sha256` is the SHA-256 of the canonical JSON (sorted keys) of exactly what the harness received: `structuredContent`, or the typed error.
- `sources` lists every `source` block in the result the harness received with its JSON Pointer in that result (for a fan-out, after `limit` cut it), credited to the provider that served it.
- `extra` is filled by workspace tools (`calc`: Dossier, file, calc id, exact value, unit).

This is the seed of the calculation trail: a calc input's source block can be matched to the call that served it.

## `calc` and the calculation ledger

`calc` is a workspace tool, not a protocol tool. It writes to the research folder, never to a provider.

```json
{
  "dossier": "EXB",
  "file": "2026-11-21-capital-leverage-solvency",
  "what": "TCE/TA, 30.06.2026",
  "formula": "(equity - intangibles) / assets",
  "inputs": {
    "equity": { "value": "1200.0", "unit": "currency", "currency": "EUR", "scale": 6, "period": "2026-06-30", "source": { "provider": "ceewire", "document_id": "…", "…": "…" }, "tool": "get_facts" },
    "intangibles": { "value": "50.0", "unit": "EUR m", "source": { "assumption": "intangibles not broken out; taken from the 2025 annual report" } },
    "assets": { "value": "10500.0", "unit": "EUR m", "source": { "citation": "note=notes/bank-data.md; title=\"Balance sheet\"; origin=as_filed" } }
  },
  "unit": "%",
  "decimals": 2
}
```

Returns the calc id, the formula as written in the ledger (`(i1 - i2) / i3`), the result (`value` exact, `display`, `unit`, `estimate`), the input rows, and `cite`, the footnote body to cite it with (`calc=calcs/2026-11-21-capital-leverage-solvency.md#c3; title="TCE/TA, 30.06.2026"`).

**Batching (`calc_batch`).** To compute an entire Playbook's table in one call, pass `{dossier, file?, sources?, inputs?, calcs: [{id?, name?, what?, formula, inputs?, unit?, decimals?}, ...]}`. Shared `sources` can be referenced via `{"ref": "<key>", ...overrides}` so repeated source blocks aren't duplicated; nested objects like `locator` merge one level deep onto the referenced source (so keep shared base sources at document level, or override `page` alongside `table`/`row` when changing pages). Shared `inputs` are available to every formula (unreferenced shared inputs are skipped rather than leaving orphan rows); giving a calc a `name` lets later formulas in the same batch reference it by name (as well as by its assigned `c<N>` id). The batch is atomic: if any calculation fails or breaks an existing dependent, nothing is written.

**Inputs.** Each named input has a value and a source:

- `value`: a decimal string as reported (`"412.5"`; no exponent, no grouping). Trailing zeros are kept in the file.
- unit: a protocol Value's fields (`unit`, `currency`, `scale`, `unit_label`: copy them from `get_facts`), a written label (`"EUR m"`, `"%"`, `"EUR per share"`, `"shares"`), or `fx: {base, quote}` for a rate from `get_fx` (unit `<quote> per <base>`).
- `source` (a `citation` must be one line): the `source` block of the tool result, copied unchanged (becomes an `s<N>` footnote in FORMAT.md §4.3 order, with `concept`, `tool` and a fact's `period` added); `{"calc": "c3"}` (an earlier calc in the same file, used directly) or `{"calc": "calcs/<file>.md#c3"}` (another file: an input row citing it with a `calc=` footnote); `{"citation": "<footnote body>"}` for `note=` / `analyst=` sources; or `{"assumption": "<reason>"}`.
- An identical input (same value, unit, period and source) is reused, not repeated.

**Formula language.** Decimal numbers, input names, existing row ids (`i3`, `c1`), `+ - * / ^ ( )`, unary minus, and the functions `min max abs avg sum sqrt ln exp`, which is exactly the set FORMAT.md §4.4 allows in a calc file (so `round` is not offered: rounding is display only, via `decimals`). `^` is right-associative and binds tighter than unary minus (`-2^2 = -4`).

- **Parser**: a hand-written tokenizer and recursive-descent parser (`src/calc/engine.ts`, ~150 lines). No `eval`, no `Function`, no property access: the tokenizer accepts only numbers, names, operators, parentheses and commas; names resolve through a `Map`, never an object's prototype; functions come from a fixed table. Formulas are limited to 2 000 characters and 64 levels of nesting; exponents to ±10 000; every value (results, literals, `exp()`) to 10^±1000, and input `scale` to -18..18. Beyond that is a `math` error, never Infinity.
- **Decimal arithmetic**: [decimal.js](https://github.com/MikeMcl/decimal.js) 10.6.0 (pinned), in an isolated clone with 34 significant digits and half-even rounding (like IEEE 754 decimal128). `0.1 + 0.2` is exactly `0.3`; `1/3*3` is `0.999…9` (34 digits). Division by zero, roots of negatives, logs of non-positives and overflows are errors, never `Infinity` or `NaN`.
- **Units are checked; nothing converts silently.** Every value has a dimension (currencies, `shares`, `count`, or an opaque unit) and a scale. `+`, `-`, `min`, `max`, `sum`, `avg` need equal dimensions: EUR + USD is refused with *"convert one of them with an explicit FX input"*; EUR + 5 is refused too. `*` and `/` combine dimensions, so `EUR × (USD per EUR) = USD`. Exponents are pure numbers; dimensioned values only take whole powers.
- **Scale comes from the unit.** `1,200 EUR m` is 1 200 000 000 EUR inside the engine and `10.5 %` is 0.105, exactly. Never multiply by 1 000 000 or 100 by hand. The result is shown in the unit you ask for (`"%"`, `"EUR m"`), which must match the formula's dimension; without one, the result's own dimension at the scale its same-unit inputs share.
- **Estimates propagate**: a result resting on an `assumption:` input (directly or through other calcs) gets `(estimate)` in its unit, as FORMAT.md §4.4 asks. An `(estimate)` asked for in `unit`, or added by hand, is kept too; it doesn't propagate.

**Ledger format.** The ledger is every calc file in `dossiers/<D>/calcs/`, in the layout of FORMAT.md §4.4: front matter (`kind: calcs`, `company`, `note`, `research_cutoff`), an **Inputs** table (`id | input | value | unit | period | source`) and a **Calculations** table (`id | what | formula | result | unit`) plus one extra column the format allows, **`exact`**: the full-precision result in the row's unit, filled for rows the gateway computed. A new file is created when needed (front matter `note: notes/<file>.md`, the note it supports), with its footnote definitions at the end. In an existing file only the cells that change, new rows and new footnotes are written (new footnotes after the last one); everything else stays byte for byte. The files written pass `capinaut check`. Writes are atomic (temp file + rename) and calls on one Dossier are serialised.

**Recalculation.** The files are the source of truth. `recalc {dossier, file?, set?}` sets new input values (`set: {"i1": {"value": "1300"}}`) and/or picks up hand edits, then re-evaluates **every calc file of the Dossier** in dependency order (inputs → calcs → inputs in other files that cite them with `calc=` → their calcs), and writes back only the rows whose number changed, or whose result now rests on an assumption (or no longer does). A label or number format written by hand on any other row stays, and a file with no such row isn't written at all. `changed` names every row written and its file. `calc` with an existing `id` replaces that calc and recomputes what depends on it; `calc` and `calc_batch` touch another file only where their change reaches it. Cycles are refused. A call that would fail writes nothing.

Rows the gateway did not compute (empty `exact`, e.g. written by hand or by a harness without the gateway) are **verified, not rewritten**: when the formula disagrees with the written result, recalc reports a `mismatch`. On the Harness Pack's own example file every row verifies except one that writes a scale factor into its formula (`c1 * 1000000 / i8`, EUR m → EUR), which the engine flags because it applies scale from units.

## Security notes

- **Keys** are read once at startup from an environment variable or a key file that must not be readable by group or others (0600). Keys in the config file are refused, as are URLs with credentials (user, password, or a query parameter named like a key or token). Error messages name the key's source, never its value.
- Keys are sent only to their own provider (`Authorization: Bearer` for remote, one environment variable for local). Local providers are started with a minimal environment (`HOME`, `PATH`, `SHELL`, `TERM`, `USER`, `LOGNAME`) plus their own `env` and key, so they never see the gateway's other keys.
- **Redaction backstop**: every key (and its URL-encoded and JSON-escaped forms) is registered with a redactor, and every tool result, error, provenance line and child stderr line passes through it; upstream results are checked against the protocol schema first, then redacted. A local provider's plain `env` values of 8+ characters are redacted from stderr lines only, never from results (`NODE_ENV=production` must not turn "oil production" into `oil [redacted]`). A result's text content is rebuilt from the redacted object, so a key JSON-escaped inside the text cannot slip past. A provider that echoes the caller's credentials back gets `[redacted]`. Tests assert that no key appears in any result, error, `tools/list`, `describe_provider` or the log.
- **HTTP** listens on a loopback address only, accepts only `Host: 127.0.0.1|localhost|[::1]:<port>`, refuses any request with an `Origin` header (browsers, DNS rebinding), caps bodies at 1 MiB, and can require a bearer token. It is stateless (POST only).
- The gateway never touches harness credentials (hard rule 3) and holds nothing about the user's Coverage; `list_events` is per Region and filtering happens locally.
- The provenance log holds queries and results, not keys. It stays on the machine.

## Why plain TypeScript and promises, not Effect (yet)

The engine is meant to be TypeScript on Effect 4 ([§3.8](../../SPEC.md#38-stack-per-platform-488), [ADR 0003](../../docs/adr/0003-one-typescript-engine-automerge-on-hosts.md)). This first package does not adopt Effect:

- The MCP SDK, Node's HTTP server and the plugin API ([§3.8](../../SPEC.md#38-stack-per-platform-488): "plain TypeScript with promises; plugin authors never need Effect") are promise-based. The gateway is mostly a thin layer over the SDK, where Effect would add wrapping without removing risk.
- Effect 4 would be the repository's first framework decision, made in the smallest package. It is better made with the engine's real needs in view (supervision, resource scopes for harness processes, Automerge, configuration layers).
- The seam is clean: `createGateway(config, opts)` returns a `Gateway` with `listTools()`, `callTool()`, `close()`; upstreams (`Upstream`), the provenance sink (`ProvenanceSink`) and workspace tools (`WorkspaceTool`) are injected interfaces; the calc engine is pure. The engine can wrap the gateway in one Effect layer (`Effect.acquireRelease(createGateway, close)`, `Effect.tryPromise` per call) or port modules one at a time.

## Layout

```text
src/
  cli.ts              capinaut-gateway serve (--stdio | --http)
  index.ts            createGateway(): the public API
  config.ts           config parsing and validation, key loading
  secrets.ts          the redactor
  protocol.ts         vendored tool definitions, typed errors, result helpers
  ids.ts              namespacing, composite cursors
  upstream.ts         MCP clients for remote and local providers
  gateway.ts          discovery, routing, fan-out and merging, provenance calls
  provenance.ts       the JSONL provenance log
  server.ts           MCP server binding: stdio and stateless HTTP
  calc/engine.ts      tokenizer, parser, decimal evaluator
  calc/units.ts       dimensions, scales, unit labels
  calc/citation.ts    citation syntax v0: source block → footnote, validation
  calc/calcfile.ts    calc file read/write (FORMAT.md §4.4)
  calc/ledger.ts      the Dossier ledger: calc, recalc, dependency evaluation
  calc/tools.ts       the calc and recalc tool definitions
vendor/protocol/      tools.json, error.json from capinaut/protocol (unchanged)
scripts/conformance-server.ts   two mock providers + the gateway, for the suite
test/                 node:test suites; fixtures/mock-provider.ts (from the protocol's mock)
```

## Tests

```sh
npm test                    # from the repository root, or in packages/gateway
npm run typecheck           # repository root
```

`test/http.test.ts` runs the protocol's conformance suite against the gateway (fronting two mock providers that share a Region) when a `capinaut/protocol` checkout with `conformance/node_modules` is found next to this repository or at `CAPINAUT_PROTOCOL_DIR`. By hand:

```sh
node packages/gateway/scripts/conformance-server.ts --port 8765 --suite-config /tmp/gw.json &
node ../protocol/conformance/src/cli.ts /tmp/gw.json
```

`test/ledger.test.ts` also runs the Harness Pack's `capinaut check` on the files it writes when a `capinaut/harness-pack` checkout is next to this repository or at `CAPINAUT_HARNESS_PACK_DIR`.

## Not yet (v0)

- Plugin-provided Data Providers and plugin tools are injectable (`upstreams`, `workspaceTools`) but not wired to a plugin runtime.
- Keys come from env or files; the engine's encrypted, synced secret store (§3.6) will replace them.
- Monitoring-Host Event pulling (§3.10) is the engine's job; the gateway only routes `list_events`.
- No build step yet, so the package is `private` and runs from the repository.
- The ledger is serialised per Dossier inside one process; two gateways writing one research folder at once are not coordinated.
- `screening` and `statements` capabilities have no protocol tools yet and are not offered.
