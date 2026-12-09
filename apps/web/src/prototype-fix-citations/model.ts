/**
 * PROTOTYPE, throw away. What a fix *would* write, computed in the browser
 * from the Dossier's real files. Nothing is sent to the Host: every "write"
 * lands in the in-memory log the prototype shows at the bottom left.
 *
 * Rules from "How Capinaut writes citations into a note" (workspace#54).
 */
import type { Citation, NoteView } from "@capinaut/contracts";

export const LOCATOR_KEYS = ["page", "page_end", "section", "table", "row", "column", "cell", "char_start", "char_end", "chunk_id"];

const quote = (value: string) => (/[;"`]|^\s|\s$/.test(value) ? `"${value.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"` : value);

export const blockLine = (id: string, fields: ReadonlyArray<readonly [string, string]>) =>
  `[^${id}]: ${fields.map(([k, v]) => `${k}=${quote(v)}`).join("; ")}`;

export const today = () => new Date().toISOString().slice(0, 10);

/** Analyst markers wrap a whole definition line, never sit inside it. */
export const wrapped = (line: string) => [`<!-- analyst ${today()} -->`, line, "<!-- /analyst -->"];

/** Where the check found the figure: a page when the document has pages, else a chunk. */
export type Spot = { readonly page: number } | { readonly chunk: string };

export const spotLabel = (spot: Spot) => ("page" in spot ? `p. ${spot.page}` : "the passage the check found");

/**
 * Use this spot: replace the locator whole, keep every other key byte for byte.
 * `section` goes too when it only names a page ("Page 11").
 */
export const relocated = (fields: Readonly<Record<string, string>>, spot: Spot): Array<[string, string]> => {
  const out: Array<[string, string]> = [];
  const fresh: Array<[string, string]> = "page" in spot ? [["page", String(spot.page)]] : [["chunk_id", spot.chunk]];
  let placed = false;
  const entries = Object.entries(fields);
  for (const [key, value] of entries) {
    const oldSpot = LOCATOR_KEYS.includes(key) && !["table", "row", "column", "cell"].includes(key);
    const pageSection = key === "section" && /^page\s+\d+$/i.test(value);
    if (oldSpot || pageSection) {
      if (!placed) out.push(...fresh);
      placed = true;
      continue;
    }
    if (!placed && ["filed", "period", "period_end", "concept", "as_of"].includes(key)) {
      out.push(...fresh);
      placed = true;
    }
    out.push([key, value]);
  }
  if (!placed) out.push(...fresh);
  return out;
};

/** How many markers in the body cite this label. */
export const markerCount = (text: string, id: string) => {
  const re = new RegExp(`\\[\\^${id.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\](?!:)`, "g");
  return text.match(re)?.length ?? 0;
};

/** Next free label for a kind: 1 + the highest number with that prefix. */
export const nextLabel = (text: string, prefix: string) => {
  let max = 0;
  for (const m of text.matchAll(new RegExp(`\\[\\^${prefix}(\\d+)\\]`, "g"))) max = Math.max(max, Number(m[1]));
  return `${prefix}${max + 1}`;
};

export const definitionLine = (text: string, id: string) =>
  text.split("\n").find((line) => line.startsWith(`[^${id}]:`)) ?? `[^${id}]: …`;

export interface Write {
  readonly at: string;
  readonly action: string;
  readonly file: string;
  readonly removed: ReadonlyArray<string>;
  readonly added: ReadonlyArray<string>;
  readonly notes: ReadonlyArray<string>;
}

/**
 * One rule (workspace#54, Q3): the markers that fail move to the fixed source,
 * the ones that still verify stay. Today the check judges a footnote as a
 * whole, so the prototype treats the mark you came from as the failing one.
 */
export const fixWrite = (
  action: string,
  file: string,
  text: string,
  citation: Pick<Citation, "id" | "fields">,
  newFields: ReadonlyArray<readonly [string, string]>,
  allFail: boolean,
  /** For a calc file: which inputs move and which stay. */
  reach?: Reach,
): Write => {
  const count = markerCount(text, citation.id);
  const before = definitionLine(text, citation.id);
  if (allFail || count <= 1) {
    return {
      at: new Date().toLocaleTimeString(),
      action,
      file,
      removed: [before],
      added: wrapped(blockLine(citation.id, newFields)),
      notes: [count > 1 ? `All ${count} markers fail, so the footnote itself changes.` : "One marker cites it, so the footnote itself changes."],
    };
  }
  const label = nextLabel(text, citation.id.replace(/\d+$/, "") || "s");
  return {
    at: new Date().toLocaleTimeString(),
    action,
    file,
    removed: [],
    added: wrapped(blockLine(label, newFields)),
    notes: [
      reach
        ? `Split: inputs ${reach.inputs.join(", ")} move [^${citation.id}] → [^${label}] in their source cells (cells not wrapped; the change record holds it).`
        : `Split: the failing mark moves [^${citation.id}] → [^${label}] (not wrapped in the sentence; the change record holds it).`,
      reach
        ? `Inputs ${reach.staying.join(", ")} still verify and keep [^${citation.id}] unchanged.`
        : `The other ${count - 1} mark(s) keep [^${citation.id}] unchanged.`,
      "Needs the check to judge each marker, not the footnote as a whole (it doesn't today).",
    ],
  };
};

// ---- Reach of a calc file's footnote -------------------------------------

const rows = (text: string, heading: string) => {
  const start = text.indexOf(`## ${heading}`);
  if (start < 0) return { header: [] as string[], rows: [] as string[][] };
  const lines = text.slice(start).split("\n").slice(1);
  const table = [];
  for (const line of lines) {
    if (line.startsWith("## ")) break;
    if (line.trim().startsWith("|")) table.push(line.split("|").slice(1, -1).map((c) => c.trim()));
  }
  const header = (table[0] ?? []).map((c) => c.toLowerCase());
  return { header, rows: table.slice(2) };
};

export interface Reach {
  /** Inputs citing the footnote whose calcs fail: they move to the fixed source. */
  readonly inputs: ReadonlyArray<string>;
  /** Inputs citing the footnote that still verify: they stay on the old one. */
  readonly staying: ReadonlyArray<string>;
  readonly calcs: ReadonlyArray<string>;
  readonly notes: ReadonlyArray<{ readonly path: string; readonly marks: number }>;
}

/** Which inputs cite the footnote, which calcs rest on them (transitively), and which notes cite those calcs. */
export const reachOf = (calcPath: string, calcText: string, label: string, notes: ReadonlyArray<NoteView>): Reach => {
  const inputs = rows(calcText, "Inputs");
  const source = inputs.header.indexOf("source");
  const citing = new Set(inputs.rows.filter((r) => (r[source] ?? "").includes(`[^${label}]`)).map((r) => r[0]!));
  const calcs = rows(calcText, "Calculations");
  const formula = calcs.header.indexOf("formula");
  // Inputs under a calc the notes show as verified still verify at the old spot.
  const refsOf = new Map(calcs.rows.map((r) => [r[0]!, (r[formula] ?? "").match(/\b[ic]\d+[a-z]?\b/g) ?? []]));
  const verifiedCalcs = new Set<string>();
  for (const note of notes)
    for (const c of note.citations) {
      const [file, row] = (c.fields["calc"] ?? "").split("#");
      if (file === calcPath && row && c.health?.state === "verified") verifiedCalcs.add(row);
    }
  const verifiedInputs = new Set<string>();
  const walk = (id: string) => {
    for (const ref of refsOf.get(id) ?? []) {
      if (ref.startsWith("i")) verifiedInputs.add(ref);
      else if (!verifiedInputs.has(ref)) (verifiedInputs.add(ref), walk(ref));
    }
  };
  for (const id of verifiedCalcs) walk(id);
  const hit = new Set([...citing].filter((i) => !verifiedInputs.has(i)));
  const affected = new Set<string>();
  let grew = true;
  while (grew) {
    grew = false;
    for (const r of calcs.rows) {
      const id = r[0]!;
      if (affected.has(id)) continue;
      const refs = (r[formula] ?? "").match(/\b[ic]\d+[a-z]?\b/g) ?? [];
      if (refs.some((ref) => hit.has(ref) || affected.has(ref))) {
        affected.add(id);
        grew = true;
      }
    }
  }
  const out: Array<{ path: string; marks: number }> = [];
  for (const note of notes) {
    const marks = note.citations.filter((c) => {
      const ref = c.fields["calc"];
      if (ref === undefined) return false;
      const [file, row] = ref.split("#");
      return file === calcPath && row !== undefined && affected.has(row);
    }).length;
    if (marks > 0) out.push({ path: note.path, marks });
  }
  return { inputs: [...hit], staying: [...citing].filter((i) => !hit.has(i)), calcs: [...affected], notes: out };
};

export const reachText = (reach: Reach) =>
  `${reach.calcs.length} calc${reach.calcs.length === 1 ? "" : "s"} in ${reach.notes.length} note${reach.notes.length === 1 ? "" : "s"}`;

// ---- Sources already in the Dossier (the cite picker's only offer) ------

export interface Candidate {
  readonly key: string;
  readonly from: string;
  readonly citation: Citation;
  readonly title: string;
  readonly where: string;
  readonly verified: boolean;
}

const whereOf = (f: Readonly<Record<string, string>>) =>
  [f["page"] && f["page"] !== "n/a" ? `p. ${f["page"]}` : undefined, f["table"], f["section"], f["chunk_id"] ? "chunk" : undefined]
    .filter(Boolean)
    .join(" · ");

export const candidatesIn = (files: ReadonlyArray<NoteView>): Candidate[] => {
  const seen = new Map<string, Candidate>();
  for (const file of files) {
    for (const c of file.citations) {
      if (c.kind !== "provider") continue;
      const f = c.fields;
      const key = [f["provider"], f["doc"] ?? f["dataset"] ?? f["url"], f["page"], f["table"], f["chunk_id"]].join("|");
      const verified = c.health?.state === "verified";
      const prior = seen.get(key);
      if (prior && (prior.verified || !verified)) continue;
      seen.set(key, {
        key,
        from: file.path,
        citation: c,
        title: f["title"] ?? f["doc"] ?? f["dataset"] ?? f["url"] ?? c.id,
        where: whereOf(f),
        verified,
      });
    }
  }
  return [...seen.values()].sort((a, b) => Number(b.verified) - Number(a.verified));
};

/** Cite from a document: a provider block from the read, with the quote. At most 500 characters. */
export const QUOTE_LIMIT = 500;
export const quoteBlock = (base: Readonly<Record<string, string>>, page: number | undefined, quoted: string): Array<[string, string]> => {
  const keep = Object.entries(base).filter(([k]) => !LOCATOR_KEYS.includes(k) && k !== "x_quote");
  const out: Array<[string, string]> = [];
  let placed = false;
  for (const [k, v] of keep) {
    if (!placed && ["filed", "period", "period_end", "concept", "as_of"].includes(k)) {
      if (page !== undefined) out.push(["page", String(page)]);
      placed = true;
    }
    out.push([k, v]);
  }
  if (!placed && page !== undefined) out.push(["page", String(page)]);
  out.push(["x_quote", quoted.replace(/\s+/g, " ").trim()]);
  return out;
};
