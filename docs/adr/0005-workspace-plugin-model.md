# 0005. One Workspace Plugin format, sandboxed, propose-only for Thesis and Decision

- **Status:** Accepted, 2026-12-03
- **Sources:** [#485](https://github.com/CeeWire/ceewire-app/issues/485), [#486](https://github.com/CeeWire/ceewire-app/issues/486), [#488](https://github.com/CeeWire/ceewire-app/issues/488)

## Context

The owner requires user plugins from day one, unlike T3 Code. Harnesses already have two extension systems (skills and MCP servers), and analysts need to add Model backends, Event sources, Importers, Views and content (Methods, Mandates). Plugins will handle financial data and could reach the agent, the user's files and the network. The iPhone app may not download code (App Store 2.5.2). The rule "agent proposes, analyst signs" must not be bypassed by a plugin.

## Decision

- **One package format** with a manifest, carrying any mix of content, Data Providers (MCP servers, registered with the gateway) and code for ten extension points. Skills inside it reuse the Harness Pack installer.
- **Our own features ship as built-in plugins.** If one can't, the API has a gap. Harness adapters stay core.
- **Host parts** run in their own process: TypeScript in a per-plugin **Deno** sandbox; program plugins (any language, Python first-class via bundled `uv`) in **sandbox-runtime**. **UI parts** run in sandboxed web views on desktop and browser. The iPhone draws **declarative views** only.
- **Declared permissions** approved at install; starting programs is full trust with a loud warning.
- Plugins **never** see harness logins or Data Provider keys, reach the agent only through the gateway, and can only **propose** changes to a Thesis or Decision.
- An open **community index** (Listed / Reviewed), no store controlled by us.

## Consequences

- Plugin data follows the same sync, authorship and version-history rules as core data; uninstall hides data, delete purges it everywhere.
- On Windows, program plugins run with the full-trust warning until sandbox-runtime's Windows support matures.
- Full plugin UIs on the phone go through the browser Client until Apple is asked about guideline 4.7.
- Every new pinned version of a Reviewed plugin needs a fresh human review.

## Alternatives considered

- **Separate systems for skills, MCP servers and client extensions.** Three overlapping systems; rejected.
- **Harness adapters as plugins.** Each adapter must be reviewed against vendor terms, so they stay core.
- **Node's permission model or Bun for TypeScript sandboxing.** Node's is on/off for network and "does not protect against malicious code"; Bun has none.
- **Plugins writing Thesis/Decision directly.** Breaks the sign-off rule.
- **A curated store we control.** Rejected in favour of an Obsidian-style open index.
