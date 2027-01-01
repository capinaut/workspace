# Capinaut glossary

Capinaut is an open-source, local-first workspace for fundamental research, driven by harnesses the user already pays for, plus an open protocol for financial Data Providers. This glossary fixes the words we use for its domain. How things are built lives in [SPEC.md](SPEC.md).

## The project

**Capinaut**:
The open-source project and its **Analyst Workspace**.
_Avoid_: CEEWire workspace, "the app"

**Analyst Workspace**:
The local-first environment where a fundamental analyst researches with an agent. It does no reasoning of its own: the thinking is done by a **Harness**.
_Avoid_: terminal, chat app

**Capinaut Data Provider Protocol**:
The open, versioned contract that any **Data Provider** implements so the **Analyst Workspace** and other agent clients can use it.
_Avoid_: CEEWire API, the contract (outside this glossary), data API

**Capinaut SEC**:
The free reference **Data Provider** for US SEC filings that ships with **Capinaut**.
_Avoid_: Capinaut EDGAR (its former name; "EDGAR" is an SEC trademark)

**The foundation**:
The non-profit that owns the Capinaut name, trademark, domain, accounts and signing keys. **CEEWire** is a separate company.

**CEEWire**:
A separate commercial company and one paid **Data Provider** (the "CEE & Turkey" bundle), built by the maintainers' company. Not part of the open project.

**Capinaut-compatible**:
Said of a **Data Provider** that passes the protocol's conformance suite.

## Harnesses and packaging

**Harness**:
A vendor's agent runtime that the user is subscribed to and signed in to, such as Claude Code, Codex, Antigravity or Grok Build.
_Avoid_: model, LLM, agent (for the runtime itself), provider (that word is for **Data Providers**)

**Grok Build**:
The current name of the harness formerly called Cursor.
_Avoid_: Cursor

**Harness session**:
One conversation or run of a **Harness**, started on one **Host**; its transcript is visible everywhere but it continues only on that Host.
_Avoid_: thread (in docs), chat

**Side question**:
A short **Harness session** about what the analyst is looking at, asked on the side; it writes nothing to the **Dossier**, and its answer can be added as context to another session.
_Avoid_: side chat, quick chat

**Trial run**:
Running a draft **Playbook** or **Method** on a chosen company to see what it produces; it writes nothing to the **Dossier**, and its output is shown next to the current **evidence note** for comparison.
_Avoid_: shadow mode, test run, dry run

**Harness Pack**:
What installs into a stock **Harness** used outside the workspace: skills, **Data Provider** connections and standing instructions.
_Avoid_: plugin pack, Claude plugin, Workspace Plugin

**Usage view**:
What the workspace shows about a user's harness limits and consumption, limited to signals the vendor documents; anything else is "unknown".

## Devices and network

**Host**:
A machine the user owns that runs the workspace engine, the harnesses and the **gateway**, holds the keys and stores a full copy of the data: a desktop or the user's own server.
_Avoid_: server (alone), node, backend

**Client**:
A screen onto a **Host**: the desktop UI, the iPhone app or a browser. A desktop is both a Host and a Client; a phone is only a Client.
_Avoid_: frontend, device (when the role matters)

**Host-only action**:
An action that can only be done on the **Host** itself (its window, its command line, or a browser on that machine), because it adds access or code to that Host or needs that machine; for example signing in to a harness, installing a plugin, adding provider keys or pairing a new device. Every other action works from any **Client**.
_Avoid_: desktop-only, admin action

**Network**:
All of one user's paired **Hosts** and **Clients**, sharing the same data and access.
_Avoid_: account, cluster, workspace (for the set of devices)

**Monitoring Host**:
The one **Host** in a **Network** that pulls **Events** and runs monitoring, scheduled tasks and plugin background work.
_Avoid_: primary, master, leader

**Pairing**:
Adding a device to a **Network** by QR code or typed code; any device can revoke another.

**Relay**:
A content-blind forwarder that connects devices of a **Network** when they can't reach each other directly; it can't read anything and stores nothing.
_Avoid_: cloud, sync server

