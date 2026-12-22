import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, realpathSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { temporaryRootOf } from "../src/temporary-dir.ts";
import { tempDir } from "../../../packages/gateway/test/temp-dir.ts";

// A fake temporary root and a fake lasting folder, both real folders so links resolve.
const sandbox = realpathSync(tempDir("capinaut-tmpcheck-"));
const root = join(sandbox, "tmp");
const lasting = join(sandbox, "home");
mkdirSync(root);
mkdirSync(lasting);
const roots = [root];

test("a folder inside a temporary root, or the root itself, is temporary", () => {
  mkdirSync(join(root, "host"));
  assert.equal(temporaryRootOf(join(root, "host"), roots), root);
  assert.equal(temporaryRootOf(root, roots), root);
});

test("a folder that doesn't exist yet is judged by its nearest existing parent", () => {
  assert.equal(temporaryRootOf(join(root, "not", "yet", "here"), roots), root);
  assert.equal(temporaryRootOf(join(lasting, "not", "yet"), roots), undefined);
});

test("a lasting folder isn't temporary, even when its name starts like the root", () => {
  assert.equal(temporaryRootOf(lasting, roots), undefined);
  mkdirSync(`${root}foo`);
  assert.equal(temporaryRootOf(`${root}foo`, roots), undefined);
});

test("a link into a temporary root is temporary, and a link to a root counts as that root", () => {
  const link = join(lasting, "research");
  symlinkSync(root, link);
  assert.equal(temporaryRootOf(join(link, "dossiers"), roots), root);
  const linkedRoot = join(sandbox, "tmp-link");
  symlinkSync(root, linkedRoot);
  mkdirSync(join(lasting, "data"));
  assert.equal(temporaryRootOf(join(root, "data"), [linkedRoot]), linkedRoot);
  assert.equal(temporaryRootOf(join(lasting, "data"), [linkedRoot]), undefined);
});

test("the default roots include the OS temporary directory", () => {
  assert.ok(temporaryRootOf(join(tmpdir(), "capinaut-anything")) !== undefined);
});
