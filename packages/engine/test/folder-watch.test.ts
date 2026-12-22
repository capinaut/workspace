import { type TestContext, test } from "node:test";
import assert from "node:assert/strict";
import { chmodSync, mkdirSync, mkdtempSync, renameSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { watchFolder } from "../src/folder-watch.ts";

const setUp = (t: TestContext, prepare: (root: string) => void = () => {}) => {
  const root = mkdtempSync(join(tmpdir(), "capinaut-watch-"));
  mkdirSync(join(root, "a", "notes"), { recursive: true });
  prepare(root);
  const seen = new Set<string>();
  const stop = watchFolder(root, (path) => seen.add(path));
  t.after(stop);
  /** Whether `change` is reported at `path`. */
  const reports = async (path: string, change: () => void) => {
    await new Promise((r) => setTimeout(r, 100)); // what came before
    seen.clear();
    change();
    for (let i = 0; i < 100 && !seen.has(path); i++) await new Promise((r) => setTimeout(r, 20));
    return seen.has(path);
  };
  return { root, seen, stop, reports };
};

test("a folder made later is watched, and so is one that replaces another", async (t) => {
  const { root, reports } = setUp(t);
  const later = join(root, "b", "notes");
  assert.ok(await reports(join("b", "notes"), () => mkdirSync(later, { recursive: true })));
  assert.ok(await reports(join("b", "notes", "x.md"), () => writeFileSync(join(later, "x.md"), "x")));
  await reports(join("b", "notes"), () => {
    rmSync(later, { recursive: true });
    mkdirSync(later);
  });
  assert.ok(await reports(join("b", "notes", "y.md"), () => writeFileSync(join(later, "y.md"), "y")));
  await reports("c", () => renameSync(join(root, "b"), join(root, "c")));
  assert.ok(await reports(join("c", "notes", "z.md"), () => writeFileSync(join(root, "c", "notes", "z.md"), "z")));
});

test("a change to the file a link leads to is reported at the link", async (t) => {
  const target = join(mkdtempSync(join(tmpdir(), "capinaut-target-")), "t.md");
  writeFileSync(target, "one");
  const { root, reports } = setUp(t, (root) => symlinkSync(target, join(root, "a", "notes", "before.md")));
  assert.ok(await reports(join("a", "notes", "before.md"), () => writeFileSync(target, "two")));
  await reports(join("a", "notes", "later.md"), () => symlinkSync(target, join(root, "a", "notes", "later.md")));
  assert.ok(await reports(join("a", "notes", "later.md"), () => writeFileSync(target, "three")));
});

test("links that go in circles don't stop the rest from being watched", async (t) => {
  const { root, reports } = setUp(t, (root) => symlinkSync("..", join(root, "a", "up")));
  const dir = join(root, "a", "notes");
  symlinkSync("two.md", join(dir, "one.md"));
  symlinkSync("one.md", join(dir, "two.md"));
  symlinkSync("nothing", join(dir, ".#x.md"));
  assert.ok(await reports(join("a", "notes", "x.md"), () => writeFileSync(join(dir, "x.md"), "x")));
});

test("a folder that couldn't be read is watched once it can be", { skip: process.getuid?.() === 0 && "root reads everything" }, async (t) => {
  const { root, reports } = setUp(t, (root) => chmodSync(join(root, "a", "notes"), 0));
  const dir = join(root, "a", "notes");
  await reports(join("a", "notes"), () => chmodSync(dir, 0o755));
  assert.ok(await reports(join("a", "notes", "x.md"), () => writeFileSync(join(dir, "x.md"), "x")));
});

test("nothing is reported after stopping, and no folder is no error", async (t) => {
  const { root, seen, stop } = setUp(t);
  stop();
  writeFileSync(join(root, "a", "notes", "x.md"), "x");
  await new Promise((r) => setTimeout(r, 200));
  assert.equal(seen.size, 0);
  watchFolder(join(root, "missing"), () => {})();
});
