import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { scanEvidence } from "../src/evidence.ts";

const playbooks = [
  { path: "methods/playbooks/capital.md", name: "Capital, Leverage & Solvency" },
  { path: "methods/playbooks/profitability.md", name: "Profitability & Earnings Quality" },
  { path: "methods/playbooks/valuation.md", name: "Valuation" },
];

const note = (playbook: string, body: string) =>
  `---\nkind: note\ncompany: MICB\nplaybook: "${playbook}"\nwritten_by: agent\n---\n${body}`;

const capitalNote = note(
  "Capital, Leverage & Solvency",
  [
    "CET1 was 18.2%[^s1], up from 17.0%[^s2][^c1].",
    "",
    "## Open questions",
    "",
    "- Why did RWA fall?",
    "- Is the dividend capped?",
    "",
    "## Contradictions",
    "",
    "- The annual report and the Pillar 3 disagree on CET1.",
    "",
    "[^s1]: provider=ceewire; doc=doc_1; as_of=2026-11-21; redistribution=allowed; origin=as_filed",
    "[^s2]: provider=ceewire; doc=doc_2; as_of=2026-11-21; redistribution=allowed; origin=as_filed",
    "[^c1]: calc=calcs/2026-12-08-capital.md#c1",
  ].join("\n"),
);

const folder = () => {
  const root = mkdtempSync(join(tmpdir(), "capinaut-evidence-"));
  mkdirSync(join(root, "dossiers", "MICB", "notes"), { recursive: true });
  mkdirSync(join(root, "dossiers", "MICB", "calcs"), { recursive: true });
  return root;
};

const since = new Date("2026-12-08T10:00:00Z");
const before = new Date("2026-12-01T10:00:00Z");
const after = new Date("2026-12-08T11:00:00Z");

const write = (root: string, path: string, text: string, at: Date) => {
  const full = join(root, "dossiers", "MICB", path);
  writeFileSync(full, text);
  utimesSync(full, at, at);
};

test("notes are matched to their Playbooks; a note from before the session counts as kept", () => {
  const root = folder();
  write(root, "notes/2026-12-08-capital.md", capitalNote, after);
  write(root, "calcs/2026-12-08-capital.md", "# calcs", after);
  write(root, "notes/2026-12-08-valuation.md", note("Valuation", "No figures.\n\n## Contradictions\n\nNone found.\n"), after);
  // A note from an earlier run that this session left as it was.
  write(root, "notes/2026-12-01-profitability.md", note("Profitability & Earnings Quality", "x[^s1]\n\n[^s1]: provider=x"), before);
  write(root, "calcs/2026-12-01-profitability.md", "# calcs", before);
  // A calc file without a matching note doesn't count.
  write(root, "calcs/2026-12-08-other.md", "# calcs", after);

  const scan = scanEvidence(root, "MICB", playbooks, since);
  assert.deepEqual(scan.playbooks, [
    { path: "methods/playbooks/capital.md", notePath: "dossiers/MICB/notes/2026-12-08-capital.md", citations: 3, fresh: true },
    { path: "methods/playbooks/profitability.md", notePath: "dossiers/MICB/notes/2026-12-01-profitability.md", citations: 1, fresh: false },
    { path: "methods/playbooks/valuation.md", notePath: "dossiers/MICB/notes/2026-12-08-valuation.md", citations: 0, fresh: true },
  ]);
  assert.deepEqual(scan.collected, { notes: 3, calcs: 2, citations: 4, openQuestions: 2, contradictions: 1 });
});

test("when a Playbook has an old and a new note, the newest wins", () => {
  const root = folder();
  write(root, "notes/2026-12-01-capital.md", note("Capital, Leverage & Solvency", "old"), before);
  write(root, "notes/2026-12-08-capital.md", capitalNote, after);
  const scan = scanEvidence(root, "MICB", playbooks, since);
  assert.equal(scan.playbooks[0]?.notePath, "dossiers/MICB/notes/2026-12-08-capital.md");
  assert.equal(scan.playbooks[0]?.fresh, true);
  assert.equal(scan.collected.notes, 1);
});

test("a note whose front matter names no Playbook matches by its file name", () => {
  const root = folder();
  write(root, "notes/2026-12-08-valuation.md", "---\nkind: note\n---\nText [^s1]\n\n[^s1]: provider=x\n", after);
  const scan = scanEvidence(root, "MICB", playbooks, since);
  assert.equal(scan.playbooks[2]?.notePath, "dossiers/MICB/notes/2026-12-08-valuation.md");
  assert.equal(scan.playbooks[2]?.citations, 1);
});

test("a Dossier without notes yet has nothing collected", () => {
  const root = mkdtempSync(join(tmpdir(), "capinaut-evidence-"));
  const scan = scanEvidence(root, "MICB", playbooks, since);
  assert.equal(scan.playbooks.every((p) => p.notePath === undefined), true);
  assert.deepEqual(scan.collected, { notes: 0, calcs: 0, citations: 0, openQuestions: 0, contradictions: 0 });
});
