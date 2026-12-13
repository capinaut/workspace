import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import Markdown, { type Components } from "react-markdown";
import remarkGfm from "remark-gfm";
import {
  citationsInOrder,
  flaggedInOrder,
  healthLine,
  marginMark,
  parseViewerQuery,
  passageOf,
  sourceLabel,
  viewerQuery,
  type ViewerTarget,
} from "@capinaut/client-runtime";
import type { AuthorshipRange, Citation, CitationHealth, HealthCounts, NoteAuthor, NoteView } from "@capinaut/contracts";
import { health as healthTokens } from "@capinaut/tokens";
import { Kbd } from "./components/Kbd.tsx";
import { useWatch } from "./connection.tsx";
import { formatDay, formatTime, harnessName } from "./format.ts";
import { useKey } from "./keys.ts";

// The editor (CodeMirror) loads when the analyst first edits, not with the reading view.
const NoteEditor = lazy(() => import("./NoteEditor.tsx").then((m) => ({ default: m.NoteEditor })));
import { dossierPath, navigate, notePath, sessionPath, useSearch } from "./router.ts";
import { Viewer } from "./Viewer.tsx";

/**
 * The reading view (docs/ui/notes-and-citations.md#reading-a-note): the
 * meta line with citation health, the note in a serif column, margin marks
 * from the change record and, on a wide screen, the sources in the margin
 * with what each check found. A mark opens its source in the document
 * viewer beside the note; `?c=s3` in the URL says which.
 */
export function NoteScreen({ dossierId, path }: { dossierId: string; path: string }) {
  const { state, error } = useWatch((c) => c.watchNote(dossierId, path), `note/${dossierId}/${path}`);
  const note = state.value;
  const [editing, setEditing] = useState(false);
  // Evidence notes are edited here; calc files are the agent's working.
  const editable = path.startsWith("notes/");
  const edit = useCallback(() => setEditing(true), []);
  const read = useCallback(() => setEditing(false), []);
  if (error !== undefined) {
    return (
      <div className="mx-auto mt-24 max-w-md px-6">
        <h1 className="text-[15px] font-semibold">This note isn’t on this Host</h1>
        <p className="mt-2 text-muted">
          {error._tag === "DossierNotFound" ? `There’s no Dossier “${dossierId}”.` : `${dossierId} has no ${path}.`}{" "}
          <Link to={dossierPath(dossierId)}>Back to the Dossier</Link>
        </p>
      </div>
    );
  }
  if (note === undefined) return <div className="px-6 py-5 text-muted">Opening the note…</div>;
  if (editing && editable) {
    return (
      <Suspense fallback={<div className="px-6 py-5 text-muted">Opening the editor…</div>}>
        <NoteEditor note={note} onDone={read} />
      </Suspense>
    );
  }
  return <Reading note={note} onEdit={editable ? edit : undefined} />;
}

/** Below this the note is too narrow to read beside the viewer: the viewer becomes the document page. */
const MIN_NOTE = 380;
const MIN_VIEWER = 360;
const WIDTH_KEY = "capinaut.viewerWidth";

const storedWidth = () => {
  try {
    const value = Number(localStorage.getItem(WIDTH_KEY));
    return Number.isFinite(value) && value >= MIN_VIEWER ? value : undefined;
  } catch {
    return undefined;
  }
};

