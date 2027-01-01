import { test } from "node:test";
import assert from "node:assert/strict";
import type { AuthorshipRange, NoteAuthor } from "@capinaut/contracts";
import { applyTextChanges as applyChanges } from "@capinaut/contracts";
import { guardAnalystNote, guardSessionWrite, type Version } from "../src/analyst-guard.ts";

const agent: NoteAuthor = { _tag: "Agent", harness: "claude-code" };
const analyst: NoteAuthor = { _tag: "Analyst", device: "dev-1" };

/** A version of the note with the analyst's passages in «guillemets». */
const version = (marked: string): Version => {
  let text = "";
  const authorship: Array<AuthorshipRange> = [];
  for (const [i, part] of marked.split(/[«»]/).entries()) {
    if (!part) continue;
    authorship.push({ from: text.length, to: text.length + part.length, author: i % 2 ? analyst : agent, at: "2026-12-13T09:00:00.000Z", version: "v" });
    text += part;
  }
  return { text, authorship };
};
/** The session writes `next` over the note as the Host has it, having read `seen` (the same, unless given). */
const write = (next: string, current: string, seen?: string) => {
  const now = version(current);
  const read = seen === undefined ? now : version(seen);
  const guarded = guardSessionWrite(now, next, read);
  // On `seen`, the store merges the analyst's later edits in.
  return { text: applyChanges((guarded.onSeen ? read : now).text, guarded.changes), kept: guarded.kept, ...(guarded.onSeen ? { onSeen: true } : {}) };
};

test("a write that leaves the analyst's text alone applies as it is", () => {
  assert.deepEqual(write("Margins held. Mostly.\nCapital is adequate.\n", "Margins held.« Mostly.»\nCapital is thin.\n"), {
    text: "Margins held. Mostly.\nCapital is adequate.\n",
    kept: 0,
  });
  assert.deepEqual(write("", "No analyst text.\n"), { text: "", kept: 0 });
});

test("a write from a copy without the analyst's edit keeps their passage in place; the session hears of it only if it read it", () => {
  const next = "# Valuation\n\nP/B is 0.6x.\n\n## Peers\n\nPeers trade at 0.9x.\n";
  const withCheap = "# Valuation\n\nP/B is 0.6x. Cheap.\n\n## Peers\n\nPeers trade at 0.9x.\n";
  // On disk when the session read it: kept, and counted.
  assert.deepEqual(write(next, "# Valuation\n\nP/B is 0.6x.« Cheap.»\n"), { text: withCheap, kept: " Cheap.".length });
  // Still waiting to be written: the session couldn't have read it. Its write doesn't meet their
  // sentence, so it applies to the copy it read, and the store merges their sentence in.
  assert.deepEqual(write(next, "# Valuation\n\nP/B is 0.6x.« Cheap.»\n", "# Valuation\n\nP/B is 0.6x.\n"), { text: next, kept: 0, onSeen: true });
});

test("words the session writes where the analyst added text it never read apply beside it", () => {
  // The analyst's words weren't on disk yet when the session read the file.
  const out = write("Margins are thin and falling.\nNext.\n", "Margins are thin« because of deposit costs».\nNext.\n", "Margins are thin.\nNext.\n");
  assert.deepEqual(out, { text: "Margins are thin and falling because of deposit costs.\nNext.\n", kept: 0 });
  // Both replaced the same word: the session's goes beside theirs.
  assert.equal(write("CET1 was weak.\n", "CET1 was «strong».\n", "CET1 was solid.\n").text, "CET1 was weak strong.\n");
});

test("without an older copy, a whole-file write keeps the analyst's passage and applies the rest", () => {
  assert.deepEqual(write("Margins held.\nCapital is adequate.\n", "Margins held.« Mostly on pricing.»\nCapital is thin.\n"), {
    text: "Margins held. Mostly on pricing.\nCapital is adequate.\n",
    kept: " Mostly on pricing.".length,
  });
});

test("replacing the analyst's words within a line doesn't apply", () => {
  assert.equal(write("CET1 was 18.2%.\n", "CET1 was «18.4%».\n").text, "CET1 was 18.4%.\n");
  assert.equal(write("CET1 was 19.2%.\n", "CET1 was «18.4%».\n").text, "CET1 was 18.4%.\n");
  assert.equal(write("CET1 was weak.\n", "CET1 was «strong».\n").text, "CET1 was strong.\n");
  // Gluing letters onto one of their words changes it too.
  assert.equal(write("A xB C y\n", "A «B» C\n").text, "A B C y\n");
  // An older copy where the agent's own word stood there doesn't explain the change away.
});

