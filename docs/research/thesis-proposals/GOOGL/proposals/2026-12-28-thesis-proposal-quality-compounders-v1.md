---
kind: thesis-proposal
company: GOOGL
issuer: { capinaut-sec: "0001652044" }
mandate: mandates/quality-compounders-v1.md
status: proposed
verdict: hold
conviction: low
valuation:
  method: "Price at which normalised free cash flow yield plus sustainable growth equals the Mandate's 9% hurdle: TTM earnings excluding equity gains (low) to FY2027 consensus EPS (high)"
  fair_value: { low: "226", high: "311", currency: USD, per: share }
  price: { value: "292.91", currency: USD, date: 2026-12-24, cite: w1 }
  cites: [c34, c43, c44]
pillars:
  - { id: p6, claim: "Returns stay high while the asset base grows: TTM ROIC stays above 20% (TTM to 30.09.2026: 29.9%, falling)", cites: [p-c70, c7] }
  - { id: p7, claim: "The capex surge is growth spending, so cash comes back: free cash flow recovers to at least 50% of net income excluding equity gains by FY2028, on the way to 80% (TTM to 30.09.2026: 14.8%). Not yet true", cites: [c17, c15] }
  - { id: p8, claim: "The search and advertising moat holds: Google Search & other keeps growing and the Google Services operating margin stays at or above 35% (Q3 2026 growth: +12.0%; FY2025 margin: 40.7%)", cites: [b-c60, b-c110] }
  - { id: p9, claim: "Net debt including leases stays below 2x EBITDA (30.09.2026: -0.62x, net cash)", cites: [c18] }
  - { id: p10, claim: "Owners are not diluted: the share count grows no more than 2% a year, and stops growing once the 2026 equity programme ends (30.09.2026: +1.80% year on year)", cites: [c20] }
catalysts:
  - { id: k1, event: "Q4 and FY2026 results and 10-K: year-end share count, 2027 capex guidance, new audit opinion", expected: "early February 2027 (estimated from last year's 10-K date)" }
  - { id: k2, event: "Appeal argument in the US search case, D.C. Circuit", expected: 2027-01-28, cites: [w4] }
  - { id: k4, event: "TPU system deliveries: most of the contracted revenue is due to be recognised", expected: "during 2027", cites: [b-s7] }
  - { id: k5, event: "Mandatory conversion of the 6.25% preferred stock into common shares", expected: "on or about 2029-05-15", cites: [s3] }
kill_criteria:
  - { id: x7, condition: "ROIC below 10% for three years in a row (Mandate veto)", status: clear, cites: [c4, c5, c6, p-c67, p-c68, p-c69, p-c70] }
  - { id: x8, condition: "Share count up more than 2% over a fiscal year, 31 December to 31 December (Mandate veto)", status: watch, cites: [c20, c21, c26] }
  - { id: x9, condition: "An accounting restatement, or a qualified audit opinion (Mandate veto)", status: clear, cites: [s5, s6] }
  - { id: x10, condition: "Free cash flow below 50% of net income excluding equity gains in each of FY2026, FY2027 and FY2028", status: watch, cites: [c17] }
  - { id: x11, condition: "TTM ROIC below 15%", status: clear, cites: [p-c70] }
  - { id: x12, condition: "Net debt including leases above 2x EBITDA", status: clear, cites: [c18] }
  - { id: x13, condition: "Google Search & other revenue falls year on year in two consecutive quarters", status: clear, cites: [b-c60] }
based_on:
  - notes/2026-12-08-business-model.md
  - notes/2026-12-08-profitability-quality.md
  - notes/2026-12-08-indebtedness.md
  - notes/2026-12-08-valuation.md
  - proposals/2026-12-28-thesis-proposal.md
research_cutoff: 2026-12-28
written_by: agent
---

> **Proposal, not a signed Thesis.** The analyst decides; thesis.md is untouched.

# Alphabet Inc. (GOOGL): Thesis proposal against "Quality compounders v1"

**Proposed verdict: hold, low conviction.** Alphabet is a high-return business with a moat you can name and net cash. But it currently fails the Mandate's cash conversion test, and the expected return clears 9% only on next year's consensus earnings. I would not add at this price.

**A veto may be weeks away.** The share count rose 1.80% in the year to 30.09.2026 (computed)[^c20]. The Mandate's veto is 2%. If Q4 repeats Q3, FY2026 growth will be 2.23% (estimated)[^c26]. The 10-K, expected in early February 2027, will settle it. If you apply the veto to a single fiscal year and it is breached, the verdict becomes **avoid**.

Amounts are in USD as reported, unless stated. TTM means the twelve months to 30.09.2026. This is a separate proposal from today's one against "Non-banks growth v1", which is unchanged.

## The case in plain words

Alphabet earned at least 29.9% on invested capital in every period from FY2020 to today (computed)[^p-c70]. It did so with net cash, and until 2025 it was buying back shares.

