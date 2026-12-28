---
kind: thesis-proposal
company: DUH
issuer: { ceewire: "63886086-21c9-471f-9921-583b49fcabd7" }
mandate: mandates/banks-long-term-quality-value.md
status: accepted
verdict: buy
conviction: low
valuation:
  method: "Justified P/TBV = (ROTCE - g) / (k_e - g), on ROTCE without 2026 fair-value gains, k_e 14-18%, g 3%, diluted TBVPS"
  fair_value: { low: "12.70", high: "17.31", currency: EUR, per: share }
  price: { value: "10.20", currency: EUR, date: 2026-12-23, cite: s1 }
  cites: [c9, c10]
pillars:
  - { id: p1, claim: "Moldindconbank stays far above its capital floor: total own funds ratio above 18% (23.37% at 31.07.2026) and DUH TCE/TA above 12% (15.99% at 30.09.2026)", cites: [w1, cap-c3] }
  - { id: p2, claim: "ROTCE without fair-value gains stays above 13% (13.8% TTM to 30.09.2026, estimated)", cites: [c6] }
  - { id: p3, claim: "The deposit franchise holds: current accounts at least 55% of deposits (60.2%) and loan-to-deposit below 90% (78.1%)", cites: [fun-c4, fun-c1] }
  - { id: p4, claim: "Credit costs stay contained: loan cost of risk below 0.47% (0.19% annualised in 9M 2026) and allowances above 150% of Stage 3 (187%)", cites: [c15, crd-c47, crd-c4] }
  - { id: p5, claim: "TBVPS keeps compounding above 10% a year (19.9% five-year CAGR to 31.12.2025)", cites: [val-c25] }
catalysts:
  - { id: k1, event: "NBM monetary policy meeting: first signal on whether the 11% base rate has peaked", expected: 2027-02-11, cites: [w3] }
  - { id: k2, event: "Moldindconbank and DUH FY2026 annual reports: H2 2026 funding cost, credit quality and capital", expected: 2027-04 }
  - { id: k3, event: "DUH annual general meeting: first dividend, or a buyback price cap above EUR 10", expected: 2027-06 }
kill_criteria:
  - { id: x1, condition: "Moldindconbank CET1 after 100% of unrealised bond losses falls below 8.5%", status: clear, cites: [c17] }
  - { id: x2, condition: "TCE/TA falls below 6.0% at DUH or at Moldindconbank", status: clear, cites: [cap-c3, cap-c22] }
  - { id: x3, condition: "Liquid assets cover less than 100% of Moldindconbank's uninsured deposits, or its LCR falls below 100%", status: watch, cites: [fun-c15] }
  - { id: x4, condition: "ROTCE without fair-value gains is below 13% for a full financial year", status: watch, cites: [c6, c18] }
  - { id: x5, condition: "Allowances fall below 100% of Stage 3 loans while EPS is growing, or CRE exceeds 300% of capital", status: clear, cites: [crd-c4, crd-c55] }
  - { id: x6, condition: "P/TBV rises above the justified P/TBV recomputed on the latest ROTCE without fair-value gains", status: clear, cites: [c3, c8] }
  - { id: x7, condition: "The NBM blocks or restricts Moldindconbank's dividend to DUH", status: clear, cites: [cap-s8] }
based_on:
  - notes/2026-12-08-bank-capital-leverage-solvency.md
  - notes/2026-12-08-bank-credit-asset-quality.md
  - notes/2026-12-08-bank-profitability-earnings-quality.md
  - notes/2026-12-08-bank-funding-liquidity.md
  - notes/2026-12-08-bank-valuation-capital-return.md
  - notes/2026-12-08-valuation.md
  - notes/2026-12-08-indebtedness.md
  - notes/2026-12-08-profitability-quality.md
  - notes/2026-12-08-business-model.md
research_cutoff: 2026-12-28
written_by: agent
---

> **Proposal, not a signed Thesis.** The analyst decides; thesis.md is untouched.

# Doverie United Holding (DUH): Thesis proposal

## Final investment verdict

**BUY, low conviction.** The price is below my estimate of value even after removing the 2026 investment gains. Conviction is low because the quality case is not proven: fee income fails the Mandate's test, returns clear the 13% hurdle only narrowly, and key ratios for the bank are not published.

