# Design direction

Decided in [Design direction for the web UI](https://github.com/capinaut/workspace/issues/13), by reacting to three rough directions and then a mix of them. The prototype is on [`prototype/design-direction`](https://github.com/capinaut/workspace/tree/prototype/design-direction/prototypes/design-direction); variant **D · Mixed** is the chosen one.

| Dossier | Note, reading view |
| --- | --- |
| ![Dossier](images/dossier.png) | ![Note](images/note-reading.png) |

## A mix of three directions

- **Shell:** compact everywhere: the sidebar, a breadcrumb top bar, the status line and the ⌘K palette.
- **Notes:** a roomy reading view in a serif face.
- **Citations:** the document viewer opens beside the note ([Notes, citations and the document viewer](notes-and-citations.md)).
- **Dossier:** a key-facts strip at the top ([Dossier and Thesis](dossier.md)).

## Type

- **Note text:** a serif at reading size, about 18–19 px, in a column of about 65 characters. This covers evidence notes, Analyst notes, Thesis prose and document text in the viewer.
- **Everything else:** a sans UI face, with a mono face for figures and keys.
- **Reading settings are per device:** font family, size and line spacing are never stored in a note. Serif is only the default.

## Density

- **Compact by default** for lists, tables and the shell. Reading stays roomy.
- **A "comfortable" row height** arrives with Settings in slice 8.

## Colour

- **One accent colour.**
- **Fixed meanings:** grey for verified, amber `?` for to-check, red `✗` for broken.
- **Purple always means the analyst's own writing:** margin marks, analyst passages, Analyst notes, Field Notes, and values "edited by you".
- **Health is always a symbol and a colour, never colour alone.**

## Theme

The theme follows the OS. Light and dark are both first-class from slice 1.

![Note in dark mode](images/note-reading-dark.png)

## Key hints

Key hints show on primary actions and in the palette, and always reflect the analyst's own bindings. A setting hides them.

## Not a design system

The exact typefaces, palette values and spacing scale are chosen when slice 1 is built, within this direction. The values live in `packages/tokens` ([Codebase](codebase.md)), so the iPhone app uses the same meanings.
