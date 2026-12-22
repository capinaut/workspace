import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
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

// ---- Private Field Notes: a session never reads them ------------------------------

/** A research folder where MICB has a private Field Note and DUH has none; `home` is the folder it's in. */
const withPrivateNote = () => {
  const home = mkdtempSync(join(tmpdir(), "capinaut-private-"));
  const researchFolder = join(home, "research");
  for (const dir of ["notes", "dossiers/MICB/notes", "dossiers/MICB/calcs", "dossiers/MICB/.scratch", "dossiers/MICB/field-notes/private", "dossiers/DUH/notes", "dossiers/DUH/field-notes"])
    mkdirSync(join(researchFolder, dir), { recursive: true });
  writeFileSync(join(researchFolder, "dossiers/MICB/field-notes/2026-12-01-call.md"), "Open.\n");
  writeFileSync(join(researchFolder, "dossiers/MICB/field-notes/private/2026-12-02-call.md"), "The CFO is leaving.\n");
  writeFileSync(join(researchFolder, "dossiers/MICB/notes/2026-12-08-capital.md"), "Capital.\n");
  mkdirSync(join(home, "host"));
  const context = { ...where, researchFolder, dataDir: join(home, "host") };
  const decided = (tool: string, input: Record<string, unknown>, cwd?: string) => decidePermission({ tool, input }, { ...context, ...(cwd ? { cwd: join(researchFolder, cwd) } : {}) });
  return {
    home, researchFolder, decided,
    kind: (tool: string, input: Record<string, unknown>, cwd?: string) => decided(tool, input, cwd).kind,
    shell: (command: string, cwd?: string) => decided("Bash", { command }, cwd).kind,
  };
};

test("a private Field Note is never read by a tool that names it, however it's named", () => {
  const { kind, researchFolder } = withPrivateNote();
  const note = "field-notes/private/2026-12-02-call.md";
  assert.equal(kind("Read", { file_path: `dossiers/MICB/${note}` }), "deny");
  // From where the harness is, not only from the research folder.
  assert.equal(kind("Read", { file_path: note }, "dossiers/MICB"), "deny");
  assert.equal(kind("Read", { file_path: `../MICB/notes/../${note}` }, "dossiers/DUH"), "deny");
  assert.equal(kind("LS", { path: join(researchFolder, "dossiers/MICB/field-notes/private") }), "deny");
  assert.equal(kind("Grep", { pattern: "CFO" }, "dossiers/MICB/field-notes/private"), "deny");
  assert.equal(kind("mcp__files__read_file", { path: join(researchFolder, "dossiers/MICB", note) }), "deny");
  // Through a link, in the research folder or outside it.
  symlinkSync("field-notes/private", join(researchFolder, "dossiers/MICB/mine"));
  symlinkSync(join(researchFolder, "dossiers/MICB", note), join(researchFolder, "../link.md"));
  assert.equal(kind("Read", { file_path: "dossiers/MICB/mine/2026-12-02-call.md" }), "deny");
  assert.equal(kind("Read", { file_path: join(researchFolder, "../link.md") }), "deny");
  assert.equal(kind("Bash", { command: "cat ../link.md" }), "deny");
  assert.equal(kind("Bash", { command: "cat dossiers/MICB/mine/*" }), "deny");
  // Field Notes that aren't private are read like any note.
  assert.equal(kind("Read", { file_path: "dossiers/MICB/field-notes/2026-12-01-call.md" }), "allow");
});

test("a broad search is refused only where there are private Field Notes, and says what to search instead", () => {
  const { kind, decided } = withPrivateNote();
  for (const [tool, input, cwd] of [
    ["Grep", { pattern: "CFO" }],
    ["Grep", { pattern: "CFO", path: "dossiers" }],
    ["Grep", { pattern: "CFO", path: "dossiers/MICB" }],
    ["Grep", { pattern: "CFO", path: "dossiers/MICB/field-notes" }],
    ["Grep", { pattern: "CFO", glob: "*.md" }],
    ["Grep", { pattern: "CFO", glob: "**/private/*.md" }],
    // The last glob that matches a file decides.
    ["Grep", { pattern: "CFO", glob: "!**/private/** *.md" }],
    ["Grep", { pattern: "CFO" }, "dossiers/MICB"],
    ["Glob", { pattern: "**/*.md" }],
    ["Glob", { pattern: "dossiers/*/field-notes/**" }],
    ["Glob", { pattern: "field-notes/{private,old}/*", path: "dossiers/MICB" }],
    ["Glob", { pattern: "private/*.md" }, "dossiers/MICB/field-notes"],
    ["LS", { path: "dossiers/MICB" }],
  ] as const) assert.equal(kind(tool, input, cwd), "deny", JSON.stringify([tool, input, cwd]));
  for (const [tool, input, cwd] of [
    ["Grep", { pattern: "CFO", path: "dossiers/DUH" }],
    ["Grep", { pattern: "CFO", path: "dossiers/MICB/notes" }],
    ["Grep", { pattern: "CFO", path: "notes" }],
    ["Grep", { pattern: "CFO", glob: "*.csv" }],
    ["Grep", { pattern: "CFO", path: "dossiers/MICB", glob: "!**/private/**" }],
    ["Grep", { pattern: "CFO", glob: "*.md !**/private/**" }],
    ["Glob", { pattern: "dossiers/*/notes/*.md" }],
    ["Glob", { pattern: "dossiers/MICB/field-notes/*.md" }],
    ["Glob", { pattern: "**/*.csv" }],
    ["Glob", { pattern: "*.md" }, "dossiers/MICB/notes"],
  ] as const) assert.equal(kind(tool, input, cwd), "allow", JSON.stringify([tool, input, cwd]));
  const refused = decided("Grep", { pattern: "CFO", path: "dossiers/MICB" });
  assert.match(refused.kind === "deny" ? refused.message : "", /dossiers\/MICB\/notes.*!\*\*\/private\/\*\*/);
  assert.doesNotMatch(refused.kind === "deny" ? refused.message : "", /2026-12-02/);
});

