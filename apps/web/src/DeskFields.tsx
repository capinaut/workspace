import { type KeyboardEvent, type ReactNode, useRef, useState } from "react";
import { addCitationProblem, citeOpenerBefore, type DraftEdits, type DraftEditsState, editKey, deskSourceLabel, verdictWord } from "@capinaut/client-runtime";
import { type Citation, type CitePick, Conviction, type DeskItem, type FieldCite, KillStatus, type Thesis, type ThesisEdit, type ThesisItems, Verdict } from "@capinaut/contracts";
import { CiteOver } from "./CitePicker.tsx";
import { Kbd } from "./components/Kbd.tsx";
import { KILL_STATUS, Question, SMALL } from "./ThesisParts.tsx";

// The fields of an item at the review desk, to edit (docs/ui/slice-3.md#3-go-through-the-draft-at-the-desk). Each
// reaches the draft file about a second after typing stops; ⏎ or Esc is done with the item.

/** What the fields need of the desk. */
export interface FieldDesk {
  readonly edits: DraftEdits;
  readonly waiting: DraftEditsState["waiting"];
  /** The Host is away: what's typed stays, and nothing more is. */
  readonly locked: boolean;
  readonly citations: ReadonlyArray<Citation>;
  /** The file the cite picker ranks for, once it's the draft. */
  readonly dossierId: string;
  readonly path: string | undefined;
  /** Writes the picked source's footnote in the draft. */
  readonly cite: (pick: CitePick) => Promise<{ readonly ok: true; readonly label: string } | { readonly ok: false; readonly error: Parameters<typeof addCitationProblem>[0] }>;
  readonly onDone: () => void;
  /** ⏎ when it does more than that: an answer goes on to the next item. */
  readonly onEnter?: () => void;
}

const INPUT = "w-full rounded border border-line bg-bg px-2.5 py-1.5 outline-none focus:border-analyst read-only:opacity-60";
const sameWords = (typed: string, value: string) => typed.replace(/\s+/g, " ").trim() === value;

