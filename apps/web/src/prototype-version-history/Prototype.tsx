/**
 * PROTOTYPE (throwaway, never merged): three ways to go back through a
 * note's changes, on the real note route, switchable with ?variant=A|B|C,
 * ← → or the black bar. The history is made up from the real note (see
 * history.ts); Restore adds a version in memory and writes nothing.
 *
 * A · History beside the note: a list of versions where the sources are.
 * B · Time slider: a scrubber above the note; drag back in time.
 * C · Compare: a separate full-screen place, like a document redline.
 */
import { useEffect, useMemo, useState, useSyncExternalStore, type ReactNode } from "react";
import type { NoteView } from "@capinaut/contracts";
import { Reading } from "../Note.tsx";
import {
  authorshipOf,
  dayOf,
  dayTime,
  isSourceLine,
  kindOf,
  lineHunks,
  plain,
  restore,
  select,
  step,
  timeOf,
  useHistory,
  wordDiff,
  type Hunk,
  type Version,
} from "./history.ts";

// ---- Variant switch (sticky: opening a citation rewrites the query) -------------

export const VARIANTS = [
  { key: "A", name: "History beside the note" },
  { key: "B", name: "Time slider" },
  { key: "C", name: "Compare, like a redline" },
] as const;
type VariantKey = (typeof VARIANTS)[number]["key"];
let sticky: VariantKey | undefined;
const subscribeUrl = (l: () => void) => {
  window.addEventListener("popstate", l);
  window.addEventListener("prototype-variant", l);
  return () => {
    window.removeEventListener("popstate", l);
    window.removeEventListener("prototype-variant", l);
  };
};
export const useVariant = (): VariantKey | undefined =>
  useSyncExternalStore(subscribeUrl, () => {
    const v = new URLSearchParams(window.location.search).get("variant");
    if (VARIANTS.some((x) => x.key === v)) sticky = v as VariantKey;
    return import.meta.env.DEV ? sticky : undefined;
  });
const setVariant = (key: VariantKey) => {
  sticky = key;
  const url = new URL(window.location.href);
  url.searchParams.set("variant", key);
  history.replaceState(null, "", url);
  window.dispatchEvent(new Event("prototype-variant"));
};

// "Deleted on disk" is simulated from the black bar.
let deleted = false;
const deletedListeners = new Set<() => void>();
const setDeleted = (value: boolean) => {
  deleted = value;
  for (const l of deletedListeners) l();
};
const useDeleted = () => useSyncExternalStore((l) => (deletedListeners.add(l), () => deletedListeners.delete(l)), () => deleted);

const typing = (e: KeyboardEvent) => e.target instanceof HTMLElement && (/^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName) || e.target.isContentEditable);

// ---- The note at a version -----------------------------------------------------

interface HastNode {
  type: string;
  tagName?: string;
  properties?: Record<string, unknown>;
  children?: Array<HastNode>;
  value?: string;
  position?: { start: { offset?: number }; end: { offset?: number } };
}

const el = (tagName: string, className: string, text: string): HastNode => ({
  type: "element",
  tagName,
  properties: { className: [className] },
  children: [{ type: "text", value: text }],
});

