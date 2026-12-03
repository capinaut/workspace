---
kind: calcs
company: EXB
note: notes/2026-11-21-capital-leverage-solvency.md
research_cutoff: 2026-11-21
---

# Calculation trail: EXB · Capital, Leverage & Solvency · 2026-11-21

All amounts in EUR millions as reported (consolidated, IFRS) unless stated.

## Inputs

| id | input | value | unit | period | source |
|---|---|---:|---|---|---|
| i1 | Total equity | 1,200.0 | EUR m | 2026-06-30 | [^s1] |
| i2 | Total assets | 10,500.0 | EUR m | 2026-06-30 | [^s1] |
| i3 | Intangible assets | 50.0 | EUR m | 2026-06-30 | [^s1] |
| i4 | Goodwill | 0.0 | EUR m | 2026-06-30 | [^s1] |
| i5 | Total equity | 1,150.0 | EUR m | 2025-12-31 | [^s2] |
| i6 | Intangible assets | 48.0 | EUR m | 2025-12-31 | [^s2] |
| i7 | Net profit attributable to shareholders | 78.0 | EUR m | H1 2026 | [^s3] |
| i8 | Shares outstanding | 100,000,000 | shares | 2026-06-30 | [^s4] |
| i9 | Minimum CET1 requirement incl. buffers | 10.5% | % | 2026 | assumption: Pillar 1 4.5% + conservation buffer 2.5% + an assumed 3.5% of other buffers; the bank's own requirement letter was not found |
| i10 | CET1 ratio (reported) | 16.2% | % | 2026-06-30 | [^s5] |

## Calculations

| id | what | formula | result | unit |
|---|---|---|---:|---|
| c1 | Tangible common equity, 30.06.2026 | i1 - i3 - i4 | 1,150.0 | EUR m |
| c2 | Tangible assets, 30.06.2026 | i2 - i3 - i4 | 10,450.0 | EUR m |
| c3 | TCE/TA, 30.06.2026 | c1 / c2 | 11.00% | % |
| c4 | Tangible common equity, 31.12.2025 | i5 - i6 | 1,102.0 | EUR m |
| c5 | Average TCE, H1 2026 | avg(c1, c4) | 1,126.0 | EUR m |
| c6 | ROTCE, H1 2026, annualised (H1 profit × 2) | i7 * 2 / c5 | 13.85% | % (annualised) |
| c7 | TBVPS, 30.06.2026 | c1 * 1000000 / i8 | 11.50 | EUR per share |
| c8 | CET1 headroom over the assumed requirement | i10 - i9 | 5.7 | pp (estimate) |

[^s1]: provider=example; doc=doc-exb-h1-2026; title="Example Bank H1 2026 interim report, consolidated balance sheet"; issuer=iss_exb; page=12; table="Consolidated statement of financial position"; filed=2026-08-28; period="H1 2026"; period_end=2026-06-30; as_of=2026-11-21T06:00:00Z; licence="Example licence"; redistribution=restricted; origin=as_filed; tool=read_document
[^s2]: provider=example; doc=doc-exb-ar-2025; title="Example Bank Annual Report 2025, consolidated balance sheet"; issuer=iss_exb; page=88; table="Consolidated statement of financial position"; filed=2026-04-15; period=FY2025; period_end=2025-12-31; as_of=2026-11-21T06:00:00Z; licence="Example licence"; redistribution=restricted; origin=as_filed; tool=read_document
[^s3]: provider=example; doc=doc-exb-h1-2026; title="Example Bank H1 2026 interim report, income statement"; issuer=iss_exb; page=11; table="Consolidated income statement"; row="Profit attributable to owners"; filed=2026-08-28; period="H1 2026"; concept=ifrs-full:ProfitLossAttributableToOwnersOfParent; as_of=2026-11-21T06:00:00Z; licence="Example licence"; redistribution=restricted; origin=extracted; method=example-table-parser-v1; tool=get_facts
[^s4]: provider=example; doc=doc-exb-h1-2026; title="Example Bank H1 2026 interim report, share capital note"; issuer=iss_exb; page=34; section="Note 18 Share capital"; filed=2026-08-28; period="H1 2026"; as_of=2026-11-21T06:00:00Z; licence="Example licence"; redistribution=restricted; origin=as_filed; tool=read_document
[^s5]: provider=example; doc=doc-exb-h1-2026; title="Example Bank H1 2026 interim report, capital adequacy"; issuer=iss_exb; page=8; section="Capital adequacy"; filed=2026-08-28; period="H1 2026"; period_end=2026-06-30; as_of=2026-11-21T06:00:00Z; licence="Example licence"; redistribution=restricted; origin=as_filed; tool=search_documents