/** ⏎ and Esc are done with the item; not while an input method is composing. */
const doneOn = (onDone: () => void, onEnter = onDone) => (event: KeyboardEvent) => {
  if (event.nativeEvent.isComposing || (event.key !== "Enter" && event.key !== "Escape") || event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return;
  event.preventDefault();
  event.stopPropagation();
  (event.key === "Enter" ? onEnter : onDone)();
};

function Labelled({ label, children, className = "" }: { label: string; children: ReactNode; className?: string }) {
  return (
    <label className={`block ${SMALL} ${className}`}>
      <span className="mb-1 block text-muted">{label}</span>
      {children}
    </label>
  );
}

/** One text of the fields. `edit` names it: the change that gives it a value. */
function TextField({
  desk,
  label,
  value,
  edit,
  long = false,
  first = false,
  onCite,
  placeholder,
}: {
  desk: FieldDesk;
  label: string;
  /** As it is in the file. */
  value: string;
  edit: (value: string) => ThesisEdit;
  long?: boolean;
  first?: boolean;
  /** `[^` was typed after this text. */
  onCite?: ((before: string) => void) | undefined;
  placeholder?: string;
}) {
  const entry = desk.waiting.get(editKey(edit("")));
  const [typed, setTyped] = useState(() => (entry === undefined ? undefined : "value" in entry.edit ? entry.edit.value : "answer" in entry.edit ? entry.edit.answer : undefined));
  // What's typed stays as typed until the file says something else than it did, and than this.
  const [was, setWas] = useState(value);
  if (entry === undefined && value !== was) {
    setWas(value);
    if (typed !== undefined && !sameWords(typed, value)) setTyped(undefined);
  }
  const type = (next: string, cursor: number | null) => {
    const opener = onCite !== undefined && cursor !== null && citeOpenerBefore(next, cursor);
    const text = opener ? next.slice(0, cursor - 2) + next.slice(cursor) : next;
    setTyped(text);
    if (text !== (typed ?? value)) desk.edits.typed(edit(text));
    if (opener) onCite(next.slice(0, cursor - 2));
  };
  const shared = {
    value: typed ?? value,
    readOnly: desk.locked,
    autoFocus: first,
    placeholder,
    "aria-invalid": entry?.problem !== undefined,
    onKeyDown: doneOn(desk.onDone, desk.onEnter),
  };
  return (
    <Labelled label={label}>
      {long ? (
        <textarea
          {...shared}
          rows={2}
          maxLength={4000}
          onFocus={(e) => first && e.target.setSelectionRange(e.target.value.length, e.target.value.length)}
          onChange={(e) => type(e.target.value, e.target.selectionStart)}
          className={`${INPUT} field-sizing-content min-h-16 resize-none font-read text-[17px] leading-[1.5]`}
        />
      ) : (
        <input {...shared} maxLength={200} onChange={(e) => type(e.target.value, null)} className={`${INPUT} h-8`} />
      )}
      {entry?.problem && <span className="mt-1 block text-broken">Not saved: {entry.problem}</span>}
    </Labelled>
  );
}

function Pick<A extends string>({
  desk,
  label,
  value,
  options,
  none,
  edit,
  first = false,
}: {
  desk: FieldDesk;
  label: string;
  value: A | undefined;
  options: ReadonlyArray<{ readonly value: A; readonly name: string }>;
  none: string;
  edit: (value: string) => ThesisEdit;
  first?: boolean;
}) {
  const problem = desk.waiting.get(editKey(edit("")))?.problem;
  return (
    <Labelled label={label}>
      <select
        value={value ?? ""}
        disabled={desk.locked}
        autoFocus={first}
        onKeyDown={doneOn(desk.onDone)}
        onChange={(e) => void desk.edits.made(edit(e.target.value))}
        className={`${INPUT} h-8 py-0`}
      >
        <option value="">{none}</option>
        {options.map((o) => (
          <option key={o.value} value={o.value}>
            {o.name}
          </option>
        ))}
      </select>
      {problem && <span className="mt-1 block text-broken">Not saved: {problem}</span>}
    </Labelled>
  );
}

type CiteOf = Extract<ThesisEdit, { _tag: "SetCites" }>["of"];

/** The sources a field cites: each can be taken off, and the cite picker adds one. `picking`: the text it was opened after. */
function Cites({
  desk,
  label = "Cites",
  of,
  cites,
  one = false,
  picking,
  onPicking,
}: {
  desk: FieldDesk;
  label?: string;
  of: CiteOf;
  cites: ReadonlyArray<FieldCite>;
  /** It takes one: a pick replaces it. */
  one?: boolean;
  picking: string | undefined;
  onPicking: (before: string | undefined) => void;
}) {
  const [problem, setProblem] = useState<string | undefined>();
  const [busy, setBusy] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  const labels = cites.map((c) => c.label);
  const set = (next: ReadonlyArray<string>) => desk.edits.made({ _tag: "SetCites", of, labels: [...next] });
  const close = () => {
    setProblem(undefined);
    onPicking(undefined);
    // Back to writing, where the picker was opened from.
    button.current?.closest("[data-desk-form]")?.querySelector<HTMLElement>("textarea, input")?.focus();
  };
  const pick = async (picked: CitePick) => {
    setBusy(true);
    setProblem(undefined);
    const added = await desk.cite(picked).catch(() => ({ ok: false as const, error: { _tag: "Defect" as const } }));
    setBusy(false);
    if (!added.ok) return setProblem(addCitationProblem(added.error));
    void set(one ? [added.label] : [...new Set([...labels, added.label])]);
    close();
  };
  return (
    <div className={SMALL}>
      <span className="mb-1 block text-muted">{label}</span>
      <div className="flex flex-wrap items-center gap-1.5">
        {cites.map(({ label }, i) => {
          const citation = desk.citations.find((c) => c.id === label);
          const title = citation === undefined ? `${label}: no such footnote` : deskSourceLabel(citation).title;
          return (
            <span key={i} className="flex h-7 max-w-72 items-center gap-1.5 rounded border border-line bg-panel pl-2" title={citation?.text}>
              <span className="font-mono text-[11.5px] font-semibold">{citation?.number || "–"}</span>
              <span className={`truncate ${citation === undefined ? "text-broken" : ""}`}>{title}</span>
              <button
                type="button"
                disabled={desk.locked}
                onClick={() => void set(labels.filter((_, at) => at !== i))}
                aria-label={`Take off ${title}`}
                className="h-full px-1.5 text-muted hover:text-fg"
              >
                ×
              </button>
            </span>
          );
        })}
        <button
          ref={button}
          type="button"
          disabled={desk.locked}
          onClick={() => onPicking("")}
          className="flex h-7 items-center gap-1.5 rounded border border-line bg-bg px-2 hover:bg-selected disabled:opacity-60"
        >
          {one && cites.length > 0 ? "Cite another" : "Cite"} {!one && <Kbd>[^</Kbd>}
        </button>
      </div>
      {picking !== undefined && (
        <CiteOver
          ask={{ dossierId: desk.dossierId, ...(desk.path !== undefined ? { path: desk.path } : {}), before: picking }}
          onPick={(picked) => void pick(picked)}
          onClose={close}
          problem={problem}
          busy={busy}
        />
      )}
    </div>
  );
}

const options = <A extends string>(values: ReadonlyArray<A>, name: (value: A) => string) => values.map((value) => ({ value, name: name(value) }));
const capitalised = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);
const VERDICTS = options(Verdict.literals, verdictWord);
const CONVICTIONS = options(Conviction.literals, capitalised);
const STATUSES = options(KillStatus.literals, (s) => KILL_STATUS[s].word);

const LISTS: Partial<Record<DeskItem["kind"], { readonly list: ThesisItems; readonly label: string }>> = {
  pillar: { list: "pillars", label: "What has to stay true" },
  killCriterion: { list: "killCriteria", label: "What would make you sell" },
  catalyst: { list: "catalysts", label: "What you expect to happen" },
};
/** The list an item is in, for one that can be added and removed. */
export const listOf = (item: DeskItem) => LISTS[item.kind]?.list;

/** The fields of the item in view. `thesis` is the file's, `now` has what's on its way too. */
export function ItemFields({ item, thesis, now, desk }: { item: DeskItem; thesis: Thesis; now: Thesis; desk: FieldDesk }) {
  const [picking, setPicking] = useState<{ readonly of: string; readonly before: string } | undefined>();
  const picker = (of: string) => ({ picking: picking?.of === of ? picking.before : undefined, onPicking: (before: string | undefined) => setPicking(before === undefined ? undefined : { of, before }) });
  const opens = (of: string) => (before: string) => setPicking({ of, before });
  const field = (name: Extract<ThesisEdit, { _tag: "SetField" }>["field"]) => (value: string): ThesisEdit => ({ _tag: "SetField", field: name, value });
  switch (item.kind) {
    case "question": {
      const question = thesis.questions.find((q) => q.id === item.id);
      if (question === undefined) return null;
      return (
        <div className="font-ui text-[15px] leading-normal">
          <Question question={question} answering text="" reading={undefined} />
          <div className="mt-2">
            <TextField
              desk={desk}
              label="Your answer"
              value={question.answer?.text ?? ""}
              edit={(answer) => ({ _tag: "SetAnswer", id: question.id, answer })}
              long
              first
              placeholder="What you know or decide. It’s kept with the Thesis."
            />
          </div>
        </div>
      );
    }
    case "verdict":
      return (
        <div data-desk-form className="grid max-w-md grid-cols-2 gap-3">
          <Pick desk={desk} first label="Verdict" value={now.verdict} options={VERDICTS} none="No verdict" edit={field("verdict")} />
          <Pick desk={desk} label="Conviction" value={now.conviction} options={CONVICTIONS} none="None given" edit={field("conviction")} />
        </div>
      );
    case "objection":
      return (
        <div data-desk-form className="space-y-3">
          <TextField desk={desk} first long label="The strongest objection" value={thesis.objection?.text.text ?? ""} edit={field("objection")} onCite={opens("objection")} />
          {now.objection && <Cites desk={desk} of="objection" cites={now.objection.cites} {...picker("objection")} />}
        </div>
      );
    case "valuation": {
      const { method, fairValue, price, cites } = thesis.valuation ?? { cites: [] };
      const none = now.valuation?.fairValue === null;
      return (
        <div data-desk-form className="space-y-4">
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            {!none && (
              <>
                <TextField desk={desk} first label="Fair value, low" value={fairValue?.low?.text ?? ""} edit={field("low")} />
                <TextField desk={desk} label="High" value={fairValue?.high?.text ?? ""} edit={field("high")} />
                <TextField desk={desk} label="Currency" value={fairValue?.currency ?? ""} edit={field("currency")} placeholder="EUR" />
                <TextField desk={desk} label="Per" value={fairValue?.per ?? ""} edit={field("per")} placeholder="share" />
              </>
            )}
          </div>
          <label className={`flex items-center gap-2 ${SMALL}`}>
            <input type="checkbox" checked={none} disabled={desk.locked} onChange={(e) => void desk.edits.made({ _tag: "SetNoFairValue", none: e.target.checked })} onKeyDown={doneOn(desk.onDone)} />
            No fair value: the reason is in the full case
          </label>
          <TextField desk={desk} long label="How it was worked out" value={method?.text ?? ""} edit={field("method")} onCite={opens("valuation")} />
          <Cites desk={desk} of="valuation" cites={now.valuation?.cites ?? cites} {...picker("valuation")} />
          <div className="grid grid-cols-3 gap-3 border-t border-line pt-4">
            <TextField desk={desk} label="Price it was written at" value={price?.value.text ?? ""} edit={field("price")} />
            <TextField desk={desk} label="Currency" value={price?.currency ?? ""} edit={field("priceCurrency")} placeholder="EUR" />
            <TextField desk={desk} label="Date" value={price?.date ?? ""} edit={field("priceDate")} placeholder="2027-01-04" />
          </div>
          {now.valuation?.price && <Cites desk={desk} one label="The price’s source" of="price" cites={now.valuation.price.cites} {...picker("price")} />}
        </div>
      );
    }
    case "pillar":
    case "killCriterion":
    case "catalyst": {
      const { list, label } = LISTS[item.kind]!;
      const id = item.id ?? "";
      const inFile = thesis[list].find((x) => x.id === id);
      const shown = now[list].find((x) => x.id === id);
      const criterion = now.killCriteria.find((x) => list === "killCriteria" && x.id === id);
      const catalyst = thesis.catalysts.find((x) => list === "catalysts" && x.id === id);
      const edit = (name: "text" | "status" | "expected") => (value: string): ThesisEdit => ({ _tag: "SetItem", list, id, field: name, value });
      return (
        <div data-desk-form className="space-y-3">
          <TextField desk={desk} first long label={label} value={inFile?.text.text ?? ""} edit={edit("text")} onCite={opens(id)} />
          {list === "killCriteria" && (
            <div className="max-w-52">
              <Pick desk={desk} label="Status" value={criterion?.status} options={STATUSES} none="No status" edit={edit("status")} />
            </div>
          )}
          {list === "catalysts" && (
            <div className="max-w-72">
              <TextField desk={desk} label="Expected: a date, a month or your own words" value={catalyst?.expected ?? ""} edit={edit("expected")} placeholder="2027-02-11" />
            </div>
          )}
          <Cites desk={desk} of={{ list, id }} cites={shown?.cites ?? []} {...picker(id)} />
        </div>
      );
    }
    default:
      return null;
  }
}