**This is a close call against HOLD.** If you read the Mandate as "superior franchises only", HOLD is the consistent answer until the FY2026 reports.

## Executive thesis

DUH is in substance a 78.21% stake in Moldindconbank (MICB)[^val-s5], a well-capitalised Moldovan bank with 24.2% of system deposits[^fun-s8]. Tangible book per share grew 19.9% a year over five years[^val-c25], yet the stock trades at 0.54x TBV[^c2] and 2.86x trailing earnings[^c4]. Reported ROTCE of 20.6%[^val-c6] overstates the run-rate: without the 9M 2026 fair-value gains it is about 13.8% (estimated)[^c6]. At that level the shares are worth EUR 12.70 to 17.31 (estimated)[^c10][^c9], against a price of EUR 10.20[^s1].

## Mandate checks

| Check | Result | Evidence |
|---|---|---|
| Adjusted CET1 at least 8.5% (veto) | **Pass on a bound** | CET1 is not disclosed. MICB's total own funds ratio is 23.37% at 31.07.2026[^w1]. Even if every non-deposit financial liability were Tier 2, CET1 would be about 20.7% (estimated)[^c17]. MICB has no AT1-type instruments[^cap-s7]. Unrealised losses on amortised-cost securities are nil as reported[^cap-c7]. |
| TCE/TA at least 6.0% (veto) | **Pass** | DUH 15.99% at 30.09.2026[^cap-c3]; MICB 15.83% at 30.06.2026[^cap-c22]. |
| Liquid cover for uninsured deposits (veto) | **Pass on a proxy, not proven** | Uninsured deposits are not disclosed. If all corporate deposits are uninsured, cover is 1.34x[^fun-c15]. Liquid assets are 39.1% of all deposits[^fun-c13], so cover drops below 1.0x if the uninsured share exceeds that. The NBM reports bank LCRs from 135% upwards at 30.09.2026[^w2]. |
| Low-cost deposit franchise | **Partly met** | Current accounts are 60.2% of deposits[^fun-c4] and individuals hold 70.9%[^fun-c6]. True non-interest-bearing deposits are not disclosed. Deposit interest expense rose 52.4% in 9M 2026[^fun-c26]. No reliable deposit beta can be computed. |
| Sticky fee income above 25% of revenue | **Fail** | Net fees are 12.5% of MICB revenue in H1 2026[^prf-c30], down from 15.6%[^prf-c31]. DUH's banking non-interest income reaches 25.2%[^prf-c55] only by counting FX gains. |
| Underwriting integrity | **Flagged** | Allowances are 187% of Stage 3[^crd-c4], down from 261% at end-2025[^crd-c10]. They cover only 52.5% of loans the NBM classes as non-performing (30.06.2026)[^crd-c19]. CRE is about 22.5% of equity (estimated)[^crd-c55], well inside 300%. |
| Sustainable ROTCE above 13% | **Narrow pass** | 13.8% without 2026 fair-value gains (estimated)[^c6]. With loan losses at an illustrative 1.0%, it is 11.6% (estimated)[^c18], a fail. |
| Positive five-year TBVPS CAGR | **Pass** | 19.9% to 31.12.2025[^val-c25], with no dividends found. |
| P/TBV at or below justified P/TBV | **Pass** | 0.58x diluted[^c3], against 0.72x to 0.98x (estimated)[^c8][^c7]. |

**Coverage.** All five bank notes exist, dated 2026-12-08. There is no signed Thesis, earlier proposal, Field Note or top-level note on DUH.

## Kill-switch and cross-agent contradiction audit

No veto is triggered. The five notes do pull against each other in four places:

