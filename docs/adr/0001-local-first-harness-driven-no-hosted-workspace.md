# 0001. Local-first and harness-driven, with no hosted workspace

- **Status:** Accepted, 2026-12-03
- **Sources:** [#472](https://github.com/CeeWire/ceewire-app/issues/472), [#473](https://github.com/CeeWire/ceewire-app/issues/473), [#480](https://github.com/CeeWire/ceewire-app/issues/480), [#487](https://github.com/CeeWire/ceewire-app/issues/487), [#490](https://github.com/CeeWire/ceewire-app/issues/490)

## Context

Capinaut's users already pay for agent harnesses (Claude Code, Codex, Antigravity, Grok Build). The owner requires that they can use those **subscriptions**, not only API keys. Vendor terms allow a third-party app to drive the user's own, unmodified, signed-in harness binary on the user's own machine, but forbid in-app vendor logins, collecting credentials, routing requests through users' plans, and (for Codex) "commercial or hosted services". A hosted workspace would run harnesses on users' subscriptions on our machines: exactly the grey zone.

## Decision

- Capinaut does no reasoning of its own; the user's harness does the thinking.
- Capinaut runs only on machines the user owns (Hosts). The project never offers or runs Hosts, and there is no SaaS version.
- Capinaut spawns the vendor's official binary, signed in through the vendor's own flow. It never reads, stores, syncs or proxies harness tokens and never calls private vendor endpoints.
- Harness logins never sync between a user's Hosts; each Host signs in separately.
- Capinaut stays free and Apache-2.0, with no paid tier.

## Consequences

- An iPhone can't run harnesses, so it is only a Client of the user's Hosts, and a device network ([ADR 0003](0003-one-typescript-engine-automerge-on-hosts.md)) is needed.
- Usage and limits can be shown only from documented signals; some fields show "unknown".
- Monitoring needs a Host the user leaves running (a desktop or the user's own server).
- The CEEWire subscription must stay an optional, separate step and never become a paid Capinaut tier, or the Codex permission is at risk.
- Rented-server Hosts are allowed but carry a terms warning.
- We can't offer a "no install" experience; the first run must walk users through each vendor's sign-in.

## Alternatives considered

- **Hosted workspace (SaaS) running harnesses for users.** Rejected: breaks vendor terms on subscriptions.
- **API keys only, with our own agent loop.** Rejected: excludes users' existing subscriptions, the main reason to use Capinaut; CEEWire's own agent loop is explicitly not part of the open core.
- **Claude Agent SDK on claude.ai logins, or managed vendor sign-ins (as T3 Code does).** Rejected: the SDK route needs Anthropic's approval and managed sign-ins mean holding tokens; the CLI route is enough.
