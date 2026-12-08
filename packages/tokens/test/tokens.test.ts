import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { colorNames, colors, fonts, sizes } from "../src/index.ts";

const css = readFileSync(new URL("../src/theme.css", import.meta.url), "utf8");
const [lightBlock, darkBlock] = css.split("@media (prefers-color-scheme: dark)");

const valuesIn = (block: string) =>
  Object.fromEntries([...block.matchAll(/--cp-([\w-]+):\s*([^;]+);/g)].map((m) => [m[1], m[2]!.trim()]));

test("theme.css has the same colours as index.ts, in light and dark", () => {
  const light = valuesIn(lightBlock!);
  const dark = valuesIn(darkBlock!);
  for (const name of colorNames) {
    assert.equal(light[name], colors.light[name], `light ${name}`);
    assert.equal(dark[name], colors.dark[name], `dark ${name}`);
  }
});

test("theme.css has the same type as index.ts", () => {
  const light = valuesIn(lightBlock!);
  assert.ok(light["font-ui"]?.startsWith(`"${fonts.ui}"`));
  assert.ok(light["font-read"]?.startsWith(`"${fonts.read}"`));
  assert.ok(light["font-mono"]?.startsWith(`"${fonts.mono}"`));
  assert.equal(light["size-ui"], `${sizes.ui}px`);
  assert.equal(light["size-read"], `${sizes.read}px`);
});

test("purple is kept for the analyst: the accent is a different colour", () => {
  for (const theme of [colors.light, colors.dark]) assert.notEqual(theme.accent, theme.analyst);
});
