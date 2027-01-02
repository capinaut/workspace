import { test } from "node:test";
import assert from "node:assert/strict";
import type { HistoryVersion } from "@capinaut/contracts";
import { dayLabel, passageChange, plainWords, removalsBetween, versionLine, versionsByDay, visibleChanges } from "../src/history-display.ts";

const version = (over: Partial<HistoryVersion>): HistoryVersion => ({
  id: "v",
  author: { _tag: "Analyst", device: "dev-1" },
  startedAt: "2026-12-14T13:50:00.000Z",
  at: "2026-12-14T14:02:00.000Z",
  kind: "edited",
  passages: { changed: 2, added: 1, removed: 0 },
  ...over,
});
const line = (v: HistoryVersion, playbook?: string) => {
  const l = versionLine(v, { playbook, devices: { "dev-1": "studio-mac" }, locale: "en-US" });
  return [l.who, l.what, l.device, l.kind];
};

test("a draft's first version is the analyst's doing, though the words are the agent's", () => {
  const made = version({ author: { _tag: "Agent", harness: "claude-code" }, kind: "created" });
  assert.deepEqual(versionLine(made, { file: "draft" }), { who: "You", what: "started a draft from the agent’s proposal", kind: "analyst" });
  assert.equal(versionLine({ ...made, kind: "edited" }, { file: "draft" }).what, "was made again from the agent’s proposal");
  assert.equal(versionLine(version({ kind: "created" }), { file: "draft" }).what, "wrote this draft");
});

test("a Thesis's History says which signed version each step is about", () => {
  const signed = { version: 1, path: "thesis.md" };
  const what = (over: Partial<HistoryVersion>, file: "draft" | "Thesis") => {
    const { who, what } = versionLine(version(over), { file });
    return `${who} ${what}`;
  };
  assert.equal(what({ kind: "signed", signed }, "Thesis"), "You signed v1");
  assert.equal(what({ kind: "created", signed }, "draft"), "You started a draft from v1");
  assert.equal(what({ kind: "restored", signed }, "Thesis"), "You put v1 back as it was signed");
  assert.equal(what({ author: { _tag: "Disk" }, passages: { changed: 1, added: 0, removed: 0 } }, "Thesis"), "The signed file changed on disk outside Capinaut, 1 passage changed");
});

test("each version is one plain line: who, what, and the analyst's device", () => {
  assert.deepEqual(line(version({})), ["You", "edited 3 passages", "studio-mac", "analyst"]);
  assert.deepEqual(line(version({ author: { _tag: "Analyst", device: "unknown" }, passages: { changed: 1, added: 0, removed: 0 } })), [
    "You", "edited 1 passage", undefined, "analyst",
  ]);
  assert.deepEqual(
    line(version({ author: { _tag: "Agent", harness: "claude-code", sessionId: "s_1" }, sessionName: "Deep dive", kind: "created" }), "Business Model"),
    ["Deep dive · Business Model", "wrote this note", undefined, "agent"],
  );
  assert.deepEqual(line(version({ author: { _tag: "Agent", harness: "claude-code" } })), ["Claude Code", "changed 3 passages", undefined, "agent"]);
  assert.deepEqual(line(version({ author: { _tag: "Disk" }, passages: { changed: 0, added: 1, removed: 0 } })), [
    "Changed on disk", "outside Capinaut, 1 passage added", undefined, "disk",
  ]);
  assert.deepEqual(line(version({ author: { _tag: "Disk" }, passages: { changed: 2, added: 1, removed: 1 } }))[1], "outside Capinaut, 1 passage added, 2 changed, 1 removed");
  assert.deepEqual(line(version({ author: { _tag: "Disk" }, kind: "deleted" })).slice(0, 2), ["Deleted on disk", "outside Capinaut"]);
});

test("a restore names the version it put back", () => {
  const restored = version({ kind: "restored", restoredFrom: { id: "old", at: "2026-12-08T14:43:00.000Z" } });
  assert.match(line(restored)[1]!, /^restored the version of Tue, Dec 8, \d{1,2}:43 [AP]M$/);
});

test("marking reviewed or back to draft is its own line", () => {
  assert.deepEqual(line(version({ kind: "reviewed" })), ["You", "marked this note reviewed", "studio-mac", "analyst"]);
  assert.deepEqual(line(version({ kind: "markedDraft" })), ["You", "set this note back to draft", "studio-mac", "analyst"]);
});

test("versions are grouped by day: Today, Yesterday, then dates", () => {
  const now = new Date("2026-12-15T12:00:00");
  assert.equal(dayLabel("2026-12-15T09:00:00", now), "Today");
  assert.equal(dayLabel("2026-12-14T23:00:00", now), "Yesterday");
  assert.equal(dayLabel("2026-12-08T09:00:00", now, "en-US"), "Tuesday, December 8");
  assert.equal(dayLabel("2025-12-08T09:00:00", now, "en-US"), "Monday, December 8, 2025");
  const days = versionsByDay([{ at: "2026-12-15T10:00:00" }, { at: "2026-12-15T09:00:00" }, { at: "2026-12-08T09:00:00" }], now, "en-US");
  assert.deepEqual(days.map((d) => [d.day, d.versions.length]), [["Today", 2], ["Tuesday, December 8", 1]]);
});