test("words added beside the analyst's text apply", () => {
  assert.deepEqual(write("A x B C y\n", "A «B» C\n"), { text: "A x B C y\n", kept: 0 });
});

test("dropping one analyst passage while keeping another duplicates nothing", () => {
  assert.equal(
    write("Intro.\n\nCET1 is not thin.\n", "Intro.\n«Analyst paragraph that is rather long and detailed.»\nCET1 is «not» thin.\n").text,
    // The blank line the session wrote stays; the paragraph it dropped is kept, once.
    "Intro.\nAnalyst paragraph that is rather long and detailed.\n\nCET1 is not thin.\n",
  );
  assert.equal(write("A ok. B short.\n", "A «ok». B «very long analyst sentence».\n").text, "A ok. B very long analyst sentence.\n");
});

test("new lines written in place of the analyst's passage follow it", () => {
  assert.equal(
    write("A x b.\nSession line one.\nSession line two.\n", "A «x» b.\n«Long analyst sentence here.»\n").text,
    "A x b.\nLong analyst sentence here.\nSession line one.\nSession line two.\n",
  );
});

test("rewriting the analyst's sentence, or one holding their words, keeps every word of theirs once", () => {
  const replaced = write("A x b.\nSession sentence.\n", "A «x» b.\n«Long analyst sentence here.»\n");
  assert.equal(replaced.text, "A x b.\nLong analyst sentence here.\n");
  assert.ok(replaced.kept > 0);
  const out = write("Capital looks adequate.\n", "Capital is «very» thin.\n");
  assert.equal(out.kept, "very".length);
  // Their word keeps its own line rather than running into the session's rewrite.
  assert.equal(out.text, "very\nCapital looks adequate.\n");
});

test("a number or word the analyst changed part of is theirs whole", () => {
  assert.equal(write("In 2023 revenue grew.\n", "In 202«5» revenue grew.\n").text, "In 2025 revenue grew.\n");
  assert.equal(write("Capital is weak.\n", "Capital is s«trong».\n").text, "Capital is strong.\n");
  assert.equal(write("P/B is 0.7x.\n", "P/B is 0.«8»x.\n").text, "P/B is 0.8x.\n");
  assert.equal(write("CET1 was 19.5%.\n", "CET1 was 18.«4»%.\n").text, "CET1 was 18.4%.\n");
});

test("kept passages stay apart from each other and from the session's lines", () => {
  assert.equal(write("", "Line 1 «alpha» end1\nLine 2 «beta» end2\n").text, "alpha\nbeta\n");
  assert.equal(write("", "«First.»\nMiddle.\n«Second.»\n").text, "First.\nSecond.\n");
  assert.equal(write("Completely different sentence here.\n", "A «one» B «two» C.\n").text, "one two\nCompletely different sentence here.\n");
  // The analyst's last line has no line break.
  assert.equal(write("…fine.\n\n## Risks\n\nRates.\n", "…fine.\n«\nI disagree.»").text, "…fine.\n\nI disagree.\n## Risks\n\nRates.\n");
  assert.equal(write("# Heading", "# Heading\n«Analyst para.»").text, "# Heading\nAnalyst para.");
  assert.equal(write("A\nB\n", "«A»").text, "A\nB\n");
});

test("a session rewriting its own section from memory doesn't write it twice", () => {
  const intro = "# Bank\n\nIntro line.\n";
  const section = "## Capital\n\nCET1 is 14.1%.\n";
  const next = `${intro}## Capital\n\nThe buffer over requirements narrowed this year.\n`;
  const out = write(next, `${intro}${section}«\nAnalyst: fine.»\n`);
  assert.equal(out.text, `${intro}## Capital\n\n\nAnalyst: fine.\nThe buffer over requirements narrowed this year.\n`);
});

test("lines a session adds between the analyst's lines go in; words it adds within their passage don't", () => {
  assert.deepEqual(write("First line.\nSession added this.\nSecond line.\n", "«First line.\nSecond line.»\n"), {
    text: "First line.\nSession added this.\nSecond line.\n",
    kept: 0,
  });
  assert.equal(write("CET1 was weak\n", "«CET1 was strong».\n").text, "CET1 was strong weak\n");
  assert.equal(write("alpha WRONG end\n", "«alpha beta» tail end\n").text, "alpha beta WRONG end\n");
});

