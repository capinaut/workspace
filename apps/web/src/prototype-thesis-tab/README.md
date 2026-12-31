# PROTOTYPE: the Thesis tab, from the agent's draft to Sign and Revise

Throwaway. Answers [The Thesis tab: from the agent's draft to Sign and Revise](https://github.com/capinaut/workspace/issues/124), a ticket of the map [Slice 3 spec: Thesis and sign-off](https://github.com/capinaut/workspace/issues/120). Never merged.

**The plan in one line:** three variants on the real Dossier's Thesis tab, switchable with `?variant=A|B|C` (or ← → and the black bar), over the real DUH and GOOGL proposals from #121. State is in memory; reloading resets it.

| Variant | Idea |
| --- | --- |
| **A · Form** | Boxes of inputs, the agent's questions on top, prose below, a Sign bar at the bottom that names each problem citation. |
| **B · Document** | Reads like a memo, edited in place. A rail beside it, **Before you sign**, lists citations to fix, questions and suggested thresholds; a citation opens there. |
| **C · Review desk** | One item at a time beside the evidence it rests on: Looks right (`↵`), edit (`E`), next (`J`), with progress towards Sign. |

**Jump to…** on the black bar puts the Thesis in any situation: no Thesis, drafting, edited draft, new proposal while there's a draft, signed, drafted against an older version, provider not reached.

## Verdict

**C · Review desk**, picked by the analyst on 2026-12-31. A · Form and B · Document are not going ahead as the drafting screen.

Still open: how a signed Thesis reads. The desk shows it one item at a time, with nothing left to review. Proposed, not yet agreed: a signed version opens as one page, like B without its rail, and **Revise** opens the desk.

Both are clickable: `/dossiers/DUH/thesis?variant=C&jump=5` opens a signed Thesis, and **Signed: One page / Desk** on the black bar switches between them.

## What's real and what isn't

- **Real:** the Theses, their sources and calculations, and the citation check's results (`make-data.py`).
- **From the agent's prose and replies, not its files:** the questions, strongest objections and suggested thresholds. The files predate #122.
- **Made up:** everything a redraft changes. GOOGL growth starts as signed.
- **Not wired:** the document viewer, citing another source, New Mandate…, Log a Decision (#125).

## Run

```sh
npm run build -w @capinaut/web
node apps/host/src/cli.ts start --port 7330 --data-dir <dir> --gateway-config <file> --research-folder <folder>
```

Then open `/dossiers/DUH/thesis?variant=A`.
