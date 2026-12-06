# Rendering cited documents with highlights and translations

Research for [capinaut/workspace#6](https://github.com/capinaut/workspace/issues/6), part of the web UI spec map ([#2](https://github.com/capinaut/workspace/issues/2)). The question is how the **document viewer** (SPEC §3.12, GLOSSARY "Document viewer") can open a cited source at its **locator**, highlight it, and show original and translation side by side. This file sets out facts and options only. The P2 prototype makes the choices.

**Sources and how to open them.**

| Short name | What | Pinned at |
|---|---|---|
| `protocol` | [capinaut/protocol](https://github.com/capinaut/protocol), Data Provider Protocol 0.1.0 draft | `0d88051c8ba84faf9addc041ab3349c0c1044359` (2026-12-04) |
| `provider-sec` | [capinaut/provider-sec](https://github.com/capinaut/provider-sec), Capinaut SEC (local checkout `capinaut-provider-edgar`) | `eaffaf1da108d2a08b4c32c7a60dd054fd313b39` (2026-12-04) |
| `workspace` | this repo | `0b40eafd89b8130beb0b5914e511a336af5598fe` |
| `edgartools` | EdgarTools 6.5.0 from PyPI, the version installed in `provider-sec`'s `uv.lock` (`pyproject.toml:17` allows `>=6.5.0,<7`) | 6.5.0 |
| `pdf.js` | [mozilla/pdf.js](https://github.com/mozilla/pdf.js), latest release | tag `v6.5.438` (2026-11-01) |
| `hypothesis` | [hypothesis/client](https://github.com/hypothesis/client) anchoring code | `1c9d82c8beed244d42cb2f685ae17fdf4824ad70` |
| CEEWire | private repo, read only as one data point | `origin/main` at `41531d7b` |

Paths with line numbers are relative to those commits. For example, `provider-sec` `src/capinaut_sec/documents.py:426` opens at `https://github.com/capinaut/provider-sec/blob/eaffaf1…/src/capinaut_sec/documents.py#L426`. npm versions and dates come from `registry.npmjs.org` on 2026-12-06. I read the code and docs; I installed, built and ran nothing. **Inference:** marks a conclusion of mine that no source states outright.

---

## 1. What `read_document(document_id, locator)` returns

### 1.1 Protocol 0.1.0

**Contract.** `read_document(document_id, locator)` "MUST return the text at the cited spot, so a client can open any passage a source block points to. Without a locator it returns the document from the start, page by page, using `next_cursor`" (`protocol` `SPEC.md:46`). The SPEC says the schemas win when the two disagree (`SPEC.md:9`).

**Input** (`schemas/tools/read_document.json:9-31`): `document_id` (required), `locator`, `cursor`, `max_chars`. `additionalProperties: false`.

**Output** (`read_document.json:32-108`). Required fields are `document`, `text`, `source` and `next_cursor`.
- `document`: `document_id` and `title` are required. Optional fields: `issuer_id`, `language`, `pages`, `url`, `filed_at` (`:35-68`). The object does not set `additionalProperties: false`, so providers may add fields. Capinaut SEC adds some (§1.2).
- `text`: a plain **string** (`:69-71`). There is no content type, no HTML, no byte range and no page image.
- `translation`: optional, `{text, source}`. Both are required and `source` is a full `Source` (`:72-87`).
- `source`: one `Source` block for the returned text (`:88-90`).
- `next_cursor`: string or null (`:91-97`).

**Locator** (`schemas/common.json:200-240`). It is an object with at least one property, described as "Use the finest granularity available". Its fields:

| Field | Type |
|---|---|
| `page`, `page_end` | integer ≥ 1 |
| `section`, `table`, `row`, `column`, `cell` | free string |
| `char_start`, `char_end` | integer ≥ 0 |
| `chunk_id` | string |

These fields are absent: a **text quote** (exact, prefix or suffix), coordinates or bounding boxes, a page-relative offset, and any statement of which text the character offsets count in or in what unit.

**Origin and translation markers.**
- `Origin.kind` is one of `as_filed | extracted | computed | translated` (`common.json:269-283`).
- `translated` requires `method` ("a model name … 'human', or a named algorithm"), `from_language` and `to_language` (`:284-300`, `:302-350`).
- `Source.language` is an optional string (`:444-446`).
- The SPEC says: "Original text keeps its language. A translation is returned alongside the original, with its own source block of origin `translated`" (`SPEC.md:90`). It also says: "A model-written summary of a filing MUST NOT be presented as filing text" (`SPEC.md:83`).
- `search_documents` passages have the same optional `translation: {text, source}` and an optional `language` (`schemas/tools/search_documents.json:52-96`).

**Original vs translation access.** The original comes back in `text`. A translation can only come back *alongside* it in the same result, as one `translation` object. The protocol has no tool or parameter that asks for a translation, a target language, or the original file itself. For the original file there is only `document.url` / `source.url`, a URI.

**Conformance.** The suite checks that `read_document` from the start returns non-empty `text` (`conformance/src/suite.ts:131-132`). It also checks that a search passage has a locator and that reading at that locator returns non-empty `text` (`:142-157`). It does **not** check that the text returned at a locator contains the passage text, or that the locator is stable.

**What the note itself carries.** The workspace citation writer copies only the locator fields `page, page_end, section, table, row, column, cell, char_start, char_end, chunk_id` into a footnote (`workspace` `packages/gateway/src/calc/citation.ts:7-9`). The cited passage's text is not stored in the note. A citation is opened through the gateway as `<gateway provider id>:<source.document_id>` (`packages/gateway/src/ids.ts:74-84`, ADR 0008), and the gateway routes `read_document` by `document_id` (`packages/gateway/src/gateway.ts:433-434`).
**Inference:** to highlight anything, the viewer must call `read_document` to get the text at the locator. Only then can it look for that text in a rendering of the original.

### 1.2 Capinaut SEC

**Text, not HTML.** "A document's text is EdgarTools' plain-text rendering of the filed HTML (`.txt` documents are served as filed). Every character offset this provider hands out … is an offset into that one text" (`provider-sec` `src/capinaut_sec/documents.py:1-9`).
- The rendering is `edgar.documents.parse_html(html, config).text()` (`documents.py:183-201`).
- If that fails or returns nothing, a regex tag strip is used instead (`:204-213`, `:350-357`).
- Only `.htm/.html/.xml/.txt/.xhtml` files are readable (`:33`, `:333-334`). PDFs, images and XBRL instance files "can't be read as text" (`README.md:130`).

**Locator shapes accepted** (`documents.py:37`, `:435-471`):
- `char_start`/`char_end`. Out of range gives `invalid_argument`.
- `section`, e.g. `Item 7`, `Part I, Item 2`, `Risk Factors` or `mda`. An ambiguous name gives `invalid_argument`, an unknown one gives `not_found` with the list of available sections.
- `page` is refused: "EDGAR documents have no page numbers" (`:435-436`).
- Any other key (`table/row/column/cell/chunk_id`) is refused, because "XBRL table cells are data, not text" (`:437-442`).

**Offsets count Unicode code points** "(not UTF-16 units)" (`README.md:84`).

**Locators it emits.**
- Passages and reads: `{char_start, char_end}`, plus `section` when the span falls in a detected item (`documents.py:409-422`, `README.md:101`).
- Search passages are windows of about 700 characters around the match, snapped to whitespace (`:43`, `:287-305`, `:598-610`).
- Facts (`get_facts`): `{table: "XBRL financial data, 10-K (fiscal 2026 FY)", row: <concept>, column: <period>, cell: "frame CY2026"}`, with `dataset: sec-xbrl-companyfacts` (`src/capinaut_sec/facts.py:317-324`, `:342`). That locator **cannot** be passed back to `read_document` (see above). **Inference:** a fact citation from Capinaut SEC can only open the filing, not a spot in it, unless the Client finds the value in the filing itself.

**`document` block** (`documents.py:390-407`):
- `document_id` is `<CIK10>/<accession>/<file>` (`src/capinaut_sec/identifiers.py:85-87`).
- `language` is always `"en"`.
- `url` is the sec.gov archive URL.
- It adds the extra fields `accession_number`, `length` (characters) and `type` (form).
- It adds `sections: [{section, title, char_start, char_end}]` when detected (`:56-57`).
- There is no `pages`.

**Paging.** The default page is 20,000 characters and the maximum 50,000 (`src/capinaut_sec/paging.py:20-21`). The cursor is tied to the requested span (`documents.py:475-494`).

**Origin and translation.** Every source block has `origin: {kind: "as_filed"}`, `licence.redistribution: "allowed"` and `language: "en"` (`src/capinaut_sec/provenance.py:1-6`, `:27`, `:38-65`). The provider never returns `translation` (`README.md:109`: "computes, extracts or translates nothing").

**How EdgarTools' text differs from the filed HTML.** This matters for highlighting in a rendering of the original (`edgartools` 6.5.0):
- `Document.text()` cleans by default and runs navigation-line filtering, which drops table-of-contents link lines (`edgar/documents/document.py:1018-1075`, filter at `:1071`).
- For non-table text, runs of spaces collapse, lines are stripped, and em and en dashes become `" - "`. Spacing around punctuation is changed: `"x ,"` becomes `"x,"`, and a space is added after `,` `;` and sentence ends (`edgar/documents/extractors/text_extractor.py:290-309`, `:370-395`).
- Tables are rendered by EdgarTools' own table text renderer, "Keep original spacing and alignment" (`text_extractor.py:232-264`). The result is a laid-out text table, not the DOM's cell order.
- `ix:hidden` content is removed before rendering (`edgar/documents/parser.py:180`).

**Inference:** `char_start/char_end` from Capinaut SEC cannot be applied to the DOM of the filed HTML. The viewer either shows the provider's text, where offsets apply directly, or finds the returned text in the HTML by a tolerant quote match (§4–§5).

### 1.3 CEEWire, one data point

**Provider side** (`backend/app/services/data_api/documents.py`, CEEWire `origin/main`):
- The full text is the stored **Markdown** of the document (often from OCR). Failing that, it is its parsed blocks or chunks joined in order (`:485-507`).
- Locators accepted: `chunk_id` (`:419`), `char_start/char_end` into that Markdown (`:431`), and `page`/`page_end`. Pages are found by `<!-- PAGE:N -->` or `## Page N` markers in the Markdown, falling back to chunk page ranges (`:439-456`, `:510-520`).
- More locators: `section`, a substring match on chunk section titles (`:457`), and `row`/`table`, where the chunks that contain the row label are returned (`:468-482`).
- Search passages emit `{chunk_id, page, page_end, section}` (`:302-307`).
- OCR'd text has `origin: extracted, method: "gemini-ocr"` (`backend/app/services/data_api/provenance.py:167`, `:182-183`).
- The `translation` field exists in its types (`backend/app/services/data_api/types.py:201`, `:223`), but `read_document` never fills it.

**Viewer side** (`frontend/src/components/feed/document-viewer.tsx`):
- It renders the processed Markdown in a read-only TipTap editor (`:410`), not the original PDF or HTML. The original is offered only as a download link (`:287`).
- On a citation click it takes the first snippet line with ≥ 6 words, strips Markdown, and searches for 8 consecutive words from it after a 600 ms delay (`:231-260`).
- The search runs through mark.js with `separateWordSearch: false` and scrolls the first `<mark>` into view (`frontend/src/hooks/useTextSearch.ts:34-43`). mark.js's `acrossElements` defaults to `false` ("Whether to search for matches across elements", [markjs.io](https://markjs.io/)). **Inference:** a phrase that crosses a bold span or table cell does not match.
- An uploaded PDF elsewhere is shown in a plain `<iframe src=…>` with the browser's own viewer (`frontend/src/components/notes/research-file-panel.tsx:149`).
- There is no side-by-side translation view.

### 1.4 Locator support at a glance

| Locator key | Protocol | Capinaut SEC `read_document` | CEEWire `read_document` |
|---|---|---|---|
| `page`/`page_end` | yes | refused | yes (Markdown page markers) |
| `section` | yes | yes (detected items) | yes (chunk title substring) |
| `char_start`/`char_end` | yes, unit and base text unspecified | yes, code points into EdgarTools text | yes, into stored Markdown |
| `chunk_id` | yes | refused | yes |
| `table`/`row`/`column`/`cell` | yes | refused (emitted on facts) | `row`/`table` matched as text |
| text quote | no | no | no |
| `translation` in result | optional | never | never |

---

## 2. Rendering PDFs

**pdf.js** (Apache-2.0; `pdfjs-dist` 6.5.438, 2026-11-01).
- `page.getTextContent()` returns `TextItem`s, each with `str`, `dir`, `transform`, `width`, `height`, `fontName` and `hasEOL`. Text is normalised in the worker unless `disableNormalization` is set (`src/display/api.js:1171-1176`, `:1191-1200`).
- The `TextLayer` class renders that content as positioned spans over the canvas (`src/display/text_layer.js:32-34`, `:52`, `:104`). This is the layer that selection, find and highlighting work on.
- The stock viewer's `PDFFindController` normalises page text and query before matching. It NFD-normalises and handles diacritics (`web/pdf_find_controller.js:94-97`). It removes an end-of-line hyphen between letters ("X-\ny"), while keeping hyphens in compound words and dates (`:296-318`). It matches **per page** (`_pageContents[pageIndex]`, `:779`).
- `TextHighlighter` maps find matches back onto text-layer divs (`web/text_highlighter.js:29-60`).
- The viewer's URL hash accepts `page=`, `zoom=`, `pagemode=`, `nameddest=` ([wiki](https://github.com/mozilla/pdf.js/wiki/Viewer-options)). The source also accepts `search=` with `phrase=true`, which dispatches a find (`web/pdf_link_service.js:365-376`). The code comments that `page=` borrows Adobe's "Parameters for Opening PDF Files".

**react-pdf** (wojtekmaj, MIT, 11.1.0, depends on `pdfjs-dist` 6.5.438):
- `<Document>`/`<Page>` wrappers with `renderTextLayer` (default `true`) and `customTextRenderer`, e.g. ``({ str, itemIndex }) => str.replace(/ipsum/g, v => `<mark>${v}</mark>`)``. The README warns: "React-PDF applies best-effort filtering to the returned HTML, but you are responsible for ensuring that it is safe" (`packages/react-pdf/README.md` at `v11.1.0`, `:659`, `:689`).
- `workerSrc` "must be set in the same module" as the components (`:95`).
- The text layer needs `react-pdf/dist/Page/TextLayer.css` (`:253-258`).
- **Inference:** `customTextRenderer` sees one text item at a time. A passage spread over many items must first be matched against the page's joined text, then mapped back to item indices and offsets.

**Highlight-oriented wrappers.**
- `react-pdf-highlighter-extended` 8.1.0 (MIT, 2024-07-05) stores highlights in a viewport-independent position format and offers `scrollToHighlight` ([README](https://github.com/DanielArnould/react-pdf-highlighter-extended/blob/main/README.md), lines 6, 89-98). Like `react-pdf-highlighter` 8.0.0-rc.0 it depends on `pdfjs-dist` **4.4.168**, two majors behind (npm registry).
- T3 Code's file preview also uses `pdfjs-dist` (see [t3-code-web-ui.md §9](https://github.com/capinaut/workspace/blob/research/t3-web-ui/docs/research/t3-code-web-ui.md), "Office/PDF file preview").

**Facts that bear on PDF citations.**
- Neither provider returns PDF coordinates. CEEWire gives page numbers taken from its OCR Markdown and text from that Markdown (§1.3), not from the PDF's text layer.
- **Inference:** for a scanned PDF, pdf.js has no text layer to search, so only page-level positioning is possible unless coordinates are added. For a born-digital PDF, the OCR Markdown and the pdf.js text differ in whitespace, hyphenation, table layout and Markdown markup, so matching must be tolerant (§5).
- Hypothesis ignores ASCII whitespace when matching quotes in PDFs, because "text extracted from a PDF by different PDF viewers, including different versions of PDF.js, can often differ in the whitespace between characters and words" (`hypothesis` `src/annotator/anchoring/pdf.ts:384-397`).

---

## 3. Rendering HTML and inline XBRL filings

**What an iXBRL filing is.** It is "a well-formed XML document containing both Markup Elements and Inline XBRL Elements" with an XHTML root. `ix:header` holds "the non-displayed portions" and must be enclosed so it "will not be displayed in the browser". `ix:hidden` holds facts "not to be displayed". `ix:nonFraction`/`ix:nonNumeric` wrap the displayed values. Their optional `id` must be unique in the document set ([Inline XBRL 1.1 Part 1](https://www.xbrl.org/specification/inlinexbrl-part1/rec-2013-11-18/inlinexbrl-part1-rec-2013-11-18.html) §3.1, §3.3.1, §8.1, §9.1, §10.1, §11.1).
**Inference:** a fact could in principle be highlighted by its `ix:nonFraction` element, but neither provider's locator carries an iXBRL fact id or element id today.

**Isolating filed HTML.**
- The `sandbox` attribute "enables a set of extra restrictions on any content hosted by the iframe" ([HTML Standard, `attr-iframe-sandbox`](https://html.spec.whatwg.org/multipage/iframe-embed-object.html#attr-iframe-sandbox)). An empty value applies all restrictions ([MDN iframe](https://developer.mozilla.org/en-US/docs/Web/HTML/Reference/Elements/iframe)).
- Without `allow-same-origin` the frame is "treated as being from a special origin that always fails the same-origin policy" (MDN).
- Setting both `allow-scripts` and `allow-same-origin` for same-origin content lets the page "remove the sandbox attribute and then reload itself" (HTML Standard). The spec also advises: "Potentially hostile files should not be served from the same server as the file containing the iframe element", and serving hostile content "from a separate dedicated domain" (HTML Standard).
- `srcdoc` embeds inline HTML as a document whose URL is `about:srcdoc` ([HTML Standard, `attr-iframe-srcdoc`](https://html.spec.whatwg.org/multipage/iframe-embed-object.html#attr-iframe-srcdoc)).
- **Inference:** for the parent to walk the frame's DOM and highlight, the frame needs `allow-same-origin`. Scripts are then kept off by omitting `allow-scripts`. The other route is a script inside an opaque-origin frame (`allow-scripts` only) driven by `postMessage`.

**Electron** (SPEC §3.8: one Chromium engine everywhere). Its security checklist lists "Do not enable Node.js integration for remote content", "Enable process sandboxing" and "Define a `Content-Security-Policy`". It says "displaying arbitrary content from untrusted sources poses a severe security risk that Electron is not intended to handle" ([Electron security](https://www.electronjs.org/docs/latest/tutorial/security)).

**Sanitising** (DOMPurify 3.5.1, MPL-2.0 OR Apache-2.0).
- It "will strip out everything that contains dangerous HTML and thereby prevent XSS attacks" (`README.md` at tag `3.5.1`, `:39-41`). It supports HTML5, SVG and MathML, and allows CSS by default (`:174`).
- `WHOLE_DOCUMENT` keeps `<html>` (`:443`). `PARSER_MEDIA_TYPE: 'application/xhtml+xml'` parses XHTML (`:473`). `KEEP_CONTENT` defaults to `true`, keeping an element's content when the element is removed (`:453-454`). `ADD_TAGS` widens the allow-list (`:283`).
- **Inference:** with defaults, non-allow-listed `ix:*` elements would be dropped but their text kept. That keeps the visible numbers but loses the fact markup, unless the `ix:*` tags are allow-listed.

**Getting the filed HTML at all.**
- The protocol returns only `url` (§1.1). sec.gov requires a declared User-Agent and allows at most 10 requests per second ([SEC, Accessing EDGAR Data](https://www.sec.gov/search-filings/edgar-search-assistance/accessing-edgar-data)). From this research machine, requests to sec.gov returned HTTP 403, so I could not observe sec.gov's framing or CORS headers.
- **Inference:** a Client fetching sec.gov directly in an iframe or with `fetch` is unverified. Fetching through the Host (which already calls SEC for Capinaut SEC) is the route the existing pieces support. The protocol has no tool for it today.

---

## 4. Finding and highlighting a passage

**W3C Web Annotation selectors** ([Web Annotation Data Model](https://www.w3.org/TR/annotation-model/)):
- `TextQuoteSelector` (§4.2.4): `exact`, plus optional `prefix`/`suffix` to disambiguate. The text "MUST be normalized before recording". Tags are removed and entities decoded. Counting is in Unicode code points.
- `TextPositionSelector` (§4.2.5): `start` (inclusive) and `end` (exclusive), counted over text normalised the same way.
- `RangeSelector` (§4.2.8), with start and end selectors.
- `FragmentSelector` (§4.2.1) with `conformsTo`. For PDF it points to RFC 3778, e.g. `page=10&viewrect=50,50,640,480`.
- `refinedBy` (§4.2.9): a narrower selector applied to the result of a broader one, e.g. page then quote.
- **Inference:** the protocol `Locator` maps onto these. `page` is a PDF FragmentSelector, `char_start/char_end` is a TextPositionSelector (if the base text and unit were fixed), and `section` is a provider-specific fragment. There is no field for a TextQuoteSelector.

**Units.** W3C and Capinaut SEC count code points. CEEWire slices Python strings, which also count code points. JavaScript string indices count UTF-16 code units ([MDN `String.length`](https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Global_Objects/String/length)).
**Inference:** offsets must be converted in the Client wherever text contains characters outside the BMP.

**Libraries.**

| Library | Matching | State |
|---|---|---|
| `dom-anchor-text-quote` 4.0.2 (MIT) | Approximate, via `diff-match-patch`. Splits the quote into 32-character slices (`src/index.js:5-7`, `:89-90`). Context up to 32 characters either side ([README](https://github.com/tilgovi/dom-anchor-text-quote)). | npm release 2017-02-10; last push 2023-07 |
| `@apache-annotator/dom` 0.2.0 (Apache-2.0) | `createTextQuoteSelectorMatcher` is **exact**: "strict character-by-character equivalence, i.e. it is sensitive to whitespace, capitalisation" (`lib/text-quote/match.d.ts:27-31`). `highlightText` wraps text nodes in `<mark>` and returns a remover (`lib/highlight-text.d.ts`). | npm 2021-09-03; project **retired** from the Apache Incubator 2025-08-11 ([incubator page](https://incubator.apache.org/projects/annotator.html)) |
| Hypothesis client anchoring | Tries RangeSelector, then TextPositionSelector (with the quote checked), then TextQuoteSelector (`src/annotator/anchoring/html.ts:76-105`). Quote match: exact `indexOf` first, then `approx-string-match` with up to `min(256, quote.length/2)` errors. Candidates are scored on quote 50, prefix 20, suffix 20 and position 2 (`match-quote.ts:21-44`, `:99`, `:112-146`). | Active (pushed 2026-11-24); used as a reference, not as a package |
| `approx-string-match` 2.0.3 (MIT) | Myers' bit-parallel algorithm, *O((k/32)·n)*, insertions, deletions and substitutions ([npm README](https://www.npmjs.com/package/approx-string-match)) | 2026-11-15 |
| `mark.js` 8.11.1 (MIT) | Keyword or regex marking. `acrossElements`, `ignorePunctuation`, `diacritics` options. `markRanges()` marks start/length ranges ([markjs.io](https://markjs.io/)) | 2018-01-11 |

**Browser-native options** (Electron is Chromium):
- **Text fragments** (`#:~:text=[prefix-,]start[,end][,-suffix]`) are case-insensitive. They run "only on user-initiated navigations" and are "only applied to the main frame; text will not be searched inside `<iframe>`s". The directive is hidden from page scripts ([MDN](https://developer.mozilla.org/en-US/docs/Web/URI/Reference/Fragment/Text_fragments)). **Inference:** not usable for a programmatic highlight inside an embedded filing.
- **CSS Custom Highlight API** (`new Highlight(range)`, `CSS.highlights.set(name, …)`, `::highlight(name)`) styles ranges "without affecting the DOM structure". It is Baseline 2025 (since June 2025). MDN suggests `<mark>` where assistive technology matters ([MDN](https://developer.mozilla.org/en-US/docs/Web/API/CSS_Custom_Highlight_API)).
- **Scrolling**: `Element.scrollIntoView`. For ranges, a temporary element or `Range.getBoundingClientRect()`. **Inference**, standard DOM.

---

## 5. When the text differs slightly

**Where the drift comes from in our sources:**
1. EdgarTools text vs the filed HTML: whitespace, dashes, punctuation spacing, laid-out tables, dropped navigation lines, removed `ix:hidden` (§1.2).
2. OCR Markdown vs the PDF text layer: Markdown markup, page markers, OCR errors, whitespace and hyphenation (§1.3, §2).
3. Documents re-rendered after a parser upgrade. **Inference:** a char offset taken under one EdgarTools version may point elsewhere under another. `as_of` records when the provider confirmed the value, not which renderer produced the text.

**Techniques found in primary sources:**
- **Normalise both sides before matching**, keeping a map back to original offsets. pdf.js does this with NFD and hyphen/EOL handling (`pdf_find_controller.js:94-365`). Capinaut SEC does it for section placement, collapsing whitespace with an index map (`documents.py:121-136`). W3C requires selectors to be recorded over normalised text (§4.2.4).
- **Ignore whitespace entirely** for PDFs (Hypothesis `pdf.ts:384-397`).
- **Exact first, then approximate**, with a cap on errors and scoring by prefix, suffix and position hint (Hypothesis `match-quote.ts`). `dom-anchor-text-quote` uses `diff-match-patch` the same way.
- **Layered selectors**: try the precise one, verify it against the quote, fall back to the quote (Hypothesis `html.ts:76-105`). W3C `refinedBy` expresses page → quote.
- **Degrade to a coarser locator** when no match clears the threshold: the section span from `document.sections` (Capinaut SEC) or the page (CEEWire). The protocol's "finest granularity available" rule (`common.json:202`) means a coarser field is often present alongside.
- **CEEWire's approach**: an 8-word exact phrase from the snippet, no fuzzy step, no cross-element matching (§1.3). It is a working baseline that fails silently when the phrase spans markup.

---

## 6. Original and translation side by side

**What the protocol gives.**
- At most one `translation: {text, source}` per `read_document` result or per search passage. Its `source.origin` is `translated`, with `method`, `from_language` and `to_language` (§1.1).
- The protocol does not say what the translation's `locator` refers to (the original span or offsets into the translated text), whether `max_chars` and `next_cursor` page the translation in step with the original, or at what granularity translations are aligned (passage, page, section).
- Neither provider returns a translation today (§1.2, §1.3).
- **Inference:** the only alignment the protocol guarantees is per result. A passage read and its translation pair up as one unit, so a side-by-side view built from `read_document` aligns at the granularity of the calls the Client makes (per passage, per section or per page).

**Options seen in sources:**
- **Segment pairs from the provider**: call `read_document` per section or page and show `text` and `translation.text` in two columns. Each row is one call. Scroll sync is trivial because rows are paired.
- **Two independently rendered documents with synced scrolling**: track which segment is in view on one side with `IntersectionObserver` ("asynchronously observe changes in the intersection of a target element with an ancestor element", Baseline widely available since 2019, [MDN](https://developer.mozilla.org/en-US/docs/Web/API/Intersection_Observer_API)), then `scrollIntoView` the paired segment on the other. This needs shared segment ids on both sides. **Inference:** neither the protocol nor the providers supply such ids, so they would be computed by the Client (e.g. per section or page).
- **Layout-preserving document translation** of the original file: e.g. DeepL's document API accepts `pdf`, `htm/html`, `docx` and more, and is described as "translating whole documents with formatting preservation" ([DeepL API, documents](https://developers.deepl.com/api-reference/document)). **Inference:** such output would need its own source block with origin `translated` to satisfy `SPEC.md:83`/`:90`. It is a translated *rendition*, which the protocol has no slot for.
- **Highlight in both columns**: the original side uses §4–§5 matching. On the translated side, the cited span is the whole translated segment, unless the translator returns alignment. Nothing in the sources does.

---

## 7. Gaps the prototype will run into (facts, not proposals)

1. There is no text-quote field in `Locator` and no quote in the note's footnote. The viewer must re-read the text at the locator before it can highlight (§1.1).
2. Char offsets do not say which text they index or in what unit. Capinaut SEC documents code points into EdgarTools' rendering. CEEWire uses its Markdown (§1.2–§1.4).
3. There is no way to fetch the original file through the protocol, only `url`. sec.gov access needs a declared User-Agent (§3).
4. Capinaut SEC fact locators (`table/row/column/cell`) cannot be opened with `read_document` (§1.2).
5. There are no PDF coordinates from either provider. CEEWire pages come from OCR Markdown markers (§1.3).
6. No provider emits `translation`. Its locator semantics and paging are unspecified (§6).
7. The conformance suite does not check that the text at a locator contains the passage (§1.1).
