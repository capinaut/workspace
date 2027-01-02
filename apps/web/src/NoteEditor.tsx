import { type MutableRefObject, type ReactNode, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { defaultKeymap, history, historyKeymap } from "@codemirror/commands";
import { markdown, markdownKeymap, markdownLanguage } from "@codemirror/lang-markdown";
import { HighlightStyle, syntaxHighlighting, syntaxTree } from "@codemirror/language";
import { Annotation, Compartment, EditorSelection, EditorState, type Range, StateEffect, StateField, Transaction } from "@codemirror/state";
import {
  Decoration, type DecorationSet, drawSelection, EditorView, gutter, GutterMarker, type KeyBinding, keymap, ViewPlugin, type ViewUpdate, WidgetType,
} from "@codemirror/view";
import { tags } from "@lezer/highlight";
import {
  addCitationProblem, type BodyBuffer, bodyStartOf, editorRanges, type TextRange, citeOpenerBefore, draftCitations, editorCursorAt, sentenceBefore, makeBodyBuffer, makeNoteSync, marginMark, markerProblem, type NoteSaveState,
  type NoteSync, writingCursorAt,
} from "@capinaut/client-runtime";
import { ANALYST_NOTES, type AuthorshipRange, type Citation, type CitedPassage, type CitePick, type NoteView, type TextChange } from "@capinaut/contracts";
import { OwnNoteMeta } from "./AnalystNotes.tsx";
import { CiteOver } from "./CitePicker.tsx";
import { Kbd } from "./components/Kbd.tsx";
import { useConnection } from "./connection.tsx";
import { isMac } from "./keys.ts";
import { lastWritten, onlyPart } from "./editor-part.ts";
import { markTitle } from "./mark-title.ts";
import { KeptNotice, RemovedBanner, useSessionWorking } from "./NoteBanners.tsx";

/** What the editor needs of its file: a note, or a Thesis draft. */
export type EditedFile = Pick<
  NoteView,
  "dossierId" | "path" | "text" | "version" | "revision" | "removed" | "removedBy" | "authorship" | "devices" | "citations" | "analystTextKept"
>;

/**
 * CodeMirror 6 live-preview editor over the note's body (front matter stays hidden and read-only).
 * `citeAtCursor` is set to Cite this passage's Into this note while it's open: the marker goes at the
 * cursor. `onOpenSource` opens a clicked citation mark's source in the viewer, as in the reading view.
 * `cursorFrom` is set while the viewer is open beside the editor as it opens: the cursor starts where
 * Into this note would put the marker from that mark (its offset in the note), not at the top.
 * `"end"` puts it where the writing goes on (an Analyst note). `onHistory` closes the editor on its History.
 * With `section` only that part of the file shows and is written in (its range as the editor opens); the rest of it
 * stays as it is, and keeps up with changes made elsewhere.
 */
export function NoteEditor({
  note,
  onDone,
  citeAtCursor,
  onOpenSource,
  cursorFrom,
  onHistory,
  section,
  own,
}: {
  note: EditedFile;
  onDone: () => void;
  citeAtCursor?: MutableRefObject<((passage: CitedPassage) => Promise<string | undefined>) | undefined>;
  onOpenSource?: (citationId: string) => void;
  cursorFrom?: { readonly mark: number | undefined } | "end";
  onHistory?: () => void;
  section?: { readonly title: string; readonly range: TextRange };
  /** The same file, where it's a note: what an Analyst note or a Field Note adds shows here too. */
  own?: NoteView;
}) {
  const connection = useConnection();
  const connected = useSyncExternalStore(connection.subscribe, connection.getSnapshot).status === "connected";
  // Editing waits while the Host is away or the note was deleted on disk; it's never locked for a session.
  const open = connected && !note.removed;
  // No session writes in a Field Note.
  const sessionWorking = useSessionWorking(note.dossierId) && own?.fieldNote === undefined;
  const parent = useRef<HTMLDivElement>(null);
  const editor = useRef<{ view: EditorView; sync: NoteSync; buf: BodyBuffer } | undefined>(undefined);
  const [saveState, setSaveState] = useState<NoteSaveState>({ _tag: "Saved" });
  const [opened, setOpened] = useState(0);
  const done = useRef(onDone);
  done.current = onDone;
  const latest = useRef(note);
  latest.current = note;
  const openSource = useRef(onOpenSource);
  openSource.current = onOpenSource;
  const startFrom = useRef(cursorFrom);
  startFrom.current = cursorFrom;
  const part = useRef(section);
  part.current = section;
  const cite = useCite(() => editor.current?.view, (pick) => connection.addCitation({ dossierId: note.dossierId, path: note.path, pick }));

  useEffect(() => {
    if (!parent.current) return;
    const note = latest.current;
    setSaveState({ _tag: "Saved" });
    const buf = makeBodyBuffer(note.text);
    const doc = buf.editorBody();
    const from = startFrom.current;
    const start = bodyStartOf(note.text);
    const shown = part.current && editorRanges(note.text.slice(start), [{ from: part.current.range.from - start, to: part.current.range.to - start }])[0];
    const view = new EditorView({
      parent: parent.current,
      state: EditorState.create({
        doc,
        ...(shown !== undefined
          ? { selection: EditorSelection.cursor(lastWritten(doc, shown)) }
          : from !== undefined ? { selection: EditorSelection.cursor(Math.min(doc.length, from === "end" ? writingCursorAt(note.text) : editorCursorAt(note.text, from.mark))) }
          : {}),
        extensions: [
          writing({ open, citations: note.citations, keys: [{ key: "Escape", run: () => (done.current(), true) }] }),
          shown === undefined ? [] : onlyPart(shown, (tr) => tr.annotation(remoteEdit) === true),
          authorshipField.init(() => buf.authorship(note.authorship)),
          devicesField.init(() => note.devices),
          // A draft is the analyst's file, the agent's words in it too: the desk says which items they edited.
          shown === undefined ? authorshipGutter : [],
          // A click on a citation mark opens its source beside the note; the cursor still goes there.
          EditorView.domEventHandlers({
            click: (event) => {
              const id = event.target instanceof Element ? event.target.closest<HTMLElement>(".cm-citation[data-cite]")?.dataset["cite"] : undefined;
              if (id !== undefined) openSource.current?.(id);
              return false;
            },
          }),
          EditorView.updateListener.of((u) => {
            if (!u.docChanged) return;
            cite.follow(u);
            if (u.transactions.some((tr) => tr.annotation(remoteEdit))) return;
            const typed: Array<{ from: number; to: number; insert: string }> = [];
            u.changes.iterChanges((from, to, _a, _b, ins) => typed.push({ from, to, insert: ins.toString() }));
            sync.edited(buf.applyLocal(typed));
            cite.opensOn(u);
          }),
        ],
      }),
    });
    const sync = makeNoteSync({
      start: { text: note.text, version: note.version, revision: note.revision },
      send: ({ requestId, base, changes }) => connection.editNote({ requestId, dossierId: note.dossierId, path: note.path, base, changes }),
      onRemote: (changes) => {
        const bodyChanges = buf.applyRemote(changes);
        if (bodyChanges.length) {
          view.dispatch({ changes: bodyChanges, annotations: [remoteEdit.of(true), Transaction.addToHistory.of(false)], filter: false });
        }
        if (buf.hostText() === latest.current.text) view.dispatch({ effects: setAuthorship.of(buf.authorship(latest.current.authorship)) });
      },
      onSaveState: setSaveState,
    });
    editor.current = { view, sync, buf };
    view.focus();
    return () => { sync.close(); view.destroy(); editor.current = undefined; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [note.dossierId, note.path, opened]);

  useEffect(() => {
    const cur = editor.current;
    if (!cur) return;
    cur.sync.received({ text: note.text, version: note.version, revision: note.revision });
    const effects: Array<StateEffect<unknown>> = [setCitations.of(citationMap(note.citations)), setDevices.of(note.devices)];
    if (cur.buf.hostText() === note.text) effects.push(setAuthorship.of(cur.buf.authorship(note.authorship)));
    cur.view.dispatch({ effects });
  }, [note]);

  useEffect(() => {
    editor.current?.view.dispatch({ effects: editable.reconfigure(editableWhen(open)) });
  }, [open, opened]);

  /** Cite this passage's Into this note: the Host writes the passage's footnote; the marker goes at the cursor. */
  useEffect(() => {
    if (citeAtCursor === undefined) return;
    const paused = () => {
      const view = editor.current?.view;
      if (view !== undefined && !view.state.readOnly) return undefined;
      return latest.current.removed ? addCitationProblem({ _tag: "AddCitationRefused", reason: "removed" }) : addCitationProblem({ _tag: "Disconnected" });
    };
    citeAtCursor.current = async (passage) => {
      const before = paused();
      if (before !== undefined) return before;
      const added = await connection.addCitation({ dossierId: note.dossierId, path: note.path, pick: passage });
      if (!added.ok) return addCitationProblem(added.error);
      const view = editor.current?.view;
      // Done pressed while the Host added it: no editor to put the marker in.
      if (view === undefined) return markerProblem({ _tag: "Defect" });
      if (view.state.readOnly) return markerProblem(latest.current.removed ? { _tag: "NoteEditRefused", reason: "removed" } : { _tag: "Disconnected" });
      const at = view.state.selection.main.head;
      const insert = `[^${added.value.label}]`;
      view.dispatch({ changes: { from: at, insert }, selection: { anchor: at + insert.length }, userEvent: "input.cite" });
      return undefined;
    };
    return () => {
      citeAtCursor.current = undefined;
    };
  }, [citeAtCursor, connection, note.dossierId, note.path]);

  return (
    <div className="h-full overflow-auto">
      <div className="sticky top-0 z-10 border-b border-line bg-bg/95 backdrop-blur">
        <div className="mx-auto flex max-w-[44rem] flex-wrap items-center gap-1 px-6 py-2">
          <Tools view={() => (open ? editor.current?.view : undefined)} onCite={cite.open} />
          <span className="ml-auto flex items-center gap-3 text-[12px] text-muted">
            {saveState._tag === "Refused" ? (
              <span className="flex items-center gap-2 text-broken">
                Not saved: the Host refused the edit ({saveState.reason})
                <button type="button" onClick={() => setOpened((n) => n + 1)} className="underline hover:text-fg">{section ? "Reload it" : "Reload the note"}</button>
              </span>
            ) : note.removed ? <span className="text-broken">Editing paused</span>
              : !connected ? <span className="text-to-check">Editing paused until the Host is back</span>
              : <span>{saveState._tag === "Saving" ? "Saving…" : "Saved"}</span>}
            <button type="button" onClick={onDone} className="flex h-6 items-center gap-2 rounded border border-line bg-panel px-2 text-fg hover:bg-selected">
              Done <Kbd>Esc</Kbd>
            </button>
          </span>
        </div>
      </div>
      <article className="mx-auto max-w-[44rem] px-6 pt-6 pb-24">
        <RemovedBanner note={note} />
        <KeptNotice note={note} />
        {/* What an Analyst note or a Field Note adds is here too, as it opens in the editor. */}
        {own && <OwnNoteMeta note={own} saving={saveState._tag === "Saving"} {...(onHistory ? { onHistory } : {})} />}
        {section && <p className="mb-2 text-[11px] font-medium uppercase tracking-wide text-muted">The full case · {section.title}</p>}
        <p className={`mb-4 text-[12.5px] text-muted ${section ? "" : "pl-[30px]"}`}>
          {sessionWorking
            ? "A session is working in this Dossier · its changes land here as it writes, and yours are kept."
            : section
              ? "Editing your draft · the citations are checked again as you write."
              : "Editing · your changes are marked as yours, and the citations are checked again."}
        </p>
        <div ref={parent} className="note-editor" />
      </article>
      {cite.shown && <CiteOver ask={{ dossierId: note.dossierId, path: note.path, before: cite.shown.before }} onPick={cite.pick} onClose={cite.close} problem={cite.shown.problem} busy={cite.shown.busy === true} />}
    </div>
  );
}

/**
 * The same editor for a Field Note that isn't saved yet (docs/ui/slice-2.md#9-field-note-capture):
 * its text stays on this Client, given to `onText` as it changes, and a citation is worked out by the
 * Host but written here. `dossierId`: the company's Dossier; none yet for a company without one.
 * The cursor goes in the text when `focus` changes, and at first unless it's 0.
 */
export function DraftEditor({ dossierId, locked, focus, onText }: { dossierId: string | undefined; locked: boolean; focus: number; onText: (text: string) => void }) {
  const connection = useConnection();
  const parent = useRef<HTMLDivElement>(null);
  const editor = useRef<EditorView | undefined>(undefined);
  const from = dossierId ?? ANALYST_NOTES;
  const text = useRef(onText);
  text.current = onText;
  const cite = useCite(() => editor.current, (pick, text) => connection.draftCitation({ dossierId: from, text, pick }));
  useEffect(() => {
    if (!parent.current) return;
    const view = new EditorView({
      parent: parent.current,
      state: EditorState.create({
        extensions: [
          writing({ open: true, citations: [], keys: [] }),
          EditorView.contentAttributes.of({ "aria-label": "Field Note" }),
          EditorView.updateListener.of((u) => {
            if (!u.docChanged) return;
            cite.follow(u);
            const now = u.state.doc.toString();
            text.current(now);
            cite.opensOn(u);
          }),
          // The marks' numbers follow the text in the same step.
          EditorState.transactionExtender.of((tr) => (tr.docChanged ? { effects: setCitations.of(citationMap(draftCitations(tr.newDoc.toString()))) } : null)),
        ],
      }),
    });
    editor.current = view;
    return () => {
      view.destroy();
      editor.current = undefined;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEffect(() => editor.current?.dispatch({ effects: editable.reconfigure(editableWhen(!locked)) }), [locked]);
  useEffect(() => {
    if (focus > 0) editor.current?.focus();
  }, [focus]);
  return (
    <>
      <div className="flex shrink-0 flex-wrap items-center gap-1 border-b border-line px-3 py-1.5">
        <Tools view={() => (locked ? undefined : editor.current)} onCite={cite.open} />
      </div>
      <div className="min-h-40 flex-1 cursor-text overflow-auto px-5 py-3" onClick={() => editor.current?.focus()}>
        <div ref={parent} className="note-editor" />
      </div>
      {cite.shown && <CiteOver ask={{ dossierId: from, before: cite.shown.before }} onPick={cite.pick} onClose={cite.close} problem={cite.shown.problem} busy={cite.shown.busy === true} />}
    </>
  );
}

// ---- What both editors share --------------------------------------------------

/** Writing Markdown with a live preview; `keys` come before the editor's own. */
const writing = ({ open, citations, keys }: { open: boolean; citations: ReadonlyArray<Citation>; keys: ReadonlyArray<KeyBinding> }) => [
  history(), drawSelection(), EditorView.lineWrapping, editable.of(editableWhen(open)),
  EditorState.changeFilter.of((tr) => !tr.startState.readOnly),
  keymap.of([
    ...keys,
    ...TOOLS.flatMap((t) => (t.key ? [{ key: t.key, run: t.cmd }] : [])),
    ...markdownKeymap, ...defaultKeymap, ...historyKeymap,
  ]),
  markdown({ base: markdownLanguage }), syntaxHighlighting(markdownStyle),
  citationField.init(() => citationMap(citations)),
  livePreview, EditorView.atomicRanges.of((v) => v.plugin(livePreview)?.atomic ?? Decoration.none),
];

type Written = { readonly label: string; readonly change?: TextChange | undefined };
type Cite = ReturnType<typeof useCite>;

/**
 * The cite picker (docs/ui/slice-2.md#6-the-cite-picker), opened by a typed `[^` or the toolbar.
 * `write` has the picked source's footnote written for `text`: by the Host in the note, or given back
 * as a `change` to make here. The marker then goes where the picker was opened.
 */
const useCite = (
  view: () => EditorView | undefined,
  write: (pick: CitePick, text: string) => Promise<{ readonly ok: true; readonly value: Written } | { readonly ok: false; readonly error: Parameters<typeof addCitationProblem>[0] }>,
) => {
  const [shown, setShown] = useState<{ readonly before: string; readonly problem?: string | undefined; readonly busy?: boolean } | undefined>(undefined);
  // The typed `[^` the marker replaces, kept in step with edits while the picker is open.
  const at = useRef<{ from: number; to: number; typed: boolean } | undefined>(undefined);
  const openAt = (view: EditorView, typed: boolean) => {
    const head = view.state.selection.main.head;
    const from = typed ? head - 2 : head;
    at.current = { from, to: head, typed };
    setShown({ before: sentenceBefore(view.state.doc.toString(), from) });
  };
  const close = () => {
    at.current = undefined;
    setShown(undefined);
    view()?.focus();
  };
  return {
    shown,
    close,
    open: (view: EditorView) => openAt(view, false),
    follow: (u: ViewUpdate) => {
      // Before what's put in right there: at the end of a note, the picked source's own footnote.
      if (at.current !== undefined) at.current = { ...at.current, from: u.changes.mapPos(at.current.from, -1), to: u.changes.mapPos(at.current.to, -1) };
    },
    /** `[^` typed: pick what it cites. */
    opensOn: (u: ViewUpdate) => {
      if (u.transactions.some((tr) => tr.isUserEvent("input.type")) && citeOpenerBefore(u.state.doc.toString(), u.state.selection.main.head)) openAt(u.view, true);
    },
    pick: (pick: CitePick) => {
      setShown((c) => c && { ...c, busy: true, problem: undefined });
      const refused = (problem: string) => setShown((c) => c && { ...c, busy: false, problem });
      const text = view()?.state.doc.toString() ?? "";
      void write(pick, text).then((result) => {
        const editor = view();
        const place = at.current;
        if (!result.ok) return refused(addCitationProblem(result.error));
        const { label, change } = result.value;
        if (editor !== undefined && place !== undefined) {
          // Worked out for a text that has changed since.
          if (change !== undefined && editor.state.doc.toString() !== text) return refused(addCitationProblem({ _tag: "Defect" }));
          // The typed `[^` gives way to the marker, if it's still there.
          const from = place.typed && editor.state.doc.sliceString(place.from, place.to) === "[^" ? place.from : place.to;
          const insert = `[^${label}]`;
          const changes = editor.state.changes([{ from, to: place.to, insert }, ...(change !== undefined ? [change] : [])]);
          editor.dispatch({ changes, selection: { anchor: changes.mapPos(from, -1) + insert.length }, userEvent: "input.cite" });
        }
        close();
      }, () => refused(addCitationProblem({ _tag: "Defect" })));
    },
  };
};

/** The toolbar's buttons; they do nothing while there's no `view` to write in. */
function Tools({ view, onCite }: { view: () => EditorView | undefined; onCite: (view: EditorView) => void }) {
  const mod = isMac ? "⌘" : "Ctrl ";
  const run = (cmd: (v: EditorView) => boolean) => () => {
    const v = view();
    if (!v) return;
    cmd(v);
    v.focus();
  };
  return (
    <>
      {TOOLS.map((t) => (
        <span key={t.label} className="contents">
          {t.sep && <span className="mx-1 h-5 w-px bg-line" />}
          <button
            type="button" title={t.hint ? `${t.label} (${mod}${t.hint})` : t.label} aria-label={t.label}
            onMouseDown={(e) => e.preventDefault()} onClick={run(t.cmd)}
            className="h-7 rounded px-2 text-[12.5px] text-fg hover:bg-selected"
          >
            {t.text}
          </button>
        </span>
      ))}
      <span className="mx-1 h-5 w-px bg-line" />
      <button
        type="button" title="Cite a recorded source (or type [^)" aria-label="Cite"
        onMouseDown={(e) => e.preventDefault()}
        onClick={() => {
          const v = view();
          if (v) onCite(v);
        }}
        className="h-7 rounded px-2 text-[12.5px] text-fg hover:bg-selected"
      >
        Cite <Kbd>[^</Kbd>
      </button>
    </>
  );
}

// ---- Editor extensions -------------------------------------------------------

const remoteEdit = Annotation.define<boolean>();
const editable = new Compartment();
const editableWhen = (on: boolean) => [EditorView.editable.of(on), EditorState.readOnly.of(!on)];
const hasEffect = <T,>(u: ViewUpdate, eff: ReturnType<typeof StateEffect.define<T>>) =>
  u.transactions.some((tr) => tr.effects.some((e) => e.is(eff)));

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
const citationField = StateField.define<ReadonlyMap<string, Citation>>({
  create: () => new Map(),
  update: (v, tr) => tr.effects.find((e) => e.is(setCitations))?.value ?? v,
});
const citationState = (c?: Citation) => c?.health?.state ?? (c?.kind === "note" || c?.kind === "analyst" ? "analyst" : c ? "none" : "broken");

class CitationWidget extends WidgetType {
  readonly label: string;
  readonly c: Citation | undefined;
  constructor(label: string, c: Citation | undefined) { super(); this.label = label; this.c = c; }
  override eq(o: CitationWidget) {
    return o.label === this.label && o.c?.number === this.c?.number && citationState(o.c) === citationState(this.c) && o.c?.text === this.c?.text;
  }
  toDOM() {
    const el = Object.assign(document.createElement("span"), {
      className: "citation-mark cm-citation",
      textContent: this.c?.number ? String(this.c.number) : this.label,
      title: this.c?.text ?? "No source block for this mark yet",
    });
    el.dataset["state"] = citationState(this.c);
    // Which footnote it cites, to open in the viewer.
    if (this.c !== undefined) el.dataset["cite"] = this.c.id;
    return el;
  }
  override ignoreEvent() { return false; }
}

const reference = /\[\^([A-Za-z0-9][A-Za-z0-9_-]*)\](?!:)/g;
const definition = /^\[\^[A-Za-z0-9][A-Za-z0-9_-]*\]:/;
const HIDDEN = new Set(["HeaderMark", "EmphasisMark", "CodeMark", "StrikethroughMark"]);
const LINK_HIDDEN = new Set(["LinkMark", "URL", "LinkTitle"]);

const activeLines = (state: EditorState) => {
  const nums = new Set<number>();
  for (const r of state.selection.ranges) {
    for (let n = state.doc.lineAt(r.from).number; n <= state.doc.lineAt(r.to).number; n++) nums.add(n);
  }
  return nums;
};

const forLines = (doc: EditorState["doc"], from: number, to: number, fn: (line: { from: number; to: number; text: string }) => void) => {
  for (let p = from; p <= to; ) {
    const line = doc.lineAt(p);
    fn(line);
    p = line.to + 1;
  }
};

const livePreview = ViewPlugin.fromClass(
  class {
    decorations: DecorationSet;
    atomic: DecorationSet;
    constructor(view: EditorView) { ({ decorations: this.decorations, atomic: this.atomic } = this.build(view)); }
    update(u: ViewUpdate) {
      if (u.docChanged || u.selectionSet || u.viewportChanged || hasEffect(u, setCitations) || syntaxTree(u.startState) !== syntaxTree(u.state)) {
        ({ decorations: this.decorations, atomic: this.atomic } = this.build(u.view));
      }
    }
    build(view: EditorView) {
      const { state } = view;
      const active = activeLines(state);
      const citations = state.field(citationField);
      const isActive = (pos: number) => active.has(state.doc.lineAt(pos).number);
      const decos: Array<Range<Decoration>> = [];
      const atomic: Array<Range<Decoration>> = [];
      const markLines = (from: number, to: number, cls: string) =>
        forLines(state.doc, from, to, (l) => decos.push(Decoration.line({ class: cls }).range(l.from)));
      for (const { from, to } of view.visibleRanges) {
        syntaxTree(state).iterate({
          from, to,
          enter: (node) => {
            const name = node.name;
            if (/^ATXHeading[1-6]$/.test(name)) markLines(node.from, node.from, `cm-md-h${Math.min(Number(name.slice(-1)), 3)}`);
            else if (name === "Blockquote") markLines(node.from, node.to, "cm-md-quote");
            else if (name === "Table" || name === "FencedCode") { markLines(node.from, node.to, "cm-md-source"); return false; }
            else if (HIDDEN.has(name) && !isActive(node.from)) {
              const end = name === "HeaderMark" && state.doc.sliceString(node.to, node.to + 1) === " " ? node.to + 1 : node.to;
              if (end > node.from) decos.push(Decoration.replace({}).range(node.from, end));
            } else if (LINK_HIDDEN.has(name) && node.node.parent?.name === "Link" && !isActive(node.node.parent.from)) {
              decos.push(Decoration.replace({}).range(node.from, node.to));
            }
            return undefined;
          },
        });
        forLines(state.doc, from, to, (line) => {
          if (definition.test(line.text)) decos.push(Decoration.line({ class: "cm-md-footnote" }).range(line.from));
          else for (const m of line.text.matchAll(reference)) {
            const start = line.from + m.index;
            const deco = Decoration.replace({ widget: new CitationWidget(m[1]!, citations.get(m[1]!.toLowerCase())) }).range(start, start + m[0].length);
            decos.push(deco);
            atomic.push(deco);
          }
        });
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
    const mapped = ranges
      .map((r) => ({ ...r, from: tr.changes.mapPos(r.from, 1), to: tr.changes.mapPos(r.to, -1) }))
      .filter((r) => r.from < r.to);
    if (!tr.annotation(remoteEdit)) {
      // Typed here and not yet in a version.
      const at = new Date().toISOString();
      tr.changes.iterChangedRanges((_a, _b, fromB, toB) => {
        if (toB > fromB) mapped.push({ from: fromB, to: toB, author: { _tag: "Analyst" }, at, version: "" });
      });
    }
    return mapped;
  },
});

const setDevices = StateEffect.define<Readonly<Record<string, string>>>();
const devicesField = StateField.define<Readonly<Record<string, string>>>({
  create: () => ({}),
  update: (v, tr) => tr.effects.find((e) => e.is(setDevices))?.value ?? v,
});

class AuthorMark extends GutterMarker {
  readonly kind: string;
  readonly title: string;
  constructor(kind: string, title: string) { super(); this.kind = kind; this.title = title; }
  override eq(o: AuthorMark) { return o.kind === this.kind && o.title === this.title; }
  override toDOM() {
    const el = Object.assign(document.createElement("span"), { className: "margin-mark", title: this.title });
    el.dataset["mark"] = this.kind;
    return el;
  }
}
const authorshipGutter = gutter({
  class: "cm-authorship",
  lineMarker: (view, line) => {
    const found = marginMark(view.state.field(authorshipField), line.from, line.to);
    return found ? new AuthorMark(found.kind, markTitle(found.authors, found.at, view.state.field(devicesField))) : null;
  },
  lineMarkerChange: (u) => u.docChanged || hasEffect(u, setAuthorship) || hasEffect(u, setDevices),
});

// ---- Formatting commands & toolbar ------------------------------------------

const toggleWrap = (mark: string) => (view: EditorView) => {
  const { state } = view;
  const n = mark.length;
  view.dispatch(
    state.changeByRange((r) =>
      state.sliceDoc(r.from - n, r.from) === mark && state.sliceDoc(r.to, r.to + n) === mark
        ? { changes: [{ from: r.from - n, to: r.from }, { from: r.to, to: r.to + n }], range: EditorSelection.range(r.from - n, r.to - n) }
        : { changes: [{ from: r.from, insert: mark }, { from: r.to, insert: mark }], range: EditorSelection.range(r.from + n, r.to + n) },
    ),
    { userEvent: "input.format" },
  );
  return true;
};

const togglePrefix = (match: RegExp, insertFor: (i: number) => string, isSame: (t: string) => boolean = (t) => match.test(t)) => (view: EditorView) => {
  const lines = [...activeLines(view.state)].map((n) => view.state.doc.line(n));
  const all = lines.every((l) => isSame(l.text));
  const changes = view.state.changes(
    lines.map((l, i) => ({ from: l.from, to: l.from + (match.exec(l.text)?.[0].length ?? 0), insert: all ? "" : insertFor(i) })),
  );
  view.dispatch({ changes, selection: view.state.selection.map(changes, 1), userEvent: "input.format" });
  return true;
};

const insertTable = (view: EditorView) => {
  const line = view.state.doc.lineAt(view.state.selection.main.head);
  const lead = line.text.trim() ? "\n\n" : "";
  const cell = line.to + lead.length + 2;
  const changes = { from: line.to, insert: `${lead}| Column | Column |\n| --- | --- |\n|  |  |\n` };
  view.dispatch({ changes, selection: EditorSelection.range(cell, cell + "Column".length), userEvent: "input.format" });
  return true;
};

const insertLink = (view: EditorView) => {
  const r = view.state.selection.main;
  const text = view.state.sliceDoc(r.from, r.to) || "link";
  const address = "https://";
  const start = r.from + text.length + 3;
  const changes = { from: r.from, to: r.to, insert: `[${text}](${address})` };
  view.dispatch({ changes, selection: EditorSelection.range(start, start + address.length), userEvent: "input.format" });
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
  { label: "Table", text: "Table", cmd: insertTable, sep: true },
  { label: "Link", text: "Link", cmd: insertLink },
];
