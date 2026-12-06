# Reference UIs: CEEWire and wider prior art

Research for [capinaut/workspace#7](https://github.com/capinaut/workspace/issues/7), part of the web UI spec map ([#2](https://github.com/capinaut/workspace/issues/2)). The aim is to widen the options for the information architecture and design direction tickets, not to choose a template. Nothing here is a decision. CEEWire is one reference among many.

**Sources and method.**
- **CEEWire.** I read the web app in `CeeWire/ceewire-app` at `origin/main` commit `41531d7b` (2026-12-06), folder `frontend/src/`. All CEEWire paths below are relative to that folder. I only read code and two product docs from the same repo (`docs/prd/company-research.md`, which covers tracked theses). I did not run the app, so anything about how it looks or feels is my reading of the component structure and is marked *(inferred)*. Line counts come from `wc -l` and include blank lines.
- **Everything else.** First-party product docs, help centres, changelogs, official blog posts and press releases, each cited inline. Where only a marketing page was available, I say so. Where a first-party page could not be fetched, I say that too (Bloomberg's own site refused automated fetches; Fiscal.ai's marketing site rate-limited, so its developer docs are used instead).
- **Not covered separately.** Tegus (expert-call transcripts) is not covered on its own; only its Canalyst models are covered, under AlphaSense.
- **Terms.** Capinaut's words follow [GLOSSARY.md](../../GLOSSARY.md). Other products' own words are kept in quotes (T3 Code's "thread" is a Harness session, for example).

---

## Summary

1. **In CEEWire the company page is not the hub.** Research runs, verdicts and tracked theses sit under *Workflows*. Notes sit in a separate three-pane notes app. The company page shows market data and filings (`components/company/company-view.tsx`; nav in `components/layout/app-shell.tsx`). Capinaut's Dossier-as-hub (SPEC §2.2) is the main structural change.
2. **CEEWire's best ideas are in its newest research screens.** "Every issuer stays in the denominator" briefings; *strongest objection*, *what would change the verdict* and *next useful question* on each verdict; a before/now table of thesis criteria for each update; ignored filings shown with a reason and a **This mattered** override; "No email does not mean nothing happened". These carry over almost as they are to the Thesis, Update Proposal and Inbox.
3. **The big trap in CEEWire is that tracked-thesis updates apply first and offer undo.** That breaks "agent proposes, analyst signs" (SPEC §1.3 rule 4). Its *shadow mode* ("would have updated", nothing written) is close to Capinaut's Update Proposal and is the part to keep.
4. **CEEWire is heavy in a few places:** single components of 1,400–1,900 lines, a 1,110-line bespoke stylesheet, marketing headlines inside working screens, twelve top-level nav entries, and almost no keyboard support beyond Ctrl+F in the document viewer.
5. **Citations elsewhere follow one shape:** a marker on the claim, a hover preview of the quote, a click that opens the source at the passage (NotebookLM, AlphaSense, Elicit). Two ideas go further: Canalyst's *Audit Sources* overlay, which highlights every cell that has a source link, and Fiscal.ai's page image of where a value is printed. Both fit the **citation health** headline.
6. **Inbox and sign-off.** Linear's Triage (number keys to accept, decline or merge; AI suggestions with a "why" and per-type auto-apply) and T3 Code's settle/snooze model (things wake early when they need you) are the strongest models for the Inbox. GitHub's batched suggestions and Notion's "approve each one, top to bottom" are models for signing an Update Proposal one part at a time.
7. **Grids are a recurring pattern** (Hebbia Matrix, AlphaSense Generative Grid, Elicit tables, CEEWire's Playbook × company runs). For "Run a Method" across Coverage, a companies × Playbooks grid of evidence notes with their citation health is a strong candidate view *(inferred)*.

---

## Part 1. CEEWire's web app

### 1.1 Shape

- **Navigation.** A resizable, collapsible left sidebar with **12 entries**: Feed, an "Agents" section (Screeners, Datasets, Workflows), Watchlists, Brokers, Reports, Ask, Notes, Investment theses, Playbooks, Charts, Admin (`components/layout/app-shell.tsx:11-29`, `components/layout/sidebar.tsx`). A token-budget bar sits at the foot of the sidebar (`components/layout/token-budget-indicator.tsx`).
- **Top bar.** A fixed "Regulatory Intelligence Terminal" label plus company search (`components/layout/app-shell-client.tsx:105-110`). There is no command palette.
- **Home.** `/dashboard` is a market pulse strip above a live filings feed, filtered by a watchlist dropdown (`app/[locale]/dashboard/page.tsx`).
- **Where the research objects live.** Company research runs, tracked theses and the custom-graph builder are three tabs under `/workflows` (`components/workflows/company-research.tsx:40-64`). Mandates (CEEWire calls them "investment theses") have their own page (`components/investment-theses/investment-theses-page.tsx`). Notes are a separate app at `/notes`.

### 1.2 Screen inventory

| CEEWire screen | Where | What it does | Capinaut counterpart (SPEC §7.3) |
|---|---|---|---|
| Live feed / dashboard | `app/[locale]/dashboard/page.tsx`, `components/feed/live-feed.tsx`, `market-pulse.tsx` | Filings stream plus market pulse, filtered by watchlist | Inbox (Events become Update Proposals), Dossier timeline |
| Company page | `components/company/company-view.tsx` | Price chart with AI "narrative" overlays, profile, estimates, data landscape, filings list, "Chat" button | Dossier (as the hub) |
| Notes workspace | `app/[locale]/notes/page.tsx` (1,458 lines) | Projects → notes list → reader/editor in resizable panes; trash; company tags; wikilinks; source panel | Evidence notes inside the Dossier; research folder |
| Note editor window | `components/notes/note-editor-window.tsx`, `app/[locale]/notes/[noteId]/window/page.tsx` | TipTap editor in a pop-out window, wikilink autocomplete for notes, filings and charts | Note editing model (#11) |
| Document viewer | `components/feed/document-viewer.tsx`, `source-panel.tsx` | Docked right panel: processed Markdown of a filing with snippet highlight, Ctrl+F, Document / Financials (XBRL) tabs, download original | Document viewer (§3.12) |
| Company research | `components/workflows/company-research.tsx` (+ 1,110-line CSS) | Build a Method from up to 12 Playbooks, choose companies or a watchlist, reuse earlier reports, run, watch progress | "Run a Method" |
| Run detail and briefing | `components/workflows/research-briefing.tsx` | Verdict per company × thesis, filters, objection, next question, follow-ups, user context | Thesis drafts against a Mandate |
| Tracked theses | `components/workflows/tracked-theses.tsx`, `track-thesis-dialog.tsx` | Company × thesis kept current from new filings: timeline of updates, before/now criteria, ignored filings, undo, watch items, email policy, token limit | Thesis + Monitoring + Update Proposals + Inbox |
| Investment theses | `components/investment-theses/investment-theses-page.tsx` | List and edit reusable lenses | Mandates |
| Playbooks | `components/playbooks/playbooks-page.tsx` (1,366 lines), `playbook-research-updates.tsx` | Playbook library and editor; offers reruns of research built on an earlier Playbook version | Methods and Playbooks |
| Custom graphs | `components/workflows/workflows-page.tsx` (1,942 lines) | DAG editor: Filing Trigger, Conditions, Agent Nodes, Note Nodes | No v1 counterpart (scheduled `/monitor`, plugins) |
| Ask (chat) | `components/feed/ask-panel.tsx` (1,626 lines), `chat-context-panel.tsx`, `components/layout/chat-history.tsx` | Chat with citations, tool-call badges, context panel (pinned companies, filings, Playbook), deep-research toggle, model picker | Harness session (#9) |
| Watchlists | `components/watchlists/watchlist-page.tsx`, `components/company/company-watchlists.tsx` | List → table (Ticker, Company, Exchange, Last Filing, Sentiment); add from company page | Coverage and Idea lists |
| Screeners, Datasets, Charts, Reports, Brokers, Admin | various | Out of scope for this ticket (dropped or provider-side per §7.3) | n/a |

### 1.3 Patterns by area

#### Notes
- **Strong.** Three resizable, collapsible panes (projects, list, reader), with sizes saved to `storageKey="notes-layout"` (`app/[locale]/notes/page.tsx:1328-1360`). When a citation opens the source, **the projects and list panes hide**, so the note and its source sit side by side (`page.tsx:1338, 1352`, `viewerDoc && "hidden"`). Typed wikilinks (`note_id:`, `filing:`, `chart:`) with autocomplete (`lib/tiptap/nodes.tsx:39-56`, `components/notes/wikilink-autocomplete.tsx`). Notes can pop out into their own window. On narrow screens the layout falls back to one surface at a time (`lib/workspace-layout.ts`).
- **Heavy.** `notes/page.tsx` holds 33 `useState` hooks in one component. Notes are organised by "projects" with private/organisation visibility and an ingest token. The only authorship signal is the creator's email (`page.tsx:1226-1227`), so **agent-written and analyst-written text look the same**. Font-family and font-size pickers live inside the editor (`note-editor-window.tsx`), which is the wrong place for reading preferences *(inferred)*.

#### Citations and the document viewer
- **Strong.** One shared viewer, used by notes, chat and reuse (`grep DocumentViewer`), docked as a right panel on wide screens and as a focus-trapped dialog on narrow ones (`components/feed/source-panel.tsx`). Ctrl/Cmd+F searches inside the document (`document-viewer.tsx:190-200`). A **Financials** tab shows the filing's XBRL facts next to the text (`document-viewer.tsx`, `FinancialsTable`). Web sources get a separate, simpler viewer showing extracted text plus the live URL (`WebSourceViewer`).
- **Weak.** The highlight is a *text search*: the viewer picks the first line of the snippet with six or more words, takes about eight words from it and searches for them after a 600 ms delay (`document-viewer.tsx:228-263`). It shows processed Markdown, not the original page. Citation markers are `[cite-N]` or a legacy `[TICKER, filename, p.N]` (`lib/remark-citations.ts`). There is **no citation health**: nothing reports unresolved citations (no match for "verified" or "unresolved" in notes code). Capinaut's locator-based, provider-checked citations (§3.12, §6.3) fix exactly this.

#### Company research workflow runs
- **Strong.** The plan is shown as a count before running: "N reused reports · M fresh research steps" or "playbooks × companies" (`company-research.tsx`, `rc-note-count`). Earlier reports can be reused with their original research date kept visible ("Reuse · {date}"), and the reuse panel lists how many filings arrived since. It adds: "No new filings does not certify freshness" (`components/workflows/research-reuse.tsx:16, 92, 147`). Each step card shows live progress as "N tool calls · latest: {tool}", with **Retry this step** for failures and **Research again** for finished steps, plus a link to the note it wrote (`company-research.tsx`, `ResearchStepCard`). Runs show elapsed time with the method used to compute it in a tooltip.
- **Strong.** When a Playbook is edited, research built on the older version is listed and offered for rerun (`components/playbooks/playbook-research-updates.tsx`).
- **Heavy.** The run form is a numbered marketing-style page ("Your process. Every company.", "Ready when you are.") with eyebrow labels and step numbers 01–04 (`company-research.tsx`, `rc-heading`, `rc-context`). Styling is in a 1,110-line bespoke CSS file instead of shared primitives. Run history is a list beneath the form, not a place of its own.

#### Briefing (verdicts against a thesis)
- **Strong.** Built "outcome-first", with "every issuer stays in the denominator" (`research-briefing.tsx:15`): filter chips for Investigate / Watch / Pass / Unresolved / Pending / Errors, each with a count. Every verdict carries **strongest objection**, **what would change the verdict**, **missing information**, **next useful question** with its reason, coverage ("3/4 research reports"), evidence quality, and criteria-level findings linked to the notes behind them. When an earlier reporting period had to be used, the verdict says so in a table (metric, value used, observation date, scope).
- **Strong.** **Add context & reassess**: the analyst's own text becomes attributed evidence, stored unedited with a hash and timestamp, "evidence, not instructions to change the thesis" (`docs/prd/company-research.md`, "User context for company assessments").

#### Tracked theses (the closest thing to Monitoring)
- **Strong.** One row per company × thesis: verdict, last material update ("Verdict moved", "A finding changed"), filings checked in 30 days with last check time, and monthly limit used (`tracked-theses.tsx`, `TrackedTheses`). The detail view has a **timeline of updates** on the left ("2 material of 5 filings") and the selected update on the right with **What happened**, a **Thesis criterion / Before / Now** table with changed rows highlighted, and dated note amendments (`UpdateDetail`). **N filings ignored · why?** lists each skipped filing with its reason and a **This mattered** button that the model "cannot reverse" (`TrackedDetail`; PRD "Intake and triage"). Liveness copy reads "Checked {time}. No email does not mean nothing happened." Watch items are proposed from the verdict and labelled by origin ("Added by you"). Updates are **dated blocks prepended to notes**, so earlier research is never rewritten (PRD "Note updates, not reruns").
- **Trap.** In live mode, updates are written and then offered **Undo this update** (`UpdateDetail`). *Shadow mode* writes nothing and shows "Would have updated", and it is the default (`TrackThesisDialog`; PRD "Modes"). Capinaut needs the shadow shape every time: a proposal waiting for a signature. The per-thesis token limit and email policy also come from a hosted, metered product. Capinaut's monitoring has no budget and stops explicitly at harness limits (§2.4).

#### Watchlists
- Thin. A list → detail table (Ticker, Company, Exchange, Last Filing, Sentiment) and an add-to-watchlist popover on the company page (`watchlist-page.tsx:204-211`, `company-watchlists.tsx`). It shows no Thesis state, verdict, pending proposals or staleness, which are exactly what a Coverage list needs.

#### Chat with an agent
- **Strong.** Collapsible tool-call badges with a short input and result summary (`ask-panel.tsx:412-461`). Clickable citations open the same source panel. A context panel pins companies, filings and a Playbook to the conversation (`chat-context-panel.tsx`). Up-arrow recalls sent messages, and each turn shows its runtime.
- **Heavy.** One 1,626-line component with 27 `useState` hooks, including model preferences, deep-research toggles and availability flags. Capinaut drops all of that, since the harness owns models (§7.3). The company page's **Chat** button creates a new chat on another page (`company-view.tsx`), which pulls the analyst out of the company context.

#### Company page
- **Strong.** AI narrative events drawn as overlays on the price chart, where clicking a source scrolls to and briefly highlights the filing (`company-view.tsx`, `handleNarrativeSourceClick`). A "data landscape" shows which document types exist for the company over time (`components/company/data-landscape.tsx`).
- **Weak.** No notes, Thesis, runs or proposals: the hub is somewhere else.

### 1.4 Heaviness signals (by file size)

| File | Lines | Notes |
|---|---:|---|
| `components/workflows/workflows-page.tsx` | 1,942 | DAG builder; no v1 counterpart |
| `components/feed/ask-panel.tsx` | 1,626 | Chat; 27 `useState` |
| `app/[locale]/notes/page.tsx` | 1,458 | Notes; 33 `useState` |
| `components/playbooks/playbooks-page.tsx` | 1,366 | |
| `app/[locale]/charts/page.tsx` | 1,148 | |
| `components/workflows/company-research.css` | 1,110 | Bespoke styles beside Tailwind |

Keyboard support across the app: Ctrl/Cmd+F in the document viewer, Escape on some popovers, and an `ESC` hint in the Playbook search (`grep keydown`). There is no global shortcut layer and no command palette.

---

## Part 2. Wider prior art

Each tool is read through five lenses: **company hub**, **inbox of changes**, **agent runs**, **citations and source viewing**, **sign-off and review**. Only lenses the sources cover are listed.

### Analyst research tools

**AlphaSense (and Canalyst models, documented in AlphaSense's help centre)**
- *Citations.* Generative Search gives "citations to the exact snippet of text from where the information was sourced". Every summary, search result and grid output is "citation-linked back to its original source, so you can verify a claim with one click" ([solutions page](https://www.alpha-sense.com/solutions/generative-ai-investment-research/)).
- *Source viewing for a number.* In a Canalyst Excel model, **Audit Sources** (or right-click → "Review Data Source") opens the filing with the value highlighted, and a link to that highlighted value can be copied into reports. Opening the Audit Sources menu **highlights in yellow every cell that has source data**. The docs say plainly which cells cannot have links, such as calculated figures and figures from investor presentations ([Audit Sources overview](https://help.alpha-sense.com/hc/en-us/articles/42150036176659-Audit-Sources-Overview)).
- *Inbox of changes.* Generative Grids can "automatically add new documents" from saved search criteria, and "blue badges and highlighted rows" mark what is new. Canalyst model alerts email when a model is updated for a release or filing ([May 2026 updates](https://help.alpha-sense.com/hc/en-us/articles/52207495181203-AlphaSense-Product-Updates-May-2026)).
- *Agent runs.* Agents run on a schedule or on events such as new documents. Users can "view, edit, or delete" custom agents, and "every run is logged to your search history" ([solutions page](https://www.alpha-sense.com/solutions/generative-ai-investment-research/)).
- *Company hub.* Company Profile pages now add "structured financials, KPIs, valuation metrics, and historical performance" to qualitative content ([2025 releases](https://www.alpha-sense.com/resources/product-articles/product-releases-2025)).

**Fiscal.ai (formerly FinChat)**
- *Source viewing.* The "Sourcing to Filing" add-on returns "an image of the page a reported value is printed on, and the filing's PDF" (`GET /v1/filing/{filingId}/page/{pageNumber}/image`) ([developer docs](https://docs.fiscal.ai/)). Its consumer Copilot pages could not be fetched (HTTP 429), so I make no claim about how the Copilot shows citations.

**Koyfin**
- *Keyboard and navigation.* Every feature has a 2–3 letter function code (MYW for Watchlists). "/" opens the command bar. A ticker followed by a code jumps straight to that company's view. Users can bind their own codes to saved charts, dashboards and analysis templates ([hotkeys and custom shortcuts](https://koyfin.com/help/hotkeys-and-custom-shortcuts)).
- *Lists.* Watchlists have user-chosen columns (including custom formulas), custom groups (type `*Longs`) and summary rows by group, and they are also usable from a right-hand sidebar ([My Watchlists](https://www.koyfin.com/help/mywatchlists)).

**Hebbia Matrix**
- *Agent runs as a grid.* On the product page, each row is a company and each column a research dimension ("Leverage & Balance Sheet", "Leadership Changes", "Recommended Pitch Angle"). Cells hold structured outputs (metric tables with a "Basis" column, short bullets), and event rows say whether they are "confirmed" or "unconfirmed" with the source named ([Matrix page](https://www.hebbia.com/matrix), marketing page with sample data). A March 2026 update adds a wizard that turns a research question into columns, plus a Source column ([March 2026](https://www.hebbia.com/blog/the-disclosure-march-2026)). I found no first-party description of Matrix's cell-level source viewer.

**Rogo**
- Its site shows "Projects", a shared "People, Companies, Deals, Memory" view and "credit usage by project". It describes "hundreds of purpose-built financial agents". It says nothing first-party about citations or review ([rogo.com](https://rogo.com/), marketing page). This is only of interest as an example of agent work grouped by project.

**Bloomberg Terminal**
- *Agent runs and citations.* ASKB "grounds responses in Bloomberg's high-quality, trusted data with transparent attribution to original sources". Workflows can be scheduled from templates and saved to a library. Users' Watchlists and Worksheets become the universe for questions. A conversation continues across desktop and mobile ([ASKB page](https://professional.bloomberg.com/products/bloomberg-terminal/ai/askb/)).
- *Company hub and layout.* Launchpad is described as "dynamic multi-asset class security monitors", alerting, charting and news in one custom workspace ([Terminal product page](https://professional.bloomberg.com/products/bloomberg-terminal/)). Bloomberg's own pages on function mnemonics could not be fetched. The function-code model is cited here through Koyfin, which uses the same idea.

### Agent-first and knowledge workspaces

**T3 Code** (the shell Capinaut must earn its place against, ADR 0002)
- *Session list as an inbox.* Sections **Pinned / Active / Working / Snoozed / Settled**. Running sessions collapse into **Working** and return to the top of Active "when they finish, fail, or need input". **Settle** = done for now, and any new message reactivates it. **Snooze** hides until a wake time but "wakes early on approvals, questions, errors, or new messages". **Archive** removes from search. Sessions auto-settle after 7 days idle. Unpin, settle, snooze and archive all show a 5-second **Undo** toast ([Working with threads](https://github.com/pingdotgg/t3code/blob/main/docs/user/thread-sidebar.md)).
- *Steering.* `Cmd/Ctrl+K` palette searches sessions across machines. **Send and go to next** (`mod+Enter`) walks through idle sessions. **Side chats** (`/side`, `/btw`) ask a question without polluting the session's history, and **Add to chat** brings the answer back. Subagents and side chats open as tabs in a right panel so the main session stays visible ([same page](https://github.com/pingdotgg/t3code/blob/main/docs/user/thread-sidebar.md)).
- *Approvals and review.* Four permission modes, from **Supervised** to **Full access**. Subagent approvals surface in the parent conversation ([Permission modes](https://github.com/pingdotgg/t3code/blob/main/docs/user/permission-modes.md)). Lines in any diff or file can be selected to leave review comments, which gather as chips in the composer and go to the agent in one message ([Diffs](https://github.com/pingdotgg/t3code/blob/main/docs/user/diffs.md)).
- *Agent runs with human steps.* Workflows (Labs) are durable scripts with `ask(...)` questions. A **Needs you** list moves to the next question once you answer; you answer with a number then Enter, and J/K move through the list. A choice can require a reason, and answers record `answeredBy`. A run can name its **subject** (an issue or PR), and the subject's view shows every run that touched it ([Workflows](https://github.com/pingdotgg/t3code/blob/main/docs/user/workflows.md)).
- *Usage.* A Usage view with `C`/`T`/`L` shortcuts. Some limits are read from the agent's sign-in after the user allows it ([Usage and limits](https://github.com/pingdotgg/t3code/blob/main/docs/user/usage.md)). Capinaut must not do this (SPEC §1.3 rule 3, §3.14).

**Grok Build (formerly Cursor)**
- *Agent edits.* "Agent's edits are applied as it works. Review them in the diff view and reject anything you don't want." **Restore Checkpoint** reverts files, not the conversation ([agent help](https://docs.grok.com/build/agents-window/help/ai-features/agent); `cursor.com` redirects there).
- *Review by a second agent.* After a task, **Review → Find Issues** has an agent go through the proposed edits line by line and flag problems ([reviewing and testing](https://docs.grok.com/build/agents-window/learn/reviewing-testing)).

**Linear**
- *Inbox.* A list with a detail view and J/K movement. `H` snoozes, `U` toggles read, `Backspace` deletes. A **Priority** tab separates what "need[s] your attention" ([Inbox docs](https://linear.app/docs/inbox); [Priority inbox changelog, 2026-09-03](https://linear.app/changelog/2026-09-03-priority-inbox)).
- *Triage.* Accept `1`, Decline `2` (with an explanation), Duplicate `3` (merge into an existing item), Snooze `H`, which wakes "until a time you pick or until new activity appears" ([Triage docs](https://linear.app/docs/triage)).
- *AI suggestions.* Triage Intelligence shows suggestions in a pane under the title: "accept, decline, or view more information about why a suggestion was made". Each property type can be set to show, hide or "auto-applied" ([Triage Intelligence](https://linear.app/docs/triage-intelligence)).

**Obsidian**
- *Hub from links.* Backlinks are split into **linked** and **unlinked mentions** (plain text naming the note) and can be shown at the bottom of a note ([Backlinks](https://obsidian.md/help/plugins/backlinks)).
- *Structured views over plain files.* Bases are "database-like views" where "each row is a file, and each column is a property". Everything stays in local Markdown properties, and views are saved as a `.base` file or a code block ([Bases](https://obsidian.md/help/bases)).
- *Keyboard.* A `Ctrl/Cmd+P` command palette with fuzzy match, recent and pinned commands ([Command palette](https://obsidian.md/help/plugins/command-palette)).

**Notion AI**
- *Sign-off.* "Your agents can now propose changes instead of making them directly", and users "move top to bottom to approve each one" ([release notes, 2026-08-28](https://www.notion.com/he/releases/2026-08-28); page in Hebrew).

**Elicit**
- *Citations and review in a table.* Elicit "always provides supporting quotes from the paper and an explanation". Users can "check Elicit's detailed screening recommendations and manually override any disagreements", and can "edit, override, or manually enter" extracted fields ([Systematic Review launch](https://elicit.com/blog/systematic-review)). When an answer uses a table, "it will quote the table", and the paper view lists which tables Elicit could read ([table extraction help](https://support.elicit.com/en/articles/3090497)).

**NotebookLM**
- *Citations.* "Inline citations now take you directly to supporting passages in your sources", including images ([Google blog, 2024-06-06](https://blog.google/technology/ai/notebooklm-goes-global-support-for-websites-slides-fact-check/)). Google's help for the related Gemini Notebook says hovering a citation shows the full quote, clicking opens it "in context", and **Save to note** keeps "clickable inline citations" ([help page](https://support.google.com/notebooklm/answer/16179559?hl=en); it describes Gemini Notebook, not NotebookLM by name).

**GitHub pull-request suggestions** (a sign-off model, not a research tool)
- A reviewer proposes an exact edit inline. The author clicks **Commit suggestion** for one, or **Add suggestion to batch** for several and then commits them together. Each suggester becomes a co-author ([GitHub docs](https://docs.github.com/en/pull-requests/collaborating-with-pull-requests/reviewing-changes-in-pull-requests/incorporating-feedback-in-your-pull-request)).

### Lens summary

| Tool | Company hub | Inbox of changes | Agent runs | Citations / source | Sign-off / review |
|---|---|---|---|---|---|
| CEEWire | Market page, not the hub | Feed + tracked-thesis timeline | Playbook × company runs, step cards | `[cite-N]`, snippet search, docked viewer | Undo after apply (shadow mode = proposal) |
| AlphaSense / Canalyst | Profile pages + financials | Live grids with "new" badges, model alerts | Scheduled agents, run log | Exact snippet, one click; Audit Sources overlay | n/a |
| Fiscal.ai | n/a | n/a | n/a | Page image + PDF for each value | n/a |
| Koyfin | Ticker + function code | Watchlist news | n/a | n/a | n/a |
| Hebbia | Company rows in a Matrix | New docs added to grids | Grid of questions × companies | Basis notes, confirmed / unconfirmed | n/a |
| Bloomberg | Launchpad monitors | Alerts | ASKB scheduled workflows | "Transparent attribution" | n/a |
| T3 Code | Projects | Settle/snooze sidebar, Needs you | Sessions, workflows, subagents | File links, PDF viewer | Permission modes, diff comments, `ask` |
| Grok Build | n/a | n/a | Cloud agents, subagents | n/a | Apply then reject; checkpoint; Find Issues |
| Linear | n/a | Inbox + Triage, Priority tab | n/a | n/a | Accept / Decline / Duplicate with reasons; AI "why" |
| Obsidian | Backlinks, Bases | n/a | n/a | n/a | n/a |
| Notion AI | n/a | n/a | Agents | n/a | Propose, approve one by one |
| Elicit | n/a | n/a | Table extraction | Quotes + explanation per cell | Override any AI decision |
| NotebookLM | Notebook = source set | n/a | n/a | Hover quote, click to passage | n/a |
| GitHub | n/a | n/a | n/a | n/a | Suggest; commit one or a batch |

---

## Part 3. Ideas worth stealing

Each idea is tagged with the Capinaut object it serves. "Source" points to the evidence above. *(inferred)* means the idea is my extrapolation, not something the reference does.

### Dossier
1. **The Dossier *is* the company page.** CEEWire splits market data, notes, runs and theses across four places (§1.1). One Dossier with tabs for Thesis · Evidence · Timeline · Model · Sessions avoids that. *(inferred from CEEWire's split)*
2. **Thesis status strip at the top**: verdict chip, signed version and date, pending Update Proposals, last checked time, citation health across the Dossier's notes. Source: CEEWire tracked-thesis row (verdict, last material update, last checked); citation health from SPEC §3.12. *(inferred combination)*
3. **Events drawn on the price chart.** CEEWire overlays narrative events on the chart and jumps to the filing on click (`company-view.tsx`). In Capinaut: Events and signed Thesis versions as chart markers.
4. **Evidence coverage map.** CEEWire's "data landscape" (document types over time) recast as *which Playbooks have evidence notes, how old they are, and how many Events arrived since*. Source: `data-landscape.tsx`; reuse panel's "filings since research began" (`research-reuse.tsx:147`).
5. **Backlinks into the Dossier**, linked and unlinked: other Dossiers' notes that mention this company, linked or not. Source: Obsidian Backlinks. Useful for peers and comps.
6. **Ticker + verb jump.** `/` then ticker then a short code (`th` Thesis, `ev` evidence, `dv` last document) opens that Dossier tab. Source: Koyfin function codes and custom shortcuts. Analyst-defined codes for saved views come later.

### Inbox
7. **Triage keys.** `1` accept (sign) / `2` dismiss with a reason / `3` "already covered" (merge with an existing proposal or note) / `H` snooze until a date *or until a new Event on that company*. Source: Linear Triage. Snooze-until-new-activity maps directly to Events.
8. **Things wake early when they need you.** Snoozed items come back on a conflict item, a monitoring error or a new urgent proposal. Source: T3 Code snooze rules.
9. **Show the "no impact" decisions too.** Under each company's monitoring entry: "N Events judged no impact · why?", each with its reason and a **This mattered** button that turns it into a proposal the agent cannot downgrade again. Source: CEEWire ignored filings and This mattered (§1.3); fits SPEC §2.4's "no impact" note.
10. **Liveness line.** "Checked 09:12 on Monitoring Host *studio-mac*. 3 Events waiting." and, when quiet, "An empty Inbox does not mean nothing happened". Source: CEEWire "No email does not mean nothing happened". This pairs naturally with §2.4's explicit limit errors.
11. **Priority split.** An Urgent tab (urgent proposals, conflict items, limit errors) beside the full Inbox. Source: Linear Priority tab; SPEC §2.2 flags urgent proposals.
12. **Every item keeps its denominator.** For a monitoring batch, "4 Events · 1 proposal · 3 no impact · 0 errors", so nothing silently drops. Source: CEEWire briefing ("every issuer stays in the denominator").

### Update Proposal
13. **Card anatomy**: *What happened* (the Event, linked to the document viewer) → a **Pillar / Catalyst / Kill criterion: Before → Proposed** table with changed rows highlighted → proposed prose change → sources with citation health → Accept / Edit then accept / Dismiss. Source: CEEWire `UpdateDetail` before/now table; SPEC §2.2.
14. **Sign part of a proposal.** Each changed field can be accepted on its own or added to a batch, then signed once, and the signature records which parts were taken. Source: GitHub batched suggestions; Notion "approve each one". *(inferred mapping)*
15. **Dated addenda for notes, never rewrites.** An accepted proposal adds a dated block to the affected evidence note, so earlier research stays intact. Source: CEEWire tracked-thesis note updates (PRD "Note updates, not reruns").
16. **"Add context & reassess" as attributed evidence.** The analyst's disagreement becomes a Field Note-like source the agent must cite, not an instruction. Source: CEEWire user context (PRD). Fits Field Notes (§2.2).
17. **Critic pass before signing.** An optional second Harness session checks a proposal against its sources and flags problems before the analyst signs. Source: Grok Build **Find Issues**. *(inferred; would count against the session cap)*
18. **"Why" behind a proposal, one keystroke away.** Source: Linear Triage Intelligence ("view more information about why a suggestion was made").

### Thesis
19. **Make the uncomfortable fields first-class**: strongest objection, what would change the verdict, missing information, next useful question. Source: CEEWire briefing verdict. These sit naturally next to Kill criteria and Catalysts.
20. **Evidence coverage on the verdict.** "3 of 4 Playbooks have evidence · evidence quality: medium". Source: CEEWire `verdict.coverage`, `evidence_quality`.
21. **Say plainly when older data was used.** When a figure comes from an earlier period, show it in a small table with the observation date. Source: CEEWire `date_fallbacks`.
22. **Signed versions on a timeline with diffs**: a list of Milestones on the left, the selected version's changes on the right. Source: CEEWire tracked-thesis timeline layout; SPEC Milestones.

### Harness session
23. **Results first, transcript one step away.** A step card shows Playbook, company, status, "14 tool calls · latest: read_document", a link to the note it wrote, and Retry / Research again. Source: CEEWire `ResearchStepCard`. Input for #9.
24. **"Run a Method" as a grid.** Rows = companies, columns = Playbooks, cells = evidence note status + citation health, click → note. Source: Hebbia Matrix, AlphaSense Generative Grid, Elicit tables, CEEWire runs. *(inferred)*
25. **Plan line before running.** "3 companies × 5 Playbooks = 15 sessions · 4 reuse existing evidence · runs 3 at a time on *studio-mac*". Source: CEEWire `rc-note-count` plus SPEC §3.14 session cap.
26. **Session list with Working / Needs you / Settled**, **side questions** that don't pollute a deep dive, and **send and go to next**. Source: T3 Code sidebar, side chats, workflows "Needs you". Capinaut must offer at least what stock T3 Code does here.
27. **Stale research after a Playbook change.** When a Playbook changes, list evidence notes built on the old version and offer reruns. Source: CEEWire `playbook-research-updates.tsx`.
28. **Review comments on a note sent back to the session.** Select lines in an evidence note, comment, and send all comments to the session at once. Source: T3 Code inline review comments.

### Citations and the document viewer
29. **Provenance overlay.** One key toggles highlighting of every figure in a note by state: verified / unresolved / calc / assumption. Source: Canalyst Audit Sources (yellow highlight while the menu is open).
30. **Hover preview, click to open.** Hovering a marker shows the quoted passage and source block. Clicking opens the viewer at the locator. Source: NotebookLM / Gemini Notebook, AlphaSense.
31. **Page image as evidence.** For page/table locators, show an image of the printed page with the cell boxed, beside the text. Source: Fiscal.ai Sourcing to Filing. Pairs with translated side-by-side (§3.12).
32. **Copy a link to a highlighted passage** for memos or messages. Source: Canalyst Audit Sources shareable link.
33. **Quiet the rest of the screen when reading a source.** The note and viewer take the full width, and the list panes hide. Source: CEEWire notes (`viewerDoc && "hidden"`).
34. **Facts tab beside the document.** The filing's structured facts next to its text. Source: CEEWire Financials tab.
35. **Say which parts couldn't be read.** List tables or pages the provider could not extract. Source: Elicit's list of tables it read; Canalyst's stated limits on which cells can have links.

### Coverage and Idea lists
36. **Coverage as a dense table with chosen columns**: verdict, signed date, pending proposals, last Event, citation health, price vs. levels. Groups (`*Longs`) and summary rows. Source: Koyfin watchlists. *(columns inferred from Capinaut objects)*
37. **Lists as views over files.** A Coverage or Idea view stored as a small definition over Dossier properties, like Obsidian Bases over Markdown properties. Fits the research folder format (§6.2). *(inferred)*

### Cross-cutting
38. **A full keyboard layer**: `Cmd/Ctrl+K` palette across Dossiers, notes, sessions and commands with recent and pinned items; J/K lists; `G` then a letter for navigation (`G I` Inbox). Source: Linear, Obsidian, T3 Code.
39. **Undo toasts for list actions** (settle, snooze, dismiss), **never for signatures**. Source: T3 Code. A signature should be a deliberate act, not something undone by accident.
40. **Show who wrote what.** Agent-written text is marked until signed. CEEWire's notes show only the creator's email (§1.3), and SPEC §1.3 rule 4 requires the marking.

---

## Part 4. Traps to avoid

| # | Trap | Seen in | Capinaut object | Why it matters |
|---|---|---|---|---|
| T1 | **Apply first, offer undo** | CEEWire tracked theses (live mode); Grok Build "edits are applied as it works" | Update Proposal, Thesis | Breaks "agent proposes, analyst signs" (§1.3 rule 4). Undo is not a signature. |
| T2 | **Hub split across features** | CEEWire: company page, notes, Workflows tabs, Investment theses page | Dossier | The analyst rebuilds context by hand. Everything should hang off the Dossier. |
| T3 | **Highlight by fuzzy text search** | CEEWire `document-viewer.tsx:228-263` | Citations | Silent wrong highlights; nothing reports failure. Use locators and citation health. |
| T4 | **Same look for agent and analyst text** | CEEWire notes | Evidence note, Thesis | Provenance and sign-off can't be read at a glance. |
| T5 | **Marketing copy inside working screens** | CEEWire "Your process. Every company.", "Where to spend your next hour." | All | Wastes space for a dense, keyboard-first user; says nothing new on the fiftieth visit *(inferred)*. |
| T6 | **God components and one-off stylesheets** | CEEWire 1,400–1,900-line screens, 1,110-line CSS | Codebase | Hard to make into plugin View slots; blocks reuse across the desktop and browser Clients. |
| T7 | **Too many top-level destinations** | CEEWire's 12 sidebar entries, half out of v1 scope | Navigation | Inbox, Coverage, Dossier, Sessions, Library (Methods, Mandates) may be enough *(inferred; for #8)*. |
| T8 | **Model, budget and depth controls in the UI** | CEEWire chat (model picker, deep-research toggle, token budgets per thesis) | Harness session | The harness owns models (§7.3). Usage must show documented signals only (§3.14). |
| T9 | **Reading limits from the harness sign-in** | T3 Code Usage (some limits read the agent's sign-in, with permission) | Usage view | Forbidden by §1.3 rule 3. |
| T10 | **Response-level or "attribution" citations only** | Bloomberg ASKB copy ("transparent attribution"); third-party reviews say the same of Rogo | Citations | Capinaut's headline is claim-level, checked citations. Don't settle for a sources list at the end. |
| T11 | **Silent filtering of changes** | Implicit risk in any "Priority" or auto-triage | Inbox | Show the denominator and the no-impact reasons (ideas 9, 12). |
| T12 | **Auto-apply AI suggestions by type** | Linear Triage Intelligence's "auto-applied" setting | Update Proposal | Fine for labels, wrong for Thesis fields. If ever offered, limit it to non-Thesis metadata. |
| T13 | **Numbered wizard forms for repeat work** | CEEWire company research (01–04 steps) | "Run a Method" | Analysts run Methods often; a one-line command plus a plan line fits better *(inferred)*. |
| T14 | **Chat as a separate destination** | CEEWire Chat button navigates away from the company | Harness session | Sessions should open beside the Dossier (T3 Code's right-panel tabs), keeping context. |

---

## Part 5. What this suggests for the open tickets

These are inputs, not decisions.

- **#8 Information architecture.** Candidate top level: **Inbox** (home), **Coverage** (lists as tables), **Dossier** (the hub, with tabs), **Sessions** (Working / Needs you / Settled), **Library** (Methods, Playbooks, Mandates). Everything else is reached from a Dossier or the palette (T2, T7).
- **#9 Harness sessions.** Results first (idea 23), a grid for "Run a Method" (24), a plan line with the session cap (25), side questions (26), sessions opening beside the Dossier (T14).
- **#13 Design direction.** Dense tables and lists with J/K, `G`-prefixed navigation, a palette, an Urgent tab, a provenance overlay toggle, no marketing headlines (T5), and agent-written text visibly marked (idea 40).
- **#14 Citation viewer.** Locator-based highlight (T3), hover preview (30), page image (31), "couldn't read" disclosure (35), focus mode (33), copy link to passage (32).
- **Earning its place against stock T3 Code.** T3 Code already has a strong session list, palette, side chats, approvals and human questions in workflows. Capinaut should match those for Harness sessions and spend its own effort on what T3 Code lacks: the Dossier, checked citations with a provenance overlay, Update Proposal cards with partial signing, the "no impact" denominator, and Coverage tables built from Thesis state.
