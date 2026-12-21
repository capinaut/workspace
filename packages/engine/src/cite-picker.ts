import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import {
  type AddCitationRefused,
  type CiteCandidate,
  type CiteCandidates,
  type CiteCandidatesPayload,
  type CitedPassage,
  type CitePick,
  describeLocator,
  type FoundSpot,
  lineBreakOf,
  locatorOf,
  QUOTE_LIMIT,
  quoteLength,
  quoteOfSelection,
  type TextChange,
} from "@capinaut/contracts";
import { formatFields, KEY_ORDER } from "@capinaut/gateway";
import { analystNameOf } from "./analyst-name.ts";
import {
  type Checker,
  type DocumentReader,
  calcRowsOf,
  footnotes,
  inputsCiting,
  isDataset,
  makeChecker,
  markersIn,
  noProviders,
  numbersIn,
  pagesOf,
  placeQuote,
  rowValue,
  showsFigure,
} from "./citation-check.ts";
import { nextLabel, type PickedLabel, relocate, sameFields, sourceBlocks, type SourceField } from "./citation-fix.ts";
import { type CitationHealthService, FLAGGED, markerResult } from "./citation-health.ts";
import { readFrontMatter, stringField } from "./front-matter.ts";
import { describeNote, parseCitations } from "./notes.ts";
import type { Store } from "./store.ts";

// The cite picker (docs/ui/slice-2.md#6-the-cite-picker): what it offers, only
// what's recorded, ranked by a figure; and what a pick writes, by the naming
// rules of workspace#54 (rule 13): the next label of its kind, a calc row's
// id, an identical source reused, existing labels never renamed.

export interface CitePickerOptions {
  readonly store: Store;
  /** Checks which recorded sources show the figure. Undefined when the Host has no Data Providers. */
  readonly reader: DocumentReader | undefined;
  readonly health: CitationHealthService | undefined;
  /** Where Analyst notes (`notes/`) and the Dossiers' Field Notes are. */
  readonly researchFolder: string;
  /** Who My own statement names: the Host's setting; without one, `analystNameOf` finds a name. */
  readonly analyst?: string | undefined;
  readonly now?: () => Date;
}

/** A source block a pick writes: its kind (the first key) and its body, `key=value; …`. */
export interface PickedSource {
  readonly kind: "provider" | "calc" | "note" | "analyst";
  readonly body: string;
  /** What the picker calls it. */
  readonly title: string;
}

export interface CitePicker {
  /** Undefined when the note, or the footnote being fixed, isn't there. */
  readonly candidates: (payload: CiteCandidatesPayload) => Promise<CiteCandidates | undefined>;
  /** The source block a pick names, as it would go into `file`; undefined when it names nothing recorded, or can't go there. */
  readonly source: (dossierId: string, pick: CitePick, file: string) => PickedSource | undefined;
  /**
   * The source block quoting a passage of a recorded source's document, found
   * in the document where it was selected; else why it can't be cited.
   */
  readonly passage: (dossierId: string, passage: CitedPassage) => Promise<PickedSource | PassageRefused>;
}

/** Why a passage can't be cited (`AddCitationRefused.reason`). */
export type PassageRefused = Extract<AddCitationRefused["reason"], "notRecorded" | "tooLong" | "notInDocument" | "unreachable">;

/** Where in its document a source points: a passage's own spot replaces them all. */
const LOCATION = new Set(["page", "page_end", "section", "table", "row", "column", "cell", "char_start", "char_end", "chunk_id"]);
/** How a translation was made: the quote is of the original. */
const TRANSLATION = new Set(["from_lang", "to_lang"]);

/** Keys a copied source leaves behind: the quote is of another passage, and two copies quoting differently are the same source. */
const QUOTES = new Set(["x_quote", "quote"]);
const unquoted = <F extends { readonly key: string }>(fields: ReadonlyArray<F>): Array<F> => fields.filter((f) => !QUOTES.has(f.key));
const unquotedMap = (fields: Iterable<readonly [string, string]>): Map<string, string> => new Map([...fields].filter(([key]) => !QUOTES.has(key)));
const GROUPS = ["source", "calc", "note"] as const;

