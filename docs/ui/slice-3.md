# Slice 3: Thesis and sign-off

Decided on the map [Slice 3 spec: Thesis and sign-off](https://github.com/capinaut/workspace/issues/120). Each step links the ticket that holds its decision. Slices 1 and 2 ([Slice 1](slice-1.md), [Slice 2](slice-2.md)) and their code on `main` are the base.

The prototypes are on [`prototype/thesis-tab`](https://github.com/capinaut/workspace/tree/prototype/thesis-tab/apps/web/src/prototype-thesis-tab) and [`prototype/log-decision`](https://github.com/capinaut/workspace/tree/prototype/log-decision/apps/web/src/prototype-decision). Both are throwaway; each README holds the analyst's verdict. The files they read are real: [Real Thesis and Decision proposals](https://github.com/capinaut/workspace/blob/research/thesis-proposals/docs/research/thesis-proposals.md).

## The headline

**The agent drafts a Thesis from the evidence. The analyst goes through it item by item beside that evidence, signs it, and logs a Decision against the version they signed.**

**Done when:**
- on a real covered company (DUH), the agent drafts a Thesis, and the analyst edits it, fixes or knowingly accepts every problem citation, signs v1, revises it, signs v2, and logs a Decision against it from the agent's proposal;
- a second company (GOOGL) has Theses under two Mandates, switched with `M`;
- and that beat editing `thesis.md` in a text editor next to stock T3 Code.

### Before slice 3

- **Calc files stay as they were:** [Calc tools rewrite the Dossier's other calc files and drop hand-written text](https://github.com/capinaut/workspace/issues/127) is fixed first. A signed Thesis rests on its calc rows.

### Set-up

Unchanged from slice 2: one Host listening on loopback, a browser on the same machine, Claude Code, and CEEWire and Capinaut SEC through the gateway. The research folder needs a Mandate; step 2 offers the Harness Pack's examples when it has none.

## The path through it

The steps are in build order. Each is one or two build issues, used in the browser before the next starts.

### 1. Read a signed Thesis

Decided in [The Thesis tab: from the agent's draft to Sign and Revise](https://github.com/capinaut/workspace/issues/124).

1. **The Dossier gets a Thesis tab,** first in the row. It's the default tab when the Dossier has a signed Thesis, else Evidence is.
2. **A signed Thesis opens as one page,** in this order:
   - its version, the day it was signed, and "signed with 2 broken citations" when it was;
   - the verdict and conviction, then the price against the fair value range;
   - **Pillars**, **Kill criteria** with their status, the **strongest objection**, **Catalysts**;
   - the full prose;
   - what the agent asked, with the analyst's answers.
3. **Citations work as in a note.** A mark opens its source beside the page in the document viewer, and `Esc` closes it. Citation health and **Review flagged** (`⇧C`) cover the structured fields as well as the prose. On a signed version, the viewer doesn't offer fixes: those go in the next draft.
4. **The header shows a verdict badge** with the Mandate's name. The key-facts strip adds the verdict, the fair value range and the signed date of the Thesis in view.
5. **The selection menu works here too:** Ask a side question and Navigate to source.
6. **What can't be read is said.** A field the page can't read, or one a signed Thesis needs and doesn't have, is listed at the top of the page. Fields the format doesn't have are shown at the end, as written.

Chosen while building [#132](https://github.com/capinaut/workspace/issues/132):
- **Addresses:** `/dossiers/DUH/thesis`, with the open citation or Side question in the query as on a note. `/dossiers/DUH` opens the default tab, and stays on it if the Thesis is signed or deleted meanwhile.
- **Marks are numbered in the page's order,** fields first, so Kill criteria come before Catalysts whatever the order in the file.
- **A selection's actions work within one field, or in the prose.** Across two fields they're disabled and say so.
- **The Thesis is checked before the Dossier's notes,** since the Dossier opens on it.
- **A change to `thesis.md` while a session is running** can't be told from the session's own, so it's undone as one. The page says so, where what was written is, and to save it again if it was the analyst's. Sign in the app (step 5) won't have this.
- **The bar** is left out when its numbers can't be compared: one can't be read, or the currencies differ.

### 2. Draft a Thesis with the agent

Decided in [Sessions that aren't a Method](https://github.com/capinaut/workspace/issues/123). The full rules are in [Harness sessions](sessions.md#draft-a-thesis-and-propose-a-decision).

1. **Draft a Thesis** is on the empty Thesis tab and on a finished deep dive's Results. Without evidence notes it's disabled and says to run a Method first.
2. **The dialog** has the Mandate, the evidence notes the agent will read with their dates, and an optional box for instructions. It warns when a deep dive is running on the company.
3. **The Mandate picker** lists the research folder's `mandates/`. When there are none it offers to copy in the Harness Pack's examples. **New Mandate…** opens a new file in the note editor.
4. **The session writes only `proposals/`, `calcs/` and its own scratch files.** Evidence notes, drafts and signed files are refused, and a change that gets there through the shell is undone.
5. **It finishes before asking.** Each question goes in the proposal, with what the agent assumed and whether another answer could change the verdict.
6. **The Host checks the proposal before showing it.** When a required field is missing or the file can't be read, the agent gets one chance to fix it. After that, the tab says what's wrong.
7. **While it runs,** the tab shows "The agent is drafting…" with a link to the session. In the Sessions list it's "Draft a Thesis · Quality compounders". A finished one opens its proposal.

Chosen while building [#133](https://github.com/capinaut/workspace/issues/133):
- **Each session has a kind:** Method, Thesis draft, Decision proposal or Side question. What it may write, its name and how it opens follow from that. Sessions stored before this open as the Method or Side question they were.
- **What no session writes** is now also `thesis-<mandate-slug>.md` and `drafts/`, beside `thesis.md`, `history/`, `decisions/` and Field Notes.
- **Plain shell writes there are refused before they run,** as for Analyst notes, so the agent is told why.
- **What gets past that is undone whole,** added text too. It covers the signed files and drafts for every session, and evidence notes for a Thesis draft or a Decision proposal. An Analyst note or a Field Note still keeps what a session added to it.
- **Nothing written is lost:** what was undone is put in the Dossier's `.scratch/undone/`, and the session and the file's page say where. It can have been the analyst's own, saved in a text editor while the session's command ran.
- **When a deep dive runs at the same time,** a note changed by a shell command counts as the deep dive's, so a draft's session can't undo it.

Chosen while building [#134](https://github.com/capinaut/workspace/issues/134):
- **Mandates open in the note editor,** at `/mandates/<file>`, and the Host keeps their version history as it does a note's. They aren't among the Library's notes, and there is no Delete for them yet. The name asked for in **New Mandate…** goes in the front matter, which the editor doesn't show; to rename one, change `name` in its file.
- **The Host carries the two example Mandates,** so copying them in works without the Harness Pack installed. One already there by its file name stays as it is.
- **The Mandate is picked for the analyst only when it's clear which:** the signed Thesis's, the first in the Dossier's `mandates`, or the only one there is.
- **An evidence note's date** is the day its research goes up to (`research_cutoff`), or the day it was written.
- **The check asks for what the format requires of a signed Thesis,** but for the signing, and for `conviction`, `objection` and `questions` too. It runs when the agent is done: once to send it back, and again at the end. It also runs after each later message to the session, unless the analyst has accepted or dismissed the proposal.
- **A proposal is offered while its file says `status: proposed`.** One made with the Harness Pack outside Capinaut is offered too, with what's wrong with it listed on its page.
- **With no signed Thesis, the newest proposal shows on the tab.** With one, a line above it links to the proposal, which has an address of its own (`/dossiers/<id>/proposals/<file>`).
- **Citations in a proposal are checked** like a signed Thesis's. They aren't fixed there: a proposal stays as the agent wrote it. Its sources aren't offered in the cite picker.
- **The agent can't ask under Needs you** while it drafts. It's told to put the question in the proposal.
- **A Dossier made for a company whose folder already has notes** opens with them at once.

### 3. Go through the draft at the desk

Decided in [The Thesis tab](https://github.com/capinaut/workspace/issues/124) (variant C, the review desk) and [Thesis files on disk](https://github.com/capinaut/workspace/issues/122).

1. **A proposal and a draft open at the review desk.** A list on the left holds every item: the agent's questions, the call (verdict and conviction, valuation, strongest objection), Pillars, Kill criteria, Catalysts, and each section of the prose. The item in view sits on the right, above the sources it rests on. Problem citations come first.
2. **Keys:** `↵` marks the item as right and goes to the next open one. `E` edits it. `J` and `K` move.
3. **The list shows what's done:** ✓ for right, a purple ✎ for edited, and the mark of any problem citation. Above **Sign** it counts both: "12 of 32 reviewed", "1 citation to check". Reviewing everything isn't required.
4. **The analyst's first change makes their draft,** `drafts/thesis-<mandate-slug>.md`. The proposal stays as the agent wrote it. **Write from blank** makes an empty draft. Edits reach the file as a note's do, about 1 s after typing stops.
5. **Every field can be edited,** and Pillars, Kill criteria and Catalysts can be added and removed. A removed one's id is never used again. A prose section opens in the note editor, with the toolbar and the cite picker.
6. **"Suggested by the agent"** shows on a threshold the agent chose itself, until the analyst edits it or marks it right.
7. **Problem citations are fixed as in a note:** **Use this spot** or **Pick another source** in the document viewer's banner ([Slice 2, step 5](slice-2.md#5-fix-a-flagged-citation)). `[^` in a field opens the cite picker.
8. **Discard draft** asks first and leaves the proposal open. **Dismiss** closes a proposal, with an optional reason.

Chosen while building [#135](https://github.com/capinaut/workspace/issues/135):

- **The desk opens at the call,** or at the next open item after it. The start of the full case shows under the verdict.
- **The proposal's address shows the draft once there is one,** so the page doesn't change under the analyst. The draft has an address of its own too (`/dossiers/<id>/drafts/<file>`).
- **Opening a prose section to edit, and Fix it in your draft, make the draft.** Marking an item right doesn't. Marks made on the proposal carry into the draft.
- **Only what the analyst changes is recorded as theirs.** The words taken from the proposal stay the agent's in the draft's history.
- **A proposal for a Mandate that already has another draft can only be read,** compared, dismissed, or put in the draft's place (step 4). It links to that draft.
- **A blank draft** starts with three empty sections: the case, main risks, and what would change the verdict.
- **A discarded draft's versions stay in History.** Making one again for the same Mandate carries on from them. Restoring an older version brings back its fields too, not only its prose.
- **Ids of earlier signed versions aren't used again either.**
- **Editing pauses while the Host is away.** What was typed stays, and is saved once it's back.
- **Citations not checked yet are counted,** as "Checking 3 citations…". One whose source was just fixed shows as being checked, not as broken, in notes too.

### 4. Answer the agent, and redraft

Decided in [Sessions that aren't a Method](https://github.com/capinaut/workspace/issues/123).

1. **Each question is answered or skipped** at the desk. It shows what the agent assumed, and says so when another answer could change the verdict. Answers are kept in the draft and then in the signed version, skipped and open ones included, and carry over to the next version.
2. **Redraft with my answers** continues the same session. **Ask the agent for a new draft** opens the dialog again. With a draft there, the analyst picks **Start from the evidence** (the default) or **Build on my draft**; only the second lets the agent read it.
3. **Before the analyst has edited,** the new proposal replaces the old one, which stays in version history. Answers alone don't count as edits.
4. **Once they have,** it arrives beside the draft, which doesn't change. The desk offers **Compare**, **Replace my draft** and **Dismiss**. The answers are kept whichever is picked.
5. **Compare** lists only what differs, field by field and section by section: the draft on one side, the proposal on the other.

Chosen while building [#136](https://github.com/capinaut/workspace/issues/136):

- **Keys on a question:** `↵` opens its answer, `↵` again saves it and goes to the next open item, `S` skips it. An emptied answer makes the question open again, and a skip can be undone. In the list, an answered one has a purple ✓ and a skipped one a –. Both count as reviewed.
- **Redraft with my answers shows once there's an answer the agent's last proposal doesn't have.** It asks first, and says whether the new one will take the draft's place or come beside it.
- **A proposal the analyst has is never changed by the agent.** A new version is written to a file of its own, and the Host decides where it goes once it passes the check. So the analyst can go on with the draft meanwhile. A redraft that fails or is stopped changes nothing, and the tab says so.
- **When it replaces the old proposal,** it's put in the old one's file, whose History has the version before. The draft is made from it again, with the answers. An item marked right stays so if it still says the same.
- **A new draft from another session does the same:** it replaces the Mandate's waiting proposal until the analyst has edited.
- **A second redraft beside an edited draft replaces the first one,** if the analyst hasn't taken that one up.
- **Replace my draft** dismisses the proposal the draft was made from. The draft as it was stays in its History.
- **The Host puts the answers in the new proposal** if the agent left one out. An answered question it no longer asks is added back.
- **A message to a session whose proposal is ready** can lead to a new version too. It arrives by the same rules; if the agent only answers in its reply, nothing changes.
- **Without Build on my draft, the session is refused the Dossier's `drafts/`.** It's also refused the proposals the analyst has, to write.
- **Compare has an address of its own,** the proposal's with `?compare`. It matches Pillars, Kill criteria and Catalysts by id, compares sources by what they name rather than by label, lists those only one side cites and counts the rest, and marks the words that changed. Of the questions, it lists only new ones.

### 5. Sign

Decided in [Thesis files on disk](https://github.com/capinaut/workspace/issues/122), with the last warning from [The Thesis tab](https://github.com/capinaut/workspace/issues/124).

1. **Sign** (`⌘↵`) opens a dialog that says what will be signed: the Mandate, the version, the verdict and the fair value.
2. **It refuses only an incomplete Thesis:** no Mandate, verdict, Pillar, Kill criterion or valuation. A stated reason for having no fair value is enough.
3. **Problem citations need an explicit confirmation.** The dialog lists each one with its claim and a **Fix** link, and the button reads "Sign v1 with 2 broken citations". `⌘↵` doesn't press that button.
4. **It warns, without blocking,** when:
   - the strongest objection is empty;
   - the signed version changed since the draft began;
   - the prose states a different verdict or conviction than the fields.
5. **It also counts** the citations that can't be checked by nature, the suggested thresholds that signing accepts, and the questions still open.
6. **Signing writes,** all together or not at all:
   - the previous version, moved to `history/`;
   - the new file, with `signed_by`, `signed_at` and `citations_at_signing`. `signed_by` comes from `analyst:` in `capinaut.yaml`, asked for on the first Sign;
   - the proposal's `status: accepted`.

   Then the draft is removed. The Host records which version of each cited file the Thesis rests on.
7. **A signed file changes only through Sign.** A session's write is undone and noted on the session. Any other change on disk, such as the analyst's own in a text editor, shows as changed since signing, with **Sign as v2** and **Restore v1**.

Chosen while building [#137](https://github.com/capinaut/workspace/issues/137):

- **A proposal can be signed as it is,** without making a draft of it first.
- **Incomplete also covers** a Pillar, Kill criterion or Catalyst with nothing written, and a fair value with only one end. The dialog lists what's missing, with a link to the item to fill in.
- **Sign waits for the citation checks.** While any are running, the button says "Checking citations…". Every citation is checked again after an edit. That takes a second or two while the Host still has the sources in memory. After a Host starts, or some hours without a check, a long Thesis can take a minute or two.
- **`⌘↵` in the dialog signs only when there are no problem citations.**
- **What the format asks for beyond that is a warning,** listed with the others under "Look at this first".
- **The prose's own verdict is read only where it's stated as one:** in bold at the start of a paragraph, or after "Verdict:". Anything less certain gives no warning.
- **Who signs is asked once** and kept as `analyst:` in `capinaut.yaml`. The Host suggests a name when it has a person's.
- **Sign refuses a file name that's taken:** when the Mandate's own file name already holds a signed Thesis for another Mandate, which only a file put there by hand can cause.
- **A `thesis.md` the Host didn't sign:** one that says it's signed counts as the version before, and goes to `history/`. One that doesn't is replaced, after a warning.
- **The signed text and the versions of the cited files** are kept in the Host's data folder. That's how a change from outside is noticed, and what Restore puts back.
- **After a change from outside,** the header keeps the signed verdict and fair value, and the page below says "not signed". Restoring puts back the exact file.
- **A Host stopped while signing** finishes it at the next start, or undoes it if it can't.

### 6. Revise it

Decided in [Thesis files on disk](https://github.com/capinaut/workspace/issues/122) and [The Thesis tab](https://github.com/capinaut/workspace/issues/124).

1. **Edit as v2** opens the desk on a draft made from the signed version. **Revise with the agent** opens the Draft a Thesis dialog; its proposal says which version it was drafted against.
2. **The signed version stays live** until v2 is signed. The badge in the header gets a dot while a draft or proposal is waiting.
3. **Signed in the meantime:** a proposal drafted against v1 stays usable after v2 is signed. It's marked, and **Compare** shows it against v2.
4. **Older versions** open from the version list as the same page, read-only. What they cite opens as it was when they were signed.
5. **History** (`H`) is the note's History ([Slice 2, step 3](slice-2.md#3-go-back-through-a-notes-changes)), with each signed version as a milestone and the draft's sittings between them.

Chosen while building [#138](https://github.com/capinaut/workspace/issues/138):

- **`E` on the signed page is Edit as v2.** While there's a draft for the Mandate, the button is **Open your draft** instead. Neither shows while the file has changes made outside Sign: those are signed or put back first.
- **On a draft made from v1, what v1 says counts as reviewed.** Each item says "As signed in v1" until it's changed, and the desk counts "3 changed from v1" in place of "12 of 32 reviewed". Questions left open when v1 was signed are still open.
- **The dot on the badge** is purple for the analyst's draft and blue for the agent's proposal.
- **Compare with v1** is on the desk for a draft and a proposal, and on an earlier version, which it compares with the live one. Between the analyst's own versions it shows changed answers too.
- **An earlier version has its own address,** that of its file in `history/`. The page shows the text that was signed, even if that file has been changed since.
- **What it cites is read from version history.** A calc or note changed since opens as it was, says so, and links to that version in its own History. Provider documents open as they are: the Host keeps no copies of them.
- **Its citations say what was found when it was signed.** They aren't checked again.
- **A version signed by hand, or on another Host,** has no such record. What it cites opens as it is now, and the page says so.
- **History is the same list** at the desk, on the signed page and on earlier versions. It also has changes made to `thesis.md` outside Sign, and v1 being put back. Only the draft's own versions can be restored, while there is a draft.

### 7. Several Mandates

Decided in [Thesis files on disk](https://github.com/capinaut/workspace/issues/122).

1. **One Thesis per Mandate.** `thesis.md` is for the primary Mandate, `thesis-<mandate-slug>.md` for the others. A signed file is never renamed.
2. **The header has a badge per Mandate.** `M` goes to the next one, and clicking a badge picks it. The Thesis tab, the key facts and Log a Decision follow.
3. **A Mandate is added** from the badges or the Draft a Thesis dialog, which writes it to the Dossier's `mandates`.
4. **Two Mandates can be drafted at once,** within the Host's cap.

Chosen while building [#139](https://github.com/capinaut/workspace/issues/139):

- **The badges follow the order of `mandates`** in `dossier.md`, whose first one is the primary. A Mandate that has a Thesis, a draft or a waiting proposal gets a badge even when it isn't listed.
- **A signed Thesis keeps its file** when `mandates` is reordered or the primary changes. A new primary gets `thesis.md` only if that's free.
- **The badges are the switcher.** The one in view is outlined. Clicking it opens its Thesis, and clicking another picks that one without leaving the tab. `M` shows only with two or more.
- **Each badge has its own dot** for what's waiting: purple for the analyst's draft, blue for the agent's proposal or a draft under way. A Mandate with nothing signed says "Not signed".
- **The last one picked for a company stays picked** while the analyst goes elsewhere in the app, until the page is reloaded. The Evidence and Sessions tabs list everything, whichever is picked.
- **The Thesis tab shows one Mandate's work only:** its proposals, its draft and its versions. The others are at their badges.
- **Each Mandate's Thesis has an address of its own,** so a link opens the right one.
- **Add a Mandate** (the `+` after the badges) picks one of the research folder's or makes a new one. It only lists the Mandate and opens its empty Thesis tab, where a draft can be started. Starting a draft for a Mandate that isn't listed adds it at the end.
- **Earlier versions** of the others are in `history/thesis-<mandate-slug>-v<N>.md`.
- **A Side question** starts with the Thesis in view, whichever Mandate it's for.

### 8. Log a Decision

Decided in [Log a Decision, by hand and from the agent's proposal](https://github.com/capinaut/workspace/issues/125) (variant B, beside the Thesis) and [Thesis files on disk](https://github.com/capinaut/workspace/issues/122).

1. **Log a Decision** (`L`) opens a panel beside the signed Thesis, which stays readable. Clicking a Pillar or Kill criterion in the panel scrolls the Thesis to it. A source opened from either takes the panel's place, and `Esc` brings the panel back.
2. **The fields:** the action (buy, add, hold, trim, sell, watch), the size, the levels (buy below, take profit above, stop), the day it was decided, and the reason. The day can be in the past.
3. **The price** is the last close on or before that day, with its citation. The analyst can type their own, for example what they paid.
4. **The sums update as they type:** the gain to the low end of fair value, the loss to the stop, the ratio of the two, and the share of the portfolio at risk, both at the price and at the entry. They use the unrounded fair value, so they agree with the agent's.
5. **Sign needs an action, a reason, and a size** (no size for hold and watch). Every action but watch needs a signed Thesis. Problem citations need the same confirmation as on a Thesis.
6. **It warns, without blocking,** when:
   - the action goes against the verdict;
   - the entry is above the low end of fair value;
   - there's more to lose than to gain at the entry.
7. **Signing files it** as `decisions/<date>-<action>.md`, linked to the Thesis version live at that moment. `Esc` keeps an unsigned one as a draft; **Discard** drops it.
8. **Signed Decisions are listed in the Thesis,** under the verdict, newest first, until the Timeline arrives in slice 4. Each says which version it acted on, and opens in the panel. A watch logged without a signed Thesis shows at the desk.
9. **Correct it…** opens the form filled with the old values. Signing adds a new Decision that replaces the old one, which stays in the list, struck through.

### 9. Have the agent test a Decision

Decided in [Sessions that aren't a Method](https://github.com/capinaut/workspace/issues/123) and [Log a Decision](https://github.com/capinaut/workspace/issues/125).

1. **Propose a Decision** is in the panel, once there's an action. The analyst may add a size and levels first. The agent tests them against the Thesis and never makes up a size.
2. **The panel then shows** the reason the agent wrote, marked as the agent's until the analyst edits it, the result of each test, the Kill criteria as they stand today, what argues against it, and the agent's questions.
3. **A reason the analyst wrote is never replaced.** The agent's is offered beside it.
4. **After a change,** the panel says which levels the agent tested and whether the reason still quotes an old one. **Test again** continues the session with the new ones.
5. **Tested against v1, signed since:** the test stays usable, and the panel says so. The Decision links to the version live when it's signed.
6. **In the Sessions list** it's "Propose a Decision · Buy". A finished one opens the panel.

## The look in slice 3

- **The design direction applies** as before ([Design direction](design-direction.md)). Purple is the analyst's: an edited item, the entry level in the Decision panel.
- **Key hints show by default,** including `↵`, `E`, `J` and `K` at the desk.
- **Disconnected:** the desk and the Decision panel pause editing, as the note editor does, and Sign is disabled. What's typed stays on screen.

## Contract operations in slice 3

The operations of slices 1 and 2 stay.

| Kind | Operations |
| --- | --- |
| Subscriptions | a Dossier gains its Mandates, each with its live verdict, version and what's waiting; a Thesis: the signed version, the draft, the proposals and the running session; a Thesis as it was at a version; its Decisions and the Decision being drafted; the research folder's Mandates |
| Reads | what differs between two of a draft, a proposal and a signed version; what Sign would do: what's missing, the problem citations and the warnings; the price on a day |
| Commands | start a Thesis draft session, redraft, start a Decision test, test again; start a draft (from a proposal, a signed version or blank), edit it, mark an item right, answer a question, replace it with a proposal, discard it; dismiss a proposal; sign a Thesis; restore a signed version; create a Mandate, copy in the examples, add one to a Dossier; draft, sign and discard a Decision |

- **Session kinds become a tagged union:** Method (path, Playbooks), Thesis draft (Mandate, version drafted against, whether it reads the draft, proposal), Decision proposal (action, Thesis and version, proposal) and Side question. It replaces `methodPath: ""`, and stored records are read into it. A session's permissions follow from its kind.
- **Sign names what the analyst saw:** the draft's version and the problem citations they confirmed. If either changed since, the Host refuses and the dialog shows the new state.
- **Commands still never carry an author.** The Host adds who signed and from which device.

## Not in slice 3

- **Update Proposals, the Inbox and the Timeline:** slice 4. Until then, a session's write to a signed Thesis is undone rather than turned into an Update Proposal.
- **The Library's Mandate editor:** slice 5. Mandates are files, edited in the note editor.
- **Market cap, a valuation multiple and the Position** in the key-facts strip, and sizes checked against a Position: slice 5, with Coverage.
- **Conclusions that rest on a changed figure:** slice 7, tracked in [Conclusions that rest on a changed figure](https://github.com/capinaut/workspace/issues/55). **Memo export:** slice 7.
- **Checking dataset and web citations:** after v1, [Check citations of datasets and structured facts](https://github.com/capinaut/workspace/issues/40).
- **Not chosen in the prototypes:** the draft as a form or as one editable page; a signed Thesis at the desk; the Decision form as a dialog or at the desk; Decisions in a rail or their own tab.

### Chosen while writing this page

- **The key-facts strip in slice 3** holds the price, the verdict, the fair value range, the signed date and the citation counts. The rest waits for slice 5, which needs the same figures for Coverage.
- **The draft's own history isn't a second list.** Its sittings show in the Thesis's History, between the signed versions. They stay after Sign.
- **`L` logs a Decision,** as it already does in the [Inbox](inbox.md#urgent-proposals). The prototype used `D`, which is Dismiss there.
- **A citation on a field is judged like marks stacked after its text** ([What "verified" checks](notes-and-citations.md#what-verified-checks)): the first is checked against the field's figures, the others by their spot being there.
- **No analyst markers in a draft or a signed Thesis:** the whole file is the analyst's, as with an Analyst note. What they changed from the proposal comes from version history.
- **One Decision is drafted at a time** per Dossier.
- **What's marked right at the desk** is kept on the Host, not in the file.

### Left to choose while building

- **Where the Host gets the Harness Pack's example Mandates.**
- **The Thesis tab's addresses.**
- **The covered company for the done check,** if not DUH.

## After slice 3

[Slice 1's table](slice-1.md#after-slice-1) holds the order of the slices after it. Slice 4, monitoring and the Inbox, is planned after slice 3 is used.
