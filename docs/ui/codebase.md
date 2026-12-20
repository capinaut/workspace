# Codebase

Decided in [Where the web UI lives in the monorepo and what it shares with the iPhone app](https://github.com/capinaut/workspace/issues/24). It builds on [How T3 Code's web UI is built and what we can copy](https://github.com/capinaut/workspace/issues/3).

## Layout

```
apps/
  web/        React + Vite UI: every screen. Shown in the desktop window, served by Hosts to browsers
  desktop/    Electron shell: embeds the engine, loads the apps/web build
  host/       headless Host: the engine as a CLI for a Linux server
  mobile/     Expo / React Native iPhone app (its own effort)
packages/
  contracts/       the one typed contract: Effect Schema + RPC group; domain shapes; chart spec schema
  client-runtime/  connection, sign-in, snapshot + numbered updates, resume, request ids, capabilities; display helpers
  tokens/          colours and symbols: accent, purple = the analyst's writing, health ✓ ? ✗
  engine/          the Host engine (Automerge, harness adapters, monitoring)
  gateway/         exists today: Data Providers, provenance, calc
plugins/
  chart-renderer/, provider-*, memo-exporter/, jupyter-model/ …   built-in Workspace Plugins, added slice by slice
```

## Dependencies

```
apps/web     → client-runtime → contracts · tokens
apps/mobile  → client-runtime → contracts · tokens
apps/desktop → engine, and loads the apps/web build
apps/host    → engine → contracts · gateway
```

- **Clients never import `engine`.** That keeps "no replica in any Client" visible in the dependency graph ([ADR 0010](../adr/0010-clients-hold-no-replica.md)).
- **`contracts` has no React, and `client-runtime` has no React DOM,** so both can be tested without a browser and the iPhone app can reuse them unchanged.
- **The engine is a library with two thin entry points,** `apps/host` and `apps/desktop`. That keeps ADR 0003's "never a separate code path" true.

## Shared with the iPhone app

- **Shared:** `contracts`, `client-runtime` and `tokens`. The display helpers live in `client-runtime`, so both Clients word things the same way, e.g. "34 of 35 citations verified". Display wording the engine needs too, such as `describeLocator` ("p. 107"), lives in `contracts`, the one package the engine and Clients share; the engine imports it from there.
- **Not shared:**
  - **UI components,** because DOM and native don't mix.
  - **Chart drawing.** Both draw the same chart spec, each with its own code.

## Code from T3 Code

- **The code is copied in (vendored):**
  - Base UI primitives go into `apps/web/src/components/ui/`.
  - The RPC and connection core goes into `packages/client-runtime/`.
- **Each copied file names its source commit in a header.** The MIT notice lives in `NOTICE`, with our own name and no T3 branding.
- **No git subtree, and no dependency on their packages.** Their `client-runtime` pulls in git, pull-request and provider packages we don't want.

## Tooling

- **npm workspaces.** npm's flat `node_modules` suits Expo.
- **`apps/web`:** Vite, React and Tailwind v4.
- **The React Compiler is on from the start.**
- **No build orchestrator** until builds get slow.
- **Every package is `@capinaut/<name>`,** private and never published.
