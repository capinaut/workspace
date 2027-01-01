// A calc file (Harness Pack FORMAT.md §4.4): front matter, an Inputs table, a
// Calculations table, optional prose and Code, and footnote definitions. The
// gateway reads it, changes rows, and writes it back keeping everything else
// byte for byte: only the cells that changed, new rows and new footnotes are
// written. Extra columns are kept; the gateway adds one, `exact`, to the
// Calculations table: the full-precision result of rows it computed.

export const INPUT_COLUMNS = ["id", "input", "value", "unit", "period", "source"];
export const CALC_COLUMNS = ["id", "what", "formula", "result", "unit", "exact"];
const RIGHT_ALIGNED = new Set(["value", "result"]);

export type Row = Map<string, string>;
export type Table = { columns: string[]; rows: Row[] };
export type Footnote = { label: string; body: string };

type Span = { start: number; end: number };

const FOOTNOTE_DEF = /^\[\^([A-Za-z0-9][A-Za-z0-9_-]*)\]:\s?(.*)$/;

/** A table line's cells as written, spaces and escapes included. */
const splitCells = (line: string): string[] => line.trim().replace(/^\|/, "").replace(/(?<!\\)\|$/, "").split(/(?<!\\)\|/);

const splitRow = (line: string): string[] => splitCells(line).map((c) => c.trim().replace(/\\\|/g, "|"));

const escapeCell = (s: string) => s.replace(/[\r\n]+/g, " ").replace(/\|/g, "\\|");
const alignment = (column: string) => (RIGHT_ALIGNED.has(column) ? "---:" : "---");

function renderTable(table: Table, standard: string[]): string[] {
  const columns = [...standard, ...table.columns.filter((c) => !standard.includes(c))];
  const out = [`| ${columns.join(" | ")} |`, `|${columns.map(alignment).join("|")}|`];
  for (const row of table.rows) out.push(`| ${columns.map((c) => escapeCell(row.get(c) ?? "")).join(" | ")} |`);
  return out;
}

/** What a row said in the file, and on which line of its table. */
type Written = { line: number; cells: Row };

function parseTable(lines: string[]): { table: Table; written: Map<Row, Written> } {
  const header = splitRow(lines[0] ?? "").map((c) => c.toLowerCase());
  const rows: Row[] = [];
  const written = new Map<Row, Written>();
  for (let i = 2; i < lines.length; i++) {
    const cells = splitRow(lines[i]!);
    if (!cells.length || /^:?-+:?$/.test(cells[0] ?? "")) continue;
    const row: Row = new Map(header.map((h, n) => [h, cells[n] ?? ""]));
    rows.push(row);
    written.set(row, { line: i, cells: new Map(row) });
  }
  return { table: { columns: header, rows }, written };
}

const differs = (row: Row, was: Row) => [...row].some(([column, cell]) => cell !== (was.get(column) ?? ""));

/**
 * A table's lines with its changed cells and new rows written in, and every
 * other cell as it was. A column the table lacks is added at its end, when a
 * changed or new row needs one.
 */
function updateTable(lines: string[], table: Table, written: Map<Row, Written>, standard: string[]): string[] {
  const added = table.rows.filter((r) => !written.has(r));
  const changed = table.rows.filter((r) => written.has(r) && differs(r, written.get(r)!.cells));
  if (!added.length && !changed.length) return lines;
  const { columns } = table;
  const wanted = new Set([...added, ...changed].flatMap((r) => [...r].filter(([, cell]) => cell !== "").map(([column]) => column)));
  const missing = [...standard.filter((c) => wanted.has(c)), ...[...wanted].filter((c) => !standard.includes(c))].filter((c) => !columns.includes(c));
  const rowAt = new Map(changed.map((r) => [written.get(r)!.line, r]));
  const out = lines.map((line, i) => {
    const row = rowAt.get(i);
    if (!row && !missing.length) return line;
    const cells = splitCells(line);
    while (cells.length < columns.length) cells.push(" ");
    if (row) {
      const was = written.get(row)!.cells;
      columns.forEach((c, n) => {
        if (row.get(c) !== was.get(c)) cells[n] = ` ${escapeCell(row.get(c) ?? "")} `;
      });
    }
    // Before any cell written past the last column, so that cell never lands under a new heading.
    cells.splice(columns.length, 0, ...missing.map((c) => (i === 0 ? ` ${c} ` : i === 1 ? alignment(c) : ` ${escapeCell(row?.get(c) ?? "")} `)));
    return `|${cells.join("|")}|`;
  });
  for (const row of added) out.push(`| ${[...columns, ...missing].map((c) => escapeCell(row.get(c) ?? "")).join(" | ")} |`);
  return out;
}

