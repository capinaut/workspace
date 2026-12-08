import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { readFrontMatter } from "../src/front-matter.ts";
import { listMethods, readMethod } from "../src/methods.ts";

test("front matter keeps top-level values and block lists", () => {
  const parsed = readFrontMatter(
    [
      "---",
      "kind: method",
      'name: "Banks Research short v1"   # a comment',
      "depth: small",
      "playbooks:",
      "  - playbooks/a.md",
      "  - 'playbooks/b.md'",
      "empty:",
      "---",
      "# Body",
    ].join("\n"),
  );
  assert.deepEqual(parsed?.fields, {
    kind: "method",
    name: "Banks Research short v1",
    depth: "small",
    playbooks: ["playbooks/a.md", "playbooks/b.md"],
    empty: "",
  });
  assert.equal(parsed?.body, "# Body");
});

test("text without front matter has none", () => {
  assert.equal(readFrontMatter("# Just a heading"), undefined);
  assert.equal(readFrontMatter("---\nkind: note\n(no closing line)"), undefined);
});

const researchFolder = () => {
  const root = mkdtempSync(join(tmpdir(), "capinaut-methods-"));
  mkdirSync(join(root, "methods", "playbooks"), { recursive: true });
  const write = (path: string, text: string) => writeFileSync(join(root, path), text);
  write(
    "methods/banks-short.md",
    "---\nkind: method\nname: \"Banks short\"\ndepth: small\nsector: banks\nplaybooks:\n  - playbooks/capital.md\n  - playbooks/missing-one.md\n---\n# Banks short\n",
  );
  write("methods/all-round.md", "---\nkind: method\nname: All-round\nplaybooks:\n  - playbooks/capital.md\n---\n");
  write("methods/notes.md", "# Not a Method\n");
  write("methods/playbooks/capital.md", '---\nkind: playbook\nname: "Capital, Leverage & Solvency"\n---\nRole: …\n');
  return root;
};

test("Methods are listed by name with their Playbooks in order", () => {
  const root = researchFolder();
  assert.deepEqual(listMethods(root), [
    {
      path: "methods/all-round.md",
      name: "All-round",
      playbooks: [{ path: "methods/playbooks/capital.md", name: "Capital, Leverage & Solvency" }],
    },
    {
      path: "methods/banks-short.md",
      name: "Banks short",
      depth: "small",
      sector: "banks",
      playbooks: [
        { path: "methods/playbooks/capital.md", name: "Capital, Leverage & Solvency" },
        // A Playbook file that's missing still shows, named after its file.
        { path: "methods/playbooks/missing-one.md", name: "missing-one" },
      ],
    },
  ]);
});

test("a folder without methods/ has no Methods", () => {
  assert.deepEqual(listMethods(mkdtempSync(join(tmpdir(), "capinaut-empty-"))), []);
});

test("a Method is read by its path, and only from methods/", () => {
  const root = researchFolder();
  assert.equal(readMethod(root, "methods/banks-short.md")?.name, "Banks short");
  assert.equal(readMethod(root, "methods/nope.md"), undefined);
  assert.equal(readMethod(root, "methods/notes.md"), undefined);
  assert.equal(readMethod(root, "../etc/passwd"), undefined);
  assert.equal(readMethod(root, "methods/playbooks/capital.md"), undefined);
});
