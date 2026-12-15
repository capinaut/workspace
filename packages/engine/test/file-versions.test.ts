import { test } from "node:test";
import assert from "node:assert/strict";
import type { NoteAuthor } from "@capinaut/contracts";
import { type ChangeMeta, countPassages, groupVersions, hunksOf, passagesOf, type TextPatch, writeChangeMessage } from "../src/file-versions.ts";

const analyst = (device: string): NoteAuthor => ({ _tag: "Analyst", device });
const session = (id: string): NoteAuthor => ({ _tag: "Agent", harness: "claude-code", sessionId: id });
const disk: NoteAuthor = { _tag: "Disk" };

/** A linear history: each change depends on the one before. */
const history = (changes: ReadonlyArray<readonly [author: NoteAuthor | null, minute: number, extra?: Parameters<typeof writeChangeMessage>[1]]>) =>
  changes.map(([author, minute, extra], i): ChangeMeta => ({
    hash: `h${i}`,
    deps: i === 0 ? [] : [`h${i - 1}`],
    time: Date.UTC(2026, 11, 8, 10, minute) / 1000,
    message: author === null ? null : writeChangeMessage(author, extra),
  }));

const shape = (changes: ReadonlyArray<ChangeMeta>) =>
  groupVersions(changes).versions.map((v) => [v.id, v.before.join(), v.heads.join(), v.author._tag]);

test("one version per sitting, per session and per change on disk", () => {
  const changes = history([
    [null, 0],
    [session("s_1"), 0],
    [session("s_1"), 30],
    [disk, 31],
    [disk, 31],
    [analyst("mac"), 40, { sitting: "a" }],
    [analyst("mac"), 45, { sitting: "a" }],
    [analyst("mac"), 47, { sitting: "b" }],
    [analyst("phone"), 47, { sitting: "c" }],
  ]);
  assert.deepEqual(shape(changes), [
    ["h1", "h0", "h2", "Agent"],
    ["h3", "h2", "h3", "Disk"],
    ["h4", "h3", "h4", "Disk"],
    ["h5", "h4", "h6", "Analyst"],
    ["h7", "h6", "h7", "Analyst"],
    ["h8", "h7", "h8", "Analyst"],
  ]);
  const { versionOf } = groupVersions(changes);
  assert.equal(versionOf.get("h0"), undefined);
  assert.equal(versionOf.get("h6"), "h5");
});

test("a session interrupted by the analyst's edits is two versions", () => {
  const changes = history([
    [session("s_1"), 0],
    [analyst("mac"), 1, { sitting: "a" }],
    [session("s_1"), 2],
  ]);
  assert.deepEqual(shape(changes).map(([id]) => id), ["h0", "h1", "h2"]);
});

test("without a sitting id, a 10-minute pause ends the analyst's sitting", () => {
  const changes = history([
    [analyst("mac"), 0],
    [analyst("mac"), 10],
    [analyst("mac"), 21],
  ]);
  assert.deepEqual(shape(changes).map(([id]) => id), ["h0", "h2"]);
});

test("a restore is always its own version and says what it restored", () => {
  const changes = history([
    [analyst("mac"), 0, { sitting: "a" }],
    [analyst("mac"), 1, { sitting: "a", restored: "h9" }],
    [analyst("mac"), 2, { sitting: "a" }],
  ]);
  const { versions } = groupVersions(changes);
  assert.deepEqual(versions.map((v) => [v.id, v.restored]), [["h0", undefined], ["h1", "h9"], ["h2", undefined]]);
});

test("concurrent changes: a version's heads are the tips of everything up to it", () => {
  const changes: Array<ChangeMeta> = [
    { hash: "a", deps: [], time: 0, message: writeChangeMessage(disk) },
    { hash: "b", deps: ["a"], time: 60, message: writeChangeMessage(session("s_1")) },
    { hash: "c", deps: ["a"], time: 61, message: writeChangeMessage(analyst("mac"), { sitting: "x" }) },
  ];
  assert.deepEqual(shape(changes), [
    ["a", "", "a", "Disk"],
    ["b", "a", "b", "Agent"],
    ["c", "b", "b,c", "Analyst"],
  ]);
});

test("hunks: what's new in the newer text, with the older wording it replaced", () => {
  const before = "Margins held. Capital is thin.";
  // "thin" → "adequate", then " Mostly" inserted at 13.
  const hunks = hunksOf(before, [
    { action: "del", index: 25, length: 4 },
    { action: "splice", index: 25, value: "adequate" },
    { action: "splice", index: 13, value: " Mostly" },
  ]);
  const after = "Margins held. Mostly Capital is adequate.";
  assert.deepEqual(hunks, [
    { from: 13, to: 20, removed: "" },
    { from: 32, to: 40, removed: "thin" },
  ]);
  assert.equal(after.slice(32, 40), "adequate");
});

test("hunks: a deletion is empty where it was; text added and removed again leaves nothing", () => {
  assert.deepEqual(hunksOf("One. Two. Three.", [{ action: "del", index: 4, length: 5 }]), [{ from: 4, to: 4, removed: " Two." }]);
  assert.deepEqual(hunksOf("One.", [{ action: "splice", index: 4, value: " Two." }, { action: "del", index: 4, length: 5 }]), []);
  assert.deepEqual(hunksOf("abc", [{ action: "put", value: "xyz" }]), [{ from: 0, to: 3, removed: "abc" }]);
  // A deletion right after new text belongs to it.
  assert.deepEqual(hunksOf("abcd", [{ action: "splice", index: 0, value: "x" }, { action: "del", index: 1, length: 3 }]), [
    { from: 0, to: 1, removed: "abc" },
  ]);
});

