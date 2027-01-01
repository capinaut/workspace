import { type ReactNode, useCallback, useEffect, useRef, useState } from "react";
import { fieldNoteKind, fieldNoteWhen, ownNoteProblem, privateCitedLine } from "@capinaut/client-runtime";
import {
  ANALYST_NOTES, type AnalystNoteSummary, type CreateAnalystNotePayload, type FieldNoteSummary, isFieldNote, isMandatePath, latestFirst, type NoteCompany, type NoteView,
} from "@capinaut/contracts";
import { Kbd } from "./components/Kbd.tsx";
import { NeedsALook } from "./components/NeedsALook.tsx";
import { useConnection, useWatch } from "./connection.tsx";
import { useCapture } from "./capture.ts";
import { formatDay } from "./format.ts";
import { historyQuery } from "./History.tsx";
import { paletteKey } from "./keys.ts";
import { Link } from "./NoteBanners.tsx";
import { dossierPath, navigate, notePath } from "./router.ts";

// The analyst's own notes (docs/ui/slice-2.md#8-analyst-notes-and-the-librarys-notes-list):
// Your notes on a Dossier, with its Field Notes; the Library's Notes; and what
// the meta line adds on a note only the analyst writes: its companies, or a
// Field Note's kind, day and Private switch; and Delete.

export const useAnalystNotes = () => useWatch((c) => c.watchAnalystNotes(), "analyst-notes").state.value;

/** Makes an Analyst note and opens it, ready to write. `create` gives why it wasn't made, or undefined once it's open. */
export const useNewAnalystNote = () => {
  const connection = useConnection();
  return useCallback(
    async (input: Omit<CreateAnalystNotePayload, "requestId">): Promise<string | undefined> => {
      try {
        const made = await connection.createAnalystNote(input);
        if (!made.ok) return ownNoteProblem(made.error);
        navigate(notePath(ANALYST_NOTES, made.value.path));
        return undefined;
      } catch {
        return ownNoteProblem({ _tag: "Defect" });
      }
    },
    [connection],
  );
};

function NewNoteButton({ companies }: { companies: ReadonlyArray<string> }) {
  const create = useNewAnalystNote();
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | undefined>(undefined);
  const live = useRef(true);
  useEffect(() => {
    live.current = true;
    return () => {
      live.current = false;
    };
  }, []);
  const make = async () => {
    setBusy(true);
    setProblem(undefined);
    const why = await create({ companies: [...companies] });
    if (!live.current) return;
    setBusy(false);
    setProblem(why);
  };
  return (
    <span className="flex items-center gap-3">
      {problem !== undefined && <span className="text-[12.5px] text-broken">{problem}</span>}
      <button
        type="button"
        onClick={() => void make()}
        disabled={busy}
        className="flex h-7 shrink-0 items-center rounded border border-line bg-panel px-2.5 hover:bg-selected disabled:opacity-60"
      >
        {busy ? "Creating…" : "New Analyst note"}
      </button>
    </span>
  );
}

/** On a Dossier's Evidence tab: the Analyst notes that name the company, and its Field Notes. */
export function YourNotes({
  dossierId,
  name,
  notes,
  fieldNotes,
}: {
  dossierId: string;
  name: string;
  notes: ReadonlyArray<AnalystNoteSummary>;
  fieldNotes: ReadonlyArray<FieldNoteSummary>;
}) {
  const capture = useCapture();
  return (
    <section className="mt-10 max-w-5xl" aria-label="Your notes">
      <div className="mb-2 flex items-center justify-between gap-4">
        <h2 className="text-[14px] font-semibold">Your notes</h2>
        <span className="flex items-center gap-2">
          <button type="button" onClick={capture} className="flex h-7 shrink-0 items-center gap-2 rounded border border-line bg-panel px-2.5 hover:bg-selected">
            New Field Note <Kbd>N</Kbd>
          </button>
          <NewNoteButton companies={[dossierId]} />
        </span>
      </div>
      {notes.length === 0 && fieldNotes.length === 0 ? (
        <p className="text-muted">
          None on {name} yet. Write what you make of the evidence, or a Field Note from a call or visit; sessions can read your notes, unless a Field Note is private, but never change them.
        </p>
      ) : (
        <NoteTable notes={notes} fieldNotes={fieldNotes} besides={dossierId} />
      )}
    </section>
  );
}

/** The Library's Notes: every Analyst note, newest first. */
export function LibraryNotes() {
  const view = useAnalystNotes();
  if (view === undefined) return null;
  return (
    <div className="max-w-5xl px-6 py-5">
      <div className="mb-3 flex items-center justify-between gap-4">
        <h1 className="text-[15px] font-semibold">Notes</h1>
        <NewNoteButton companies={[]} />
      </div>
      {view.notes.length === 0 ? (
        <p className="max-w-md text-muted">No Analyst notes yet. Yours show here, newest first, whether they’re about one company, several or none.</p>
      ) : (
        <NoteTable notes={view.notes} />
      )}
    </div>
  );
}

