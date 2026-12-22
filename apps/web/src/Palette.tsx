import { useEffect, useRef, useState } from "react";
import { fieldNoteKind, findYourNotes, paletteNotes, type FoundYourNote } from "@capinaut/client-runtime";
import { ANALYST_NOTES, type CompanyMatch, type FindCompanyResult } from "@capinaut/contracts";
import { useAnalystNotes, useNewAnalystNote } from "./AnalystNotes.tsx";
import { useCapture } from "./capture.ts";
import { Kbd } from "./components/Kbd.tsx";
import { useConnection, useWatch } from "./connection.tsx";
import { dossierPath, navigate, notePath } from "./router.ts";

type Search =
  | { readonly kind: "idle" }
  | { readonly kind: "searching" }
  | { readonly kind: "found"; readonly result: FindCompanyResult }
  | { readonly kind: "failed"; readonly message: string };

type Item =
  | { readonly kind: "company"; readonly match: CompanyMatch }
  | { readonly kind: "note"; readonly found: FoundYourNote }
  | { readonly kind: "more-notes"; readonly count: number }
  | { readonly kind: "new-note" }
  | { readonly kind: "new-field-note" };

const NEW_NOTE = "new analyst note";
const NEW_FIELD_NOTE = "new field note";

/**
 * ⌘K: find a company through the Host's gateway, then open its Dossier or
 * create one; find an Analyst note or a Field Note, deleted ones too; or
 * start a new one.
 * Sessions and the other commands join the palette later.
 */
