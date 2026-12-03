# 0006. Foundation ownership, Apache-2.0 with DCO, and CEEWire as a separate company

- **Status:** Accepted, 2026-12-03
- **Sources:** [#482](https://github.com/CeeWire/ceewire-app/issues/482), [#488](https://github.com/CeeWire/ceewire-app/issues/488), [#490](https://github.com/CeeWire/ceewire-app/issues/490), [#492](https://github.com/CeeWire/ceewire-app/issues/492)

## Context

Capinaut is started by the owner of CEEWire, a commercial data business that will be one paid provider. The protocol must look neutral to other providers. Signing needs a legal entity: Microsoft Artifact Signing accepts EU organisations but individuals only in the US or Canada, and only the App Store publisher can send iPhone pushes. Someone must hold the name, domain, GitHub org and keys, and pay the relay, fees and index site. Codex use is allowed only while Capinaut is free and unhosted.

## Decision

- The project is owned by a **Bulgarian private-benefit foundation** (фондация в частна полза, ЗЮЛНЦ), owner as sole founder and manager with a named successor. Its bylaws lock the trademark, domain and keys to the open-source purpose (not sellable, not even to CEEWire) and require yearly disclosure of CEEWire's funding. It becomes public-benefit with a real board later.
- **CEEWire becomes a separate EOOD** when it starts charging; a non-profit may not run the paid data business.
- **Apache-2.0 for good, DCO sign-off, no CLA.**
- The foundation holds the domain, org `capinaut`, EU trademark (filed in the owner's name first, then transferred), Apple and Microsoft accounts and the built-in plugin signing key. Signing only in CI with a second maintainer's approval; two people per key.
- CEEWire's interest is disclosed (README, About, website, first-run provider step); CEEWire pays the running costs openly. No telemetry or referral tracking.

## Consequences

- Without a CLA, no single party can relicense the code.
- CEEWire gets no special position: it is listed as one optional provider, "built by the maintainers' company".
- Until there is a board, governance rests on the owner plus one trusted keyholder.
- If Artifact Signing refuses a new entity, SignPath Foundation's free signing is the fallback.

## Alternatives considered

- **Estonian MTÜ via e-Residency.** About €500–2,000 more a year, needs two members, banking is hard.
- **Estonian foundation (SA).** Needs about four people.
- **Estonian company (OÜ).** Assets can't be locked to the purpose; risk of a taxable presence in Bulgaria.
- **Umbrella foundations (Commonhaus, SFC, OSC).** None will act as Apple or Microsoft publisher.
- **Brand it "by CEEWire".** Would make the protocol look captive and limit reach outside CEE.
- **CLA.** Rejected in favour of DCO.
