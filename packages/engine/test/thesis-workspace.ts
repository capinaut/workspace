import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { TestContext } from "node:test";
import * as Effect from "effect/Effect";
import * as Stream from "effect/Stream";
import type { ThesisEdit } from "@capinaut/contracts";
import type { DocumentReader } from "../src/citation-check.ts";
import { makeCitationFixer } from "../src/citation-fix-service.ts";
import { makeCitationViewer } from "../src/citation-view.ts";
import { makeCitationHealth } from "../src/citation-health.ts";
import { makeDeskMarks } from "../src/desk-marks.ts";
import { makeResearchFiles } from "../src/research-files.ts";
import { makeSignatures } from "../src/signatures.ts";
import { openStore } from "../src/store.ts";
import type { Answered } from "../src/thesis-edit.ts";
import { makeWorkspace } from "../src/workspace.ts";
import { tempDir } from "../../gateway/test/temp-dir.ts";
import { proposalText, thesisCalcs } from "./thesis-fixture.ts";

// A Dossier with a Thesis proposal, through the workspace to the files on disk, with the citations checked against a
// document whose figures are on page 4, but for 4,321, on page 9.

export const PROPOSAL = "proposals/2027-01-01-thesis-proposal-banks-quality.md";
export const DRAFT = "drafts/thesis-banks-quality.md";
const pages: Record<number, string> = { 4: "Revenue 33,784. ROTCE 13.8%.", 9: "Fees 4,321." };
export const reader: DocumentReader = {
  read: async (_provider, _doc, locator) => {
    const chosen = locator === undefined ? Object.keys(pages).map(Number) : [Number(locator["page"])];
    return { ok: true, text: chosen.map((p) => `<!-- PAGE:${p} -->\n${pages[p] ?? ""}`).join("\n") };
  },
};

export const setUp = async (t: TestContext, files: Record<string, string> = { [PROPOSAL]: proposalText() }, options: Partial<Parameters<typeof makeWorkspace>[0]> = {}, documents: DocumentReader = reader) => {
  const [dataDir, researchFolder] = [tempDir("capinaut-draft-"), tempDir("capinaut-draft-")];
  const at = (path: string) => join(researchFolder, "dossiers/EXB", path);
  for (const folder of ["proposals", "calcs", "drafts"]) mkdirSync(at(folder), { recursive: true });
  mkdirSync(join(researchFolder, "mandates"));
  for (const name of ["banks-quality", "growth"]) writeFileSync(join(researchFolder, `mandates/${name}.md`), `---\nkind: mandate\nname: ${name}\n---\n`);
  for (const [path, text] of Object.entries({ "calcs/thesis.md": thesisCalcs, ...files })) writeFileSync(at(path), text);
  const store = await openStore(dataDir);
  store.createDossier({ id: "EXB", name: "Example Bank", issuerIds: [], listings: [], createdAt: "2026-12-08T09:00:00Z" }, { deviceId: "dev-1" });
  const research = makeResearchFiles({ researchFolder, store, attribute: (_d, path) => (path.startsWith("proposals/") ? { _tag: "Agent", harness: "claude-code" } : { _tag: "Disk" }), stateFile: join(dataDir, "disk.json") });
  research.sync();
  const health = makeCitationHealth({ store, reader: documents, dataDir });
  const signatures = makeSignatures({ dataDir, files: research, store });
  const marksFile = join(dataDir, "marks.json");
  const workspace = await Effect.runPromise(
    makeWorkspace({
      store, dataProviders: undefined, gatewayConfigPath: "/nowhere/gateway.json", researchFolder, health, marks: makeDeskMarks(marksFile),
      fixer: makeCitationFixer({ store, reader: documents, health }), citations: makeCitationViewer({ store, reader: documents, health }),
      onNoteEdited: research.edited, createFile: research.create, removeFile: research.remove, restoreFile: research.restore,
      signing: { files: research, signatures, suggestedSigner: () => "Niki" }, ...options,
    }),
  );
  t.after(async () => {
    health.close();
    research.close();
    await store.close();
  });
  let request = 0;
  const stamp = () => ({ deviceId: "dev-1", requestId: `r_${String(request++).padStart(16, "0")}` });
  const run = Effect.runPromise;
  const { drafts } = workspace;
  const reason = async (effect: Effect.Effect<unknown, unknown>) => {
    const text = JSON.stringify(await Effect.runPromiseExit(effect as Effect.Effect<unknown, never>));
    return /"reason":"(\w+)"/.exec(text)?.[1] ?? /"_tag":"(\w+NotFound)"/.exec(text)?.[1] ?? text;
  };
  return {
    /** What a session wrote, taken up once it's done. */
    arrives: (path: string, text: string, input: { readonly previous?: string; readonly answers?: ReadonlyArray<Answered> } = {}) => {
      writeFileSync(at(path), text);
      research.sync();
      return drafts.arrived({ dossierId: "EXB", path, ...input, by: { _tag: "Agent", harness: "claude-code", sessionId: "s_drafting0001" } });
    },
    store, workspace, health, research, signatures, stamp, run, reason, marksFile, dataDir, researchFolder, at,
    onDisk: (path: string) => {
      research.flush();
      return readFileSync(at(path), "utf8");
    },
    start: () => run(drafts.start({ dossierId: "EXB", from: { _tag: "Proposal", path: PROPOSAL } }, stamp())),
    edit: (edit: ThesisEdit) => run(drafts.edit({ dossierId: "EXB", path: DRAFT, edit }, stamp())),
    mark: (path: string, key: string, right = true) => run(drafts.mark({ dossierId: "EXB", path, key, right }, stamp())),
    view: async (path?: string) => (await run(workspace.watchThesis("EXB", path).pipe(Stream.take(1), Stream.runCollect)))[0]!.value,
    states: async (path: string) => {
      const [event] = await run(workspace.watchThesis("EXB", path).pipe(Stream.take(1), Stream.runCollect));
      return Object.fromEntries(event!.value.document!.desk!.items.flatMap((i) => (i.state ? [[i.key, i.state]] : [])));
    },
  };
};