export function Palette({ onClose }: { onClose: () => void }) {
  const connection = useConnection();
  const [query, setQuery] = useState("");
  const [search, setSearch] = useState<Search>({ kind: "idle" });
  // The analyst's own move; until then the first item is selected, once the companies are in.
  const [moved, setMoved] = useState<number | undefined>(undefined);
  const notes = useAnalystNotes();
  const fieldNotes = useWatch((c) => c.watchFieldNotes(), "field-notes").state.value;
  const capture = useCapture();
  const [allNotes, setAllNotes] = useState(false);
  const createNote = useNewAnalystNote();
  const [creatingNote, setCreatingNote] = useState(false);
  const [creating, setCreating] = useState<string | undefined>();
  const [createError, setCreateError] = useState<string | undefined>();
  const input = useRef<HTMLInputElement>(null);

  useEffect(() => {
    input.current?.focus();
  }, []);

  useEffect(() => {
    const q = query.trim();
    if (q.length < 2) {
      setSearch({ kind: "idle" });
      return;
    }
    let current = true;
    setSearch({ kind: "searching" });
    const timer = setTimeout(() => {
      void connection.findCompany(q).then((result) => {
        if (!current) return;
        // The companies come in above the notes: what was moved to stays selected.
        const above = result.ok ? result.value.matches.length : 0;
        setMoved((at) => (at === undefined ? undefined : at + above));
        if (result.ok) setSearch({ kind: "found", result: result.value });
        else setSearch({ kind: "failed", message: describeError(result.error) });
      });
    }, 200);
    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [connection, query]);

  const matches = search.kind === "found" ? search.result.matches : [];
  const typed = query.trim().toLowerCase();
  const found = paletteNotes(findYourNotes(notes, fieldNotes, query), allNotes);
  const asks = (command: string) => typed === "" || typed.split(/\s+/).every((word) => command.includes(word));
  const items: ReadonlyArray<Item> = [
    ...matches.map((match) => ({ kind: "company" as const, match })),
    ...found.shown.map((note) => ({ kind: "note" as const, found: note })),
    ...(found.more > 0 ? [{ kind: "more-notes" as const, count: found.more }] : []),
    ...(asks(NEW_FIELD_NOTE) ? [{ kind: "new-field-note" as const }] : []),
    ...(asks(NEW_NOTE) ? [{ kind: "new-note" as const }] : []),
  ];
  const selected = Math.min(moved ?? 0, Math.max(0, items.length - 1));
  // A company typed and entered quickly mustn't open a note that was found first.
  const settled = moved !== undefined || (search.kind !== "searching" && (typed.length < 2 || search.kind !== "idle"));
  const busy = creating !== undefined || creatingNote;
  // Moved to with the arrow keys, past what shows of the list.
  const list = useRef<HTMLDivElement>(null);
  useEffect(() => {
    // In braces: scrollIntoView returns a Promise in newer browsers, which React would call as the effect's cleanup.
    list.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: "nearest" });
  }, [selected]);

  const choose = async (match: CompanyMatch) => {
    if (match.dossierId !== undefined) {
      navigate(dossierPath(match.dossierId));
      onClose();
      return;
    }
    setCreating(match.issuerId);
    setCreateError(undefined);
    const result = await connection.createDossier({ issuerId: match.issuerId, listingId: match.listings[0]?.listingId });
    setCreating(undefined);
    if (result.ok) {
      navigate(dossierPath(result.value.dossierId));
      onClose();
    } else {
      setCreateError(`Couldn’t create the Dossier: ${describeError(result.error)}`);
    }
  };

  const newNote = async () => {
    setCreatingNote(true);
    setCreateError(undefined);
    const problem = await createNote({ companies: [] });
    setCreatingNote(false);
    if (problem === undefined) onClose();
    else setCreateError(`Couldn’t create the note: ${problem}`);
  };
  const run = (item: Item) => {
    if (busy) return;
    if (item.kind === "company") void choose(item.match);
    else if (item.kind === "new-note") void newNote();
    else if (item.kind === "new-field-note") {
      onClose();
      capture();
    }
    else if (item.kind === "more-notes") {
      // The first of those that now show takes its place.
      setMoved(selected);
      setAllNotes(true);
      input.current?.focus();
    }
    else {
      navigate(notePath(item.found.kind === "field" ? item.found.note.dossierId : ANALYST_NOTES, item.found.note.path));
      onClose();
    }
  };

  const onKeyDown = (event: React.KeyboardEvent) => {
    if (event.key === "Escape") {
      // Only the palette closes, not what's open under it.
      event.preventDefault();
      event.stopPropagation();
      onClose();
    }
    else if (event.key === "ArrowDown") {
      event.preventDefault();
      // Nothing to move in yet: the first company is still selected when they come in.
      if (items.length > 0) setMoved(Math.min(selected + 1, items.length - 1));
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      if (items.length > 0) setMoved(Math.max(selected - 1, 0));
    } else if (event.key === "Enter" && items[selected] !== undefined && settled) {
      event.preventDefault();
      run(items[selected]);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center bg-black/30 px-4 pt-[12vh]" onMouseDown={onClose}>
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Find a company or note"
        className="w-full max-w-xl overflow-hidden rounded-[10px] border border-line bg-panel shadow-2xl"
        onMouseDown={(event) => event.stopPropagation()}
        onKeyDown={onKeyDown}
      >
        <div className="flex items-center gap-2 border-b border-line px-3">
          <SearchIcon />
          <input
            ref={input}
            value={query}
            onChange={(event) => {
              setQuery(event.target.value);
              setMoved(undefined);
              setAllNotes(false);
            }}
            placeholder="Find a company (name, ticker or ISIN) or a note of yours"
            className="h-11 flex-1 bg-transparent text-[14px] outline-none placeholder:text-muted"
            aria-label="Company or note"
          />
          <Kbd>Esc</Kbd>
        </div>
        <div ref={list} className="max-h-[50vh] overflow-auto py-1">
          {search.kind === "idle" && <Hint>Type at least two letters to find a company. Matches come from the Data Providers on this Host.</Hint>}
          {search.kind === "searching" && <Hint>Searching…</Hint>}
          {search.kind === "failed" && <Hint tone="broken">{search.message}</Hint>}
          {search.kind === "found" && matches.length === 0 && <Hint>No company matches “{query.trim()}”.</Hint>}
          {items.map((item, index) =>
            item.kind === "company" ? (
              <Row
                key={item.match.issuerId}
                match={item.match}
                active={index === selected}
                creating={creating === item.match.issuerId}
                onHover={() => setMoved(index)}
                onChoose={() => run(item)}
              />
            ) : (
              <NoteRow
                key={item.kind === "note" ? `${item.found.kind === "field" ? item.found.note.dossierId : ""}/${item.found.note.path}` : item.kind}
                item={item}
                active={index === selected}
                creating={creatingNote}
                onHover={() => setMoved(index)}
                onChoose={() => run(item)}
              />
            ),
          )}
          {search.kind === "found" &&
            search.result.problems.map((p) => (
              <Hint key={p.provider} tone="to-check">
                {p.provider} didn’t answer: {p.message}
              </Hint>
            ))}
          {createError !== undefined && <Hint tone="broken">{createError}</Hint>}
        </div>
        <div className="flex items-center gap-3 border-t border-line px-3 py-1.5 text-[11.5px] text-muted">
          <span>
            <Kbd>↑</Kbd> <Kbd>↓</Kbd> to move
          </span>
          <span>
            <Kbd>↵</Kbd> to open or create
          </span>
        </div>
      </div>
    </div>
  );
}

