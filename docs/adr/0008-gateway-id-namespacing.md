# 0008. The gateway namespaces provider ids; source blocks stay untouched

- **Status:** Accepted, 2026-12-03
- **Sources:** founding spec §3.10, §5.3, §6.3; Data Provider Protocol 0.1.0 §2; first gateway implementation (`packages/gateway`)

## Context

The gateway is one Data Provider in front of all of the user's providers (§3.10). The protocol makes `issuer_id`, `listing_id`, `document_id` and cursors provider-scoped and opaque (protocol §2), so two providers can issue the same id (`iss-1`, `doc-1`) for different things, and a call such as `get_issuer(issuer_id)` carries nothing else that says which provider owns the id. The gateway must route every call that carries an id to exactly one upstream, without keeping per-session state (the protocol is stateless) and without a lookup table that could be lost or grow without bound.

At the same time, citations are made from **source blocks** (FORMAT.md §4.3: `provider=…; doc=…`), which the harness copies from tool results, and which Capinaut later checks against the provider that issued them (§3.12). A source block must say what the provider itself said.

## Decision

- Ids the gateway returns are written `<providerId>:<id>`, where `providerId` is the provider's id in the gateway config (lower-case, no `:`). Ids coming in are split at the first `:` and routed to that provider with the original id. An id without a known provider prefix is `not_found`.
- This applies to the id fields of results (`issuer_id`, `listing_id`, `document_id`) **outside** `source` blocks, and to cursors. Inside a `source` block nothing is rewritten: `source.provider`, `source.document_id` and `source.issuer_id` stay exactly as the upstream sent them.
- So the gateway id of a cited document is derivable from the citation: `<gateway id of source.provider>:<source.document_id>`. Config ids should equal the providers' own declared ids; `describe_provider.upstream[].declared_id` lists the mapping when they differ.
- Routed calls take routed cursors (`<providerId>:<cursor>`); fan-out calls (search without an issuer) take one composite cursor, `capinaut-gateway:<base64url JSON of provider → cursor>`.
- Regions keep their ids unless two providers declare the same id; then both become `<providerId>:<region>`.
- `resolve` and issuer-less `search_documents` fan out; each merged item is tagged `gateway_provider`. Partial failures add `gateway_errors` to the result (the protocol's output schemas do not forbid extra properties). If every provider fails, the typed error is passed on.

## Consequences

- Stateless and lossless: any id the gateway ever returned can be routed again, by any gateway process with the same config, with no table.
- Renaming a provider in the config changes its gateway ids. Ids stored in the workspace should be stored as the provider's own id plus the provider (as source blocks and `dossier.md` already do), not as gateway ids.
- A harness talking to the gateway sees ids with a prefix and source blocks without one. That is deliberate: the prefix is a routing handle, the source block is the citation. Instructions (Harness Pack) tell the agent to cite source blocks, not ids from result bodies.
- Ids are opaque to the conformance suite, which passes against the gateway unchanged.
- The prefix is plain text, so a model can read which provider an id came from. It must not parse ids for anything else.

## Alternatives considered

- **Pass ids through unchanged and route by trying every provider.** Ambiguous when two providers know the same id, wasteful otherwise, and it would silently fall back between sources (the protocol forbids silent fallback).
- **An id table in the gateway** (random gateway ids mapped to provider ids). Needs storage, breaks across Hosts and restarts, and grows without bound.
- **Opaque encoded ids** (base64 of provider + id). Equally stateless, but unreadable to the analyst and the model, and harder to debug, with no gain.
- **Rewrite `source.provider` and `source.document_id` too.** Would make citations name the gateway instead of the issuer of the data, and break citation checks against the provider.
