# 0004. An open Data Provider Protocol on stateless MCP, with mandatory source blocks

- **Status:** Accepted, 2026-12-03
- **Sources:** [#476](https://github.com/CeeWire/ceewire-app/issues/476), [#478](https://github.com/CeeWire/ceewire-app/issues/478), [#479](https://github.com/CeeWire/ceewire-app/issues/479), [#482](https://github.com/CeeWire/ceewire-app/issues/482)

## Context

Capinaut must work with any data vendor, and users combine providers to cover several Regions. CEEWire (the maintainers' company) is the first paid provider, so a CEEWire-shaped API would make the project look captive. No de-facto financial MCP tool shape exists, and no vendor shares a provenance or citation shape; the MCP Financial Services Interest Group has published nothing. Capinaut's headline feature, checked click-through citations, needs every fact to resolve back to a document location across the MCP boundary.

## Decision

- The **Capinaut Data Provider Protocol** is a written, semantically versioned spec plus an open conformance suite, owned by the open project (Apache-2.0).
- Built on **MCP `2026-07-28` (stateless) over Streamable HTTP**.
- **Issuer** (LEI) and **Listing** (ISIN; MIC + ticker) are separate entities.
- **8 core tools** every provider implements; prices, estimates, events, screening and standardised statements are optional capabilities declared in `describe_provider`.
- A **`source` block is required on every fact, passage and price**, with locator, licence and **origin** (*as filed / extracted / computed / translated*).
- Region access is checked inside each call (typed `not_entitled`), with one tool list for everyone.
- Events are per-Region streams pulled by the user's Host and filtered locally; price-level Events are computed locally. Providers never learn Coverage or price levels.
- A free reference provider, Capinaut EDGAR, ships with the project.

## Consequences

- Every provider, CEEWire included, must carry locators and licences end to end; CEEWire has to pass through data its current queries drop.
- Providers can't target notifications at a user's Coverage; the Host does the filtering.
- Changing a core tool is a major version; the protocol evolves by public RFC and moves to a neutral home once there are two or more independent providers.
- The provenance block can be proposed to the MCP Financial Services Interest Group after v1.

## Alternatives considered

- **Adopt an existing vendor's MCP shape.** None has provenance, and identifiers differ per vendor.
- **Keep the citation registry server-side** (as in CEEWire today). Citations wouldn't survive the MCP boundary or work across providers.
- **Per-subscriber Event queues** (asked for in #483). Would tell the provider the user's Coverage.
- **Prices as a core tool.** No free US source has prices, so the reference provider couldn't conform.