/** A rehype plugin: tints the blocks a version changed, says what they were, and shows what it removed. */
const changeMarks = (hunks: ReadonlyArray<Hunk>, bodyStart: number) => () => (tree: HastNode) => {
  const body = hunks.filter((h) => h.added.some((l) => !isSourceLine(l)) || h.removed.some((l) => !isSourceLine(l)));
  const placed = new Set<Hunk>();
  const mark = (node: HastNode) => {
    const from = node.position?.start.offset;
    const to = node.position?.end.offset;
    if (from === undefined || to === undefined) return node;
    const hit = body.find((h) => h.added.length > 0 && h.from < bodyStart + to && h.to > bodyStart + from);
    if (hit === undefined) return node;
    placed.add(hit);
    const removed = hit.removed.filter((l) => !isSourceLine(l)).map(plain).filter(Boolean);
    node.properties = { ...node.properties, className: [...((node.properties?.["className"] as Array<string>) ?? []), removed.length > 0 ? "vh-changed" : "vh-added"] };
    if (removed.length > 0) node.children = [...(node.children ?? []), el("span", "vh-was", `Was: ${removed.join(" ")}`)];
    return node;
  };
  const out: Array<HastNode> = [];
  for (const node of tree.children ?? []) {
    const start = node.position?.start.offset;
    // Pure removals show where they were.
    for (const h of body) {
      if (h.added.length === 0 && !placed.has(h) && start !== undefined && bodyStart + start >= h.from) {
        placed.add(h);
        out.push(el("div", "vh-removed", `Removed: ${h.removed.map(plain).filter(Boolean).join(" ")}`));
      }
    }
    if (node.type !== "element") out.push(node);
    else if (node.tagName === "ul" || node.tagName === "ol") {
      node.children = (node.children ?? []).map((item) => (item.type === "element" && item.tagName === "li" ? mark(item) : item));
      out.push(node);
    } else if (node.tagName === "section") out.push(node);
    else out.push(mark(node));
  }
  tree.children = out;
};

function WordDiff({ older, newer }: { older: string; newer: string }) {
  return (
    <>
      {wordDiff(older, newer).map(([op, w], k) =>
        op === "=" ? <span key={k}>{w}</span> : op === "-" ? <del key={k} className="vh-del">{w}</del> : <ins key={k} className="vh-ins">{w}</ins>,
      )}
    </>
  );
}

/** Footnote changes: the reading view hides the source blocks, so they're listed above the note. */
function SourcesChanged({ hunks }: { hunks: ReadonlyArray<Hunk> }) {
  const rows = hunks.flatMap((h) => {
    const removed = h.removed.filter(isSourceLine);
    const added = h.added.filter(isSourceLine);
    return added.map((line, i) => ({ older: removed[i] ?? "", newer: line }));
  });
  if (rows.length === 0) return null;
  return (
    <div className="mb-5 rounded border border-line bg-panel px-3 py-2 text-[12px]">
      <p className="mb-1 font-semibold">Sources changed in this version</p>
      {rows.map((r, k) => (
        <p key={k} className="font-mono text-[11px] break-all text-muted">
          <WordDiff older={r.older.replace(/<!--.*?-->/g, "")} newer={r.newer.replace(/<!--.*?-->/g, "")} />
        </p>
      ))}
    </div>
  );
}

function Who({ v, strong = true }: { v: Version; strong?: boolean }) {
  return (
    <>
      <span className={`${strong ? "font-semibold" : ""} ${v.author._tag === "Analyst" ? "text-analyst" : ""}`}>{v.who}</span> {v.what}
    </>
  );
}

/** The writer's line: dotted for an agent, solid purple for you, dashed for a change on disk (as the margin marks). */
function Stroke({ v }: { v: Version }) {
  return <span aria-hidden className={`vh-stroke vh-stroke-${kindOf(v.author)}`} />;
}

function Restore({ v, onDone }: { v: Version; onDone?: () => void }) {
  const [asking, setAsking] = useState(false);
  if (!asking)
    return (
      <button type="button" className="vh-button" onClick={() => setAsking(true)}>
        Restore this version
      </button>
    );
  return (
    <span className="flex w-full flex-wrap items-center gap-2 border-t border-line pt-2">
      <span className="min-w-0 flex-1">Put this text back as a new version? Today’s text stays in the history.</span>
      <button type="button" className="vh-button vh-primary" onClick={() => (restore(v.n), onDone?.())}>
        Restore
      </button>
      <button type="button" className="vh-button" onClick={() => setAsking(false)}>
        Cancel
      </button>
    </span>
  );
}

