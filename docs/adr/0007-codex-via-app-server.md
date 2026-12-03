# 0007. Drive Codex through its app-server protocol rather than ACP

- **Status:** Accepted, 2026-12-03
- **Sources:** [#474](https://github.com/CeeWire/ceewire-app/issues/474), [#480](https://github.com/CeeWire/ceewire-app/issues/480), [#481](https://github.com/CeeWire/ceewire-app/issues/481), [#490](https://github.com/CeeWire/ceewire-app/issues/490)

## Context

The engine speaks ACP internally, and #480 and #481 planned to reach Codex through the `codex-acp` adapter. ACP carries only context size and cost (`usage_update`), not subscription rate limits. Capinaut must show usage from documented signals only and stop monitoring with an explicit error when a limit is hit; it may not read private endpoints with the user's tokens (as T3 Code does). OpenAI's docs say a "local or open-source application using Codex app-server authentication … can continue using it".

## Decision

- The Codex adapter speaks Codex's **documented app-server protocol** (JSON-RPC) against the user's installed `codex`, using only its existing sign-in. Login always happens inside `codex`.
- The adapter maps app-server sessions into the engine's internal ACP interface, staying within "ACP inside, plus a small add-on per harness".
- Usage comes from `account/rateLimits/read`, `account/rateLimits/updated`, `account/read`, `thread/tokenUsage/updated` and the `usageLimitExceeded` error.

## Consequences

- One more native protocol to maintain (as T3 Code does), instead of a shared ACP adapter.
- The usage view can show Codex plan limits and reset times; monitoring can report which limit stopped it.
- The rate-limit payload schema is not yet verified.
- `codex-acp` is no longer used; other ACP agents still work generically.

## Alternatives considered

- **`codex-acp`** (decided in #480 and #481). No plan limits; replaced.
- **Reading limits from private endpoints with the user's tokens.** Breaks the rule against touching provider tokens.
- **Sign in with ChatGPT inside Capinaut.** Recommended by OpenAI for OSS apps, but the app would hold the token.
