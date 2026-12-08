import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { dossierMarkdown, writeDossierFile } from "../src/research-folder.ts";
import type { DossierRecord } from "../src/store.ts";

const micb: DossierRecord = {
  id: "MICB",
  name: 'B.C. "Moldindconbank" S.A.',
  lei: "254900ABCDEFGHIJKL12",
  issuerIds: ["ceewire:iss_01HXYZ"],
  listings: [{ listingId: "ceewire:lst_01HXYZ", mic: "XMOL", ticker: "MICB", isin: "MD14MICB1008" }],
  createdAt: "2026-12-08T10:00:00.000Z",
};

test("dossier.md follows the research folder format", () => {
  assert.equal(
    dossierMarkdown(micb),
    [
      "---",
      "kind: dossier",
      "id: MICB",
      'name: "B.C. \\"Moldindconbank\\" S.A."',
      "issuer:",
      "  lei: 254900ABCDEFGHIJKL12",
      '  ceewire: "iss_01HXYZ"',
      "listings:",
      "  - mic: XMOL",
      '    ticker: "MICB"',
      "    isin: MD14MICB1008",
      '    ceewire: "lst_01HXYZ"',
      "---",
      "",
    ].join("\n"),
  );
});

test("a new research folder gets its format marker and the Dossier's folder", () => {
  const folder = join(mkdtempSync(join(tmpdir(), "capinaut-rf-")), "research");
  assert.equal(writeDossierFile(folder, micb), "written");
  assert.equal(readFileSync(join(folder, "capinaut.yaml"), "utf8"), "format: capinaut-research-folder/0\n");
  assert.match(readFileSync(join(folder, "dossiers", "MICB", "dossier.md"), "utf8"), /^---\nkind: dossier\nid: MICB/);
});

test("an existing dossier.md and capinaut.yaml are kept as they are", () => {
  const folder = mkdtempSync(join(tmpdir(), "capinaut-rf-"));
  writeFileSync(join(folder, "capinaut.yaml"), "format: capinaut-research-folder/0\nhome_currency: EUR\n");
  mkdirSync(join(folder, "dossiers", "MICB"), { recursive: true });
  writeFileSync(join(folder, "dossiers", "MICB", "dossier.md"), "mine\n");
  assert.equal(writeDossierFile(folder, micb), "kept");
  assert.equal(readFileSync(join(folder, "dossiers", "MICB", "dossier.md"), "utf8"), "mine\n");
  assert.match(readFileSync(join(folder, "capinaut.yaml"), "utf8"), /home_currency: EUR/);
});
