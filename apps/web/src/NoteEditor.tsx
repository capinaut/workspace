import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { defaultKeymap, history, historyKeymap } from "@codemirror/commands";
import { markdown, markdownKeymap, markdownLanguage } from "@codemirror/lang-markdown";
import { HighlightStyle, syntaxHighlighting, syntaxTree } from "@codemirror/language";
import {
  Annotation,
  type ChangeSet,
  Compartment,
  EditorSelection,
  EditorState,
  type Range,
  StateEffect,
  StateField,
  Transaction,
} from "@codemirror/state";
import {
  Decoration,
  type DecorationSet,
  drawSelection,
  EditorView,
  gutter,
  GutterMarker,
  keymap,
  ViewPlugin,
  type ViewUpdate,
  WidgetType,
} from "@codemirror/view";
import { tags } from "@lezer/highlight";
import {
  applyChanges,
  editorChanges,
  editorRanges,
  editorText,
  hostChanges,
  makeNoteSync,
  marginMark,
  type NoteSaveState,
  type NoteSync,
} from "@capinaut/client-runtime";
import type { AuthorshipRange, Citation, NoteView } from "@capinaut/contracts";
import { Kbd } from "./components/Kbd.tsx";
import { useConnection } from "./connection.tsx";
import { isMac } from "./keys.ts";

/**
 * The one editor (docs/ui/notes-and-citations.md#editing): CodeMirror 6 over
 * the note's Markdown, with live preview. Marks hide except on the lines the
 * cursor is on, a citation is its numbered mark, and the front matter is
 * hidden and can't be edited. Each edit goes to the Host as text changes
 * against the version this Client has; changes from elsewhere land live.
 */
