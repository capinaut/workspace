// A calc file (Harness Pack FORMAT.md §4.4): front matter, an Inputs table, a
// Calculations table, optional prose and Code, and footnote definitions. The
// gateway reads it, changes rows, and writes it back keeping every other line
// as it was. Extra columns are kept; the gateway adds one, `exact`, to the
// Calculations table: the full-precision result of rows it computed.

export const INPUT_COLUMNS = ["id", "input", "value", "unit", "period", "source"];
export const CALC_COLUMNS = ["id", "what", "formula", "result", "unit", "exact"];
const RIGHT_ALIGNED = new Set(["value", "result"]);

export type Row = Map<string, string>;
export type Table = { columns: string[]; rows: Row[] };
export type Footnote = { label: string; body: string };

type Span = { start: number; end: number };

const FOOTNOTE_DEF = /^\[\^([A-Za-z0-9][A-Za-z0-9_-]*)\]:\s?(.*)$/;

function splitRow(line: string): string[] {
  const inner = line.trim().replace(/^\|/, "").replace(/(?<!\\)\|$/, "");
  return inner.split(/(?<!\\)\|/).map((c) => c.trim().replace(/\\\|/g, "|"));
}

const escapeCell = (s: string) => s.replace(/[\r\n]+/g, " ").replace(/\|/g, "\\|");

export function renderTable(table: Table, standard: string[]): string[] {
  const columns = [...standard, ...table.columns.filter((c) => !standard.includes(c))];
  const out = [`| ${columns.join(" | ")} |`, `|${columns.map((c) => (RIGHT_ALIGNED.has(c) ? "---:" : "---")).join("|")}|`];
  for (const row of table.rows) out.push(`| ${columns.map((c) => escapeCell(row.get(c) ?? "")).join(" | ")} |`);
  return out;
}

function parseTable(lines: string[]): Table {
  const header = splitRow(lines[0] ?? "").map((c) => c.toLowerCase());
  const rows: Row[] = [];
  for (const line of lines.slice(2)) {
    const cells = splitRow(line);
    if (!cells.length || /^:?-+:?$/.test(cells[0] ?? "")) continue;
    rows.push(new Map(header.map((h, i) => [h, cells[i] ?? ""])));
  }
  return { columns: header, rows };
}

export class CalcFile {
  /** File name without .md, e.g. 2026-11-21-capital-leverage-solvency. */
  readonly name: string;
  readonly inputs: Table;
  readonly calcs: Table;
  footnotes: Footnote[];
  #lines: string[];
  #inputsHeading: number;
  #calcsHeading: number;
  #codeHeading: number;
  #inputsSpan: Span | null;
  #calcsSpan: Span | null;
  #footnoteLines: Set<number>;

