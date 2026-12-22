# 0009. Notes are edited as their Markdown source, in CodeMirror 6 with live preview

- **Status:** Accepted, 2026-12-07
- **Sources:** [workspace#4](https://github.com/capinaut/workspace/issues/4) (research), [workspace#11](https://github.com/capinaut/workspace/issues/11) (decision), [workspace#10](https://github.com/capinaut/workspace/issues/10) (no copy in the editor)

The web UI edits every note (evidence notes, Analyst notes, Field Notes, Thesis prose) in **CodeMirror 6**, so **the stored text is the Markdown file itself**. The editor holds no copy of the note's data: each edit goes to the Host as a text change made against a known version, and the Host applies it to the note's Automerge text ([ADR 0010](0010-clients-hold-no-replica.md)). A Field Note being captured is the exception: it has no file until it's saved, so until then its text is only in the Client. Formatting is hidden except on the line with the cursor; citations, tables and chart blocks are drawn in place; a toolbar and shortcuts mean nobody needs to know Markdown. We chose this because research-folder files must stay byte-for-byte what harnesses read and write (the folder format's founding promise, SPEC §6.2), and CodeMirror is the steadier of the only two editors with an Automerge binding, so its text model matches what the Host stores.

## Considered options

- **ProseMirror / TipTap rich text** (`@automerge/prosemirror`): feels more like a word processor, but stores rich-text spans rather than Markdown, its Markdown serialisers make no fidelity promise, and its Automerge binding is beta with open bugs on exactly the inline nodes citations need (reload, merge, schema violations).
- **BlockNote, Lexical, Milkdown**: Yjs-only collaboration (no Automerge binding); BlockNote's Markdown is "lossy" by its own docs.

## Consequences

- We write the footnote parsing and citation widgets ourselves (`@lezer/markdown` has no footnote extension; the `key=value` source block grammar is Capinaut's own).
- Formatting is limited to what plain Markdown stores: no per-text fonts, sizes, colours or underline; font and size are per-device reading settings.
- Analyst-edited passages carry invisible markers on disk for the agent's benefit, but authorship always comes from version history; markers a harness writes are discarded and flagged.