**Conflict item**:
An **Inbox** entry asking the user to pick between two versions of a structured field on a **Thesis** or **Decision** that changed two ways at once.
_Avoid_: merge conflict, sync error

**Version history**:
The browsable, restorable record of every earlier version of an item, each change marked with who made it, when and from which device. It is the authority on who wrote what, changes made on disk outside Capinaut included.
_Avoid_: change record

**Sitting**:
The analyst's edits to one note from one device, until a 10-minute pause or leaving the note. It is one version in the note's **version history**, as is each Harness session that wrote the note and each change on disk.
_Avoid_: session (that is a Harness session), commit

**Milestone**:
A named point in an item's **version history**, such as a signed **Thesis** version.

## Research flow

**Stage**:
One step of the research flow: Discover, Deep dive, Thesis, Decision, Monitor, Revisit.

**Coverage**:
The companies an analyst actively follows; only their **Events** are collected, and only those with a live **Thesis** go through **Monitoring**. It belongs to the analyst's identity, not to a device.
_Avoid_: watchlist, portfolio

**Idea list**:
Candidate companies not yet covered, gathered from the idea inbox, saved screens and provider feeds.
_Avoid_: watchlist, screener

**Dossier**:
Everything about one company the analyst has researched, covered or not; the hub of the workspace. There is one per company, and adding the company to **Coverage** moves nothing.
_Avoid_: company page, project, folder

**Method**:
A reusable research procedure: an ordered set of **Playbooks**. Its length decides whether running it is a small or a full **deep dive**.
_Avoid_: workflow, template, playbook (for the whole procedure)

**Playbook**:
One step of a **Method**: a focused research task such as reviewing capital or valuation.
_Avoid_: prompt, skill

**Deep dive**:
Running a **Method** on one company to produce evidence notes. A small deep dive can be promoted to a full one without losing its evidence.
_Avoid_: report, research run

**Evidence note**:
A note in a **Dossier** written during a **deep dive**, with every figure cited. Its status is draft until the analyst marks it reviewed ("I checked this").
_Avoid_: report

**Analyst note**:
A note the analyst writes themselves: dated evidence about one or more companies, or about none, that the agent never changes. The agent may read and cite it, unless the analyst marks it "never send to the agent".
_Avoid_: memo, personal note, Field Note (that is an **Event**)

**Mandate**:
The investment lens a **Thesis** is judged against, such as "long-term quality value". An analyst may have several.
_Avoid_: investment thesis, strategy, style

**Thesis**:
The analyst's current view on one company judged against one **Mandate**: a verdict, valuation, **Pillars**, **Catalysts** and **Kill criteria**, plus prose and history. There is at most one live Thesis per **Dossier** and **Mandate**, and it is live only once the analyst signs it.
_Avoid_: investment thesis (that was a **Mandate**), opinion, rating, tracked thesis

