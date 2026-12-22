import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { decidePermission } from "../src/harness/permission-policy.ts";

const where = { researchFolder: "/home/a/research", dossierId: "MICB", dataProviderServer: "capinaut" };
const decide = (tool: string, input: Record<string, unknown>) => decidePermission({ tool, input }, where).kind;

test("only questions go to the analyst; tools run without asking", () => {
  assert.equal(decide("AskUserQuestion", { questions: [] }), "ask");
  assert.equal(decide("mcp__capinaut__get_facts", { issuer_id: "ceewire:iss_1" }), "allow");
  assert.equal(decide("Bash", { command: "jq '.filings[]' tool-results/x.txt" }), "allow");
  assert.equal(decide("WebFetch", { url: "https://example.com" }), "allow");
  assert.equal(decide("WebSearch", { query: "MICB dividend" }), "allow");
  assert.equal(decide("TodoWrite", { todos: [] }), "allow");
  assert.equal(decide("Task", { prompt: "run a Playbook" }), "allow");
  assert.equal(decide("mcp__other__anything", {}), "allow");
});

test("reads run anywhere, except private Field Notes", () => {
  assert.equal(decide("Read", { file_path: "/home/a/research/methods/banks.md" }), "allow");
  assert.equal(decide("Read", { file_path: "/home/a/.claude/projects/x/tool-results/mcp-capinaut-list_filings-1.txt" }), "allow");
  assert.equal(decide("Grep", { pattern: "MICB", path: "/home/a/research/notes" }), "allow");
  assert.equal(decide("Glob", { pattern: "**/*.md" }), "allow");
  assert.equal(decide("Read", { file_path: "/home/a/research/dossiers/MICB/field-notes/private/x.md" }), "deny");
  assert.equal(decide("Grep", { pattern: "x", path: "/home/a/research/dossiers/OTHER/field-notes/private" }), "deny");
});

test("writes inside the company's Dossier run, including .scratch data packs", () => {
  assert.equal(decide("Write", { file_path: "/home/a/research/dossiers/MICB/notes/2026-12-08-capital.md" }), "allow");
  assert.equal(decide("Write", { file_path: "/home/a/research/dossiers/MICB/.scratch/2026-12-08-data-pack.md" }), "allow");
  assert.equal(decide("Edit", { file_path: "dossiers/MICB/calcs/2026-12-08-capital.md" }), "allow");
  assert.equal(decide("MultiEdit", { file_path: "/home/a/research/dossiers/MICB/proposals/x.md" }), "allow");
  // Scratch files outside the research folder are the harness's business.
  assert.equal(decide("Write", { file_path: "/tmp/scratch/table.csv" }), "allow");
});