  constructor(name: string, text: string) {
    this.name = name;
    this.#lines = text.replace(/\r\n/g, "\n").split("\n");
    this.#inputsHeading = this.#calcsHeading = this.#codeHeading = -1;
    this.#inputsSpan = this.#calcsSpan = null;
    this.#footnoteLines = new Set();
    this.footnotes = [];
    let section: "inputs" | "calcs" | null = null;
    let fence: string | null = null;
    const lines = this.#lines;
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i]!;
      const f = /^\s*(```+|~~~+)/.exec(line);
      if (fence) {
        if (f && f[1]![0] === fence[0] && f[1]!.length >= fence.length) fence = null;
        continue;
      }
      if (f) {
        fence = f[1]!;
        continue;
      }
      const heading = /^##\s+(.*)$/.exec(line);
      if (heading) {
        const h = heading[1]!.trim().toLowerCase();
        section = h.startsWith("inputs") ? "inputs" : h.startsWith("calculations") ? "calcs" : null;
        if (section === "inputs" && this.#inputsHeading < 0) this.#inputsHeading = i;
        if (section === "calcs" && this.#calcsHeading < 0) this.#calcsHeading = i;
        if (h.startsWith("code") && this.#codeHeading < 0) this.#codeHeading = i;
        continue;
      }
      if (section && line.startsWith("|")) {
        const already = section === "inputs" ? this.#inputsSpan : this.#calcsSpan;
        let end = i;
        while (end < lines.length && lines[end]!.startsWith("|")) end++;
        if (!already) {
          if (section === "inputs") this.#inputsSpan = { start: i, end };
          else this.#calcsSpan = { start: i, end };
        }
        i = end - 1;
        continue;
      }
      const def = FOOTNOTE_DEF.exec(line);
      if (def) {
        this.#footnoteLines.add(i);
        let body = line.replace(/^\[\^[^\]]+\]:\s?/, "");
        while (i + 1 < lines.length && /^ {4}\S/.test(lines[i + 1]!)) {
          body += " " + lines[i + 1]!.trim();
          this.#footnoteLines.add(++i);
        }
        this.footnotes.push({ label: def[1]!, body: body.trim() });
      }
    }
    this.inputs = this.#inputsSpan ? parseTable(lines.slice(this.#inputsSpan.start, this.#inputsSpan.end)) : { columns: [...INPUT_COLUMNS], rows: [] };
    this.calcs = this.#calcsSpan ? parseTable(lines.slice(this.#calcsSpan.start, this.#calcsSpan.end)) : { columns: [...CALC_COLUMNS], rows: [] };
  }

  static create(name: string, front: { company: string; note: string; research_cutoff: string }): CalcFile {
    const text = [
      "---",
      "kind: calcs",
      `company: ${front.company}`,
      `note: ${front.note}`,
      `research_cutoff: ${front.research_cutoff}`,
      "---",
      "",
      `# Calculation trail: ${front.company} · ${name}`,
      "",
      "Written by the Capinaut gateway's calc tool. Values are as reported, in the unit shown; `exact` holds each result at full precision.",
      "",
      "## Inputs",
      "",
      "## Calculations",
      "",
    ].join("\n");
    return new CalcFile(name, text);
  }

  row(id: string): { table: "inputs" | "calcs"; row: Row } | null {
    const i = this.inputs.rows.find((r) => r.get("id") === id);
    if (i) return { table: "inputs", row: i };
    const c = this.calcs.rows.find((r) => r.get("id") === id);
    return c ? { table: "calcs", row: c } : null;
  }

  footnote(label: string): string | undefined {
    return this.footnotes.find((f) => f.label === label)?.body;
  }

  /** Adds a footnote (or finds an identical one) and returns its label. */
  addFootnote(prefix: string, body: string): string {
    const same = this.footnotes.find((f) => f.body === body);
    if (same) return same.label;
    const re = new RegExp(`^${prefix}(\\d+)$`);
    const next = 1 + Math.max(0, ...this.footnotes.map((f) => Number(re.exec(f.label)?.[1] ?? 0)));
    const label = `${prefix}${next}`;
    this.footnotes.push({ label, body });
    return label;
  }

  nextId(prefix: "i" | "c"): string {
    const re = new RegExp(`^${prefix}(\\d+)[a-z]?$`);
    const rows = [...this.inputs.rows, ...this.calcs.rows];
    return `${prefix}${1 + Math.max(0, ...rows.map((r) => Number(re.exec(r.get("id") ?? "")?.[1] ?? 0)))}`;
  }

  render(): string {
    const lines = this.#lines;
    const out: string[] = [];
    const inputsTable = renderTable(this.inputs, INPUT_COLUMNS);
    const calcsTable = renderTable(this.calcs, CALC_COLUMNS);
    const section = (heading: string, table: string[]) => [heading, "", ...table, ""];
    // Where missing tables go.
    const inputsAt = this.#inputsSpan ? -1 : this.#inputsHeading >= 0 ? this.#inputsHeading : this.#calcsHeading >= 0 ? this.#calcsHeading : this.#codeHeading;
    const calcsAt = this.#calcsSpan ? -1 : this.#calcsHeading >= 0 ? this.#calcsHeading : this.#codeHeading;
    let inputsDone = !!this.#inputsSpan;
    let calcsDone = !!this.#calcsSpan;
    for (let i = 0; i < lines.length; i++) {
      if (!inputsDone && i === inputsAt) {
        if (this.#inputsHeading === i) {
          out.push(lines[i]!, "", ...inputsTable);
          inputsDone = true;
          if (lines[i + 1]?.trim() === "") i++;
          if (lines[i + 1]?.trim() !== "") out.push("");
          continue;
        }
        out.push(...section("## Inputs", inputsTable));
        inputsDone = true;
      }
      if (!calcsDone && i === calcsAt) {
        if (this.#calcsHeading === i) {
          out.push(lines[i]!, "", ...calcsTable);
          calcsDone = true;
          if (lines[i + 1]?.trim() === "") i++;
          if (lines[i + 1]?.trim() !== "") out.push("");
          continue;
        }
        out.push(...section("## Calculations", calcsTable));
        calcsDone = true;
      }
      if (this.#inputsSpan && i === this.#inputsSpan.start) {
        out.push(...inputsTable);
        i = this.#inputsSpan.end - 1;
        continue;
      }
      if (this.#calcsSpan && i === this.#calcsSpan.start) {
        out.push(...calcsTable);
        i = this.#calcsSpan.end - 1;
        continue;
      }
      if (this.#footnoteLines.has(i)) continue;
      out.push(lines[i]!);
    }
    while (out.length && out[out.length - 1]!.trim() === "") out.pop();
    if (!inputsDone) out.push("", ...section("## Inputs", inputsTable));
    if (!calcsDone) out.push("", ...section("## Calculations", calcsTable));
    while (out.length && out[out.length - 1]!.trim() === "") out.pop();
    if (this.footnotes.length) out.push("", ...this.footnotes.map((f) => `[^${f.label}]: ${f.body}`));
    return out.join("\n") + "\n";
  }
}
