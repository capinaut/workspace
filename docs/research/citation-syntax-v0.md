# Citation syntax v0, as the notes actually write it

Research for [Citation syntax v0 as the notes actually write it](https://github.com/capinaut/workspace/issues/49), a ticket of the map [Slice 2 spec: write your own](https://github.com/capinaut/workspace/issues/47). It covers facts and a proposed grammar. The slice-2 spec decides.

Checked 2026-12-09. Sources pinned for this note:

- `capinaut/workspace` `main` at [`01a4f75`](https://github.com/capinaut/workspace/tree/01a4f75d698092ce2394c05f1f1a9682f8e18682). Links to `packages/` below are at that commit.
- `capinaut/harness-pack` `main` at [`93d480f`](https://github.com/capinaut/harness-pack/tree/93d480f752514a61fdc99b4cceaa08bb6d0b230a): `FORMAT.md`, `instructions/AGENTS.md`, the `deep-dive` skill, `installer/src/check.ts`.
- `capinaut/protocol` `main` at [`0d88051`](https://github.com/capinaut/protocol/tree/0d88051c8ba84faf9addc041ab3349c0c1044359): the `Locator` schema.
- **The real notes:** the research folder of slice 1's done check on the live Host (`research-real/`, not in any repo). It holds the DUH and GOOGL Dossiers: 15 evidence notes and 15 calc files written on 2026-12-08 by Claude Code (claude-opus-5-5) through the Host. I counted them with a read-only script. Citation health comes from the Host's `data-real/citation-health.json` (checks version 4). File references below are relative to `research-real/dossiers/`.
- **Not found:** the #484 prototype's `pack/`. It is on no branch of `capinaut/workspace` or `capinaut/harness-pack` (`git log --all --name-only` finds no `pack/` path in either). `FORMAT.md` says it was written from that `pack/`, so FORMAT.md is the reference used here.

## The answer in short

- **The grammar is already written down.** Harness Pack [`FORMAT.md` §4](https://github.com/capinaut/harness-pack/blob/93d480f752514a61fdc99b4cceaa08bb6d0b230a/FORMAT.md#4-citation-syntax-v0) (added 2026-12-03, "normative for Harness Pack 0.x") defines markers, a `key=value` grammar for footnote bodies, four kinds of source block with a fixed key order, calc files and calc references. The gateway's `calc` tool and `capinaut check` both implement it, and the engine reads it. [SPEC §6.3](../../SPEC.md#63-citation-syntax-v0-485-484) and [§12.3](../../SPEC.md#123-design-details-not-yet-written) still call it "Open" and show an older `source: … locator=page 34, …` shape that nothing writes. That part of the SPEC is out of date.
- **Real notes follow the syntax almost perfectly but bend the values.** 1,589 of the 1,591 footnote definitions in the two Dossiers parse under the strict grammar, with keys in order and required keys present. The problems are in the values: free text in `page` (`page=4-5`, `page=n/a`, `page=8 (provider locator, report pp.156–158)`), datasets and descriptions in `doc`, prose in `period`, and the spot described in `title`. The engine copes because it reads leniently.
- **v0 needs a few additions for slice 2:** `x_quote` as a defined extension, typed values for the locator keys, a rule for how a new label is chosen, rules for how **Use p. N** rewrites a block, and how analyst markers sit around footnotes. A proposed grammar with these additions is in [Proposed normative v0](#2-proposed-normative-v0-grammar).
- **Two facts matter for slice 2 beyond the grammar.** First, 12 of DUH's 13 broken citations are calcs whose inputs all cite **one** footnote in a calc file, so the fix happens in the calc file, not the note. Second, only 1 of the 35 flagged citations in the two Dossiers has a suggested page, so **Use p. N** can fix one of them. The rest need **Pick another source**.

---

## 1. The grammar as found

### 1.1 What FORMAT.md §4 says

**Markers** ([§4.1](https://github.com/capinaut/harness-pack/blob/93d480f752514a61fdc99b4cceaa08bb6d0b230a/FORMAT.md#41-markers)):
- A marker is `[^<label>]`, "directly after the figure or claim, before punctuation".
- `<label>` matches `[A-Za-z0-9][A-Za-z0-9_-]*` and is unique in the file.
- Prefixes are a SHOULD: `s` provider source, `w` web, `n` analyst note or Field Note, `a` the analyst's own statement, `c` calculation, `x` other.
- Markers may be stacked: `4.1%[^s12][^s13]`.
- Every marker has exactly one definition in the same file, and every definition SHOULD be used. Bare `[cite-7]` tokens MUST NOT appear.

**Footnote definitions** ([§4.2](https://github.com/capinaut/harness-pack/blob/93d480f752514a61fdc99b4cceaa08bb6d0b230a/FORMAT.md#42-footnote-definitions)), quoted exactly:

```text
definition   = "[^" label "]:" SP field *( ";" SP field ) [ ";" ]
field        = key "=" value
key          = lower-case letter *( lower-case letter / digit / "_" )
value        = bare / quoted / backticked
bare         = 1*( any character except ";" DQUOTE "`" and line breaks ), trimmed
quoted       = DQUOTE *( any character except DQUOTE and "\" / "\" DQUOTE / "\\" ) DQUOTE
backticked   = "`" *( any character except "`" ) "`"
```

- Definitions go at the end of the file, one per line. A definition may continue on lines indented by four spaces.
- Keys keep the order of the tables, and none repeats. `x_` keys are extensions, go last, and unknown ones MUST be ignored.
- A value with `;`, `"` or leading or trailing spaces MUST be quoted. JSON SHOULD be backticked.
- **The first key decides the kind:** `provider`, `note`, `analyst` or `calc`.

**The four kinds** ([§4.3](https://github.com/capinaut/harness-pack/blob/93d480f752514a61fdc99b4cceaa08bb6d0b230a/FORMAT.md#43-the-four-kinds-of-source-block)), keys in order (required keys in bold):

| Kind | Keys |
|---|---|
| Provider source | **`provider`**, `doc` / `url` / `dataset` (at least one; `url` required for `provider=web`), `title`, `issuer`, locator: `page`, `page_end`, `section`, `table`, `row`, `column`, `cell`, `char_start`, `char_end`, `chunk_id`, then `filed`, `period`, `period_end`, `concept`, **`as_of`**, `licence`, **`redistribution`**, **`origin`**, `method` (required unless `as_filed`), `inputs` (required for `computed`), `from_lang`, `to_lang` (required for `translated`), `tool` |
| Analyst note or Field Note | **`note`** (path relative to the research folder), `title`, `section`, `updated`, **`origin`** (`as_filed`, `extracted`, `computed`) |
| The analyst's own statement | **`analyst`** (who), `title`, **`as_of`** |
| Calculation | **`calc`** (`calcs/<file>.md#<id>`, relative to the Dossier folder; `<id>` is `c<N>` or `i<N>`), `title` |

Each provider key maps to one field of the protocol `source` block ([SPEC §5.5](../../SPEC.md#55-the-source-block)). The locator keys are the protocol `Locator`'s fields one for one ([protocol `schemas/common.json`](https://github.com/capinaut/protocol/blob/0d88051c8ba84faf9addc041ab3349c0c1044359/schemas/common.json)). There, `page` and `page_end` are integers ≥ 1, `char_start` and `char_end` integers ≥ 0, and the rest are strings.

**Calc files** ([§4.4](https://github.com/capinaut/harness-pack/blob/93d480f752514a61fdc99b4cceaa08bb6d0b230a/FORMAT.md#44-calc-files-calcsfilemd)):
- Two tables: `## Inputs` (`id | input | value | unit | period | source`) and `## Calculations` (`id | what | formula | result | unit`). Extra columns may follow.
- Input ids are `i<N>`, calc ids `c<N>` with an optional letter (`c14a`). They are never renumbered.
- An input's `source` cell is footnote markers **defined in the calc file itself**, or `assumption: <reason>`. An input taken from another calc file cites it with a `calc=` footnote.
- A computed figure in a note MUST cite its calc row, never its inputs' sources.

**Copying** ([§4.5](https://github.com/capinaut/harness-pack/blob/93d480f752514a61fdc99b4cceaa08bb6d0b230a/FORMAT.md#45-copying-citations-between-files)): footnotes move with the text, full blocks included. Clashing labels are renamed by prefixing (`s3` → `n2-s3`). The block itself is never changed.

**Not in FORMAT.md:** a quote field, analyst passage markers ([harness-pack: Analyst passage markers in evidence notes](https://github.com/capinaut/harness-pack/issues/4) is still open), how a tool picks a new label, and what `page` counts (the provider's page index or the printed page number).

### 1.2 What the real notes write

Counts over the 15 notes and 15 calc files:

| | Notes | Calc files |
|---|---:|---:|
| Footnote definitions | 1,036 | 555 |
| …provider sources | 253 | 545 |
| …calc references | 782 | 9 |
| …`note=` or `analyst=` | **0** | **0** |
| Marker uses | 1,996 | 1,015 |
| Definitions that pass the strict grammar (order, required keys) | 1,035 | 554 |

- **Three quarters of a note's citations are calc references.** Most figures in a note are computed, so most citations point into the calc file. Most provider sources live in the calc files' own footnotes.
- **No `note=` or `analyst=` block exists anywhere,** and none in the Harness Pack's `examples/` either. The cite picker will be the first thing to write these two kinds.
- **Calc labels mirror the row id.** 774 of 791 calc citations use the row id as the label: `[^c17]: calc=calcs/2026-12-08-bank-capital-leverage-solvency.md#c17`. The other 17 cite a row of *another* calc file and invent a prefix: `cv2` in a note (`DUH/notes/2026-12-08-bank-valuation-capital-return.md:209`) and `cf1` in a calc file. `cf` is what the gateway writes (below).
- **Calc citations in notes carry no `title`** (782 of 782 in notes). Only the 9 gateway-written cross-file ones have one.
- **Labels are sequential per prefix in definition order** (`s1`…`s38`, `c1`…`c55`), and are shown to nobody: the reading view numbers marks by first use ([`notes.ts` L19–42](https://github.com/capinaut/workspace/blob/01a4f75d698092ce2394c05f1f1a9682f8e18682/packages/engine/src/notes.ts#L19-L42)).
- **Footnotes are shared.** 435 of the 1,035 labels used in notes are cited by more than one marker. `s1` in `GOOGL/notes/2026-12-08-business-model.md` is cited 51 times. In calc files, one footnote backs up to 37 input rows (`s35` in `DUH/calcs/2026-12-08-profitability-quality.md`).
- **Every note ends** `## Open questions`, `## Contradictions`, then the definitions (15 of 15). No continuation lines, no bare `[cite-N]`, no markers in code.

**Locators as written:**

| Key | Uses | Shapes seen |
|---|---:|---|
| `page` | 289 | integer (150); `n/a` (66); `N-N` or `N–N` ranges (23); `n/a (…)` or `N (…)` with prose (≈50) |
| `page_end` | 39 | integer |
| `section` | 41 | `Page 11` (24, the provider's chunk heading), `Item 9`, `Note 6. Debt`, `MD&A, Liquidity and Capital Resources` |
| `table` | 260 | `F02.00` (FINREP), `XBRL financial data, 10-K (fiscal 2025 FY)` |
| `row`, `column`, `cell` | 346, 280, 60 | XBRL facts: `row=us-gaap:Revenues; column=2025-01-01/2025-12-31; cell="frame CY2025"` |
| `char_start`, `char_end` | 52 | integers into a whole SEC document (`section="Item 9"; char_start=277800; char_end=286000`) |
| `chunk_id` | 32 | CEEWire chunk UUIDs, sometimes the only locator |

**Extensions:** only three `x_` keys appear: `x_url2` and `x_url3` (`GOOGL/notes/2026-12-08-indebtedness.md:189`) and `x_cross_check` (`GOOGL/notes/2026-12-08-valuation.md:177`). **No `x_quote` exists in any real note.**

**Marker placement:**
- 584 marks sit right after a figure (`1,935,936[^s9]`).
- 462 sit after a closing parenthesis (`23.37% (reported)[^s13]`).
- 343 sit after a word, mostly a table's "reported" column (`| reported[^s13] |`).
- 379 sit after punctuation (`… 31.12.2025.[^s1]`), against FORMAT's "before punctuation".
- 181 are stacked.
- By place: 926 marks in lists, 908 in tables, 162 in running prose.

### 1.3 Who parses it, and what they read

Three parsers implement the grammar, and they disagree at the edges:

| | Engine reader ([`notes.ts`](https://github.com/capinaut/workspace/blob/01a4f75d698092ce2394c05f1f1a9682f8e18682/packages/engine/src/notes.ts), [`citation-check.ts`](https://github.com/capinaut/workspace/blob/01a4f75d698092ce2394c05f1f1a9682f8e18682/packages/engine/src/citation-check.ts)) | Gateway ([`calc/citation.ts`](https://github.com/capinaut/workspace/blob/01a4f75d698092ce2394c05f1f1a9682f8e18682/packages/gateway/src/calc/citation.ts)) | `capinaut check` ([`installer/src/check.ts`](https://github.com/capinaut/harness-pack/blob/93d480f752514a61fdc99b4cceaa08bb6d0b230a/installer/src/check.ts)) |
|---|---|---|---|
| Job | Read and check, never reject | Write blocks; validate `{citation}` inputs | Lint a folder |
| Field grammar | Strict `parseFields`; **on error, falls back to splitting on `; `** ([L63–72](https://github.com/capinaut/workspace/blob/01a4f75d698092ce2394c05f1f1a9682f8e18682/packages/engine/src/citation-check.ts#L63-L72)) | Strict | Strict |
| Unknown first key | Kind `other`, kept | Rejected | Error |
| Key order, required keys | Ignored | Enforced | Enforced |
| Code spans and fences | Not masked | n/a | Masked |
| `note` origins | n/a | `as_filed`, `extracted`, `computed` | Also accepts `translated` |
| Multi-line block | Joins four-space continuations | **Rejected** (one line only, [L117–119](https://github.com/capinaut/workspace/blob/01a4f75d698092ce2394c05f1f1a9682f8e18682/packages/gateway/src/calc/citation.ts#L117-L119)) | Joins |

The gateway writes provider blocks with [`footnoteFromSource`](https://github.com/capinaut/workspace/blob/01a4f75d698092ce2394c05f1f1a9682f8e18682/packages/gateway/src/calc/citation.ts#L37-L64). It copies the protocol `source` block field by field, in order, and quotes only when it must. It labels new calc-file footnotes `s`, `n`, `a` or `cf` + (highest number with that prefix + 1), and reuses the label of an identical body ([`calcfile.ts` L147–155](https://github.com/capinaut/workspace/blob/01a4f75d698092ce2394c05f1f1a9682f8e18682/packages/gateway/src/calc/calcfile.ts#L147-L155), [`ledger.ts` L558](https://github.com/capinaut/workspace/blob/01a4f75d698092ce2394c05f1f1a9682f8e18682/packages/gateway/src/calc/ledger.ts#L558)). It also adds an `exact` column to the Calculations table, which every real calc file has.

**What the citation check reads** ([`checkSource`, `checkCalc`, `checkNote`](https://github.com/capinaut/workspace/blob/01a4f75d698092ce2394c05f1f1a9682f8e18682/packages/engine/src/citation-check.ts#L329-L455)):
- **The kind:** `calc` present → follow the calc. `provider` present → check the document. Anything else (`note`, `analyst`, `other`) is not checked and not counted.
- **For a provider:**
  - `provider`: `web` → couldn't check.
  - `doc`, `tool`: a missing `doc`, a `doc` containing whitespace, a `doc` starting `get_`, or `tool=get_prices|get_fx|get_estimates|get_events` → a dataset → couldn't check ([`isDataset`](https://github.com/capinaut/workspace/blob/01a4f75d698092ce2394c05f1f1a9682f8e18682/packages/engine/src/citation-check.ts#L283-L286)).
  - The ten locator keys, read leniently by [`locatorOf`](https://github.com/capinaut/workspace/blob/01a4f75d698092ce2394c05f1f1a9682f8e18682/packages/engine/src/citation-check.ts#L211-L232): `n/a` and empty are skipped. A page takes the leading integer, so `page=4-5 (…)` means page 4 with `page_end` 5. A chunk id inside `page=n/a (chunk …)` becomes `chunk_id`.
  - `x_quote`, or else `quote`: if present, the check matches the quote instead of the figures.
  - `concept`: a figure that isn't in the text is "couldn't check", not broken.
- **The figure itself comes from the note's text, not the block.** It is the numbers between the previous mark (or the line start) and this mark, or the mark's table cell or row ([`figuresIn`](https://github.com/capinaut/workspace/blob/01a4f75d698092ce2394c05f1f1a9682f8e18682/packages/engine/src/citation-check.ts#L100-L121)). For a calc input, it is the input's `value` cell.
- **For a calc:** the row in the calc file, its formula's ids, and each input's `source` cell (markers or `assumption`). Then the calc file's own footnotes, recursively.
- **Ignored by the check:** `title`, `issuer`, `filed`, `period`, `period_end`, `as_of`, `licence`, `redistribution`, `origin`, `method`, `inputs`, `from_lang`, `to_lang`, `url`, every other `x_` key, and all of `note=` and `analyst=` blocks.

**What the document viewer reads** ([`citation-view.ts`](https://github.com/capinaut/workspace/blob/01a4f75d698092ce2394c05f1f1a9682f8e18682/packages/engine/src/citation-view.ts)):
- Everything the check reads.
- `title`, ahead of the provider's own title (L199).
- `url`, for the "Provider page ↗" link and for web citations.
- `as_of`, when the read returns none.
- `note`, the path an Analyst citation opens (L94–97).
- The rail shows every field as a key–value list ([`Viewer.tsx` L500–514](https://github.com/capinaut/workspace/blob/01a4f75d698092ce2394c05f1f1a9682f8e18682/apps/web/src/Viewer.tsx#L500-L514)).
- The margin label ([`sourceLabel`](https://github.com/capinaut/workspace/blob/01a4f75d698092ce2394c05f1f1a9682f8e18682/packages/client-runtime/src/note-display.ts#L40-L56)) reads `title`/`doc`, `page`, `period`, and also **`locator` and `quote`. Neither is a v0 key, and it never reads `x_quote`.** The check and the viewer read `x_quote` first, so the margin and the viewer disagree on where a quote lives.

---

## 2. Proposed normative v0 grammar

**Proposal:** adopt FORMAT.md §4 as citation syntax v0, unchanged where it is already exact, and fix SPEC §6.3 and §12.3 to point at it. Add only what slice 2 needs. Everything below is additive under FORMAT's own versioning rule (§6: "new optional keys … keep `/0`"), so existing folders stay conforming.

The principle: **Capinaut writes strictly and reads leniently.** Every block the cite picker, **Use p. N** or **Cite** writes MUST pass the strict grammar below. The reader keeps its current tolerance for agent-written blocks.

### 2.1 Grammar (ABNF, RFC 5234 style; `SP` is one space, `LF` a line end)

```abnf
; ---- Markers (in the body, outside code spans and fenced code) ----
marker        = "[^" label "]"              ; MUST NOT be followed by ":"
label         = alnum *( alnum / "_" / "-" )
alnum         = ALPHA / DIGIT
marker-run    = 1*marker                    ; stacked markers: [^s3][^c7]

; ---- Footnote definitions (after the last body line) ----
definitions   = definition *( LF definition )
definition    = "[^" label "]:" SP block [ ";" ] *( LF continuation )
continuation  = 4SP 1*( VCHAR / SP )        ; read: joined with one SP; Capinaut never writes one
block         = provider-block / note-block / analyst-block / calc-block
sep           = ";" SP

; ---- Values (FORMAT §4.2, unchanged) ----
bare          = 1*( %x20-21 / %x23-3A / %x3C-5F / %x61-7E / UTF8-non-ascii )  ; no ; " ` or line break; trimmed
quoted        = DQUOTE *( qchar / "\" DQUOTE / "\\" ) DQUOTE
qchar         = any character except DQUOTE, "\" and line breaks
backticked    = "`" *( any character except "`" and line breaks ) "`"
text          = bare / quoted
posint        = %x31-39 *DIGIT              ; 1, 2, …   (protocol Locator: integer >= 1)
nonneg        = "0" / posint
date          = 4DIGIT "-" 2DIGIT "-" 2DIGIT
datetime      = date "T" 2DIGIT ":" 2DIGIT ":" 2DIGIT [ "." 1*DIGIT ] ( "Z" / ( "+" / "-" ) 2DIGIT ":" 2DIGIT )
when          = datetime / date

; ---- Provider source ----
provider-block = "provider=" provider-id
                 [ sep "doc=" text ] [ sep "url=" text ] [ sep "dataset=" text ]   ; at least one; url if provider=web
                 [ sep "title=" text ] [ sep "issuer=" text ]
                 locator
                 [ sep "filed=" when ] [ sep "period=" text ] [ sep "period_end=" date ]
                 [ sep "concept=" text ]
                 sep "as_of=" when
                 [ sep "licence=" text ]
                 sep "redistribution=" ( "allowed" / "restricted" / "not_licensed" / "unknown" )
                 sep "origin=" ( "as_filed" / "extracted" / "computed" / "translated" )
                 [ sep "method=" text ]                 ; required unless origin=as_filed
                 [ sep "inputs=" backticked ]           ; required for origin=computed
                 [ sep "from_lang=" text ] [ sep "to_lang=" text ]   ; required for origin=translated
                 [ sep "tool=" text ]
                 extensions
provider-id    = "web" / 1*( %x61-7A / DIGIT / "-" )   ; the gateway's connection id: ceewire, capinaut-sec
locator        = [ sep "page=" posint ] [ sep "page_end=" posint ]
                 [ sep "section=" text ] [ sep "table=" text ] [ sep "row=" text ]
                 [ sep "column=" text ] [ sep "cell=" text ]
                 [ sep "char_start=" nonneg ] [ sep "char_end=" nonneg ]
                 [ sep "chunk_id=" text ]

; ---- Analyst note or Field Note ----
note-block     = "note=" path                ; relative to the research folder
                 [ sep "title=" text ] [ sep "section=" text ] [ sep "updated=" when ]
                 sep "origin=" ( "as_filed" / "extracted" / "computed" )
                 extensions

; ---- The analyst's own statement ----
analyst-block  = "analyst=" text [ sep "title=" text ] sep "as_of=" when extensions

; ---- Calculation ----
calc-block     = "calc=" calc-ref [ sep "title=" text ] extensions
calc-ref       = "calcs/" file-stem ".md#" row-id   ; relative to the Dossier folder
file-stem      = date "-" 1*( %x61-7A / DIGIT / "-" )
row-id         = ( "i" / "c" ) posint [ %x61-7A ]

; ---- Extensions (always last; unknown ones ignored) ----
extensions     = *( sep x-key "=" ( text / backticked ) )
x-key          = "x_" 1*( %x61-7A / DIGIT / "_" )

; ---- Calc file rows ----
input-row      = "|" SP "i" posint [ %x61-7A ] SP "|" input "|" value "|" unit "|" period "|" source-cell "|" *extra-cell
calc-row       = "|" SP "c" posint [ %x61-7A ] SP "|" what "|" formula "|" result "|" unit "|" *extra-cell   ; gateway adds "exact"
source-cell    = SP ( marker-run *( SP marker-run ) / "assumption:" SP 1*VCHAR-or-SP ) SP
```

### 2.2 Rules that go with it

1. **Placement.** The marker goes directly after the figure or claim it vouches for. The citation check scopes figures as "between the previous mark (or the line start) and this mark". In a table, a mark vouches for its cell, or for its row when the cell has no figure. Writers SHOULD put the mark before closing punctuation. Readers MUST accept it after punctuation, since 379 real marks are.
2. **Defined extensions.** The keys below are registered, so tools agree on them. They are still `x_` keys, so old validators accept them.
   - `x_quote` (quoted): a verbatim passage at the locator, in the document's language. The check and the viewer match it instead of the figure. **Cite from a document** writes it. Readers MAY also read a legacy `quote` key; writers MUST NOT write `quote`.
   - Proposed for authorship, if [Q6](#q6-telling-the-analysts-source-blocks-from-the-agents) picks keys over markers: `x_by` (`analyst` or `agent`) and `x_at` (`when`).
3. **Locator values are typed.** `page` and `page_end` are positive integers, `char_start` and `char_end` non-negative integers, as in the protocol `Locator`. A writer with no page omits the key and never writes `n/a`. A range is `page=4; page_end=5`, never `page=4-5`. **`page` is the provider's page index, the one `read_document(locator)` takes** (CEEWire's `<!-- PAGE:n -->`), not the printed page number. A printed number goes in `section` or `title` if wanted.
4. **Datasets are `dataset=`, not `doc=`.** `doc` is the provider's `document_id` and contains no whitespace. A web page's address goes in `url` only.
5. **One definition per line when Capinaut writes.** No continuation lines: the gateway already refuses them, and a one-line block is what an edit replaces.
6. **New definitions go after the last existing definition,** with no blank line, in the order labels are allocated.

### 2.3 Allocating a label (the cite picker)

Proposed, to match what the gateway and the agents already do:

| Citing | Label |
|---|---|
| A provider source (including web) | `s<N>`, N = 1 + the highest `s` number in the file |
| An Analyst note or Field Note | `n<N>` |
| The analyst's own statement | `a<N>` |
| A calc row in the note's own calc file | the row id (`c17`, `i4`), if free in the file; otherwise `cf<N>` |
| A calc row in another calc file | `cf<N>` (the gateway's prefix) |

- **Reuse before allocating.** If a definition with a byte-identical block already exists in the file, the new marker reuses its label (the gateway's rule).
- **Labels never show,** so gaps are fine. A removed label is not reused while it remains in the note's history.
- **Copied blocks keep their body.** A block picked from another file of the Dossier ("sources already in the Dossier") is copied unchanged, as §4.5 says, under a new label from the table above. Its `calc=` path stays valid, because calc paths are relative to the Dossier.

### 2.4 Use p. N, as a rewrite

Proposed:

1. **Where:** the block that failed. For a provider citation, that is the note's definition. **For a calc, it is the source footnote of the failing input, in the calc file.**
2. **What changes:** the locator only.
   - Set `page=N`.
   - Remove `page_end`, `char_start`, `char_end` and `chunk_id`, since they described the old spot.
   - Remove `section` when it only names a page (`section="Page 11"`).
   - Keep `table`, `row`, `column` and `cell`.
   - Every other key stays byte for byte.
   - A free-text `page` value is replaced as a whole: `page=8 (provider locator, report pp.156–158)` becomes `page=85`.
3. **Shared blocks:** if other markers cite the same label and their figures still verify at the old locator, **split**. The flagged marker gets a new label with the rewritten block, and the old block stays. Otherwise rewrite in place.
4. **Recorded as the analyst's change,** shown with the purple dot. The check reruns on the note, and on every note when the edit is in a calc file. Calc files are already part of each note's check version ([`citation-health.ts` L83–91](https://github.com/capinaut/workspace/blob/01a4f75d698092ce2394c05f1f1a9682f8e18682/packages/engine/src/citation-health.ts#L83-L91)).

### 2.5 Analyst passage markers and footnotes

[Note editing model](https://github.com/capinaut/workspace/issues/11), point 12, fixes the marker: `<!-- analyst <date> -->…<!-- /analyst -->`. It is not in FORMAT.md yet ([harness-pack#4](https://github.com/capinaut/harness-pack/issues/4)) and not written by the engine on `main`. Proposed rules where the marker meets citations:

```abnf
analyst-open  = "<!-- analyst " date " -->"
analyst-close = "<!-- /analyst -->"
```

- **Never inside a definition line.** A marker inside `[^s3]: …` would break the field grammar. An analyst-written or analyst-edited definition is wrapped whole, with the open and close markers on their own lines, between definitions:

  ```markdown
  [^s12]: provider=ceewire; doc=…; …
  <!-- analyst 2026-12-09 -->
  [^s13]: provider=ceewire; doc=…; page=85; …
  <!-- /analyst -->
  [^s14]: …
  ```

  All three parsers skip non-definition lines among definitions, and a stock Markdown renderer hides the comment.
- **In the body, markers wrap passages, and a citation marker inside a passage belongs to it.** The definition it points to is marked separately, as above, because it lives elsewhere in the file.
- **No nesting.** One open, one close, on the same line or around whole lines.

---

## 3. Where real notes deviate, and how the parser copes

| Deviation | Count | Example (file:line) | How the engine copes | Effect |
|---|---:|---|---|---|
| `page` not an integer: `n/a` | 66 | `DUH/calcs/2026-12-08-bank-capital-leverage-solvency.md:108` | `locatorOf` skips it | None: treated as no page |
| `page` as a range | 23 | `page=4-5` at `DUH/notes/2026-12-08-bank-capital-leverage-solvency.md:132`. The gateway-written block for the same source has `page=4; page_end=5` (`DUH/calcs/2026-12-08-bank-capital-leverage-solvency.md:105`) | Range split into `page`, `page_end` | None |
| `page` with prose | ≈50 | `page=8 (provider locator, report pp.156–158)` at `DUH/notes/2026-12-08-business-model.md:152` | Leading integer kept | **The one broken provider citation in DUH:** the prose shows the agent mixing the provider's page with the printed one |
| Chunk id inside `page` | 3 | `page=16 (chunk 1b961de0-…)` at `DUH/notes/2026-12-08-profitability-quality.md:112` | Page 16 kept; the chunk is read only when no page exists | The only flagged citation with a suggested page (p. 85) |
| Dataset or description in `doc` | 20 | `doc=bse-sofia:trading-sessions (listing ceewire:XBUL:DUH)` at `DUH/notes/2026-12-08-smoke-latest-price.md:27`; `doc=ecb-eurofxref (https://…)` at `DUH/notes/2026-12-08-bank-profitability-earnings-quality.md:150` | `isDataset`: whitespace in `doc` means dataset | "Couldn't check"; right outcome, wrong key |
| URL repeated in `doc` for web | 32 | `GOOGL/notes/2026-12-08-indebtedness.md:189` | `provider=web` short-circuits | None |
| Prose `period` (" and ", "(", "..", " to ") | 106 | `period=30.09.2026 and 31.12.2025` at `DUH/notes/2026-12-08-bank-capital-leverage-solvency.md:132`; `period=FY2024 and FY2023 (provider labels FY2025/FY2024)` at `DUH/notes/2026-12-08-indebtedness.md:161` | Not read | Shown as written in the rail |
| The spot described in `title` | 122 bare titles with commas | `title=Тримесечен … (download.php?id=712152), fair values table (…)` at `DUH/notes/2026-12-08-bank-capital-leverage-solvency.md:133` | Legal bare value | The viewer header shows it. The spot belongs in `section` or `table` |
| `section` names a page | 24 | `section="Page 11"` | Read as a section | None; duplicates `page` |
| Prefix not matching the kind | 29 | `r1`…`r12` for provider sources (`GOOGL/notes/2026-12-08-indebtedness.md:178`); `cv2` for a calc (`DUH/notes/2026-12-08-bank-valuation-capital-return.md:209`); 46 of 47 web sources labelled `s`, not `w` | Kind comes from the first key | None |
| Mark after punctuation | 379 | `… 31.12.2025.[^s1]` at `DUH/notes/2026-12-08-bank-capital-leverage-solvency.md:15` | Figure scope runs to the previous mark | None |
| Prose instead of a block | 1 | `[^n1]: get_prices(…) failed with "Unknown tool 'get_prices'". …` at `GOOGL/calcs/2026-12-08-smoke-latest-price.md:31` | Strict parse fails; split fallback; kind `other` | Not checked, shown as text |
| Unquoted `"` in a value, `redistribution=n/a`, `provider=capinaut-gateway` | 1 | `GOOGL/notes/2026-12-08-smoke-latest-price.md:27` | Split fallback | "Couldn't check" |
| Ad-hoc extensions | 3 | `x_url2`, `x_url3`, `x_cross_check` (above) | Ignored by the check, shown in the rail | None |
| Definition never cited | 3 | `c41` at `GOOGL/notes/2026-12-08-indebtedness.md:241` | Listed, number 0 | None |
| `as_of` and `filed` precision | all | `as_of` as a datetime with microseconds (409), a datetime (336) or a date (53); `filed` with `+00:00` (130) | Not parsed | None |

**Pattern:** the blocks the gateway's `calc` tool wrote into calc files are clean. They carry typed pages, `url`, `issuer`, `licence` and `tool`. The blocks the agent typed into notes carry most of the free text: 118 of the 253 note-level provider blocks have a non-integer `page`, against 21 of 545 in calc files. Copying the block the gateway recorded, not retyping it, is what keeps a block clean, and the cite picker's "nobody types a source in" rule already does that.

### 3.1 The flagged citations, by what would fix them

From `citation-health.json`: DUH has 13 broken and 17 to check; GOOGL has 0 broken and 5 to check.

- **DUH broken (13):**
  - 1 provider citation: `s2` in `DUH/notes/2026-12-08-business-model.md:152`. None of its figures are found anywhere in the document, so there is no suggestion.
  - 12 calcs (`c5`–`c18`, `c42`). Every one rests on inputs `i7`, `i8`, `i12`, `i13` and `i40` of `DUH/calcs/2026-12-08-business-model.md`, and all of those cite **the same calc-file footnote** `[^s2]` (line 108: `page=8; chunk_id=e86a9e56-…`). Fixing that one block, in the calc file, fixes 12 of the 13.
- **To check (22):**
  - DUH `s6` (`page=1`) and `s16` (`page=8 (consolidated P&L, BGN k)`) were found elsewhere in documents without page markers, so no page can be suggested.
  - DUH `s9` → **p. 85**. This is the only suggestion in either Dossier.
  - 14 DUH calcs and 5 GOOGL calcs rest on calc-file blocks whose only locator is a `chunk_id` (for example `DUH/calcs/2026-12-08-profitability-quality.md:201`). The figure is "elsewhere", with no page to offer.
- **So Use p. N applies to 1 of 35 flagged citations** on this data. The rest need **Pick another source**, a locator that isn't a page (a different chunk), or a page suggestion from documents that have no page markers. Note that the check leaves `suggestedPage` empty when the whole-document read has no page markers ([`checkSource` L366–376](https://github.com/capinaut/workspace/blob/01a4f75d698092ce2394c05f1f1a9682f8e18682/packages/engine/src/citation-check.ts#L366-L376)).

---

## 4. Open questions for the cite picker and Use p. N

#### Q1. Adopt FORMAT.md §4 as v0?
Make FORMAT.md §4, plus §2 above, the normative citation syntax v0. Update SPEC §6.3 and §12.3, which still say "Open" and show a shape nothing writes. Who owns the text: FORMAT.md in the Harness Pack, with the workspace linking to it, or a copy in this repo?

#### Q2. How is a new marker labelled?
Proposed in §2.3: the next number per kind prefix, calc labels equal to the row id, `cf<N>` across calc files, and reuse of an identical block. Does the picker also normalise prefixes it didn't write (`r1`, `cv2`)? The proposal says no: it never relabels existing markers.

#### Q3. Shared footnotes
435 note labels are cited by more than one marker, and calc-file footnotes back up to 37 inputs. When the analyst re-anchors or replaces the source for one marker, does the edit split off a new label (proposed), or change the block for every marker that cites it? The answer decides what Pick another source and Use p. N do to the other marks.

#### Q4. Use p. N: what exactly is rewritten, and where?
The proposal is in §2.4: page set, finer old-spot keys dropped, the calc file's footnote edited for calcs. Open points:
- Must the UI tell the analyst that a calc fix edits the calc file and may fix (or change) other notes?
- What does the strip offer for the 34 of 35 flagged citations with no page suggestion?
- Should the check suggest a chunk or a passage when a document has no page markers?

#### Q5. What does `page` count?
The provider's page index (what `read_document(locator)` takes) or the printed page number? The proposal is the provider's index, and `DUH/notes/2026-12-08-business-model.md:152` shows an agent confusing the two. The protocol's `Locator` doesn't say. It may need a sentence in the protocol spec too.

#### Q6. Telling the analyst's source blocks from the agent's
The `analyst=` kind means "the analyst said this". The agent writes it too, for a figure given in chat, so it is not authorship. Options:
- (a) The change record only. It is the authority inside Capinaut, but harnesses can't see it.
- (b) Analyst markers around whole definition lines (§2.5).
- (c) `x_by` and `x_at` keys inside the block. Copying keeps them, and the block must otherwise never change (§4.5).

The proposal is (a) as the authority and (b) on disk, consistent with how passages are marked. If (c) is chosen, the keys need registering.

#### Q7. Analyst markers and footnotes
Open points:
- Does re-labelling a marker inside an agent passage (`[^s13]` → `[^s39]`) wrap that marker in an analyst passage, or is the wrapped definition enough?
- The rules need writing into FORMAT.md under [harness-pack#4](https://github.com/capinaut/harness-pack/issues/4): never inside a definition line, whole-line wrap for definitions, no nesting.
- The engine must also discard harness-written markers on definition lines, as it does in passages.

#### Q8. The analyst's own statement in an evidence note
When the analyst types a figure of their own into an evidence note, does the picker require an `analyst=` citation, or does the analyst marker suffice? What goes in `analyst=`: a name, a handle, or the literal `analyst`? Is `as_of` the edit time? Both `note=` and `analyst=` are unwritten on real data, so the picker is the first writer.

#### Q9. The quote field
Register `x_quote` (§2.2) and fix the margin label, which reads `quote` and `locator`, not `x_quote`. Other open points:
- Is a quote capped in length?
- Must it be in the original language when the viewer shows a translation?
- Are `char_start` and `char_end` measured within the page or the whole document? SEC citations use whole-document offsets. This matters for **Cite from a document**, the third item of slice 2.

#### Q10. Normalise agent blocks when editing?
When Capinaut edits a block the agent wrote, does it touch only the keys it changes (proposed: byte for byte otherwise), or also clean up free text it understands (`page=4-5` → `page=4; page_end=5`)? Cleaning helps the grammar but makes the analyst's change larger than the click.

#### Q11. Paths relative to two roots
`calc=` paths are relative to the Dossier and `note=` paths to the research folder. A Field Note is `note=dossiers/DUH/field-notes/…`, an Analyst note `note=notes/…`. The picker must write both correctly. Should v0 say so in the grammar, as `note-path = "notes/" … / "dossiers/" id "/field-notes/" …`?