test("a past version tints the passages it changed, with their old wording", () => {
  const text = "---\nstatus: draft\n---\n# Model\n\nMargins held. Mostly.\n\nCapital is adequate.[^s1]\n\nAsk IR.\n\n[^s1]: provider=ceewire; page=9\n";
  const at = (s: string) => text.indexOf(s);
  const changes = [
    { from: at("draft"), to: at("draft") + 5, removed: "reviewed" },
    { from: at(" Mostly."), to: at(" Mostly.") + 8, removed: "" },
    { from: at("adequate"), to: at("adequate") + 8, removed: "thin" },
    { from: at("Ask IR."), to: at("Ask IR."), removed: "Sell.\n\n" },
    { from: at("page=9") + 5, to: at("page=9") + 6, removed: "8" },
    { from: text.length, to: text.length, removed: "[^s2]: provider=ceewire; page=2\n" },
  ];
  const shown = visibleChanges(text, at("# Model"), changes);
  assert.deepEqual(shown.map((c) => c.removed), ["", "thin", "Sell.\n\n"]);

  const passage = (s: string) => [at(s), at(s) + s.length] as const;
  assert.deepEqual(passageChange(text, ...passage("# Model"), shown), { changed: false });
  assert.deepEqual(passageChange(text, ...passage("Margins held. Mostly."), shown), { changed: true });
  const capital = passageChange(text, ...passage("Capital is adequate.[^s1]"), shown);
  assert.deepEqual(capital, { changed: true, was: "Capital is thin.[^s1]" });
  assert.equal(plainWords(capital.was!), "Capital is thin.");
  // A whole passage taken out shows where it was: before "Ask IR.".
  const passages = ["# Model", "Margins held. Mostly.", "Capital is adequate.[^s1]", "Ask IR."].map((s) => ({ from: at(s), to: at(s) + s.length }));
  assert.deepEqual(removalsBetween(shown, passages), [{ before: 3, removed: "Sell.\n\n" }]);
});

test("a removal at a passage's edge is in it; a line or passage taken out shows where it was", () => {
  const text = "# T\n\nCapital is thin.\n\nKeep.[^s1]\n\n[^s1]: provider=ceewire; page=9\n";
  const at = (s: string) => text.indexOf(s);
  const passages = ["# T", "Capital is thin.", "Keep.[^s1]"].map((s) => ({ from: at(s), to: at(s) + s.length }));
  const firstWord = { from: at("Capital"), to: at("Capital"), removed: "Old " };
  const lastSentence = { from: at("thin.") + 5, to: at("thin.") + 5, removed: " Really." };
  assert.deepEqual(passageChange(text, passages[1]!.from, passages[1]!.to, [firstWord]), { changed: true, was: "Old Capital is thin." });
  assert.deepEqual(passageChange(text, passages[1]!.from, passages[1]!.to, [lastSentence]), { changed: true, was: "Capital is thin. Really." });
  assert.deepEqual(removalsBetween([firstWord, lastSentence], passages), []);
  // The last passage above the footnotes, taken out, still shows.
  const lastPassage = { from: at("[^s1]:"), to: at("[^s1]:"), removed: "Gone paragraph.\n\n" };
  assert.deepEqual(visibleChanges(text, 0, [lastPassage]), [lastPassage]);
  assert.deepEqual(removalsBetween([lastPassage], passages), [{ before: 3, removed: "Gone paragraph.\n\n" }]);
  // A citation mark taken out leaves no words to show.
  assert.deepEqual(removalsBetween([{ from: at("Keep.") + 5, to: at("Keep.") + 5, removed: "[^s2]\n" }], passages), []);
});

test("a calc file's lines say calc file", () => {
  const created = versionLine(version({ author: { _tag: "Agent", harness: "claude-code" }, kind: "created" }), { file: "calc file" });
  assert.equal(created.what, "wrote this calc file");
});

test("plain words drop Markdown, footnote marks and analyst markers", () => {
  assert.equal(plainWords("- **Loans** grew.[^s1] <!-- analyst 2026-12-13 -->Fast.<!-- /analyst -->"), "Loans grew. Fast.");
  assert.equal(plainWords("| a | b |\n|---|---|\n| 1 | 2 |"), "a | b 1 | 2");
});

test("a passage taken out between two passages shows where it was, not in either", () => {
  // The Host gives the removal on whole passages: "The x is big.\n\n" before "The y is small.".
  const text = "A para.\n\nThe y is small.";
  const passages = [{ from: 0, to: 7 }, { from: 9, to: 24 }];
  const removal = { from: 9, to: 9, removed: "The x is big.\n\n" };
  assert.deepEqual(passageChange(text, 9, 24, [removal]), { changed: false });
  assert.deepEqual(removalsBetween([removal], passages), [{ before: 1, removed: "The x is big.\n\n" }]);
});
