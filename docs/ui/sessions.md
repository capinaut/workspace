# Harness sessions

- **Where sessions appear:** decided in [Information architecture and v1 screen inventory](https://github.com/capinaut/workspace/issues/8).
- **How they look and are steered:** decided in [How Harness sessions appear and are steered](https://github.com/capinaut/workspace/issues/9).
- **Draft a Thesis and Propose a Decision:** decided in [Sessions that aren't a Method](https://github.com/capinaut/workspace/issues/123).
- **Host states in the picker:** decided in [What differs between the browser Client and the desktop window, screen by screen](https://github.com/capinaut/workspace/issues/25).
- **Prototype:** [`prototype/session-wireframe`](https://github.com/capinaut/workspace/tree/prototype/session-wireframe/prototypes/session-wireframe).

**Where they show:** the Sessions place, the Dossier's Sessions tab, the sidebar's live list, and the side panel.

## One session per deep dive

![Results tab](images/session-results.png)

- **One Harness session runs one Method on one company,** running its Playbooks in order. The harness may spawn a subagent per Playbook.
- **Run a Method on a list** gives one session per company, queued under the per-Host cap.
- **Deep dives open on Results.** **Transcript** is one tab away. Free conversations open on Transcript.
  - **Results** shows each Playbook's evidence note with citation health. Several rows can be "writing" at once.
  - It also shows what's been collected so far: notes, calcs, open questions and contradictions.
  - **Draft a Thesis** appears once the Method completes.
- **Needs you** (the harness's questions about the research) shows at the top of Results and as a badge in the sidebar's live list. It never goes to the Inbox.

## Steering

- **Steering in v1 is Answer, Message and Stop.** A message is handled after the current step. There is no pause, edit or rewind; rewinding comes after v1 in [Pause, rewind or fork a research run](https://github.com/capinaut/workspace/issues/20).
- **Permissions by default** (changed while building slice 1: the analyst wants to be asked about the research, not about tools):
  - Tool calls run without asking: Data Provider tools, reading files, the web and the shell.
  - Writes inside that company's Dossier run. Writes elsewhere in the research folder and to analyst-only files (`thesis.md`, `thesis-<mandate-slug>.md`, `drafts/`, `decisions/`, `history/`, `field-notes/`) are refused, and a change that gets to one through the shell is undone. A Thesis draft or a Decision proposal writes less ([below](#draft-a-thesis-and-propose-a-decision)).
  - **Private Field Notes are refused** by name, and so is a search of a folder that holds one, with a message naming the folders to search instead. While there is one, so is a shell command whose reads can't be told from its text. The check isn't a sandbox: [what it doesn't cover](slice-2.md#chosen-while-building-slice-2).
  - Needs you holds the harness's questions about the research.

## Method grid

![Method grid](images/session-grid.png)

- **Run a Method on a list** opens a grid of companies × Playbooks.
- **Cells** show note status and citation health, and a click opens the note. **A row** opens that company's session.
- **A banner** shows free slots, the queue and the harness limit.

## Starting a session

![Runs-on picker](images/session-picker.png)

The new-session dialog has three parts:
- **What:** a Method, a Playbook or a question, filled in from context.
- **Harness:** defaults to the last one used, and shows only the vendor's documented usage signals.
- **Runs on:**
  - **Default:** this device when it's a Host, otherwise the Monitoring Host.
  - **Each Host's harness state:** ready, not signed in, or limit reached until a given time.
  - **Slots:** each Host shows its free slots. A full Host says the session would queue, and offline Hosts are greyed.
  - **A Host that isn't ready can't be picked.** It says "sign in on <Host> itself", because Capinaut never touches harness logins.

## Limits

- **The cap counts Harness sessions only,** by default 3 per Host. Subagents don't count.
- **When a harness limit is hit,** the session stops with an explicit error ("limit reached, resets 14:00") and the queue pauses.
  - The analyst decides: **Resume at <reset time>**, resume later, drop single companies, or cancel the rest.
  - Nothing resumes by itself, and nothing queued is lost.
- **Rerunning an interrupted deep dive** starts a fresh session that runs only the unfinished Playbooks and reuses the finished evidence notes.
- **Sessions on another Host** are readable everywhere. Replying works while that Host is reachable; when it's offline, the session is read-only with a banner. Moving a session to another Host comes after v1: [Move a Harness session to another Host](https://github.com/capinaut/workspace/issues/19).

## Draft a Thesis and Propose a Decision

Two kinds of Harness session end in a proposal the analyst signs ([Dossier and Thesis](dossier.md#thesis)). They arrive in slice 3.

- **Where they start:**
  - **Draft a Thesis** is on the empty Thesis tab and on a finished deep dive's Results. On a signed Thesis it reads **Revise with the agent**.
  - **Propose a Decision** is in the Log a Decision form. The analyst picks the action and may add size and levels. The agent tests them against the Thesis and writes the rationale; it never invents a size.
  - **Run a Method** (`R`) stays for Methods only.
- **The Draft a Thesis dialog** shows the Mandate, the evidence notes the agent will read with their dates, and an optional box for instructions.
  - Without evidence notes the button is disabled and says to run a Method first. Writing from blank stays possible.
  - When there is a draft, the analyst chooses **Start from the evidence** (the default) or **Build on my draft**. The agent reads the draft only in the second case, so its view stays independent unless asked otherwise.
  - It warns when a deep dive is running on the company, since the notes may still change.
- **What they may do:** Data Provider tools, the web and the shell run without asking, as in a deep dive. They write only `proposals/` and `calcs/`, and their own scratch files. Evidence notes, drafts and signed files are refused, and a change that gets there through the shell is undone.
- **They finish before asking.** The agent doesn't stop under Needs you. Each question in the proposal says what the agent assumed and whether another answer could change the verdict. **Redraft with my answers** continues the same session.
- **Where a redraft goes,** whether from answers or a message to the session:
  - It replaces the proposal when the analyst hasn't edited, and the earlier one stays in version history. Answers alone don't count as edits.
  - Once the analyst has edited, it arrives as a new proposal with **Compare**, **Replace my draft** or **Dismiss**. The answers are kept whichever is picked.
- **Signed in the meantime:** a proposal drafted against v1 stays usable after v2 is signed. It's marked "drafted against v1, you've since signed v2", and **Compare** shows it against v2.
- **At the same time:** the draft stays editable while a session runs, and the tab shows "The agent is drafting…" with a link. There is one drafting session per company and Mandate. Two Mandates can be drafted at once, within the Host's cap.
- **Checked before it's shown:** when a required field is missing or the file can't be read, the agent gets one chance to fix it. After that the tab says what's wrong. A stopped session's unfinished file is never offered as a proposal.
- **In the Sessions list** a row reads "Draft a Thesis · Quality compounders" or "Propose a Decision · Buy". A finished one opens its proposal, in the Thesis tab or the Decision form, with a link to the transcript. A running or stopped one opens on the transcript.
- **Capinaut supplies the instructions itself,** so they work without the Harness Pack installed.

## Side questions and Trial runs

- **Side question:** a short Harness session about what the analyst is looking at. It writes nothing to the Dossier, and its answer can be added as context to another session.
  - **Its policy is an allow-list** (chosen while building #89): the Data Provider tools, reading files with Read, Grep and Glob (private Field Notes and the Host's own files refused as above), subagents, and the harness's own plan and tool loading. Everything else is refused without asking: every file write, the gateway's calc tools (they write calc files), the shell (its writes can't be told from its text) and the web.
  - **It can't be asked about a private Field Note,** since the selection would reach the agent.
- **Trial run:** a draft Playbook or Method run on a chosen company.
  - It writes nothing to the Dossier, and its output shows next to the current evidence note.
  - A minimal Trial run is in v1: started from the Library and judged by the analyst. The Playbook's Library page lists past Trial runs.
  - Comparing Playbook versions properly is its own future effort: [Playbook evaluation: compare Playbook versions](https://github.com/capinaut/workspace/issues/17).
