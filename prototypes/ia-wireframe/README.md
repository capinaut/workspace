# PROTOTYPE: information architecture wireframe (throwaway)

Answers [Information architecture and v1 screen inventory](https://github.com/capinaut/workspace/issues/8) on the [Capinaut web UI spec](https://github.com/capinaut/workspace/issues/2) map. Never merged.

- `index.html`: open in a browser. `?variant=A|B|C` (or ← / →) switches the navigation shell; `?tour=1` replays the walkthrough. J/K, Enter, Esc, Ctrl/⌘K, `G` + letter work.
- Greyscale placeholders only: colours, type and sizes are not decisions (that is the design direction ticket).
- **Verdict:** variant **B** (sidebar with live lists) won. See the resolution comment on the ticket for every decision.
- `capture.py` regenerates the screenshots and `ia-walkthrough.mp4/.gif` (Playwright + system Chrome + ffmpeg).