1. **High returns against low-quality growth.** Group pre-tax profit rose 19.1% in 9M 2026[^prf-c61], but only 2.2% without fair-value gains[^prf-c60]. Those gains were 28.8% of pre-tax profit[^prf-c62]. The investments behind them now equal 16.4% of tangible equity[^c24].
2. **Low credit cost against fast loan growth.** Loan cost of risk was 0.19% annualised in 9M 2026[^crd-c47], after loan growth of 29.2% in FY2025[^crd-c28] and 15.9% in nine months[^crd-c29]. Stage 3 loans rose 50.7% over those nine months[^crd-c30]. These loans have not been through a downturn.
3. **Strong funding against rising funding cost.** MICB's cost of funds rose from 2.01% to 2.20%[^prf-c14][^prf-c15] between H2 2025 and H1 2026 (annualised), while the average policy rate fell from about 6.05% to 5.48% (estimated)[^prf-c16][^prf-c17]. The NBM base rate has since gone from 7.00%[^prf-s11] to 11.00%[^w3], and no MICB accounts yet cover that period.
4. **Strong bank capital against no cash for DUH holders.** MICB pays dividends up, but DUH's payout was 0% for FY2025[^val-c33].

## Normalised earnings and return profile

| Case | ROTCE | Value per share, k_e 18% to 14% |
|---|---:|---:|
| Reported TTM to 30.09.2026 (undiluted TBVPS) | 20.6%[^val-c6] | EUR 22.11 to 30.15 (estimated)[^val-c10][^val-c9] |
| **Base: 2026 fair-value gains removed** | **13.8% (estimated)**[^c6] | **EUR 12.70 to 17.31 (estimated)**[^c10][^c9] |
| Stress: base plus 1.0% loan cost of risk | 11.6% (estimated)[^c18] | EUR 10.07 to 13.74 (estimated)[^c20][^c19] |

- **Mid-cycle ROTCE:** about 12% to 14%. This is my judgement from the base and stress cases. Average ROE over FY2023 to FY2025 was higher, at 16.9%[^prf-c79].
- **TBVPS growth:** close to ROTCE while nothing is paid out, before Moldovan leu translation losses. Those were EUR 7.3m in 9M 2026[^s2].
- **What removes the cushion:** ROTCE falls to 13% if loan cost of risk reaches about 0.47% (estimated)[^c15]. It was 0.34% in FY2025[^crd-c50].

## Valuation

- **Method.** Justified P/TBV with your 8 December inputs: cost of equity 14% and 18%, growth 3%. I changed the ROTCE input, not those.
- **Base ROTCE.** I subtract all EUR 25.5m of 9M 2026 fair-value gains[^s3] from trailing parent profit. This assumes the gains were untaxed and belonged wholly to the parent. Removing all of them is cautious, but any Q4 2025 gains are still included.
- **Share basis.** The base and stress cases use diluted TBVPS of EUR 17.66[^val-c40], because the convertible bond converts at EUR 5.11[^deb-s5], well below the price.
- **Upside.** 24% to the low end and 70% to the high end (estimated)[^c12][^c11].
- **What the price implies.** At an 18% cost of equity, a sustainable ROTCE of about 11.7% (estimated)[^c13]. That is roughly the stress case, so the price already allows for normal loan losses, but not for a crisis.
- **Which end to lean on.** Moldovan inflation was 11.52% in November 2026[^w3], against a 3% growth input and a 14% low-case cost of equity. I would lean on the low end.

## New since the 8 December notes

- **Price.** EUR 10.20 on 2026-12-23[^s1], down from the EUR 11.35 used in the notes[^val-s1].
- **Persistent insider-linked selling.** Donev Investments Holding reported disposals on 11 consecutive trading days, 9 to 23 December: 244,794 shares[^c25], or 1.14% of the company[^c26]. That is about 90% of exchange volume on those days[^c27]. Its executive director, Ivan Donev, is deputy chair of DUH's supervisory board[^s4]. The notices give no reason and no remaining holding.
- **Buyback cap.** The authorised buyback price range is EUR 4 to EUR 10[^s5], so the company cannot buy at the current price.
- **Policy rate.** The NBM held at 11.00% on 17 December 2026[^w3].

## Key pre-mortem risks

1. **Moldovan credit and funding squeeze.** Rates at 11% raise deposit costs and strain recent borrowers together. A 100bp rise in the cost of all deposits, with no loan repricing, takes about 3.4pp off ROTCE (estimated)[^c16]. Raising allowances to cover all NBM-classified loans would cost DUH about 7.5% of tangible equity before tax (estimated)[^c22].
2. **Value never reaches shareholders.** DUH keeps retaining profit, invests it in listed equities and low-return businesses, and the discount becomes permanent. Continued selling by a board-linked holder would add to that.

