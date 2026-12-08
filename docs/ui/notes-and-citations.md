# Notes, citations and the document viewer

These decisions come from four tickets:
- **Editing:** [Note editing model](https://github.com/capinaut/workspace/issues/11) (with [ADR 0009](../adr/0009-notes-edited-as-markdown-source-in-codemirror.md));
- **The look:** [Design direction for the web UI](https://github.com/capinaut/workspace/issues/13);
- **Citations and the viewer:** [Citation click-through and document viewer](https://github.com/capinaut/workspace/issues/14);
- **Translations:** the facts behind them come from [How to render cited documents with highlights and translations](https://github.com/capinaut/workspace/issues/6).

The prototypes are on [`prototype/note-editing`](https://github.com/capinaut/workspace/tree/prototype/note-editing/prototypes/note-editing) and [`prototype/citation-viewer`](https://github.com/capinaut/workspace/tree/prototype/citation-viewer/prototypes/citation-viewer).

The headline of v1 is **checked citations you can click through**.

## Reading a note

![Note, reading view](images/note-reading.png)

- **Agent-written notes open in reading view** with **Edit**. These are evidence notes and proposals.
- **The analyst's own writing opens ready to edit.** This covers Analyst notes, Field Notes and Thesis drafts.
- **Authorship shows as margin marks:** dotted for the agent, solid purple for the analyst. Hovering shows who, when and which device; **History** has the full diffs. Margin marks come from the change record.
  - **How the change record is kept (chosen while building slice 1):** the Host keeps every note and calc file in the Dossier's folder as Automerge text. When a file changes on disk, the Host records the change: a change made while a Harness session runs on that Dossier is the session's. Any other change, such as an edit in a text editor, is recorded as "changed on disk" and gets a dashed mark.
- **A meta line** shows status (draft or reviewed), who wrote the note and when, the Playbook, and citation health.
- **Mark reviewed** (`⇧R`) is its own act: "I checked this".
- **A rerun never overwrites.** It writes a new dated evidence note.

## Citations in a note

- **Each citation is a numbered mark,** grey when verified, amber `?` when it needs checking, red `✗` when broken. Calcs and Analyst notes use the same marks.
- **Hover previews the citation; a click or `C` opens it.**
- **Margin:** on a wide screen, the sources sit as notes in the margin. On a narrow one, they open as a popover.

### Citation health

![Health strip with Review flagged](images/health-strip.png)

- **What counts:** provider citations and calcs. A calc counts as verified when every one of its inputs is. Citations of the analyst's own notes aren't counted, because they cite judgement, not a document. They keep the purple mark. The same rule applies to a calc's inputs and to the Thesis.
- **When nothing is flagged,** a quiet line in the meta row: "7 of 7 citations verified".
- **When something is flagged,** a strip with a segment bar and **Review flagged** (`⇧C`), which steps through only the flagged citations.
- **The Host computes health** and rechecks a note's citations every time the note changes ([Client–Host contract](client-host.md)).

### States

| State | Meaning | Counted as |
| --- | --- | --- |
| ✓ verified | The figure next to the mark is at the locator, or the quote when the citation gives one | verified |
| ? not at this locator | The figure or quote is elsewhere in the document, and the viewer suggests that page | to check |
| ✗ not found | The figure or quote isn't anywhere in the document, or the provider doesn't know the document | broken |
| couldn't check | The provider can't be reached, or the source isn't a document text the Host can read. When the provider can't be reached, the last result and its time are shown, and the Host tries again every 15 minutes | not broken |

### What "verified" checks

- **The figure.** The figures checked are those between the previous mark and this one. In a table, they are the figures in the mark's cell, or in its row when the cell has none. A calc input uses its value. Dates, years and numbers under three digits aren't figures.
- **Number formats and units are tolerated.** `1 234,5`, `1,234.5` and `1.234,5` are the same number. A figure in units matches a document reporting thousands, millions or billions, within the rounding either side shows (`2,028.6m` matches `2,028,569` thousand). A page number needs at least four significant digits to vouch for a figure.
- **The quote, when given.** Citation syntax v0 has no quote field. A harness may write `x_quote="…"`, and then the quote is matched loosely (case, spacing and punctuation ignored) instead of the figures.
- **With no figure and no quote,** the check is that the cited page exists and has text.
- **Not checked yet:** web pages (the Host doesn't fetch the web), datasets such as prices and FX, and structured facts (`concept=…`) whose figure isn't in the document's text. These show "couldn't check". Checking them comes after v1: [Check citations of datasets and structured facts](https://github.com/capinaut/workspace/issues/40).

The Host reads cited documents through the gateway and holds their text in memory for an hour. It never writes document text to disk. Only the check results are kept.

## The document viewer

| Translated source, side by side | A citation not at its locator |
| --- | --- |
| ![Translation](images/viewer-translation.png) | ![Flagged](images/viewer-flagged.png) |

- **It opens beside the note,** taking the margin's place, with the cited passage highlighted. The paragraph you came from stays tinted.
- **A draggable divider sits between the note and the viewer.** Drag it left until the note is too narrow (about 380 px) and the viewer becomes the **document page**. The page is full width, with "What the note says" and the source block in a left rail. Drag back, or use "Show the note beside it", to return.
  - The ⤢ button does the same as dragging all the way.
  - A narrow window gets the document page automatically.

  ![Document page](images/viewer-page.png)
- **The header** shows ‹ n of N ›, the document and locator, the state, and **Provider page ↗**. The provider page link exists because protocol v0 gives a URL but not the original file. **Close** is `Esc`.
- **A source strip** shows the provider, origin, as-of date and when the citation was last checked.
- **Original and translation:** when the origin is *translated*, they show side by side by default, with a Side by side / original / English toggle and the passage highlighted in both columns. The original is labelled "as filed" and is authoritative. The translation is labelled with who made it and how.
- **Calcs** open as a formula with its inputs, and each input links to its own citation. An input's source opens with that input's value highlighted; **← Back** returns to the calc.
- **Table-cell locators** render the table, with the cell highlighted.
- **The text is the provider's,** shown as it comes. Text a provider extracted from a PDF comes as short lines, and the viewer keeps them as lines. Markdown tables become tables. The highlight is the figure next to the mark, or the quote when the citation gives one, matched the way the citation check matches them.
- **Getting back to the note:**
  - `Esc` closes the viewer, and the note never scrolls away while the viewer is beside it.
  - The paragraph you came from flashes on return.
  - `J`/`K` step through citations in order.
  - Each opened citation has its own URL, so browser Back works and the link opens on another device.
- **The Host reads the cited spot when the viewer opens it,** through the same reader as the citation check, so a page the check just read opens without another call. Text is held in memory for an hour.
- **When the provider is down,** the Host keeps no copy of document text in slice 1. The viewer says it can't show the document and gives the last check result. Offline reading is decided in slice 6, per provider licence.

### Fixing a flagged citation

From the viewer, three actions:
- **Use p. N:** one key (`Enter`). It's recorded as the analyst's change, with a small purple dot on the mark.
- **Pick another source:** the cite picker.
- **Ask the agent:** a Side question.

The analyst can re-anchor citations in agent notes too. Signing stays blocked while anything is flagged. These actions edit the note, so they arrive with editing in slice 2; slice 1 shows the state and the suggestion.

## Editing

![Editing](images/note-edit.png)

- **One editor everywhere:** CodeMirror 6 with live preview, and the Markdown file is the stored text ([ADR 0009](../adr/0009-notes-edited-as-markdown-source-in-codemirror.md)). The editor sends text changes to the Host, each made against a known version. It holds no copy of the data ([ADR 0010](../adr/0010-clients-hold-no-replica.md)).
- **No Markdown knowledge is needed:** a toolbar and shortcuts.
  - **Offered:** bold, italic, two heading levels, lists, quotes, tables, links, citations, chart blocks.
  - **Not offered:** underline, colours, highlighting, fonts or sizes inside a note.
- **The analyst may edit evidence notes directly.** The edit is marked as theirs, and the citation check re-runs.
- **The cite picker** (`[^` or a shortcut) offers only what's recorded: sources already in the Dossier, calcs, notes, or the analyst's own statement. Nobody types a source in.
- **Cite from a document:** select a passage in the viewer and **Cite** becomes available. The quote lands in a note with a recorded source block (locator and quote).
- **Analyst passages are marked on disk** with hidden markers, so harnesses treat them as the analyst's statements. The change record, not the markers, is the authority on authorship.
- **Disconnected:** the Client shows it and pauses editing. An offline queue of edits arrives in slice 6.
