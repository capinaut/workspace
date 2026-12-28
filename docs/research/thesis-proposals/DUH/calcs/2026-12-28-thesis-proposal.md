---
kind: calcs
company: DUH
note: proposals/2026-12-28-thesis-proposal.md
research_cutoff: 2026-12-28
---

# Calculation trail: DUH · 2026-12-28-thesis-proposal

Written by the Capinaut gateway's calc tool. Values are as reported, in the unit shown; `exact` holds each result at full precision.

## Inputs

| id | input | value | unit | period | source |
|---|---|---:|---|---|---|
| i1 | DUH close, last bar on or before the cutoff | 10.20 | EUR per share | 2026-12-23 | [^s1] |
| i2 | Issued ordinary shares | 21,499,855 | shares | 2026-09-30 | [^s2] |
| i3 | TBVPS 30.09.2026 | 18.83 | EUR per share |  | [^cf1] |
| i4 | Diluted TBVPS 30.09.2026 | 17.66 | EUR per share |  | [^cf2] |
| i5 | Parent TCE 30.09.2026 | 404.795 | EUR m |  | [^cf3] |
| i6 | Parent TCE 31.12.2025 | 340.117 | EUR m |  | [^cf4] |
| i7 | TTM parent profit to 30.09.2026 | 76.791 | EUR m |  | [^cf5] |
| i8 | Net FVTPL gains 9M 2026 (note 14) | 25,456 | EUR k | 9M 2026 | [^s3] |
| i9 | Long-run growth g | 3 | % |  | assumption: analyst decision 2026-12-08, carried from the bank valuation note: g = 3% |
| i10 | Cost of equity, low case | 14 | % |  | assumption: analyst decision 2026-12-08: cost of equity case 1 = 14% |
| i11 | Cost of equity, high case | 18 | % |  | assumption: analyst decision 2026-12-08: cost of equity case 2 = 18% |
| i12 | DUH share of MICB | 78.21 | % | 2026-09-30 | [^s4] |
| i13 | Tax rate applied to MICB stress items | 12 | % |  | assumption: agent assumption 2026-12-28: 12% tax on bank profit, close to the group's 9M 2026 tax over profit before tax excluding FVTPL gains (c23) |
| i14 | Gross loans to customers | 1,481,679 | EUR k | 2026-09-30 | [^s5] |
| i15 | Deposits from bank customers | 1,856,434 | EUR k | 2026-09-30 | [^s6] |
| i16 | Loan cost of risk 9M 2026, annualised | 0.19 | % |  | [^cf6] |
| i17 | Mandate ROTCE hurdle | 13 | % |  | [^n1] |
| i18 | MICB total own funds ratio | 23.37 | % | 2026-07-31 | [^s7] |
| i19 | MICB implied RWA, 31.07.2026 | 25,118.3 | MDL m |  | [^cf7] |
| i20 | MICB financial liabilities at amortised cost (F01.02.110) | 37,603,577,686 | MDL | 2026-06-30 | [^s8] |
| i21 | MICB deposits at amortised cost (F01.02.120) | 36,926,356,812 | MDL | 2026-06-30 | [^s9] |
| i22 | Stressed through-the-cycle loan cost of risk | 1 | % |  | assumption: agent sensitivity 2026-12-28, not an analyst decision and not sourced: 1.0% loan cost of risk as an illustrative mid-cycle level after two years of rapid growth |
| i23 | Loans in NBM category C | 61,629 | EUR k | 2026-06-30 | [^s10] |
| i24 | Loans in NBM category D | 8,463 | EUR k | 2026-06-30 | [^s10] |
| i25 | Loans in NBM category E | 11,180 | EUR k | 2026-06-30 | [^s10] |
| i26 | Loss allowance on loans to customers | 42,648 | EUR k | 2026-06-30 | [^s10] |
| i27 | Group profit before tax | 88,375 | EUR k | 9M 2026 | [^s11] |
| i28 | Group income tax | 7,759 | EUR k | 9M 2026 | [^s11] |
| i29 | Financial assets at FVTPL | 66,509 | EUR k | 2026-09-30 | [^s12] |
| i30 | Donev Investments Holding disposal 2026-12-09 | 11,000 | shares | 2026-12-09 | [^s13] |
| i31 | Donev Investments Holding disposal 2026-12-10 | 25,664 | shares | 2026-12-10 | [^s14] |
| i32 | Donev Investments Holding disposal 2026-12-11 | 17,936 | shares | 2026-12-11 | [^s15] |
| i33 | Donev Investments Holding disposal 2026-12-14 | 26,600 | shares | 2026-12-14 | [^s16] |
| i34 | Donev Investments Holding disposal 2026-12-15 | 8,881 | shares | 2026-12-15 | [^s17] |
| i35 | Donev Investments Holding disposal 2026-12-16 | 11,275 | shares | 2026-12-16 | [^s18] |
| i36 | Donev Investments Holding disposal 2026-12-17 | 2,284 | shares | 2026-12-17 | [^s19] |
| i37 | Donev Investments Holding disposal 2026-12-18 | 9,938 | shares | 2026-12-18 | [^s20] |
| i38 | Donev Investments Holding disposal 2026-12-21 | 76,038 | shares | 2026-12-21 | [^s21] |
| i39 | Donev Investments Holding disposal 2026-12-22 | 16,384 | shares | 2026-12-22 | [^s22] |
| i40 | Donev Investments Holding disposal 2026-12-23 | 38,794 | shares | 2026-12-23 | [^s23] |
| i41 | DUH volume 2026-12-09 | 11,978 | shares | 2026-12-09 | [^s24] |
| i42 | DUH volume 2026-12-10 | 27,548 | shares | 2026-12-10 | [^s24] |
| i43 | DUH volume 2026-12-11 | 18,086 | shares | 2026-12-11 | [^s24] |
| i44 | DUH volume 2026-12-14 | 31,960 | shares | 2026-12-14 | [^s24] |
| i45 | DUH volume 2026-12-15 | 11,841 | shares | 2026-12-15 | [^s24] |
| i46 | DUH volume 2026-12-16 | 12,771 | shares | 2026-12-16 | [^s24] |
| i47 | DUH volume 2026-12-17 | 9,334 | shares | 2026-12-17 | [^s24] |
| i48 | DUH volume 2026-12-18 | 10,938 | shares | 2026-12-18 | [^s24] |
| i49 | DUH volume 2026-12-21 | 81,338 | shares | 2026-12-21 | [^s24] |
| i50 | DUH volume 2026-12-22 | 17,995 | shares | 2026-12-22 | [^s24] |
| i51 | DUH volume 2026-12-23 | 38,985 | shares | 2026-12-23 | [^s24] |