function PastBar({ v, latest }: { v: Version; latest: Version }) {
  return (
    <div className="sticky top-0 z-20 -mx-4 mb-5 flex flex-wrap items-center gap-x-3 gap-y-2 rounded border border-to-check/40 bg-bg px-4 py-2 text-[12.5px] shadow-sm">
      <span className="min-w-0 flex-1">
        This is the note as it was on <b>{dayTime(v.at)}</b>, after <Who v={v} strong={false} />. What changed then is highlighted.
      </span>
      <Restore v={v} />
      <button type="button" className="vh-button" onClick={() => select(latest.n)}>
        Back to now <kbd className="vh-kbd">Esc</kbd>
      </button>
    </div>
  );
}

// ---- A · History beside the note ----------------------------------------------

function HistoryList({ versions, shown }: { versions: ReadonlyArray<Version>; shown: number }) {
  const days = new Map<string, Array<Version>>();
  for (const v of [...versions].reverse()) days.set(dayOf(v.at), [...(days.get(dayOf(v.at)) ?? []), v]);
  return (
    <aside className="hidden w-80 shrink-0 overflow-auto border-l border-line px-5 py-8 lg:block" aria-label="History">
      <h2 className="text-[13px] font-semibold">History of this note</h2>
      <p className="mb-4 text-[11.5px] text-muted">Every change is kept. Click one to see the note as it was then.</p>
      {[...days].map(([day, list]) => (
        <div key={day} className="mb-4">
          <p className="mb-1 text-[11px] uppercase tracking-wide text-muted">{day}</p>
          <ol>
            {list.map((v) => (
              <li key={v.n}>
                <button
                  type="button"
                  onClick={() => select(v.n)}
                  className={`flex w-full gap-2.5 rounded px-2 py-1.5 text-left text-[12.5px] leading-snug hover:bg-panel ${v.n === shown ? "bg-selected" : ""}`}
                >
                  <Stroke v={v} />
                  <span className="min-w-0 flex-1">
                    <Who v={v} />
                    <span className="block text-[11.5px] text-muted">
                      {timeOf(v.at)}
                      {v.device && ` · ${v.device}`}
                      {v.n === versions.length - 1 && " · now"}
                    </span>
                  </span>
                </button>
              </li>
            ))}
          </ol>
        </div>
      ))}
      <p className="text-[11.5px] text-muted">
        <kbd className="vh-kbd">[</kbd> <kbd className="vh-kbd">]</kbd> older and newer · click a margin mark to see the change that wrote it
      </p>
    </aside>
  );
}

// ---- B · Time slider -----------------------------------------------------------

function Slider({ versions, shown }: { versions: ReadonlyArray<Version>; shown: number }) {
  const v = versions[shown]!;
  const last = versions.length - 1;
  return (
    <div className="sticky top-0 z-20 -mx-4 mb-6 rounded border border-line bg-bg px-4 pt-2.5 pb-2 shadow-sm">
      <div className="flex flex-wrap items-baseline gap-x-3 text-[12.5px]">
        <span className="font-semibold">{shown === last ? "Now" : dayTime(v.at)}</span>
        <span className="min-w-0 flex-1 text-muted">
          <Who v={v} strong={false} />
        </span>
        {shown !== last && (
          <span className="flex items-center gap-2">
            <Restore v={v} />
            <button type="button" className="vh-button" onClick={() => select(last)}>
              Now <kbd className="vh-kbd">Esc</kbd>
            </button>
          </span>
        )}
      </div>
      <div className="relative mt-3 mb-1 h-6">
        <div className="absolute top-1/2 right-2 left-2 h-px bg-line" />
        {versions.map((x) => (
          <button
            key={x.n}
            type="button"
            title={`${dayTime(x.at)} · ${x.who} ${x.what}`}
            onClick={() => select(x.n)}
            className={`vh-dot vh-dot-${kindOf(x.author)} ${x.n === shown ? "vh-dot-on" : ""}`}
            style={{ left: `calc(8px + (100% - 16px) * ${last === 0 ? 1 : x.n / last})` }}
          />
        ))}
        <input
          type="range"
          min={0}
          max={last}
          value={shown}
          onChange={(e) => select(Number(e.target.value))}
          aria-label="Move through the note's versions"
          className="absolute inset-0 w-full cursor-pointer opacity-0"
        />
      </div>
      <div className="flex justify-between text-[11px] text-muted">
        <span>{dayTime(versions[0]!.at)}</span>
        <span>
          drag, or <kbd className="vh-kbd">[</kbd> <kbd className="vh-kbd">]</kbd>
        </span>
        <span>Now</span>
      </div>
    </div>
  );
}

