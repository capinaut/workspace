# Capinaut web UI: v1 spec

The web UI is one React codebase. The desktop window shows it, and every **Host** serves it to browsers. This folder says what it shows and does in v1, how it reaches the Host, and the order it gets built in. The first slice is specified tightly enough to build.

Every decision here was made with the analyst on the map [Capinaut web UI spec](https://github.com/capinaut/workspace/issues/2), slice 2's on [Slice 2 spec: write your own](https://github.com/capinaut/workspace/issues/47), and slice 3's on [Slice 3 spec: Thesis and sign-off](https://github.com/capinaut/workspace/issues/120). Each page links the ticket that holds the decision and its reasoning. If a page and its ticket disagree, the ticket wins and the page gets fixed.

## Pages

| Page | What it covers |
| --- | --- |
| [Navigation and screen inventory](navigation.md) | The shell, the five places, the Dossier, the side panel, keyboard, every v1 screen and the slice it arrives in |
| [Design direction](design-direction.md) | Type, density, colour meanings, citation marks, theme |
| [Inbox](inbox.md) | The list, the Update Proposal card, signing, urgent proposals, conflict items, monitoring errors |
| [Dossier and Thesis](dossier.md) | The Dossier page, its tabs, the Thesis, Sign and Decisions |
| [Notes, citations and the document viewer](notes-and-citations.md) | Reading and editing notes, authorship, citation health, the document viewer, fixing citations, version history |
| [Harness sessions](sessions.md) | Results and Transcript, steering, the Method grid, limits, the Runs-on picker |
| [Client–Host contract](client-host.md) | No replica in any Client, the typed contract, Host-only actions |
| [Slice 1](slice-1.md) | The first slice in full, and the order of the slices after it |
| [Slice 2](slice-2.md) | Write your own: editing, version history, fixing citations, Analyst notes, Field Notes |
| [Slice 3](slice-3.md) | Thesis and sign-off: drafting with the agent, the review desk, Sign, several Mandates, Decisions |
| [Codebase](codebase.md) | Where the web UI lives in the monorepo and what it shares with the iPhone app |

## Standing rules

- **Designed for one analyst first:** a few dozen covered companies, a laptop or a large monitor, keyboard-heavy, comfortable with density. Wider audiences come later, through settings.
- **The browser Client is the same web UI with the same screens.** Only **Host-only actions** differ ([Client–Host contract](client-host.md#host-only-actions)).
- **Each screen earns its place** against stock T3 Code plus the Harness Pack ([ADR 0002](../adr/0002-own-thin-shell-not-a-t3-code-fork.md)).
- **Agent proposes, analyst signs.** Whatever the agent wrote is marked as the agent's until the analyst accepts it.
- Words follow [GLOSSARY.md](../../GLOSSARY.md): **Harness session**, never "thread"; **Client**, never "frontend".

## Not in this spec

- **Screens for slices 7 and 8** are designed when each slice starts, with one short prototype ticket. Each slice is used before the next begins, and slice 1 doesn't depend on them. These are:
  - plugin View slots and the Plugins page;
  - first run;
  - Settings, the Usage view and device pairing;
  - Model views and the chart block look;
  - memo export.

  The [screen inventory](navigation.md#v1-screen-inventory) marks them.
- **The iPhone app's screens** are their own effort. Its four jobs must stay possible: read, triage the Inbox, write Field Notes, start runs.
- **Host engine internals**, a full design system, and implementation.
- **Wanted after v1:** [After v1: features we want but won't ship in v1](https://github.com/capinaut/workspace/issues/21).

## Research the decisions rest on

- [How T3 Code's web UI is built and what we can copy](https://github.com/capinaut/workspace/issues/3)
- [Which note editor works with Automerge, citations and Markdown](https://github.com/capinaut/workspace/issues/4)
- [How the web UI reaches Host data](https://github.com/capinaut/workspace/issues/5)
- [How to render cited documents with highlights and translations](https://github.com/capinaut/workspace/issues/6)
- [Reference UIs: CEEWire and wider prior art](https://github.com/capinaut/workspace/issues/7)

The images come from throwaway prototypes. Their companies and figures are invented, and the dark bar in some screenshots is the prototype's variant switcher, not part of the UI.