**Thesis draft**:
The analyst's unsigned work on the next version of a **Thesis**, started from the agent's proposal or from blank. Only the analyst writes it, and it is not live until they **sign** it.
_Avoid_: proposal (that is the agent's), working copy

**Proposal**:
A **Thesis** or a **Decision** the agent wrote, waiting for the analyst. It stays as the agent wrote it: the analyst works on their own draft made from it, and nothing in it counts until they **sign**. A suggested change to a signed Thesis is an **Update Proposal**.
_Avoid_: draft (that is the analyst's), suggestion

**Primary Mandate**:
The first **Mandate** a **Dossier** lists; its **Thesis** is the Dossier's main one.
_Avoid_: default Mandate, main Mandate

**Verdict**:
The **Thesis**'s overall conclusion on the company under its **Mandate**.

**Pillar**:
One of the main reasons a **Thesis** holds.
_Avoid_: driver, argument

**Catalyst**:
An expected development that should move the company towards the **Thesis**'s valuation.

**Kill criterion**:
A condition that, if met, means the **Thesis** is wrong and should be dropped.
_Avoid_: stop-loss, red flag

**Strongest objection**:
The best argument against a **Thesis**'s **verdict** that could be right today. Unlike a **Kill criterion**, it is an argument, not a condition that can be tested.
_Avoid_: risk, bear case

**Sign / signature**:
The analyst's act of accepting a **Thesis** version, an **Update Proposal** or a **Decision**; nothing written by the agent or a plugin becomes the analyst's view without it.
_Avoid_: approve, save

**Model**:
The forecasts and valuation for a company, with every input sourced or marked as an assumption.
_Avoid_: spreadsheet, notebook (those are forms a Model takes)

**Assumption**:
A **Model** input that comes from the analyst's judgement rather than from a **source block** or **calc**.

**Decision**:
A logged action on a company (buy, add, hold, trim, sell, watch) with size, price or levels, and its reasons, linked to the signed **Thesis** version it acted on. It is never edited once signed; a mistake is corrected by a new Decision that replaces it.
_Avoid_: trade, order

**Position**:
A holding the analyst records by hand or by import. Capinaut never trades.
_Avoid_: trade, account

**Event**:
Anything new about a covered company, from a **Data Provider**, a **Field Note** or a plugin source. Every Event lands in its **Dossier**'s timeline.
_Avoid_: alert, notification, news item

**Price-level Event**:
An **Event** raised when a price crosses a level the analyst set; it is worked out on the user's own devices.

**Field Note**:
An **Event** the analyst enters from meetings, calls, channel checks or private conversations, typed or spoken. It stays on the user's devices and can be marked "never send to the agent".
_Avoid_: memo, journal entry

**Update Proposal**:
A suggested change to a **Thesis** (by the agent or a plugin) after an **Event**, with its sources, waiting for the analyst to accept, edit then accept, or dismiss. The analyst can leave out any of its changes; one signature turns the rest into one new **Thesis** version. It is *urgent* when it meets a **Kill criterion** or changes the **verdict**.
_Avoid_: suggestion, diff, alert

**Inbox**:
Where **Update Proposals**, monitoring errors and **conflict items** wait for the analyst. It opens first on every device.
_Avoid_: notifications, feed

**Monitoring**:
Turning every **Event** for a company with a live **Thesis** into an **Update Proposal** or a "no impact" note, with no pre-filter and no budget.

**Investment memo**:
An export of a signed **Thesis**, its **Pillars** and the cited notes, with footnotes kept.
_Avoid_: report, PDF report

**Agent proposes, analyst signs**:
The rule that anything the agent or a plugin writes is marked as theirs, and changes to a **Thesis** or **Decision** take effect only when the analyst signs.

## Evidence and provenance

**Provenance**:
The trace from every figure or claim back to a document location, a **calc** with recorded inputs, or the analyst's own judgement.

**Source block**:
The provenance record attached to every fact, passage and price from a **Data Provider**: which provider and document, where in it, the dates, the licence, and its **origin**.
_Avoid_: citation (that is the marker in a note), reference, footnote

**Origin**:
How a value came to be: *as filed*, *extracted*, *computed* (from named inputs) or *translated* (and by what or whom).

**Locator**:
The exact place in a document that a **source block** points to: page, table, cell or character range.

**Citation**:
A marker in a note that points to a **source block** or a **calc**.

**Citation syntax**:
The Markdown convention by which an inline marker on a figure links to a footnote holding its full **source block**.

**Citation health**:
How many of a note's or **Thesis**'s **citations** resolved against their providers, shown as "34 of 35 citations verified". It counts markers: each marker in the text is judged by its own figure, so a footnote cited three times counts three times, and one failing figure flags only its own marker. A **calc** counts when every input resolves and the note's figure matches its result; citations of the analyst's own notes are not counted, because they cite judgement, not a document.

**Document viewer**:
The view that opens a cited document or a **candidate source** at its **locator**, highlighted, with original and translation side by side when the **origin** is *translated*.
_Avoid_: PDF viewer, filing viewer

**Candidate source**:
A document passage that a search found for a claim in a note, which no one has checked supports it. It is never a **citation** until someone cites it.
_Avoid_: suggested source, search citation, match (alone)

**calc**:
A recorded calculation: a formula with named inputs, each pointing to a **source block** or another calc, evaluated by the workspace and re-run when an input changes.
_Avoid_: formula cell, computation (informal)

**Calculation ledger**:
The record of all **calcs** in one **Dossier**.
_Avoid_: calc trail (informal), audit log

**Chart block**:
A chart described inside a note whose data points cite **source blocks** or **calcs**, drawn by every **Client**.
_Avoid_: generative UI, widget

**Research folder**:
The plain-Markdown copy of a user's research on disk, one folder per **Dossier**, readable and editable by harnesses and other tools.
_Avoid_: vault, workspace folder

**Research folder format**:
The open, versioned layout of a **research folder**: the **Thesis** file, evidence notes, **Decisions**, **Field Notes**, the **Event** log and the **Model**.

## Data Providers

**Data Provider**:
A server that implements the **Capinaut Data Provider Protocol** for one or more **Regions**. A user connects any number of them; a subscription with a provider unlocks its Regions.
_Avoid_: data source, connector, vendor (for the server), provider (for a **Harness**)

**Region**:
A commercial coverage bundle of one or more exchanges sold by a **Data Provider**, such as "CEE & Turkey". Not a single exchange and not a country.
_Avoid_: market, country, exchange

**Issuer**:
The company behind securities; filings, financial facts and the **Dossier** belong to it.
_Avoid_: company (in protocol contexts), ticker

**Listing**:
One security on one exchange; prices belong to it. One **Issuer** can have several.
_Avoid_: ticker, instrument, stock

**Fact**:
One reported value (with unit, currency, scale and period) from a filing, carrying its **source block**.
_Avoid_: data point, metric

**Core tool**:
A protocol operation every **Data Provider** must offer.

**Capability**:
An optional group of protocol operations (prices, estimates, events, screening, standardised statements) that a **Data Provider** declares it supports.
_Avoid_: feature, add-on

**Entitlement**:
A user's right to a **Region** from a **Data Provider**; a request outside it is refused as not entitled.

**Event stream**:
A **Data Provider**'s ordered list of **Events** for one **Region**, read from a saved **position marker**.
_Avoid_: feed (in protocol contexts), queue

**Position marker**:
The saved point up to which a reader has consumed an ordered list such as an **Event stream**.
_Avoid_: cursor, offset

**Gateway**:
The single local **Data Provider** on each **Host** that stands in front of all of a user's providers, holds their keys and records every result.
_Avoid_: proxy, aggregator

**Privacy declaration**:
A **Data Provider**'s published statement of what it logs, how long it keeps it and how it uses it.

## Workspace Plugins

**Workspace Plugin**:
One package that extends the **Analyst Workspace** with content, **Data Providers** and/or code.
_Avoid_: extension, add-on, Harness Pack, Claude plugin

**Extension point**:
A defined place where plugin code plugs into the workspace, such as an Event source, Model backend, View, Renderer or Command.
_Avoid_: hook

**Model backend**:
An **extension point** that gives a **Model** its form, such as a notebook or a spreadsheet.

**Event source**:
An **extension point** that produces **Events**, such as forwarded email or RSS.

**Renderer**:
An **extension point** that draws a kind of block in notes, such as **chart blocks**.

**Host part**:
The part of a **Workspace Plugin** that runs on a **Host**.

**UI part**:
The part of a **Workspace Plugin** shown as its own web page inside a desktop or browser **Client**.

**Program plugin**:
A **Host part** written in any language and run as its own program.

**Declarative view**:
A plugin's description of what to show, from a fixed set of components, which each **Client** draws with its own code.
_Avoid_: widget, plugin UI

**Built-in plugin**:
A feature of **Capinaut** itself packaged as a **Workspace Plugin** and preinstalled.
_Avoid_: core feature

**Permission**:
Something a **Workspace Plugin** declares it needs (objects, web domains, folders, starting programs, starting agent jobs, offering tools to the agent) and the user approves at install.

**Community index**:
The open list of **Workspace Plugins**, each pinned to an exact version, from which users install.
_Avoid_: store, marketplace

**Listed**:
The **community index** level for a plugin version that passed the automatic checks but has not been read by a human.

**Reviewed**:
The **community index** level for a plugin version whose source a reviewer has read against its declared **permissions**.