function Row(props: {
  match: CompanyMatch;
  active: boolean;
  creating: boolean;
  onHover: () => void;
  onChoose: () => void;
}) {
  const { match } = props;
  const listing = match.listings[0];
  return (
    <button
      type="button"
      onMouseMove={props.onHover}
      onClick={props.onChoose}
      aria-selected={props.active}
      className={`flex w-full items-center gap-3 px-3 py-1.5 text-left ${props.active ? "bg-selected" : ""}`}
    >
      <span className="w-20 shrink-0 truncate font-mono text-[12px]">{listing?.ticker ?? "—"}</span>
      <span className="min-w-0 flex-1">
        <span className="block truncate">{match.name}</span>
        <span className="block truncate text-[11.5px] text-muted">
          {[listing?.mic, match.country, match.provider].filter(Boolean).join(" · ")}
        </span>
      </span>
      <span className={`shrink-0 text-[12px] ${props.active ? "text-fg" : "text-muted"}`}>
        {props.creating ? "Creating…" : match.dossierId !== undefined ? "Open Dossier" : "Create Dossier"}
        {props.active && !props.creating && (
          <>
            {" "}
            <Kbd>↵</Kbd>
          </>
        )}
      </span>
    </button>
  );
}

/** A note's second line: the companies an Analyst note names, or a Field Note's company and kind. */
const aboutNote = (found: FoundYourNote) =>
  found.kind === "field"
    ? [found.note.dossierName, fieldNoteKind(found.note.type), ...(found.note.private ? ["Private"] : [])].join(" · ")
    : found.note.companies.map((c) => c.name).join(", ") || "No company";

const COMMANDS = { "new-note": "New Analyst note", "new-field-note": "New Field Note" };

/** One of the analyst's notes, marked deleted when it is; the row that shows the rest; or a command that starts one. */
function NoteRow(props: { item: Extract<Item, { kind: "note" | "more-notes" | "new-note" | "new-field-note" }>; active: boolean; creating: boolean; onHover: () => void; onChoose: () => void }) {
  const { item } = props;
  return (
    <button
      type="button"
      onMouseMove={props.onHover}
      onClick={props.onChoose}
      aria-selected={props.active}
      className={`flex w-full items-center gap-3 px-3 py-1.5 text-left ${props.active ? "bg-selected" : ""}`}
    >
      <span className="w-20 shrink-0 text-[12px] text-analyst">{item.kind === "note" ? (item.found.kind === "field" ? "✎ Field Note" : "✎ Note") : "✎"}</span>
      <span className="min-w-0 flex-1">
        <span className="block truncate">{item.kind === "note" ? item.found.note.title : item.kind === "more-notes" ? `${item.count} more ${item.count === 1 ? "note" : "notes"} of yours` : COMMANDS[item.kind]}</span>
        {item.kind === "note" && <span className="block truncate text-[11.5px] text-muted">{aboutNote(item.found)}</span>}
      </span>
      <span className={`shrink-0 text-[12px] ${item.kind === "note" && item.found.deleted ? "text-broken" : props.active ? "text-fg" : "text-muted"}`}>
        {item.kind === "new-note" ? (props.creating ? "Creating…" : "Create") : item.kind === "new-field-note" ? "Write" : item.kind === "more-notes" ? "Show" : item.found.deleted ? "Deleted" : "Open note"}
        {props.active && !(item.kind === "new-note" && props.creating) && (
          <>
            {" "}
            <Kbd>↵</Kbd>
          </>
        )}
      </span>
    </button>
  );
}

function Hint({ children, tone }: { children: React.ReactNode; tone?: "broken" | "to-check" }) {
  const color = tone === "broken" ? "text-broken" : tone === "to-check" ? "text-to-check" : "text-muted";
  return <div className={`px-3 py-2 text-[12.5px] ${color}`}>{children}</div>;
}

const describeError = (error: { readonly _tag: string }): string => {
  switch (error._tag) {
    case "DataProvidersNotSetUp":
      return `No Data Provider is set up on this Host. Add yours to ${(error as unknown as { configPath: string }).configPath} (see packages/gateway/README.md), then restart the Host.`;
    case "ProvidersFailed":
      return (error as unknown as { problems: ReadonlyArray<{ provider: string; message: string }> }).problems
        .map((p) => `${p.provider}: ${p.message}`)
        .join("; ");
    case "Disconnected":
      return "Not connected to the Host.";
    default:
      return error._tag;
  }
};

function SearchIcon() {
  return (
    <svg viewBox="0 0 16 16" className="size-4 text-muted" fill="none" stroke="currentColor" strokeWidth="1.5">
      <circle cx="7" cy="7" r="4.5" />
      <path d="M10.5 10.5L14 14" strokeLinecap="round" />
    </svg>
  );
}
