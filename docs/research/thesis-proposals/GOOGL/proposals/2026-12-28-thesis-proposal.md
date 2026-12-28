---
kind: thesis-proposal
company: GOOGL
issuer: { capinaut-sec: "0001652044" }
mandate: mandates/non-banks-growth-v1.md
status: proposed
verdict: hold
conviction: medium
valuation:
  method: "Forward P/E on FY2027 consensus EPS: own 2022-2024 average (low) to peer median (high)"
  fair_value: { low: "249", high: "325", currency: USD, per: share }
  price: { value: "292.91", currency: USD, date: 2026-12-24, cite: w1 }
  cites: [c12, c13, c14, v-s5]
pillars:
  - { id: p1, claim: "Total revenue keeps growing more than 20% year on year (Q3 2026: +24.7%)", cites: [b-c67, v-c67] }
  - { id: p2, claim: "Google Cloud grows at least 40% year on year with a segment operating margin of at least 25% (Q3 2026: +102.6%, 36.2%)", cites: [b-c65, b-c112] }
  - { id: p3, claim: "Google Search & other keeps growing at least 8% year on year (Q3 2026: +12.0%, slowing)", cites: [b-c60] }
  - { id: p4, claim: "Debt excluding leases stays below 25% of total assets (30.09.2026: 12.6%)", cites: [c1] }
  - { id: p5, claim: "The AI build-out keeps earning its cost: TTM ROIC stays at or above 25% (TTM to 30.09.2026: 29.9%, falling)", cites: [p-c70] }
catalysts:
  - { id: k1, event: "Q4 and FY2026 results, with 2027 capex guidance and the updated debt maturity schedule", expected: "early February 2027 (estimated from last year's 10-K date)" }
  - { id: k2, event: "Appeal argument in the US search case, D.C. Circuit", expected: 2027-01-28, cites: [w4] }
  - { id: k3, event: "Final judgment in the US ad-tech case, then appeals", expected: "not dated", cites: [s10] }
  - { id: k4, event: "TPU system deliveries: most of the contracted revenue is due to be recognised", expected: "during 2027", cites: [b-s7] }
kill_criteria:
  - { id: x1, condition: "Total revenue growth below 20% year on year in two consecutive quarters", status: clear, cites: [b-c59, b-c67] }
  - { id: x2, condition: "Debt excluding leases at or above 25% of total assets at any quarter end", status: clear, cites: [c1, c20] }
  - { id: x3, condition: "TTM free cash flow negative at two consecutive quarter ends while Google Cloud growth is below 40% year on year", status: clear, cites: [d-c32, b-c65] }
  - { id: x4, condition: "Google Search & other revenue falls year on year in any quarter", status: clear, cites: [b-c60] }
  - { id: x5, condition: "TTM ROIC below 20%", status: clear, cites: [p-c70] }
  - { id: x6, condition: "A court order in force (not stayed) that forces the sale of a core search, browser, mobile or advertising asset", status: clear, cites: [s10] }
based_on:
  - notes/2026-12-08-business-model.md
  - notes/2026-12-08-profitability-quality.md
  - notes/2026-12-08-indebtedness.md
  - notes/2026-12-08-valuation.md
research_cutoff: 2026-12-28
written_by: agent
---

> **Proposal, not a signed Thesis.** The analyst decides; thesis.md is untouched.

# Alphabet Inc. (GOOGL): Thesis proposal against "Non-banks growth v1"

**Proposed verdict: hold, medium conviction.** Alphabet passes the Mandate's growth and debt tests. It clearly fails the CEO-ownership test, and the price already sits inside the estimated fair value range. I would not open or add to a position under this Mandate at this price.

**One decision is yours.** The Mandate says the CEO "should own > 10%". It does not call this a veto. If you treat it as one, the verdict becomes **avoid**, whatever the other results.

Amounts are in USD as reported, unless stated. TTM means the twelve months to 30.09.2026. The four notes run to 08.12.2026. This proposal adds the price, total assets, CEO holdings, insider filings, market growth and the November bond issues, up to 28.12.2026.

## The case in plain words

Alphabet is growing faster as it gets larger. Revenue rose 15.1% in FY2025 (computed)[^b-c37], then 21.8%, 24.2% and 24.7% year on year in the first three quarters of 2026 (computed)[^b-c51][^b-c59][^b-c67].

