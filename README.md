# Capinaut

**T3 Code for fundamental research.** Capinaut is an open-source, local-first workspace where a fundamental analyst researches companies with an agent. The thinking is done by a harness the user already pays for and is signed in to (Claude Code and Codex in v1); Capinaut adds Dossiers, signed Theses, checked click-through citations, re-runnable calculations and event-driven monitoring across the user's own desktops, servers and phone.

It comes with an open contract for financial data, the **Capinaut Data Provider Protocol**, and a free reference provider for US SEC filings, **Capinaut SEC**.

Website: [capinaut.com](https://capinaut.com)

## Status

**Founding spec, first code.** The spec is accepted; the first package, the gateway, is in progress.

- [SPEC.md](SPEC.md): the founding spec: principles, research flow, architecture, plugins, protocol, v1 scope, governance, build order, open questions.
- [GLOSSARY.md](GLOSSARY.md): the domain vocabulary.
- [docs/adr/](docs/adr/): decisions that are hard to reverse.

The spec was worked out in the wayfinder map [CeeWire/ceewire-app#472](https://github.com/CeeWire/ceewire-app/issues/472) and its tickets #473–#492.

## Code

An npm workspaces monorepo (`packages/*`), TypeScript run directly by Node.js 22.18+ (type stripping; no build step yet).

| Package | What it is |
|---|---|
| [`packages/gateway`](packages/gateway) | The gateway (spec §3.10): one local Data Provider in front of all of the user's providers. Holds the keys, namespaces ids across providers, records every result in a provenance log, and offers the `calc` tool that writes the Dossier's calculation ledger. |

```sh
npm install
npm run typecheck
npm test
```

## Disclosure

Capinaut is maintained by the people behind CEEWire, a commercial Data Provider for CEE and Turkey. CEEWire is one optional provider among others and pays the project's running costs. Capinaut is fully usable without it, has no telemetry and no referral tracking. Capinaut is not affiliated with Anthropic or OpenAI.

## Licence

[Apache-2.0](LICENSE). Contributions use DCO sign-off; there is no CLA.
