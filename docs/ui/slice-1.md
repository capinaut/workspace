# Slice 1 and the order after it

Decided in [First slice and build order](https://github.com/capinaut/workspace/issues/12). The contract it uses comes from [Client–Host contract for the first slice](https://github.com/capinaut/workspace/issues/10). The roadmap diagram is on [`prototype/build-order`](https://github.com/capinaut/workspace/tree/prototype/build-order/prototypes/build-order).

![Slices](images/slices.png)

## Slice 1: the headline

**The analyst opens a Dossier for a real company, runs one Method, watches the evidence notes arrive, and clicks a citation to land on the highlighted passage.**

**Done when** the analyst has used slice 1 for one real deep dive on a company they cover, and the checked citations made it worth more than the same deep dive in stock T3 Code plus the Harness Pack.

### Set-up

- **One Host:** the engine runs headless on the analyst's machine and serves the web UI to a browser on the same machine. The desktop app wraps the same UI in slice 6.
- **Listening and sign-in:** the Host listens on loopback only. The analyst opens the URL with its one-time token in the browser ([Client–Host contract](client-host.md)). That browser counts as on the Host, so no Host-only state appears in slice 1.
- **Automerge from day one** on that one Host, with no sync yet. Authorship and the contract rest on version history; sync is turned on in slice 6.
- **Claude Code only:** our own adapter spawns the user's `claude` CLI and uses only its existing sign-in. Codex comes in a later slice.
- **Data Providers:** CEEWire and Capinaut SEC, through the existing gateway.

### The path through it

1. **Open.** The app opens on **Sessions**, because the Inbox arrives in slice 4. With no sessions yet, it says how to start: find a company with ⌘K.
2. **Find a company.** ⌘K looks the company up through the gateway, then opens its Dossier or offers **Create Dossier**.
3. **The Dossier** shows the company name, ticker, exchange and citation counts, plus the price when the provider returns one.
   - Only the **Evidence** and **Sessions** tabs are shown.
   - **Pin** adds it to the sidebar.
4. **Run a Method** (`R`) opens the new-session dialog:
   - **What:** a Method, from the analyst's own Methods or the Harness Pack's.
   - **Harness:** Claude Code.
   - **Runs on:** this Host, showing its harness state ([Harness sessions](sessions.md#starting-a-session)).
5. **The session opens on Results.**
   - Each Playbook's evidence note appears as it's written, with citation health.
   - **Needs you** cards ask questions and approvals, and show as a badge in the sidebar.
   - The analyst can **Answer**, **Message** or **Stop**. **Transcript** is one tab away.
   - Limit stops and resuming work as in [Harness sessions](sessions.md#limits).
6. **Read an evidence note** in the reading view ([Notes, citations and the document viewer](notes-and-citations.md#reading-a-note)):
   - margin marks, which are all the agent's in slice 1;
   - the meta line with citation health;
   - numbered marks, grey, amber `?` or red `✗`;
   - the health strip with **Review flagged** when something is flagged.
7. **Open a citation** (a click or `C`). The document viewer opens beside the note with the passage highlighted ([The document viewer](notes-and-citations.md#the-document-viewer)):
   - the draggable divider, and the document page when the note gets too narrow;
   - ‹ n of N › with `J`/`K`, and `Esc` back;
   - a URL per citation;
   - **Provider page ↗**;
   - calcs shown as a formula with their inputs.

   The viewer shows the **provider's returned text**; rendering the original PDF or HTML comes later. When a provider returns a translation, original and translation show side by side.
8. **A flagged citation** shows its state and, for "not at this locator", the suggested place. The fix actions (Use this spot, Pick another source) edit the note, so they arrive in slice 2.

### The look in slice 1

- **The design direction applies in full** ([Design direction](design-direction.md)): the compact shell, the serif reading view, and light and dark themes following the OS.
- **Key hints show by default.**
- **Disconnected:** the Client shows a banner. Slice 1 has no editing to pause.

### Contract operations in slice 1

| Kind | Operations |
| --- | --- |
| Subscriptions | the sidebar; a Dossier; a note (text, authorship ranges, citation health); a session (Results and transcript) |
| Reads | find a company; read a cited document |
| Commands | create a Dossier; start, answer, message or stop a session; pin or unpin |

These are built in from the start: an authenticated connection, a request id on every command, versioned text changes, and no shared disk ([Client–Host contract](client-host.md#built-into-slice-1-so-remote-clients-stay-cheap)).

### Not in slice 1

- **Writing:** editing, Analyst notes, Field Notes, Mark reviewed.
- **The rest of the Dossier:** the Thesis, Timeline and Model tabs.
- **Monitoring and lists:** the Inbox, monitoring, Coverage and Idea lists, the Method grid.
- **Other harnesses and devices:** Codex, many devices and sync, the desktop app.
- **Later setup screens:** plugins, Settings, first run.

Places and tabs that arrive in later slices aren't shown in slice 1.

### Chosen while building slice 1

- **The look:** the exact typefaces, palette values and spacing scale, within the design direction.
- **The Host command line:** the exact command and output that print the one-time URL.
- **The Method for the done check:** which one the analyst runs, one of their own or from the Harness Pack.

## After slice 1

Each slice needs the one before it, and all eight are v1.

| Slice | Theme | UI it brings |
| --- | --- | --- |
| 2 | Write your own | Note editing, version history, Analyst notes, Field Note capture, cite picker, cite from a document, fixing flagged citations, Mark reviewed ([Slice 2](slice-2.md)) |
| 3 | Thesis and sign-off | Thesis tab, Draft a Thesis with the agent, Sign, several Mandates, Log a Decision ([Slice 3](slice-3.md)) |
| 4 | Monitoring and the Inbox | [Inbox](inbox.md) as home, Timeline, urgent proposals, conflict items, monitoring errors |
| 5 | Lists at scale | Coverage, Ideas, Method grid, Trial runs in the Library |
| 6 | Many devices | Desktop app, sync, LAN, VPN and relay, paired browsers and phones, Host-only states, offline queue |
| 7 | Models, charts, memo | *designed when the slice starts* |
| 8 | Plugins, settings, first run | *designed when the slice starts* |

- **Every slice ends with the analyst using it on their real coverage** before the next one starts.
- **Slice 6 is done when** a phone on mobile data and a browser on another network both use a Host through the relay on the unchanged contract, and a dropped connection resumes without a full reload.
- **Everything wanted but not in v1** is tracked under the `after-v1` label, indexed in [After v1: features we want but won't ship in v1](https://github.com/capinaut/workspace/issues/21).