## What would change the verdict

- **To HOLD:** ROTCE without fair-value gains below 13% in FY2026, loan cost of risk above 0.47%, or a price inside the fair-value range without better evidence.
- **To higher conviction:** published MICB CET1, LCR and uninsured deposits that confirm the proxies, a stable H2 2026 margin, and a first DUH dividend.
- **To AVOID:** any of x1, x2 or x3 triggered.

## Open questions

- **MICB CET1, Tier 1, LCR, NSFR and leverage ratio.** Not in the provider or on the NBM register page. The NBM's interactive database (https://bnm.md/bdi/pages/reports/drsb/DRSB1.xhtml?id=0&lang=ro) lists CET1, LCR and NSFR by bank, but I could not run the query. Looking this up by hand would settle x1 and most of x3.
- **Uninsured deposits.** What share of MICB deposits is above the guarantee limit?
- **Fair-value gains.** Are the EUR 25.5m realised, and on which holdings? How much fell in Q4 2025?
- **Mid-cycle cost of risk.** The 1.0% in the stress case is my illustration, with no source behind it. MICB's loss history through 2014 to 2020 would anchor it.
- **Donev Investments Holding.** How many shares does it still own, and why is it selling?
- **Dividends.** Are there NBM limits on what MICB can pay up?
- **Cost of equity.** Do 14% and 18% still hold with the base rate at 11%?

## Contradictions

- **MICB cost-to-income direction.** MICB reports an improvement, from 44.06% in H1 2025[^s6] to 41.85% in H1 2026[^s7]. The profitability note computes a deterioration from FINREP lines, from 37.3%[^prf-c20] to 39.4%[^prf-c19]. The definitions differ and MICB's is not given. I kept the computed figures.
- **Non-performing loans.** Stage 3 was 1.53% of loans at 30.06.2026[^crd-c13], but NBM categories C to E were 5.70%[^crd-c17]. The underwriting check passes on the first and fails on the second.
- **Value range.** The 8 December bank valuation note gives EUR 22.11 to 30.15[^val-c10][^val-c9]. This proposal uses EUR 12.70 to 17.31[^c10][^c9], because it removes fair-value gains and uses diluted shares.
- **Treasury shares.** The Q3 2026 report says no shares have been bought back[^s5], while its equity and cash-flow statements show treasury-share movements[^val-s4].
- **NBM sector ranges.** The LCR range and the policy-rate details were read from page summaries, not checked against the raw page text. The page does not say outright that the LCR range covers every bank.

