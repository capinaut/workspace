---
kind: calcs
company: GOOGL
note: proposals/2026-12-28-thesis-proposal.md
research_cutoff: 2026-12-28
---

# Calculation trail: GOOGL · 2026-12-28-thesis-proposal

Written by the Capinaut gateway's calc tool. Values are as reported, in the unit shown; `exact` holds each result at full precision.

## Inputs

| id | input | value | unit | period | source |
|---|---|---:|---|---|---|
| i1 | Total assets | 1,003,312 | USD m | 2026-09-30 | [^s1] |
| i2 | Total liabilities | 325,763 | USD m | 2026-09-30 | [^s1] |
| i3 | Total debt excl. leases, 30.09.2026 (long-term debt + current portion of long-term notes + commercial paper) | 126,118 | USD m |  | [^cf1] |
| i4 | Total debt incl. operating and finance lease liabilities, 30.09.2026 | 150,331 | USD m |  | [^cf2] |
| i5 | 6.25% mandatory convertible preferred, carrying value | 18,023 | USD m | 2026-09-30 | [^n1] |
| i6 | GOOGL total shares outstanding, Class A + B + C (10-Q cover page, 21.10.2026) | 12,294,000,000 | shares |  | [^cf3] |
| i7 | Pichai Class A, direct | 227,560 | shares | 2026-11-25 | [^s2] |
| i8 | Pichai Class C, direct | 1,682,408 | shares | 2026-11-25 | [^s2] |
| i9 | Class C, Sundararajan Pichai 2026 Annuity Trust | 555,732 | shares | 2026-11-25 | [^s2] |
| i10 | Pichai unvested Class C GSUs | 184,384 | shares | 2026-11-25 | [^s2] |
| i11 | Total revenues Q3 2026 | 127,577 | USD m | Q3 2026 | [^s3] |
| i12 | Total revenues Q3 2025 | 102,346 | USD m | Q3 2025 | [^s3] |
| i13 | Google Cloud revenues Q3 2026 | 30,709 | USD m | Q3 2026 | [^s3] |
| i14 | Google Cloud revenues Q3 2025 | 15,157 | USD m | Q3 2025 | [^s3] |
| i15 | GOOGL close | 292.91 | USD per share | 2026-12-24 | [^s4] |
| i16 | FY2027 consensus EPS (Yahoo Finance) | 14.89 | USD per share | FY2027E | [^s5] |
| i17 | FY2027 consensus revenue (Yahoo Finance) | 636,420 | USD m | FY2027E | [^s5] |
| i18 | FY2026 consensus revenue (Yahoo Finance) | 499,650 | USD m | FY2026E | [^s6] |
| i19 | GOOGL hindsight NTM P/E, average of year-ends 2022–2024 (3 observations) | 16.70 | x |  | [^cf4] |
| i20 | Peer median NTM P/E (MSFT, AMZN, META; median of three = sum − max − min) | 21.86 | x (estimate) |  | [^cf5] |
| i21 | Euro senior notes closed 05.11.2026 | 6,000 | EUR m | 2026-11-05 | [^s7] |
| i22 | Canadian dollar senior notes closed 24.11.2026 | 6,000 | CAD m | 2026-11-24 | [^s8] |
| i23 | EUR/USD ECB reference rate | 1.1224 | USD per EUR | 2026-11-05 | [^s9] |
| i24 | CAD/USD ECB cross rate | 0.697969058382 | USD per CAD | 2026-11-24 | [^s10] |
| i25 | Free cash flow TTM to 30.09.2026 (operating cash flow − purchases of property and equipment) | 19,747 | USD m |  | [^cf6] |
| i26 | Free cash flow 9M 2026 (operating cash flow − purchases of property and equipment) | -4,804 | USD m |  | [^cf7] |
| i27 | GOOGL hindsight NTM P/E at 30.12.2022 (close / FY2023 reported diluted EPS) | 15.21 | x |  | [^cf8] |

## Calculations