test("forked subagents are refused so Playbooks run in fresh contexts; general-purpose subagents run", () => {
  assert.equal(decide("Agent", { description: "Valuation", subagent_type: "general-purpose", prompt: "run" }), "allow");
  assert.equal(decide("Agent", { description: "Valuation", prompt: "run" }), "allow");
  for (const tool of ["Agent", "Task"]) {
    for (const subagentType of ["fork", "Fork", " FORK "]) {
      const decision = decidePermission({ tool, input: { description: "Valuation", subagent_type: subagentType, prompt: "run" } }, where);
      assert.equal(decision.kind, "deny", `${tool}:${subagentType}`);
      assert.match(decision.message, /dossiers\/MICB\/\.scratch\//);
    }
  }
});

test("analyst-only files are refused, never asked", () => {
  for (const path of ["thesis.md", "decisions/2026-12-08-buy.md", "history/thesis-v1.md", "field-notes/2026-12-01-call.md"]) {
    const decision = decidePermission({ tool: "Write", input: { file_path: `/home/a/research/dossiers/MICB/${path}` } }, where);
    assert.equal(decision.kind, "deny", path);
  }
  for (const path of ["methods/banks.md", "mandates/value.md", "notes/idea.md", "dossiers/OTHER/notes/x.md", "capinaut.yaml"]) {
    assert.equal(decide("Write", { file_path: `/home/a/research/${path}` }), "deny", path);
  }
  assert.equal(decide("Edit", { file_path: "/home/a/research/dossiers/MICB/../../methods/banks.md" }), "deny");
});

const shell = (command: string, cwd?: string) => decidePermission({ tool: "Bash", input: { command } }, { ...where, ...(cwd ? { cwd } : {}) }).kind;

test("a session reads the analyst's notes, from the shell too", () => {
  assert.equal(decide("Read", { file_path: "/home/a/research/notes/idea.md" }), "allow");
  for (const command of [
    "cat notes/idea.md",
    "ls notes && grep -rn deposits notes/ | head -5",
    "sed -n '1,20p' notes/idea.md > dossiers/MICB/.scratch/idea.txt",
    "find notes -name '*.md' 2>/dev/null",
    "cp notes/idea.md dossiers/MICB/.scratch/",
    // The Dossier's own notes are the session's.
    "rm dossiers/MICB/notes/draft.md && echo x >> dossiers/MICB/notes/2026-12-08-capital.md",
    "cd dossiers/MICB && echo x > notes/2026-12-08-capital.md",
    // Naming a note in text isn't writing it.
    "cat > dossiers/MICB/calcs/x.md <<'EOF'\nsee notes/idea.md\nEOF",
    "echo 'as in notes/idea.md' >> dossiers/MICB/notes/x.md",
    "python3 scripts/build.py --out dossiers/MICB/calcs/x.md",
    "mkdir -p dossiers/DUH/{notes,calcs}",
    "git commit -m \"Add DUH notes\"",
    "git commit -m \"$(cat <<'EOF'\nrm notes/idea.md > notes/x.md\nEOF\n)\"",
    "git log notes/",
    "git diff notes/a.md",
    "python3 -c \"print(open('notes/a.md').read())\"",
    "python3 - <<'EOF'\nfrom pathlib import Path\nout = Path('dossiers') / 'DUH' / \"notes\"\n(out / 'x.md').write_text('> notes')\nEOF",
    "find notes -name '*.md' -exec grep -l deposits {} \\;",
    "find . -name '*.tmp' -delete",
    "(cd notes && ls) ; echo x > dossiers/MICB/.scratch/ls.txt",
    "sed 's/a/b/' notes/idea.md | tee dossiers/MICB/.scratch/idea.md",
    "cp -r notes dossiers/MICB/.scratch/ 2>/dev/null",
    "echo 'it > notes/idea.md' # rm notes/idea.md",
    "awk '$1 > 5' notes/idea.md 2>&1",
    "cat < notes/idea.md",
    "cd dossiers/MICB && ln -s ../../notes/a.md",
    "touch --reference notes/a.md dossiers/MICB/x",
    "chmod --reference notes/a.md dossiers/MICB/x",
    "truncate -r notes/a.md dossiers/MICB/x",
    "sed -ffilter.sed notes/a.md",
    "ln -s notes/a.md dossiers/MICB/.scratch/ref.md",
    "touch -r notes/a.md dossiers/MICB/.scratch/out.md",
    "cat <<\\EOF > dossiers/MICB/notes/val.md\n> notes/a.md\nEOF",
    "perl -Mstrict -ne 'print if /x/' notes/idea.md",
    "perl -MList::Util=sum -ne 'print' notes/idea.md",
    "pushd notes; ls; popd; touch dossiers/MICB/.scratch/x",
    "cd $(echo dossiers/MICB) && echo x > notes/a.md",
    "D=$(ls dossiers | head -1); cd dossiers/$D && echo x > notes/a.md",
    "if cd dossiers/MICB; then echo x > notes/a.md; fi",
  ]) assert.equal(shell(command), "allow", command);
  assert.equal(shell("echo x > notes/capital.md", "/home/a/research/dossiers/MICB"), "allow");
  assert.equal(shell("cat idea.md 2>&1", "/home/a/research/notes"), "allow");
});

test("a session's plain writes to the analyst's notes are refused, from the shell too", () => {
  for (const command of [
    "echo x > notes/idea.md",
    "echo x >>notes/idea.md",
    "echo x >| './notes/idea.md'",
    "cat a.txt &> /home/a/research/notes/idea.md",
    "date | tee -a notes/idea.md",
    "rm -f notes/idea.md",
    "rm -rf notes",
    "rm -rf ./*",
    "mv notes/idea.md /tmp/",
    "cp /tmp/x.md notes/",
    "cp -t notes /tmp/x.md",
    "touch notes/new.md",
    "sed -i 's/a/b/' notes/idea.md",
    "sed -i.bak -e 's/a/b/' notes/idea.md",
    "find notes -name '*.md' -delete",
    "find notes -name 'idea.md' -exec rm {} \\;",
    "yq -i '.a = 1' notes/a.md",
    "awk -i inplace '{print}' notes/a.md",
    "perl -pi -e 's/a/b/' notes/a.md",
    "perl -0777 -i.bak -pe 's/a/b/' notes/a.md",
    "pushd notes; popd; rm notes/a.md",
    "if rm notes/a.md; then :; fi",
    "export R=/home/a/research; echo x > $R/notes/a.md",
    "echo x > \"$(pwd)/notes/a.md\"",
    "rm $(pwd)/notes/a.md",
    "cp -r /tmp/x/notes .",
    "mv /tmp/x/notes /home/a/research/ 2>/dev/null",
    "cp /tmp/x.md notes/ 2>/dev/null",
    "if true; then rm notes/a.md; fi",
    "cd notes && echo x > idea.md",
    "cd dossiers/MICB && rm ../../notes/idea.md",
    "(cd notes; truncate -s 0 idea.md)",
    "N=notes/idea.md; echo x > $N",
    "echo x > \"$PWD/notes/idea.md\"",
    "bash -c 'echo x > notes/idea.md'",
    "echo $(echo x > notes/idea.md)",
    "ls dossiers | xargs -I{} cp {} notes/",
    "ln -s /tmp/x.md notes/x.md",
    "cd notes && ln -s /tmp/x.md",
    "cat <<EOF > notes/idea.md\nhello\nEOF",
  ]) assert.equal(shell(command), "deny", command);
  assert.equal(shell("echo x > idea.md", "/home/a/research/notes"), "deny");
  // Not read as writes: the Host's guard on what reaches the disk holds (host.test.ts, "gets past the shell check").
  for (const command of ["find notes -name '*.md' | xargs rm", "python3 -c \"open('notes/idea.md','w')\"", "for f in notes/*.md; do echo x > \"$f\"; done"])
    assert.equal(shell(command), "allow", command);
  assert.equal(decide("NotebookEdit", { notebook_path: "/home/a/research/notes/x.ipynb" }), "deny");
  assert.equal(decide("Write", { file_path: "notes/2026-12-21-duh.md" }), "deny");
});

test("a link in the Dossier doesn't lead a session's write to the analyst's notes", () => {
  const researchFolder = mkdtempSync(join(tmpdir(), "capinaut-policy-"));
  mkdirSync(join(researchFolder, "notes"));
  mkdirSync(join(researchFolder, "dossiers/MICB/notes"), { recursive: true });
  writeFileSync(join(researchFolder, "notes/idea.md"), "Mine.\n");
  symlinkSync(join(researchFolder, "notes"), join(researchFolder, "dossiers/MICB/mine"));
  symlinkSync(join(researchFolder, "notes/idea.md"), join(researchFolder, "dossiers/MICB/notes/idea.md"));
  const at = { ...where, researchFolder };
  for (const path of ["dossiers/MICB/mine/new.md", "dossiers/MICB/notes/idea.md"]) {
    assert.equal(decidePermission({ tool: "Write", input: { file_path: join(researchFolder, path) } }, at).kind, "deny", path);
    assert.equal(decidePermission({ tool: "Bash", input: { command: `echo x > ${path}` } }, at).kind, "deny", path);
  }
  // Nor to a file in the Dossier that only the analyst writes.
  symlinkSync(join(researchFolder, "dossiers/MICB/thesis.md"), join(researchFolder, "dossiers/MICB/link.md"));
  writeFileSync(join(researchFolder, "dossiers/MICB/thesis.md"), "Mine.\n");
  assert.equal(decidePermission({ tool: "Write", input: { file_path: "dossiers/MICB/link.md" } }, at).kind, "deny");
  // Nor to one that isn't there yet, which the write would make.
  symlinkSync("../../notes/new.md", join(researchFolder, "dossiers/MICB/to-new.md"));
  symlinkSync("field-notes/new.md", join(researchFolder, "dossiers/MICB/to-field-note.md"));
  symlinkSync("loop.md", join(researchFolder, "dossiers/MICB/loop.md"));
  for (const path of ["dossiers/MICB/to-new.md", "dossiers/MICB/to-field-note.md"]) assert.equal(decidePermission({ tool: "Write", input: { file_path: path } }, at).kind, "deny", path);
  assert.equal(decidePermission({ tool: "Bash", input: { command: "echo x > dossiers/MICB/to-new.md" } }, at).kind, "deny");
  assert.equal(decidePermission({ tool: "Write", input: { file_path: "dossiers/MICB/loop.md" } }, at).kind, "allow");
  assert.equal(decidePermission({ tool: "Write", input: { file_path: "dossiers/MICB/notes/own.md" } }, at).kind, "allow");
});