test("passages: counted between blank lines, front matter left out", () => {
  const text = "---\nstatus: draft\n---\n# T\n\nOne new.\n\nTwo changed.\n\nThree.";
  const bodyStart = text.indexOf("# T");
  const at = (s: string) => text.indexOf(s);
  assert.deepEqual(
    countPassages(text, bodyStart, [
      { from: at("draft"), to: at("draft") + 5, removed: "reviewed" },
      { from: at("One") - 2, to: at("One") + 8, removed: "" },
      { from: at("changed"), to: at("changed") + 7, removed: "old" },
      { from: at("Three") + 2, to: at("Three") + 2, removed: "x" },
      { from: at("Three"), to: at("Three"), removed: "Gone.\n\nAlso gone.\n\n" },
    ]),
    { changed: 2, added: 1, removed: 2 },
  );
  // New text across every passage: each is added.
  assert.deepEqual(countPassages(text, bodyStart, [{ from: bodyStart, to: text.length, removed: "" }]), { changed: 0, added: 4, removed: 0 });
  // A word added to a passage, or taken from its end, changes it.
  assert.deepEqual(countPassages(text, bodyStart, [{ from: at("Two") + 3, to: at("Two") + 4, removed: "" }]), { changed: 1, added: 0, removed: 0 });
  assert.deepEqual(countPassages(text, bodyStart, [{ from: text.length, to: text.length, removed: " Four." }]), { changed: 1, added: 0, removed: 0 });
});

test("passages: CRLF text has passages too", () => {
  const text = "# T\r\n\r\nOne.\r\n\r\nTwo.\r\n";
  assert.deepEqual(passagesOf(text).map((p) => text.slice(p.from, p.to)), ["# T", "One.", "Two."]);
  assert.deepEqual(countPassages(text, 0, [{ from: text.indexOf("Two"), to: text.indexOf("Two") + 4, removed: "" }]), { changed: 0, added: 1, removed: 0 });
});

test("a passage added or taken out between passages that start alike lands on whole passages", () => {
  // As Automerge's updateText diffs them: the longest shared start is kept.
  const added = "Intro.\n\nTomorrow it snows.\n\nToday it rains.";
  const hunks = hunksOf("Intro.\n\nToday it rains.", [{ action: "splice", index: 10, value: "morrow it snows.\n\nTo" }]);
  assert.deepEqual(hunks, [{ from: 8, to: 28, removed: "" }]);
  assert.equal(added.slice(8, 28), "Tomorrow it snows.\n\n");
  assert.deepEqual(countPassages(added, 0, hunks), { changed: 0, added: 1, removed: 0 });

  const left = "A para.\n\nThe y is small.";
  const removed = hunksOf("A para.\n\nThe x is big.\n\nThe y is small.", [{ action: "del", index: 13, length: 15 }]);
  assert.deepEqual(removed, [{ from: 9, to: 9, removed: "The x is big.\n\n" }]);
  assert.deepEqual(countPassages(left, 0, removed), { changed: 0, added: 0, removed: 1 });
});

test("passages: a split, the words of a passage's end with the next passage, and a passage left as blank lines", () => {
  const split = "One part.\n\nOther part.";
  assert.deepEqual(countPassages(split, 0, [{ from: 9, to: 11, removed: " " }]), { changed: 2, added: 0, removed: 0 });
  // Split at a line break that was there: the new one lands after it.
  assert.deepEqual(countPassages("A.\n\nB.", 0, [{ from: 3, to: 4, removed: "" }]), { changed: 2, added: 0, removed: 0 });
  // White space that splits nothing: a trailing space, an extra blank line.
  assert.deepEqual(countPassages("A. \n\nB.", 0, [{ from: 2, to: 3, removed: "" }]), { changed: 0, added: 0, removed: 0 });
  assert.deepEqual(countPassages("A.\n\n\nB.", 0, [{ from: 4, to: 5, removed: "" }]), { changed: 0, added: 0, removed: 0 });
  assert.deepEqual(countPassages("A  b.\n\nC.", 0, [{ from: 2, to: 3, removed: "" }]), { changed: 1, added: 0, removed: 0 });
  const joined = "A one.\n\nC.";
  assert.deepEqual(countPassages(joined, 0, [{ from: 6, to: 6, removed: " A two.\n\nB para." }]), { changed: 1, added: 0, removed: 1 });
  const blank = "# T\n\nFirst.\n\n";
  assert.deepEqual(countPassages(blank, 0, [{ from: blank.length, to: blank.length, removed: "Second." }]), { changed: 0, added: 0, removed: 1 });
});

test("hunks moved to whole passages stay in order and apart", () => {
  const rebuild = (after: string, hunks: ReadonlyArray<{ from: number; to: number; removed: string }>) =>
    [...hunks].sort((a, b) => b.from - a.from).reduce((text, h) => text.slice(0, h.from) + h.removed + text.slice(h.to), after);
  const cases: Array<[string, Array<Extract<TextPatch, { action: "splice" | "del" }>>]> = [
    ["a\n\nX\n\nZX\n\nX\n\n", [{ action: "del", index: 3, length: 4 }, { action: "splice", index: 7, value: "\n\nX" }]],
    ["a\n\nX\n", [{ action: "splice", index: 1, value: "\n\n\nX\n" }, { action: "splice", index: 9, value: "\n\n\nX" }]],
  ];
  for (const [before, patches] of cases) {
    let after = before;
    for (const p of patches) after = p.action === "splice" ? after.slice(0, p.index) + p.value + after.slice(p.index) : after.slice(0, p.index) + after.slice(p.index + p.length);
    const hunks = hunksOf(before, patches);
    for (let i = 1; i < hunks.length; i++) assert.ok(hunks[i]!.from > hunks[i - 1]!.to, JSON.stringify(hunks));
    assert.equal(rebuild(after, hunks), before);
  }
});
