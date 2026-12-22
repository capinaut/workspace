# Dossier and Thesis

- **The page:** decided in [Information architecture and v1 screen inventory](https://github.com/capinaut/workspace/issues/8).
- **The look:** decided in [Design direction for the web UI](https://github.com/capinaut/workspace/issues/13).
- **The Thesis form:** decided in [Note editing model](https://github.com/capinaut/workspace/issues/11).

![Dossier](images/dossier.png)

## The page

- **A Dossier exists for every company the analyst has researched,** covered or not. Adding a company to Coverage moves nothing. Only Coverage companies have Events collected. Only those with a live Thesis go through Monitoring.
- **Header:**
  - the company name, ticker, exchange and sector;
  - Coverage status;
  - a verdict badge per Mandate;
  - the **Mandate switcher** (`M`), shown only when the company has two or more Mandates;
  - pending proposals.
- **Key-facts strip:** price, market cap, a valuation multiple, Thesis verdict, target, signed date, Position, and citation counts (`65 ✓ 1 ? 1 ✗`).
- **Tabs: Thesis · Evidence · Timeline · Model · Sessions.** The default tab is Thesis when a live Thesis exists, else Evidence.
  - **Evidence:** the latest evidence note per Playbook, with status (draft, reviewed, running), citation count and a "Needs a look" column that only shows something when a citation needs checking or is broken. A reviewed note that changed since shows "changed since you reviewed it". Earlier reruns are one click away. Below that: **Your notes** (Analyst notes and Field Notes, with the purple mark, a Field Note's kind and the day it happened, a Private tag on a private one), **New Field Note** (`N`) and **New Analyst note**.
  - **Timeline:** Events, Update Proposals (including left-out changes and dismiss reasons), signed Thesis versions, Decisions, and "no impact" results.
  - **Model:** the calculation ledger, the Model backend and `.xlsx` export. Designed when slice 7 starts.
  - **Sessions:** this company's Harness sessions ([Harness sessions](sessions.md)).
- **Run a Method** (`R`) is on the Evidence tab.

## Thesis

![Thesis draft](images/thesis-draft.png)

- **One Thesis at a time per Mandate.** A second Mandate's Thesis reuses the same evidence notes.
- **The structured fields are form inputs:** verdict, valuation, **Pillars**, **Catalysts**, **Kill criteria** with status, and the strongest objection. Each field can carry citations. Prose sits below.
- **Everything is a draft of the next version until Sign.** Signed versions are listed and never undone in place. Revising makes a new version.
- **Sign is blocked while any citation can't be verified.** The analyst's own statements always count as verified. The Thesis's citation health counts like a note's: provider citations and calcs count, and citations of the analyst's own notes don't ([Notes, citations and the document viewer](notes-and-citations.md#citation-health)).
- **Log a Decision** opens the Decision form from the Thesis tab. The Decision links to the signed version it acted on and is logged on the Timeline.
- **Changes from the agent or a plugin arrive as Update Proposals,** never as direct edits ([Inbox](inbox.md)). A harness writing to the Thesis file directly produces a proposal; the edit isn't applied.

The Thesis arrives in slice 3 (Thesis and sign-off).
