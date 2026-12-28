# Real Thesis and Decision proposals from the Harness Pack skills

Research for [capinaut/workspace#121](https://github.com/capinaut/workspace/issues/121), on the map [Slice 3 spec: Thesis and sign-off](https://github.com/capinaut/workspace/issues/120). Run on 2026-12-28.

## What was run

These runs used a copy of the try-out research folder (DUH, GOOGL and five more Dossiers, with the notes from 2026-12-08). The Pack's `capinaut init` was run on the copy. That added `AGENTS.md`, `CLAUDE.md`, `FORMAT.md`, both Pack Mandates and `.claude/settings.json`. None of the analyst's own research folders has any of these.

A second non-bank Mandate was written for GOOGL for this research: [`mandates/quality-compounders-v1.md`](thesis-proposals/mandates/quality-compounders-v1.md).

Each run was `claude -p "/<skill> …"` from the folder root. The settings matched what the Host uses: Opus, medium effort, the gateway as the only MCP server, and the folder's allow and deny rules.

| Run | Prompt | Time | Turns | Cost (list) | Wrote |
|---|---|---|---|---|---|
| DUH Thesis | `/thesis DUH "Banks: Long-Term Quality Value"` | 8 min 8 s | 98 | $5.36 | [proposal](thesis-proposals/DUH/proposals/2026-12-28-thesis-proposal.md), [calcs](thesis-proposals/DUH/calcs/2026-12-28-thesis-proposal.md) |
| GOOGL Thesis, Mandate 1 | `/thesis GOOGL "Non-banks growth v1"` | 6 min 12 s | 83 | $3.70 | [proposal](thesis-proposals/GOOGL/proposals/2026-12-28-thesis-proposal.md), [calcs](thesis-proposals/GOOGL/calcs/2026-12-28-thesis-proposal.md) |
| GOOGL Thesis, Mandate 2 | `/thesis GOOGL "Quality compounders v1"` | 7 min 3 s | 74 | $4.45 | [proposal](thesis-proposals/GOOGL/proposals/2026-12-28-thesis-proposal-quality-compounders-v1.md), [calcs](thesis-proposals/GOOGL/calcs/2026-12-28-thesis-proposal-quality-compounders-v1.md) |
| DUH Decision | `/decision DUH buy "1% of portfolio" entry below 11.00 EUR, stop 8.50 EUR` | 1 min 29 s | 23 | $1.06 | [proposal](thesis-proposals/DUH/proposals/2026-12-28-decision-buy.md), [calcs](thesis-proposals/DUH/calcs/2026-12-28-decision-buy.md) |

The DUH and the first GOOGL Thesis ran in parallel. Together they took about 8 minutes and $14.57 at list price, paid from the Claude subscription. Each session's final reply is in [`replies/`](thesis-proposals/replies/).

Before the Decision run, DUH's proposal was signed by hand as FORMAT §3.1 says:
- the proposal was copied to [`thesis.md`](thesis-proposals/DUH/thesis.md) with `kind: thesis`, `status: signed`, `version: 1`, `signed_by` and `signed_at`;
- the proposal's banner and `written_by` were removed;
- the proposal's `status` was set to `accepted`.

The `decision` skill refuses anything but `watch` without a signed Thesis.

## Findings

### 1. The front matter follows §3.2 closely, but some values bend it

- **Verdicts and conviction:** DUH is *buy, low*. GOOGL is *hold, medium* under the growth Mandate and *hold, low* under the quality Mandate. Each fair value is a `low`/`high` range of strings with a currency, and the price carries its own `cite`.
- **Pillar claims include today's level and a threshold,** for example "TCE/TA above 12% (15.99% at 30.09.2026)". So every new figure makes the claim go stale. The agent invented most thresholds (p1, p3–p5 on DUH; p2, p3, p5, x3, x5 on GOOGL). It says so only in its chat reply, and nothing in the file marks them as suggestions.
- **Catalyst `expected` is free text half the time:** `2027-02-11`, `2027-04`, `"early February 2027 (estimated from last year's 10-K date)"`, `"not dated"`, `"during 2027"`, `"on or about 2029-05-15"`.
- **Kill criteria use `watch`** from the first version: DUH x3 and x4, GOOGL x8 and x10. Every veto rule in a Mandate became a Kill criterion, as the skill asks.
- **`research_cutoff` is the run date (2026-12-28),** not the date the evidence runs to. The notes end on 2026-12-08, and the new data pulled on the day runs to 2026-12-23 and 2026-12-24.
- **No strongest objection.** §3 has no field for it, and the proposals have no section of that name. The nearest are "What would change the verdict", "Key pre-mortem risks" and "Contradictions". The Thesis form's **strongest objection** field ([dossier.md](../ui/dossier.md#thesis)) has nothing to fill it from.
- **The prose follows the Mandate's required output** (for DUH: Final investment verdict, Executive thesis, Kill-switch and contradiction audit, …). The skill's own sections come after it: Open questions and Contradictions. The proposals run to 24–34 KB, with 74–88 footnotes.

### 2. Several Mandates on one Dossier: the format has no rule, so the agent made one up

- **File names:** the second GOOGL proposal on the same day became `2026-12-28-thesis-proposal-quality-compounders-v1.md`, with a calc file of the same name. §3.2 names one proposal per day.
- **Ids run on across Mandates.** The second proposal uses p6–p10, k5 onwards and x7–x13, because §3.1 says ids are "never reused within the Dossier". So a Thesis's ids don't start at p1, and they depend on what other Mandates' proposals did.
- **The second proposal builds on the first.** Its `based_on` lists `proposals/2026-12-28-thesis-proposal.md`. It cites the first proposal's calc rows (`o-c13`, `o-c14`) and compares the two fair-value methods. It reads the same evidence notes. One Mandate's Thesis can therefore cite another Mandate's unsigned proposal.

### 3. How the fields cite

- **No `note=` citations.** The skill copies each note's source blocks and calc references into the proposal, with a prefix per note (`cap-`, `crd-`, `fun-`, `prf-`, `val-` on DUH; `b-`, `d-`, `p-`, `v-` on GOOGL; `o-` for the other proposal). Front-matter `cites` lists use those labels.
  - DUH has 61 calc citations and 18 provider citations.
  - Every label is defined and every definition is used, in all three proposals.
- **New figures go into a calc file named after the proposal.** After Sign, `thesis.md` cites `calcs/2026-12-28-thesis-proposal.md#c9`.
- **The analyst's own statements** don't appear, because nothing was written by the analyst.

### 4. What the citation check makes of them

The Host doesn't read `proposals/`, `thesis*.md` or `decisions/` at all today: `research-files.ts` reads only notes, calcs and Field Notes. A small script ran the Host's own `checkNote` with the gateway reader on each file ([how](#how-the-check-was-run)):

| File | Footnotes | Verified | Couldn't check | To check | Broken |
|---|---|---|---|---|---|
| DUH Thesis proposal (= `thesis.md` v1) | 79 | 59 | 19 | 1 | 0 |
| GOOGL growth proposal | 76 | 49 | 24 | 0 | 3 |
| GOOGL quality proposal | 88 | 55 | 32 | 0 | 1 |
| DUH Decision proposal | 34 | 20 | 14 | 0 | 0 |

**"Couldn't check" is permanent for most of these citations, for three reasons:**
- **The price is a dataset** (`get_prices`, `tool=get_prices`), and a dataset has no document to read. Every Thesis's `valuation.price` and every Decision's `price` cite one.
- **Web pages:** the US provider has no prices, so GOOGL's price and consensus EPS come from the web. DUH's capital and central-bank figures do too.
- **Structured facts:** facts "aren't checked against the document's text yet" ([#40](https://github.com/capinaut/workspace/issues/40)).

So **"Sign is blocked while any citation can't be verified"** ([dossier.md](../ui/dossier.md#thesis)) would block every one of these Theses and Decisions forever, starting with the price. Slice 3 has to choose:
- block Sign only on *broken* and *to check*;
- or have the analyst accept each citation that can't be checked;
- or start checking datasets, such as matching a price against the provider's series.

**The broken ones are real.**
- GOOGL c17 and c20: "6,000 not found in the document".
- GOOGL s10: "60.9, 40.7 not found" in the 10-Q's legal note.
- GOOGL quality c52: "12,400 not found".
- DUH cap-s7 is a page miss (p. 8 → p. 6) that it inherited from the capital note.

**A wording bug:** markers on a footnote with no figure to match read "The cited the cited spot exists; no figure to match."

### 5. Calc files change under a proposal, and under a signed Thesis

- The second GOOGL session called the gateway's `recalc` with no arguments, which re-runs "every calc in every calc file of the Dossier". That rewrote the **first** proposal's calc file and dropped the " (estimate)" labels its own session had hand-written into the unit column ([before](thesis-proposals/GOOGL/calcs/2026-12-28-thesis-proposal.before-recalc.md), [after](thesis-proposals/GOOGL/calcs/2026-12-28-thesis-proposal.md)).
- During the Decision run, DUH's `calcs/2026-12-28-thesis-proposal.md` shrank by 44 bytes, the size of four " (estimate)" labels. That is the file signed `thesis.md` v1 cites. The run's only ledger call was a `calc_batch` on its own file, which reported `recomputed: []`.
- So **a signed Thesis's calc rows aren't frozen.** Any later session on the Dossier can rewrite them, and the same applies to evidence notes. Filed as its own bug.

### 6. Running the skills headless

- **Claude Code ignores the research folder's allow rules** (`Ignoring 23 permissions.allow entries … this workspace has not been trusted`) until someone trusts the folder interactively. Its deny rules still apply. The allow list only worked when passed with `--allowedTools`. The Host is fine, because it answers permission prompts itself, but `capinaut init` followed by a headless run isn't.
- **Every run tried `Bash`, and so did the Decision run.** It wanted to list files, check that every label was defined, and on DUH scrape the National Bank of Moldova's query form for CET1 and LCR. That was 14 denials across the four runs. In the Host each would be a permission prompt, so a Draft a Thesis session needs a policy for them.
- **Each session ends with questions for the analyst,** and they are only in its chat reply:
  - DUH: whether to look up CET1/LCR by hand; Pillar thresholds are suggestions.
  - GOOGL: "is CEO ownership a veto?", "does debt mean financial debt?", "do you already hold it?"
  - GOOGL quality: "does the 2% share-count veto apply to one year?"
  - Decision: "lower the entry to EUR 10.60?", "is the stop automatic?", "what is 1% in EUR?"

  The proposals' **Open questions** sections hold only some of them. Several questions change the verdict, for example to *avoid*.

### 7. The Decision proposal

- The front matter follows §3.4 and links `thesis_version: 1`. The proposal tests the decision against the Thesis: action vs verdict, price vs fair value, each Kill criterion, levels vs valuation, open urgent proposals.
- It flags reward to risk: 1.47x at EUR 10.20, but 0.68x at the EUR 11.00 entry. It also flags liquidity (about 2,500 shares a day without the insider's selling).
- It kept the analyst's levels and asked about them rather than changing them.
- Signing means moving the file to `decisions/2026-12-28-buy.md` and changing `kind` and `status`, so a Decision's file name is its date and action.

## Questions for the other slice-3 tickets

For [Thesis files on disk](https://github.com/capinaut/workspace/issues/122):
1. **What blocks Sign:** only broken and to-check citations, or also citations that can't be checked (price datasets, web pages, facts), and if so how the analyst accepts each one.
2. **The draft:** is it the agent's proposal edited in place, or a copy? Does the proposal's banner go away on Sign, and is that done by Capinaut?
3. **Proposal names with several Mandates:** adopt `<date>-thesis-proposal-<mandate-slug>.md` in FORMAT, or something else.
4. **Ids across Mandates:** per Dossier, as now, or per Thesis.
5. **Freezing what a signed version cites:** its calc rows, and the other proposal it is `based_on`. For example, copy them into `history/`, or stop the ledger from rewriting them.
6. **`research_cutoff`:** the evidence date or the run date.
7. **Strongest objection:** add a field to §3.1, or drop it from the form.
8. **The thresholds the agent suggested:** mark them in the file, or leave them for the analyst to judge.

For [Sessions that aren't a Method](https://github.com/capinaut/workspace/issues/123):

9. **Bash in a Draft a Thesis session:** deny it, prompt for it, or allow a read-only set.
10. **The session's questions:** where they land, so the analyst answers them before Sign (the draft, the Thesis tab).
11. **Folder trust:** whether the Host needs the folder trusted, given it answers prompts itself.

For [The Thesis tab](https://github.com/capinaut/workspace/issues/124):

12. Pillar claims with embedded levels, free-text catalyst dates and `watch` statuses as form fields; showing ids that don't start at 1.
13. Two Theses of one company that cite each other.

For [Log a Decision](https://github.com/capinaut/workspace/issues/125):

14. Where the agent's flags and questions show on the form. What signing a Decision checks when its price citation can't be checked.

## How the check was run

`/root/capinaut-s3/tools/check.ts` calls `checkNote` from `packages/engine/src/citation-check.ts`. It uses the same reader the Host builds: `providerReader(gatewayDataProviders(createGatewayFromFile(…, { ignoreLimits: true })))`. Calc files are read from the Dossier's folder, as the Host does for an evidence note. Code is at `5d4bea9` (main after #119).