2026 changed the pattern. Capex took 36.9% of revenue in the first nine months (computed)[^b-c115]. Buybacks stopped, and the company sold common stock, preferred stock and bonds instead[^d-r4]. Free cash flow fell from USD 73,266m in FY2025 to USD 19,747m TTM (computed)[^d-c33][^d-c32].

So the ten-year question is what the new capital will earn. Since FY2023, each extra dollar of invested capital has come with about 22 cents of extra after-tax operating profit (computed)[^c7]. That is a good return, but well below the 42.1% average return of FY2023 (computed)[^p-c67]. If it holds, the shares can beat the hurdle. If it drops towards 10%, they will not.

## The moat

Alphabet's moat combines **scale, network effects and brand** in Search, YouTube and Android, with **switching costs** growing in Cloud. All 15 of its products with half a billion users run on its own Gemini models (reported)[^b-s11]. More users and advertisers improve the results and the ad auction, which draws in more of both; this link is my interpretation, not a filing statement. The numbers fit a real moat: a TTM gross margin of 60.9% (computed)[^p-c6], a Google Services operating margin of 40.7% in FY2025 (computed)[^b-c110], and no customer above 10% of revenue (reported)[^b-s1]. Cloud's backlog of USD 560.8bn (reported)[^b-s2] shows long customer commitments. Two forces test the moat: AI assistants that replace searches, and court-ordered limits on how Google distributes Search[^s7].

## Mandate checks

### Veto rules, applied first

| Veto rule | Result | Evidence |
|---|---|---|
| ROIC below 10% for three years in a row | **Clear** | Lowest reading since FY2020 is 29.9% (computed)[^p-c70] |
| Share count growing more than 2% a year | **Clear, on watch** | +1.80% year on year (computed)[^c20]; +1.70% in the nine months since 31.12.2025 (computed)[^c21] |
| Restatement or qualified audit opinion | **Clear** | EY's opinions on the FY2025 accounts and internal controls are unqualified (reported)[^s5]. The provider's list shows no 10-K/A or 10-Q/A from 2020 to today[^s6] |

### Conditions

| # | Condition | Result | Evidence |
|---|---|---|---|
| 1 | ROIC above 15% through a full cycle | **Pass** | 29.9% to 57.7% from FY2020 to TTM, including the weak ad market of 2022 (computed)[^p-c70][^c5] |
| 2 | Cash conversion above 80% | **Fail** | 55.4% in FY2025 (computed)[^c15]; 8.4% TTM, or 14.8% excluding equity gains[^c16][^c17]. Six-year total to FY2025: 79.9% (computed)[^c55] |
| 3 | A moat I can name | **Pass**, under legal pressure | See above |
| 4 | Net debt below 2x EBITDA | **Pass** | −0.62x including leases, so net cash (computed)[^c18] |
| 5 | Sensible capital allocation | **Not yet known** | Prices paid and received look good; the return on the build-out is unproven. The capital allocation Playbook has not been run |
| 6 | Expected return above 9% a year | **Not yet known**, close to the line | 5.7% to 9.2% depending on the cash flow used (estimated)[^c38][^c40] |

### ROIC and cash conversion by year

| Period | ROIC | Free cash flow, USD m | FCF / net income |
|---|---:|---:|---:|
| FY2020 | 36.8%[^c4] | 42,843[^c8] | 106.4%[^c11] |
| FY2021 | 57.7%[^c5] | 67,012[^c9] | 88.1%[^c12] |
| FY2022 | 44.1%[^c6] | 60,010[^c10] | 100.1%[^c13] |
| FY2023 | 42.1%[^p-c67] | 69,495[^c56] | 94.2%[^c57] |
| FY2024 | 43.4%[^p-c68] | 72,764[^d-c34] | 72.7%[^c14] |
| FY2025 | 36.7%[^p-c69] | 73,266[^d-c33] | 55.4%[^c15] |
| TTM 30.09.2026 | 29.9%[^p-c70] | 19,747[^d-c32] | 8.4%[^c16] |

All values are computed. Free cash flow is operating cash flow less purchases of property and equipment.

- Conversion last passed the 80% test in FY2023. The company does not disclose maintenance capex, so nobody outside can say how much of the fall is permanent.
- Free cash flow is before stock-based compensation, a real cost. That was USD 24,953m in FY2025 (reported)[^s8], or 34.1% of that year's free cash flow (computed)[^c54].
- TTM ROIC is somewhat understated. Invested capital includes revalued stakes in private companies that earn no operating profit.

### Net debt

Adding all USD 130.5bn of leases not yet started (reported)[^d-r5] would still leave net debt at only 0.09x EBITDA (computed)[^c19]. Purchase commitments of USD 924.4bn (reported)[^d-r4] are not debt, but they limit how fast spending can fall. November's bonds raised debt and cash together, so they barely move net debt.

### Capital allocation

