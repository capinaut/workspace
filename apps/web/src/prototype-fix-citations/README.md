# PROTOTYPE: fixing a flagged citation, the cite picker, citing from a document

Throwaway. Answers [Fixing a flagged citation, the cite picker and citing from a document](https://github.com/capinaut/workspace/issues/51), a ticket of the map [Slice 2 spec: write your own](https://github.com/capinaut/workspace/issues/47). Never merged.

## Verdict (2026-12-11)

**A · Fix in the banner wins**, tested by the analyst on DUH's real flagged citations (`c5` in the business-model note, `s9` in profitability-quality). Kept from A: the fix lives in the flagged banner, `⏎` previews, `⏎` again applies, `Esc` cancels, `P` opens the picker; the Cite card next to a selection, **Into this note** or **New Analyst note**. Added to A for the build:

- **The picker ranks by figure:** sources in the Dossier that contain the failing figure (e.g. "contains 617,636") come first, so the right fix is usually the top entry. This replaces C's per-source preview.
- **Go to next** (from B): after Apply, `⏎` moves to the next flagged citation in the note.
- **The reach line expands** to list the calcs and notes it changes.

What the build needs from the citation check, found here: judge each marker, not each footnote; record the spot it found (chunk-only documents included).

**The plan in one line:** three variants inside the real document viewer, on the real note route, switchable with `?variant=A|B|C` (or ← → and the black bar), over a real Dossier read from a running Host. Nothing is written: every fix lands in the **Would write** log at the bottom left, as the footnote lines it would change.

| Variant | Idea |
| --- | --- |
| **A · Fix in the banner** | The viewer's flagged banner grows into the fix. `⏎` previews the change, `⏎` again applies it. `P` opens the cite picker inside the banner. Selecting text in the document shows a small **Cite** card next to the selection. |
| **B · Fix queue** | Review flagged becomes a queue: what's wrong now on the left, numbered fixes on the right (**Use this spot** first, then sources from the Dossier), `1`–`9` to choose, `⏎` to apply and move on, `S` to skip. Selected passages collect in a **Quotes to cite** tray. |
| **C · Source block redline** | The source block itself is the surface: the change shows as a redline of its keys, with "N move / M stay" spelled out. **Pick another source** is a full-screen palette (`⌘P`) with a preview of each source block. Selecting text builds a draft source live, with a 500-character meter. |

All three follow [How Capinaut writes citations into a note](https://github.com/capinaut/workspace/issues/54): Use this spot replaces the locator whole; a fix moves only what fails; a fix in a calc file shows its reach; the analyst markers wrap whole footnote lines; quotes are stored as filed, 500 characters at most.

## Run

With a Host running (`npm run host`), from this folder's repo root:

```sh
npm run dev -w @capinaut/web     # Vite on :5173, passing /api and /ws to the Host
node apps/host/src/cli.ts link   # open the printed link with :5173 in place of :7317
```

Then open a note with a flagged citation and add `&variant=A` to the URL.

## Cases worth trying (slice 1's real Dossiers)

- **Use this spot with a page:** a provider citation "not at this locator" with a suggested page, cited by more than one marker (so it splits).
- **A calc whose source is in the calc file:** open a broken calc, the fix lands on the calc file's footnote and shows its reach (in the real data, one footnote backs 11 inputs: 7 fail and move, 4 still verify and stay, 12 calcs change).
- **Not found:** a broken provider citation with nothing to suggest, so Pick another source is the only fix.
- **Use this spot without a page:** a calc resting on a chunk-only source; the spot is the passage the check found.
- **Cite from a document:** open any document citation and select text, in the original column and then in the translation column.

## What it doesn't do

- **Per-marker results:** the check judges a footnote as a whole today; the prototype treats the mark you came from as the failing one, and for calc files infers failing inputs from which calcs the notes show as verified.
- **Where a chunk-only spot is:** the check doesn't record it yet, so the prototype writes `chunk_id=⟨the chunk the check found⟩`.
- **Inserting the marker** in the note: there is no editor until slice 2. The log says where it would go.
