---
kind: decision-proposal
company: DUH
action: buy
size: "1% of portfolio"
price: { value: "10.20", currency: EUR, date: 2026-12-23, cite: s1 }
entry: { below: "11.00", currency: EUR }
exit: { stop: "8.50", currency: EUR }
thesis: thesis.md
thesis_version: 1
research_cutoff: 2026-12-28
status: proposed
written_by: agent
---

> **Proposal, not a signed Decision.** The analyst decides.

# DUH: buy 1% of portfolio below EUR 11.00, stop EUR 8.50

## Rationale

Buy 1% of the portfolio[^a1] in the ordinary share (XBUL: DUH) below EUR 11.00[^a2], with a stop at EUR 8.50[^a3]. This acts on Thesis v1, signed 2026-12-28: verdict buy, conviction low.

- **Price.** The last close is EUR 10.20 on 2026-12-23[^s1], below the entry limit. The Thesis values the share at EUR 12.70 to 17.31 (estimated)[^t-c10][^t-c9].
- **What it relies on.** Bank capital (p1), ROTCE above 13% without fair-value gains (p2) and contained credit costs (p4) carry the valuation. The deposit franchise (p3) and TBVPS growth (p5) support it.
- **Size.** The Thesis has low conviction and x3 and x4 are on `watch`. A fill at the last close, stopped at EUR 8.50, costs 0.17% of the portfolio[^c10]. A fill at the limit costs 0.23%[^c11]. Both assume the stop fills at its level.

## Test against the Thesis

| Test | Result | Evidence |
|---|---|---|
| Action vs. verdict | **Consistent** | Buy on a `buy` verdict. Conviction is low, and the Thesis calls it a close call against `hold`. |
| Price vs. fair value | **Below the range** | At EUR 10.20[^s1], upside is 24.5% to the low end[^c1] and 69.7% to the high end[^c2] (estimated). |
| Entry level vs. fair value | **Below the range, thin at the limit** | At EUR 11.00[^a2], upside to the low end is 15.4% (estimated)[^c3]. |
| Reward to risk, to the low end | **Flag** | 1.47x at the last close[^c7], but 0.68x at the entry limit[^c8] (estimated). It is 1.0x at about EUR 10.60 (estimated)[^c9]. |
| Stop vs. valuation | **Below the stress value** | EUR 8.50[^a3] is 0.48x diluted TBVPS[^c12]. The low-end credit-stress value is EUR 10.07 (estimated)[^t-c20]. |
| Stop vs. recent trading | **Outside the recent range** | Closes ran from EUR 10.00[^s2] to EUR 11.40[^s3] between 2026-11-20 and 2026-12-23. I did not check a longer history. |
| Open urgent Update Proposals | **None** | The only other file in `proposals/` is the accepted Thesis proposal. |

### Kill criteria

Status is as signed in Thesis v1. The provider lists no DUH filing after 2026-12-23, so I found nothing new there to change it. I did not re-check Moldindconbank or NBM sources.

| Id | Criterion, shortened | Status | Evidence |
|---|---|---|---|
| x1 | Moldindconbank adjusted CET1 below 8.5% | clear | About 20.7% on a bound (estimated)[^t-c17]. CET1 itself is not disclosed. |
| x2 | TCE/TA below 6.0% | clear | DUH 15.99% at 30.09.2026[^cap-c3]; Moldindconbank 15.83% at 30.06.2026[^cap-c22]. |
| x3 | Liquid cover of uninsured deposits below 100%, or LCR below 100% | **watch** | 1.34x on a proxy[^fun-c15]. Uninsured deposits and the bank's LCR are not disclosed. |
| x4 | ROTCE without fair-value gains below 13% for a full year | **watch** | 13.8% TTM (estimated)[^t-c6]; 11.6% with a 1.0% loan cost of risk (estimated)[^t-c18]. |
| x5 | Allowances below 100% of Stage 3 with EPS growing, or CRE above 300% of capital | clear | Allowances 187% of Stage 3[^crd-c4]; CRE about 22.5% of equity (estimated)[^crd-c55]. |
| x6 | P/TBV above justified P/TBV | clear | 0.58x diluted[^t-c3] against 0.72x at the low end (estimated)[^t-c8]. |
| x7 | NBM restricts the bank's dividend to DUH | clear | Profit distribution table, H1 2026[^cap-s8]. |

## What argues against the decision

1. **The entry limit is loose for this stop.** Above about EUR 10.60[^c9], the loss to the stop is larger than the gain to the low end of fair value. The Thesis says to lean on the low end.
2. **There is little cushion if credit costs normalise.** The low-end stress value is 1.2% below the last close[^c13] and 8.4% below the entry limit[^c14] (estimated).
3. **A board-linked holder is selling.** Donev Investments Holding sold 244,794 shares from 9 to 23 December 2026[^t-c25], about 90% of exchange volume[^t-c27]. The latest notice is for 23 December[^s4]. Its remaining holding is unknown.
4. **The stop may not fill at EUR 8.50.** Volume averaged 24,798 shares a day over those 11 sessions[^c15]. Without the Donev sales it was about 2,544[^c16], assuming all of them went through the exchange. The close fell 11.1% in one day on 2026-12-01[^c17].
5. **A price stop is not a Kill criterion.** Selling pressure alone could trigger it while p1 to p5 still hold. Equally, x1 to x4 could fail well above EUR 8.50.
6. **The main evidence is still to come.** The FY2026 reports (k2) are expected in April 2027. They will be the first full-year test of p2 and x4.

## Points for the analyst

