import { type ReactNode, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { defaultKeymap, history, historyKeymap } from "@codemirror/commands";
import { markdown, markdownKeymap, markdownLanguage } from "@codemirror/lang-markdown";
import { HighlightStyle, syntaxHighlighting, syntaxTree } from "@codemirror/language";
import { Annotation, Compartment, EditorSelection, EditorState, type Range, StateEffect, StateField, Transaction } from "@codemirror/state";
import { Decoration, type DecorationSet, drawSelection, EditorView, gutter, GutterMarker, keymap, ViewPlugin, type ViewUpdate, WidgetType } from "@codemirror/view";
import { tags } from "@lezer/highlight";
import { applyChanges, diffChanges, editorRanges, editorText, hostChanges, makeNoteSync, marginMark, type NoteSaveState, type NoteSync } from "@capinaut/client-runtime";
import type { AuthorshipRange, Citation, NoteView } from "@capinaut/contracts";
import { Kbd } from "./components/Kbd.tsx";
import { useConnection } from "./connection.tsx";
import { isMac } from "./keys.ts";

/** CodeMirror 6 live-preview editor over the note's body (front matter stays hidden and read-only). */
export function NoteEditor({ note, onDone }: { note: NoteView; onDone: () => void }) {
  const connection = useConnection();
  const connected = useSyncExternalStore(connection.subscribe, connection.getSnapshot).status === "connected";
  const parent = useRef<HTMLDivElement>(null);
  const editor = useRef<{ view: EditorView; sync: NoteSync; host: { text: string; bodyStart: number } } | undefined>(undefined);
  const [saveState, setSaveState] = useState<NoteSaveState>({ _tag: "Saved" });
  const [opened, setOpened] = useState(0);
  const done = useRef(onDone), latest = useRef(note);
  done.current = onDone;
  latest.current = note;

  useEffect(() => {
    if (!parent.current) return;
    const note = latest.current;
    setSaveState({ _tag: "Saved" });
    const host = { text: note.text, bodyStart: bodyStartOf(note.text) };
    const view = new EditorView({
      parent: parent.current,
      state: EditorState.create({
        doc: editorText(note.text.slice(host.bodyStart)),
        extensions: [
          history(), drawSelection(), EditorView.lineWrapping, editable.of(editableWhen(true)),
          EditorState.changeFilter.of((tr) => !tr.startState.readOnly),
          keymap.of([
            { key: "Escape", run: () => (done.current(), true) },
            ...TOOLS.flatMap((t) => (t.key ? [{ key: t.key, run: t.cmd }] : [])),
            ...markdownKeymap, ...defaultKeymap, ...historyKeymap,
          ]),
          markdown({ base: markdownLanguage }), syntaxHighlighting(markdownStyle),
          citationField.init(() => citationMap(note.citations)),
          authorshipField.init(() => bodyAuthorship(note.text, host.bodyStart, note.authorship)),
          livePreview, EditorView.atomicRanges.of((v) => v.plugin(livePreview)?.atomic ?? Decoration.none), authorshipGutter,
          EditorView.updateListener.of((u) => {
            if (!u.docChanged || u.transactions.some((tr) => tr.annotation(remoteEdit))) return;
            const typed: Array<{ from: number; to: number; insert: string }> = [];
            u.changes.iterChanges((from, to, _a, _b, ins) => typed.push({ from, to, insert: ins.toString() }));
            const front = host.text.slice(0, host.bodyStart), body = host.text.slice(host.bodyStart), crlf = host.text.includes("\r\n");
            const nextBody = applyChanges(body, hostChanges(body, typed, crlf));
            const sep = front && !front.endsWith("\n") && nextBody && !/^[\r\n]/.test(nextBody) ? (crlf ? "\r\n" : "\n") : "";
            host.bodyStart += sep.length;
            sync.edited((host.text = front + sep + nextBody));
          }),
        ],
      }),
    });
    const sync = makeNoteSync({
      start: { text: note.text, version: note.version, revision: note.revision },
      send: ({ requestId, base, changes }) => connection.editNote({ requestId, dossierId: note.dossierId, path: note.path, base, changes }),
      onRemote: (changes) => {
        const prev = host.text, prevStart = host.bodyStart;
        host.text = applyChanges(prev, changes);
        host.bodyStart = bodyStartOf(host.text);
        const bodyChanges = prevStart === host.bodyStart && !prev.includes("\r") && !host.text.includes("\r") && changes.every((c) => c.from >= prevStart)
          ? changes.map((c) => ({ from: c.from - prevStart, to: c.to - prevStart, insert: c.insert }))
          : diffChanges(editorText(prev.slice(prevStart)), editorText(host.text.slice(host.bodyStart)));
        if (bodyChanges.length) view.dispatch({ changes: bodyChanges, annotations: [remoteEdit.of(true), Transaction.addToHistory.of(false)], filter: false });
        if (host.text === latest.current.text) view.dispatch({ effects: setAuthorship.of(bodyAuthorship(latest.current.text, host.bodyStart, latest.current.authorship)) });
      },
      onSaveState: setSaveState,
    });
    editor.current = { view, sync, host };
    view.focus();
    return () => { sync.close(); view.destroy(); editor.current = undefined; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [note.dossierId, note.path, opened]);

  useEffect(() => {
    const cur = editor.current;
    if (!cur) return;
    cur.sync.received({ text: note.text, version: note.version, revision: note.revision });
    const effects: Array<StateEffect<unknown>> = [setCitations.of(citationMap(note.citations))];
    if (cur.host.text === note.text) effects.push(setAuthorship.of(bodyAuthorship(note.text, cur.host.bodyStart, note.authorship)));
    cur.view.dispatch({ effects });
  }, [note]);

  useEffect(() => { editor.current?.view.dispatch({ effects: editable.reconfigure(editableWhen(connected)) }); }, [connected, opened]);

  const mod = isMac ? "⌘" : "Ctrl ";
  return (
    <div className="h-full overflow-auto">
      <div className="sticky top-0 z-10 border-b border-line bg-bg/95 backdrop-blur">
        <div className="mx-auto flex max-w-[44rem] flex-wrap items-center gap-1 px-6 py-2">
          {TOOLS.map((t) => (
            <span key={t.label} className="contents">
              {t.sep && <span className="mx-1 h-5 w-px bg-line" />}
              <button type="button" title={t.hint ? `${t.label} (${mod}${t.hint})` : t.label} aria-label={t.label} onMouseDown={(e) => e.preventDefault()} onClick={() => { const v = editor.current?.view; if (v && connected) { t.cmd(v); v.focus(); } }} className="h-7 rounded px-2 text-[12.5px] text-fg hover:bg-selected">{t.text}</button>
            </span>
          ))}
          <span className="ml-auto flex items-center gap-3 text-[12px] text-muted">
            {saveState._tag === "Refused" ? (
              <span className="flex items-center gap-2 text-broken">
                Not saved: the Host refused the edit ({saveState.reason})
                <button type="button" onClick={() => setOpened((n) => n + 1)} className="underline hover:text-fg">Reload the note</button>
              </span>
            ) : !connected ? <span className="text-to-check">Editing paused until the Host is back</span> : <span>{saveState._tag === "Saving" ? "Saving…" : "Saved"}</span>}
            <button type="button" onClick={onDone} className="flex h-6 items-center gap-2 rounded border border-line bg-panel px-2 text-fg hover:bg-selected">Done <Kbd>Esc</Kbd></button>
          </span>
        </div>
      </div>
      <article className="mx-auto max-w-[44rem] px-6 pt-6 pb-24">
        <p className="mb-4 pl-[30px] text-[12.5px] text-muted">Editing · your changes are marked as yours, and the citations are checked again.</p>
        <div ref={parent} className="note-editor" />
      </article>
    </div>
  );
}

// ---- Editor extensions -------------------------------------------------------

const remoteEdit = Annotation.define<boolean>(), editable = new Compartment();
const editableWhen = (on: boolean) => [EditorView.editable.of(on), EditorState.readOnly.of(!on)];
const hasEffect = <T,>(u: ViewUpdate, eff: ReturnType<typeof StateEffect.define<T>>) => u.transactions.some((tr) => tr.effects.some((e) => e.is(eff)));
const bodyStartOf = (s: string) => { const bom = s.startsWith("\uFEFF") ? 1 : 0; return (/^---\r?\n[\s\S]*?\r?\n---(?:\r?\n|$)/.exec(s.slice(bom))?.[0].length ?? -bom) + bom; };
const bodyAuthorship = (text: string, bodyStart: number, ranges: ReadonlyArray<AuthorshipRange>) =>
  editorRanges(text.slice(bodyStart), ranges.flatMap((r) => (r.to > bodyStart ? [{ ...r, from: Math.max(0, r.from - bodyStart), to: r.to - bodyStart }] : [])));

const markdownStyle = HighlightStyle.define([
  { tag: [tags.strong, tags.heading], fontWeight: "600" },
  { tag: tags.emphasis, fontStyle: "italic" },
  { tag: tags.strikethrough, textDecoration: "line-through" },
  { tag: tags.link, color: "var(--cp-accent)" },
  { tag: [tags.url, tags.quote, tags.processingInstruction, tags.meta, tags.contentSeparator], color: "var(--cp-muted)" },
  { tag: tags.monospace, fontFamily: "var(--cp-font-mono)", fontSize: "0.82em" },
]);

const citationMap = (cs: ReadonlyArray<Citation>) => new Map(cs.map((c) => [c.id.toLowerCase(), c]));
const setCitations = StateEffect.define<ReadonlyMap<string, Citation>>();
const citationField = StateField.define<ReadonlyMap<string, Citation>>({ create: () => new Map(), update: (v, tr) => tr.effects.find((e) => e.is(setCitations))?.value ?? v });
const citationState = (c?: Citation) => c?.health?.state ?? (c?.kind === "note" || c?.kind === "analyst" ? "analyst" : c ? "none" : "broken");

class CitationWidget extends WidgetType {
  readonly label: string;
  readonly c: Citation | undefined;
  constructor(label: string, c: Citation | undefined) { super(); this.label = label; this.c = c; }
  override eq(o: CitationWidget) { return o.label === this.label && o.c?.number === this.c?.number && citationState(o.c) === citationState(this.c) && o.c?.text === this.c?.text; }
  toDOM() {
    const el = Object.assign(document.createElement("span"), { className: "citation-mark cm-citation", textContent: this.c?.number ? String(this.c.number) : this.label, title: this.c?.text ?? "No source block for this mark yet" });
    el.dataset["state"] = citationState(this.c);
    return el;
  }
  override ignoreEvent() { return false; }
}

const reference = /\[\^([A-Za-z0-9][A-Za-z0-9_-]*)\](?!:)/g, definition = /^\[\^[A-Za-z0-9][A-Za-z0-9_-]*\]:/;
const HIDDEN = new Set(["HeaderMark", "EmphasisMark", "CodeMark", "StrikethroughMark"]), LINK_HIDDEN = new Set(["LinkMark", "URL", "LinkTitle"]);
const activeLines = (state: EditorState) => {
  const nums = new Set<number>();
  for (const r of state.selection.ranges) for (let n = state.doc.lineAt(r.from).number; n <= state.doc.lineAt(r.to).number; n++) nums.add(n);
  return nums;
};

const livePreview = ViewPlugin.fromClass(
  class {
    decorations: DecorationSet;
    atomic: DecorationSet;
    constructor(view: EditorView) { ({ decorations: this.decorations, atomic: this.atomic } = this.build(view)); }
    update(u: ViewUpdate) { if (u.docChanged || u.selectionSet || u.viewportChanged || hasEffect(u, setCitations) || syntaxTree(u.startState) !== syntaxTree(u.state)) ({ decorations: this.decorations, atomic: this.atomic } = this.build(u.view)); }
    build(view: EditorView) {
      const { state } = view, active = activeLines(state), citations = state.field(citationField), isActive = (pos: number) => active.has(state.doc.lineAt(pos).number);
      const decos: Array<Range<Decoration>> = [], atomic: Array<Range<Decoration>> = [];
      const markLines = (from: number, to: number, cls: string) => { for (let p = from; p <= to; ) { const l = state.doc.lineAt(p); decos.push(Decoration.line({ class: cls }).range(l.from)); p = l.to + 1; } };
      for (const { from, to } of view.visibleRanges) {
        syntaxTree(state).iterate({
          from, to,
          enter: (node) => {
            const name = node.name;
            if (/^ATXHeading[1-6]$/.test(name)) markLines(node.from, node.from, `cm-md-h${Math.min(Number(name.slice(-1)), 3)}`);
            else if (name === "Blockquote") markLines(node.from, node.to, "cm-md-quote");
            else if (name === "Table" || name === "FencedCode") { markLines(node.from, node.to, "cm-md-source"); return false; }
            else if (HIDDEN.has(name) && !isActive(node.from)) { const end = name === "HeaderMark" && state.doc.sliceString(node.to, node.to + 1) === " " ? node.to + 1 : node.to; if (end > node.from) decos.push(Decoration.replace({}).range(node.from, end)); }
            else if (LINK_HIDDEN.has(name) && node.node.parent?.name === "Link" && !isActive(node.node.parent.from)) decos.push(Decoration.replace({}).range(node.from, node.to));
            return undefined;
          },
        });
        for (let p = from; p <= to; ) {
          const line = state.doc.lineAt(p);
          if (definition.test(line.text)) decos.push(Decoration.line({ class: "cm-md-footnote" }).range(line.from));
          else for (const m of line.text.matchAll(reference)) { const s = line.from + m.index, d = Decoration.replace({ widget: new CitationWidget(m[1]!, citations.get(m[1]!.toLowerCase())) }).range(s, s + m[0].length); decos.push(d); atomic.push(d); }
          p = line.to + 1;
        }
      }
      return { decorations: Decoration.set(decos, true), atomic: Decoration.set(atomic, true) };
    }
  },
  { decorations: (p) => p.decorations },
);

const setAuthorship = StateEffect.define<ReadonlyArray<AuthorshipRange>>();
const authorshipField = StateField.define<ReadonlyArray<AuthorshipRange>>({
  create: () => [],
  update: (ranges, tr) => {
    const fresh = tr.effects.find((e) => e.is(setAuthorship));
    if (fresh) return fresh.value;
    if (!tr.docChanged) return ranges;
    const mapped = ranges.map((r) => ({ ...r, from: tr.changes.mapPos(r.from, 1), to: tr.changes.mapPos(r.to, -1) })).filter((r) => r.from < r.to);
    if (!tr.annotation(remoteEdit)) { const at = new Date().toISOString(); tr.changes.iterChangedRanges((_a, _b, fromB, toB) => { if (toB > fromB) mapped.push({ from: fromB, to: toB, author: { _tag: "Analyst" }, at }); }); }
    return mapped;
  },
});

class AuthorMark extends GutterMarker {
  readonly kind: string;
  constructor(kind: string) { super(); this.kind = kind; }
  override eq(o: AuthorMark) { return o.kind === this.kind; }
  override toDOM() { const el = Object.assign(document.createElement("span"), { className: "margin-mark" }); el.dataset["mark"] = this.kind; return el; }
}
const authorMarks = new Map(["agent", "analyst", "disk", "mixed"].map((k) => [k, new AuthorMark(k)]));
const authorshipGutter = gutter({
  class: "cm-authorship",
  lineMarker: (view, line) => { const f = marginMark(view.state.field(authorshipField), line.from, line.to); return f ? (authorMarks.get(f.kind) ?? null) : null; },
  lineMarkerChange: (u) => u.docChanged || hasEffect(u, setAuthorship),
});

// ---- Formatting commands & toolbar ------------------------------------------

const toggleWrap = (mark: string) => (view: EditorView) => {
  const { state } = view, n = mark.length;
  view.dispatch(state.changeByRange((r) =>
    state.sliceDoc(r.from - n, r.from) === mark && state.sliceDoc(r.to, r.to + n) === mark
      ? { changes: [{ from: r.from - n, to: r.from }, { from: r.to, to: r.to + n }], range: EditorSelection.range(r.from - n, r.to - n) }
      : { changes: [{ from: r.from, insert: mark }, { from: r.to, insert: mark }], range: EditorSelection.range(r.from + n, r.to + n) },
  ), { userEvent: "input.format" });
  return true;
};
const togglePrefix = (match: RegExp, insertFor: (i: number) => string, isSame: (t: string) => boolean = (t) => match.test(t)) => (view: EditorView) => {
  const lines = [...activeLines(view.state)].map((n) => view.state.doc.line(n)), all = lines.every((l) => isSame(l.text));
  const changes = view.state.changes(lines.map((l, i) => ({ from: l.from, to: l.from + (match.exec(l.text)?.[0].length ?? 0), insert: all ? "" : insertFor(i) })));
  view.dispatch({ changes, selection: view.state.selection.map(changes, 1), userEvent: "input.format" });
  return true;
};

const TOOLS: ReadonlyArray<{ label: string; text: ReactNode; cmd: (v: EditorView) => boolean; key?: string; hint?: string; sep?: boolean }> = [
  { label: "Bold", text: <b>B</b>, key: "Mod-b", hint: "B", cmd: toggleWrap("**") },
  { label: "Italic", text: <i className="font-read">I</i>, key: "Mod-i", hint: "I", cmd: toggleWrap("_") },
  { label: "Heading", text: "H1", key: "Mod-Alt-1", hint: "⌥1", cmd: togglePrefix(/^#{1,6}\s+/, () => "# ", (t) => t.startsWith("# ")), sep: true },
  { label: "Subheading", text: "H2", key: "Mod-Alt-2", hint: "⌥2", cmd: togglePrefix(/^#{1,6}\s+/, () => "## ", (t) => t.startsWith("## ")) },
  { label: "Bulleted list", text: "• List", key: "Mod-Shift-8", hint: "⇧8", cmd: togglePrefix(/^[-*+]\s+/, () => "- "), sep: true },
  { label: "Numbered list", text: "1. List", key: "Mod-Shift-7", hint: "⇧7", cmd: togglePrefix(/^\d+[.)]\s+/, (i) => `${i + 1}. `) },
  { label: "Quote", text: "“ Quote", key: "Mod-Shift-9", hint: "⇧9", cmd: togglePrefix(/^>\s?/, () => "> ") },
  { label: "Table", text: "Table", sep: true, cmd: (view) => { const line = view.state.doc.lineAt(view.state.selection.main.head), lead = line.text.trim() ? "\n\n" : "", cell = line.to + lead.length + 2; view.dispatch({ changes: { from: line.to, insert: `${lead}| Column | Column |\n| --- | --- |\n|  |  |\n` }, selection: EditorSelection.range(cell, cell + 6), userEvent: "input.format" }); return true; } },
  { label: "Link", text: "Link", cmd: (view) => { const r = view.state.selection.main, text = view.state.sliceDoc(r.from, r.to) || "link", start = r.from + text.length + 3; view.dispatch({ changes: { from: r.from, to: r.to, insert: `[${text}](https://)` }, selection: EditorSelection.range(start, start + 8), userEvent: "input.format" }); return true; } },
];
