import { EditorSelection, EditorState, type Extension, StateField, type Text, type Transaction } from "@codemirror/state";
import { Decoration, type DecorationSet, EditorView } from "@codemirror/view";

// Editing one part of a text with the rest of it hidden (docs/ui/slice-3.md#3-go-through-the-draft-at-the-desk): the
// editor still holds the whole text, so saving and changes made elsewhere work as they do for a note.

interface Part {
  readonly from: number;
  readonly to: number;
}

/** The last place the cursor can be in the part: before the line break that what's hidden after it starts on. */
const endOf = (length: number, { from, to }: Part) => (to < length ? Math.max(from, to - 1) : to);

/** After the part's last words. */
export const lastWritten = (text: string, part: Part): number => part.from + text.slice(part.from, endOf(text.length, part)).trimEnd().length;

const hidden = (doc: Text, { from, to }: Part) =>
  Decoration.set([
    ...(from > 1 ? [Decoration.replace({ block: true }).range(0, from - 1)] : []),
    ...(to < doc.length ? [Decoration.replace({ block: true }).range(to, doc.length)] : []),
  ]);

/** Shows only `part`, which starts and ends at line starts (or the text's end), and lets only it be changed and selected. `isRemote`: a change made elsewhere, which can be anywhere. */
export const onlyPart = (part: Part, isRemote: (tr: Transaction) => boolean): Extension => {
  const shown = StateField.define<Part & { readonly rest: DecorationSet }>({
    create: (state) => ({ ...part, rest: hidden(state.doc, part) }),
    update: (now, tr) => {
      if (!tr.docChanged) return now;
      // What's typed at its ends is in it; what's put in there by others isn't.
      const next = { from: tr.changes.mapPos(now.from, isRemote(tr) ? 1 : -1), to: tr.changes.mapPos(now.to, isRemote(tr) ? -1 : 1) };
      return { ...next, rest: hidden(tr.newDoc, next) };
    },
    provide: (field) => [EditorView.decorations.from(field, ({ rest }) => rest), EditorView.atomicRanges.of((view) => view.state.field(field).rest)],
  });
  return [
    shown,
    EditorState.changeFilter.of((tr) => {
      if (isRemote(tr)) return true;
      const now = tr.startState.field(shown);
      let inside = true;
      tr.changes.iterChangedRanges((from, to) => {
        if (from < now.from || to > endOf(tr.startState.doc.length, now)) inside = false;
      });
      return inside;
    }),
    EditorState.transactionFilter.of((tr) => {
      if (isRemote(tr) || (!tr.docChanged && tr.selection === undefined)) return tr;
      const before = tr.startState.field(shown);
      const now = { from: tr.changes.mapPos(before.from, -1), to: tr.changes.mapPos(before.to, 1) };
      const last = endOf(tr.newDoc.length, now);
      const within = (at: number) => Math.min(last, Math.max(now.from, at));
      const { ranges, mainIndex } = tr.newSelection;
      if (ranges.every((r) => within(r.anchor) === r.anchor && within(r.head) === r.head)) return tr;
      return [tr, { selection: EditorSelection.create(ranges.map((r) => EditorSelection.range(within(r.anchor), within(r.head))), mainIndex), sequential: true }];
    }),
  ];
};
