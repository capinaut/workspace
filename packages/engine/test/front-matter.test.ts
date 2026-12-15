import { test } from "node:test";
import assert from "node:assert/strict";
import { readFrontMatter, setStringField } from "../src/front-matter.ts";

test("setStringField replaces a field's line and leaves the rest of the file alone", () => {
  const text = '---\nkind: note\nstatus: draft # set by the agent\nplaybook: "Valuation"\n---\n\n# Valuation\n\nstatus: draft\n';
  assert.equal(
    setStringField(text, "status", "reviewed"),
    '---\nkind: note\nstatus: reviewed\nplaybook: "Valuation"\n---\n\n# Valuation\n\nstatus: draft\n',
  );
});

test("setStringField adds a missing field before the closing line, keeping CRLF and a BOM", () => {
  const text = "﻿---\r\nkind: note\r\n---\r\n\r\n# Valuation\r\n";
  const result = setStringField(text, "status", "reviewed");
  assert.equal(result, "﻿---\r\nkind: note\r\nstatus: reviewed\r\n---\r\n\r\n# Valuation\r\n");
  assert.equal(readFrontMatter(result)?.fields["status"], "reviewed");
});

test("setStringField doesn't take a longer key for the one asked for", () => {
  assert.equal(setStringField("---\nstatus_note: x\n---\n", "status", "draft"), "---\nstatus_note: x\nstatus: draft\n---\n");
});

test("setStringField gives a file without front matter one, and fills an empty one", () => {
  assert.equal(setStringField("# Valuation\n", "status", "reviewed"), "---\nstatus: reviewed\n---\n# Valuation\n");
  assert.equal(setStringField("---\n---\n# Valuation\n", "status", "reviewed"), "---\nstatus: reviewed\n---\n# Valuation\n");
  assert.equal(setStringField("---\nkind: note\n---", "status", "draft"), "---\nkind: note\nstatus: draft\n---");
});
