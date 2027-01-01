# Navigation and screen inventory

Decided in [Information architecture and v1 screen inventory](https://github.com/capinaut/workspace/issues/8). The layout drawn here follows [Design direction for the web UI](https://github.com/capinaut/workspace/issues/13).

![Inbox in the shell](images/inbox.png)

## The shell

- **Three zones on every screen:** a sidebar, the main area, and an optional **side panel**. The side panel holds the document viewer, a Harness session or a Side question, so a note can sit beside its source.
- **The sidebar** has:
  - ⌘K search;
  - the five places;
  - pinned Dossiers;
  - Harness sessions grouped by **Needs you / Working / Settled**, with live states;
  - a footer with Settings, Plugins and Usage, and the Host the Client is connected to.
- **A breadcrumb top bar** and a **status line** at the bottom: last check, Monitoring Host, Events today, how many need you.

## Places

**Inbox · Coverage · Ideas · Sessions · Library**

- **The Inbox is home.** It opens first on every device ([Inbox](inbox.md)). Until the Inbox arrives in slice 4, the app opens on Sessions.
- **Dossiers are opened, not a place.** You reach them from ⌘K, pinned Dossiers, Coverage, Ideas or any link. A Dossier exists for every company the analyst has researched, covered or not.
- **"Library"** is a navigation label, not a domain term. It holds Methods, Playbooks and Mandates, each marked as yours, from the Harness Pack, or from a plugin. It also holds a **Notes** list of every Analyst note, newest first, with its companies; one tied to no company is found only there and through ⌘K.
- **There are no Dossier tabs:** one Dossier is open at a time, with back/forward history. Peer comparison is how you see companies side by side.
- **Stages aren't navigation:**

  | Stage | Where it happens |
  | --- | --- |
  | Discover | Ideas and lookup |
  | Deep dive | Evidence and Sessions |
  | Thesis | The Thesis tab |
  | Decision | A panel beside the Thesis, listed in it and logged on the Timeline |
  | Monitor | The Inbox and the Timeline |
  | Revisit | Thesis history and Coverage changes |

- **Positions have no place of their own.** They show in the Dossier header and on the Timeline, and as optional Coverage columns, with CSV import there.

## Keyboard

- **⌘K palette:** Dossiers, notes, sessions and commands.
- **`G` + a letter** jumps to a place.
- **`J`/`K`** move through lists.
- **Field Note capture** is `N`, from anywhere but a text field or another dialog: a small overlay with the company (filled in inside a Dossier), when it happened, what kind, the text and the "never send to the agent" switch ([Slice 2](slice-2.md#9-field-note-capture)).
- **On the Thesis tab,** `M` switches Mandate and `L` logs a Decision. At the review desk, `↵` marks an item as right and `E` edits it ([Slice 3](slice-3.md)).
- **Every shortcut can be changed.** Key hints show the analyst's own bindings, and a setting hides them ([Design direction](design-direction.md)).

## v1 screen inventory

The slice themes come from [First slice and build order](https://github.com/capinaut/workspace/issues/12) (see [Slice 1](slice-1.md#after-slice-1)). Slice 1's screens were decided there. For the other slices, the screen-to-slice mapping is implied by each slice's theme, and is checked when that slice is planned.

| Area | Screens | Slice | Spec |
| --- | --- | --- | --- |
| Shell | Sidebar, main area, side panel, ⌘K palette, status line | 1 | this page |
| Sessions | All Harness sessions by state; open in the main area or the side panel | 1 | [Harness sessions](sessions.md) |
| Dossier | Header, key-facts strip; tabs: Thesis (with the Decision panel), Evidence, Timeline, Model, Sessions | 1 (Evidence, Sessions); 3 (Thesis); 4 (Timeline); 7 (Model) | [Dossier and Thesis](dossier.md) |
| Note view | Reading view, margin marks, citation health, document viewer beside the note | 1 | [Notes and citations](notes-and-citations.md) |
| Note editing | One editor, cite picker, cite from a document, fixing flagged citations, version history | 2 | [Notes and citations](notes-and-citations.md#editing), [Slice 2](slice-2.md) |
| Overlays | Field Note capture | 2 | this page |
| Inbox | List and detail pane; Update Proposal card; conflict items; monitoring errors | 4 | [Inbox](inbox.md) |
| Coverage | Dense tables (verdict, signed date, pending, last Event, citation health, price against levels); list switcher; Position columns and CSV import; Run a Method on a list | 5 | this page |
| Ideas | Idea list; add to Coverage; run a Method on an idea | 5 | this page |
| Method grid | Companies × Playbooks | 5 | [Harness sessions](sessions.md#method-grid) |
| Library | Notes (2); Methods, Playbooks, Mandates, Trial runs (5) | 2–5 | [Slice 2](slice-2.md#8-analyst-notes-and-the-librarys-notes-list), [Harness sessions](sessions.md#side-questions-and-trial-runs) |
| Hosts and devices | Runs-on picker across Hosts; Host-only states | 6 | [Client–Host contract](client-host.md) |
| Model, chart blocks, memo export | | 7 | *designed when the slice starts* |
| Plugins page, plugin View slots | | 8 | *designed when the slice starts* |
| Settings, Usage view, pairing | | 8 | *designed when the slice starts* |
| First run | Its own guided flow before the shell | 8 | *designed when the slice starts* |