| id | what | formula | result | unit | exact |
|---|---|---|---:|---|---|
| c1 | Total debt excl. leases / total assets, 30.09.2026 | i3 / i1 | 12.6 | % | 12.57016760489259572296553813768798 |
| c2 | Total debt incl. operating and finance leases / total assets, 30.09.2026 | i4 / i1 | 15.0 | % | 14.98347473168864720047203661473201 |
| c3 | Debt incl. leases and mandatory convertible preferred / total assets, 30.09.2026 | (i4 + i5) / i1 | 16.8 | % | 16.77982521887508571610824947772976 |
| c4 | Total liabilities / total assets, 30.09.2026 (broader reading, for reference) | i2 / i1 | 32.5 | % | 32.46876345543559730173664822109174 |
| c5 | Extra debt that would take debt excl. leases to 25% of assets, if proceeds stay on the balance sheet | (0.25 * i1 - i3) / (1 - 0.25) | 166,280 | USD m | 166280 |
| c6 | Shares held by the CEO directly and through the two family annuity trusts, excl. unvested GSUs, 25.11.2026 | i7 + i8 + i9 + i9 | 3,021,432 | shares | 3021432 |
| c7 | CEO holding / total Class A+B+C shares (share count 21.10.2026) | c6 / i6 | 0.025 | % | 0.02457647632991703269887750122010737 |
| c8 | CEO holding incl. unvested GSUs / total Class A+B+C shares | (c6 + i10) / i6 | 0.026 | % | 0.02607626484463966162355620627948593 |
| c9 | Revenue growth excluding Google Cloud, Q3 2026 vs Q3 2025 | (i11 - i13) / (i12 - i14) - 1 | 11.1 | % | 11.1011710192799550402000252325408 |
| c10 | Google Cloud share of the increase in total revenues, Q3 2026 vs Q3 2025 | (i13 - i14) / (i11 - i12) | 61.6 | % | 61.63846062383575759977805081051088 |
| c11 | Consensus revenue growth FY2027E vs FY2026E | i17 / i18 - 1 | 27.4 | % | 27.3731612128489942960072050435305 |
| c12 | NTM P/E proxy at 24.12.2026 close (FY2027 consensus EPS) | i15 / i16 | 19.7 | x | 19.67159167226326393552719946272666 |
| c13 | Fair value low: FY2027E EPS x own 2022-2024 average hindsight forward P/E (estimate) | i16 * i19 | 249 | USD per share (estimate) | 248.6531251615644490658238150957336 |
| c14 | Fair value high: FY2027E EPS x peer median NTM P/E (estimate) | i16 * i20 | 325 | USD per share (estimate) | 325.4601680266395425000361211522949 |
| c15 | Fair value low vs 24.12.2026 close (estimate) | c13 / i15 - 1 | -15.1 | % (estimate) | -15.10937654516252464380737595311406 |
| c16 | Fair value high vs 24.12.2026 close (estimate) | c14 / i15 - 1 | 11.1 | % (estimate) | 11.1126858170221373459547714834915 |
| c17 | Euro notes closed 05.11.2026, converted at the ECB rate of that day | i21 * i23 | 6,734 | USD m | 6734.4 |
| c18 | Canadian dollar notes closed 24.11.2026, converted at the ECB cross rate of that day | i22 * i24 | 4,188 | USD m | 4187.814350292 |
| c19 | Pro forma debt excl. leases: 30.09.2026 plus the two November issues at face value (estimate: ignores repayments, FX moves, issue costs and the Waymo loan) | i3 + c17 + c18 | 137,040 | USD m (estimate) | 137040.214350292 |
| c20 | Pro forma debt excl. leases / total assets, with proceeds added to assets (estimate) | c19 / (i1 + c17 + c18) | 13.5 | % (estimate) | 13.51169309921954772557908028540581 |
| c21 | Free cash flow of Q4 2025 alone (TTM to 30.09.2026 less 9M 2026) | i25 - i26 | 24,551 | USD m | 24551 |
| c22 | Midpoint of the fair value range (estimate) | (c13 + c14) / 2 | 287 | USD per share (estimate) | 287.0566465941019957829299681240142 |
| c23 | Stress value: FY2027E EPS x year-end 2022 hindsight forward P/E (estimate) | i16 * i27 | 227 | USD per share (estimate) | 226.5077068965517241379310344827587 |
| c24 | Stress value vs 24.12.2026 close (estimate) | c23 / i15 - 1 | -22.7 | % (estimate) | -22.6698621089919346768867452518662 |

