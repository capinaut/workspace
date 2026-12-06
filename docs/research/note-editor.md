# Which note editor works with Automerge, citations and Markdown

Research for [capinaut/workspace#4](https://github.com/capinaut/workspace/issues/4) (map: [#2](https://github.com/capinaut/workspace/issues/2)). Facts only; the editing model is decided elsewhere (G4).

- **Checked:** 2026-12-06, against npm registry metadata, GitHub repositories (files, issues, releases), published package contents and official documentation. Versions and dates below are as of that day.
- **Question:** which editor fits Capinaut's notes (Markdown files in the research folder, synced as Automerge documents through automerge-repo on Hosts; [ADR 0003](../adr/0003-one-typescript-engine-automerge-on-hosts.md), [SPEC §3.3](../../SPEC.md#33-data-model-and-sync)). Compared: ProseMirror and TipTap, CodeMirror 6, BlockNote, Lexical, and Milkdown as the alternative.
- **Criteria:** an Automerge binding and how mature it is; custom inline nodes for footnote citations and calc references; fenced JSON chart blocks; lossless Markdown round-trip; telling analyst edits from agent edits; licence.

## 1. What the editor has to handle

These requirements come from the Harness Pack's normative format, [`FORMAT.md`](https://github.com/capinaut/harness-pack/blob/main/FORMAT.md), which the founding spec names as the reference ([SPEC §6.2–6.3](../../SPEC.md#62-research-folder-format-v0)). The example evidence note is [`examples/research/dossiers/EXB/notes/2026-11-21-capital-leverage-solvency.md`](https://github.com/capinaut/harness-pack/blob/main/examples/research/dossiers/EXB/notes/2026-11-21-capital-leverage-solvency.md).

- **YAML front matter** begins every file (`kind`, `written_by: agent | analyst`, `status`, …). Tools MUST keep unknown keys in `capinaut.yaml` (FORMAT §1, §1.1).
- **Citation markers** are GFM-style footnote references placed right after a figure, for example `4.1%[^s12]` or `[^s12][^s13]`. A label matches `[A-Za-z0-9][A-Za-z0-9_-]*` and its prefix gives its kind (`s`, `w`, `n`, `a`, `c`, `x`) (FORMAT §4.1). In the example note, markers also sit inside **GFM table cells** (`| CET1 ratio (reported) | 16.2% | reported | [^s5] |`).
- **Footnote definitions** go at the end of the file, one per line. Each is a semicolon-separated `key=value` list in a fixed key order. Values can be bare, `"quoted"` or `` `backticked` `` JSON. A definition MAY continue onto lines indented four spaces (FORMAT §4.2). The first key sets the kind: `provider`, `note`, `analyst` or `calc` (FORMAT §4.2–4.3).
- **Calc references** are footnotes too: `[^c3]: calc=calcs/<file>.md#c3; title="…"`. The `#c3` anchor resolves to a row of the calc file's Inputs or Calculations table, whose `id` cell is `c3`. Calc files are Markdown tables plus footnotes (FORMAT §4.3–4.4).
- **Chart blocks** are "a fenced JSON chart spec in a note whose data points cite source blocks or calc ids". The JSON schema is still **Open** ([SPEC §3.13](../../SPEC.md#313-chart-blocks-481)).
- **Agent edits** to evidence notes are "applied directly and marked as written by the agent". "Every change is an operation recording who, when and which device" ([SPEC §3.3](../../SPEC.md#33-data-model-and-sync)). Harness edits to research-folder files "come back in as operations" (SPEC §3.3, §6.2).

## 2. What Automerge itself provides (applies to every option)

### 2.1 Text and rich text

- **Text** is edited with `splice`, or with `updateText`, which "will calculate a diff between the current value and the new value and then convert that diff into calls to splice … This is an experimental API … @beta" ([`implementation.d.ts`, @automerge/automerge 3.5.0](https://unpkg.com/@automerge/automerge@3.5.0/dist/implementation.d.ts)).
- **Rich text** is "a sequence of characters with block markers appearing inline with the text, and inline formatting spans overlaid on the whole sequence". The API is `spans`, `block`, `splitBlock`, `joinBlock`, `updateBlock`, `updateSpans`, `mark`, `unmark` and `marks` (same file). `updateSpans` "does not yet update the formatting spans of the text, just the block structure" ([Automerge docs: rich text](https://automerge.org/docs/reference/documents/rich-text/)).
- **Mark values** must be primitives: `string | number | null | boolean | Date | Uint8Array` ([`types.d.ts`](https://unpkg.com/@automerge/automerge@3.5.0/dist/types.d.ts)). The `expand` options are `"before" | "after" | "both" | "none"` ([`wasm_types.d.ts`](https://unpkg.com/@automerge/automerge@3.5.0/dist/wasm_types.d.ts)).
- **The rich text schema** defines these standard blocks: `paragraph`, `heading` (`level`), `code-block` (optional `language`), `blockquote`, `ordered-list-item`, `unordered-list-item` and `image` (`isEmbed: true`). It has no table or footnote block. Application-specific names should start with `__ext__`, and unknown blocks, marks and embeds should survive a round trip through the editor ([Automerge docs: rich text schema](https://automerge.org/docs/reference/under-the-hood/rich-text-schema/)).

### 2.2 History and attribution

- **Per-change metadata.** Each change records `actor`, `author` (string or null), `seq`, `startOp`, `time`, `message`, `deps` and `hash`. This metadata is returned by `getChangesMetaSince(doc, heads)`, `inspectChange` and `decodeChange` ([`wasm_types.d.ts` `DecodedChange` / `ChangeMetadata`](https://unpkg.com/@automerge/automerge@3.5.0/dist/wasm_types.d.ts); [`implementation.d.ts`](https://unpkg.com/@automerge/automerge@3.5.0/dist/implementation.d.ts)).
- **Change options** are `message` and `time`. `time` is "purely advisory, not used in conflict resolution" (`ChangeOptions` in [`implementation.d.ts`](https://unpkg.com/@automerge/automerge@3.5.0/dist/implementation.d.ts)).
- **Author** is new in 3.5.0, released 2026-09-16 ([npm registry](https://registry.npmjs.org/@automerge/automerge)). The changelog says: "It is now possible to add metadata to a change which identifies the 'author' of the change. This is an opaque (from Automerge's perspective) hex string", readable with `getAuthor` and `getAuthors` ([CHANGELOG](https://github.com/automerge/automerge/blob/main/javascript/CHANGELOG.md)). The author is set through `InitOptions.author` on `init` or `load`. Related functions are `getAuthorForActor` and `getActorsForAuthor` ([`implementation.d.ts`](https://unpkg.com/@automerge/automerge@3.5.0/dist/implementation.d.ts)). In the unreleased changelog section, "The local author is fixed at creation or load. Use an authored `clone` to write with another identity" ([CHANGELOG](https://github.com/automerge/automerge/blob/main/javascript/CHANGELOG.md)).
- **Signing.** Ed25519 signing and verification of changes per actor–author pair was merged on 2026-11-26 in [automerge#1742 "Automerge Attestation"](https://github.com/automerge/automerge/pull/1742). It is listed as an "experimental required signing mode" under Unreleased ([CHANGELOG](https://github.com/automerge/automerge/blob/main/javascript/CHANGELOG.md)).
- **Going back in time.** `view(doc, heads)` gives the document at given heads, and `diff(doc, before, after)` returns patches between two sets of heads. `getHistory` is marked `@hidden` ([`implementation.d.ts`](https://unpkg.com/@automerge/automerge@3.5.0/dist/implementation.d.ts)). The 3.5.0 type declarations contain no per-character "blame" or attribution API: a search for `attribut` or `blame` in the `.d.ts` files finds nothing. To attribute characters, an application has to combine change metadata with `diff` itself.
- **automerge-repo does not expose author.** In the published `@automerge/automerge-repo@2.5.0`, `DocHandle.change(callback, options?: A.ChangeOptions)` accepts only message and time ([`DocHandle.d.ts`](https://unpkg.com/@automerge/automerge-repo@2.5.0/dist/DocHandle.d.ts)). The handle builds documents with `A.init()` and no actor or author argument ([`DocHandle.js`](https://unpkg.com/@automerge/automerge-repo@2.5.0/dist/DocHandle.js)). `RepoConfig` has no actor or author option ([`Repo.d.ts`](https://unpkg.com/@automerge/automerge-repo@2.5.0/dist/Repo.d.ts); same for [`Repo.ts` on main](https://github.com/automerge/automerge-repo/blob/main/packages/automerge-repo/src/Repo.ts)). The registry has an `authors` dist-tag (`2.7.0-authors.1`, 2026-07-03) built from the [`authors` branch](https://github.com/automerge/automerge-repo/tree/authors), which includes a commit "Add automerge signing API" ([registry](https://registry.npmjs.org/@automerge/automerge-repo)). The `latest` tag points at `2.6.0-alpha.3`. The last non-prerelease is `2.5.6` (2026-05-18) (same source).

## 3. Automerge editor bindings

Both bindings live under the `automerge` GitHub organisation. Their npm maintainers are the Automerge core team: pvh, martinkl, orionhenry and memorythought ([registry: prosemirror](https://registry.npmjs.org/@automerge/prosemirror), [registry: codemirror](https://registry.npmjs.org/@automerge/automerge-codemirror)). Recent commits to both are by alexjg ([prosemirror commits](https://github.com/automerge/automerge-prosemirror/commits/main), [codemirror commits](https://github.com/automerge/automerge-codemirror/commits/main)).

### 3.1 `@automerge/prosemirror` (ProseMirror)

- **Version** `0.2.0`, released 2026-02-25. Before that: `0.2.0-alpha.0` (2025-08-06), `0.1.0` (2025-07-29) and `0.0.13` (2024-10-04) ([releases](https://github.com/automerge/automerge-prosemirror/releases), [registry](https://registry.npmjs.org/@automerge/prosemirror)). The licence is MIT in `package.json` ([package.json](https://github.com/automerge/automerge-prosemirror/blob/main/package.json)). The repository has no LICENSE file and GitHub detects none ([repo root](https://github.com/automerge/automerge-prosemirror)).
- **Activity:** 131 stars and 24 open issues. The last push to the default branch was the 0.2.0 release on 2026-02-25 ([repo](https://github.com/automerge/automerge-prosemirror)).
- **Status:** "This plugin is beta quality software. The API will probably change a bit before a stable release and there are bugs, but it also works reasonably well." ([README](https://github.com/automerge/automerge-prosemirror#status))
- **Model.** The binding maps a ProseMirror schema onto the Automerge rich text schema (§2.1) through a `SchemaAdapter`. Each node or mark spec gets an `automerge` key: `block`, `within`, `isEmbed`, `attrParsers`, `unknownBlock` for nodes, and `markName` and `parsers` for marks. Marks with structured attributes are stored as JSON strings because "marks cannot store complex content on the mark value in automerge" ([README: Schema Mapping](https://github.com/automerge/automerge-prosemirror#schema-mapping)). `init(handle, path)` returns `{ schema, pmDoc, plugin }` ([README: Example](https://github.com/automerge/automerge-prosemirror#example)).
- **Default schema.** The bundled `basicSchema` defines `doc`, `paragraph`, `blockquote`, `horizontal_rule`, `heading`, `code_block`, `text`, `image`, `ordered_list`, `bullet_list`, `list_item` and `aside`, with marks `link`, `em`, `strong` and `code`. It has no table or footnote node ([basicSchema.ts](https://github.com/automerge/automerge-prosemirror/blob/main/src/basicSchema.ts)).
- **Inline nodes.** `0.2.0-alpha.0` added "Allow mapping ProseMirror inline nodes to automerge blocks" ([CHANGELOG](https://github.com/automerge/automerge-prosemirror/blob/main/CHANGELOG.md)). Open issues against inline nodes:
  - [#30](https://github.com/automerge/automerge-prosemirror/issues/30) "group: 'inline' nodes are incorrectly restored after reloading". A maintainer comment says `isEmbed` "produces a leaf node, whereas what we want to do is produce an inline node". A later comment says inconsistencies remain after upgrading to `0.2.0-alpha.0`.
  - [#47](https://github.com/automerge/automerge-prosemirror/issues/47) "group: 'inline' nodes produce different prosemirror docs after reloading", opened 2025-12-01 with no comments.
- **Other open issues:**
  - Concurrent merges that break the schema: [#41](https://github.com/automerge/automerge-prosemirror/issues/41) "Merged content can violate the schema".
  - Merged nodes: [#42](https://github.com/automerge/automerge-prosemirror/issues/42) "Adjacent nodes of the same type get merged in transit".
  - Deletion across blocks: [#44](https://github.com/automerge/automerge-prosemirror/issues/44).
  - Nested lists edited concurrently: [#38](https://github.com/automerge/automerge-prosemirror/issues/38).
  - Attributes dropped on `within` mappings: [#59](https://github.com/automerge/automerge-prosemirror/issues/59).
  - Marks with rich attributes: [#1](https://github.com/automerge/automerge-prosemirror/issues/1), open since 2023.
- **Change calls.** The plugin calls `handle.change((doc) => …)` with no options, so it attaches no change message ([syncPlugin.ts](https://github.com/automerge/automerge-prosemirror/blob/main/src/syncPlugin.ts)). The `DocHandle` it expects is a structural type: `doc()`, `change(fn)`, `on`, `off` ([`DocHandle.d.ts` in 0.2.0](https://unpkg.com/@automerge/prosemirror@0.2.0/dist/DocHandle.d.ts)).
- **Markdown.** The Automerge document holds rich text spans, not Markdown source. The binding has no Markdown parser or serialiser; its dependencies are only `prosemirror-*`, `@automerge/automerge` and `ordered-map` ([registry](https://registry.npmjs.org/@automerge/prosemirror)).

### 3.2 `@automerge/automerge-codemirror` (CodeMirror 6)

- **Version** `0.2.0`, released 2025-07-21; its only change was "Update the automerge dependency to 3.0.0". `0.1.0` came out on 2025-05-19 ([CHANGELOG](https://github.com/automerge/automerge-codemirror/blob/main/CHANGELOG.md), [registry](https://registry.npmjs.org/@automerge/automerge-codemirror)). The licence is MIT in `package.json`. The repository has no LICENSE file ([repo](https://github.com/automerge/automerge-codemirror)).
- **Activity:** 41 stars and 2 open issues: [#17](https://github.com/automerge/automerge-codemirror/issues/17) "Inscrutable error if you try to edit an immutable string" and [#9](https://github.com/automerge/automerge-codemirror/issues/9) "Add documentation?" ([issues](https://github.com/automerge/automerge-codemirror/issues)).
- **Model.** `automergeSyncPlugin({ handle, path })` binds an editor to one Automerge string ([README](https://github.com/automerge/automerge-codemirror#example)). Each editor change becomes `A.splice(doc, path, from, deleteCount, inserted)` inside `handle.change(…)`, with no change options ([codeMirrorToAm.ts](https://github.com/automerge/automerge-codemirror/blob/main/src/codeMirrorToAm.ts)). Incoming Automerge `splice` patches become CodeMirror transactions ([`amToCodemirror.js` in 0.2.0](https://unpkg.com/@automerge/automerge-codemirror@0.2.0/dist/amToCodemirror.js)).
- **Markdown.** The Automerge string is the Markdown source text itself.
- **Precedent:** Ink & Switch's [tiny-essay-editor](https://github.com/inkandswitch/tiny-essay-editor) is "a simple collaborative Markdown editor … with inline format preview and inline commenting". It is built on automerge-repo and uses "Codemirror for markdown editing UI, and automerge-codemirror to connect to Codemirror". Its README calls it "primarily intended for internal use at Ink & Switch". The last push was 2024-07-15.

### 3.3 Other editors

- **No official binding.** The npm registry and GitHub (searched 2026-12-06 for "automerge tiptap/blocknote/lexical/milkdown") show no Automerge binding for TipTap, BlockNote, Lexical or Milkdown from those projects or from the Automerge organisation. The only hit was a personal repo with 0 stars (`rohankshah/automerge-lexical-plugin`).
- **BlockNote:** a maintainer answered a request to replace Yjs by saying that "Implementing your own collaboration could already be done with a low-level Prosemirror plugin, but that's not trivial", and closed the issue on 2025-06-23 ([BlockNote#1720](https://github.com/TypeCellOS/BlockNote/issues/1720)).
- **Lexical:** the author of an experimental Lexical–Automerge plugin concluded "the best path would be to implement my own editor" ([lexical#5154](https://github.com/meta/lexical/issues/5154), closed 2023-10-24).

## 4. The editors

### 4.1 ProseMirror (and TipTap on top of it)

**ProseMirror**

- **Package and licence:** `prosemirror-model` is at 1.25.13, MIT, with one npm maintainer (marijn). Its repository URL now points to `code.haverbeke.berlin` ([registry](https://registry.npmjs.org/prosemirror-model)). The GitHub repository `ProseMirror/prosemirror` is archived ([repo](https://github.com/ProseMirror/prosemirror)). The prosemirror-markdown README says it "has moved to https://code.haverbeke.berlin/prosemirror/prosemirror-markdown" ([prosemirror-markdown](https://github.com/ProseMirror/prosemirror-markdown)).
- **Inline nodes:** the official footnote example models a footnote as `inline: true, group: "inline", content: "text*", atom: true`, edited in a nested editor through a custom node view ([ProseMirror footnote example](https://prosemirror.net/examples/footnote/)).
- **Markdown:** `prosemirror-markdown` 1.14.1 depends on `markdown-it` ([registry](https://registry.npmjs.org/prosemirror-markdown)). Its schema "corresponds to the document schema used by CommonMark". The default parser handles "unextended CommonMark, without inline HTML". Other tokens are added through a `tokens` mapping. The README makes no round-trip or formatting-preservation claim and has no footnote or table nodes ([README](https://github.com/ProseMirror/prosemirror-markdown)).

**TipTap**

- **Package and licence:** `@tiptap/core` is at 3.35.1, MIT ([registry](https://registry.npmjs.org/@tiptap/core), [LICENSE](https://github.com/ueberdosis/tiptap/blob/main/LICENSE.md)), with 39k stars ([repo](https://github.com/ueberdosis/tiptap)). "Pro Extensions need a valid subscription"; they cover "collaborative editing, commenting, versioning, document conversion and AI" ([README](https://github.com/ueberdosis/tiptap#editor-pro-extensions)).
- **Custom nodes** take `inline`, `group`, `atom` and `addNodeView` ([TipTap: create a node](https://tiptap.dev/docs/editor/extensions/custom-extensions/create-new/node)). Extensions can add raw ProseMirror plugins ("You can add ProseMirror plugins to your extension") ([TipTap: create an extension](https://tiptap.dev/docs/editor/extensions/custom-extensions/create-new/extension)).
- **Collaboration:** `@tiptap/extension-collaboration` depends on `yjs` and `@tiptap/y-tiptap` ([registry](https://registry.npmjs.org/@tiptap/extension-collaboration)). Its docs mention no other sync backend ([TipTap: collaboration](https://tiptap.dev/docs/editor/extensions/functionality/collaboration)).
- **Markdown:** `@tiptap/markdown` (3.35.1, dependency `marked`) is tagged **Beta** ("can be subject to change") and offers "bidirectional Markdown support". The docs warn: "Include all needed extensions or content may be lost". They also say Markdown tables allow one child node per cell and do not mention footnotes ([TipTap: Markdown](https://tiptap.dev/docs/editor/markdown); [basic usage](https://tiptap.dev/docs/editor/markdown/getting-started/basic-usage)). Custom syntax is added per extension with `markdownTokenizer` (inline or block level), `parseMarkdown` and `renderMarkdown` ([TipTap: custom tokenizer](https://tiptap.dev/docs/editor/markdown/advanced-usage/custom-tokenizer)). No footnote extension is among the official packages ([packages/](https://github.com/ueberdosis/tiptap/tree/main/packages)).
- **Automerge:** none. TipTap builds its schema from extensions, while `@automerge/prosemirror` returns a schema from its `SchemaAdapter` (§3.1). No primary source documents using the two together.

### 4.2 CodeMirror 6

- **Packages and licence:** `@codemirror/view` 6.44.2 and `@codemirror/state` 6.7.6, MIT, with one npm maintainer (marijn). Repository URLs point to `code.haverbeke.berlin` ([registry: view](https://registry.npmjs.org/@codemirror/view), [registry: state](https://registry.npmjs.org/@codemirror/state)). The GitHub `codemirror/dev` repository is archived ([repo](https://github.com/codemirror/dev)).
- **Editing model:** a plain-text editor, so the document is the Markdown source. Rendering on top of the source is done with decorations. "Replacing decorations hide a stretch of content" and can show "a widget instead of the replaced text". `EditorView.atomicRanges` "will make sure cursor motion skips the ranges in that set" ([CodeMirror: decorations example](https://codemirror.net/examples/decoration/)).
- **Markdown parsing:** `@codemirror/lang-markdown` 6.5.3 parses with `@lezer/markdown` 1.8.3. Its `codeLanguages` option picks a nested language for fenced code from the info string ([`index.d.ts`](https://unpkg.com/@codemirror/lang-markdown@6.5.3/dist/index.d.ts)). `@lezer/markdown` ships `GFM`, `Table`, `TaskList`, `Strikethrough`, `Autolink`, `Subscript`, `Superscript` and `Emoji`, but no footnote extension. New syntax is added through `MarkdownConfig` (`defineNodes`, `parseBlock`, `parseInline`, `wrap`) ([`@lezer/markdown` `index.d.ts`](https://unpkg.com/@lezer/markdown@1.8.3/dist/index.d.ts)).
- **Automerge:** the binding in §3.2.

### 4.3 BlockNote

- **Package and licence:**
  - `@blocknote/core` and `@blocknote/react` are at 0.57.1 (pre-1.0), released 2026-12-06 ([registry](https://registry.npmjs.org/@blocknote/core)).
  - Licence: "The majority of BlockNote is licensed under the MPL-2.0 license". The `@blocknote/xl-*` packages "are licensed under the GPL-3.0", with a commercial licence available ([README](https://github.com/TypeCellOS/BlockNote#readme)). On npm, `xl-ai`, `xl-pdf-exporter`, `xl-docx-exporter`, `xl-odt-exporter`, `xl-email-exporter` and `xl-multi-column` are `GPL-3.0 OR PROPRIETARY`, and `core`, `react`, `server-util` and `code-block` are `MPL-2.0` ([registry](https://registry.npmjs.org/@blocknote/xl-multi-column)).
  - The repository has a `CLA.md` ([repo](https://github.com/TypeCellOS/BlockNote)).
- **Built on** ProseMirror and TipTap ([README](https://github.com/TypeCellOS/BlockNote#readme)). `@blocknote/core` lists `yjs`, `y-prosemirror` and `y-protocols` (and their `@y/*` v14 counterparts) as optional peer dependencies ([registry](https://registry.npmjs.org/@blocknote/core)).
- **Collaboration:** "BlockNote uses Yjs for this". Every documented provider is a Yjs provider ([BlockNote: real-time collaboration](https://www.blocknotejs.org/docs/collaboration/real-time-collaboration)).
- **Custom inline content:** `createReactInlineContentSpec` with `type`, `propSchema` and `content: "styled" | "plain" | "none"`. The mention example uses `content: "none"` ([BlockNote: custom inline content](https://www.blocknotejs.org/docs/features/custom-schemas/custom-inline-content)).
- **Markdown:** "The functions to export to Markdown are considered 'lossy'". `blocksToMarkdownLossy` un-nests the children of non-list blocks and drops some styles. The lossless format is `JSON.stringify(editor.document)` ([BlockNote: Markdown export](https://www.blocknotejs.org/docs/features/export/markdown)). Import through `tryParseMarkdownToBlocks` is also "lossy" ([BlockNote: Markdown import](https://www.blocknotejs.org/docs/features/import/markdown)).

### 4.4 Lexical

- **Package and licence:** `lexical` 0.54.0 (pre-1.0), MIT. The npm repository URL is `github.com/meta/lexical` ([registry](https://registry.npmjs.org/lexical), [LICENSE](https://github.com/meta/lexical/blob/main/LICENSE)), with 24k stars ([repo](https://github.com/meta/lexical)).
- **Custom nodes:** `DecoratorNode` is a "Wrapper node to insert arbitrary view (component) inside the editor". `ElementNode` "can be block level … or inline" ([Lexical: nodes](https://lexical.dev/docs/concepts/nodes)).
- **Collaboration** is built "on top of the Yjs bindings provided by `@lexical/yjs`", with a separate Yjs 14 binding `@lexical/y`. No non-Yjs backend is mentioned ([Lexical: collaboration](https://lexical.dev/docs/collaboration/react)).
- **Markdown:** `$convertFromMarkdownString` and `$convertToMarkdownString` take an explicit transformer list (element, text-format, text-match, plus a multiline-element bundle). The docs describe escaping rules but make no round-trip claim. They do not mention footnotes, and the built-in list has no table transformer ([Lexical: @lexical/markdown](https://lexical.dev/docs/packages/lexical-markdown)).

### 4.5 Milkdown (alternative)

- **Package and licence:** `@milkdown/kit` 7.24.0, MIT, with one npm maintainer (mirone) ([registry](https://registry.npmjs.org/@milkdown/kit), [LICENSE](https://github.com/Milkdown/milkdown/blob/main/LICENSE)). 12k stars, 28 open issues ([repo](https://github.com/Milkdown/milkdown)).
- **Built on** ProseMirror, with remark for Markdown. `@milkdown/core` depends on `unified`, `remark-parse` and `remark-stringify`, and `@milkdown/transformer` on `remark` and `mdast-util-to-markdown` ([registry: core](https://registry.npmjs.org/@milkdown/core), [registry: transformer](https://registry.npmjs.org/@milkdown/transformer)).
- **Footnotes:** `@milkdown/preset-gfm` (depends on `remark-gfm`) defines `footnote_reference` (`inline: true`, `atom: true`, attribute `label`, mapped to and from mdast `footnoteReference`) and `footnote_definition` nodes ([reference.ts](https://github.com/Milkdown/milkdown/blob/main/packages/plugins/preset-gfm/src/node/footnote/reference.ts)).
- **Collaboration:** `@milkdown/plugin-collab` has peer dependencies `yjs`, `y-protocols` and `y-prosemirror` ([registry](https://registry.npmjs.org/@milkdown/plugin-collab)).
- **Automerge:** none.

## 5. Criterion by criterion

### 5.1 Automerge binding maturity

- **Official bindings exist only for ProseMirror (`@automerge/prosemirror` 0.2.0, self-described beta) and CodeMirror 6 (`@automerge/automerge-codemirror` 0.2.0).** Both are below 1.0 and maintained by the Automerge team (§3).
- The ProseMirror binding has open issues on inline-node reload, on schema violations after merges, and on cross-block deletion (§3.1). The CodeMirror binding syncs one string with `splice` and has two open issues (§3.2).
- TipTap, BlockNote, Lexical and Milkdown document only Yjs collaboration (§4).
- automerge-repo's newest `latest` tag is a prerelease (`2.6.0-alpha.3`). The newest non-prerelease is `2.5.6` (§2.2).

### 5.2 Footnote citations and calc references as inline nodes

- **ProseMirror family** (ProseMirror, TipTap, BlockNote, Milkdown): custom inline atom nodes are a documented feature (§4.1, §4.3, §4.5). Milkdown ships GFM footnote reference and definition nodes. Two constraints apply when syncing through `@automerge/prosemirror`:
  - An inline node must be mapped to an Automerge block marker (new in 0.2.0-alpha.0, with open reload issues #30 and #47), or held as a mark whose value is a primitive or JSON string (§2.1, §3.1).
  - The Automerge rich text schema has no footnote or table type, so both would be `__ext__` types (§2.1).
- **CodeMirror 6:** `[^s12]` stays as text in the Automerge string. Showing it as a chip or pill is a replacing decoration with a widget, plus `atomicRanges` (§4.2). `@lezer/markdown` has no footnote parser, so recognising `[^label]` and the definition grammar takes a `MarkdownConfig` inline or block parser, or a separate scan (§4.2).
- **Lexical:** `DecoratorNode` or an inline `ElementNode` (§4.4).
- **For every editor:** calc references are ordinary footnotes whose definition starts with `calc=` (FORMAT §4.3). The semicolon `key=value` grammar of definitions is Capinaut's own (FORMAT §4.2), so no editor parses it out of the box.

### 5.3 Fenced JSON chart blocks

- **ProseMirror family:** a code block node with a language attribute plus a node view. The Automerge rich text schema's `code-block` takes an optional `language` attribute (§2.1).
- **CodeMirror 6:** the fence stays as text. `codeLanguages` can give the fenced block a JSON language, and a block widget decoration could draw the chart (§4.2).
- **BlockNote:** custom blocks. Markdown export is lossy (§4.3).
- **Either way:** the chart spec schema is Open (SPEC §3.13).

### 5.4 Lossless Markdown round-trip

- **CodeMirror 6 + `automerge-codemirror`:** the Automerge string *is* the file's text (§3.2), so the research folder copy can be written byte for byte. Harness edits made on disk can be applied with `updateText` (diff-based, beta) (§2.1).
- **ProseMirror-based editors:** the stored form is a node tree (rich text spans in Automerge), and Markdown is produced by a serialiser:
  - `prosemirror-markdown` makes no fidelity claim (§4.1).
  - `@tiptap/markdown` is beta and warns that content may be lost without the right extensions (§4.1).
  - BlockNote calls its Markdown import and export "lossy" (§4.3).
  - Lexical documents escaping rules but no round-trip guarantee (§4.4).
  - Milkdown serialises through remark (§4.5); no fidelity statement was found in its packages or README.
- **Front matter, tables, definitions:** none of the cited Markdown documentation for these editors mentions YAML front matter. GFM tables with footnote markers in cells and multi-line footnote definitions (FORMAT §4.2) also need explicit schema support in each of them.

### 5.5 Analyst vs agent attribution

- **What Automerge records:** per change, `actor`, `time`, `message` and (from 3.5.0) an opaque `author`. Signed changes are experimental and unreleased. There is no built-in per-character attribution, but `diff` and `view` between heads are available (§2.2).
- **What automerge-repo 2.5.x passes on:** `DocHandle.change` passes only message and time. Neither binding passes any change options (§2.2, §3.1, §3.2). Author support in automerge-repo exists only on the `authors` prerelease branch (§2.2).
- **The editor has no say:** the editor choice does not change what Automerge records, because attribution comes from the Automerge change metadata of whoever calls `change`. The bindings' `DocHandle` is a structural interface (§3.1, §3.2).

### 5.6 Licences

| Package | Licence | Source |
|---|---|---|
| `@automerge/automerge`, `@automerge/automerge-repo` | MIT | [registry](https://registry.npmjs.org/@automerge/automerge), [LICENSE](https://github.com/automerge/automerge/blob/main/LICENSE) |
| `@automerge/prosemirror`, `@automerge/automerge-codemirror` | MIT (`package.json`; no LICENSE file in repo) | §3 |
| ProseMirror, CodeMirror 6, `@lezer/markdown` | MIT | §4.1, §4.2 |
| TipTap core and open extensions | MIT; Pro Extensions need a subscription | §4.1 |
| BlockNote core, react | MPL-2.0; `xl-*` GPL-3.0 or commercial; CLA | §4.3 |
| Lexical | MIT | §4.4 |
| Milkdown | MIT | §4.5 |

Capinaut is Apache-2.0 with DCO sign-off ([SPEC §9.5](../../SPEC.md#95-licence-and-contributions-482)).

## 6. Comparison table

| | ProseMirror | TipTap | CodeMirror 6 | BlockNote | Lexical | Milkdown |
|---|---|---|---|---|---|---|
| Latest version (2026-12-06) | prosemirror-model 1.25.13 | 3.35.1 | view 6.44.2 / state 6.7.6 | 0.57.1 | 0.54.0 | 7.24.0 |
| Automerge binding | `@automerge/prosemirror` 0.2.0 (2026-02-25), "beta quality", Automerge team | None (ProseMirror underneath; no documented use with the Automerge plugin) | `@automerge/automerge-codemirror` 0.2.0 (2025-07-21), Automerge team | None (Yjs only; maintainer: custom sync = "not trivial" PM plugin) | None (Yjs only) | None (Yjs only) |
| Known binding limits | Inline nodes reload wrongly (#30, #47); merges can violate schema (#41); no table/footnote in rich text schema | n/a | Syncs one string; 2 open issues | n/a | n/a | n/a |
| What Automerge stores | Rich text spans + block markers | n/a | The Markdown source text | n/a | n/a | n/a |
| Citation inline node | Inline atom node + node view (documented) | Node with `inline`/`atom`, node view | Text `[^s12]` + replacing widget decoration + `atomicRanges` | `createReactInlineContentSpec` (`content: "none"`) | `DecoratorNode` / inline `ElementNode` | Built-in `footnote_reference` (inline atom) |
| Footnote parsing from Markdown | Not in prosemirror-markdown defaults | Not documented; custom tokenizer | Not in `@lezer/markdown`; custom `MarkdownConfig` | Not documented | Not documented; custom transformer | Yes, via `remark-gfm` |
| Fenced JSON chart block | Code block node + node view | Code block + node view | Fence stays text; `codeLanguages` + widget | Custom block | Code/decorator node | Code block node |
| Markdown round-trip | Serialiser (`prosemirror-markdown`, markdown-it); no fidelity claim | `@tiptap/markdown` beta (marked); "content may be lost" without extensions | Source is the text; byte-exact | Documented as "lossy" both ways | Transformers; no fidelity claim | remark serialiser; no fidelity statement found |
| Edit attribution | From Automerge change metadata (actor, time, message, `author` since 3.5.0); binding passes no options | Same (no binding) | Same; binding passes no options | Same (no binding) | Same (no binding) | Same (no binding) |
| Licence | MIT | MIT; Pro Extensions paid | MIT | MPL-2.0; `xl-*` GPL-3.0/commercial; CLA | MIT | MIT |
| Repo home | code.haverbeke.berlin (GitHub archived) | GitHub, 39k stars | code.haverbeke.berlin (GitHub archived) | GitHub, 10k stars | GitHub (meta/lexical), 24k stars | GitHub, 12k stars |