function Reading({ note, onEdit }: { note: NoteView; onEdit: (() => void) | undefined }) {
  const citations = useMemo(() => new Map(note.citations.map((c) => [c.id.toLowerCase(), c])), [note.citations]);
  const body = note.text.slice(note.bodyStart);

  // The open citation lives in the URL, so Back works and a link opens it elsewhere.
  const search = useSearch();
  const target = useMemo(() => parseViewerQuery(search, note.path), [search, note.path]);
  const base = notePath(note.dossierId, note.path);
  const open = useCallback((next: ViewerTarget) => navigate(base + viewerQuery(next, note.path)), [base, note.path]);
  const close = useCallback(() => navigate(base), [base]);
  const order = useMemo(() => citationsInOrder(note.citations), [note.citations]);
  const current = target === undefined ? undefined : (target.from ?? (target.path === note.path ? target.citationId : undefined));
  const index = current === undefined ? -1 : order.findIndex((c) => c.id === current);
  const step = useCallback(
    (delta: 1 | -1) => {
      if (order.length === 0) return;
      const next = index < 0 ? (delta > 0 ? 0 : order.length - 1) : (index + delta + order.length) % order.length;
      open({ path: note.path, citationId: order[next]!.id });
    },
    [order, index, open, note.path],
  );
  const stepNext = useCallback(() => step(1), [step]);
  const stepBack = useCallback(() => step(-1), [step]);
  useKey("j", stepNext);
  useKey("k", stepBack);
  useKey("Escape", close, target !== undefined);
  const noEdit = useCallback(() => {}, []);
  useKey("e", onEdit ?? noEdit, onEdit !== undefined);

  // Review flagged (⇧C): each press opens the next flagged citation.
  const flagged = useMemo(() => flaggedInOrder(note.citations), [note.citations]);
  const reviewNext = useCallback(() => {
    if (flagged.length === 0) return;
    const at = flagged.findIndex((c) => c.id === current);
    open({ path: note.path, citationId: flagged[(at + 1) % flagged.length]!.id });
  }, [flagged, current, open, note.path]);
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.metaKey || event.ctrlKey || event.altKey || !event.shiftKey || event.key.toLowerCase() !== "c") return;
      if (event.target instanceof HTMLElement && /^(INPUT|TEXTAREA|SELECT)$/.test(event.target.tagName)) return;
      event.preventDefault();
      reviewNext();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [reviewNext]);

  // The paragraph the open citation is in stays tinted; it flashes when the viewer closes.
  const previous = useRef<string | undefined>(undefined);
  useEffect(() => {
    for (const element of document.querySelectorAll(".note-block-active")) element.classList.remove("note-block-active");
    const id = current ?? previous.current;
    const mark = id === undefined ? null : document.querySelector<HTMLElement>(`.note-body [data-cite="${CSS.escape(id)}"]`);
    const block = mark?.closest<HTMLElement>(".note-body li, .note-body tr, .note-body > *");
    if (current !== undefined) {
      block?.classList.add("note-block-active");
      const box = mark?.getBoundingClientRect();
      if (mark && box && (box.top < 0 || box.bottom > window.innerHeight)) mark.scrollIntoView({ block: "center" });
    } else if (block) {
      block.classList.remove("note-block-flash");
      void block.offsetWidth;
      block.classList.add("note-block-flash");
    }
    previous.current = current;
  }, [current, note]);

  // The divider: the viewer's width, and the document page when the note would get too narrow.
  const container = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  useEffect(() => {
    const element = container.current;
    if (element === null) return;
    const observer = new ResizeObserver(() => setWidth(element.clientWidth));
    observer.observe(element);
    setWidth(element.clientWidth);
    return () => observer.disconnect();
  }, []);
  const [viewerWidth, setViewerWidth] = useState(() => storedWidth() ?? Math.round(window.innerWidth * 0.42));
  const [pageChosen, setPageChosen] = useState(false);
  const tooNarrow = width > 0 && width < MIN_NOTE + MIN_VIEWER;
  const mode: "beside" | "page" = pageChosen || tooNarrow || (width > 0 && width - viewerWidth < MIN_NOTE) ? "page" : "beside";
  const shownWidth = Math.max(MIN_VIEWER, Math.min(viewerWidth, width - MIN_NOTE));
  const remember = (value: number) => {
    setViewerWidth(value);
    try {
      localStorage.setItem(WIDTH_KEY, String(Math.round(value)));
    } catch {
      // A private window: the width is only for this visit.
    }
  };
  const beside = () => {
    setPageChosen(false);
    if (width - viewerWidth < MIN_NOTE) remember(Math.round(width * 0.42));
  };
  const drag = (event: React.PointerEvent<HTMLDivElement>) => {
    const element = container.current;
    if (element === null) return;
    // Dragging mustn't select the text it passes over.
    event.preventDefault();
    document.body.classList.add("dragging-divider");
    event.currentTarget.setPointerCapture(event.pointerId);
    const right = element.getBoundingClientRect().right;
    const move = (moved: PointerEvent) => {
      const next = right - moved.clientX;
      if (element.clientWidth - next < MIN_NOTE) {
        setPageChosen(true);
        up();
        return;
      }
      remember(Math.max(MIN_VIEWER, next));
    };
    const up = () => {
      document.body.classList.remove("dragging-divider");
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
  };

  const components = useMemo<Components>(
    () => ({
      a: ({ node: _node, href, children, ...props }) => {
        const record = props as Record<string, unknown>;
        if (record["data-footnote-ref"] !== undefined || record["dataFootnoteRef"] !== undefined) {
          const id = decodeURIComponent((href ?? "").replace(/^#user-content-fn-/, "")).toLowerCase();
          const citation = citations.get(id);
          return (
            <CitationMark
              citation={citation}
              label={String(children)}
              active={citation !== undefined && current === citation.id}
              onShow={() => citation && open({ path: note.path, citationId: citation.id })}
            />
          );
        }
        // Links in agent text open outside, never in place of the note.
        return (
          <a href={href} target="_blank" rel="noreferrer noopener" className="text-accent underline decoration-accent/40">
            {children}
          </a>
        );
      },
      // The footnote definitions are the sources, shown in the margin or below.
      section: ({ node: _node, children, ...props }) =>
        (props as Record<string, unknown>)["data-footnotes"] !== undefined ? null : <section>{children}</section>,
    }),
    [citations, current, open, note.path],
  );

  const rehypePlugins = useMemo(() => [marginMarks(note.authorship, note.bodyStart)], [note.authorship, note.bodyStart]);
  const sources = [...note.citations].sort((a, b) => (a.number || Infinity) - (b.number || Infinity));
  const openSource = (id: string) => open({ path: note.path, citationId: id });

  return (
    <div ref={container} className="flex h-full">
      <div className={`min-w-0 flex-1 overflow-auto ${target !== undefined && mode === "page" ? "hidden" : ""}`}>
        <article className="mx-auto max-w-[40rem] px-10 pt-8 pb-24">
          <MetaLine note={note} onReview={reviewNext} onEdit={onEdit} />
          <div className="note-body">
            <Markdown remarkPlugins={[remarkGfm]} rehypePlugins={rehypePlugins} components={components}>
              {body}
            </Markdown>
          </div>
          {sources.length > 0 && (
            <section className={`mt-12 border-t border-line pt-4 ${target === undefined ? "xl:hidden" : ""}`} aria-label="Sources">
              <h2 className="mb-2 text-[11px] uppercase tracking-wide text-muted">Sources</h2>
              <Sources sources={sources} active={current} idPrefix="below" onOpen={openSource} />
            </section>
          )}
        </article>
      </div>
      {target !== undefined ? (
        <>
          {mode === "beside" && (
            <div
              role="separator"
              aria-orientation="vertical"
              aria-label="Drag to resize the viewer"
              onPointerDown={drag}
              className="viewer-divider"
            />
          )}
          <div className="min-w-0 shrink-0" style={mode === "page" ? { flex: 1 } : { width: shownWidth }}>
            <Viewer
              dossierId={note.dossierId}
              notePath={note.path}
              target={target}
              noteCitation={target.path === note.path ? note.citations.find((c) => c.id === target.citationId) : undefined}
              position={index >= 0 ? { index, total: order.length } : undefined}
              mode={mode}
              onBeside={tooNarrow ? undefined : beside}
              onPage={() => (mode === "page" ? beside() : setPageChosen(true))}
              onOpen={open}
              onStep={step}
              onClose={close}
              passage={current === undefined ? undefined : passageOf(body, current)}
            />
          </div>
        </>
      ) : (
        sources.length > 0 && (
          <aside className="hidden w-80 shrink-0 overflow-auto border-l border-line px-5 py-8 xl:block" aria-label="Sources">
            <Sources sources={sources} active={current} idPrefix="source" onOpen={openSource} />
            <p className="mt-4 text-[11.5px] text-muted">
              Each figure is checked against the cited page. Click a mark or a source to open it beside the note; J and K step through them.
            </p>
          </aside>
        )
      )}
    </div>
  );
}

function MetaLine({ note, onReview, onEdit }: { note: NoteView; onReview: () => void; onEdit: (() => void) | undefined }) {
  const author = note.writtenBy;
  const line = healthLine(note.health);
  return (
    <>
    <p className="mb-5 flex flex-wrap items-center gap-x-3 gap-y-1 text-[12.5px] text-muted">
      <span className="rounded border border-line px-1.5 py-px text-[11.5px]">{note.status}</span>
      <span>
        Written by {authorName(author)}
        {author._tag === "Agent" && author.sessionId && (
          <>
            {" "}
            in <Link to={sessionPath(author.sessionId)}>a session</Link>
          </>
        )}
        , {formatDay(note.writtenAt)}
        {note.updatedAt !== note.writtenAt && <> · changed {formatTime(note.updatedAt)}</>}
      </span>
      {note.playbook && <span>Playbook: {note.playbook}</span>}
      {!line.flagged && <span>{line.text}</span>}
      {onEdit && (
        <button
          type="button"
          onClick={onEdit}
          className="ml-auto flex h-6 items-center gap-2 rounded border border-line bg-bg px-2 text-fg hover:bg-selected"
        >
          Edit <Kbd>E</Kbd>
        </button>
      )}
    </p>
    {line.flagged && <HealthStrip counts={note.health} text={line.text} onReview={onReview} />}
    </>
  );
}

/** Shown when something is flagged: a segment bar and Review flagged. */
function HealthStrip({ counts, text, onReview }: { counts: HealthCounts; text: string; onReview: () => void }) {
  const total = counts.verified + counts.toCheck + counts.broken + counts.couldntCheck + counts.checking;
  const segments: Array<[number, string, string]> = [
    [counts.verified, "bg-verified/50", "verified"],
    [counts.toCheck, "bg-to-check", "to check"],
    [counts.broken, "bg-broken", "broken"],
    [counts.couldntCheck, "bg-line", "couldn’t check"],
    [counts.checking, "bg-panel-2", "checking"],
  ];
  return (
    <div className="mb-6 flex flex-wrap items-center gap-x-4 gap-y-2 rounded border border-line bg-panel px-3 py-2 text-[12.5px]">
      <div className="flex h-1.5 w-full shrink-0 overflow-hidden rounded-full bg-panel-2 sm:w-40" aria-hidden>
        {segments.map(([n, color, name]) => n > 0 && <span key={name} className={color} style={{ width: `${(n / total) * 100}%` }} />)}
      </div>
      <span className="min-w-0 flex-1">
        <span className="text-to-check">{counts.toCheck > 0 && `${counts.toCheck} ${healthTokens.toCheck.symbol} `}</span>
        <span className="text-broken">{counts.broken > 0 && `${counts.broken} ${healthTokens.broken.symbol} `}</span>
        <span className="text-muted">
          {text} · {counts.verified} verified
        </span>
      </span>
      <button type="button" onClick={onReview} className="flex h-6 shrink-0 items-center gap-2 rounded border border-line bg-bg px-2 hover:bg-selected">
        Review flagged <Kbd>⇧C</Kbd>
      </button>
    </div>
  );
}

function CitationMark({
  citation,
  label,
  active,
  onShow,
}: {
  citation: Citation | undefined;
  label: string;
  active: boolean;
  onShow: () => void;
}) {
  const source = citation === undefined ? undefined : sourceLabel(citation);
  const state = citation === undefined ? "broken" : (citation.health?.state ?? (citation.kind === "note" || citation.kind === "analyst" ? "analyst" : "none"));
  const symbol = state === "toCheck" ? healthTokens.toCheck.symbol : state === "broken" ? healthTokens.broken.symbol : "";
  return (
    <button
      type="button"
      onClick={onShow}
      data-cite={citation?.id}
      data-state={state}
      title={
        source === undefined
          ? "No source block for this mark"
          : [source.title, source.detail, citation?.health ? healthText(citation.health) : undefined].filter(Boolean).join("\n")
      }
      className={`citation-mark ${active ? "citation-mark-active" : ""}`}
    >
      {label}
      {symbol}
    </button>
  );
}

function Sources({
  sources,
  active,
  idPrefix,
  onOpen,
}: {
  sources: ReadonlyArray<Citation>;
  active: string | undefined;
  idPrefix: string;
  onOpen: (id: string) => void;
}) {
  return (
    <ol className="space-y-3">
      {sources.map((citation) => {
        const label = sourceLabel(citation);
        return (
          <li
            key={citation.id}
            id={`${idPrefix}-${citation.id}`}
            title={citation.text}
            onClick={() => onOpen(citation.id)}
            className={`cursor-pointer border-l-2 pl-2.5 text-[12.5px] leading-snug hover:bg-panel ${active === citation.id ? "border-accent" : "border-transparent"}`}
          >
            <span className="mr-1.5 font-mono font-semibold">{citation.number || "–"}</span>
            <span className={citation.kind === "note" || citation.kind === "analyst" ? "text-analyst" : "text-fg"}>{label.title}</span>
            {label.detail && <span className="block text-muted break-words">{label.detail}</span>}
            {citation.health && <HealthNote health={citation.health} />}
          </li>
        );
      })}
    </ol>
  );
}

const stateLabel: Record<CitationHealth["state"], string> = {
  checking: "checking…",
  verified: `${healthTokens.verified.symbol} verified`,
  toCheck: `${healthTokens.toCheck.symbol} not at this locator`,
  broken: `${healthTokens.broken.symbol} not found`,
  couldntCheck: "couldn’t check",
};

const healthText = (health: CitationHealth) => [stateLabel[health.state], health.detail].filter(Boolean).join(": ");

function HealthNote({ health }: { health: CitationHealth }) {
  const color =
    health.state === "toCheck" ? "text-to-check" : health.state === "broken" ? "text-broken" : "text-muted";
  return (
    <span className={`mt-0.5 block text-[11.5px] ${color}`}>
      {stateLabel[health.state]}
      {health.detail && health.state !== "verified" && <span className="text-muted"> · {health.detail}</span>}
      {health.suggestedPage !== undefined && <span className="text-to-check"> → p. {health.suggestedPage}</span>}
    </span>
  );
}

const authorName = (author: NoteAuthor) =>
  author._tag === "Agent" ? `the agent (${harnessName(author.harness)})` : author._tag === "Analyst" ? "you" : "an edit on disk";

const markTitle = (authors: ReadonlyArray<NoteAuthor>, at: string) =>
  `${authors
    .map((a) =>
      a._tag === "Agent"
        ? `${harnessName(a.harness)}${a.sessionId ? `, session ${a.sessionId}` : ""}`
        : a._tag === "Analyst"
          ? `You${a.device ? ` on ${a.device}` : ""}`
          : "Changed on disk, outside Capinaut",
    )
    .join(" and ")} · ${formatDay(at)} ${formatTime(at)}`;

// ---- Margin marks ------------------------------------------------------------

interface HastNode {
  type: string;
  tagName?: string;
  properties?: Record<string, unknown>;
  children?: Array<HastNode>;
  position?: { start: { offset?: number }; end: { offset?: number } };
}

/**
 * A rehype plugin: gives each top-level block (each item, for a list) a
 * margin mark from the change record. Offsets in the tree are into the
 * body; the change record's are into the whole file.
 */
const marginMarks = (ranges: ReadonlyArray<AuthorshipRange>, bodyStart: number) => () => (tree: HastNode) => {
  const mark = (node: HastNode) => {
    const from = node.position?.start.offset;
    const to = node.position?.end.offset;
    if (from === undefined || to === undefined) return node;
    const found = marginMark(ranges, bodyStart + from, bodyStart + to);
    if (found === undefined) return node;
    const span: HastNode = {
      type: "element",
      tagName: "span",
      properties: { className: ["margin-mark"], dataMark: found.kind, title: markTitle(found.authors, found.at), ariaHidden: "true" },
      children: [],
    };
    // A table can't hold the mark; it goes on a wrapper that also scrolls wide tables.
    if (node.tagName === "table") {
      const scroll: HastNode = { type: "element", tagName: "div", properties: { className: ["note-table-scroll"] }, children: [node] };
      return { type: "element", tagName: "div", properties: { className: ["note-table"] }, children: [span, scroll], position: node.position };
    }
    node.children = [span, ...(node.children ?? [])];
    return node;
  };
  tree.children = (tree.children ?? []).map((node) => {
    if (node.type !== "element") return node;
    if (node.tagName === "ul" || node.tagName === "ol") {
      node.children = (node.children ?? []).map((item) => (item.type === "element" && item.tagName === "li" ? mark(item) : item));
      return node;
    }
    if (node.tagName === "section") return node;
    return mark(node);
  });
};

function Link({ to, children }: { to: string; children: React.ReactNode }) {
  return (
    <a
      href={to}
      onClick={(event) => {
        if (event.metaKey || event.ctrlKey || event.shiftKey) return;
        event.preventDefault();
        navigate(to);
      }}
      className="text-fg underline decoration-line underline-offset-2 hover:decoration-fg"
    >
      {children}
    </a>
  );
}