- **Entry.** Consider a limit of EUR 10.60 or lower, or a higher stop, if you want at least 1.0x to the low end.
- **Stop.** Say whether EUR 8.50 means a sale or a review of the Thesis, and whether it is tested on the close.
- **Exit above.** None was given, so none is recorded. The fair value range is EUR 12.70 to 17.31 (estimated)[^t-c10][^t-c9].

## Open questions

- What is 1% of the portfolio in EUR? Without it I cannot say how many days of volume the purchase, or a stopped sale, would take.
- How many shares does Donev Investments Holding still own?

## Contradictions

None found.

[^s1]: provider=ceewire; dataset=bse-sofia:trading-sessions; title="DUH end-of-day close, XBUL"; issuer=63886086-21c9-471f-9921-583b49fcabd7; period=2026-12-23; as_of=2026-12-23T15:30:00.913400Z; licence="Bulgarian Stock Exchange (bse-sofia.bg)"; redistribution=unknown; origin=as_filed; tool=get_prices
[^s2]: provider=ceewire; dataset=bse-sofia:trading-sessions; title="DUH end-of-day close, XBUL (lowest close in the window; same on 2026-12-22)"; issuer=63886086-21c9-471f-9921-583b49fcabd7; period=2026-12-21; as_of=2026-12-21T15:30:01.128145Z; licence="Bulgarian Stock Exchange (bse-sofia.bg)"; redistribution=unknown; origin=as_filed; tool=get_prices
[^s3]: provider=ceewire; dataset=bse-sofia:trading-sessions; title="DUH end-of-day close, XBUL (highest close in the window)"; issuer=63886086-21c9-471f-9921-583b49fcabd7; period=2026-12-04; as_of=2026-12-04T15:30:00.990754Z; licence="Bulgarian Stock Exchange (bse-sofia.bg)"; redistribution=unknown; origin=as_filed; tool=get_prices
[^s4]: provider=ceewire; doc=9c5e1d9c-0b93-460f-b5c1-5f0f95c261ea; url=https://fms.capital/content/download.php?id=713199; title="Вътрешна информация по чл. 17, §1, във вр. с чл. 7 от Регламент №596/2014 на ЕП и на Съвета (download.php?id=713199)"; issuer=63886086-21c9-471f-9921-583b49fcabd7; filed=2026-12-23T16:57:29+00:00; as_of=2026-12-23T16:58:27.213992Z; licence="BSE regulatory disclosure (via x3news)"; redistribution=unknown; origin=as_filed; tool=list_filings
[^cap-s8]: provider=ceewire; doc=e59c7246-624e-452e-a2f8-9f9147e69052; title=Moldindconbank — Raportul semestrial (MICB-msi-5099.pdf), F02.00 profit and profit distribution table; page=10; period=H1 2026; as_of=2026-11-21T21:07:14.373879Z; redistribution=unknown; origin=as_filed
[^a1]: analyst=analyst; title="position size given in chat"; as_of=2026-12-28
[^a2]: analyst=analyst; title="entry level given in chat"; as_of=2026-12-28
[^a3]: analyst=analyst; title="stop level given in chat"; as_of=2026-12-28
[^c1]: calc=calcs/2026-12-28-decision-buy.md#c1
[^c2]: calc=calcs/2026-12-28-decision-buy.md#c2
[^c3]: calc=calcs/2026-12-28-decision-buy.md#c3
[^c7]: calc=calcs/2026-12-28-decision-buy.md#c7
[^c8]: calc=calcs/2026-12-28-decision-buy.md#c8
[^c9]: calc=calcs/2026-12-28-decision-buy.md#c9
[^c10]: calc=calcs/2026-12-28-decision-buy.md#c10
[^c11]: calc=calcs/2026-12-28-decision-buy.md#c11
[^c12]: calc=calcs/2026-12-28-decision-buy.md#c12
[^c13]: calc=calcs/2026-12-28-decision-buy.md#c13
[^c14]: calc=calcs/2026-12-28-decision-buy.md#c14
[^c15]: calc=calcs/2026-12-28-decision-buy.md#c15
[^c16]: calc=calcs/2026-12-28-decision-buy.md#c16
[^c17]: calc=calcs/2026-12-28-decision-buy.md#c17
[^t-c3]: calc=calcs/2026-12-28-thesis-proposal.md#c3
[^t-c6]: calc=calcs/2026-12-28-thesis-proposal.md#c6
[^t-c8]: calc=calcs/2026-12-28-thesis-proposal.md#c8
[^t-c9]: calc=calcs/2026-12-28-thesis-proposal.md#c9
[^t-c10]: calc=calcs/2026-12-28-thesis-proposal.md#c10
[^t-c17]: calc=calcs/2026-12-28-thesis-proposal.md#c17
[^t-c18]: calc=calcs/2026-12-28-thesis-proposal.md#c18
[^t-c20]: calc=calcs/2026-12-28-thesis-proposal.md#c20
[^t-c25]: calc=calcs/2026-12-28-thesis-proposal.md#c25
[^t-c27]: calc=calcs/2026-12-28-thesis-proposal.md#c27
[^cap-c3]: calc=calcs/2026-12-08-bank-capital-leverage-solvency.md#c3
[^cap-c22]: calc=calcs/2026-12-08-bank-capital-leverage-solvency.md#c22
[^crd-c4]: calc=calcs/2026-12-08-bank-credit-asset-quality.md#c4
[^crd-c55]: calc=calcs/2026-12-08-bank-credit-asset-quality.md#c55
[^fun-c15]: calc=calcs/2026-12-08-bank-funding-liquidity.md#c15
