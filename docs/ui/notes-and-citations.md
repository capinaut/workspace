# Notes, citations and the document viewer

These decisions come from these tickets:
- **Editing:** [Note editing model](https://github.com/capinaut/workspace/issues/11) (with [ADR 0009](../adr/0009-notes-edited-as-markdown-source-in-codemirror.md)) and [Editing a note while a Harness session is writing it](https://github.com/capinaut/workspace/issues/50);
- **Version history:** [Version history: going back through a note's changes](https://github.com/capinaut/workspace/issues/56);
- **Writing and fixing citations:** [How Capinaut writes citations into a note](https://github.com/capinaut/workspace/issues/54) and [Fixing a flagged citation, the cite picker and citing from a document](https://github.com/capinaut/workspace/issues/51);
- **The look:** [Design direction for the web UI](https://github.com/capinaut/workspace/issues/13);
- **Citations and the viewer:** [Citation click-through and document viewer](https://github.com/capinaut/workspace/issues/14);
- **Translations:** the facts behind them come from [How to render cited documents with highlights and translations](https://github.com/capinaut/workspace/issues/6).

The prototypes are on [`prototype/note-editing`](https://github.com/capinaut/workspace/tree/prototype/note-editing/prototypes/note-editing), [`prototype/citation-viewer`](https://github.com/capinaut/workspace/tree/prototype/citation-viewer/prototypes/citation-viewer), [`prototype/fix-citations`](https://github.com/capinaut/workspace/tree/prototype/fix-citations/apps/web/src/prototype-fix-citations) and [`prototype/version-history`](https://github.com/capinaut/workspace/tree/prototype/version-history/apps/web/src/prototype-version-history). Slice 2 builds the editing half of this page ([Slice 2](slice-2.md)).

The headline of v1 is **checked citations you can click through**.

## Reading a note

![Note, reading view](images/note-reading.png)

- **Agent-written notes open in reading view** with **Edit**. These are evidence notes.
- **The analyst's own writing opens ready to edit.** This covers Analyst notes and Field Notes. A Thesis proposal or draft opens at the review desk ([Dossier and Thesis](dossier.md#thesis)).
- **Authorship shows as margin marks:** dotted for the agent, solid purple for the analyst, dashed for changed on disk. Hovering shows who, when and which device; clicking opens [Version history](#version-history) at the version that wrote the passage. Margin marks come from version history.
  - **How it's kept:** the Host keeps every note and calc file in the Dossier's folder as Automerge text. When a file changes on disk, the Host records the change. **A change is a session's only when that session wrote the file:** a Write or Edit tool call names the file, and the change follows it; after a `Bash` call, a short time window decides. Any other change, such as an edit in a text editor, is recorded as "changed on disk" and gets a dashed mark.
- **A meta line** shows status (draft or reviewed), who wrote the note and when, the Playbook, and citation health.
- **Mark reviewed** (`⇧R`) is its own act on an evidence note: "I checked this". It belongs to the version the analyst marked, and the analyst's own edits keep it. A later change by a session or on disk, or a citation that becomes flagged, keeps "reviewed" but adds "changed since you reviewed it", which opens History at the reviewed version. On a note that changed since, `⇧R` marks the new version reviewed; on any other reviewed note, it sets the note back to draft.
- **A rerun never overwrites.** It writes a new dated evidence note.

## Citations in a note

- **Each citation is a numbered mark,** one per marker in the text, grey when verified, amber `?` when it needs checking, red `✗` when broken. Calcs and Analyst notes use the same marks.
- **Hover previews the citation; a click or `C` opens it.**
- **Margin:** on a wide screen, the sources sit as notes in the margin. On a narrow one, they open as a popover.

### Citation health

![Health strip with Review flagged](images/health-strip.png)

- **What counts:** provider citations and calcs, judged per marker. A calc counts as verified when every one of its inputs is and the note's figure matches its result. Citations of the analyst's own notes aren't counted, because they cite judgement, not a document. They keep the purple mark. The same rule applies to a calc's inputs and to the Thesis.
- **When nothing is flagged,** a quiet line in the meta row: "7 of 7 citations verified".
- **When something is flagged,** a strip with a segment bar and **Review flagged** (`⇧C`), which steps through only the flagged markers.
- **The Host computes health** and rechecks a note's citations every time the note changes ([Client–Host contract](client-host.md)). It waits until the note has gone unchanged for a second. It reads a source again only when its source block or the figures it's cited for changed, or when its document couldn't be opened last time; the others keep their result and the time they were checked. Calcs are worked out again each time from their sources' results. Until the recheck is done, a citation keeps its last result, or shows as being checked when its source or its passage changed.

### States

| State | Meaning | Counted as |
| --- | --- | --- |
| ✓ verified | The figure next to the mark is at the locator, or the quote when the citation gives one | verified |
| ? not at this locator | The figure or quote is elsewhere in the document, and the viewer shows the spot where it is | to check |
| ✗ not found | The figure or quote isn't anywhere in the document, or the provider doesn't know the document | broken |
| ✗ doesn't match its calc | The figure next to the mark differs from the result of the calc it cites, beyond rounding | broken |
| couldn't check | The provider can't be reached or won't open the document, or the source isn't a document text the Host can read. When the provider can't be reached, the last result and its time are shown, and the Host tries again every 15 minutes. A provider that refuses is quoted, and isn't asked again until the note changes | not broken |

### What "verified" checks

- **Each marker on its own.** Several markers can cite one footnote; each is judged by its own figure, so one failing figure flags only its own marker. Marks stacked together on one line (`[^s1][^s2]`) share their stretch; a line break between two marks (`[^a]`, then `[^b]` on the next line) ends the stack. In running text, which part of the stretch a later source in the stack vouches for can't be told, so only the first mark of the stack is judged by its figures, and the others by their spot being there. In a table, each mark of a stack still gets its cell's figures. Marks that aren't checked at all (an Analyst note or statement) don't lead a stack: a source stacked after them (`Owned 78.21%[^n1][^s1]`) is judged by the stack's figures, as if it led. A source stacked after a calc is judged by the stack's figures the calc didn't compute: not those tagged `(computed)` (a unit or one word may come between, as in `12,294,000,000 shares (computed)`), and not the calc's result. So in `a carrying value of 3,372 (reported), a shortfall of 272 (computed).[^c51][^s8]`, 3,372 is looked for in `s8`'s document. With none left, the source vouches for one of the calc's inputs, and it's judged by its spot. A reported figure that equals the calc's result is the calc's (`PLN 10,193k[^c8][^s7]`, where `c8` reconciles to 10,193): the calc checks it through its inputs. The check records the spot where it found the figure or quote (a page when the document has pages, else a character range), which **Use this spot** writes. A character range is the passage around the figure: its paragraph, or the lines within about 1,000 characters of it, counted from the start of the whole document.
- **A Thesis field's citations** are judged as if their marks were stacked right after the field's text. The fair value also cites what it rests on (rates, multiples, earnings a share), so a calc is compared with the range only when it's in the same currency and per the same thing (a share), and nothing is once the calcs it cites give both ends. A Kill criterion's number is a threshold, so its citations are checked only for a figure given in parentheses at its end: “falls below 8.5% (13.8%)”, or “(now 13.8%)”.
- **The figure.** The figures checked are those between the previous mark and this one. In a table, they are the figures in the mark's cell, or, when the cell has none (a "reported" column), those in the row's cells that carry no mark of their own. A calc input uses its value. Dates, years and numbers under three digits aren't figures.
- **The place in the text.** The provider is asked for the most precise place the source gives: its character range, else its page, chunk or section. `table`, `row`, `column` and `cell` are shown but never asked for, since providers can treat them as data, not text. A source that names nothing else is checked against the whole document, and says its cell wasn't opened. When the provider refuses the place (a page of a filing that has none), the figure is looked for in the whole document: found there, it's "not at this locator", with the spot. The viewer opens at the same place.
- **Number formats and units are tolerated.** `1 234,5`, `1,234.5` and `1.234,5` are the same number. A figure in units matches a document reporting thousands, millions or billions, within the rounding either side shows (`2,028.6m` matches `2,028,569` thousand). A page number needs at least four significant digits to vouch for a figure. A figure with one significant digit (`1,000`, `0.05`) is any number with enough zeros at some scale (a file number `001-37580` holds 1,000 in thousands), and common as itself too (`$1,000 per share`), so it's found only at the cited place: written as itself with at least its digits, or in another scale that the word after it names (`$10.0 billion` for 10,000 in millions). When it's there only as other numbers, or only away from the cited place, the check can't place it: to check, with no spot. A structured fact is still "couldn't check".
- **The calc's result.** When the mark cites a calc, the numbers next to it are also compared with the calc's result, with rounding allowed. In a table, they are every number in the mark's own stretch of its cell. In running text, the comparison runs only when a number (or a range `a–b`) is attached to the mark, as in `EUR 119.18m.[^c5]` or `9.1% (computed)[^c3]`, and isn't said loosely ("more than", "about", `~`): prose about a calc isn't a mismatch. Then any number in the attached number's clause may be the result (`MDL 880.7m vs MDL 816.2m, +7.9%[^c22]`), but not one before a `;` or the sentence's start; marks stacked together (`[^c28][^c29]`) share their stretch. A zero matches only a zero.
- **The quote, when given.** Citation syntax v0 is Harness Pack [`FORMAT.md` §4](https://github.com/capinaut/harness-pack/blob/main/FORMAT.md#4-citation-syntax-v0). A harness may write `x_quote="…"`, and then the quote is matched loosely (case, spacing and punctuation ignored) instead of the figures.
- **With no figure and no quote,** the check is that the cited page exists and has text.
- **Not checked yet:** web pages (the Host doesn't fetch the web), datasets such as prices and FX, and structured facts (`concept=…`, or only a table's cell) whose figure isn't in the document's text. These show "couldn't check". Checking them comes after v1: [Check citations of datasets and structured facts](https://github.com/capinaut/workspace/issues/40).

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
  - `J`/`K` step through the markers in reading order. Each marker opens with its own state, figure and found spot.
  - Each opened citation has its own URL, so browser Back works and the link opens on another device.
- **The Host reads the cited spot when the viewer opens it,** through the same reader as the citation check, so a page the check just read opens without another call. Text is held in memory for an hour.
- **When the provider is down,** the Host keeps no copy of document text in slice 1. The viewer says it can't show the document and gives the last check result. Offline reading is decided in slice 6, per provider licence.

### Fixing a flagged citation

The fix lives in the viewer's flagged banner ([Fixing a flagged citation, the cite picker and citing from a document](https://github.com/capinaut/workspace/issues/51), variant A):
- **Use this spot:** offered when the check found the figure elsewhere, with the found passage. `⏎` shows the change (the footnote lines removed and added), `⏎` again applies it, `Esc` cancels. The fixed mark gets a small purple dot.
- **Pick another source** (`P`): the cite picker, with sources that contain the failing figure first. When there's no spot, the banner says why and offers only this.
- **A fix in a calc file shows its reach first,** for example "Fixing it changes 12 calcs in 1 note", and the line expands to list them.
- **After Apply, `⏎` goes to the next flagged citation.**
- **Doesn't match its calc** shows both numbers. A fix never changes a number, so correcting it is the analyst's own edit.

What a fix writes ([How Capinaut writes citations into a note](https://github.com/capinaut/workspace/issues/54)):
- **Only the markers that fail move** to the fixed source; markers that still verify stay. When none still verify, the footnote itself is changed.
- **Only the locator keys it replaces change.** Every other key stays byte for byte.
- **It never changes a number** in slice 2: it re-anchors a figure to a place showing the same number.
- **`page` is the provider's page,** the one `read_document` opens. A printed page number goes in `section`.

The analyst can re-anchor citations in agent notes too. Signing a Thesis with flagged citations needs an explicit confirmation ([Dossier and Thesis](dossier.md#thesis)). **Ask the agent** (a Side question) about a flagged citation comes in slice 5.

## Selecting text in a note

Selecting text in a note's reading view shows a small menu with two actions: **Ask a side question** and **Navigate to source**. The editor doesn't show it for now: a selection there usually means editing, and the menu can be added to CodeMirror later without changing this design. The web reading view gets it first (desktop and browser); the iPhone app later.

Both actions open in the side panel. The panel holds one thing at a time, so a new one replaces what's there, and **← Back** returns to it. **← Back** shows only when the panel replaced something it held (chosen while building #86): not when the action opened the panel on the note alone, and not between citations stepped to with ‹ ›, which have their own controls.

**Navigate to source is disabled** when the selection gives it nothing to follow: no citation, no "(section N)", and no words to search for once Markdown and marks are left out (chosen while building #86). It says why.

### Ask a side question

- **It opens a Side question** in the side panel, with the selection quoted as context and an empty input. Nothing runs until the analyst sends a question.
- **What the session starts with:**
  - the selected text;
  - where it came from: the note's kind and title, its heading, the character range and the surrounding paragraph;
  - the company: the Dossier and Issuer, with the Issuer details the Host keeps (legal name, sector, country, LEI, Listings), plus the live Thesis and its Mandate if there is one. A Thesis is live only once signed; until the Host has sign-off (slice 3), `thesis.md` counts as signed when its front matter says `status: signed`, as the Harness Pack's `thesis` skill has the analyst set (chosen while fixing the review of #89). Its Mandate is the file in `mandates/` its `mandate` field names, by path or by name;
  - the source blocks and calcs cited in the selection, resolved.

  The rest of the Dossier, the full note included, is read on demand through its tools, so a large Dossier doesn't fill every question.
- **Its tools are read-only:** the gateway's Data Provider tools, and reading the Dossier. A Side question writes nothing to the Dossier, so it needs its own permission policy: today's lets a session write anywhere in the Dossier ([Harness sessions](sessions.md)).
- **It runs on the analyst's default Harness.**
- **It stays in the Dossier's session list** as a Side question, linked to the note and to the passage as it was when asked. Its row opens the note, with the Side question in the side panel and the passage highlighted where it is now; the panel's **Session ↗** opens it as a session (chosen while building #90).
- **Which notes it can be asked about** (chosen while building #90): evidence notes, Analyst notes and Field Notes that aren't private, and from slice 3 the Thesis and Decisions. One about an Analyst note is asked under the first company the note names that has a Dossier; a note naming none can't be asked about. A private Field Note never can: the selection would reach the agent.

### Navigate to source

It follows recorded provenance first and searches only when there is none. It never presents a search result as provenance.

1. **The selection touches citation markers.** A marker's text is the stretch the citation check gives it: the text since the previous mark, or its table row.
   - The first citation opens in the document viewer at its locator, as a click on its mark does. The others are listed above it.
   - A calc opens as its formula with inputs.
   - A citation of an Analyst note opens that note.
2. **The selection is a "(section N)" cross-reference.** It scrolls to that heading of the note. Separately, "(section N)" in prose renders as a link to the note's own numbered heading whenever a matching one exists.
3. **Otherwise it searches.**
   - It calls `search_documents` across the Dossier Issuer's documents from every connected provider, with documents the note already cites ranked first. An Analyst note is in no Dossier: the Issuers of the companies it names that have a Dossier are searched. When it names none, the panel says it couldn't search, not that nothing was found (chosen while fixing the review of #87).
   - The first candidate source opens in the viewer and the others are listed above it.
   - Each is labelled a **candidate source**: found by search, not checked, not a citation.
   - The search runs without asking, and its credits show in the Usage view, not the panel. When a provider is out of credits, the panel says when they reset.
4. **Search instead** is always in the panel, including when citations opened, so the analyst can search the uncited part of a selection, or the whole of it, on purpose. Once searching, the candidate sources panel switches between the two; the choice is offered when the selection touches citations and has text they don't vouch for.
5. **When nothing is found,** the panel says whose text it is, from the note's authorship:
   - "The agent's own analysis: no document found that discusses this."
   - "Your own judgement, added {date}. No document found."
   - For a selection that is partly each, it names both parts, for example "Mostly the agent's analysis, partly your edit on {date}".

   - Text changed on disk outside Capinaut is named as that: "Changed on disk outside Capinaut, on {date}: no document found that discusses this.", or "a change on disk on {date}" as one of the parts (chosen while building #88).

   Each offers **Ask a side question**. Candidate sources found for the analyst's own text are shown like any others.

## Editing

![Editing](images/note-edit.png)

- **One editor everywhere:** CodeMirror 6 with live preview, and the Markdown file is the stored text ([ADR 0009](../adr/0009-notes-edited-as-markdown-source-in-codemirror.md)). The editor sends text changes to the Host, each made against a known version. It holds no copy of the data ([ADR 0010](../adr/0010-clients-hold-no-replica.md)).
- **No Markdown knowledge is needed:** a toolbar and shortcuts.
  - **Offered:** bold, italic, two heading levels, lists, quotes, tables, links, citations, chart blocks.
  - **Not offered:** underline, colours, highlighting, fonts or sizes inside a note.
- **The analyst may edit evidence notes directly.** The edit is marked as theirs, and the citation check re-runs. The analyst's own figure needs no citation.
- **The cite picker** (`[^` or a shortcut) offers only what's recorded: sources already in the Dossier, calcs, notes, or an optional **My own statement**. Nobody types a source in. Sources that contain the figure come first, then the rest, verified first.
- **Cite from a document:** select a passage in the viewer's original column, and a **Cite this passage** card offers **Into this note** or **New Analyst note**. The source stores the passage as `x_quote`, in the original language, at most 500 characters.
- **Analyst passages are marked on disk** with hidden markers, so harnesses treat them as the analyst's statements. A footnote line the analyst wrote is wrapped whole. Version history, not the markers, is the authority on authorship.
- **Edits reach the file on disk** about 1 s after typing stops, and right before any tool call of a session running on that Dossier.
- **Disconnected:** the Client shows it and pauses editing. An offline queue of edits arrives in slice 6.

### Editing while something else changes the note

Decided in [Editing a note while a Harness session is writing it](https://github.com/capinaut/workspace/issues/50).

- **No lock, ever.** While a session runs on the Dossier, the editor says "A session is working in this Dossier", and the agent's changes land live.
- **A change on disk merges** against the last text the Host read from or wrote to disk, so both sides keep their change.
- **A session can't undo the analyst's text.** The Host keeps it, applies the rest of the write, and warns on the note and in the session. A text editor's change isn't guarded: that's the analyst's own hand.
- **Sessions can't write Analyst notes** or Field Notes, and are refused private Field Notes ([Harness sessions](sessions.md#steering)).
- **Two tabs or Clients** merge the same way, with no live cursors.
- **A note deleted on disk while open** shows a red banner and **Restore the file**.

## Version history

Decided in [Version history: going back through a note's changes](https://github.com/capinaut/workspace/issues/56) (variant A).

- **Every note and calc file is versioned,** one version per sitting: the analyst's edits until a 10-minute pause or leaving the note, one per Harness session, one per change on disk. Restore never erases; it adds a version.
- **History sits in the note's right-hand column,** a tab beside Sources (`H`), by day and newest first, one plain line per version.
- **A version opens as the note was then,** its changes tinted and old wording struck through, with **Restore this version** and **Back to now** (`Esc`), and `[` `]` to step.
- **Citations on a past version aren't checked:** the strip says so and the marks are plain numbers.

The details are in [Slice 2](slice-2.md#3-go-back-through-a-notes-changes). Slice 3 adds the Thesis, with signed versions as milestones and its draft's sittings between them.