export class CalcFile {
  /** File name without .md, e.g. 2026-11-21-capital-leverage-solvency. */
  readonly name: string;
  readonly inputs: Table;
  readonly calcs: Table;
  footnotes: Footnote[];
  readonly #text: string;
  /** The file's lines as written, and without the carriage returns of a CRLF file. */
  readonly #raw: string[];
  readonly #lines: string[];
  readonly #written: { inputs: Map<Row, Written>; calcs: Map<Row, Written> };
  readonly #footnotesRead: number;
  #inputsHeading: number;
  #calcsHeading: number;
  #codeHeading: number;
  #inputsSpan: Span | null;
  #calcsSpan: Span | null;
  #footnoteLines: Set<number>;

  constructor(name: string, text: string) {
    this.name = name;
    this.#text = text;
    this.#raw = text.split("\n");
    this.#lines = this.#raw.map((l) => l.replace(/\r$/, ""));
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
    const read = (span: Span | null, columns: string[]) =>
      span ? parseTable(lines.slice(span.start, span.end)) : { table: { columns: [...columns], rows: [] }, written: new Map<Row, Written>() };
    const inputs = read(this.#inputsSpan, INPUT_COLUMNS);
    const calcs = read(this.#calcsSpan, CALC_COLUMNS);
    this.inputs = inputs.table;
    this.calcs = calcs.table;
    this.#written = { inputs: inputs.written, calcs: calcs.written };
    this.#footnotesRead = this.footnotes.length;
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

  /** A row's cell as the file had it when it was read; undefined for a new row. */
  written(row: Row, column: string): string | undefined {
    const was = this.#written.inputs.get(row) ?? this.#written.calcs.get(row);
    return was && (was.cells.get(column) ?? "");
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

  /** Whether anything in it changed since it was read. */
  get changed(): boolean {
    const edited = (table: Table, written: Map<Row, Written>) => table.rows.some((r) => !written.has(r) || differs(r, written.get(r)!.cells));
    return this.footnotes.length > this.#footnotesRead || edited(this.inputs, this.#written.inputs) || edited(this.calcs, this.#written.calcs);
  }

  /** The file with its changes; without any, the text it was read from. */
  render(): string {
    if (!this.changed) return this.#text;
    const raw = this.#raw;
    const end = raw[0]!.endsWith("\r") ? "\r" : "";
    const own = (lines: string[]) => lines.map((l) => l + end);
    const isBlank = (line: string | undefined) => line?.trim() === "";
    const firstNote = this.#footnoteLines.size ? Math.min(...this.#footnoteLines) : -1;
    const lastNote = this.#footnoteLines.size ? Math.max(...this.#footnoteLines) : -1;
    const newNotes = own(this.footnotes.slice(this.#footnotesRead).map((f) => `[^${f.label}]: ${f.body}`));

    // Each table: changed where it stands, or written under its heading, or as a new section.
    const tables = [
      { heading: "## Inputs", headingAt: this.#inputsHeading, span: this.#inputsSpan, table: this.inputs, written: this.#written.inputs, standard: INPUT_COLUMNS, before: [this.#calcsHeading, this.#codeHeading, firstNote] },
      { heading: "## Calculations", headingAt: this.#calcsHeading, span: this.#calcsSpan, table: this.calcs, written: this.#written.calcs, standard: CALC_COLUMNS, before: [this.#codeHeading, firstNote] },
    ].map((t) => ({ ...t, sectionAt: t.span || t.headingAt >= 0 ? -1 : (t.before.find((i) => i >= 0) ?? raw.length) }));
    const section = (t: (typeof tables)[number]) => own([t.heading, "", ...renderTable(t.table, t.standard), ""]);

    const out: string[] = [];
    for (let i = 0; i < raw.length; i++) {
      for (const t of tables) if (t.sectionAt === i) out.push(...section(t));
      const at = tables.find((t) => t.span?.start === i);
      if (at) {
        const { start, end: stop } = at.span!;
        const was = this.#lines.slice(start, stop);
        const now = updateTable(was, at.table, at.written, at.standard);
        out.push(...now.map((line, n) => (line === was[n] ? raw[start + n]! : line + end)));
        i = stop - 1;
        continue;
      }
      out.push(raw[i]!);
      const under = tables.find((t) => !t.span && t.headingAt === i);
      if (under) {
        out.push(...own(["", ...renderTable(under.table, under.standard)]));
        if (!isBlank(raw[i + 1])) out.push(end);
      }
      if (i === lastNote) out.push(...newNotes);
    }
    const last = tables.filter((t) => t.sectionAt === raw.length);
    if (last.length || (newNotes.length && lastNote < 0)) {
      const trim = () => {
        while (out.length && isBlank(out.at(-1))) out.pop();
      };
      trim();
      if (last.length) out.push(end, ...last.flatMap(section));
      trim();
      if (newNotes.length && lastNote < 0) out.push(end, ...newNotes);
      out.push("");
    }
    return out.join("\n");
  }
}