## Calculations

| id | what | formula | result | unit | exact |
|---|---|---|---:|---|---|
| c1 | Market capitalisation at 2026-12-23 close | i1 * i2 | 219.30 | EUR m | 219.298521 |
| c2 | Current P/TBV (2026-12-23 close / TBVPS 30.09.2026) | i1 / i3 | 0.54 | x | 0.5417520498029866969700712706431652 |
| c3 | Current P/TBV on diluted TBVPS (DUHB converted) | i1 / i4 | 0.58 | x | 0.5775114323372858771056873739479093 |
| c4 | P/E on TTM parent profit to 30.09.2026 | c1 / i7 | 2.86 | x | 2.855784154393092940578974098527171 |
| c5 | ESTIMATE: normalised TTM parent profit = TTM parent profit less all 9M 2026 FVTPL gains (assumes gains are untaxed and wholly the parent's; Q4 2025 gains not removed, not disclosed in the notes) | i7 - i8 | 51.34 | EUR m | 51.335 |
| c6 | ESTIMATE: normalised ROTCE = normalised TTM parent profit / average parent TCE (31.12.2025, 30.09.2026) | c5 / avg(i6, i5) | 13.8 | % | 13.78283609339089717980110402302554 |
| c7 | ESTIMATE: justified P/TBV, normalised ROTCE, k_e 14%, g 3% | (c6 - i9) / (i10 - i9) | 0.98 | x (estimate) | 0.9802578266718997436182821839114127 |
| c8 | ESTIMATE: justified P/TBV, normalised ROTCE, k_e 18%, g 3% | (c6 - i9) / (i11 - i9) | 0.72 | x (estimate) | 0.718855739559393145320073601535036 |
| c9 | ESTIMATE: fair value per share, high end (k_e 14%) on diluted TBVPS | c7 * i4 | 17.31 | EUR per share (estimate) | 17.313301992286526956305295051238 |
| c10 | ESTIMATE: fair value per share, low end (k_e 18%) on diluted TBVPS | c8 * i4 | 12.70 | EUR per share (estimate) | 12.69642146101011976795721637090786 |
| c11 | ESTIMATE: upside to high end of fair value | c9 / i1 - 1 | 70 | % (estimate) | 69.7382548263384995716205397180196 |
| c12 | ESTIMATE: upside to low end of fair value | c10 / i1 - 1 | 24 | % (estimate) | 24.4747202059815663525217291265476 |
| c13 | ESTIMATE: ROTCE implied by diluted P/TBV at k_e 18%, g 3% | i9 + c3 * (i11 - i9) | 11.7 | % (estimate) | 11.66267148505928815658531060921864 |
| c14 | ESTIMATE: extra loan cost of risk that takes normalised ROTCE down to the 13% hurdle (after 12% tax, DUH share 78.21%) | (c5 - i17 * avg(i6, i5)) / (i14 * i12 * (1 - i13)) | 0.29 | % (estimate) | 0.2859214464234589713471864063796924 |
| c15 | ESTIMATE: break-even loan cost of risk for a 13% normalised ROTCE (9M 2026 annualised cost of risk + extra) | i16 + c14 | 0.47 | % (estimate) | 0.472475069902744430393123062439805 |
| c16 | ESTIMATE: effect on normalised ROTCE of a 100bp rise in the cost of all customer deposits with no asset repricing | i15 * 0.01 * i12 * (1 - i13) / avg(i6, i5) | 3.4 | % (estimate) | 3.430437387589406533926155035762614 |
| c17 | ESTIMATE: floor for MICB CET1 ratio = total own funds ratio less all non-deposit financial liabilities as if they were Tier 2 (30.06.2026 liabilities over 31.07.2026 implied RWA; no AT1 instruments in FINREP) | i18 - (i20 - i21) / i19 | 20.7 | % | 20.67387176783828351941300431643323 |
| c18 | ESTIMATE: ROTCE with FVTPL gains removed and loan cost of risk at 1.0% | (c5 - (i22 - i16) * i14 * i12 * (1 - i13)) / avg(i6, i5) | 11.6 | % (estimate) | 11.55566778704656441055330416514345 |
| c19 | ESTIMATE: value per share, credit-stress case, k_e 14%, diluted TBVPS | (c18 - i9) / (i10 - i9) * i4 | 13.74 | EUR per share (estimate) | 13.73728199704399235417308344755374 |
| c20 | ESTIMATE: value per share, credit-stress case, k_e 18%, diluted TBVPS | (c18 - i9) / (i11 - i9) * i4 | 10.07 | EUR per share (estimate) | 10.07400679783226105972692786153941 |
| c21 | Shortfall of allowances against NBM categories C+D+E, 30.06.2026 | i23 + i24 + i25 - i26 | 38.6 | EUR m | 38.624 |
| c22 | ESTIMATE: DUH share (78.21%, pre-tax) of the C+D+E allowance shortfall over parent TCE 30.09.2026 | c21 * i12 / i5 | 7.5 | % | 7.462500870811151323509430699489865 |
| c23 | Group tax over profit before tax excluding FVTPL gains, 9M 2026 | i28 / (i27 - i8) | 12.3 | % | 12.33172809485211144487356760279089 |
| c24 | Financial assets at FVTPL over parent TCE, 30.09.2026 | i29 / i5 | 16.4 | % | 16.43029187613483368124606282192221 |
| c25 | Donev Investments Holding disposals, 9 to 23 December 2026 (11 notices) | i30 + i31 + i32 + i33 + i34 + i35 + i36 + i37 + i38 + i39 + i40 | 244,794 | shares | 244794 |
| c26 | Disposals (c25) over issued shares | c25 / i2 | 1.14 | % | 1.138584423011224959424144953535733 |
| c27 | Disposals (c25) over exchange volume on the same 11 days | c25 / (i41 + i42 + i43 + i44 + i45 + i46 + i47 + i48 + i49 + i50 + i51) | 90 | % | 89.74242413133216508904807642957173 |

[^s1]: provider=ceewire; dataset=bse-sofia:trading-sessions; issuer=63886086-21c9-471f-9921-583b49fcabd7; as_of=2026-12-23T15:30:00.913400Z; licence="Bulgarian Stock Exchange (bse-sofia.bg)"; redistribution=unknown; origin=as_filed; tool=get_prices
[^s2]: provider=ceewire; doc=cd166921-447f-4e30-92f7-544ef02509b1; url=https://www.x3news.com/show/download.php?id=712152; title="Тримесечен консолидиран отчет за трето тримесечие на 2026 г. (download.php?id=712152)"; issuer=63886086-21c9-471f-9921-583b49fcabd7; page=177; filed=2026-12-03T17:32:00+00:00; as_of=2026-12-03T17:36:41.182455Z; licence="BSE regulatory disclosure (via x3news)"; redistribution=unknown; origin=as_filed; tool=read_document
[^cf1]: calc=calcs/2026-12-08-bank-valuation-capital-return.md#c4; title="TBVPS 30.09.2026 (parent TCE / 21,499,855 issued shares)"
[^cf2]: calc=calcs/2026-12-08-bank-valuation-capital-return.md#c40; title="SECONDARY (diluted, labelled): TBVPS 30.09.2026 assuming full conversion of DUHB convertible = (parent TCE + bond liability) / (issued shares × (1 + potential dilution 9.29%, i.e. +1,997,330 shares))"
[^cf3]: calc=calcs/2026-12-08-bank-valuation-capital-return.md#c2; title="Parent tangible common equity 30.09.2026 = equity attributable to parent − goodwill (line blank in filing = 0) − other intangible assets (consolidated, deducted in full)"
[^cf4]: calc=calcs/2026-12-08-bank-valuation-capital-return.md#c3; title="Parent tangible common equity 31.12.2025 (EUR comparative in Q3 2026 report) = equity attributable to parent − goodwill (0) − other intangible assets"
[^cf5]: calc=calcs/2026-12-08-valuation.md#c2; title="TTM profit attributable to owners of the parent to 30.09.2026 (FY2025 + 9M 2026 − 9M 2025)"
[^s3]: provider=ceewire; doc=cd166921-447f-4e30-92f7-544ef02509b1; url=https://www.x3news.com/show/download.php?id=712152; title="Тримесечен консолидиран отчет за трето тримесечие на 2026 г. (download.php?id=712152)"; issuer=63886086-21c9-471f-9921-583b49fcabd7; page=83; filed=2026-12-03T17:32:00+00:00; as_of=2026-12-03T17:36:41.182455Z; licence="BSE regulatory disclosure (via x3news)"; redistribution=unknown; origin=as_filed; tool=read_document
[^s4]: provider=ceewire; doc=cd166921-447f-4e30-92f7-544ef02509b1; url=https://www.x3news.com/show/download.php?id=712152; title="Тримесечен консолидиран отчет за трето тримесечие на 2026 г. (download.php?id=712152)"; issuer=63886086-21c9-471f-9921-583b49fcabd7; page=16; filed=2026-12-03T17:32:00+00:00; as_of=2026-12-03T17:36:41.182455Z; licence="BSE regulatory disclosure (via x3news)"; redistribution=unknown; origin=as_filed; tool=read_document
[^s5]: provider=ceewire; doc=cd166921-447f-4e30-92f7-544ef02509b1; url=https://www.x3news.com/show/download.php?id=712152; title="Тримесечен консолидиран отчет за трето тримесечие на 2026 г. (download.php?id=712152)"; issuer=63886086-21c9-471f-9921-583b49fcabd7; page=128; filed=2026-12-03T17:32:00+00:00; as_of=2026-12-03T17:36:41.182455Z; licence="BSE regulatory disclosure (via x3news)"; redistribution=unknown; origin=as_filed; tool=read_document
[^s6]: provider=ceewire; doc=cd166921-447f-4e30-92f7-544ef02509b1; url=https://www.x3news.com/show/download.php?id=712152; title="Тримесечен консолидиран отчет за трето тримесечие на 2026 г. (download.php?id=712152)"; issuer=63886086-21c9-471f-9921-583b49fcabd7; page=5; filed=2026-12-03T17:32:00+00:00; as_of=2026-12-03T17:36:41.182455Z; licence="BSE regulatory disclosure (via x3news)"; redistribution=unknown; origin=as_filed; tool=read_document
[^cf6]: calc=calcs/2026-12-08-bank-credit-asset-quality.md#c47; title="Loan cost of risk, 9M 2026 annualised (x12/9) on average gross loans (31.12.2025 and 30.09.2026)"
[^n1]: note=mandates/banks-long-term-quality-value.md; title="Banks: Long-Term Quality Value"; section="Valuation vs. Compounding Power"; origin=as_filed
[^s7]: provider=web; url=https://bnm.md/ro/content/bancile-licentiate-din-republica-moldova; title="BNM, licensed banks register, BC Moldindconbank S.A."; period=2026-07-31; as_of=2026-12-28; redistribution=unknown; origin=extracted; method="web-fetch agent page summary"
[^cf7]: calc=calcs/2026-12-08-bank-capital-leverage-solvency.md#c11; title="MICB implied total risk exposure amount (own funds / total own funds ratio), 31.07.2026"
[^s8]: provider=ceewire; doc=e59c7246-624e-452e-a2f8-9f9147e69052; url=https://emitent-msi.market.md/ro/displayfile/5099; title="Moldindconbank — Raportul semestrial (MICB-msi-5099.pdf)"; issuer=c7548ef7-d713-4d48-aabb-1020d4683131; table=F01.02; row=110; filed=2026-09-01T00:00:00+00:00; as_of=2026-11-22T14:34:38.821228Z; licence="MSE / MSI regulatory disclosure"; redistribution=unknown; origin=extracted; method=ceewire-parser:mse_finrep_markdown; tool=get_facts
[^s9]: provider=ceewire; doc=e59c7246-624e-452e-a2f8-9f9147e69052; url=https://emitent-msi.market.md/ro/displayfile/5099; title="Moldindconbank — Raportul semestrial (MICB-msi-5099.pdf)"; issuer=c7548ef7-d713-4d48-aabb-1020d4683131; table=F01.02; row=120; filed=2026-09-01T00:00:00+00:00; as_of=2026-11-22T14:34:38.821228Z; licence="MSE / MSI regulatory disclosure"; redistribution=unknown; origin=extracted; method=ceewire-parser:mse_finrep_markdown; tool=get_facts
[^s10]: provider=ceewire; doc=8a56e251-884f-4ec7-b0da-051c6fb5d064; title="Тримесечен консолидиран отчет за второ тримесечие на 2026 г. (download.php?id=702558)"; issuer=63886086-21c9-471f-9921-583b49fcabd7; page=135; as_of=2026-08-31T11:37:19.934927Z; licence="BSE regulatory disclosure (via x3news)"; redistribution=unknown; origin=as_filed
[^s11]: provider=ceewire; doc=cd166921-447f-4e30-92f7-544ef02509b1; url=https://www.x3news.com/show/download.php?id=712152; title="Тримесечен консолидиран отчет за трето тримесечие на 2026 г. (download.php?id=712152)"; issuer=63886086-21c9-471f-9921-583b49fcabd7; page=2; filed=2026-12-03T17:32:00+00:00; as_of=2026-12-03T17:36:41.182455Z; licence="BSE regulatory disclosure (via x3news)"; redistribution=unknown; origin=as_filed; tool=read_document
[^s12]: provider=ceewire; doc=cd166921-447f-4e30-92f7-544ef02509b1; url=https://www.x3news.com/show/download.php?id=712152; title="Тримесечен консолидиран отчет за трето тримесечие на 2026 г. (download.php?id=712152)"; issuer=63886086-21c9-471f-9921-583b49fcabd7; page=4; filed=2026-12-03T17:32:00+00:00; as_of=2026-12-03T17:36:41.182455Z; licence="BSE regulatory disclosure (via x3news)"; redistribution=unknown; origin=as_filed; tool=read_document
[^s13]: provider=ceewire; doc=9ad67e5b-adcb-43cd-8cbd-1a2cc465f65e; title="MAR Art. 19 notice, Donev Investments Holding AD"; page=2; filed=2026-12-10T09:58:05+00:00; as_of=2026-12-10T09:59:37.763476Z; redistribution=unknown; origin=as_filed; tool=read_document
[^s14]: provider=ceewire; doc=0e5563de-3a66-4d59-858a-617d5f641f1a; title="MAR Art. 19 notice, Donev Investments Holding AD"; page=3; filed=2026-12-11T11:56:50+00:00; as_of=2026-12-11T11:57:13.335330Z; redistribution=unknown; origin=as_filed; tool=read_document
[^s15]: provider=ceewire; doc=46ecaba9-80c1-4a5e-b22a-2f97d0d45bac; title="MAR Art. 19 notice, Donev Investments Holding AD"; page=2; filed=2026-12-14T12:26:38+00:00; as_of=2026-12-14T12:27:27.051438Z; redistribution=unknown; origin=as_filed; tool=read_document
[^s16]: provider=ceewire; doc=3cbc14f7-cf90-452d-ba10-88ce64f55173; title="MAR Art. 19 notice, Donev Investments Holding AD"; page=2; filed=2026-12-15T12:57:02+00:00; as_of=2026-12-15T12:58:26.088227Z; redistribution=unknown; origin=as_filed; tool=read_document
[^s17]: provider=ceewire; doc=e64d38eb-9831-4702-b78a-f0da74672b5b; title="MAR Art. 19 notice, Donev Investments Holding AD"; page=2; filed=2026-12-16T09:58:15+00:00; as_of=2026-12-16T09:59:07.226815Z; redistribution=unknown; origin=as_filed; tool=read_document
[^s18]: provider=ceewire; doc=ef6873fc-1b14-4499-b40a-d3b5cf62144b; title="MAR Art. 19 notice, Donev Investments Holding AD"; page=2; filed=2026-12-18T09:27:57+00:00; as_of=2026-12-18T09:28:39.720379Z; redistribution=unknown; origin=as_filed; tool=read_document
[^s19]: provider=ceewire; doc=df7df865-cba1-48d5-bddf-ba6b05e716e0; title="MAR Art. 19 notice, Donev Investments Holding AD"; page=2; filed=2026-12-18T13:28:09+00:00; as_of=2026-12-18T13:29:34.470621Z; redistribution=unknown; origin=as_filed; tool=read_document
[^s20]: provider=ceewire; doc=7019cf2f-b23f-460f-9714-09dad26d722d; title="MAR Art. 19 notice, Donev Investments Holding AD"; page=2; filed=2026-12-21T11:58:11+00:00; as_of=2026-12-21T11:59:06.162792Z; redistribution=unknown; origin=as_filed; tool=read_document
[^s21]: provider=ceewire; doc=d48c507c-46e7-43ee-a201-69b0c2adc92f; title="MAR Art. 19 notice, Donev Investments Holding AD"; page=5; filed=2026-12-22T12:27:51+00:00; as_of=2026-12-22T12:28:16.002647Z; redistribution=unknown; origin=as_filed; tool=read_document
[^s22]: provider=ceewire; doc=cb609b01-6af0-4dc7-9651-a768d8cd705c; title="MAR Art. 19 notice, Donev Investments Holding AD"; page=2; filed=2026-12-23T08:58:19+00:00; as_of=2026-12-23T08:59:08.111143Z; redistribution=unknown; origin=as_filed; tool=read_document
[^s23]: provider=ceewire; doc=9c5e1d9c-0b93-460f-b5c1-5f0f95c261ea; title="MAR Art. 19 notice, Donev Investments Holding AD"; page=2; filed=2026-12-23T16:57:29+00:00; as_of=2026-12-23T16:58:17.968631Z; redistribution=unknown; origin=as_filed; tool=read_document
[^s24]: provider=ceewire; dataset=bse-sofia:trading-sessions; issuer=63886086-21c9-471f-9921-583b49fcabd7; as_of=2026-12-23T15:30:00.913400Z; licence="Bulgarian Stock Exchange (bse-sofia.bg)"; redistribution=unknown; origin=as_filed
