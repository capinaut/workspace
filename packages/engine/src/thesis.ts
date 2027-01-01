import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { MandateRef } from "@capinaut/contracts";
import { frontMatterEnd, readFrontMatter, stringField } from "./front-matter.ts";

// A Dossier's Thesis and its Mandate, as read from the research folder for
// what a session starts with. A Thesis is live only once the analyst signs it
// (GLOSSARY: Thesis). The Host can't sign one yet: until
// it does, a Thesis is taken as signed when its front matter says
// `status: signed`, as the Harness Pack's `thesis` skill tells the analyst to
// set when they sign. Anything else, a proposal or a draft, isn't live.

/** The longest Mandate text a session starts with; the rest it reads on demand. */
const MANDATE_CHARS = 6_000;

export interface LiveThesis {
  /** Its structured fields as written: the front matter, without the prose. */
  readonly fields: string;
  /** The Mandate it is judged against, when the research folder has it. */
  readonly mandate?: { readonly path: string; readonly name: string; readonly text: string } | undefined;
  /** The Mandate as the Thesis names it, when none in `mandates/` is that one. */
  readonly mandateNamed?: string | undefined;
}

/** A file's text; undefined when it isn't there or can't be read, as a folder of that name can't. */
const read = (file: string): string | undefined => {
  try {
    return readFileSync(file, "utf8");
  } catch {
    return undefined;
  }
};

/** A Mandate's name: its front matter's `name`, else its file name. */
const nameOf = (path: string, text: string) => stringField(readFrontMatter(text), "name") ?? path.replace(/^mandates\//, "").replace(/\.md$/, "");

/** The Mandate a Thesis names, by its file (`mandates/x.md`) or by its name, in the research folder's `mandates/`. */
const mandateOf = (researchFolder: string, named: string): LiveThesis["mandate"] => {
  const folder = join(researchFolder, "mandates");
  const files = existsSync(folder) ? readdirSync(folder).filter((f) => f.endsWith(".md")).map((f) => `mandates/${f}`) : [];
  for (const path of files) {
    const text = read(join(researchFolder, path)) ?? "";
    if (path === named || path === `mandates/${named}` || nameOf(path, text) === named) {
      const shown = text.length > MANDATE_CHARS ? `${text.slice(0, MANDATE_CHARS)}\n[… the rest is in ${path}]` : text;
      return { path, name: nameOf(path, text), text: shown.trim() };
    }
  }
  return undefined;
};

/** The Mandate a Thesis names, by its path in the research folder, as its page names it. `found`: the file is there. */
export const mandateRef = (researchFolder: string, path: string): MandateRef & { readonly found: boolean } => {
  // Only a file directly in `mandates/`: the path comes from a file anyone may have written.
  const text = /^mandates\/[^/\\]+\.md$/.test(path) ? read(join(researchFolder, path)) : undefined;
  return { path, name: nameOf(path, text ?? ""), found: text !== undefined };
};

/** The Dossier's live Thesis (`thesis.md`, signed), with its Mandate resolved; undefined when it has none. */
export const liveThesis = (researchFolder: string, dossierId: string): LiveThesis | undefined => {
  const text = read(join(researchFolder, "dossiers", dossierId, "thesis.md"));
  if (text === undefined) return undefined;
  const fm = readFrontMatter(text);
  if (stringField(fm, "status") !== "signed") return undefined;
  const named = stringField(fm, "mandate");
  const mandate = named === undefined ? undefined : mandateOf(researchFolder, named);
  return {
    fields: text.slice(0, frontMatterEnd(text)).trim(),
    ...(mandate !== undefined ? { mandate } : named !== undefined ? { mandateNamed: named } : {}),
  };
};
