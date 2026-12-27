# Harness sessions

- **Where sessions appear:** decided in [Information architecture and v1 screen inventory](https://github.com/capinaut/workspace/issues/8).
- **How they look and are steered:** decided in [How Harness sessions appear and are steered](https://github.com/capinaut/workspace/issues/9).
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
  - Writes inside that company's Dossier run. Writes elsewhere in the research folder and to analyst-only files (`thesis.md`, `decisions/`, `history/`, `field-notes/`) are refused.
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

## Side questions and Trial runs

- **Side question:** a short Harness session about what the analyst is looking at. It writes nothing to the Dossier, and its answer can be added as context to another session.
  - **Its policy is an allow-list** (chosen while building #89): the Data Provider tools, reading files with Read, Grep and Glob (private Field Notes and the Host's own files refused as above), subagents, and the harness's own plan and tool loading. Everything else is refused without asking: every file write, the gateway's calc tools (they write calc files), the shell (its writes can't be told from its text) and the web.
  - **It can't be asked about a private Field Note,** since the selection would reach the agent.
- **Trial run:** a draft Playbook or Method run on a chosen company.
  - It writes nothing to the Dossier, and its output shows next to the current evidence note.
  - A minimal Trial run is in v1: started from the Library and judged by the analyst. The Playbook's Library page lists past Trial runs.
  - Comparing Playbook versions properly is its own future effort: [Playbook evaluation: compare Playbook versions](https://github.com/capinaut/workspace/issues/17).
