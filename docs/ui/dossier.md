# Dossier and Thesis

- **The page:** decided in [Information architecture and v1 screen inventory](https://github.com/capinaut/workspace/issues/8).
- **The look:** decided in [Design direction for the web UI](https://github.com/capinaut/workspace/issues/13).
- **The Thesis form:** decided in [Note editing model](https://github.com/capinaut/workspace/issues/11).
- **Drafts, Sign and Decisions:** decided in [Thesis files on disk: drafts, Sign, several Mandates and Decisions](https://github.com/capinaut/workspace/issues/122).
- **The Thesis tab:** decided in [The Thesis tab: from the agent's draft to Sign and Revise](https://github.com/capinaut/workspace/issues/124).
- **The Decision form:** decided in [Log a Decision, by hand and from the agent's proposal](https://github.com/capinaut/workspace/issues/125).

![Dossier](images/dossier.png)

## The page

- **A Dossier exists for every company the analyst has researched,** covered or not. Adding a company to Coverage moves nothing. Only Coverage companies have Events collected. Only those with a live Thesis go through Monitoring.
- **Header:**
  - the company name, ticker, exchange and sector;
  - Coverage status;
  - a verdict badge per Mandate, and a way to add one;
  - with two or more Mandates the badges are the **Mandate switcher**: a click picks one, and `M` goes to the next;
  - pending proposals.
- **Key-facts strip:** price, Thesis verdict, fair value range, signed date and citation counts (`65 ✓ 1 ? 1 ✗`). Market cap, a valuation multiple and the Position join in slice 5.
- **Tabs: Thesis · Evidence · Timeline · Model · Sessions.** The default tab is Thesis when a live Thesis exists, else Evidence.
  - **Evidence:** the latest evidence note per Playbook, with status (draft, reviewed, running), citation count and a "Needs a look" column that only shows something when a citation needs checking or is broken. A reviewed note that changed since shows "changed since you reviewed it". Earlier reruns are one click away. Below that: **Your notes** (Analyst notes and Field Notes, with the purple mark, a Field Note's kind and the day it happened, a Private tag on a private one), **New Field Note** (`N`) and **New Analyst note**.
  - **Timeline:** Events, Update Proposals (including left-out changes and dismiss reasons), signed Thesis versions, Decisions, and "no impact" results.
  - **Model:** the calculation ledger, the Model backend and `.xlsx` export. Designed when slice 7 starts.
  - **Sessions:** this company's Harness sessions ([Harness sessions](sessions.md)).
- **Run a Method** (`R`) is on the Evidence tab.

## Thesis

[Slice 3](slice-3.md) has this step by step, with links to the prototypes.

- **One Thesis at a time per Mandate.** A second Mandate's Thesis reuses the same evidence notes.
- **The structured fields:** verdict, valuation, **Pillars**, **Catalysts**, **Kill criteria** with status, the **strongest objection**, and the agent's questions with the analyst's answers. Each field can carry citations. The prose is beside them, in sections.
- **A draft opens at the review desk:** one item at a time, above the sources it rests on, with the list of items on the left. `↵` marks it as right and goes to the next open one, `E` edits, `J`/`K` move. Reviewing every item isn't required to sign.
- **A signed Thesis opens as one page:** the verdict and fair value range, Pillars, Kill criteria, strongest objection, Catalysts, the prose, then the agent's questions with the analyst's answers. A citation opens beside it, and `Esc` closes it. **Edit as v2** opens the desk.
- **Everything is a draft of the next version until Sign.** Signed versions are listed and never undone in place. Revising makes a new version.
- **The draft is the analyst's own file,** made from the agent's proposal or from blank. The agent reads it only when asked to build on it, and never writes it.
  - The proposal stays as the agent wrote it. Signing marks it accepted, discarding the draft leaves it open, and **Dismiss** closes it.
  - A new proposal never changes a draft the analyst has edited: answers alone don't count. The tab offers **Compare**, **Replace my draft** or **Dismiss**.
- **Agent-suggested thresholds are tagged** "suggested by the agent" on their Pillar or Kill criterion until the analyst edits or confirms them. Signing accepts any that are left.
- **The agent's questions stay in the Thesis.** They come first at the desk, to answer or skip, each with what the agent assumed and whether another answer could change the verdict. **Redraft with my answers** has the agent use them ([Harness sessions](sessions.md#draft-a-thesis-and-propose-a-decision)). Questions and answers are kept in the signed version, skipped and unanswered ones included, and carry over to the next one, so the analyst can look back on their choices.
- **Sign refuses only an incomplete Thesis:** no Mandate, verdict, Pillar, Kill criterion or valuation (a stated reason for having none is enough).
- **Problem citations need an explicit confirmation; they don't block Sign.** This covers citations that are broken, still to check, or whose provider couldn't be reached.
  - The desk counts them above Sign and marks each item that has one.
  - The confirmation lists each one with the claim it supports, and the button says what will happen: "Sign v1 with 2 broken citations". `⌘↵` alone doesn't confirm it.
  - The signed version permanently shows "signed with 2 broken citations".
  - Citations that can't be checked by nature (a price dataset, a web page, a reported figure) get one summary line and need no confirmation.
- **Sign warns** when the strongest objection is empty, when the signed version changed since the draft began, or when the prose states a different verdict or conviction than the fields. A running Harness session doesn't stop it.
- **Sign keeps what the Thesis rests on.** It records the version of every file the Thesis cites, and a signed version opens them as they were then.
- **A signed file changes only through Sign.** A Harness session's write to one is undone and noted on the session. When the analyst or another program changed it on disk, the tab says so and offers **Sign as v2** or **Restore v1**.
- **The Mandate picker** lists the research folder's Mandates, offers to copy in the Harness Pack's examples when there are none, and has **New Mandate…**.
- **Citation health:** the analyst's own statements always count as verified. The Thesis's citation health counts like a note's: provider citations and calcs count, and citations of the analyst's own notes don't ([Notes, citations and the document viewer](notes-and-citations.md#citation-health)).
- **Log a Decision** (`L`) opens the Decision form as a panel beside the signed Thesis, filled in by hand or from the agent's test. The Decision links to the signed version it acted on. Signed Decisions are listed in the Thesis, under the verdict, and from slice 4 on the Timeline.
  - Signing needs an action, a reason and a size (no size for *hold* and *watch*).
  - It needs a signed Thesis, except for *watch*, and acts on the version that is live when it's signed. With several Mandates the analyst picks the Thesis; the one in view is the default.
  - Going against the verdict gets a warning and isn't blocked. Problem citations work as they do for a Thesis.
  - The analyst can set the date they decided in the past.
  - A signed Decision is never edited. A mistake is corrected with a new Decision that replaces it, and the old one stays, struck through.
- **Changes from the agent or a plugin arrive as Update Proposals,** never as direct edits ([Inbox](inbox.md)). A harness writing to the Thesis file directly has its edit undone; from slice 4 it becomes an Update Proposal.

The Thesis arrives in [slice 3](slice-3.md) (Thesis and sign-off).