export function NoteEditor({ note, onDone }: { note: NoteView; onDone: () => void }) {
  const connection = useConnection();
  const status = useSyncExternalStore(connection.subscribe, connection.getSnapshot).status;
  const connected = status === "connected";
  const parent = useRef<HTMLDivElement>(null);
  // `host` is the editor's text as the Host has it: the same, with the file's own line breaks.
  const editor = useRef<{ view: EditorView; sync: NoteSync; host: { text: string } } | undefined>(undefined);
  const [saveState, setSaveState] = useState<NoteSaveState>({ _tag: "Saved" });
  // Reloading after a refusal starts a new editor from the latest view.
  const [opened, setOpened] = useState(0);
  const done = useRef(onDone);
  done.current = onDone;
  const latest = useRef(note);
  latest.current = note;

  // One editor per note: views that arrive later go through the sync, not a new editor.
  useEffect(() => {
    const element = parent.current;
    if (element === null) return;
    const note = latest.current;
    setSaveState({ _tag: "Saved" });
    // CodeMirror keeps `\n` only; the note goes back to the Host with its own line breaks.
    const host = { text: note.text };
    const text = editorText(note.text);
    const view: EditorView = new EditorView({
      parent: element,
      state: EditorState.create({
        doc: text,
        // The cursor starts in the body, never in the front matter.
        selection: EditorSelection.cursor(bodyStartOf(text)),
        extensions: [
          noteEditing({ onDone: () => done.current() }),
          citationField.init(() => citationInfo(note.citations)),
          authorshipField.init(() => editorRanges(note.text, note.authorship)),
          EditorView.updateListener.of((update) => {
            if (update.docChanged && !update.transactions.some((tr) => tr.annotation(remoteEdit))) {
              const typed: Array<{ from: number; to: number; insert: string }> = [];
              update.changes.iterChanges((from, to, _fromB, _toB, inserted) => typed.push({ from, to, insert: inserted.toString() }));
              host.text = applyChanges(host.text, hostChanges(host.text, typed));
              sync.edited(host.text);
            }
          }),
        ],
      }),
    });
    const sync = makeNoteSync({
      start: { text: note.text, version: note.version, revision: note.revision },
      send: ({ requestId, base, changes }) => connection.editNote({ requestId, dossierId: note.dossierId, path: note.path, base, changes }),
      onRemote: (changes) => {
        const before = host.text;
        host.text = applyChanges(before, changes);
        view.dispatch({
          changes: editorChanges(before, host.text, changes),
          annotations: [remoteEdit.of(true), Transaction.addToHistory.of(false)],
          // The front matter guard is for typing; a change from elsewhere lands wherever it is.
          filter: false,
        });
        // Front matter that arrived from elsewhere: the cursor moves out of it.
        const end = view.state.field(frontMatterField).end;
        if (view.state.selection.ranges.some((r) => r.from < end)) view.dispatch({ selection: clampToBody(view.state.selection, end) });
        // Caught up with a view that came while an edit was out: its margin marks are the Host's.
        const current = latest.current;
        if (host.text === current.text) {
          view.dispatch({ effects: setAuthorship.of(editorRanges(current.text, current.authorship)) });
        }
      },
      onSaveState: setSaveState,
    });
    editor.current = { view, sync, host };
    view.focus();
    return () => {
      sync.close();
      view.destroy();
      editor.current = undefined;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [note.dossierId, note.path, opened]);

  // A newer view: its changes land in the editor; once the editor has caught up, its margin marks are the Host's.
  useEffect(() => {
    const current = editor.current;
    if (current === undefined) return;
    current.sync.received({ text: note.text, version: note.version, revision: note.revision });
    const effects: Array<StateEffect<unknown>> = [setCitations.of(citationInfo(note.citations))];
    if (current.host.text === note.text) {
      effects.push(setAuthorship.of(editorRanges(note.text, note.authorship)));
    }
    current.view.dispatch({ effects });
  }, [note]);

  useEffect(() => {
    editor.current?.view.dispatch({ effects: editable.reconfigure(editableWhen(connected)) });
  }, [connected, opened]);

  const run = (command: (view: EditorView) => boolean) => () => {
    const view = editor.current?.view;
    if (view === undefined || !connected) return;
    command(view);
    view.focus();
  };
  const mod = isMac ? "⌘" : "Ctrl ";

  return (
    <div className="h-full overflow-auto">
      <div className="sticky top-0 z-10 border-b border-line bg-bg/95 backdrop-blur">
        <div className="mx-auto flex max-w-[44rem] flex-wrap items-center gap-1 px-6 py-2">
          <ToolButton label="Bold" keys={`${mod}B`} onClick={run(toggleWrap("**"))}>
            <b>B</b>
          </ToolButton>
          <ToolButton label="Italic" keys={`${mod}I`} onClick={run(toggleWrap("_"))}>
            <i className="font-read">I</i>
          </ToolButton>
          <span className="mx-1 h-5 w-px bg-line" />
          <ToolButton label="Heading" keys={`${mod}⌥1`} onClick={run(setHeading(1))}>
            H1
          </ToolButton>
          <ToolButton label="Subheading" keys={`${mod}⌥2`} onClick={run(setHeading(2))}>
            H2
          </ToolButton>
          <span className="mx-1 h-5 w-px bg-line" />
          <ToolButton label="Bulleted list" keys={`${mod}⇧8`} onClick={run(toggleLines("bullet"))}>
            • List
          </ToolButton>
          <ToolButton label="Numbered list" keys={`${mod}⇧7`} onClick={run(toggleLines("number"))}>
            1. List
          </ToolButton>
          <ToolButton label="Quote" keys={`${mod}⇧9`} onClick={run(toggleLines("quote"))}>
            “ Quote
          </ToolButton>
          <span className="mx-1 h-5 w-px bg-line" />
          <ToolButton label="Table" onClick={run(insertTable)}>
            Table
          </ToolButton>
          <ToolButton label="Link" onClick={run(insertLink)}>
            Link
          </ToolButton>
          <span className="ml-auto flex items-center gap-3 text-[12px] text-muted">
            <SaveLine state={saveState} connected={connected} onReload={() => setOpened((n) => n + 1)} />
            <button
              type="button"
              onClick={onDone}
              className="flex h-6 items-center gap-2 rounded border border-line bg-panel px-2 text-fg hover:bg-selected"
            >
              Done <Kbd>Esc</Kbd>
            </button>
          </span>
        </div>
      </div>
      <article className="mx-auto max-w-[44rem] px-6 pt-6 pb-24">
        <p className="mb-4 pl-[30px] text-[12.5px] text-muted">
          Editing · your changes are marked as yours, and the citations are checked again.
        </p>
        <div ref={parent} className="note-editor" />
      </article>
    </div>
  );
}

function ToolButton({ label, keys, onClick, children }: { label: string; keys?: string; onClick: () => void; children: React.ReactNode }) {
  return (
    <button
      type="button"
      title={keys ? `${label} (${keys})` : label}
      aria-label={label}
      // Keeps the editor's selection: the button mustn't take focus.
      onMouseDown={(event) => event.preventDefault()}
      onClick={onClick}
      className="h-7 rounded px-2 text-[12.5px] text-fg hover:bg-selected"
    >
      {children}
    </button>
  );
}

function SaveLine({ state, connected, onReload }: { state: NoteSaveState; connected: boolean; onReload: () => void }) {
  if (state._tag === "Refused") {
    return (
      <span className="flex items-center gap-2 text-broken">
        Not saved: the Host refused the edit ({state.reason})
        <button type="button" onClick={onReload} className="underline hover:text-fg">
          Reload the note
        </button>
      </span>
    );
  }
  // The shell's banner says the connection dropped; here, what that means for the note.
  if (!connected) return <span className="text-to-check">Editing paused until the Host is back</span>;
  return <span>{state._tag === "Saving" ? "Saving…" : "Saved"}</span>;
}

// ---- The editor's parts --------------------------------------------------------

/** A change that came from the Host: not the analyst's typing, not undoable here. */
const remoteEdit = Annotation.define<boolean>();
const editable = new Compartment();
/** Disconnected, the editor takes no typing and no command's changes. */
const editableWhen = (connected: boolean) => [EditorView.editable.of(connected), EditorState.readOnly.of(!connected)];

const noteEditing = ({ onDone }: { onDone: () => void }) => [
  history(),
  drawSelection(),
  EditorView.lineWrapping,
  editable.of(editableWhen(true)),
  keymap.of([
    { key: "Escape", run: () => (onDone(), true) },
    { key: "Mod-b", run: toggleWrap("**") },
    { key: "Mod-i", run: toggleWrap("_") },
    { key: "Mod-Alt-1", run: setHeading(1) },
    { key: "Mod-Alt-2", run: setHeading(2) },
    { key: "Mod-Shift-8", run: toggleLines("bullet") },
    { key: "Mod-Shift-7", run: toggleLines("number") },
    { key: "Mod-Shift-9", run: toggleLines("quote") },
    ...markdownKeymap,
    ...defaultKeymap,
    ...historyKeymap,
  ]),
  markdown({ base: markdownLanguage }),
  syntaxHighlighting(markdownStyle),
  frontMatterField,
  EditorView.atomicRanges.of((view) => view.state.field(frontMatterField).hidden),
  // The front matter isn't edited as text: Mark reviewed changes the status.
  // Typing at the body's start is allowed; deleting the newline before it isn't.
  EditorState.changeFilter.of((tr) => {
    if (tr.startState.readOnly) return false;
    const end = tr.startState.field(frontMatterField).end;
    return end > 0 ? [0, end] : true;
  }),
  // A note that is front matter only, with no line break after it: typing starts a line.
  EditorState.transactionFilter.of((tr) => {
    const end = tr.startState.field(frontMatterField).end;
    const doc = tr.startState.doc;
    if (!tr.docChanged || end === 0 || end !== doc.length || doc.sliceString(end - 1) === "\n") return tr;
    let typedThere = false;
    tr.changes.iterChangedRanges((from) => (typedThere ||= from === end));
    // Typing that starts with a line break (Enter) needs no other.
    if (!typedThere || tr.newDoc.sliceString(end, end + 1) === "\n") return tr;
    return [tr, { changes: { from: end, insert: "\n" }, sequential: true }];
  }),
  // Nor is it selected: Select all, the toolbar and the arrows stay in the body.
  EditorState.transactionFilter.of((tr) => {
    if (tr.selection === undefined) return tr;
    const end = tr.state.field(frontMatterField).end;
    if (end === 0 || tr.selection.ranges.every((r) => r.from >= end)) return tr;
    return [tr, { selection: clampToBody(tr.selection, end), sequential: true }];
  }),
  livePreview,
  EditorView.atomicRanges.of((view) => view.plugin(livePreview)?.atomic ?? Decoration.none),
  authorshipGutter,
];

/** The selection, with any part in the front matter moved to the body's start. */
const clampToBody = (selection: EditorSelection, end: number) =>
  EditorSelection.create(
    selection.ranges.map((r) => EditorSelection.range(Math.max(r.anchor, end), Math.max(r.head, end))),
    selection.mainIndex,
  );

const markdownStyle = HighlightStyle.define([
  { tag: tags.strong, fontWeight: "600" },
  { tag: tags.emphasis, fontStyle: "italic" },
  { tag: tags.strikethrough, textDecoration: "line-through" },
  { tag: tags.heading, fontWeight: "600" },
  { tag: tags.link, color: "var(--cp-accent)" },
  { tag: tags.url, color: "var(--cp-muted)" },
  { tag: tags.monospace, fontFamily: "var(--cp-font-mono)", fontSize: "0.82em" },
  { tag: [tags.processingInstruction, tags.meta, tags.contentSeparator], color: "var(--cp-muted)" },
  { tag: tags.quote, color: "var(--cp-muted)" },
]);

/** Where the body starts: after the front matter's closing `---` line. */
const bodyStartOf = (head: string) => {
  // As the Host reads it: a byte order mark before the front matter is skipped.
  const bom = head.startsWith("\uFEFF") ? 1 : 0;
  const close = /^---\r?\n[\s\S]*?\r?\n---(?:\r?\n|$)/.exec(head.slice(bom))?.[0].length;
  return close === undefined ? 0 : close + bom;
};

/** The front matter, hidden and kept out of the cursor's way. */
const frontMatterField = StateField.define<{ end: number; hidden: DecorationSet }>({
  create: (state) => frontMatterOf(state),
  update: (value, tr) => (tr.docChanged ? frontMatterOf(tr.state) : value),
  provide: (field) => EditorView.decorations.from(field, (value) => value.hidden),
});

function frontMatterOf(state: EditorState) {
  const end = state.doc.sliceString(0, 4).replace(/^\uFEFF/, "").startsWith("---") ? bodyStartOf(state.doc.toString()) : 0;
  if (end === 0) return { end, hidden: Decoration.none };
  // Up to the end of the closing line; its newline starts the body.
  const to = state.doc.lineAt(end - 1).to;
  return { end, hidden: Decoration.set([Decoration.replace({ block: true }).range(0, to)]) };
}

// Citations: each `[^label]` is the note's numbered mark, deleted and moved over as one.
interface CitationInfo {
  readonly number: number;
  readonly state: string;
  readonly title: string;
}
const citationInfo = (citations: ReadonlyArray<Citation>): ReadonlyMap<string, CitationInfo> =>
  new Map(
    citations.map((c) => [
      c.id.toLowerCase(),
      {
        number: c.number,
        state: c.health?.state ?? (c.kind === "note" || c.kind === "analyst" ? "analyst" : "none"),
        title: c.text,
      },
    ]),
  );
const setCitations = StateEffect.define<ReadonlyMap<string, CitationInfo>>();
const citationField = StateField.define<ReadonlyMap<string, CitationInfo>>({
  create: () => new Map(),
  update: (value, tr) => tr.effects.find((e) => e.is(setCitations))?.value ?? value,
});

class CitationWidget extends WidgetType {
  readonly label: string;
  readonly info: CitationInfo | undefined;
  constructor(label: string, info: CitationInfo | undefined) {
    super();
    this.label = label;
    this.info = info;
  }
  override eq(other: CitationWidget) {
    return (
      other.label === this.label &&
      other.info?.number === this.info?.number &&
      other.info?.state === this.info?.state &&
      other.info?.title === this.info?.title
    );
  }
  toDOM() {
    const mark = document.createElement("span");
    mark.className = "citation-mark cm-citation";
    mark.dataset["state"] = this.info?.state ?? "broken";
    mark.textContent = this.info?.number ? String(this.info.number) : this.label;
    mark.title = this.info?.title ?? "No source block for this mark yet";
    return mark;
  }
  override ignoreEvent() {
    return false;
  }
}

const reference = /\[\^([A-Za-z0-9][A-Za-z0-9_-]*)\](?!:)/g;
const definition = /^\[\^[A-Za-z0-9][A-Za-z0-9_-]*\]:/;
/** Marks hidden off the cursor's lines. */
const HIDDEN = new Set(["HeaderMark", "EmphasisMark", "CodeMark", "StrikethroughMark"]);

/** Live preview: hides Markdown marks except on the lines the selection touches. */
const livePreview = ViewPlugin.fromClass(
  class {
    decorations: DecorationSet;
    atomic: DecorationSet;
    constructor(view: EditorView) {
      ({ decorations: this.decorations, atomic: this.atomic } = this.build(view));
    }
    update(update: ViewUpdate) {
      const citations = update.transactions.some((tr) => tr.effects.some((e) => e.is(setCitations)));
      if (update.docChanged || update.selectionSet || update.viewportChanged || citations || syntaxTree(update.startState) !== syntaxTree(update.state)) {
        ({ decorations: this.decorations, atomic: this.atomic } = this.build(update.view));
      }
    }
    build(view: EditorView) {
      const { state } = view;
      const body = state.field(frontMatterField).end;
      const active = new Set<number>();
      for (const range of state.selection.ranges) {
        for (let line = state.doc.lineAt(range.from).number; line <= state.doc.lineAt(range.to).number; line++) active.add(line);
      }
      const isActive = (pos: number) => active.has(state.doc.lineAt(pos).number);
      const decorations: Array<Range<Decoration>> = [];
      const atomic: Array<Range<Decoration>> = [];
      const info = state.field(citationField);
      for (const { from, to } of view.visibleRanges) {
        syntaxTree(state).iterate({
          from,
          to,
          enter: (node) => {
            if (node.to <= body) return;
            const name = node.name;
            if (/^ATXHeading[1-6]$/.test(name)) {
              const level = Math.min(Number(name.slice(-1)), 3);
              decorations.push(Decoration.line({ class: `cm-md-h${level}` }).range(state.doc.lineAt(node.from).from));
            } else if (name === "Blockquote") {
              for (let pos = node.from; pos <= node.to; ) {
                const line = state.doc.lineAt(pos);
                decorations.push(Decoration.line({ class: "cm-md-quote" }).range(line.from));
                pos = line.to + 1;
              }
            } else if (name === "Table" || name === "FencedCode") {
              for (let pos = node.from; pos <= node.to; ) {
                const line = state.doc.lineAt(pos);
                decorations.push(Decoration.line({ class: "cm-md-source" }).range(line.from));
                pos = line.to + 1;
              }
              return false;
            } else if (HIDDEN.has(name) && !isActive(node.from)) {
              // A heading's `#` goes with the space after it.
              const end = name === "HeaderMark" && state.doc.sliceString(node.to, node.to + 1) === " " ? node.to + 1 : node.to;
              if (end > node.from) decorations.push(Decoration.replace({}).range(node.from, end));
            } else if (name === "Link" && !isActive(node.from)) {
              // The link reads as its text: `[`, `](url)` hidden.
              const cursor = node.node.cursor();
              if (cursor.firstChild()) {
                do {
                  if (cursor.name === "LinkMark" || cursor.name === "URL" || cursor.name === "LinkTitle") {
                    decorations.push(Decoration.replace({}).range(cursor.from, cursor.to));
                  }
                } while (cursor.nextSibling());
              }
              return false;
            }
            return undefined;
          },
        });
        for (let pos = Math.max(from, body); pos <= to; ) {
          const line = state.doc.lineAt(pos);
          if (definition.test(line.text)) {
            decorations.push(Decoration.line({ class: "cm-md-footnote" }).range(line.from));
          } else {
            for (const match of line.text.matchAll(reference)) {
              const start = line.from + match.index;
              const deco = Decoration.replace({ widget: new CitationWidget(match[1]!, info.get(match[1]!.toLowerCase())) }).range(
                start,
                start + match[0].length,
              );
              decorations.push(deco);
              atomic.push(deco);
            }
          }
          pos = line.to + 1;
        }
      }
      return { decorations: Decoration.set(decorations, true), atomic: Decoration.set(atomic, true) };
    }
  },
  { decorations: (plugin) => plugin.decorations },
);

// Margin marks: the Host's version history, kept in step with the typing until the next view.
const setAuthorship = StateEffect.define<ReadonlyArray<AuthorshipRange>>();
const authorshipField = StateField.define<ReadonlyArray<AuthorshipRange>>({
  create: () => [],
  update: (ranges, tr) => {
    const fresh = tr.effects.find((e) => e.is(setAuthorship));
    if (fresh !== undefined) return fresh.value;
    if (!tr.docChanged) return ranges;
    const mapped = ranges
      .map((r) => ({ ...r, from: tr.changes.mapPos(r.from, 1), to: tr.changes.mapPos(r.to, -1) }))
      .filter((r) => r.from < r.to);
    if (!tr.annotation(remoteEdit)) {
      const at = new Date().toISOString();
      tr.changes.iterChangedRanges((_fromA, _toA, fromB, toB) => {
        if (toB > fromB) mapped.push({ from: fromB, to: toB, author: { _tag: "Analyst" }, at });
      });
    }
    return mapped;
  },
});

class AuthorMark extends GutterMarker {
  readonly kind: string;
  constructor(kind: string) {
    super();
    this.kind = kind;
  }
  override eq(other: AuthorMark) {
    return other.kind === this.kind;
  }
  override toDOM() {
    const mark = document.createElement("span");
    mark.className = "margin-mark";
    mark.dataset["mark"] = this.kind;
    return mark;
  }
}
const authorMarks = new Map(["agent", "analyst", "disk", "mixed"].map((kind) => [kind, new AuthorMark(kind)]));

const authorshipGutter = gutter({
  class: "cm-authorship",
  lineMarker: (view, line) => {
    if (line.to <= view.state.field(frontMatterField).end) return null;
    const found = marginMark(view.state.field(authorshipField), line.from, line.to);
    return found === undefined ? null : (authorMarks.get(found.kind) ?? null);
  },
  lineMarkerChange: (update) =>
    update.docChanged || update.transactions.some((tr) => tr.effects.some((e) => e.is(setAuthorship))),
});

// ---- Formatting, for the toolbar and the shortcuts ------------------------------

/** Wraps the selection in `mark` (`**`, `_`), or unwraps it when it's wrapped already. */
function toggleWrap(mark: string) {
  return (view: EditorView) => {
    const { state } = view;
    view.dispatch(
      state.changeByRange((range) => {
        const before = state.sliceDoc(range.from - mark.length, range.from);
        const after = state.sliceDoc(range.to, range.to + mark.length);
        if (before === mark && after === mark) {
          return {
            changes: [
              { from: range.from - mark.length, to: range.from },
              { from: range.to, to: range.to + mark.length },
            ],
            range: EditorSelection.range(range.from - mark.length, range.to - mark.length),
          };
        }
        return {
          changes: [
            { from: range.from, insert: mark },
            { from: range.to, insert: mark },
          ],
          range: EditorSelection.range(range.from + mark.length, range.to + mark.length),
        };
      }),
      { userEvent: "input.format" },
    );
    return true;
  };
}

/** The lines the selection touches, each once. */
const selectedLines = (state: EditorState) => {
  const lines = new Map<number, { from: number; text: string }>();
  for (const range of state.selection.ranges) {
    for (let n = state.doc.lineAt(range.from).number; n <= state.doc.lineAt(range.to).number; n++) {
      const line = state.doc.line(n);
      lines.set(n, { from: line.from, text: line.text });
    }
  }
  return [...lines.values()];
};

/** Makes the selected lines a heading of `level`, or plain text when they are one already. */
function setHeading(level: number) {
  return (view: EditorView) => {
    const lines = selectedLines(view.state);
    const prefix = `${"#".repeat(level)} `;
    const all = lines.every((line) => line.text.startsWith(prefix));
    const changes = view.state.changes(
      lines.map((line) => {
        const existing = /^#{1,6}\s+/.exec(line.text)?.[0].length ?? 0;
        return { from: line.from, to: line.from + existing, insert: all ? "" : prefix };
      }),
    );
    dispatchPrefix(view, changes);
    return true;
  };
}

/** Applies line-prefix changes; a cursor at the start of a line ends up after the new prefix, ready to type. */
const dispatchPrefix = (view: EditorView, changes: ChangeSet) =>
  view.dispatch({ changes, selection: view.state.selection.map(changes, 1), userEvent: "input.format" });

const LINE_PREFIX = { bullet: /^[-*+]\s+/, number: /^\d+[.)]\s+/, quote: /^>\s?/ } as const;

/** Makes the selected lines a list or a quote, or takes that away when they are one already. */
function toggleLines(kind: keyof typeof LINE_PREFIX) {
  return (view: EditorView) => {
    const lines = selectedLines(view.state);
    const all = lines.every((line) => LINE_PREFIX[kind].test(line.text));
    const changes = view.state.changes(
      lines.map((line, i) => {
        const existing = LINE_PREFIX[kind].exec(line.text)?.[0].length ?? 0;
        if (all) return { from: line.from, to: line.from + existing };
        const insert = kind === "bullet" ? "- " : kind === "number" ? `${i + 1}. ` : "> ";
        return { from: line.from, to: line.from + existing, insert };
      }),
    );
    dispatchPrefix(view, changes);
    return true;
  };
}

/** A small table after the cursor's line, with the first cell selected. */
function insertTable(view: EditorView) {
  const line = view.state.doc.lineAt(view.state.selection.main.head);
  const lead = line.text.trim() === "" ? "" : "\n\n";
  const table = `${lead}| Column | Column |\n| --- | --- |\n|  |  |\n`;
  const from = line.to;
  const cell = from + lead.length + 2;
  view.dispatch({
    changes: { from, insert: table },
    selection: EditorSelection.range(cell, cell + "Column".length),
    userEvent: "input.format",
  });
  return true;
}

/** Makes the selection a link, with the address selected to type over. */
function insertLink(view: EditorView) {
  const range = view.state.selection.main;
  const text = view.state.sliceDoc(range.from, range.to) || "link";
  const address = "https://";
  const insert = `[${text}](${address})`;
  const start = range.from + text.length + 3;
  view.dispatch({
    changes: { from: range.from, to: range.to, insert },
    selection: EditorSelection.range(start, start + address.length),
    userEvent: "input.format",
  });
  return true;
}
