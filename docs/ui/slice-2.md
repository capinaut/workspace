# Slice 2: write your own

Decided on the map [Slice 2 spec: write your own](https://github.com/capinaut/workspace/issues/47). Each step links the ticket that holds its decision. Slice 1 ([Slice 1](slice-1.md)) and its code on `main` are the base.

The prototypes are on [`prototype/fix-citations`](https://github.com/capinaut/workspace/tree/prototype/fix-citations/apps/web/src/prototype-fix-citations) and [`prototype/version-history`](https://github.com/capinaut/workspace/tree/prototype/version-history/apps/web/src/prototype-version-history). Both are throwaway; each README holds the analyst's verdict.

## The headline

**On a company they cover, the analyst edits the agent's evidence notes, fixes every flagged citation, writes their own Analyst notes and Field Notes citing the evidence, and marks the evidence notes reviewed.**

**Done when** on a real covered company, the analyst has fixed every flagged citation, written at least one Analyst note citing the evidence and marked the notes reviewed, and that beat editing the research folder's files in a text editor next to stock T3 Code.

Each screen in slice 2 has to beat that text editor. DUH has 13 broken citations out of 559, and they are the cases slice 2 must fix.

### Before slice 2

- **The Host never keeps data in a temporary directory:** [Refuse to keep Host data in a temporary directory](https://github.com/capinaut/workspace/issues/44) is built first.
- **The live Host runs from the defaults** (`~/.capinaut/host`, `~/capinaut-research`), done in [Move the live Host's research and data to durable locations](https://github.com/capinaut/workspace/issues/48).

### Set-up

Unchanged from slice 1: one Host listening on loopback, a browser on the same machine, Claude Code, and CEEWire and Capinaut SEC through the gateway.

**What's new: the Host writes notes to disk.** Until now, text only flowed from disk into Automerge. From slice 2, the analyst's edits reach the file on disk, and **version history** is the authority on who wrote what ([Editing a note while a Harness session is writing it](https://github.com/capinaut/workspace/issues/50)).

## The path through it

The steps are in build order. Each is one or two build issues, used in the browser before the next starts.

### 1. Edit an evidence note

Decided in [Note editing model](https://github.com/capinaut/workspace/issues/11) and [Editing a note while a Harness session is writing it](https://github.com/capinaut/workspace/issues/50).

1. **Edit** on an evidence note's reading view opens the one editor: CodeMirror 6 with live preview, the toolbar and the shortcuts ([Editing](notes-and-citations.md#editing)).
2. **Each edit is a text change against the version the Client last saw.** The Host merges it into the note.
3. **Edits reach the file on disk** about 1 s after typing stops. They also reach it right before any tool call of a session running on that Dossier, so an agent never reads a stale file.
4. **The analyst's passages get a solid purple margin mark.** On disk they are wrapped in analyst markers. A footnote line the analyst wrote or fixed is wrapped whole, and a marker never sits inside one.
5. **The citation check reruns** every time the note changes.
6. **The analyst's own figure needs no citation.** The edit is marked as theirs.
7. **Disconnected:** the editor shows it and pauses editing.

### 2. Edit while a session writes the same note

Decided in [Editing a note while a Harness session is writing it](https://github.com/capinaut/workspace/issues/50).

1. **Editing is never locked.** While a session runs on the Dossier, the editor says "A session is working in this Dossier". The agent's changes land live with dotted marks, and the cursor stays put.
2. **A change on disk merges against the last text the Host read from or wrote to disk.** Both sides keep their change; only edits to the very same passage can collide.
3. **A session can't undo the analyst's text.** If a session's write would delete or change analyst-written text, for example a whole-file write from an old copy, the Host keeps the analyst's text and applies the rest, then writes the file again with it before the session's next tool call. It warns in the session, and on the note until the analyst next edits it. A change made in a text editor is the analyst's own hand and isn't guarded.
4. **A change is a session's only when that session wrote the file:** a Write or Edit tool call names the file, and the change follows it. A change after a `Bash` call falls back to a short time window. Any other change is **changed on disk**, with a dashed mark.
5. **Two tabs or Clients** each send edits against the version they last saw, merged the same way. The other tab shows the edit live, with a solid purple mark naming the device. There are no live cursors.
6. **A note deleted on disk while it's open:** a red banner says "This note was deleted on disk, outside Capinaut". Editing pauses, the last text stays on screen, and **Restore the file** puts it back.

### 3. Go back through a note's changes

Decided in [Editing a note while a Harness session is writing it](https://github.com/capinaut/workspace/issues/50) and [Version history: going back through a note's changes](https://github.com/capinaut/workspace/issues/56) (variant A, History beside the note). The analyst's requirement: every file versioned and browsable, without anything that feels like git.

1. **The note's right-hand column has two tabs, Sources and History.** `H` switches between them. Clicking a margin mark opens History at the version that wrote that passage.
2. **History of this note** lists versions by day (Today, Yesterday, then dates), newest first. Each is one plain line with its writer's stroke, time and device:
   - "**You** edited 3 passages · 2:02 PM · studio-mac";
   - "**Deep dive · Business Model** wrote this note";
   - "**Changed on disk** outside Capinaut, 1 passage added".
3. **One version per sitting:** the analyst's edits until a 10-minute pause or leaving the note; one per Harness session that wrote the note; one per change on disk. "Edited N passages" is enough detail.
4. **Clicking a version shows the note as it was,** in the normal reading view:
   - what that version changed is tinted;
   - a changed passage shows its old wording struck through under it;
   - a removed passage shows where it was;
   - changed sources (a footnote's locator, say) are listed in a "Sources changed in this version" box above the note.
5. **A bar at the top** names the version, with **Restore this version** and **Back to now** (`Esc`). `[` and `]` step older and newer. Back to now returns to the note as it is and to the Sources tab.
6. **Citations on a past version aren't checked.** The health strip says "Citations are checked on today's version only", and the marks are plain numbers without ✓, `?` or ✗.
7. **Restore asks first:** "Put this text back as a new version? Today's text stays in the history." It then adds a version at the top: "**You** restored the version of Tue, Dec 8, 2:43 PM". Restore never erases. Passages of an old version can be copied; restoring a single passage comes later.
8. **Calc files are versioned too.** From a calc in the document viewer, **Open calc file** shows the calc file in the reading view with the same History. In slice 2, the analyst changes a calc file only by fixing a citation in it (step 5).

### 4. Mark reviewed

Decided in [Note editing model](https://github.com/capinaut/workspace/issues/11), and on this map for what happens after a change.

1. **Mark reviewed** (`⇧R`) is its own act on an evidence note: "I checked this". It writes `status: reviewed` to the note's front matter as the analyst's change. The meta line says "Reviewed by you · Tue 2:02 PM". `⇧R` on a reviewed note sets it back to draft.
2. **Reviewed belongs to the version the analyst marked.** The analyst's own edits keep it.
3. **A later change by someone else keeps "reviewed" but says so.** This covers a change by a session, a change on disk, or a citation marker that becomes flagged on a recheck. A marker is known by its passage, so edits elsewhere in the note don't make it another marker; one the analyst added or changed since is their own edit. A note reviewed before markers were judged one by one counts a footnote as flagged only when none of its markers verify, as it did then. The meta line and the Evidence tab show "changed since you reviewed it", which opens History at the reviewed version. Here `⇧R` marks the new version reviewed and clears the line.
4. **Only evidence notes are reviewed.** The analyst's own writing (Analyst notes and Field Notes) has no review status.

### 5. Fix a flagged citation

Decided in [How Capinaut writes citations into a note](https://github.com/capinaut/workspace/issues/54) and [Fixing a flagged citation, the cite picker and citing from a document](https://github.com/capinaut/workspace/issues/51) (variant A, the fix lives in the banner).

**The check, first.** Slice 1 judged each footnote, so one failing figure flagged every marker on it. From slice 2, the citation check:
- **judges each marker,** and citation health counts markers;
- **records the spot where it found the figure:** a page when there is one, else a character range (the passage around it), chunk-only documents included;
- **compares a note's figure with the result of the calc it cites,** with rounding allowed. A mismatch is a new flagged state, **doesn't match its calc** ([States](notes-and-citations.md#states)).

**The fix, in the viewer's flagged banner.** **Review flagged** (`⇧C`) steps through the flagged citations as in slice 1.
1. **The banner says what's wrong.** When the check found the figure elsewhere, it offers **Use this spot** with the found passage. This replaces slice 1's "Use p. N": what matters is that the source is traceable, not which page it's on.
2. **When there's no spot,** the banner says why and offers only **Pick another source** (`P`, step 6). On DUH and GOOGL, 34 of the 35 flagged citations have no spot, so the picker is the common fix.
3. **"Doesn't match its calc"** shows the note's figure and the calc's result. A fix never changes a number, so correcting it is the analyst's own edit in the note.
4. **`⏎` shows the change:** the footnote lines removed and added, wrapped in analyst markers. `⏎` again applies it, and `Esc` cancels.
5. **A fix in a calc file shows its reach before it's applied,** for example "Fixing it changes 12 calcs in 1 note". The line expands to list those calcs and notes.
6. **After Apply, `⏎` goes to the next flagged citation** in the note.

**What a fix writes** ([How Capinaut writes citations into a note](https://github.com/capinaut/workspace/issues/54)):
- **Only the markers that fail move.** Markers that still verify at the old spot stay on the old footnote. When none still verify, the footnote itself is changed. GOOGL's `s1` has 51 markers and one flagged, so that one moves to a new label. DUH's business-model calc file `s2` has 5 inputs, all failing, so its footnote is changed, and one fix repairs 12 calcs.
- **Only the locator keys it replaces change,** replaced whole. Every other key stays byte for byte.
- **A fix never changes a number.** It re-anchors a figure to a place showing the same number. A different number in a note is the analyst's own edit; a different calc input is Model work in slice 7.
- **The fixed mark gets a small purple dot.** A footnote line the fix wrote is wrapped in analyst markers; the swapped marker in the sentence isn't, but version history holds it.

### 6. The cite picker

Decided in [Fixing a flagged citation, the cite picker and citing from a document](https://github.com/capinaut/workspace/issues/51).

1. **Opens from** `[^` or the toolbar in the editor, and from `P` (Pick another source) in the flagged banner.
2. **Offers only what's recorded:** sources already in the Dossier, calcs, notes (Analyst notes and Field Notes), and an optional **My own statement**. Nobody types a source in.
3. **Ranks by figure:** sources that contain the figure come first ("contains 617,636"), so the right fix is usually the top entry. The figure is the failing one when fixing, or the one before the cursor in the editor. Then come the rest, verified first. The list is searchable.
4. **My own statement** writes an `analyst=` source with the analyst's name and the date. It cites judgement, so it isn't counted in health and keeps the purple mark.
5. **New footnotes follow the naming rules:** the next number for the kind (`s` provider, `n` Analyst note or Field Note, `a` own statement); a calc row's label is its row id, `cf<N>` for another calc file; an identical source already in the file is reused; existing names are never renamed. Note citations use paths from the research folder; calc paths stay relative to the Dossier.

### 7. Cite from a document

Decided in [Fixing a flagged citation, the cite picker and citing from a document](https://github.com/capinaut/workspace/issues/51) and [How Capinaut writes citations into a note](https://github.com/capinaut/workspace/issues/54).

1. **Selecting a passage in the document viewer's original column** shows a small **Cite this passage** card next to it, with a character count (500 at most).
2. **Into this note** puts the marker at the editor's cursor. When the note isn't being edited, the marker goes at the end of the paragraph the analyst came from.
3. **New Analyst note** starts an Analyst note holding the passage and its citation (step 8).
4. **The source stores `x_quote`:** the passage in the document's original language, at most 500 characters, with its page or character offsets counted from the start of the whole document. 500 is a starting value, to change if it proves wrong.
5. **A selection in the translation column, or longer than 500 characters,** makes the card say why it can't be cited.

### 8. Analyst notes and the Library's Notes list

Decided in [Note editing model](https://github.com/capinaut/workspace/issues/11) (the glossary's **Analyst note**) and on this map.

1. **New Analyst note** is offered on the Evidence tab under **Your notes** (the company filled in), in the Library's **Notes** (no company), in ⌘K, and from the Cite this passage card.
2. **An Analyst note lives in the research folder's top-level `notes/`,** outside any Dossier, so sessions can read and cite it but never write it (Harness Pack `FORMAT.md` §5).
3. **It opens ready to edit.** Its companies show in the meta line, where the analyst adds or removes them. A note can name one company, several or none.
4. **It shows under Your notes** on the Evidence tab of every company it names, with the purple mark.
5. **The Library's Notes list** shows every Analyst note, newest first, with its companies. A note with no company is found only here and through ⌘K.
6. **Citations of an Analyst note** keep the purple mark and aren't counted in health: they cite judgement, not a document.
7. **Delete** asks first. The text stays in version history: ⌘K still finds a deleted note, marked deleted, and opening it shows the red banner with **Restore the file**.

### 9. Field Note capture

Decided while charting this map, and on this map for the overlay.

1. **`N` from anywhere** opens a small overlay over the current screen: not while typing in a field or the editor, or with another dialog open. **New Field Note** in Your notes and in ⌘K opens it too.
2. **Company:** filled in inside a Dossier. Elsewhere, a search like ⌘K; picking a company with no Dossier creates its Dossier on save.
3. **When it happened:** defaults to now and can be changed, since a call is often written up later. **What kind:** meeting, call, channel check, site visit or other (Harness Pack `FORMAT.md` §2.3).
4. **The text** uses the same editor, citations included.
5. **Never send to the agent** is a switch, off by default. A private Field Note lives in `field-notes/private/`, which sessions can't read; switching it moves the file.
6. **`⌘⏎` saves** to the Dossier's `field-notes/`. Nothing is on the Host before that, and Esc asks before it throws away what's typed.
7. **It shows under Your notes** on the Evidence tab, with the purple mark and its date, marked **Private** when it is. It opens ready to edit, with History. Delete works as for Analyst notes.
8. **Typed only.** Voice comes with the phone in slice 6, and the Timeline in slice 4.

## The look in slice 2

- **The design direction applies** as in slice 1 ([Design direction](design-direction.md)). Purple is the analyst's colour throughout: margin marks, the fixed mark's dot, Your notes, citations of the analyst's own notes.
- **Key hints show by default,** including `⏎` in the flagged banner and `[` `]` in History.
- **Disconnected:** the editor pauses. The one exception is a Field Note that isn't saved yet: nothing of it is on the Host, so the overlay keeps its text and the analyst can go on writing ([Field Note capture](#9-field-note-capture)). An offline queue of edits arrives in slice 6.

## Contract operations in slice 2

Slice 1's operations stay. Slice 2 adds the following, on the versioned text changes built into slice 1 ([Client–Host contract for the first slice](https://github.com/capinaut/workspace/issues/10)).

| Kind | Operations |
| --- | --- |
| Subscriptions | a note gains its version, its review state ("changed since you reviewed it") and health per marker; a note's history; a note as it was at a version; a Dossier gains Your notes and its Field Notes; the Library's Notes list; every Field Note |
| Reads | cite picker candidates, ranked by a figure; the footnote a pick writes in a Field Note that isn't saved yet; a citation fix's change and reach, before it's applied |
| Commands | edit a note (text changes against a version); fix a citation (Use this spot, or another source); add a citation (from the picker or a document passage); mark reviewed or draft; restore a version; create an Analyst note and set its companies; capture a Field Note and set it private; delete or restore a note |

Commands still never carry an author: the Host adds who and which device.

## Not in slice 2

- **Ask the agent** (a Side question) on a flagged citation: slice 5, with Trial runs and the rest of the Library.
- **The Thesis, Sign and Decisions:** slice 3.
- **Field Notes on the Timeline:** slice 4, tracked in [Field Notes on the Timeline](https://github.com/capinaut/workspace/issues/45). **Voice Field Notes:** with the phone, tracked in [Voice Field Notes](https://github.com/capinaut/workspace/issues/46).
- **Changing a number or a calc input,** editing calc files directly, and [Conclusions that rest on a changed figure](https://github.com/capinaut/workspace/issues/55): slice 7, with the Model.
- **Versions to keep:** slice 8, with Settings, tracked in [Versions to keep: a per-Host limit on version history](https://github.com/capinaut/workspace/issues/57). Until then, every version is kept.
- **An offline queue of edits:** slice 6.
- **Restoring a single passage, and live cursors:** later.
- **The agent disputing an analyst edit:** after v1, [Agent disputes of analyst edits](https://github.com/capinaut/workspace/issues/18).
- **Not chosen in the prototypes:** a fix queue, a redline, a full-screen picker, a time slider for history.

### Chosen while building slice 2

- **An Analyst note's front matter:** `kind: analyst-note`, `companies:` (a list of Dossier ids, `[]` when there are none), `date` and `written_by: analyst`. `FORMAT.md` sets none for `notes/`, so a Markdown file there without any is an Analyst note too. The `README.md` the installer puts there isn't. Chosen, with the rest on Analyst notes below, in [Analyst notes and the Library's Notes list](https://github.com/capinaut/workspace/issues/68).
- **An Analyst note's file name:** `notes/<date>-<company ids>.md` (lowercase, the first three), or `<date>-note.md` with no company, then `-2`, `-3` when the name is taken. It's never renamed when the title or the companies change, so citations of it hold, and a deleted note keeps its name for Restore. The title shown is the front matter's `title`, else the first heading, else the first line.
- **No analyst markers in an Analyst note's file:** the whole file is the analyst's. History still holds who changed what.
- **What an Analyst note can cite:** the picker offers the sources, calcs and notes of the companies the note names. A calc citation keeps its path in the Dossier and names the Dossier in an extension key: `calc=calcs/x.md#c1; x_dossier=DUH`.
- **Companies are those with a Dossier here.** ⌘K's New Analyst note names none; the one from Cite this passage names the company of the note it was cited from.
- **An Analyst note opens in the editor every time,** except on a link to a citation or its History, or when it's deleted. Addresses: `/library` and `/notes/<file>`.
- **Keeping sessions out of `notes/`** has two parts:
  - **Plain writes are refused before they run:** Write and Edit there, also through a symlink, and shell commands, `Bash`'s or another tool's such as `Monitor`, that show they write there (`>`, `rm`, `mv`, `cp`, `sed -i` and the like, given a path in `notes/`). This is a small reading of the command's text, not a sandbox: a script, code (`python3 -c`), a path that's piped or worked out (`find notes | xargs rm`), or a program it doesn't know (`git checkout notes/`) runs.
  - **Whatever still reaches an Analyst note is guarded,** as in step 2.3, for any running session: a change while its shell command runs, or within 5 s after, is that session's. All the note's text is the analyst's, what they wrote in another editor and the front matter included, so it's kept and the file is written again. Text the session added stays, marked as its own; a note it deleted is put back; a new file stays, as the session's. The note and the session both say so.
  - **What the guard doesn't cover:** a change made later (by a process a session left running, such as a command in the background, or found after the Host was off) counts as changed on disk, so it applies, and History has the text from before it. Files that aren't Analyst notes (the `README.md`, subfolders, other file types) aren't watched. And the analyst's own save in another editor while a session's `Bash` call runs is taken for the session's: text they add stays, but text they deleted or replaced comes back, and the note says so.
- **An Analyst note's companies change by company:** the Client sends the list with the version it saw, and the Host does what was added or taken out to the note as it is now, so two Clients' changes both hold.
- **A Field Note's front matter** is `FORMAT.md` §2.3's: `kind: field-note`, `company`, `date`, `type` and `source: typed`. `date` is the day it happened on the analyst's own calendar. It can't hold a time, so the time goes in an extra key, `happened_at`, in UTC; the format has readers keep keys they don't know. Chosen, with the rest on Field Notes below, in [Field Note capture](https://github.com/capinaut/workspace/issues/69).
- **A Field Note's file name** is the day and the kind, `field-notes/2026-12-21-call.md`, then `-2`, `-3` when it's taken. It never holds the analyst's words, since a session can list file names. A file named another way, or without front matter, is a Field Note too; without a `date`, the day comes from its name.
- **A Field Note keeps one address, `/dossiers/<id>/field-notes/<file>`, private or not.** Only its place on disk changes, so the open editor, typing on its way, History and links all hold. History says when it was made private and when it no longer was.
- **Switching to private is one move of the file,** not a copy and a delete, so its text is never in both places. If the Host stops just before the move, the note isn't private yet, and shows so; just after it, the next start records the move as the analyst's. If `private/` has a file of that name, the note takes the next free number there. A file the analyst moves in another program counts as switched. A move into `private/` always stands, also while a session's shell command runs, and History shows it as a change on disk: sessions are refused that folder, and a wrong guess would put the text back where they read it. A session's move out is undone.
- **A footnote to a Field Note says its kind and day,** `title="Call, 2026-12-21"`, whenever the Host writes one, whether the note is private or not. The evidence note it's in is read by sessions, so the analyst's words would stay there after the note is made private. The picker still shows the analyst the note's own title.
- **Citations of a Field Note that becomes private stay as they are.** They still open it for the analyst. A footnote written by hand or by a session can hold more than the kind and day, such as the note's title or a quote. The private note then says which notes cite it that way, since sessions can read those; the text around a citation isn't checked. The cite picker doesn't offer private Field Notes, nor the sources only they cite.
- **A citation of a Field Note opens the note that was at that path when it was cited,** wherever its file went since. The Host doesn't give a note a file name another one has had. If someone's own file takes such a name on disk, the citation could mean either, so it opens none and says so.
- **A save makes one note.** The overlay sends the same request again when it doesn't know whether the first arrived, and the note can't be changed until it does. A save that fails leaves the text in the overlay. So does losing the Host, where the analyst can keep writing.
- **The company can't be changed while the text cites its calcs,** since `calc=` paths start at the Dossier. The search offers the Dossiers on this Host even when no Data Provider answers.
- **The date, kind and company of a saved Field Note** aren't edited in the UI. The front matter can be, in another editor.
- **Keeping private Field Notes from sessions.** What's enforced is a check on each tool call before it runs, by its text: Claude Code's tools that read files, and every tool that's given a shell command (`Bash`, `Monitor`, an MCP server's shell). It refuses a call that would read one:
  - **By name:** with a full or relative path, `~`, a wildcard or a link, whatever program it's given to.
  - **By searching or copying a folder above it:** Grep, Glob, `rg`, `grep -r`, `find`, `ls -R`, `cp -r`, `tar` and the like, on the Dossier or the research folder. The message says what to do instead: name the folders, or leave them out with `!**/private/**` (`--exclude-dir=private` for `grep`, `-not -path '*/private/*'` for `find`). A search of `notes/` or `calcs/` always runs.
  - **By not being clear:** a shell command whose reads can't be told from its text. That's a path from a variable, a pipe or a file's contents that can't be followed; a `cd` to such a path; text that isn't shell the check can parse; `git diff`, `git show`, `git log -p` and the like, unless given paths outside `field-notes/` (git keeps what a note said before it was private); and code in the command (`python3 -c`, a here-document) that builds paths, walks folders or runs programs. Loops over named files, `$(…)` of simple commands, code that opens files it names, and arithmetic are followed, and run. The message says how to write the command instead.
  - **The Host's own data directory,** since it holds every note's text: by name, or by a search above it.
  - **With no private Field Note in any Dossier,** only the name and the Host's data directory are refused.
- **What that check doesn't cover.** It isn't a sandbox: the session's programs run as the analyst's own user, and these can still read a private Field Note:
  - A script file run by its name (`python3 x.py`, `bash x.sh`, `make`, `npm run`), whatever it does, when it was there already or written by an earlier call. One written and run in the same command is checked.
  - A program the check doesn't know, when nothing in its words is a path to one; and a server or other process a session started, asked later.
  - Aliases, functions and shell settings from outside the command, which can change what a program's name in it runs.
  - A link outside the research folder that leads to one, when a wildcard or a search goes through it rather than naming it.
  - A command written to get past the check. It's for a session that means well.
  - What a session read, or copied (to `.scratch/`, or into a note), while the note wasn't private. The names of the files are also there to list (`git ls-files`).
- **No session writes a Field Note,** in any Dossier. They're guarded as Analyst notes are, above, for any running session.
- **A Field Note's text never goes to a Data Provider.** Only what's typed in the company search does.
- **The time window after a `Bash` call** within which a change is still the session's: **5 s** after the call ends, and the same after a Write or Edit that names the file. Chosen in [Edit while a session writes the same note](https://github.com/capinaut/workspace/issues/61).
- **Toolbar layout and the editor's shortcuts,** within the design direction.
- **The covered company for the done check.**

## After slice 2

[Slice 1's table](slice-1.md#after-slice-1) holds the order of the slices after it. Slice 3, Thesis and sign-off, is planned after slice 2 is used.
