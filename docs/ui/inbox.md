# Inbox

- **Placement and contents:** decided in [Information architecture and v1 screen inventory](https://github.com/capinaut/workspace/issues/8).
- **The card and signing:** decided in [Update Proposal card and signing in the Inbox](https://github.com/capinaut/workspace/issues/15).
- **Prototype:** [`prototype/proposal-card`](https://github.com/capinaut/workspace/tree/prototype/proposal-card/prototypes/proposal-card), variant A.

Arrives in slice 4 (monitoring and the Inbox).

## The list

- **Only items that need action:** Update Proposals, conflict items and monitoring errors.
- **"No impact" results stay out of the list.** The status line counts them, with a *show* link, and each is recorded on its Dossier's Timeline. An empty Inbox doesn't mean nothing happened, and the status line says so.
- **Urgent items sit at the top** with a red `!`.
- **Questions from running Harness sessions don't come here.** They go to **Needs you** in the sidebar ([Harness sessions](sessions.md)).
- **Items open in a detail pane beside the list,** so triage happens in place. *Open Dossier* (`O`) is one step further.

## The Update Proposal card: a redline of the Thesis

![Update Proposal with one change left out](images/proposal.png)

From top to bottom:

1. **Header:** the company, the Event, "against Thesis vN (signed)", and who wrote it (the agent, and on which Monitoring Host).
2. **What happened:** the Event's passage, highlighted, with its citation status. **Open in viewer** (`V`) opens the [document viewer](notes-and-citations.md#the-document-viewer).
3. **Proposed changes to the Thesis:** the affected parts grouped as Verdict, Valuation, Pillars, Catalysts, Kill criteria and Prose.
   - Deletions are struck out and additions are highlighted.
   - Unchanged context is shown in grey (e.g. "Hold · unchanged").
   - A status change shows as old → new (Holding → Weakened).
   - Each change carries its citation and a one-line source.
4. **Why** and **Strongest objection.**
5. **Sources,** with citation health.
6. **Action bar:** **Sign**, **Edit**, **Dismiss** and **Open Dossier**, with key hints.

## Signing

- **Each change can be included or left out.** Every change starts included, and `1`–`9` toggle them.
- **One Sign makes one version.** **Sign** (`⌘↵`) turns the included changes into **one new Thesis version**. The button says what will happen: "Sign 3 of 4 changes → Thesis v8".
- **Left-out changes** are recorded on the Timeline with the proposal.
- **Edit then accept:** edit a proposed value inline (`E`); it's marked "edited by you" in purple. A larger prose edit opens the note editor in the pane.
- **An included change with a problem citation needs an explicit confirmation to sign,** as in [the Thesis](dossier.md#thesis). The action bar says why, and offers **Fix the citation** (the viewer, e.g. *Use p. 11*) or leaving that change out.
- **After signing,** the card shows "✓ Signed Thesis v8" until the analyst moves on (`J`), then leaves the Inbox.
- **There is no undo.** Revising a signed Thesis just makes a new version of it, from the Thesis tab.
- **Stale proposals:** the card always compares against the current signed version. If a field has been edited since the proposal was made, its change is marked "changed since this proposal" and starts left out. You overwrite a newer signature knowingly, never unknowingly.

## Dismiss

- **Dismiss** (`D`) applies to the whole proposal. To drop a single change, leave it out.
- **A reason is required:**
  - No impact on the Thesis
  - Already in the Thesis
  - I read the source differently
  - Wrong company or document

  An optional note can be added. The reason goes on the Timeline and into the agent's next monitoring run.

## Urgent proposals

![Urgent proposal](images/proposal-urgent.png)

- **The rule in v1 is fixed:** a proposal is urgent when it meets a **Kill criterion** or changes the **verdict**.
- **Urgent items** go to the top of the list with a red `!`, and the card carries a banner: by the analyst's own rule, the Thesis is wrong as written.
- **After signing,** the card offers **Log a Decision** (`L`), which stays a separate step.
- Push notifications to the phone come after v1.

## Conflict items

![Conflict item](images/conflict.png)

- **When it happens:** the same structured field changed in two ways, for example on two devices before they synced, or from a queued phone action that went stale. Both values are kept and nothing is resolved silently.
- **The card** shows both values side by side, each with its device, time and origin (e.g. "accepted offline from proposal X").
- **The choices are Keep 1 (`1`), Keep 2 (`2`) and Enter another value.** On a signed Thesis, choosing a value counts as signing.
- **The Thesis shows ⚠ on that field** until the conflict is resolved.

## Monitoring errors

![Monitoring error](images/monitoring-error.png)

- **The card shows:**
  - the harness and Host;
  - the vendor's own error text and the reset time;
  - which Events are waiting (none are skipped);
  - that the queue is paused.
- **The actions are:** **Resume at <time>**, **Run now on another harness**, **Open the session**. Nothing resumes by itself ([Harness sessions](sessions.md#limits)).