[^s1]: provider=capinaut-sec; doc=0001652044/0001652044-26-000084/goog-20260930.htm; url=https://www.sec.gov/Archives/edgar/data/1652044/000165204426000084/goog-20260930.htm; title="10-Q Quarterly report for the period ended 2026-09-30: goog-20260930.htm"; issuer=0001652044; char_start=17500; char_end=28500; filed=2026-10-29; as_of=2026-12-28T15:32:58Z; licence="SEC EDGAR public data"; redistribution=allowed; origin=as_filed; tool=read_document
[^cf1]: calc=calcs/2026-12-08-indebtedness.md#c1; title="Total debt excl. leases, 30.09.2026 (long-term debt + current portion of long-term notes + commercial paper)"
[^cf2]: calc=calcs/2026-12-08-indebtedness.md#c3; title="Total debt incl. operating and finance lease liabilities, 30.09.2026"
[^n1]: note=notes/2026-12-08-indebtedness.md; title="Alphabet Inc. (GOOGL): Credit and Debt Health Report"; section="2. Debt Structure & Capital Allocation"; updated=2026-12-08; origin=as_filed
[^cf3]: calc=calcs/2026-12-08-valuation.md#c9; title="GOOGL total shares outstanding, Class A + B + C (10-Q cover page, 21.10.2026)"
[^s2]: provider=capinaut-sec; doc=0001652044/0001193125-26-482550/xslF345X06/ownership.xml; url=https://www.sec.gov/Archives/edgar/data/1652044/000119312526482550/xslF345X06/ownership.xml; title="4 Statement of changes in beneficial ownership: xslF345X06/ownership.xml"; issuer=0001652044; char_start=8000; char_end=16593; filed=2026-11-30; as_of=2026-12-28T15:31:53Z; licence="SEC EDGAR public data"; redistribution=allowed; origin=as_filed; tool=read_document
[^s3]: provider=capinaut-sec; doc=0001652044/0001652044-26-000084/goog-20260930.htm; url=https://www.sec.gov/Archives/edgar/data/1652044/000165204426000084/goog-20260930.htm; title="10-Q Quarterly report for the period ended 2026-09-30: goog-20260930.htm"; issuer=0001652044; char_start=82000; char_end=92000; filed=2026-10-29; as_of=2026-12-08T21:03:40Z; licence="SEC EDGAR public data"; redistribution=allowed; origin=as_filed; tool=read_document
[^s4]: provider=web; url=https://stockanalysis.com/stocks/googl/history/; title="Alphabet (GOOGL) Stock Price History"; period=2026-12-24; as_of=2026-12-28; redistribution=unknown; origin=extracted; method="web page read by agent (WebFetch)"
[^s5]: provider=web; url=https://finance.yahoo.com/quote/googl/analysis; title="Alphabet Inc. (GOOGL) Analyst Ratings, Estimates and Forecasts"; period=FY2027E; as_of=2026-12-08; redistribution=unknown; origin=extracted; method="web page read by agent (WebFetch)"
[^s6]: provider=web; url=https://finance.yahoo.com/quote/googl/analysis; title="Alphabet Inc. (GOOGL) Analyst Ratings, Estimates and Forecasts"; period=FY2026E; as_of=2026-12-08; redistribution=unknown; origin=extracted; method="web page read by agent (WebFetch)"
[^cf4]: calc=calcs/2026-12-08-valuation.md#c62; title="GOOGL hindsight NTM P/E, average of year-ends 2022–2024 (3 observations)"
[^cf5]: calc=calcs/2026-12-08-valuation.md#c101; title="Peer median NTM P/E (MSFT, AMZN, META; median of three = sum − max − min)"
[^s7]: provider=capinaut-sec; doc=0001652044/0001193125-26-449835/d174184d8k.htm; url=https://www.sec.gov/Archives/edgar/data/1652044/000119312526449835/d174184d8k.htm; title="8-K Current report (items 8.01, 9.01): d174184d8k.htm"; issuer=0001652044; section="Item 801"; char_start=8742; char_end=10183; filed=2026-11-05; as_of=2026-12-28T15:32:55Z; licence="SEC EDGAR public data"; redistribution=allowed; origin=as_filed; tool=read_document
[^s8]: provider=capinaut-sec; doc=0001652044/0001193125-26-475973/d91615d8k.htm; url=https://www.sec.gov/Archives/edgar/data/1652044/000119312526475973/d91615d8k.htm; title="8-K Current report (items 8.01, 9.01): d91615d8k.htm"; issuer=0001652044; section="Item 801"; char_start=10134; char_end=11381; filed=2026-11-24; as_of=2026-12-28T15:31:51Z; licence="SEC EDGAR public data"; redistribution=allowed; origin=as_filed; tool=read_document
[^s9]: provider=ceewire; url=https://www.ecb.europa.eu/stats/policy_and_exchange_rates/euro_reference_exchange_rates/html/index.en.html; dataset=ecb-eurofxref; as_of=2026-11-05T20:00:00.184304Z; licence="ECB reference rates"; redistribution=allowed; origin=as_filed; tool=get_fx
[^s10]: provider=ceewire; url=https://www.ecb.europa.eu/stats/policy_and_exchange_rates/euro_reference_exchange_rates/html/index.en.html; dataset=ecb-eurofxref; as_of=2026-11-24T20:00:00.342837Z; licence="ECB reference rates"; redistribution=allowed; origin=computed; method=ecb-cross; inputs=`[{"concept":"EUR/CAD","date":"2026-11-24","dataset":"ecb-eurofxref"},{"concept":"EUR/USD","date":"2026-11-24","dataset":"ecb-eurofxref"}]`; tool=get_fx
[^cf6]: calc=calcs/2026-12-08-indebtedness.md#c32; title="Free cash flow TTM to 30.09.2026 (operating cash flow − purchases of property and equipment)"
[^cf7]: calc=calcs/2026-12-08-indebtedness.md#c35; title="Free cash flow 9M 2026 (operating cash flow − purchases of property and equipment)"
[^cf8]: calc=calcs/2026-12-08-valuation.md#c32; title="GOOGL hindsight NTM P/E at 30.12.2022 (close / FY2023 reported diluted EPS)"
