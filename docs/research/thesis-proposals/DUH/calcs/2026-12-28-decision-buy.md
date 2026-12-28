---
kind: calcs
company: DUH
note: proposals/2026-12-28-decision-buy.md
research_cutoff: 2026-12-28
---

# Calculation trail: DUH · 2026-12-28-decision-buy

Written by the Capinaut gateway's calc tool. Values are as reported, in the unit shown; `exact` holds each result at full precision.

## Inputs

| id | input | value | unit | period | source |
|---|---|---:|---|---|---|
| i1 | DUH close, last bar on or before the cutoff | 10.20 | EUR per share | 2026-12-23 | [^s1] |
| i2 | Entry limit (buy below) | 11.00 | EUR per share |  | [^a1] |
| i3 | Stop level | 8.50 | EUR per share |  | [^a2] |
| i4 | Position size, share of portfolio | 1 | % |  | [^a3] |
| i5 | Fair value low end (Thesis v1) | 12.70 | EUR per share (estimate) |  | [^cf1] |
| i6 | Fair value high end (Thesis v1) | 17.31 | EUR per share (estimate) |  | [^cf2] |
| i7 | Credit-stress value, k_e 18% (Thesis v1) | 10.07 | EUR per share (estimate) |  | [^cf3] |
| i8 | Diluted TBVPS 30.09.2026 | 17.66 | EUR per share |  | [^cf4] |
| i9 | Donev Investments Holding disposals, 9 to 23 December 2026 | 244,794 | shares |  | [^cf5] |
| i10 | Disposals over exchange volume, same 11 sessions | 90 | % |  | [^cf6] |
| i11 | DUH close 2026-11-30 | 11.3 | EUR per share | 2026-11-30 | [^s2] |
| i12 | DUH close 2026-12-01 | 10.05 | EUR per share | 2026-12-01 | [^s3] |

## Calculations

| id | what | formula | result | unit | exact |
|---|---|---|---:|---|---|
| c1 | ESTIMATE: upside from last close to fair value low | i5 / i1 - 1 | 24.5 | % (estimate) | 24.4747202059815663525217291265476 |
| c2 | ESTIMATE: upside from last close to fair value high | i6 / i1 - 1 | 69.7 | % (estimate) | 69.7382548263384995716205397180196 |
| c3 | ESTIMATE: upside from entry limit to fair value low | i5 / i2 - 1 | 15.4 | % (estimate) | 15.4220132819101797087019670082533 |
| c4 | ESTIMATE: upside from entry limit to fair value high | i6 / i2 - 1 | 57.4 | % (estimate) | 57.3936544753320632391390459203455 |
| c5 | Loss from last close to stop | i3 / i1 - 1 | -16.7 | % | -16.66666666666666666666666666666667 |
| c6 | Loss from entry limit to stop | i3 / i2 - 1 | -22.7 | % | -22.72727272727272727272727272727273 |
| c7 | ESTIMATE: reward to risk at last close, to fair value low | (i5 - i1) / (i1 - i3) | 1.47 | x (estimate) | 1.468483212358893981151303747592859 |
| c8 | ESTIMATE: reward to risk at entry limit, to fair value low | (i5 - i2) / (i2 - i3) | 0.68 | x (estimate) | 0.678568584404047907182886548363144 |
| c9 | ESTIMATE: entry price at which reward to risk is 1.0x, to fair value low | (i5 + i3) / 2 | 10.60 | EUR per share (estimate) | 10.59821073050505988397860818545393 |
| c10 | Portfolio loss if filled at last close and stopped at the stop level | i4 * (i1 - i3) / i1 | 0.17 | % | 0.1666666666666666666666666666666667 |
| c11 | Portfolio loss if filled at entry limit and stopped at the stop level | i4 * (i2 - i3) / i2 | 0.23 | % | 0.2272727272727272727272727272727273 |
| c12 | P/TBV on diluted TBVPS at the stop | i3 / i8 | 0.48 | x | 0.4812595269477382309214061449565911 |
| c13 | ESTIMATE: credit-stress value (k_e 18%) against last close | i7 / i1 - 1 | -1.2 | % (estimate) | -1.23522747223273470855953076922147 |
| c14 | ESTIMATE: credit-stress value (k_e 18%) against entry limit | i7 / i2 - 1 | -8.4 | % (estimate) | -8.41812001970671763884611034964173 |
| c15 | Average daily exchange volume, 11 sessions 9 to 23 December 2026 | i9 / i10 / 11 | 24,798 | shares | 24797.63636363636363636363636363636 |
| c16 | Average daily volume without the Donev disposals, same 11 sessions (assumes all disposals were on exchange) | (i9 / i10 - i9) / 11 | 2,544 | shares | 2543.636363636363636363636363636364 |
| c17 | One-day price change, 2026-11-30 to 2026-12-01 close | i12 / i11 - 1 | -11.1 | % | -11.06194690265486725663716814159292 |

[^s1]: provider=ceewire; dataset=bse-sofia:trading-sessions; issuer=63886086-21c9-471f-9921-583b49fcabd7; as_of=2026-12-23T15:30:00.913400Z; licence="Bulgarian Stock Exchange (bse-sofia.bg)"; redistribution=unknown; origin=as_filed; tool=get_prices
[^a1]: analyst=analyst; title="entry level given in chat"; as_of=2026-12-28
[^a2]: analyst=analyst; title="stop level given in chat"; as_of=2026-12-28
[^a3]: analyst=analyst; title="position size given in chat"; as_of=2026-12-28
[^cf1]: calc=calcs/2026-12-28-thesis-proposal.md#c10; title="ESTIMATE: fair value per share, low end (k_e 18%) on diluted TBVPS"
[^cf2]: calc=calcs/2026-12-28-thesis-proposal.md#c9; title="ESTIMATE: fair value per share, high end (k_e 14%) on diluted TBVPS"
[^cf3]: calc=calcs/2026-12-28-thesis-proposal.md#c20; title="ESTIMATE: value per share, credit-stress case, k_e 18%, diluted TBVPS"
[^cf4]: calc=calcs/2026-12-08-bank-valuation-capital-return.md#c40; title="SECONDARY (diluted, labelled): TBVPS 30.09.2026 assuming full conversion of DUHB convertible = (parent TCE + bond liability) / (issued shares × (1 + potential dilution 9.29%, i.e. +1,997,330 shares))"
[^cf5]: calc=calcs/2026-12-28-thesis-proposal.md#c25; title="Donev Investments Holding disposals, 9 to 23 December 2026 (11 notices)"
[^cf6]: calc=calcs/2026-12-28-thesis-proposal.md#c27; title="Disposals (c25) over exchange volume on the same 11 days"
[^s2]: provider=ceewire; dataset=bse-sofia:trading-sessions; issuer=63886086-21c9-471f-9921-583b49fcabd7; as_of=2026-11-30T15:30:00.886744Z; licence="Bulgarian Stock Exchange (bse-sofia.bg)"; redistribution=unknown; origin=as_filed; tool=get_prices
[^s3]: provider=ceewire; dataset=bse-sofia:trading-sessions; issuer=63886086-21c9-471f-9921-583b49fcabd7; as_of=2026-12-01T15:30:00.708779Z; licence="Bulgarian Stock Exchange (bse-sofia.bg)"; redistribution=unknown; origin=as_filed; tool=get_prices