test("a kept passage that ends up starting or ending a line has no space there", () => {
  assert.equal(write("Para B.\n", "Para A.« Key point.»\n\nPara B.\n").text, "Key point.\n\nPara B.\n");
  assert.equal(write("Intro.\nNext.\n", "Intro.\nMargins are «very »thin.\nNext.\n").text, "Intro.\nvery\nNext.\n");
});

test("what's left either side of a kept passage isn't run together", () => {
  assert.equal(write("Banks are cheap.\n", "Banks are cheap and «frankly undervalued» at 0.6x book.\n").text, "Banks are cheap frankly undervalued.\n");
  assert.equal(write("Loan growth was 4%.\n", "Loan growth was 4%, «well below peers», driven by mortgages.\n").text, "Loan growth was 4% well below peers.\n");
  assert.equal(write("We rate the bank a buy.\n", "We rate the bank a «cautious» buy given «the 0.6x P/B».\n").text, "We rate the bank a cautious buy the 0.6x P/B.\n");
  assert.equal(write("## Risks\n\nRates are a risk", "## Risks\n\nRates.\n\n«I disagree with the base case.»\n").text, "## Risks\n\nRates are a risk\nI disagree with the base case.\n");
});

test("at the end of a file without a last line break, the session's lines go on lines of their own", () => {
  assert.equal(write("CET1 was 18.2%\n", "CET1 was «18.4%»").text, "CET1 was 18.4%\n");
  assert.equal(write("CET1 was 18.2%\nCapital is adequate.\n", "CET1 was «18.4%»").text, "CET1 was 18.4%\nCapital is adequate.\n");
  assert.equal(write("Margins look adequate.\n\n## Risks\n", "Capital is «strong» today.").text, "strong\nMargins look adequate.\n\n## Risks\n");
  assert.equal(write("Margins look adequate.", "Capital is «strong»").text, "strong\nMargins look adequate.");
  assert.equal(write("Single session line", "«Analyst line.»").text, "Analyst line.\nSingle session line");
});

test("what the session read is told by where text was added since, not by matching words elsewhere in the note", () => {
  // "not" and "strong" appear elsewhere in the note; the analyst's are still unread, and the session's words stay.
  assert.equal(
    write("Margins are now improving fast. It is not cheap.\n", "Margins are« not» improving. It is not cheap.\n", "Margins are improving. It is not cheap.\n").text,
    "Margins are not now improving fast. It is not cheap.\n",
  );
  assert.equal(write("CET1 was weak. Liquidity strong.\n", "CET1 was «strong». Liquidity strong.\n", "CET1 was solid. Liquidity strong.\n").text, "CET1 was weak strong. Liquidity strong.\n");
  assert.equal(
    write("Revenue is not growing.\nMargins are very thin.\n", "Revenue is not growing.\nMargins are «not »thin.\n", "Revenue is not growing.\nMargins are thin.\n").text,
    "Revenue is not growing.\nMargins are very not thin.\n",
  );
  // Only " now" is new; "strong" was read.
  assert.equal(write("CET1 is strong and growing.\n", "CET1 is «strong now».\n", "CET1 is «strong».\n").text, "CET1 is strong now and growing.\n");
});

test("around unread passages: a deletion after one leaves it alone, and new lines go after it", () => {
  assert.equal(write("Line 1.\n", "Line 1.\n«Analyst line.\n»Line 2.\n", "Line 1.\nLine 2.\n").text, "Line 1.\nAnalyst line.\n");
  assert.equal(write("Line 1.\nLine 2.\n", "Line 1.« Analyst.»", "Line 1.").text, "Line 1. Analyst.\nLine 2.\n");
  // A deletion next to the analyst's own, not yet written: applies to what the session read; theirs merges in.
  assert.deepEqual(write("Old paragraph to delete.\nCapital is thin.\n", "Margins is thin.\n", "Old paragraph to delete.\nMargins is thin.\n"), {
    text: "Old paragraph to delete.\nCapital is thin.\n",
    kept: 0,
    onSeen: true,
  });
});

test("spacing alone isn't a passage to keep, and trimming a kept passage stays within the change", () => {
  assert.equal(write("Analyst kept line.\n", "Hello«    »world\n«Analyst kept line.»\n").text, "Analyst kept line.\n");
  assert.equal(write("Intro.\nCapital is adequate.\n", "Intro.\nMargins are «  »thin.« Key point.»").text, "Intro.\nKey point.\nCapital is adequate.\n");
});

