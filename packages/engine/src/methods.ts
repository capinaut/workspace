import { existsSync, readdirSync, readFileSync } from "node:fs";
import { basename, join, posix } from "node:path";
import type { MethodSummary, PlaybookRef } from "@capinaut/contracts";
import { listField, readFrontMatter, stringField } from "./front-matter.ts";

// The analyst's Methods live in the research folder's `methods/` (format v0):
// a Method names its Playbooks, in order, relative to its own file.

const readText = (path: string) => {
  try {
    return readFileSync(path, "utf8");
  } catch {
    return undefined;
  }
};

const playbookRef = (researchFolder: string, methodPath: string, ref: string): PlaybookRef => {
  const path = posix.normalize(posix.join(posix.dirname(methodPath), ref));
  const text = readText(join(researchFolder, path));
  const name = stringField(text === undefined ? undefined : readFrontMatter(text), "name");
  return { path, name: name ?? basename(path, ".md") };
};

/** Reads one Method by its path in the research folder; only files directly in `methods/`. */
export const readMethod = (researchFolder: string, methodPath: string): MethodSummary | undefined => {
  if (!/^methods\/[^/\\]+\.md$/.test(methodPath)) return undefined;
  const text = readText(join(researchFolder, methodPath));
  const fm = text === undefined ? undefined : readFrontMatter(text);
  if (stringField(fm, "kind") !== "method") return undefined;
  const depth = stringField(fm, "depth");
  const sector = stringField(fm, "sector");
  return {
    path: methodPath,
    name: stringField(fm, "name") ?? basename(methodPath, ".md"),
    ...(depth ? { depth } : {}),
    ...(sector ? { sector } : {}),
    playbooks: listField(fm, "playbooks").map((ref) => playbookRef(researchFolder, methodPath, ref)),
  };
};

export const listMethods = (researchFolder: string): ReadonlyArray<MethodSummary> => {
  const dir = join(researchFolder, "methods");
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .filter((file) => file.endsWith(".md"))
    .flatMap((file) => readMethod(researchFolder, `methods/${file}`) ?? [])
    .sort((a, b) => a.name.localeCompare(b.name));
};