**The growth above 20% comes from Cloud.** Cloud revenue rose 102.6% in Q3 2026 (computed)[^b-c65] and supplied 61.6% of the group's revenue increase (computed)[^c10]. Without Cloud, revenue grew 11.1% (computed)[^c9]. A Thesis under this Mandate is therefore mainly a view on Cloud.

**Cloud has contracts behind it.** Its backlog was USD 560.8bn at 30.09.2026 (reported)[^b-s2], and its operating margin reached 36.2% in Q3 2026 (computed)[^b-c112]. Some of the growth is TPU hardware sales, which the company does not quantify[^b-s7].

**The cost is very high.** Capex took 36.9% of revenue in 9M 2026 (computed)[^b-c115]. Free cash flow was USD −4,804m in 9M 2026 (computed)[^d-c35], and the company raised USD 138,276m of net external financing in the same period (computed)[^d-c40]. ROIC has fallen from 43.4% in FY2024 (computed)[^p-c68] to 29.9% TTM (computed)[^p-c70]. That is still high, but the direction matters.

## Mandate checks

The Mandate labels nothing as a veto. I read growth, debt and CEO ownership as its three main conditions, because each has a number. The rest are preferences ("nice", "great", "amazing", "not a must").

| # | Condition | Result | Evidence |
|---|---|---|---|
| 1 | Revenue growth > 20% | **Pass** on current figures | Q3 2026 +24.7% (computed)[^b-c67]; TTM +22.2% (computed)[^v-c67]. The last full year, FY2025, was below the bar at +15.1% (computed)[^b-c37] |
| 2 | Good prospects for more growth | **Pass**, dependent on Cloud | Cloud backlog USD 560.8bn (reported)[^b-s2]; consensus revenue growth of 27.4% for FY2027 (computed from consensus)[^c11] |
| 3 | Self-financed growth (nice to have) | **Not met in 2026** | 9M 2026 free cash flow USD −4,804m (computed)[^d-c35]; net external financing USD 138,276m (computed)[^d-c40]. The Mandate tolerates some outside funding |
| 4 | Debt < 25% of assets | **Pass** | 12.6% excluding leases (computed)[^c1]; see the debt section |
| 5 | Profitability (not a must) | **Pass** | TTM operating margin 33.3% (computed)[^v-c68]; net margin excluding equity-security gains 28.3% (estimated)[^p-c40] |
| 6 | Acting CEO owns > 10% | **Fail** | Sundar Pichai holds about 0.025% of all shares (computed)[^c7] |
| 7 | Recent insider transactions (great to have) | **Not met on the filings read** | No open-market purchase found; see the insider section. Not every filing was read |
| 8 | Growing market | **Pass** | Cloud infrastructure spending +55% in Q3 2026 (reported, press)[^w2]; global advertising +11% in 2026 (forecast)[^w3] |
| 9 | Good moat | **Pass**, under legal pressure | TTM gross margin 60.9% (computed)[^p-c6]; Google Services margin 40.7% in FY2025 (computed)[^b-c110]; court-ordered limits on search distribution[^s10] |

### Debt against assets

| Definition, 30.09.2026 | Share of total assets |
|---|---:|
| Debt excluding leases, USD 126,118m[^d-c1] | 12.6% (computed)[^c1] |
| Debt including leases | 15.0% (computed)[^c2] |
| Debt including leases and the mandatory convertible preferred | 16.8% (computed)[^c3] |
| All liabilities, for reference | 32.5% (computed)[^c4] |

- Total assets were USD 1,003,312m (reported)[^s1]. If you read "debt levels" as all liabilities, the test **fails**. I used financial debt.
- Alphabet has borrowed more since quarter end: EUR 6bn on 05.11.2026 (reported)[^s11] and CAD 6bn on 24.11.2026 (reported)[^s12]. At those days' ECB rates that is USD 6,734m[^c17] and USD 4,188m[^c18] (computed). Pro forma debt is about 13.5% of assets (estimated)[^c20].
- About USD 166,280m of further debt would bring the ratio to 25%, if the cash raised stayed on the balance sheet (computed)[^c5]. Debt rose USD 77,575m in the first nine months of 2026 (computed)[^d-c38].
- Asset growth flatters the ratio. Non-marketable securities rose from USD 68,687m to USD 135,230m in nine months (reported)[^s1], and 2026 earnings include large equity-security gains[^v-s6].

### CEO ownership

