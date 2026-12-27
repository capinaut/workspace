import { test } from "node:test";
import assert from "node:assert/strict";
import { replacesPanel, sidePanelOf } from "../src/side-panel.ts";

const note = "notes/2026-12-08-debt.md";

test("a note's query opens one thing in the side panel: a citation, a search for candidate sources, or a Side question", () => {
  assert.equal(sidePanelOf("?c=s1", note)?._tag, "Citation");
  assert.equal(sidePanelOf("?find=120-348&part=uncited", note)?._tag, "Search");
  assert.equal(sidePanelOf("?ask=120-348", note)?._tag, "SideQuestion");
  assert.equal(sidePanelOf("?side=se_1", note)?._tag, "SideQuestion");
  assert.equal(sidePanelOf("?history", note), undefined);
  assert.equal(sidePanelOf("", note), undefined);
});

test("← Back shows only when the panel replaced something it held", () => {
  // Navigate to source from the note itself: nothing was in the panel.
  assert.equal(replacesPanel("", "?c=s1&sel=120-348", note), false);
  assert.equal(replacesPanel("", "?find=120-348", note), false);
  assert.equal(replacesPanel("?history", "?ask=120-348", note), false);
  // Search instead, from the citation Navigate to source opened; a Side question from a search that found nothing.
  assert.equal(replacesPanel("?c=s1&sel=120-348", "?find=120-348", note), true);
  assert.equal(replacesPanel("?find=120-348", "?ask=120-348", note), true);
  assert.equal(replacesPanel("?find=120-348", "?find=120-348&part=uncited", note), true);
  // Another of the selection's citations, opened from the list above the viewer.
  assert.equal(replacesPanel("?c=s1&sel=120-348", "?c=s2&sel=120-348", note), true);
  // Stepping from citation to citation in the viewer has its own ‹ ›.
  assert.equal(replacesPanel("?c=s1", "?c=s2", note), false);
});