| Action | Evidence | Reading |
|---|---|---|
| Buybacks FY2023–FY2025 | Average USD 118, 164 and 189 a share (computed)[^c49][^c50][^c51] | Below today's fair value range. This is hindsight, not proof of the value at the time |
| Buybacks 2026 | None in nine months; USD 69.5bn still authorised (reported)[^s3] | Stopped to fund capex |
| Common stock sold in 2026 | About USD 352 a share on average (computed)[^c52] | Above today's price and the fair value range, so a good price for existing owners |
| Wiz, March 2026 | USD 29.5bn (reported)[^s4], 0.8% of market value (computed)[^c53] | Not large for Alphabet. The equity note lists no shares issued for it[^s2][^s3] |

### Share count: why it is on watch

| Date | Shares outstanding |
|---|---:|
| 31.12.2025 | 12,088m (reported)[^s9] |
| 30.06.2026 | 12,230m (reported)[^s10] |
| 30.09.2026 | 12,294m (reported)[^s1] |

- Only about 36m more shares in Q4 would breach 2% for FY2026 (computed)[^c24]. Q3 alone added 64m (computed)[^c25].
- The at-the-market programme had USD 27.6bn left, and its main stated purpose is to cover taxes on employee stock grants (reported)[^s3]. At the current price that is about 94m shares (estimated)[^c27].
- The preferred stock converts in 2029 into at most about 54m shares, or 0.44% (computed)[^c28][^c29].
- Against that, the count is still 4.3% lower than at the end of 2022 (computed)[^c23], and it fell 1.01% in FY2025 (computed)[^c22].

## Expected return and valuation

The Mandate defines expected return as free cash flow yield plus growth. The close on 24.12.2026 was USD 292.91 (reported)[^w1], a market value of USD 3,601,036m (computed)[^c30].

**Growth input: 5.17% a year (estimated)[^c34].** A company that pays out 80% of earnings as cash can reinvest only 20%. I multiply that 20% by the average of the incremental ROIC (21.8%)[^c7] and the TTM ROIC (29.9%)[^p-c70]. This is far below today's growth on purpose, because the Mandate looks ten years ahead.

| Cash flow used | FCF yield | + Growth | Expected return | Against 9% |
|---|---:|---:|---:|---|
| Actual TTM | 0.55%[^c31] | 5.17% | 5.7%[^c38] | Below |
| TTM earnings excluding equity gains, at 80% conversion | 2.95%[^c36] | 5.17% | 8.1%[^c39] | Below |
| FY2027 consensus EPS of USD 14.89[^v-s5], at 80% conversion | 4.07%[^c37] | 5.17% | 9.2%[^c40] | Just above |

The returns are estimates. On actual TTM free cash flow, the hurdle needs 8.45% growth a year (computed)[^c32].

**The first row is too harsh and the last two are generous.** Row one charges for all the capex but credits growth from only a fifth of earnings. Rows two and three assume an 80% conversion that Alphabet does not have today. These two cases show what is really being decided:

| If half of FY2027 earnings is reinvested | Expected return |
|---|---:|
| New capital earns 21.8%, as since FY2023 | 13.4% (estimated)[^c41] |
| New capital earns 10% | 7.5% (estimated)[^c42] |

The first case is attractive, but a growth rate near 11% for ten years is a lot to ask of a company this size.

**Fair value: USD 226 to 311 a share (estimated)[^c43][^c44].** This is the price at which rows two and three each return exactly 9%. The midpoint is USD 268 (estimated)[^c58], and the current price is above it. From here, the low end is 22.9% down and the high end 6.2% up (estimated)[^c45][^c46].

The range is very sensitive to growth. With only the incremental ROIC, the low end falls to USD 186 (estimated)[^c47]. With only the TTM ROIC, the high end rises to USD 395 (estimated)[^c48]. Future dilution is not modelled.

## The two ways this goes wrong over ten years

1. **The AI build-out earns ordinary returns.** Computing capacity becomes a commodity, chips age faster than planned, and capex turns out to be the cost of staying in the race. ROIC slides towards the cost of capital, cash conversion never recovers, and owners keep funding the gap through new shares. *Early signs:* ROIC below 20%, conversion stuck below 50%, a second equity programme.
2. **Search loses its place as the front door to the internet.** AI assistants take the valuable queries, or court remedies weaken distribution. The profits that fund everything else shrink. *Early signs:* Search growth has already slowed from 19.1% to 16.8% to 12.0% over the three quarters of 2026 (computed)[^b-c44][^b-c52][^b-c60]. An appeal argument in the search case is set for 28.01.2027 (reported, web; not checked against the court calendar)[^w4].

## What would change the verdict

- **To accumulate:** FY2026 share growth ends at or below 2%, *and* either the price falls to about USD 268 or below, or cash conversion clearly starts to recover.
- **To avoid:** the FY2026 share count breaches 2% and you treat one year as enough for the veto, or any other Kill criterion is triggered.

The thresholds in p6, p7, p8, x10, x11 and x13 are my proposals, not Mandate figures. Please adjust them.

