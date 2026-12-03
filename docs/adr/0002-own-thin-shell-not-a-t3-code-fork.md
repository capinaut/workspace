# 0002. Our own thin shell, copying MIT parts, rather than forking T3 Code

- **Status:** Accepted, 2026-12-03
- **Sources:** [#475](https://github.com/CeeWire/ceewire-app/issues/475), [#480](https://github.com/CeeWire/ceewire-app/issues/480), [#488](https://github.com/CeeWire/ceewire-app/issues/488)

## Context

T3 Code is the closest existing shape: a harness-driven workspace with desktop, mobile and relay code, all MIT. Capinaut is described as "T3 Code for fundamental research", so a reader will expect a fork. But T3 Code is about 1.35M lines of TypeScript, moved ~6.6k commits on main in November 2026, rewrote its orchestrator in October, and weaves git, worktrees, checkpoints and diffs into its core. It has no plugin API and auto-closes extension and new-provider PRs. Its Claude route (Agent SDK) and managed Codex/Grok sign-ins break our terms rule ([ADR 0001](0001-local-first-harness-driven-no-hosted-workspace.md)). Its trademark policy is strictly enforced. Open Science Desktop (MIT) wraps local harnesses too, but around a scientist's workflow.

## Decision

- Build our own thin shell, designed around the analyst's flow.
- Copy selected MIT modules from T3 Code (ACP layer, client runtime, desktop backend manager, pairing model, the Expo speech module) and Open Science Desktop where useful, keeping their notices, under our own name.
- Ship the Harness Pack first, so our Data Providers and skills work in stock T3 Code and plain harnesses before the workspace exists.

## Consequences

- We own the maintenance of everything we copy; upstream fixes must be pulled by hand.
- We owe upstream only the MIT notice, rebranding and an "unofficial" statement.
- We are free to add a plugin API, propose-only sign-off and a provenance-first data model, none of which upstream would accept.
- The workspace must "earn its place" against stock T3 Code plus the Harness Pack; its v1 scope targets what the prototype showed T3 Code can't do.

## Alternatives considered

- **Fork T3 Code.** Legal, but too large and fast-moving to track, coding-specific at the core, and its sign-in routes break our terms rule.
- **Upstream extension or plugin of T3 Code.** Not possible: no plugin API, outside features refused.
- **Fork Open Science Desktop.** Built around a different workflow.
- **Ship only the Harness Pack, no workspace.** Leaves the six gaps from the prototype (checked citations, re-runnable calculations, real sign-off, monitoring, cross-company data, usage) unfilled.