/** `calcs/2026-12-08-business-model.md` → `2026-12-08-business-model`. */
const fileName = (path: string) => path.replace(/^(notes|calcs)\//, "").replace(/\.md$/, "");

/** Where in its document a source points (`describeLocator`, "p. 107"); nothing for no locator. */
const whereOf = (fields: ReadonlyMap<string, string>) => {
  const locator = locatorOf(fields);
  return locator === undefined ? "" : describeLocator(locator);
};

/** What the picker calls a recorded source: its title, else its document, dataset or web page, else its label. */
const titleOf = (fields: ReadonlyMap<string, string>, label: string) =>
  fields.get("title") ?? fields.get("doc") ?? fields.get("dataset") ?? fields.get("url") ?? label;

const bodyOf = (text: string, fields: ReadonlyArray<SourceField>) => fields.map((f) => text.slice(f.from, f.to)).join("; ");

/** The note an Analyst note or Field Note path names, if it's one the picker may offer: not a private Field Note. */
const NOTE_PATH = /^(?:notes\/[^/\\]+\.md|dossiers\/([^/\\]+)\/field-notes\/[^/\\]+\.md)$/;

export const makeCitePicker = (options: CitePickerOptions): CitePicker => {
  const { store, researchFolder } = options;
  const now = options.now ?? (() => new Date());
  const reader = options.reader ?? noProviders;
  const today = () => now().toISOString().slice(0, 10);
  let named: string | undefined;
  const analyst = () => (named ??= analystNameOf(options.analyst));

  const stored = (dossierId: string, path: string, label: string) => options.health?.results(dossierId, path)?.byId.get(label);

  /** Analyst notes, and the Dossier's Field Notes (not private ones): paths from the research folder. */
  const notesOf = (dossierId: string): Array<string> => {
    const listed = (dir: string) => {
      const full = join(researchFolder, dir);
      if (!existsSync(full)) return [];
      return readdirSync(full, { withFileTypes: true })
        .filter((e) => e.isFile() && e.name.endsWith(".md"))
        .map((e) => `${dir}/${e.name}`)
        .sort();
    };
    return [...listed(`dossiers/${dossierId}/field-notes`), ...listed("notes")];
  };

  const noteTitle = (path: string, text: string) => stringField(readFrontMatter(text), "title") ?? describeNote(path, text).title;

  /** The figures a flagged citation fails on, and the file its fix goes to. */
  const fixingOf = async (dossierId: string, text: string, fixing: NonNullable<CiteCandidatesPayload["fixing"]>, path: string, checker: Checker) => {
    const fields = footnotes(text).get(fixing.citationId);
    if (fields === undefined) return undefined;
    const markers = markersIn(text, fixing.citationId);
    const opened = fixing.marker === undefined ? undefined : markers.find((m) => m.key === fixing.marker);
    const footnote = stored(dossierId, path, fixing.citationId);
    const source = (opened === undefined ? footnote : markerResult(footnote, opened.key))?.source;
    if (fields.has("calc") && source !== undefined) {
      // A calc mark: its fix goes to the calc file's footnote, whose inputs fail, checked now (a calc file has no stored health).
      const calcText = store.fileText(dossierId, source.path) ?? "";
      const cited = footnotes(calcText).get(source.citationId);
      const inputs = cited === undefined ? [] : inputsCiting(calcText, source.citationId);
      const fails = await Promise.all(inputs.map(async ({ figures }) => FLAGGED.has((await checker.checkSource(cited!, figures)).state)));
      const values = inputs.filter((_, i) => fails[i]).flatMap(({ figures }) => figures);
      return { figures: unique(values), file: source.path, label: source.citationId, key: cited === undefined ? undefined : sourceKey(cited) };
    }
    const flagged = markers.filter((m) => FLAGGED.has(markerResult(footnote, m.key)?.state ?? ""));
    const figures = (opened ? [opened] : flagged.length > 0 ? flagged : markers).flatMap((m) => m.figures);
    return { figures: unique(figures), file: path, label: fixing.citationId, key: sourceKey(fields) };
  };

  const candidates: CitePicker["candidates"] = async ({ dossierId, path, before, fixing }) => {
    const text = store.fileText(dossierId, path);
    if (text === undefined) return undefined;
    const checker = makeChecker({ reader, calcFile: (p) => store.fileText(dossierId, p), now });
    const fix = fixing === undefined ? undefined : await fixingOf(dossierId, text, fixing, path, checker);
    if (fixing !== undefined && fix === undefined) return undefined;
    const last = before === undefined ? undefined : numbersIn(before).at(-1);
    const figures = fix?.figures ?? (last === undefined ? [] : [last]);
    const files = store.files(dossierId);
    const notes = files.filter((p) => p.startsWith("notes/")).sort();
    const calcFiles = files.filter((p) => p.startsWith("calcs/")).sort();

    // Each recorded provider source once (its quote aside), a note's first; verified where any copy of it is.
    type Source = { path: string; citationId: string; fields: Map<string, string>; verified: boolean };
    const sources = new Map<string, Source>();
    const calcVerified = new Set<string>();
    for (const p of [...notes, ...calcFiles]) {
      for (const citation of parseCitations(store.fileText(dossierId, p) ?? "")) {
        const verified = stored(dossierId, p, citation.id)?.state === "verified";
        if (citation.kind === "calc" && verified) calcVerified.add(citation.fields["calc"] ?? "");
        if (citation.kind !== "provider") continue;
        const fields = unquotedMap(Object.entries(citation.fields));
        const key = sourceKey(fields);
        // The footnote being fixed, wherever it's recorded: picking it would change nothing.
        if (key === fix?.key || (p === fix?.file && citation.id === fix.label)) continue;
        const seen = sources.get(key);
        if (seen === undefined) sources.set(key, { path: p, citationId: citation.id, fields, verified });
        else if (verified) seen.verified = true;
      }
    }

    type Ranked = CiteCandidate & { readonly elsewhere: boolean };
    const checkable = (fields: Map<string, string>) => fields.get("provider") !== "web" && fields.has("doc") && !isDataset(fields);
    const ranked: Array<Ranked> = await Promise.all(
      [...sources.values()].map(async (s) => {
        const results = figures.length === 0 || !checkable(s.fields) ? [] : await Promise.all(figures.map((f) => checker.checkSource(s.fields, [f])));
        const contains = figures.filter((_, i) => results[i] !== undefined && (results[i].state === "verified" || results[i].found !== undefined));
        const atLocator = results.some((r) => r.state === "verified");
        const spot = atLocator ? undefined : results.find((r) => r.found !== undefined)?.found;
        const where = whereOf(s.fields);
        return {
          pick: { _tag: "Source" as const, path: s.path, citationId: s.citationId, ...(spot ? { spot } : {}) },
          group: "source" as const,
          title: titleOf(s.fields, s.citationId),
          detail: [where, `[^${s.citationId}] in ${fileName(s.path)}`].filter((part) => part !== "").join(" · "),
          contains,
          verified: s.verified,
          elsewhere: spot !== undefined,
        };
      }),
    );
    // A calc file's fix can't cite another calc (a cross-file input is Model work).
    if (!fix?.file.startsWith("calcs/")) {
      for (const p of calcFiles) {
        for (const [id, row] of calcRowsOf(store.fileText(dossierId, p) ?? "")) {
          const { value, unit } = rowValue(row);
          ranked.push({
            pick: { _tag: "Calc", path: p, id },
            group: "calc",
            title: row.cells[1] ?? id,
            detail: `${id} · ${[value, unit].filter((part) => part !== "").join(" ")} · ${fileName(p)}`,
            contains: figures.filter((f) => showsFigure(f, value)),
            verified: calcVerified.has(`${p}#${id}`),
            elsewhere: false,
          });
        }
      }
    }
    for (const p of notesOf(dossierId)) {
      const noteText = readFileSync(join(researchFolder, p), "utf8");
      // A note has no citation health of its own: it ranks by the figures it states.
      const contains = figures.filter((f) => showsFigure(f, noteText));
      ranked.push({ pick: { _tag: "Note", researchPath: p }, group: "note", title: noteTitle(p, noteText), detail: p, contains, verified: false, elsewhere: false });
    }

    const order = new Map(ranked.map((c, i) => [c, i]));
    ranked.sort(
      (a, b) =>
        b.contains.length - a.contains.length ||
        Number(a.elsewhere) - Number(b.elsewhere) ||
        Number(b.verified) - Number(a.verified) ||
        GROUPS.indexOf(a.group) - GROUPS.indexOf(b.group) ||
        order.get(a)! - order.get(b)!,
    );
    return {
      figures,
      candidates: ranked.map(({ elsewhere: _, ...c }) => c),
      ownStatement: { analyst: analyst(), asOf: today() },
    };
  };

  const source: CitePicker["source"] = (dossierId, pick, file) => {
    switch (pick._tag) {
      case "Source": {
        if (!/^(notes|calcs)\//.test(pick.path)) return undefined;
        const text = store.fileText(dossierId, pick.path);
        const block = text === undefined ? undefined : sourceBlocks(text).find((b) => b.label === pick.citationId);
        if (text === undefined || block === undefined || block.fields[0]?.key !== "provider") return undefined;
        const kept = unquoted(block.fields);
        const body = bodyOf(text, kept);
        const title = titleOf(new Map(kept.map((f) => [f.key, f.value])), pick.citationId);
        if (pick.spot === undefined) return { kind: "provider", body, title };
        const moved = relocate(`[^${pick.citationId}]: ${body}`, pick.spot);
        return { kind: "provider", body: moved.slice(`[^${pick.citationId}]: `.length), title };
      }
      case "Calc": {
        // A calc file's input from another calc file is Model work, not a fix.
        if (file.startsWith("calcs/") || !pick.path.startsWith("calcs/")) return undefined;
        const row = calcRowsOf(store.fileText(dossierId, pick.path) ?? "").get(pick.id);
        if (row === undefined) return undefined;
        return { kind: "calc", body: formatFields([["calc", `${pick.path}#${pick.id}`]]), title: row.cells[1] ?? pick.id };
      }
      case "Note": {
        const match = NOTE_PATH.exec(pick.researchPath);
        if (match === null || (match[1] !== undefined && match[1] !== dossierId)) return undefined;
        const full = join(researchFolder, pick.researchPath);
        if (!existsSync(full)) return undefined;
        const noteText = readFileSync(full, "utf8");
        const fm = readFrontMatter(noteText);
        const title = noteTitle(pick.researchPath, noteText);
        const updated = stringField(fm, "updated") ?? stringField(fm, "date");
        const fields: Array<[string, string]> = [["note", pick.researchPath], ["title", title], ...(updated ? [["updated", updated] as [string, string]] : []), ["origin", "as_filed"]];
        return { kind: "note", body: formatFields(fields), title };
      }
      case "OwnStatement":
        return { kind: "analyst", body: formatFields([["analyst", analyst()], ["as_of", today()]]), title: "your own statement" };
    }
  };

  const passage: CitePicker["passage"] = async (dossierId, { path, citationId, quote: selected, page }) => {
    const quote = quoteOfSelection(selected);
    if (quoteLength(quote) > QUOTE_LIMIT) return "tooLong";
    if (!/^(notes|calcs)\//.test(path)) return "notRecorded";
    const text = store.fileText(dossierId, path);
    const block = text === undefined ? undefined : sourceBlocks(text).find((b) => b.label === citationId);
    if (block === undefined || block.fields[0]?.key !== "provider") return "notRecorded";
    const fields = new Map(block.fields.map((f) => [f.key, f.value]));
    const provider = fields.get("provider")!;
    const doc = fields.get("doc");
    if (provider === "web" || doc === undefined || isDataset(fields)) return "notRecorded";
    if (quote === "") return "notInDocument";

    // Read where it was selected: its page, else the whole document.
    const read = await reader.read(provider, doc, page === undefined ? undefined : { page }, { urgent: true });
    if (!read.ok) return read.reason === "unreachable" ? "unreachable" : "notInDocument";
    const at = placeQuote(read.text, quote);
    if (at === undefined) return "notInDocument";
    const onPage = page ?? pagesOf(read.text).find((p) => p.page !== undefined && p.start <= at.from && at.from < p.start + p.text.length)?.page;
    const spot: FoundSpot = onPage !== undefined ? { page: onPage } : { charStart: at.from, charEnd: at.to };

    // The document's identity is the source's; where in it, the quote and its origin are the passage's.
    const kept = new Map([...fields].filter(([key]) => !LOCATION.has(key) && !QUOTES.has(key)));
    const origin = read.origin;
    if (origin !== undefined || kept.get("origin") === "translated") {
      for (const key of ["origin", "method", ...TRANSLATION]) kept.delete(key);
      kept.set("origin", origin?.kind ?? "as_filed");
      if (origin?.method !== undefined) kept.set("method", origin.method);
    }
    if (spot.page !== undefined) kept.set("page", String(spot.page));
    else {
      kept.set("char_start", String(spot.charStart));
      kept.set("char_end", String(spot.charEnd));
    }
    const order = KEY_ORDER["provider"]!;
    const rank = (key: string) => (key.startsWith("x_") ? order.length + 1 : order.includes(key) ? order.indexOf(key) : order.length);
    const written: Array<[string, string]> = [...kept].sort(([a], [b]) => rank(a) - rank(b));
    return { kind: "provider", body: formatFields([...written, ["x_quote", quote]]), title: titleOf(fields, citationId) };
  };

  return { candidates, source, passage };
};

const unique = <A>(values: ReadonlyArray<A>) => [...new Set(values)];

/** A provider source, its quote aside: the same key is the same source. */
const sourceKey = (fields: ReadonlyMap<string, string>) => JSON.stringify([...unquotedMap(fields)]);

// ---- Naming and writing a picked source --------------------------------------------

/** A kind's label prefix (FORMAT.md §4.1). */
export const PREFIX = { provider: "s", note: "n", analyst: "a" } as const;

/** The same source: the same fields, quotes aside; a calc row or a note by the row or note it names. */
export const sameSource = (a: ReadonlyArray<SourceField>, b: ReadonlyArray<SourceField>): boolean => {
  const [x, y] = [unquoted(a), unquoted(b)];
  if (x[0] === undefined || y[0] === undefined || x[0].key !== y[0].key) return false;
  if (x[0].key === "calc" || x[0].key === "note") return x[0].value === y[0].value;
  return sameFields(x, y);
};

/**
 * The label a picked source takes in a file (workspace#54 rule 13): an
 * identical source's already there; else the next number of its kind, `s`,
 * `n` or `a`; a calc row of the file's own calc file (`ownCalcs`) its row id,
 * of another calc file the next `cf<N>`.
 */
export const labelFor = (text: string, source: PickedSource, ownCalcs: ReadonlyArray<string>): PickedLabel => {
  const fields = sourceBlocks(`[^x]: ${source.body}`)[0]!.fields;
  // A quoted passage is the same only with the same quote; a pick carries none.
  const quoted = fields.some((f) => QUOTES.has(f.key));
  const same = sourceBlocks(text).find((b) => (quoted ? sameFields(b.fields, fields) : sameSource(b.fields, fields)));
  if (same !== undefined) return { label: same.label, reused: true };
  if (source.kind !== "calc") return { label: nextLabel(text, PREFIX[source.kind]), reused: false };
  const [path = "", id = ""] = (fields[0]?.value ?? "").split("#");
  const taken = sourceBlocks(text).some((b) => b.label === id) || text.includes(`[^${id}]`);
  return { label: ownCalcs.includes(path) && !taken ? id : nextLabel(text, "cf"), reused: false };
};

/** The calc files a note owns: those whose front matter `note:` names it (FORMAT.md §4.4). */
export const ownCalcsOf = (store: Store, dossierId: string, notePath: string): Array<string> =>
  store
    .files(dossierId)
    .filter((p) => p.startsWith("calcs/") && stringField(readFrontMatter(store.fileText(dossierId, p) ?? ""), "note") === notePath);

/** Puts a footnote definition in: after the last one, else at the end after a blank line. */
export const addDefinition = (text: string, label: string, body: string): TextChange => {
  const line = `[^${label}]: ${body}`;
  const eol = lineBreakOf(text);
  const last = sourceBlocks(text).at(-1);
  if (last !== undefined) return { from: last.to, to: last.to, insert: `${eol}${line}` };
  // Nothing the analyst wrote changes: the blank line before it is added only when it's missing.
  const breaks = (/(?:\r?\n)*$/.exec(text)?.[0] ?? "").split("\n").length - 1;
  const before = text.length === 0 || breaks >= 2 ? "" : breaks === 1 ? eol : `${eol}${eol}`;
  return { from: text.length, to: text.length, insert: `${before}${line}${eol}` };
};