## Coverage: what is missing

This Mandate names no Method, so I used the four notes of 08.12.2026 and filled gaps from filings.

| Input | Status |
|---|---|
| ROIC, net debt, moat, valuation inputs | In the notes |
| FY2020–FY2022 figures, share count, audit opinion, buyback prices | Added here from filings |
| Capital allocation and cash generation Playbooks | **Not run.** These matter most for this Mandate |
| Ownership and management compensation Playbooks | Not run |
| Maintenance capex | Not disclosed by the company |

## Open questions

- Does "growing more than 2% a year" mean any single fiscal year, or a lasting trend? This could decide the verdict in February.
- How far below 80% may conversion fall, and for how long, when the cause is growth capex?
- What long-run growth rate do you want in the expected return? The result depends on it more than on any other input.
- Do you already hold GOOGL? No Decision is on file. For a non-holder, "hold" means do not buy.
- How many shares has Alphabet sold since 30.09.2026? No filing read here says.
- The US provider has no price service (`get_prices` returned "Unknown tool"), so the price comes from the web.

## Contradictions

- **FY2027 consensus EPS:** USD 14.89 (Yahoo Finance)[^v-s5] against USD 15.30 (247wallst)[^v-s15]. I used 14.89, as in the valuation note. The higher figure would raise the top of the range slightly.
- **Fair value against the other proposal:** the "Non-banks growth v1" proposal gives USD 249 to 325[^o-c13][^o-c14], based on P/E multiples. This one gives USD 226 to 311, based on a 9% return. The methods differ, and both ranges contain the current price.