- At 25.11.2026 Pichai held 227,560 Class A and 1,682,408 Class C shares directly. Two family annuity trusts held 555,732 Class C shares each (reported)[^s3]. That totals 3,021,432 shares (computed)[^c6].
- This is 0.025% of all shares (computed)[^c7], or 0.026% with unvested stock units (computed)[^c8].
- The founders hold the control. In April 2026 Larry Page had 27.4% and Sergey Brin 25.3% of the votes (reported)[^s2]. Both are directors, but neither is CEO, so this does not satisfy the test as written.

### Insider transactions

| Insider | What was filed | Reading |
|---|---|---|
| Pichai, CEO | November: share vesting with tax withholding at USD 278.58[^s3]. December: 154 dividend-equivalent units[^s4] | Routine |
| Pichai, CEO | 18.03.2026: five Class C sales of 1,615 to 9,969 shares, at average prices of USD 306.21 to 310.18[^s5] | Sale |
| Brin, director | 30.11.2026: gifts of 58,220 Class A and 58,220 Class C shares[^s6] | Gift |
| Hennessy, chair | 12.11.2026: sold 300 Class C shares at USD 300.00 under a pre-set trading plan[^s7] | Small sale |
| Arnold, director | 01.12.2026: notice to sell 82 Class C shares[^s8] | Small sale |
| Shriram, director | November: transfers between family holdings and trusts, coded as gifts[^s13][^s9] | No market signal |

All rows are as reported. I read these filings, not every Form 4 filed in 2026.

### Market growth and moat

- **Cloud:** Synergy Research put Q3 2026 cloud infrastructure spending at USD 168bn, up 55%, with Google at 16% (reported, press)[^w2]. Google Cloud's own growth of 102.6% (computed)[^b-c65] was faster, although its revenue also includes Workspace and TPU sales.
- **Advertising:** WPP Media forecasts global growth of 11% in 2026 and 8.5% in 2027, and 10.8% for search in 2026 (forecast)[^w3]. This is a slower market than cloud.
- **Moat:** gross margin has widened by 4.2 percentage points since FY2023 (computed)[^p-c82]. Search revenue has not shrunk with AI answers so far, but its growth slowed from 19.1% to 16.8% to 12.0% over the three quarters of 2026 (computed)[^b-c44][^b-c52][^b-c60].

## Valuation

| Step | Value |
|---|---:|
| Close, 24.12.2026 | USD 292.91 (reported)[^w1] |
| FY2027 consensus EPS, read 08.12.2026 | USD 14.89 (reported)[^v-s5] |
| Forward P/E at this price | 19.7x (computed)[^c12] |
| **Low:** own 2022–2024 average, 16.7x[^v-c62] | USD 249, −15.1% (estimated)[^c13][^c15] |
| **High:** peer median, 21.9x[^v-c101] | USD 325, +11.1% (estimated)[^c14][^c16] |
| Midpoint | USD 287 (estimated)[^c22] |
| Stress: the 2022 low, 15.2x[^v-c32] | USD 227, −22.7% (estimated)[^c23][^c24] |

- **Why this method.** Reported P/E is distorted by equity-security gains: 14.9x as reported (computed)[^v-c13] against 26.3x without them (estimated)[^v-c22], both at the 08.12.2026 close. Free cash flow is distorted by capex. Forward consensus EPS is the least distorted measure in the notes.
- **What it says.** The price is slightly above the midpoint, and the downside to the low end is larger than the upside to the high end. That does not support a buy.
- **Limits.** The low multiple uses earnings later achieved, not the consensus of the time. The EPS and peer multiples date from 08.12.2026. There is no DCF, because long-run capex cannot be evidenced from the notes. A higher consensus EPS would raise the whole range.

## Main risks (pre-mortem)

If this goes wrong over the next two years, the likely reasons are:

1. **Cloud growth normalises before capex does.** TPU deliveries are lumpy, and growth outside Cloud is only 11.1% (computed)[^c9]. The 20% test would then fail.
2. **Free cash flow turns negative.** TTM free cash flow is still positive at USD 19,747m (computed)[^d-c32] only because Q4 2025 contributed USD 24,551m (computed)[^c21]. That quarter drops out with the FY2026 results.
3. **Commitments become debt.** Purchase commitments are USD 924.4bn, and leases not yet started are USD 130.5bn (reported)[^d-r4][^d-r5]. The debt ratio above excludes both.
4. **Dilution.** The company raised common and preferred equity in 2026, and USD 27.6bn of its share-sale programme was unused at 30.09.2026 (reported)[^d-r4].
5. **Search weakens.** AI substitution or the court's distribution and data-sharing remedies could slow Search further. Both sides have appealed the search judgment[^s10], and argument is set for 28.01.2027 (reported, web; not checked against the court calendar)[^w4]. In ad tech, the court refused a forced sale in September 2026, but final judgment was still pending in the 10-Q[^s10].