test("words placed after unread text of the analyst's stay in order with the session's other changes", () => {
  // Their " now" wasn't on disk when the session read the file; its line goes where it wrote it.
  const out = write("CET1 is strong and growing.\nSession line.\nMargins hold.\n", "CET1 is «strong now.\nMargins hold».\n", "CET1 is «strong.\nMargins hold».\n");
  assert.deepEqual(out, { text: "CET1 is strong now and growing.\nSession line.\nMargins hold.\n", kept: 1 });
  const guarded = guardSessionWrite(version("CET1 is «strong now.\nMargins hold».\n"), "CET1 is strong and growing.\nSession line.\nMargins hold.\n", version("CET1 is «strong.\nMargins hold».\n"));
  const froms = guarded.changes.map((c) => c.from);
  assert.deepEqual(froms, [...froms].sort((a, b) => a - b));
});

test("words written within analyst text the session read don't apply, even when the passage has words it didn't", () => {
  assert.deepEqual(write("CET1 is very not strong.\n", "CET1 is «very strong now».\n", "CET1 is «very strong».\n"), { text: "CET1 is very strong now.\n", kept: 1 });
});

test("nothing is kept when the analyst's text the session would have changed is gone from the note", () => {
  const out = write("Intro.\nSession text.\nEnd.\n", "Intro.\nEnd.« New.»\n", "Intro.\n«Old analyst text.»\nEnd.\n");
  assert.deepEqual(out, { text: "Intro.\nSession text.\nEnd. New.\n", kept: 0 });
});

test("words moved past an analyst passage get one space", () => {
  assert.deepEqual(write("alpha,delta\n", "«alpha,beta »gamma\n"), { text: "alpha,beta delta\n", kept: 5 });
});

test("words the session rewrites or deletes next to unread analyst text don't run into it", () => {
  // Their edits weren't on disk when the session read "Capital is thin."
  assert.equal(write("Margins thin.\n", "«CET1» is thin.\n", "Capital is thin.\n").text, "CET1 Margins thin.\n");
  assert.equal(write("thin.\n", "«CET1» is thin.\n", "Capital is thin.\n").text, "CET1 thin.\n");
  assert.equal(write("Capital.\n", "Capital is «strong».\n", "Capital is thin.\n").text, "Capital strong.\n");
});

test("the front matter isn't guarded, except the status the analyst set, which stays without counting as kept", () => {
  // Marked reviewed: the status line is the analyst's. A session writing from its old copy keeps it, quietly.
  assert.deepEqual(write("---\nkind: note\nstatus: draft\n---\n\nP/B is 0.6x. Peers 0.9x.\n", "---\nkind: note\n«status: reviewed»\n---\n\nP/B is 0.6x.\n"), {
    text: "---\nkind: note\nstatus: reviewed\n---\n\nP/B is 0.6x. Peers 0.9x.\n",
    kept: 0,
  });
  // A note marked without front matter got one of the analyst's: the session's keys in it apply.
  assert.deepEqual(write("---\nkind: note\nstatus: reviewed\n---\n# Valuation\n", "«---\nstatus: reviewed\n---\n»# Valuation\n"), {
    text: "---\nkind: note\nstatus: reviewed\n---\n# Valuation\n",
    kept: 0,
  });
  // A status the session wrote is the session's to change.
  assert.deepEqual(write("---\nstatus: draft\n---\n\nText.\n", "---\nstatus: reviewed\n---\n\nText.\n"), { text: "---\nstatus: draft\n---\n\nText.\n", kept: 0 });
});

test("front matter a session's write moves off the first line isn't copied into an Analyst note's body", () => {
  const head = "---\nkind: analyst-note\ncompanies:\n  - DUH\n---\n";
  const text = `${head}\nMine.\n`;
  const note: Version = { text, authorship: [{ from: 0, to: text.length, author: { _tag: "Analyst" }, at: "2026-12-21T09:30:00Z", version: "v1" }] };
  for (const [written, expected] of [
    [`# Title\n\n${text}`, `${head}# Title\n\n\nMine.\n`],
    [text.slice(4), text],
    [`# Title\n\n${text.replace("  - DUH", "  - DUH\n  - MICB")}`, `${head}# Title\n\n\nMine.\n`],
  ] as const) assert.equal(applyChanges(text, guardAnalystNote(note, written).changes), expected);
});