[^c4]: calc=calcs/2026-12-28-thesis-proposal-quality-compounders-v1.md#c4; title="ROIC, FY2020"
[^c5]: calc=calcs/2026-12-28-thesis-proposal-quality-compounders-v1.md#c5; title="ROIC, FY2021"
[^c6]: calc=calcs/2026-12-28-thesis-proposal-quality-compounders-v1.md#c6; title="ROIC, FY2022"
[^c7]: calc=calcs/2026-12-28-thesis-proposal-quality-compounders-v1.md#c7; title="Incremental ROIC: change in NOPAT / change in average invested capital, FY2023 to TTM 30.09.2026"
[^c8]: calc=calcs/2026-12-28-thesis-proposal-quality-compounders-v1.md#c8; title="Free cash flow, FY2020"
[^c9]: calc=calcs/2026-12-28-thesis-proposal-quality-compounders-v1.md#c9; title="Free cash flow, FY2021"
[^c10]: calc=calcs/2026-12-28-thesis-proposal-quality-compounders-v1.md#c10; title="Free cash flow, FY2022"
[^c11]: calc=calcs/2026-12-28-thesis-proposal-quality-compounders-v1.md#c11; title="FCF / net income, FY2020"
[^c12]: calc=calcs/2026-12-28-thesis-proposal-quality-compounders-v1.md#c12; title="FCF / net income, FY2021"
[^c13]: calc=calcs/2026-12-28-thesis-proposal-quality-compounders-v1.md#c13; title="FCF / net income, FY2022"
[^c14]: calc=calcs/2026-12-28-thesis-proposal-quality-compounders-v1.md#c14; title="FCF / net income, FY2024"
[^c15]: calc=calcs/2026-12-28-thesis-proposal-quality-compounders-v1.md#c15; title="FCF / net income, FY2025"
[^c16]: calc=calcs/2026-12-28-thesis-proposal-quality-compounders-v1.md#c16; title="FCF / reported net income, TTM to 30.09.2026"
[^c17]: calc=calcs/2026-12-28-thesis-proposal-quality-compounders-v1.md#c17; title="FCF / net income excl. equity-security gains, TTM to 30.09.2026 (estimate)"
[^c18]: calc=calcs/2026-12-28-thesis-proposal-quality-compounders-v1.md#c18; title="Net debt incl. leases / EBITDA, TTM to 30.09.2026 (negative = net cash)"
[^c19]: calc=calcs/2026-12-28-thesis-proposal-quality-compounders-v1.md#c19; title="Net debt incl. leases and leases not yet commenced / EBITDA (stress)"
[^c20]: calc=calcs/2026-12-28-thesis-proposal-quality-compounders-v1.md#c20; title="Share-count growth, 30.09.2026 vs 30.09.2025"
[^c21]: calc=calcs/2026-12-28-thesis-proposal-quality-compounders-v1.md#c21; title="Share-count growth, 30.09.2026 vs 31.12.2025 (nine months, not annualised)"
[^c22]: calc=calcs/2026-12-28-thesis-proposal-quality-compounders-v1.md#c22; title="Share-count growth, FY2025"
[^c23]: calc=calcs/2026-12-28-thesis-proposal-quality-compounders-v1.md#c23; title="Share-count change, 31.12.2022 to 30.09.2026 (total)"
[^c24]: calc=calcs/2026-12-28-thesis-proposal-quality-compounders-v1.md#c24; title="Shares that can still be added in Q4 2026 before FY2026 growth passes the veto level"
[^c25]: calc=calcs/2026-12-28-thesis-proposal-quality-compounders-v1.md#c25; title="Net shares added in Q3 2026"
[^c26]: calc=calcs/2026-12-28-thesis-proposal-quality-compounders-v1.md#c26; title="FY2026 share-count growth if Q4 repeats the Q3 net addition (estimate)"
[^c27]: calc=calcs/2026-12-28-thesis-proposal-quality-compounders-v1.md#c27; title="Shares the unused ATM capacity would represent at the 24.12.2026 GOOGL close (estimate)"
[^c28]: calc=calcs/2026-12-28-thesis-proposal-quality-compounders-v1.md#c28; title="Common shares from the mandatory convertible at the maximum rates, 2029, before capped calls"
[^c29]: calc=calcs/2026-12-28-thesis-proposal-quality-compounders-v1.md#c29; title="Convertible shares / shares outstanding"
[^c30]: calc=calcs/2026-12-28-thesis-proposal-quality-compounders-v1.md#c30; title="Market capitalisation at the 24.12.2026 GOOGL close, all classes"
[^c31]: calc=calcs/2026-12-28-thesis-proposal-quality-compounders-v1.md#c31; title="FCF yield, TTM FCF / market capitalisation"
[^c32]: calc=calcs/2026-12-28-thesis-proposal-quality-compounders-v1.md#c32; title="Growth needed for the 9% hurdle on TTM FCF"
[^c34]: calc=calcs/2026-12-28-thesis-proposal-quality-compounders-v1.md#c34; title="Sustainable growth: 20% reinvested x average of incremental ROIC and TTM ROIC (estimate)"
[^c36]: calc=calcs/2026-12-28-thesis-proposal-quality-compounders-v1.md#c36; title="Normalised FCF yield on TTM earnings excl. gains (estimate)"
[^c37]: calc=calcs/2026-12-28-thesis-proposal-quality-compounders-v1.md#c37; title="Normalised FCF yield on FY2027 consensus EPS (estimate)"
[^c38]: calc=calcs/2026-12-28-thesis-proposal-quality-compounders-v1.md#c38; title="Expected return: actual TTM FCF yield + sustainable growth (estimate)"
[^c39]: calc=calcs/2026-12-28-thesis-proposal-quality-compounders-v1.md#c39; title="Expected return: normalised yield on TTM earnings + sustainable growth (estimate)"
[^c40]: calc=calcs/2026-12-28-thesis-proposal-quality-compounders-v1.md#c40; title="Expected return: normalised yield on FY2027 consensus EPS + sustainable growth (estimate)"
[^c41]: calc=calcs/2026-12-28-thesis-proposal-quality-compounders-v1.md#c41; title="Expected return, heavy reinvestment that works: 50% of FY2027 EPS reinvested at the incremental ROIC (estimate)"
[^c42]: calc=calcs/2026-12-28-thesis-proposal-quality-compounders-v1.md#c42; title="Expected return, heavy reinvestment that disappoints: 50% of FY2027 EPS reinvested at 10% (estimate)"
[^c43]: calc=calcs/2026-12-28-thesis-proposal-quality-compounders-v1.md#c43; title="Fair value low: price at which TTM normalised FCF yield + growth = 9% (estimate)"
[^c44]: calc=calcs/2026-12-28-thesis-proposal-quality-compounders-v1.md#c44; title="Fair value high: price at which FY2027E normalised FCF yield + growth = 9% (estimate)"
[^c45]: calc=calcs/2026-12-28-thesis-proposal-quality-compounders-v1.md#c45; title="Fair value low vs 24.12.2026 close (estimate)"
[^c46]: calc=calcs/2026-12-28-thesis-proposal-quality-compounders-v1.md#c46; title="Fair value high vs 24.12.2026 close (estimate)"
[^c47]: calc=calcs/2026-12-28-thesis-proposal-quality-compounders-v1.md#c47; title="Sensitivity: fair value low if growth uses incremental ROIC only (estimate)"
[^c48]: calc=calcs/2026-12-28-thesis-proposal-quality-compounders-v1.md#c48; title="Sensitivity: fair value high if growth uses TTM ROIC only (estimate)"
[^c49]: calc=calcs/2026-12-28-thesis-proposal-quality-compounders-v1.md#c49; title="Average repurchase price, FY2023 (Class A and C)"
[^c50]: calc=calcs/2026-12-28-thesis-proposal-quality-compounders-v1.md#c50; title="Average repurchase price, FY2024 (Class A and C)"
[^c51]: calc=calcs/2026-12-28-thesis-proposal-quality-compounders-v1.md#c51; title="Average repurchase price, FY2025 (Class A and C)"
[^c52]: calc=calcs/2026-12-28-thesis-proposal-quality-compounders-v1.md#c52; title="Average net price of common shares issued for cash in 2026 (offering, Berkshire placement, ATM; rounded share counts)"
[^c53]: calc=calcs/2026-12-28-thesis-proposal-quality-compounders-v1.md#c53; title="Wiz purchase price / market capitalisation"
[^c54]: calc=calcs/2026-12-28-thesis-proposal-quality-compounders-v1.md#c54; title="Stock-based compensation / free cash flow, FY2025"
[^c55]: calc=calcs/2026-12-28-thesis-proposal-quality-compounders-v1.md#c55; title="Cumulative FCF / cumulative net income, FY2020 to FY2025 (six years)"
[^c56]: calc=calcs/2026-12-28-thesis-proposal-quality-compounders-v1.md#c56; title="Free cash flow, FY2023"
[^c57]: calc=calcs/2026-12-28-thesis-proposal-quality-compounders-v1.md#c57; title="FCF / net income, FY2023"
[^c58]: calc=calcs/2026-12-28-thesis-proposal-quality-compounders-v1.md#c58; title="Midpoint of the fair value range (estimate)"
[^o-c13]: calc=calcs/2026-12-28-thesis-proposal.md#c13; title="Fair value low: FY2027E EPS x own 2022-2024 average hindsight forward P/E (estimate)"
[^o-c14]: calc=calcs/2026-12-28-thesis-proposal.md#c14; title="Fair value high: FY2027E EPS x peer median NTM P/E (estimate)"
[^b-c44]: calc=calcs/2026-12-08-business-model.md#c44
[^b-c52]: calc=calcs/2026-12-08-business-model.md#c52
[^b-c60]: calc=calcs/2026-12-08-business-model.md#c60
[^b-c110]: calc=calcs/2026-12-08-business-model.md#c110
[^b-c115]: calc=calcs/2026-12-08-business-model.md#c115
[^p-c6]: calc=calcs/2026-12-08-profitability-quality.md#c6
[^p-c67]: calc=calcs/2026-12-08-profitability-quality.md#c67
[^p-c68]: calc=calcs/2026-12-08-profitability-quality.md#c68
[^p-c69]: calc=calcs/2026-12-08-profitability-quality.md#c69
[^p-c70]: calc=calcs/2026-12-08-profitability-quality.md#c70
[^d-c32]: calc=calcs/2026-12-08-indebtedness.md#c32
[^d-c33]: calc=calcs/2026-12-08-indebtedness.md#c33
[^d-c34]: calc=calcs/2026-12-08-indebtedness.md#c34
[^s1]: provider=capinaut-sec; doc=0001652044/0001652044-26-000084/goog-20260930.htm; url=https://www.sec.gov/Archives/edgar/data/1652044/000165204426000084/goog-20260930.htm; dataset=sec-xbrl-companyfacts; title="10-Q filed 2026-10-29"; issuer=0001652044; table="XBRL financial data, 10-Q (fiscal 2026 Q3)"; row=us-gaap:CommonStockSharesOutstanding; column=2026-09-30; cell="frame CY2026Q3I"; filed=2026-10-29; period=2026-09-30; period_end=2026-09-30; concept=us-gaap:CommonStockSharesOutstanding; as_of=2026-12-28T15:39:59Z; licence="SEC EDGAR public data"; redistribution=allowed; origin=as_filed; tool=get_facts
[^s2]: provider=capinaut-sec; doc=0001652044/0001652044-26-000084/goog-20260930.htm; url=https://www.sec.gov/Archives/edgar/data/1652044/000165204426000084/goog-20260930.htm; title="10-Q Quarterly report for the period ended 2026-09-30: goog-20260930.htm"; issuer=0001652044; char_start=195300; char_end=197700; filed=2026-10-29; as_of=2026-12-28T15:41:39Z; licence="SEC EDGAR public data"; redistribution=allowed; origin=as_filed; tool=read_document
[^s3]: provider=capinaut-sec; doc=0001652044/0001652044-26-000084/goog-20260930.htm; url=https://www.sec.gov/Archives/edgar/data/1652044/000165204426000084/goog-20260930.htm; title="10-Q Quarterly report for the period ended 2026-09-30: goog-20260930.htm"; issuer=0001652044; char_start=197500; char_end=209400; filed=2026-10-29; as_of=2026-12-28T15:41:14Z; licence="SEC EDGAR public data"; redistribution=allowed; origin=as_filed; tool=read_document
[^s4]: provider=capinaut-sec; doc=0001652044/0001652044-26-000084/goog-20260930.htm; url=https://www.sec.gov/Archives/edgar/data/1652044/000165204426000084/goog-20260930.htm; title="10-Q Quarterly report for the period ended 2026-09-30: goog-20260930.htm"; issuer=0001652044; char_start=169900; char_end=172500; filed=2026-10-29; as_of=2026-12-28T15:41:47Z; licence="SEC EDGAR public data"; redistribution=allowed; origin=as_filed; tool=read_document
[^s5]: provider=capinaut-sec; doc=0001652044/0001652044-26-000018/goog-20251231.htm; url=https://www.sec.gov/Archives/edgar/data/1652044/000165204426000018/goog-20251231.htm; title="10-K Annual report for the period ended 2025-12-31: goog-20251231.htm"; issuer=0001652044; section="Item 9"; char_start=203000; char_end=214000; filed=2026-02-05; as_of=2026-12-28T15:41:10Z; licence="SEC EDGAR public data"; redistribution=allowed; origin=as_filed; tool=read_document
[^s6]: provider=capinaut-sec; url=https://www.sec.gov/Archives/edgar/data/1652044/000165204426000018/goog-20251231.htm; title="List of filings of types 10-K, 10-K/A, 10-Q/A and NT 10-K, 2020-01-01 to 2026-12-28: seven 10-Ks, no amendments; newest item linked"; issuer=0001652044; as_of=2026-12-28T15:40:05Z; licence="SEC EDGAR public data"; redistribution=allowed; origin=as_filed; tool=list_filings
[^s7]: provider=capinaut-sec; doc=0001652044/0001652044-26-000084/goog-20260930.htm; url=https://www.sec.gov/Archives/edgar/data/1652044/000165204426000084/goog-20260930.htm; title="10-Q Quarterly report for the period ended 2026-09-30: goog-20260930.htm"; issuer=0001652044; char_start=184000; char_end=195500; filed=2026-10-29; as_of=2026-12-28T15:33:56Z; licence="SEC EDGAR public data"; redistribution=allowed; origin=as_filed; tool=read_document
[^s8]: provider=capinaut-sec; doc=0001652044/0001652044-26-000018/goog-20251231.htm; url=https://www.sec.gov/Archives/edgar/data/1652044/000165204426000018/goog-20251231.htm; dataset=sec-xbrl-companyfacts; title="10-K filed 2026-02-05"; issuer=0001652044; table="XBRL financial data, 10-K (fiscal 2025 FY)"; row=us-gaap:ShareBasedCompensation; column=2025-01-01/2025-12-31; cell="frame CY2025"; filed=2026-02-05; period=FY2025; period_end=2025-12-31; concept=us-gaap:ShareBasedCompensation; as_of=2026-12-28T15:41:46Z; licence="SEC EDGAR public data"; redistribution=allowed; origin=as_filed; tool=get_facts
[^s9]: provider=capinaut-sec; doc=0001652044/0001652044-26-000018/goog-20251231.htm; url=https://www.sec.gov/Archives/edgar/data/1652044/000165204426000018/goog-20251231.htm; dataset=sec-xbrl-companyfacts; title="10-K filed 2026-02-05"; issuer=0001652044; table="XBRL financial data, 10-K (fiscal 2025 FY)"; row=us-gaap:CommonStockSharesOutstanding; column=2025-12-31; filed=2026-02-05; period=2025-12-31; period_end=2025-12-31; concept=us-gaap:CommonStockSharesOutstanding; as_of=2026-12-28T15:39:59Z; licence="SEC EDGAR public data"; redistribution=allowed; origin=as_filed; tool=get_facts
[^s10]: provider=capinaut-sec; doc=0001652044/0001652044-26-000071/goog-20260630.htm; url=https://www.sec.gov/Archives/edgar/data/1652044/000165204426000071/goog-20260630.htm; dataset=sec-xbrl-companyfacts; title="10-Q filed 2026-07-23"; issuer=0001652044; table="XBRL financial data, 10-Q (fiscal 2026 Q2)"; row=us-gaap:CommonStockSharesOutstanding; column=2026-06-30; cell="frame CY2026Q2I"; filed=2026-07-23; period=2026-06-30; period_end=2026-06-30; concept=us-gaap:CommonStockSharesOutstanding; as_of=2026-12-28T15:39:59Z; licence="SEC EDGAR public data"; redistribution=allowed; origin=as_filed; tool=get_facts
[^b-s1]: provider=capinaut-sec; doc=0001652044/0001652044-26-000018/goog-20251231.htm; url=https://www.sec.gov/Archives/edgar/data/1652044/000165204426000018/goog-20251231.htm; title="10-K Annual report for the period ended 2025-12-31: goog-20251231.htm"; issuer=0001652044; page=n/a (filing pages 59–60, Note 2 Revenues); section="Item 9"; char_start=277800; char_end=290000; filed=2026-02-05; period=FY2023, FY2024, FY2025; as_of=2026-12-08T21:03:35Z; licence="SEC EDGAR public data"; redistribution=allowed; origin=as_filed; tool=read_document
[^b-s2]: provider=capinaut-sec; doc=0001652044/0001652044-26-000084/goog-20260930.htm; url=https://www.sec.gov/Archives/edgar/data/1652044/000165204426000084/goog-20260930.htm; title="10-Q Quarterly report for the period ended 2026-09-30: goog-20260930.htm"; issuer=0001652044; page=n/a (Note 2 Revenues); char_start=82000; char_end=92000; filed=2026-10-29; period=Q3 2025, Q3 2026, 9M 2025, 9M 2026, as of 2026-09-30; as_of=2026-12-08T21:03:40Z; licence="SEC EDGAR public data"; redistribution=allowed; origin=as_filed; tool=read_document
[^b-s7]: provider=capinaut-sec; doc=0001652044/0001652044-26-000084/goog-20260930.htm; url=https://www.sec.gov/Archives/edgar/data/1652044/000165204426000084/goog-20260930.htm; title="10-Q Quarterly report for the period ended 2026-09-30: goog-20260930.htm"; issuer=0001652044; page=n/a (Item 2 MD&A: Understanding Alphabet's Financial Results, Executive Overview, Revenues); char_start=232000; char_end=258000; filed=2026-10-29; period=Q3 2026 vs Q3 2025, 9M 2026; as_of=2026-12-08T21:07:18Z; licence="SEC EDGAR public data"; redistribution=allowed; origin=as_filed; tool=read_document
[^b-s11]: provider=capinaut-sec; doc=0001652044/0001652044-26-000018/goog-20251231.htm; url=https://www.sec.gov/Archives/edgar/data/1652044/000165204426000018/goog-20251231.htm; title="10-K Annual report for the period ended 2025-12-31: goog-20251231.htm"; issuer=0001652044; page=n/a (filing pages 3–4, Item 1 Business: Overview, Making AI Helpful for Everyone, Moonshots); section="Item 1A"; char_start=14500; char_end=24000; filed=2026-02-05; period=FY2025; as_of=2026-12-08T21:07:26Z; licence="SEC EDGAR public data"; redistribution=allowed; origin=as_filed; tool=read_document
[^d-r4]: provider=capinaut-sec; doc=0001652044/0001652044-26-000084/goog-20260930.htm; url=https://www.sec.gov/Archives/edgar/data/1652044/000165204426000084/goog-20260930.htm; title="10-Q Quarterly report for the period ended 2026-09-30: goog-20260930.htm"; issuer=0001652044; section="MD&A, Liquidity and Capital Resources"; char_start=276000; char_end=288000; filed=2026-10-29; period="9M 2026 / 2026-09-30"; as_of=2026-12-08T21:04:19Z; licence="SEC EDGAR public data"; redistribution=allowed; origin=as_filed; tool=read_document
[^d-r5]: provider=capinaut-sec; doc=0001652044/0001652044-26-000084/goog-20260930.htm; url=https://www.sec.gov/Archives/edgar/data/1652044/000165204426000084/goog-20260930.htm; title="10-Q Quarterly report for the period ended 2026-09-30: goog-20260930.htm"; issuer=0001652044; section="MD&A, Future Cash Commitments and Contingent Commitments"; char_start=288000; char_end=290500; filed=2026-10-29; period=2026-09-30; as_of=2026-12-08T21:04:22Z; licence="SEC EDGAR public data"; redistribution=allowed; origin=as_filed; tool=read_document
[^v-s5]: provider=web; doc=https://finance.yahoo.com/quote/googl/analysis; url=https://finance.yahoo.com/quote/googl/analysis; title=Alphabet Inc. (GOOGL) Analyst Ratings, Estimates and Forecasts; page=n/a; period="FY2026E and FY2027E (EPS 19.54 / 14.89; revenue USD 499.65bn / 636.42bn; 51/53 EPS analysts, 51/50 revenue analysts)"; as_of=2026-12-08; redistribution=unknown; origin=extracted; method=web page read by agent (WebFetch)
[^v-s15]: provider=web; doc=https://247wallst.com/investing/2026/12/01/prediction-alphabet-stock-could-be-one-of-2027s-biggest-ai-winners/; url=https://247wallst.com/investing/2026/12/01/prediction-alphabet-stock-could-be-one-of-2027s-biggest-ai-winners/; title=Prediction: Alphabet Stock Could Be One of 2027's Biggest AI Winners; page=n/a; period="FY2027E (EPS 15.30, revenue USD 636.4bn; consensus provider not named)"; as_of=2026-12-01; redistribution=unknown; origin=extracted; method=web page read by agent (WebFetch)
[^w1]: provider=web; url=https://stockanalysis.com/stocks/googl/history/; title="Alphabet (GOOGL) Stock Price History"; period=2026-12-24; as_of=2026-12-28; redistribution=unknown; origin=extracted; method="web page read by agent (WebFetch)"
[^w4]: provider=web; url=https://turnpagedigital.com/cases/google-search-ads; title="Google Ads Antitrust Case: Advertiser Claims, Explained"; period="argument date 2027-01-28; page published 2026-10-13, later updated"; as_of=2026-12-28; redistribution=unknown; origin=extracted; method="web page read by agent (WebFetch); same date on adsantitrust.com/google-ads-lawsuit"
