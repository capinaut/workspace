import { test } from "node:test";
import assert from "node:assert/strict";
import { chooseDossierId } from "../src/dossier-id.ts";

const none = () => false;

test("a Dossier is named after its ticker, in capitals", () => {
  assert.equal(chooseDossierId({ ticker: "micb", mic: "XMOL" }, "Moldindconbank", none), "MICB");
});

test("when the ticker is taken, the MIC is added, then a number", () => {
  const taken = new Set(["ABC", "ABC-XWAR"]);
  assert.equal(chooseDossierId({ ticker: "ABC", mic: "XBUD" }, "x", (id) => taken.has(id)), "ABC-XBUD");
  assert.equal(chooseDossierId({ ticker: "ABC", mic: "XWAR" }, "x", (id) => taken.has(id)), "ABC-XWAR-2");
});

test("accents are dropped; characters a folder name can't hold become hyphens", () => {
  assert.equal(chooseDossierId({ ticker: "ŞİŞE", mic: "XIST" }, "x", none), "SISE");
  assert.equal(chooseDossierId({ ticker: "BRK/B", mic: "XNYS" }, "Berkshire", none), "BRK-B");
  assert.equal(chooseDossierId({ ticker: "VOW3.DE", mic: "XETR" }, "VW", none), "VOW3.DE");
});

test("without a listing, the first word of the name is used", () => {
  assert.equal(chooseDossierId(undefined, "Société Générale", none), "SOCIETE");
  assert.equal(chooseDossierId(undefined, "!!!", none), "COMPANY");
});
