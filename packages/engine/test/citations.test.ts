import { test } from "node:test";
import assert from "node:assert/strict";
import { describeNote, parseCitations } from "../src/notes.ts";

const body = [
  "# Capital",
  "",
  "CET1 was 18.2%[^s2], up from 17.0%[^c1][^s1]. Again[^s2].",
  "",
  "[^s1]: provider=ceewire; doc=doc_1; title=Annual report 2025; page=41; as_of=2026-11-21; origin=as_filed",
  "[^s2]: provider=ceewire; doc=doc_2; quote=CET1 ratio 18.2%; page=4",
  "[^c1]: calc=calcs/2026-12-08-capital.md#c1",
  "[^n1]: note=notes/2026-11-28-call-with-ir.md",
  "[^x]: something else",
].join("\n");

test("citations are numbered by their first reference, with their source fields", () => {
  const citations = parseCitations(body);
  assert.deepEqual(
    citations.map((c) => [c.id, c.number, c.kind]),
    [
      ["s1", 3, "provider"],
      ["s2", 1, "provider"],
      ["c1", 2, "calc"],
      ["n1", 0, "note"],
      ["x", 0, "other"],
    ],
  );
  assert.deepEqual(citations[0]?.fields, {
    provider: "ceewire",
    doc: "doc_1",
    title: "Annual report 2025",
    page: "41",
    as_of: "2026-11-21",
    origin: "as_filed",
  });
  assert.equal(citations[2]?.fields["calc"], "calcs/2026-12-08-capital.md#c1");
  assert.equal(citations[4]?.text, "something else");
});

test("a note's title, Playbook and status come from its heading and front matter", () => {
  const text = `---\nkind: note\nplaybook: "Capital, Leverage & Solvency"\nmethod: "Banks short"\nstatus: draft\n---\n\n${body}\n`;
  const note = describeNote("notes/2026-12-08-capital.md", text);
  assert.equal(note.title, "Capital");
  assert.equal(note.playbook, "Capital, Leverage & Solvency");
  assert.equal(note.method, "Banks short");
  assert.equal(note.status, "draft");
  assert.equal(text.slice(note.bodyStart, note.bodyStart + 11), "\n# Capital\n");
  assert.equal(note.citationCount, 5);

  const bare = describeNote("notes/2026-12-08-valuation.md", "No heading here.\n");
  assert.equal(bare.title, "Valuation");
  assert.equal(bare.bodyStart, 0);
  assert.equal(bare.status, "draft");
  assert.equal(describeNote("notes/x.md", "---\nstatus: reviewed\n---\n# T\n").status, "reviewed");
});