test("the shell doesn't read private Field Notes either: named, or in a folder searched or copied whole", () => {
  const { shell, home, researchFolder } = withPrivateNote();
  const HOME = process.env["HOME"];
  process.env["HOME"] = home;
  try {
    for (const command of [
      "cat dossiers/MICB/field-notes/private/2026-12-02-call.md",
      "cat dossiers/MICB/field-notes/private/*",
      "cat dossiers/*/field-notes/*/*.md",
      "cat dossiers/MICB/field-notes/pri*/2026-12-02-call.md",
      "cat < dossiers/MICB/field-notes/private/2026-12-02-call.md",
      "ls dossiers/MICB/field-notes/private",
      "ls dossiers/MICB/field-notes/*",
      "cd dossiers/MICB/field-notes/private && cat *",
      "cd dossiers/MICB/field-notes && cat private/2026-12-02-call.md",
      "cat ~/research/dossiers/MICB/field-notes/private/2026-12-02-call.md",
      "cat $HOME/research/dossiers/MICB/field-notes/private/2026-12-02-call.md",
      "D=dossiers/MICB/field-notes; cat $D/private/2026-12-02-call.md",
      "cat \"$(pwd)/dossiers/MICB/field-notes/private/2026-12-02-call.md\"",
      "cat dossiers/MICB/field-notes/'private'/2026-12-02-call.md",
      "cat dossiers/DUH/../MICB/field-notes/./private/2026-12-02-call.md",
      "bash -c 'cat dossiers/MICB/field-notes/private/2026-12-02-call.md'",
      "echo $(cat dossiers/MICB/field-notes/private/2026-12-02-call.md)",
      "for f in dossiers/MICB/field-notes/private/*; do cat \"$f\"; done",
      "for d in dossiers/MICB/field-notes/*; do cat $d/*; done",
      "python3 -c \"print(open('dossiers/MICB/field-notes/private/2026-12-02-call.md').read())\"",
      "python3 - <<'EOF'\nfrom pathlib import Path\nfor f in (Path('dossiers') / 'MICB' / 'field-notes' / 'private').iterdir(): print(f.read_text())\nEOF",
      "sed -n 1,5p --file=dossiers/MICB/field-notes/private/2026-12-02-call.md",
      "ln -s \"$PWD/dossiers/MICB/field-notes/private\" /tmp/x",
      "cp dossiers/MICB/field-notes/private/2026-12-02-call.md dossiers/MICB/.scratch/",
      "rg CFO",
      "rg -n -g '*.md' CFO",
      "rg CFO dossiers/MICB",
      "rg -A 3 CFO dossiers/",
      "rg -e CFO dossiers/MICB/notes dossiers/MICB/field-notes",
      "rg notes",
      "grep -rn CFO .",
      "grep -rn CFO",
      "grep -Rl CFO dossiers/*",
      "grep --recursive --include='*.md' CFO dossiers/MICB",
      "git grep CFO",
      "find . -name '*.md'",
      "find dossiers/MICB -type f | xargs cat",
      "find dossiers/MICB -maxdepth 3 -name '*.md'",
      "tree dossiers",
      "ls -R dossiers/MICB",
      "ls -laR",
      "cp -r dossiers/MICB /tmp/x",
      "cp -a dossiers/MICB/field-notes dossiers/MICB/.scratch/",
      "rsync -a dossiers/ /tmp/x",
      "tar czf /tmp/x.tgz dossiers/MICB",
      "zip -r /tmp/x.zip dossiers",
      "cd dossiers/MICB && rg CFO",
      "cd dossiers/MICB && grep -r CFO field-notes",
      "rg CFO ~/research",
    ]) assert.equal(shell(command), "deny", command);
    assert.equal(shell("cat private/2026-12-02-call.md", "dossiers/MICB/field-notes"), "deny");
    assert.equal(shell("rg CFO", "dossiers/MICB"), "deny");
    for (const command of [
      "cat dossiers/MICB/field-notes/*.md",
      "cat dossiers/MICB/field-notes/*",
      "ls dossiers/MICB dossiers/MICB/field-notes",
      "grep -n CFO dossiers/MICB/field-notes/*.md dossiers/MICB/notes/*.md",
      "grep -rn deposits dossiers/MICB/notes dossiers/MICB/calcs notes",
      "grep -rn deposits --exclude-dir=private dossiers/MICB",
      "grep -rn deposits --include='*.csv' .",
      "grep private dossiers/MICB/notes/2026-12-08-capital.md",
      "rg deposits dossiers/*/notes",
      "rg deposits -g '!**/private/**'",
      "rg deposits dossiers/DUH",
      "cat dossiers/MICB/notes/2026-12-08-capital.md | rg CFO",
      "find dossiers -type d",
      "find dossiers/MICB -maxdepth 2",
      "find . -name 'dossier.md'",
      "find dossiers/MICB/notes -name '*.md'",
      "cp -r dossiers/MICB/notes dossiers/MICB/.scratch/",
      "cp -r /tmp/x dossiers/MICB",
      "tree -L 2 dossiers",
      "cd dossiers/MICB && ls && rg deposits notes calcs",
      "cd dossiers/DUH && rg deposits",
      "mkdir -p dossiers/MICB/.scratch",
      "echo 'private banking' > dossiers/MICB/.scratch/x.txt",
      "cat > dossiers/MICB/notes/x.md <<'EOF'\nPrivate deposits grew; see field-notes/2026-12-01-call.md.\nEOF",
    ]) assert.equal(shell(command), "allow", command);
  } finally {
    if (HOME === undefined) delete process.env["HOME"];
    else process.env["HOME"] = HOME;
  }
  assert.ok(researchFolder);
});

