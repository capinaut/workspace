# Prototype: design direction for the web UI (throwaway)

For [workspace#13](https://github.com/capinaut/workspace/issues/13). Not merged.

Open `index.html` in a browser. There is no build step, and fonts load from Google Fonts. Three directions are drawn on the same three screens. The layout follows the information architecture decided in #8; the directions differ in density, typography, how citations appear, and chrome.

- **A · Desk:** dense, dark by default, close to T3 Code. The Inbox is a list with a detail pane. Citations are small ids coloured by health, a click opens a popover, and a citation rail sits on the right.
- **B · Journal:** editorial, light paper by default, serif type for reading. The Inbox reads as a morning briefing. Citations are numbered sidenotes in the margin.
- **D · Mixed (chosen):** A's shell, C's key-facts strip and side-by-side document viewer, and B's serif reading view with quiet citation marks (grey when verified, amber `?` or red `✗` when not). It follows the OS theme and opens by default. `H` hides key hints.
- **C · Workbench:** data-dense panels. The Inbox is a table with the detail and the source excerpt below it. The Dossier opens with a key-facts strip. A note opens with the document viewer beside it.

Keys: `←`/`→` switch direction, `1`/`2`/`3` switch screen, `T` toggles theme, `⌘K`/`Ctrl+K` opens the palette, `J`/`K` move between rows, `O` opens the Dossier, `Enter` opens a note, `C` opens a citation, `?` lists shortcuts. URL: `?v=A|B|C&s=inbox|dossier|note&t=light|dark`.

`out/` has screenshots of every screen, `design-walkthrough.mp4` (A–C) and `mixed-walkthrough.mp4` (D). The companies and figures are invented.