[^s1]: provider=ceewire; dataset=bse-sofia:trading-sessions; title="DUH end-of-day close, XBUL"; issuer=63886086-21c9-471f-9921-583b49fcabd7; period=2026-12-23; as_of=2026-12-23T15:30:00.913400Z; licence="Bulgarian Stock Exchange (bse-sofia.bg)"; redistribution=unknown; origin=as_filed; tool=get_prices
[^s2]: provider=ceewire; doc=cd166921-447f-4e30-92f7-544ef02509b1; url=https://www.x3news.com/show/download.php?id=712152; title="Тримесечен консолидиран отчет за трето тримесечие на 2026 г. (download.php?id=712152)"; issuer=63886086-21c9-471f-9921-583b49fcabd7; page=3; filed=2026-12-03T17:32:00+00:00; period="9M 2026"; as_of=2026-12-03T17:36:41.182455Z; licence="BSE regulatory disclosure (via x3news)"; redistribution=unknown; origin=as_filed; tool=read_document
[^s3]: provider=ceewire; doc=cd166921-447f-4e30-92f7-544ef02509b1; url=https://www.x3news.com/show/download.php?id=712152; title="Тримесечен консолидиран отчет за трето тримесечие на 2026 г. (download.php?id=712152)"; issuer=63886086-21c9-471f-9921-583b49fcabd7; page=83; filed=2026-12-03T17:32:00+00:00; period="9M 2026"; as_of=2026-12-03T17:36:41.182455Z; licence="BSE regulatory disclosure (via x3news)"; redistribution=unknown; origin=as_filed; tool=read_document
[^s4]: provider=ceewire; doc=9c5e1d9c-0b93-460f-b5c1-5f0f95c261ea; url=https://fms.capital/content/download.php?id=713199; title="Вътрешна информация по чл. 17, §1, във вр. с чл. 7 от Регламент №596/2014 на ЕП и на Съвета (download.php?id=713199)"; issuer=63886086-21c9-471f-9921-583b49fcabd7; page=1; filed=2026-12-23T16:57:29+00:00; as_of=2026-12-23T16:58:17.968631Z; licence="BSE regulatory disclosure (via x3news)"; redistribution=unknown; origin=as_filed; tool=read_document
[^s5]: provider=ceewire; doc=cd166921-447f-4e30-92f7-544ef02509b1; url=https://www.x3news.com/show/download.php?id=712152; title="Тримесечен консолидиран отчет за трето тримесечие на 2026 г. (download.php?id=712152)"; issuer=63886086-21c9-471f-9921-583b49fcabd7; page=177; filed=2026-12-03T17:32:00+00:00; period=2026-09-30; as_of=2026-12-03T17:36:41.182455Z; licence="BSE regulatory disclosure (via x3news)"; redistribution=unknown; origin=as_filed; tool=read_document
[^s6]: provider=ceewire; doc=04f0ee82-6338-4fcf-8af5-fba93e793f2f; url=https://emitent-msi.market.md/ro/displayfile/4660; title="Moldindconbank — Raportul semestrial (MICB-msi-4660.pdf)"; issuer=c7548ef7-d713-4d48-aabb-1020d4683131; page=11; page_end=11; section="Page 11"; chunk_id=0c1d7b3c-7330-440e-ba40-38ba34ab6594; filed=2025-08-29T00:00:00+00:00; period="H1 2025"; as_of=2026-11-21T21:06:39.788676Z; licence="MSE / MSI regulatory disclosure"; redistribution=unknown; origin=as_filed; tool=search_documents
[^s7]: provider=ceewire; doc=e59c7246-624e-452e-a2f8-9f9147e69052; url=https://emitent-msi.market.md/ro/displayfile/5099; title="Moldindconbank — Raportul semestrial (MICB-msi-5099.pdf)"; issuer=c7548ef7-d713-4d48-aabb-1020d4683131; page=11; page_end=11; section="Page 11"; chunk_id=2b84f0e3-1739-41eb-9d31-db31b04be5ee; filed=2026-09-01T00:00:00+00:00; period="H1 2026"; as_of=2026-11-21T21:07:14.373929Z; licence="MSE / MSI regulatory disclosure"; redistribution=unknown; origin=as_filed; tool=search_documents
[^w1]: provider=web; url=https://bnm.md/ro/content/bancile-licentiate-din-republica-moldova; title="BNM, Băncile licențiate din Republica Moldova, BC Moldindconbank S.A."; period=2026-07-31; as_of=2026-12-28; redistribution=unknown; origin=extracted; method="web-fetch agent page summary; matches the 2026-12-08 capital note"
[^w2]: provider=web; url=https://bnm.md/ro/content/situatia-financiara-sectorului-bancar-pentru-9-luni-ale-anului-2026; title="BNM, Situația financiară a sectorului bancar pentru 9 luni ale anului 2026 (published 23.12.2026)"; period=2026-09-30; as_of=2026-12-28; redistribution=unknown; origin=extracted; method="web-fetch agent page summary, raw text not seen"
[^w3]: provider=web; url=https://bnm.md/ro/content/decizia-de-politica-monetara-17122026; title="BNM, Decizia de politică monetară, 17.12.2026"; period=2026-12-17; as_of=2026-12-28; redistribution=unknown; origin=extracted; method="web-fetch agent page summary, raw text not seen"
[^cap-s7]: provider=ceewire; doc=e59c7246-624e-452e-a2f8-9f9147e69052; title=Moldindconbank — Raportul semestrial (MICB-msi-5099.pdf), FINREP F01.03 equity; page=8; period=30.06.2026; as_of=2026-11-21T21:07:14.373740Z; redistribution=unknown; origin=as_filed
[^cap-s8]: provider=ceewire; doc=e59c7246-624e-452e-a2f8-9f9147e69052; title=Moldindconbank — Raportul semestrial (MICB-msi-5099.pdf), F02.00 profit and profit distribution table; page=10; period=H1 2026; as_of=2026-11-21T21:07:14.373879Z; redistribution=unknown; origin=as_filed
[^prf-s11]: provider=web; doc=NBM monetary policy decisions 18.06.2026 and 05.11.2026 (also https://bnm.md/en/content/monetary-policy-decision-18062026); url=https://bnm.md/en/content/monetary-policy-decision-05112026; title=NBM monetary policy decisions 2026 (5.00% held 19.03, 6.50% on 07.05, 7.00% on 18.06, 7.50% on 06.08, 9% on 17.09 per press, 11.00% on 05.11.2026); page=n/a; period=2026; as_of=2026-12-08; redistribution=unknown; origin=as_filed
[^fun-s8]: provider=ceewire; doc=e59c7246-624e-452e-a2f8-9f9147e69052; title=Moldindconbank — Raportul semestrial (MICB-msi-5099.pdf), section V semi-annual management report; page=11; period=H1 2026 (30.06.2026); as_of=2026-11-21T21:07:14.373929Z; redistribution=unknown; origin=as_filed
[^val-s1]: provider=ceewire; doc=bse-sofia:trading-sessions (listing ceewire:XBUL:DUH); title=BSE Sofia trading sessions, DUH end-of-day close; page=n/a; period=2026-12-07; as_of=2026-12-07T15:30:00.978282Z; redistribution=unknown; origin=as_filed
[^val-s4]: provider=ceewire; doc=cd166921-447f-4e30-92f7-544ef02509b1; title=Тримесечен консолидиран отчет за трето тримесечие на 2026 г. (download.php?id=712152), cash-flow statement (financing) and statement of changes in equity; page=7–8; period=2025-01-01..2026-09-30; as_of=2026-12-03T17:36:41.182455Z; redistribution=unknown; origin=as_filed
[^val-s5]: provider=ceewire; doc=cd166921-447f-4e30-92f7-544ef02509b1; title=Тримесечен консолидиран отчет за трето тримесечие на 2026 г. (download.php?id=712152), group structure; page=16; period=2026-09-30; as_of=2026-12-03T17:37:47.664247Z; redistribution=unknown; origin=as_filed
[^deb-s5]: provider=ceewire; doc=f7c1d7a2-3ef1-4ad3-811c-2f49a68aa3ca; title=Тримесечен отчет по чл.100б от ЗППЦК на емитент на облигации (download.php?id=711664); page=2-6; period=Q3 2026 (30.09.2026); as_of=2026-11-30T14:36:25.548430Z; redistribution=unknown; origin=as_filed
[^c2]: calc=calcs/2026-12-28-thesis-proposal.md#c2
[^c3]: calc=calcs/2026-12-28-thesis-proposal.md#c3
[^c4]: calc=calcs/2026-12-28-thesis-proposal.md#c4
[^c6]: calc=calcs/2026-12-28-thesis-proposal.md#c6
[^c7]: calc=calcs/2026-12-28-thesis-proposal.md#c7
[^c8]: calc=calcs/2026-12-28-thesis-proposal.md#c8
[^c9]: calc=calcs/2026-12-28-thesis-proposal.md#c9
[^c10]: calc=calcs/2026-12-28-thesis-proposal.md#c10
[^c11]: calc=calcs/2026-12-28-thesis-proposal.md#c11
[^c12]: calc=calcs/2026-12-28-thesis-proposal.md#c12
[^c13]: calc=calcs/2026-12-28-thesis-proposal.md#c13
[^c15]: calc=calcs/2026-12-28-thesis-proposal.md#c15
[^c16]: calc=calcs/2026-12-28-thesis-proposal.md#c16
[^c17]: calc=calcs/2026-12-28-thesis-proposal.md#c17
[^c18]: calc=calcs/2026-12-28-thesis-proposal.md#c18
[^c19]: calc=calcs/2026-12-28-thesis-proposal.md#c19
[^c20]: calc=calcs/2026-12-28-thesis-proposal.md#c20
[^c22]: calc=calcs/2026-12-28-thesis-proposal.md#c22
[^c24]: calc=calcs/2026-12-28-thesis-proposal.md#c24
[^c25]: calc=calcs/2026-12-28-thesis-proposal.md#c25
[^c26]: calc=calcs/2026-12-28-thesis-proposal.md#c26
[^c27]: calc=calcs/2026-12-28-thesis-proposal.md#c27
[^cap-c3]: calc=calcs/2026-12-08-bank-capital-leverage-solvency.md#c3
[^cap-c7]: calc=calcs/2026-12-08-bank-capital-leverage-solvency.md#c7
[^cap-c22]: calc=calcs/2026-12-08-bank-capital-leverage-solvency.md#c22
[^crd-c4]: calc=calcs/2026-12-08-bank-credit-asset-quality.md#c4
[^crd-c10]: calc=calcs/2026-12-08-bank-credit-asset-quality.md#c10
[^crd-c13]: calc=calcs/2026-12-08-bank-credit-asset-quality.md#c13
[^crd-c17]: calc=calcs/2026-12-08-bank-credit-asset-quality.md#c17
[^crd-c19]: calc=calcs/2026-12-08-bank-credit-asset-quality.md#c19
[^crd-c28]: calc=calcs/2026-12-08-bank-credit-asset-quality.md#c28
[^crd-c29]: calc=calcs/2026-12-08-bank-credit-asset-quality.md#c29
[^crd-c30]: calc=calcs/2026-12-08-bank-credit-asset-quality.md#c30
[^crd-c47]: calc=calcs/2026-12-08-bank-credit-asset-quality.md#c47
[^crd-c50]: calc=calcs/2026-12-08-bank-credit-asset-quality.md#c50
[^crd-c55]: calc=calcs/2026-12-08-bank-credit-asset-quality.md#c55
[^prf-c14]: calc=calcs/2026-12-08-bank-profitability-earnings-quality.md#c14
[^prf-c15]: calc=calcs/2026-12-08-bank-profitability-earnings-quality.md#c15
[^prf-c16]: calc=calcs/2026-12-08-bank-profitability-earnings-quality.md#c16
[^prf-c17]: calc=calcs/2026-12-08-bank-profitability-earnings-quality.md#c17
[^prf-c19]: calc=calcs/2026-12-08-bank-profitability-earnings-quality.md#c19
[^prf-c20]: calc=calcs/2026-12-08-bank-profitability-earnings-quality.md#c20
[^prf-c30]: calc=calcs/2026-12-08-bank-profitability-earnings-quality.md#c30
[^prf-c31]: calc=calcs/2026-12-08-bank-profitability-earnings-quality.md#c31
[^prf-c55]: calc=calcs/2026-12-08-bank-profitability-earnings-quality.md#c55
[^prf-c60]: calc=calcs/2026-12-08-bank-profitability-earnings-quality.md#c60
[^prf-c61]: calc=calcs/2026-12-08-bank-profitability-earnings-quality.md#c61
[^prf-c62]: calc=calcs/2026-12-08-bank-profitability-earnings-quality.md#c62
[^prf-c79]: calc=calcs/2026-12-08-bank-profitability-earnings-quality.md#c79
[^fun-c1]: calc=calcs/2026-12-08-bank-funding-liquidity.md#c1
[^fun-c4]: calc=calcs/2026-12-08-bank-funding-liquidity.md#c4
[^fun-c6]: calc=calcs/2026-12-08-bank-funding-liquidity.md#c6
[^fun-c13]: calc=calcs/2026-12-08-bank-funding-liquidity.md#c13
[^fun-c15]: calc=calcs/2026-12-08-bank-funding-liquidity.md#c15
[^fun-c26]: calc=calcs/2026-12-08-bank-funding-liquidity.md#c26
[^val-c6]: calc=calcs/2026-12-08-bank-valuation-capital-return.md#c6
[^val-c9]: calc=calcs/2026-12-08-bank-valuation-capital-return.md#c9
[^val-c10]: calc=calcs/2026-12-08-bank-valuation-capital-return.md#c10
[^val-c25]: calc=calcs/2026-12-08-bank-valuation-capital-return.md#c25
[^val-c33]: calc=calcs/2026-12-08-bank-valuation-capital-return.md#c33
[^val-c40]: calc=calcs/2026-12-08-bank-valuation-capital-return.md#c40