## What would change the verdict

- **To accumulate:** you waive the CEO-ownership test, and either the price falls towards the low end of the range or FY2027 EPS estimates rise clearly without help from equity gains.
- **To avoid:** you treat CEO ownership as a veto, or any Kill criterion is triggered.
- **Closest to moving:** x3. Its cash-flow half could be met soon, but its Cloud half is far from met.

CEO ownership is not a Kill criterion here. It already fails, so it would be triggered on the day you sign. It needs your waiver or your veto instead.

The thresholds in p2, p3, p5, x3 and x5 are my proposals, not figures from the Mandate. Please adjust them.

## Coverage: what is missing

| Playbook in the Mandate's Method | Status |
|---|---|
| Business model, profitability, indebtedness, valuation | Run, 08.12.2026 |
| Ownership, management compensation | Not run; only the CEO, founder and insider checks above |
| Cash generation, capital allocation | Not run; partly covered by the indebtedness note |
| Subsidiaries | Not run; matters for Waymo and the Crux AI joint venture |

These gaps are one reason conviction is medium, not high.

## Open questions

- Is "CEO should own > 10%" a veto, or can founder control stand in for it?
- Does "debt levels" mean financial debt (pass) or all liabilities (fail)?
- Do you already hold GOOGL? The Dossier has no Decision on file. "Hold" for a non-holder means do not buy.
- How much Cloud growth is TPU hardware, and how much is recurring? The filings do not say.
- What share of capex is maintenance? The company does not disclose it.
- Do any unread 2026 Form 4s show open-market purchases?
- The US provider offers no prices (`get_prices` returned "Unknown tool"), so the price comes from the web.

## Contradictions

- **FY2027 consensus EPS:** USD 14.89 (Yahoo Finance)[^v-s5] against USD 15.30 (247wallst)[^v-s15]. I used 14.89, as in the valuation note, because the same source covers the peers.
- **Date of the ad-tech remedies decision:** the 10-Q says September 2026[^s10]. One web article dates it to 23 December[^w5]. I used the 10-Q. Both say a breakup was rejected.