test("with no private Field Notes, searches run anywhere", () => {
  const { kind, shell, researchFolder } = withPrivateNote();
  rmSync(join(researchFolder, "dossiers/MICB/field-notes/private/2026-12-02-call.md"));
  assert.equal(kind("Grep", { pattern: "CFO" }), "allow");
  assert.equal(kind("Glob", { pattern: "**/*.md" }), "allow");
  for (const command of ["rg CFO", "find . -name '*.md'", "cp -r dossiers/MICB /tmp/x", "ls -R"]) assert.equal(shell(command), "allow", command);
  // Named, it's refused all the same: one can arrive before the call runs.
  assert.equal(shell("cat dossiers/MICB/field-notes/private/*.md"), "deny");
});

test("the Host's own files, which hold every note's text, aren't read by a session", () => {
  const { kind, shell, home } = withPrivateNote();
  assert.equal(kind("Read", { file_path: join(home, "host/automerge/x") }), "deny");
  assert.equal(kind("Grep", { pattern: "CFO", path: join(home, "host") }), "deny");
  assert.equal(kind("Glob", { pattern: `${home}/host/**` }), "deny");
  for (const command of [`strings ${home}/host/automerge/*`, `cat ${home}/host/note-notices.json`, `cd ${home}/host && ls`, `cp -r ${home}/host /tmp/x`]) assert.equal(shell(command), "deny", command);
  assert.equal(kind("Read", { file_path: join(home, "other/x.txt") }), "allow");
});

test("a session's plain writes to Field Notes are refused, from the shell too", () => {
  const { shell, kind } = withPrivateNote();
  for (const command of [
    "echo x > dossiers/MICB/field-notes/2026-12-01-call.md",
    "echo x > dossiers/DUH/field-notes/new.md",
    "cd dossiers/MICB && rm field-notes/2026-12-01-call.md",
    "mv dossiers/MICB/field-notes/2026-12-01-call.md /tmp/",
    "sed -i 's/a/b/' dossiers/MICB/field-notes/*.md",
    "cp /tmp/x.md dossiers/MICB/field-notes/",
    "rm -rf dossiers/DUH",
    "rm -rf dossiers/DUH/*",
  ]) assert.equal(shell(command), "deny", command);
  for (const command of ["cp dossiers/MICB/field-notes/2026-12-01-call.md dossiers/MICB/.scratch/", "rm dossiers/MICB/notes/2026-12-08-capital.md", "rm -rf dossiers/MICB/.scratch/*"])
    assert.equal(shell(command), "allow", command);
  assert.equal(kind("Write", { file_path: "dossiers/MICB/field-notes/new.md" }), "deny");
});