// ---- C · Compare ---------------------------------------------------------------

function RedlineLine({ text, older }: { text: string; older?: string }) {
  const heading = /^#+\s/.test(text);
  const content = older === undefined ? plain(text) : <WordDiff older={plain(older)} newer={plain(text)} />;
  return <p className={`${heading ? "mt-4 font-semibold" : ""} ${/^\s*[-*]|\d+\./.test(text) ? "pl-4" : ""}`}>{content}</p>;
}

function Compare({ versions, shown, onClose }: { versions: ReadonlyArray<Version>; shown: number; onClose: () => void }) {
  const [to, setTo] = useState(shown === 0 ? 1 : shown);
  const [from, setFrom] = useState(Math.max(0, (shown === 0 ? 1 : shown) - 1));
  const [whole, setWhole] = useState(false);
  useEffect(() => {
    const last = versions.length - 1;
    setTo(Math.min(to, last));
  }, [versions.length]); // eslint-disable-line react-hooks/exhaustive-deps
  const rows = useMemo(() => {
    const a = versions[from]!.text.split("\n");
    const b = versions[to]!.text.split("\n");
    // Pair each run of removed lines with the added lines after it, so a changed line shows as one redline.
    const ops = wordlessDiff(a, b);
    return ops;
  }, [versions, from, to]);
  const pick = (n: number) => {
    setTo(n);
    setFrom(Math.max(0, n - 1));
  };
  const changed = rows.filter((r) => r.kind !== "=").length;
  return (
    <div className="fixed inset-0 z-40 flex bg-bg">
      <aside className="w-80 shrink-0 overflow-auto border-r border-line px-4 py-6">
        <button type="button" className="vh-button mb-4" onClick={onClose}>
          ← Back to the note <kbd className="vh-kbd">Esc</kbd>
        </button>
        <h2 className="text-[13px] font-semibold">Versions</h2>
        <table className="mt-2 w-full text-[12px]">
          <tbody>
            {[...versions].reverse().map((v) => (
              <tr key={v.n} onClick={() => pick(v.n)} className={`cursor-pointer align-top hover:bg-panel ${v.n === to ? "bg-selected" : ""}`}>
                <td className="py-1.5 pr-2 whitespace-nowrap text-muted">
                  {dayTime(v.at)}
                </td>
                <td className="py-1.5">
                  <Who v={v} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </aside>
      <main className="min-w-0 flex-1 overflow-auto">
        <div className="sticky top-0 z-10 flex flex-wrap items-center gap-2 border-b border-line bg-bg px-8 py-3 text-[12.5px]">
          <span>Compare</span>
          <select className="vh-select" value={from} onChange={(e) => setFrom(Number(e.target.value))}>
            {versions.map((v) => (
              <option key={v.n} value={v.n} disabled={v.n >= to}>
                {dayTime(v.at)} · {v.who}
              </option>
            ))}
          </select>
          <span>with</span>
          <select className="vh-select" value={to} onChange={(e) => setTo(Number(e.target.value))}>
            {versions.map((v) => (
              <option key={v.n} value={v.n} disabled={v.n <= from}>
                {dayTime(v.at)} · {v.who}
              </option>
            ))}
          </select>
          <span className="text-muted">{changed === 0 ? "no differences" : `${changed} lines differ`}</span>
          <label className="ml-2 flex items-center gap-1.5 text-muted">
            <input type="checkbox" checked={whole} onChange={(e) => setWhole(e.target.checked)} /> Whole note
          </label>
          <span className="flex-1" />
          {to !== versions.length - 1 && <Restore v={versions[to]!} onDone={onClose} />}
        </div>
        <article className="mx-auto max-w-[44rem] px-8 py-6 font-read text-[15px] leading-relaxed">
          <Redline rows={rows} whole={whole} />
        </article>
      </main>
    </div>
  );
}

type Row = { kind: "=" | "+" | "-" | "~"; text: string; older?: string };

const wordlessDiff = (a: ReadonlyArray<string>, b: ReadonlyArray<string>): Array<Row> => {
  const hunks = lineHunks(a.join("\n"), b.join("\n"));
  const rows: Array<Row> = [];
  let line = 0;
  for (const h of hunks) {
    while (line < h.line) rows.push({ kind: "=", text: b[line++]! });
    const n = Math.max(h.added.length, h.removed.length);
    for (let i = 0; i < n; i++) {
      const added = h.added[i];
      const removed = h.removed[i];
      if (added !== undefined && removed !== undefined) rows.push({ kind: "~", text: added, older: removed });
      else if (added !== undefined) rows.push({ kind: "+", text: added });
      else rows.push({ kind: "-", text: removed! });
    }
    line += h.added.length;
  }
  while (line < b.length) rows.push({ kind: "=", text: b[line++]! });
  return rows;
};

function Redline({ rows, whole }: { rows: ReadonlyArray<Row>; whole: boolean }) {
  const near = (i: number) => rows.slice(Math.max(0, i - 2), i + 3).some((r) => r.kind !== "=");
  const out: Array<ReactNode> = [];
  let skipped = 0;
  const flush = (k: number) => {
    if (skipped > 0) out.push(<p key={`skip-${k}`} className="my-2 text-center font-ui text-[11.5px] text-muted">⋯ {skipped} unchanged lines ⋯</p>);
    skipped = 0;
  };
  rows.forEach((r, i) => {
    if (r.text.trim() === "" && r.kind === "=") return;
    if (!whole && r.kind === "=" && !near(i)) {
      skipped++;
      return;
    }
    flush(i);
    const source = isSourceLine(r.text);
    const body =
      r.kind === "~" ? (
        source ? <WordDiff older={r.older!.replace(/<!--.*?-->/g, "")} newer={r.text.replace(/<!--.*?-->/g, "")} /> : <RedlineLine text={r.text} older={r.older} />
      ) : r.kind === "+" ? (
        <ins className="vh-ins">{source ? r.text : <RedlineLine text={r.text} />}</ins>
      ) : r.kind === "-" ? (
        <del className="vh-del">{source ? r.text : <RedlineLine text={r.text} />}</del>
      ) : source ? (
        r.text
      ) : (
        <RedlineLine text={r.text} />
      );
    out.push(
      <div key={i} className={`${source ? "font-mono text-[11px] break-all text-muted" : ""} ${r.kind !== "=" ? "vh-row-changed" : ""}`}>
        {body}
      </div>,
    );
  });
  flush(rows.length);
  return <>{out}</>;
}

function CompareEntry({ versions, onOpen }: { versions: ReadonlyArray<Version>; onOpen: () => void }) {
  const last = versions[versions.length - 1]!;
  return (
    <p className="-mt-3 mb-5 text-[12.5px] text-muted">
      Changed {versions.length - 1} times since it was written, last by <Who v={last} strong={false} /> ·{" "}
      <button type="button" className="text-fg underline decoration-line underline-offset-2" onClick={onOpen}>
        Compare versions
      </button>{" "}
      <kbd className="vh-kbd">H</kbd>
    </p>
  );
}

// ---- The route -----------------------------------------------------------------

function DeletedBanner({ onRestore }: { onRestore: () => void }) {
  return (
    <div className="mb-5 flex flex-wrap items-center gap-3 rounded border border-broken/50 bg-bg px-3 py-2 text-[12.5px]">
      <span className="min-w-0 flex-1">
        <b>This note was deleted on disk</b>, outside Capinaut, at {timeOf(new Date().toISOString())}. Its last text is below and stays in its history. Editing is paused.
      </span>
      <button type="button" className="vh-button vh-primary" onClick={onRestore}>
        Restore the file
      </button>
    </div>
  );
}

export function HistoryNote({ note, variant }: { note: NoteView; variant: VariantKey }) {
  const { versions, selected } = useHistory(note);
  const isDeleted = useDeleted();
  const last = versions.length - 1;
  const shown = selected < 0 ? last : selected;
  const v = versions[shown]!;
  const [comparing, setComparing] = useState(false);
  const hunks = useMemo(() => (shown > 0 && (shown !== last || variant === "B") ? lineHunks(versions[shown - 1]!.text, v.text) : []), [versions, shown, last, v, variant]);
  const showChanges = shown !== last;
  const view = useMemo<NoteView>(() => ({ ...note, text: v.text, authorship: authorshipOf(versions, shown) }), [note, v, versions, shown]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (typing(e) || e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.key === "[") step(-1);
      else if (e.key === "]") step(1);
      else if (e.key === "Escape" && comparing) setComparing(false);
      else if (e.key === "Escape" && selected >= 0) select(last);
      else if (e.key.toLowerCase() === "h" && variant === "C") setComparing(true);
      else return;
      e.preventDefault();
      e.stopImmediatePropagation();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [comparing, selected, last, variant]);

  const top = (
    <>
      {isDeleted && <DeletedBanner onRestore={() => setDeleted(false)} />}
      {variant === "B" && <Slider versions={versions} shown={shown} />}
      {variant === "A" && showChanges && <PastBar v={v} latest={versions[last]!} />}
      {variant === "C" && <CompareEntry versions={versions} onOpen={() => setComparing(true)} />}
      {showChanges && variant !== "C" && <SourcesChanged hunks={hunks} />}
    </>
  );
  return (
    <>
      <Reading
        note={view}
        proto={{
          top,
          aside: variant === "A" ? <HistoryList versions={versions} shown={shown} /> : undefined,
          rehype: showChanges && variant !== "C" ? [changeMarks(hunks, note.bodyStart)] : [],
          onMarkClick:
            variant === "C"
              ? undefined
              : (at) => {
                  const found = [...versions].reverse().find((x) => x.at === at);
                  if (found) select(found.n);
                },
        }}
      />
      {variant === "C" && comparing && <Compare versions={versions} shown={shown} onClose={() => (setComparing(false), select(last))} />}
    </>
  );
}

export function PrototypeChrome() {
  const variant = useVariant();
  const isDeleted = useDeleted();
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (typing(e) || !variant || (e.key !== "ArrowLeft" && e.key !== "ArrowRight")) return;
      const i = VARIANTS.findIndex((v) => v.key === variant);
      setVariant(VARIANTS[(i + (e.key === "ArrowRight" ? 1 : VARIANTS.length - 1)) % VARIANTS.length]!.key);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [variant]);
  if (!import.meta.env.DEV || !variant) return null;
  const i = VARIANTS.findIndex((v) => v.key === variant);
  const go = (d: number) => setVariant(VARIANTS[(i + d + VARIANTS.length) % VARIANTS.length]!.key);
  return (
    <div className="fixed bottom-4 left-1/2 z-[60] flex -translate-x-1/2 items-center gap-3 rounded-full bg-black px-4 py-1.5 text-[12.5px] text-white shadow-xl">
      <button type="button" onClick={() => go(-1)} aria-label="Previous variant">
        ←
      </button>
      <span>
        PROTOTYPE · {variant} ({VARIANTS[i]!.name})
      </span>
      <button type="button" onClick={() => go(1)} aria-label="Next variant">
        →
      </button>
      <span className="text-white/40">|</span>
      <button type="button" className="text-white/80 underline decoration-white/30" onClick={() => setDeleted(!isDeleted)}>
        {isDeleted ? "Undo: deleted on disk" : "Simulate: deleted on disk"}
      </button>
    </div>
  );
}
