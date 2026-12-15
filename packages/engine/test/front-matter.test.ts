import { test } from "node:test";
import assert from "node:assert/strict";
import { fieldValueRange, readFrontMatter, setStringField } from "../src/front-matter.ts";

test("setStringField replaces a field's line and leaves the rest of the file alone", () => {
  const text = '---\nkind: note\nstatus: draft # set by the agent\nplaybook: "Valuation"\n---\n\n# Valuation\n\nstatus: draft\n';
  assert.equal(
    setStringField(text, "status", "reviewed"),
    '---\nkind: note\nstatus: reviewed\nplaybook: "Valuation"\n---\n\n# Valuation\n\nstatus: draft\n',
  );
});

test("setStringField adds a missing field before the closing line, keeping CRLF and a BOM", () => {
  const text = "\uFEFF---\r\nkind: note\r\n---\r\n\r\n# Valuation\r\n";
  const result = setStringField(text, "status", "reviewed");
  assert.equal(result, "\uFEFF---\r\nkind: note\r\nstatus: reviewed\r\n---\r\n\r\n# Valuation\r\n");
  assert.equal(readFrontMatter(result)?.fields["status"], "reviewed");
});

test("setStringField replaces a line in a CRLF file, and the last of two lines as the reader takes the last", () => {
  assert.equal(setStringField("---\r\nstatus: draft\r\nkind: note\r\n---\r\n", "status", "reviewed"), "---\r\nstatus: reviewed\r\nkind: note\r\n---\r\n");
  const twice = setStringField("---\nstatus: draft\nstatus: draft\n---\n", "status", "reviewed");
  assert.equal(twice, "---\nstatus: draft\nstatus: reviewed\n---\n");
  assert.equal(readFrontMatter(twice)?.fields["status"], "reviewed");
});

test("setStringField doesn't take a longer key for the one asked for", () => {
  assert.equal(setStringField("---\nstatus_note: x\n---\n", "status", "draft"), "---\nstatus_note: x\nstatus: draft\n---\n");
});

test("setStringField gives a file without front matter one, and fills an empty one", () => {
  assert.equal(setStringField("# Valuation\n", "status", "reviewed"), "---\nstatus: reviewed\n---\n# Valuation\n");
  assert.equal(setStringField("---\n---\n# Valuation\n", "status", "reviewed"), "---\nstatus: reviewed\n---\n# Valuation\n");
  assert.equal(setStringField("---\nkind: note\n---", "status", "draft"), "---\nkind: note\nstatus: draft\n---");
});

test("fieldValueRange reads a line as readFrontMatter does: a value follows the colon after white space", () => {
  const text = "---\nkind: note\nstatus: reviewed\n---\n";
  const range = fieldValueRange(text, "status")!;
  assert.equal(text.slice(range.from, range.to), "reviewed");
  assert.equal(fieldValueRange("---\nstatus:reviewed\n---\n", "status"), undefined);
  assert.equal(readFrontMatter("---\nstatus:reviewed\n---\n")?.fields["status"], undefined);
});
