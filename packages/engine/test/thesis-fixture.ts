// A signed Thesis as the analyst writes one by hand (Harness Pack FORMAT.md §3.1), with the calc file it rests on.

export const thesisText = `---
kind: thesis
company: EXB
issuer: { ceewire: "iss-1" }
mandate: mandates/banks-quality.md
status: signed                     # thesis.md is always signed
version: 2
verdict: buy
conviction: low
valuation:
  method: "Justified P/TBV = (ROTCE - g) / (k_e - g)"
  fair_value: { low: "12.70", high: "17.31", currency: EUR, per: share }
  price: { value: 10.20, currency: EUR, date: 2026-12-23, cite: s1 }
  cites: [c9, c10, c6]
pillars:
  - { id: p1, claim: "ROTCE without gains stays above 13% (13.8%)", cites: [c6, s2] }
  - id: p2
    claim: The deposit franchise holds
    cites: []
catalysts:
  - { id: k1, event: "FY2026 annual report", expected: 2027-04, cites: [s2] }
kill_criteria:
  - { id: x1, condition: "CET1 falls below 8.5%", status: watch, cites: [c6] }
objection:
  text: 'It''s cheap for a reason'
  cites: [s2]
questions:
  - id: q1
    question: Is 13.8% enough?
    assumed: Yes
    changes_verdict: true
    answer: Yes at this price
    status: answered
    answered_at: 2026-12-27
based_on:
  - notes/2026-12-08-capital.md
signed_by: analyst
signed_at: 2026-12-28T16:00:00Z
citations_at_signing: { broken: 2, to_check: 0, unreachable: 0, cannot_check: 1 }
x_desk: kept here
---

# Example Bank: Thesis

ROTCE is 13.8%[^c6] and the shares are worth EUR 12.70 to 17.31[^c10][^c9]. Revenue was 33,784[^s3].

[^s1]: provider=ceewire; dataset=bse-sofia:trading-sessions; title="EXB close"; as_of=2026-12-23
[^s2]: provider=ceewire; doc=d1; page=4; as_of=2026-12-23
[^s3]: provider=ceewire; doc=d1; page=4; as_of=2026-12-23
[^c6]: calc=calcs/thesis.md#c6
[^c9]: calc=calcs/thesis.md#c9
[^c10]: calc=calcs/thesis.md#c10
`;

export const thesisCalcs = `# Calcs

## Inputs

| id | input | value | unit | period | source |
|---|---|---|---|---|---|
| i1 | Revenue | 33,784 | EUR k | x | [^s1] |

## Calculations

| id | what | formula | result | unit | exact |
|---|---|---|---|---|---|
| c6 | ROTCE | i1 * 1 | 13.8 | % | 13.8 |
| c9 | Value, high | i1 * 1 | 17.31 | EUR per share | 17.313 |
| c10 | Value, low | i1 * 1 | 12.70 | EUR per share | 12.696 |

[^s1]: provider=ceewire; doc=d1; page=4; as_of=x
`;

/** The same Thesis as the agent proposes it (FORMAT.md §3.2), for a Mandate. */
export const proposalText = (mandate = "mandates/banks-quality.md"): string =>
  thesisText
    .replace("kind: thesis\n", "kind: thesis-proposal\n")
    .replace("mandates/banks-quality.md", mandate)
    .replace(/^status: signed.*\nversion: 2$/m, "status: proposed\nagainst_version: 1")
    .replace(/^signed_by: .*\nsigned_at: .*\ncitations_at_signing: .*\nx_desk: .*$/m, "written_by: agent")
    .replace("    answer: Yes at this price\n    status: answered\n    answered_at: 2026-12-27\n", "    status: open\n")
    .replace("cites: [c6, s2] }", "cites: [c6, s2], suggested: true }");