[^c1]: calc=calcs/2026-12-28-thesis-proposal.md#c1; title="Total debt excl. leases / total assets, 30.09.2026"
[^c2]: calc=calcs/2026-12-28-thesis-proposal.md#c2; title="Total debt incl. operating and finance leases / total assets, 30.09.2026"
[^c3]: calc=calcs/2026-12-28-thesis-proposal.md#c3; title="Debt incl. leases and mandatory convertible preferred / total assets, 30.09.2026"
[^c4]: calc=calcs/2026-12-28-thesis-proposal.md#c4; title="Total liabilities / total assets, 30.09.2026 (broader reading, for reference)"
[^c5]: calc=calcs/2026-12-28-thesis-proposal.md#c5; title="Extra debt that would take debt excl. leases to 25% of assets, if proceeds stay on the balance sheet"
[^c6]: calc=calcs/2026-12-28-thesis-proposal.md#c6; title="Shares held by the CEO directly and through the two family annuity trusts, excl. unvested GSUs, 25.11.2026"
[^c7]: calc=calcs/2026-12-28-thesis-proposal.md#c7; title="CEO holding / total Class A+B+C shares (share count 21.10.2026)"
[^c8]: calc=calcs/2026-12-28-thesis-proposal.md#c8; title="CEO holding incl. unvested GSUs / total Class A+B+C shares"
[^c9]: calc=calcs/2026-12-28-thesis-proposal.md#c9; title="Revenue growth excluding Google Cloud, Q3 2026 vs Q3 2025"
[^c10]: calc=calcs/2026-12-28-thesis-proposal.md#c10; title="Google Cloud share of the increase in total revenues, Q3 2026 vs Q3 2025"
[^c11]: calc=calcs/2026-12-28-thesis-proposal.md#c11; title="Consensus revenue growth FY2027E vs FY2026E"
[^c12]: calc=calcs/2026-12-28-thesis-proposal.md#c12; title="NTM P/E proxy at 24.12.2026 close (FY2027 consensus EPS)"
[^c13]: calc=calcs/2026-12-28-thesis-proposal.md#c13; title="Fair value low: FY2027E EPS x own 2022-2024 average hindsight forward P/E (estimate)"
[^c14]: calc=calcs/2026-12-28-thesis-proposal.md#c14; title="Fair value high: FY2027E EPS x peer median NTM P/E (estimate)"
[^c15]: calc=calcs/2026-12-28-thesis-proposal.md#c15; title="Fair value low vs 24.12.2026 close (estimate)"
[^c16]: calc=calcs/2026-12-28-thesis-proposal.md#c16; title="Fair value high vs 24.12.2026 close (estimate)"
[^c17]: calc=calcs/2026-12-28-thesis-proposal.md#c17; title="Euro notes closed 05.11.2026, converted at the ECB rate of that day"
[^c18]: calc=calcs/2026-12-28-thesis-proposal.md#c18; title="Canadian dollar notes closed 24.11.2026, converted at the ECB cross rate of that day"
[^c20]: calc=calcs/2026-12-28-thesis-proposal.md#c20; title="Pro forma debt excl. leases / total assets, with proceeds added to assets (estimate)"
[^c21]: calc=calcs/2026-12-28-thesis-proposal.md#c21; title="Free cash flow of Q4 2025 alone (TTM to 30.09.2026 less 9M 2026)"
[^c22]: calc=calcs/2026-12-28-thesis-proposal.md#c22; title="Midpoint of the fair value range (estimate)"
[^c23]: calc=calcs/2026-12-28-thesis-proposal.md#c23; title="Stress value: FY2027E EPS x year-end 2022 hindsight forward P/E (estimate)"
[^c24]: calc=calcs/2026-12-28-thesis-proposal.md#c24; title="Stress value vs 24.12.2026 close (estimate)"
[^b-c37]: calc=calcs/2026-12-08-business-model.md#c37
[^b-c44]: calc=calcs/2026-12-08-business-model.md#c44
[^b-c51]: calc=calcs/2026-12-08-business-model.md#c51
[^b-c52]: calc=calcs/2026-12-08-business-model.md#c52
[^b-c59]: calc=calcs/2026-12-08-business-model.md#c59
[^b-c60]: calc=calcs/2026-12-08-business-model.md#c60
[^b-c65]: calc=calcs/2026-12-08-business-model.md#c65
[^b-c67]: calc=calcs/2026-12-08-business-model.md#c67
[^b-c110]: calc=calcs/2026-12-08-business-model.md#c110
[^b-c112]: calc=calcs/2026-12-08-business-model.md#c112
[^b-c115]: calc=calcs/2026-12-08-business-model.md#c115
[^p-c6]: calc=calcs/2026-12-08-profitability-quality.md#c6
[^p-c40]: calc=calcs/2026-12-08-profitability-quality.md#c40
[^p-c68]: calc=calcs/2026-12-08-profitability-quality.md#c68
[^p-c70]: calc=calcs/2026-12-08-profitability-quality.md#c70
[^p-c82]: calc=calcs/2026-12-08-profitability-quality.md#c82
[^d-c1]: calc=calcs/2026-12-08-indebtedness.md#c1
[^d-c32]: calc=calcs/2026-12-08-indebtedness.md#c32
[^d-c35]: calc=calcs/2026-12-08-indebtedness.md#c35
[^d-c38]: calc=calcs/2026-12-08-indebtedness.md#c38
[^d-c40]: calc=calcs/2026-12-08-indebtedness.md#c40
[^v-c13]: calc=calcs/2026-12-08-valuation.md#c13
[^v-c22]: calc=calcs/2026-12-08-valuation.md#c22
[^v-c32]: calc=calcs/2026-12-08-valuation.md#c32
[^v-c62]: calc=calcs/2026-12-08-valuation.md#c62
[^v-c67]: calc=calcs/2026-12-08-valuation.md#c67
[^v-c68]: calc=calcs/2026-12-08-valuation.md#c68
[^v-c101]: calc=calcs/2026-12-08-valuation.md#c101
[^s1]: provider=capinaut-sec; doc=0001652044/0001652044-26-000084/goog-20260930.htm; url=https://www.sec.gov/Archives/edgar/data/1652044/000165204426000084/goog-20260930.htm; title="10-Q Quarterly report for the period ended 2026-09-30: goog-20260930.htm"; issuer=0001652044; char_start=17500; char_end=28500; filed=2026-10-29; as_of=2026-12-28T15:32:58Z; licence="SEC EDGAR public data"; redistribution=allowed; origin=as_filed; tool=read_document
[^s2]: provider=capinaut-sec; doc=0001652044/0001308179-26-000342/goog-20260424.htm; url=https://www.sec.gov/Archives/edgar/data/1652044/000130817926000342/goog-20260424.htm; title="DEF 14A Definitive proxy statement: goog-20260424.htm"; issuer=0001652044; char_start=139800; char_end=151000; filed=2026-04-24; as_of=2026-12-28T15:32:00Z; licence="SEC EDGAR public data"; redistribution=allowed; origin=as_filed; tool=read_document
[^s3]: provider=capinaut-sec; doc=0001652044/0001193125-26-482550/xslF345X06/ownership.xml; url=https://www.sec.gov/Archives/edgar/data/1652044/000119312526482550/xslF345X06/ownership.xml; title="4 Statement of changes in beneficial ownership: xslF345X06/ownership.xml"; issuer=0001652044; char_start=8000; char_end=16593; filed=2026-11-30; as_of=2026-12-28T15:31:53Z; licence="SEC EDGAR public data"; redistribution=allowed; origin=as_filed; tool=read_document
[^s4]: provider=capinaut-sec; doc=0001652044/0001193125-26-499949/xslF345X06/ownership.xml; url=https://www.sec.gov/Archives/edgar/data/1652044/000119312526499949/xslF345X06/ownership.xml; title="4 Statement of changes in beneficial ownership: xslF345X06/ownership.xml"; issuer=0001652044; char_start=6000; char_end=16210; filed=2026-12-16; as_of=2026-12-28T15:31:52Z; licence="SEC EDGAR public data"; redistribution=allowed; origin=as_filed; tool=read_document
[^s5]: provider=capinaut-sec; doc=0001652044/0001193125-26-114850/xslF345X06/ownership.xml; url=https://www.sec.gov/Archives/edgar/data/1652044/000119312526114850/xslF345X06/ownership.xml; title="4 Statement of changes in beneficial ownership: xslF345X06/ownership.xml"; issuer=0001652044; char_start=6000; char_end=18000; filed=2026-03-18; as_of=2026-12-28T15:33:42Z; licence="SEC EDGAR public data"; redistribution=allowed; origin=as_filed; tool=read_document
[^s6]: provider=capinaut-sec; doc=0001652044/0001193125-26-485643/xslF345X06/ownership.xml; url=https://www.sec.gov/Archives/edgar/data/1652044/000119312526485643/xslF345X06/ownership.xml; title="4 Statement of changes in beneficial ownership: xslF345X06/ownership.xml"; issuer=0001652044; char_start=6000; char_end=17286; filed=2026-12-02; as_of=2026-12-28T15:31:53Z; licence="SEC EDGAR public data"; redistribution=allowed; origin=as_filed; tool=read_document
[^s7]: provider=capinaut-sec; doc=0001652044/0001193125-26-463983/xslF345X06/ownership.xml; url=https://www.sec.gov/Archives/edgar/data/1652044/000119312526463983/xslF345X06/ownership.xml; title="4 Statement of changes in beneficial ownership: xslF345X06/ownership.xml"; issuer=0001652044; char_start=6000; char_end=17107; filed=2026-11-16; as_of=2026-12-28T15:31:56Z; licence="SEC EDGAR public data"; redistribution=allowed; origin=as_filed; tool=read_document
[^s8]: provider=capinaut-sec; doc=0001652044/0001921094-26-001265/xsl144X01/primary_doc.xml; url=https://www.sec.gov/Archives/edgar/data/1652044/000192109426001265/xsl144X01/primary_doc.xml; title="144 Notice of proposed sale of securities: xsl144X01/primary_doc.xml"; issuer=0001652044; char_start=0; char_end=6000; filed=2026-12-01; as_of=2026-12-28T15:31:33Z; licence="SEC EDGAR public data"; redistribution=allowed; origin=as_filed; tool=read_document
[^s9]: provider=capinaut-sec; doc=0001652044/0001193125-26-472910/xslF345X06/ownership.xml; url=https://www.sec.gov/Archives/edgar/data/1652044/000119312526472910/xslF345X06/ownership.xml; title="4 Statement of changes in beneficial ownership: xslF345X06/ownership.xml"; issuer=0001652044; char_start=6000; char_end=18000; filed=2026-11-23; as_of=2026-12-28T15:31:55Z; licence="SEC EDGAR public data"; redistribution=allowed; origin=as_filed; tool=read_document
[^s10]: provider=capinaut-sec; doc=0001652044/0001652044-26-000084/goog-20260930.htm; url=https://www.sec.gov/Archives/edgar/data/1652044/000165204426000084/goog-20260930.htm; title="10-Q Quarterly report for the period ended 2026-09-30: goog-20260930.htm"; issuer=0001652044; char_start=184000; char_end=195500; filed=2026-10-29; as_of=2026-12-28T15:33:56Z; licence="SEC EDGAR public data"; redistribution=allowed; origin=as_filed; tool=read_document
[^s11]: provider=capinaut-sec; doc=0001652044/0001193125-26-449835/d174184d8k.htm; url=https://www.sec.gov/Archives/edgar/data/1652044/000119312526449835/d174184d8k.htm; title="8-K Current report (items 8.01, 9.01): d174184d8k.htm"; issuer=0001652044; section="Item 801"; char_start=8742; char_end=10183; filed=2026-11-05; as_of=2026-12-28T15:32:55Z; licence="SEC EDGAR public data"; redistribution=allowed; origin=as_filed; tool=read_document
[^s12]: provider=capinaut-sec; doc=0001652044/0001193125-26-475973/d91615d8k.htm; url=https://www.sec.gov/Archives/edgar/data/1652044/000119312526475973/d91615d8k.htm; title="8-K Current report (items 8.01, 9.01): d91615d8k.htm"; issuer=0001652044; section="Item 801"; char_start=10134; char_end=11381; filed=2026-11-24; as_of=2026-12-28T15:31:51Z; licence="SEC EDGAR public data"; redistribution=allowed; origin=as_filed; tool=read_document
[^s13]: provider=capinaut-sec; doc=0001652044/0001193125-26-464050/xslF345X06/ownership.xml; url=https://www.sec.gov/Archives/edgar/data/1652044/000119312526464050/xslF345X06/ownership.xml; title="4 Statement of changes in beneficial ownership: xslF345X06/ownership.xml"; issuer=0001652044; char_start=6000; char_end=18000; filed=2026-11-16; as_of=2026-12-28T15:31:54Z; licence="SEC EDGAR public data"; redistribution=allowed; origin=as_filed; tool=read_document
[^b-s2]: provider=capinaut-sec; doc=0001652044/0001652044-26-000084/goog-20260930.htm; url=https://www.sec.gov/Archives/edgar/data/1652044/000165204426000084/goog-20260930.htm; title="10-Q Quarterly report for the period ended 2026-09-30: goog-20260930.htm"; issuer=0001652044; page=n/a (Note 2 Revenues); char_start=82000; char_end=92000; filed=2026-10-29; period=Q3 2025, Q3 2026, 9M 2025, 9M 2026, as of 2026-09-30; as_of=2026-12-08T21:03:40Z; licence="SEC EDGAR public data"; redistribution=allowed; origin=as_filed; tool=read_document
[^b-s7]: provider=capinaut-sec; doc=0001652044/0001652044-26-000084/goog-20260930.htm; url=https://www.sec.gov/Archives/edgar/data/1652044/000165204426000084/goog-20260930.htm; title="10-Q Quarterly report for the period ended 2026-09-30: goog-20260930.htm"; issuer=0001652044; page=n/a (Item 2 MD&A: Understanding Alphabet's Financial Results, Executive Overview, Revenues); char_start=232000; char_end=258000; filed=2026-10-29; period=Q3 2026 vs Q3 2025, 9M 2026; as_of=2026-12-08T21:07:18Z; licence="SEC EDGAR public data"; redistribution=allowed; origin=as_filed; tool=read_document
[^d-r4]: provider=capinaut-sec; doc=0001652044/0001652044-26-000084/goog-20260930.htm; url=https://www.sec.gov/Archives/edgar/data/1652044/000165204426000084/goog-20260930.htm; title="10-Q Quarterly report for the period ended 2026-09-30: goog-20260930.htm"; issuer=0001652044; section="MD&A, Liquidity and Capital Resources"; char_start=276000; char_end=288000; filed=2026-10-29; period="9M 2026 / 2026-09-30"; as_of=2026-12-08T21:04:19Z; licence="SEC EDGAR public data"; redistribution=allowed; origin=as_filed; tool=read_document
[^d-r5]: provider=capinaut-sec; doc=0001652044/0001652044-26-000084/goog-20260930.htm; url=https://www.sec.gov/Archives/edgar/data/1652044/000165204426000084/goog-20260930.htm; title="10-Q Quarterly report for the period ended 2026-09-30: goog-20260930.htm"; issuer=0001652044; section="MD&A, Future Cash Commitments and Contingent Commitments"; char_start=288000; char_end=290500; filed=2026-10-29; period=2026-09-30; as_of=2026-12-08T21:04:22Z; licence="SEC EDGAR public data"; redistribution=allowed; origin=as_filed; tool=read_document
[^v-s5]: provider=web; doc=https://finance.yahoo.com/quote/googl/analysis; url=https://finance.yahoo.com/quote/googl/analysis; title=Alphabet Inc. (GOOGL) Analyst Ratings, Estimates and Forecasts; page=n/a; period="FY2026E and FY2027E (EPS 19.54 / 14.89; revenue USD 499.65bn / 636.42bn; 51/53 EPS analysts, 51/50 revenue analysts)"; as_of=2026-12-08; redistribution=unknown; origin=extracted; method=web page read by agent (WebFetch)
[^v-s6]: provider=capinaut-sec; doc=0001652044/0001652044-26-000084/goog-20260930.htm; url=https://www.sec.gov/Archives/edgar/data/1652044/000165204426000084/goog-20260930.htm; dataset=sec-xbrl-companyfacts; title="10-Q filed 2026-10-29"; issuer=0001652044; table="XBRL financial data, 10-Q (fiscal 2026 Q3)"; row=us-gaap:EquitySecuritiesFvNiGainLoss; column=2026-01-01/2026-09-30; filed=2026-10-29; period="9M 2026"; period_end=2026-09-30; concept=us-gaap:EquitySecuritiesFvNiGainLoss; as_of=2026-12-08T20:31:01Z; licence="SEC EDGAR public data"; redistribution=allowed; origin=as_filed; tool=get_facts
[^v-s15]: provider=web; doc=https://247wallst.com/investing/2026/12/01/prediction-alphabet-stock-could-be-one-of-2027s-biggest-ai-winners/; url=https://247wallst.com/investing/2026/12/01/prediction-alphabet-stock-could-be-one-of-2027s-biggest-ai-winners/; title=Prediction: Alphabet Stock Could Be One of 2027's Biggest AI Winners; page=n/a; period="FY2027E (EPS 15.30, revenue USD 636.4bn; consensus provider not named)"; as_of=2026-12-01; redistribution=unknown; origin=extracted; method=web page read by agent (WebFetch)
[^w1]: provider=web; url=https://stockanalysis.com/stocks/googl/history/; title="Alphabet (GOOGL) Stock Price History"; period=2026-12-24; as_of=2026-12-28; redistribution=unknown; origin=extracted; method="web page read by agent (WebFetch)"
[^w2]: provider=web; url=https://datacenterknowledge.com/cloud/cloud-revenue-hits-168b-as-ai-capacity-expands; title="Cloud Revenue Hits $168B as AI Capacity Expands"; period="Q3 2026; published 2026-11-03, citing Synergy Research Group"; as_of=2026-12-28; redistribution=unknown; origin=extracted; method="web page read by agent (WebFetch)"
[^w3]: provider=web; url=https://www.wppmedia.com/news/report-this-year-next-year-end-of-year-2026; title="This Year Next Year 2026: Global Ad Growth Forecast Rises to 11%"; period="2026 and 2027 forecasts; published 2026-12-07"; as_of=2026-12-28; redistribution=unknown; origin=extracted; method="web page read by agent (WebFetch)"
[^w4]: provider=web; url=https://turnpagedigital.com/cases/google-search-ads; title="Google Ads Antitrust Case: Advertiser Claims, Explained"; period="argument date 2027-01-28; page published 2026-10-13, later updated"; as_of=2026-12-28; redistribution=unknown; origin=extracted; method="web page read by agent (WebFetch); same date on adsantitrust.com/google-ads-lawsuit"
[^w5]: provider=web; url=https://shattered.io/google-ad-tech-breakup-rejected-four-antitrust-cases-meta-amazon-apple-dec-23/; title="Google Ad-Tech Breakup Rejected: 4 Antitrust Cases"; period="updated 2026-12-23"; as_of=2026-12-28; redistribution=unknown; origin=extracted; method="web page read by agent (WebFetch)"