/**
 * `besides`: the company whose list this is, which goes without saying. `fieldNotes`: its Field Notes,
 * in with the others by the day they happened.
 */
function NoteTable({ notes, fieldNotes = [], besides }: { notes: ReadonlyArray<AnalystNoteSummary>; fieldNotes?: ReadonlyArray<FieldNoteSummary>; besides?: string }) {
  const rows = [
    ...notes.map((note) => ({ note, field: undefined, at: note.writtenAt })),
    ...fieldNotes.map((note) => ({ note, field: note, at: note.date === undefined ? note.writtenAt : `${note.date}T12:00:00` })),
  ].sort((a, b) => latestFirst(a.note, b.note));
  return (
    <table className="w-full border-collapse text-left">
      <thead>
        <tr className="border-b border-line text-[11px] uppercase tracking-wide text-muted">
          <th className="py-1.5 pr-4 font-medium">Note</th>
          {besides !== undefined && <th className="py-1.5 pr-4 font-medium">Kind</th>}
          <th className="py-1.5 pr-4 font-medium">{besides === undefined ? "Companies" : "Also about"}</th>
          <th className="py-1.5 pr-4 text-right font-medium">Citations</th>
          <th className="py-1.5 pr-4 font-medium">Needs a look</th>
          <th className="py-1.5 font-medium">{besides === undefined ? "Written" : "Date"}</th>
        </tr>
      </thead>
      <tbody>
        {rows.map(({ note, field, at }) => (
          <tr key={note.path} className="border-b border-line">
            <td className="max-w-96 py-2 pr-4 align-top">
              <span className="flex gap-2">
                <span className="text-analyst" title={field ? "Your Field Note" : "Your note"} aria-hidden>
                  ✎
                </span>
                <span className="min-w-0 truncate" title={note.path}>
                  <Link to={notePath(field?.dossierId ?? ANALYST_NOTES, note.path)}>{note.title}</Link>
                </span>
                {field?.private && <PrivateTag />}
              </span>
            </td>
            {besides !== undefined && <td className="py-2 pr-4 align-top whitespace-nowrap text-muted">{field ? fieldNoteKind(field.type) : "Analyst note"}</td>}
            <td className="py-2 pr-4 align-top text-muted">
              {("companies" in note ? note.companies : [])
                .filter((c) => c.dossierId !== besides)
                .map((c) => c.name)
                .join(", ") || "—"}
            </td>
            <td className="py-2 pr-4 text-right align-top font-mono">{note.citationCount}</td>
            <NeedsALook health={note.health} />
            <td className="py-2 align-top whitespace-nowrap text-muted">{formatDay(at)}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

/** On a Field Note that's never sent to the agent. */
export const PrivateTag = () => (
  <span className="shrink-0 rounded border border-analyst/50 px-1.5 text-[11px] leading-[1.6] text-analyst" title="Never sent to the agent: a session’s calls that would read it are refused. A script a session runs isn’t checked.">
    Private
  </span>
);

/** Whether a Field Note is private: never sent to the agent. */
export function PrivateSwitch({ on, disabled = false, onChange }: { on: boolean; disabled?: boolean; onChange: (on: boolean) => void }) {
  return (
    <button type="button" role="switch" aria-checked={on} disabled={disabled} onClick={() => onChange(!on)} className="flex h-6 items-center gap-2 text-fg disabled:opacity-60">
      <span className={`flex h-4 w-7 items-center rounded-full border border-line p-px ${on ? "bg-accent" : "bg-panel-2"}`} aria-hidden>
        <span className={`size-3 rounded-full bg-bg shadow transition-transform ${on ? "translate-x-3" : ""}`} />
      </span>
      Never send to the agent
    </button>
  );
}

type Run = (command: () => Promise<{ readonly ok: true } | { readonly ok: false; readonly error: { readonly _tag: string } }>) => void;
interface MetaProps {
  readonly note: NoteView;
  /** The editor has typing on its way, which Delete waits for. */
  readonly saving?: boolean;
  readonly onHistory?: () => void;
}

/** What only the analyst's own notes have on the meta line, in the reading view and over the editor; nothing on another note. */
export function OwnNoteMeta(props: MetaProps) {
  const connection = useConnection();
  const { note } = props;
  if (note.removed) return null;
  if (note.fieldNote !== undefined) return <FieldNoteMeta {...props} info={note.fieldNote} />;
  if (isMandatePath(note.path)) return <MetaLine {...props}>{() => <span className="text-analyst">✎ Your Mandate</span>}</MetaLine>;
  if (note.companies === undefined) return null;
  const companies = note.companies;
  const set = (run: Run, next: ReadonlyArray<NoteCompany>) => run(() => connection.setNoteCompanies({ path: note.path, base: note.version, companies: next.map((c) => c.dossierId) }));
  return (
    <MetaLine {...props} remove={() => connection.deleteAnalystNote(note.path)}>
      {(run, busy) => (
        <>
          <span className="text-analyst">✎ Your note</span>
          <span>{companies.length === 0 ? "about no company" : "about"}</span>
          {companies.map((company) => (
            <span key={company.dossierId} className="flex h-6 items-center gap-1 rounded border border-line bg-panel pl-1.5">
              {company.noDossier ? <span title="No Dossier on this Host">{company.name}</span> : <Link to={dossierPath(company.dossierId)}>{company.name}</Link>}
              <button
                type="button"
                onClick={() => set(run, companies.filter((c) => c !== company))}
                disabled={busy}
                className="h-full px-1.5 hover:text-fg"
                aria-label={`Take out ${company.name}`}
                title={`Take out ${company.name}`}
              >
                ×
              </button>
            </span>
          ))}
          <AddCompany named={companies} disabled={busy} onAdd={(company) => set(run, [...companies, company])} />
        </>
      )}
    </MetaLine>
  );
}

/** A Field Note's kind and when it happened, and its Private switch, which moves the file. */
function FieldNoteMeta({ info, ...props }: MetaProps & { info: NonNullable<NoteView["fieldNote"]> }) {
  const connection = useConnection();
  const { dossierId, path } = props.note;
  const when = fieldNoteWhen(info);
  const cited = info.private ? privateCitedLine(info.citedBy) : undefined;
  return (
    <MetaLine {...props} remove={() => connection.deleteFieldNote(dossierId, path)} below={cited !== undefined && <p className="mt-1.5">{cited}</p>}>
      {(run, busy) => (
        <>
          <span className="text-analyst">✎ Your Field Note</span>
          {info.type !== undefined && <span>· {fieldNoteKind(info.type)}</span>}
          {when !== undefined && <span>· {when}</span>}
          {info.private && <PrivateTag />}
          <PrivateSwitch on={info.private} disabled={busy} onChange={(on) => run(() => connection.setPrivate(dossierId, path, on))} />
        </>
      )}
    </MetaLine>
  );
}

/** The meta line of a note only the analyst writes: what `children` shows, then History and Delete, which asks first. */
function MetaLine({
  note,
  saving = false,
  onHistory,
  remove,
  below,
  children,
}: MetaProps & { /** Deletes it; without one, it isn't deleted here. */ remove?: Parameters<Run>[0]; below?: ReactNode; children: (run: Run, busy: boolean) => ReactNode }) {
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | undefined>(undefined);
  // Esc cancels the question first, wherever the focus is, but not from a dialog over it.
  useEffect(() => {
    if (!asking) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || (event.target instanceof Element && event.target.closest('[role="dialog"]'))) return;
      event.preventDefault();
      // A fix waiting under it listens on the window too.
      event.stopImmediatePropagation();
      setAsking(false);
    };
    window.addEventListener("keydown", onKey, { capture: true });
    return () => window.removeEventListener("keydown", onKey, { capture: true });
  }, [asking]);

  const send = async (command: Parameters<Run>[0]) => {
    setBusy(true);
    setProblem(undefined);
    try {
      const result = await command();
      if (!result.ok) setProblem(ownNoteProblem(result.error));
    } catch {
      setProblem(ownNoteProblem({ _tag: "Defect" }));
    } finally {
      setBusy(false);
    }
  };
  const run: Run = (command) => void send(command);

  return (
    <div className="mb-5 text-[12.5px] text-muted">
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1.5">
        {children(run, busy)}
        <span className="ml-auto flex gap-2">
          {onHistory && (
            <button type="button" onClick={onHistory} className="flex h-6 items-center rounded border border-line bg-bg px-2 text-fg hover:bg-selected">
              History
            </button>
          )}
          {remove && (
            <button
              type="button"
              onClick={() => setAsking(true)}
              disabled={busy || asking}
              className="flex h-6 items-center rounded border border-line bg-bg px-2 text-fg hover:bg-selected disabled:opacity-60"
            >
              Delete…
            </button>
          )}
        </span>
      </div>
      {asking && remove && (
        <div
          role="alertdialog"
          aria-label="Delete this note?"
          className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-2 rounded border border-line bg-panel px-3 py-2"
        >
          <span className="min-w-0 flex-1 text-fg">Delete this note? Its text stays in History: {paletteKey} still finds it, and you can restore the file.</span>
          <button type="button" autoFocus onClick={() => setAsking(false)} className="h-6 rounded border border-line bg-bg px-2 text-fg hover:bg-selected">
            Keep it
          </button>
          {/* The last words typed are saved first, so Restore has them. */}
          <button type="button" onClick={() => run(remove)} disabled={busy || saving} className="h-6 rounded border border-line bg-bg px-2 text-broken hover:bg-selected disabled:opacity-60">
            {saving ? "Saving…" : "Delete"}
          </button>
        </div>
      )}
      {below}
      {problem !== undefined && <p className="mt-1.5 text-broken">{problem}</p>}
    </div>
  );
}

/** Adds one of the companies with a Dossier here. */
function AddCompany({ named, disabled, onAdd }: { named: ReadonlyArray<NoteCompany>; disabled: boolean; onAdd: (company: NoteCompany) => void }) {
  const [open, setOpen] = useState(false);
  return (
    <span className="relative">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        disabled={disabled}
        aria-expanded={open}
        className="flex h-6 items-center rounded border border-dashed border-line px-2 hover:text-fg disabled:opacity-60"
      >
        + Company
      </button>
      {open && (
        <CompanyList
          named={named}
          onClose={() => setOpen(false)}
          onAdd={(company) => {
            setOpen(false);
            onAdd(company);
          }}
        />
      )}
    </span>
  );
}

function CompanyList({ named, onClose, onAdd }: { named: ReadonlyArray<NoteCompany>; onClose: () => void; onAdd: (company: NoteCompany) => void }) {
  const all = useAnalystNotes()?.companies;
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState(0);
  const box = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => input.current?.focus(), []);
  useEffect(() => {
    const outside = (event: MouseEvent) => {
      if (event.target instanceof Node && !box.current?.parentElement?.contains(event.target)) onClose();
    };
    document.addEventListener("mousedown", outside);
    return () => document.removeEventListener("mousedown", outside);
  }, [onClose]);
  const q = query.trim().toLowerCase();
  const choices = (all ?? []).filter((c) => !named.some((n) => n.dossierId === c.dossierId) && `${c.dossierId} ${c.name}`.toLowerCase().includes(q));
  const active = Math.min(selected, Math.max(0, choices.length - 1));
  useEffect(() => {
    box.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: "nearest" });
  }, [active]);
  const onKeyDown = (event: React.KeyboardEvent) => {
    if (event.key === "Escape") onClose();
    else if (event.key === "ArrowDown") setSelected(Math.max(0, Math.min(active + 1, choices.length - 1)));
    else if (event.key === "ArrowUp") setSelected(Math.max(active - 1, 0));
    else if (event.key === "Enter" && choices[active] !== undefined) onAdd(choices[active]);
    else return;
    event.preventDefault();
    event.stopPropagation();
  };
  return (
    <div ref={box} role="dialog" aria-label="Add a company" onKeyDown={onKeyDown} className="absolute top-7 left-0 z-20 w-72 rounded border border-line bg-bg text-fg shadow-lg">
      <div className="flex items-center gap-2 border-b border-line px-2">
        <input
          ref={input}
          value={query}
          onChange={(event) => {
            setQuery(event.target.value);
            setSelected(0);
          }}
          placeholder="A company with a Dossier"
          aria-label="Company"
          className="h-8 min-w-0 flex-1 bg-transparent outline-none placeholder:text-muted"
        />
        <Kbd>Esc</Kbd>
      </div>
      <div className="max-h-56 overflow-auto py-1">
        {all !== undefined && choices.length === 0 && (
          <p className="px-2 py-1 text-muted">{q === "" ? "No other company has a Dossier here." : `No Dossier matches “${query.trim()}”.`}</p>
        )}
        {choices.map((company, index) => (
          <button
            key={company.dossierId}
            type="button"
            onMouseMove={() => setSelected(index)}
            onClick={() => onAdd(company)}
            aria-selected={index === active}
            className={`flex w-full items-baseline gap-2 px-2 py-1 text-left ${index === active ? "bg-selected" : ""}`}
          >
            <span className="w-14 shrink-0 truncate font-mono text-[11.5px] text-muted">{company.dossierId}</span>
            <span className="truncate">{company.name}</span>
          </button>
        ))}
      </div>
    </div>
  );
}

/** Whether only the analyst writes the note: an Analyst note or a Field Note. */
export const isOwn = ({ dossierId, path }: Pick<NoteView, "dossierId" | "path">) => dossierId === ANALYST_NOTES || isFieldNote(path);

/** Whether an address opens one of the analyst's own notes in the editor: not when it asks for a citation or History, which open beside the reading view. */
export const opensToWrite = (note: Pick<NoteView, "dossierId" | "path">, search: string) => isOwn(note) && search === "";

/** History of one of the analyst's own notes, from its editor. */
export const ownHistoryPath = (note: Pick<NoteView, "dossierId" | "path">) => notePath(note.dossierId, note.path) + historyQuery();
