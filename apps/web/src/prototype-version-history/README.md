# PROTOTYPE: version history, going back through a note's changes

Throwaway. Answers [Version history: going back through a note's changes](https://github.com/capinaut/workspace/issues/56), a ticket of the map [Slice 2 spec: write your own](https://github.com/capinaut/workspace/issues/47). Never merged.

## Verdict (2026-12-12)

**A · History beside the note wins**, chosen by the analyst from a recorded walkthrough: "simple, visible and clear about what happens". B's timeline was a nice touch but hard to navigate; C wasn't picked. The level of detail ("You edited 3 passages · studio-mac") is right for now.

**The plan in one line:** three variants on the real note route, switchable with `?variant=A|B|C` (or ← → and the black bar), over a real note read from a running Host, with a made-up history: the session's text, a change on disk, an analyst sitting, a later session. Restore adds a version in memory; nothing is written.

| Variant | Idea |
| --- | --- |
| **A · History beside the note** | The sources margin becomes **History of this note**: versions grouped by day, newest first, each in plain words with its writer's line (dotted agent, solid purple you, dashed disk). Click one and the note shows as it was, with what changed then tinted and "Was: …" under it; a bar says which version it is, with **Restore this version** and **Back to now**. |
| **B · Time slider** | A scrubber above the note, one dot per version from the first one to Now. Drag back in time and the note changes under it, with the same highlights. Restore and Now on the bar. |
| **C · Compare, like a redline** | The note stays as it is, with one line: "Changed 3 times since it was written · Compare versions". Compare is a separate full-screen place: versions on the left, a Word-style redline of any two on the right, only the changed lines unless **Whole note** is ticked. |

In all three: `[` and `]` step older and newer, `Esc` goes back to now; clicking a margin mark (A, B) opens the version that wrote that passage; changes to sources show in a "Sources changed in this version" box (A, B) or in the redline (C); **Simulate: deleted on disk** on the black bar shows what a note deleted outside Capinaut looks like.

## Run

With the Host running, from this folder's repo root:

```sh
npm run dev -w @capinaut/web -- --port 5174
node apps/host/src/cli.ts link   # open the printed link with :5174 in place of :7317
```

Then open `/dossiers/DUH/notes/2026-12-08-business-model.md?variant=A`.

## What it doesn't do

- **Real history:** the Host has no history RPC yet; the versions are string edits on today's text.
- **Citation health of a past version:** the health strip shows today's.
