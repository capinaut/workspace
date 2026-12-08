import { useCallback, useMemo, useState } from "react";
import Markdown, { type Components } from "react-markdown";
import remarkGfm from "remark-gfm";
import { marginMark, sourceLabel } from "@capinaut/client-runtime";
import type { AuthorshipRange, Citation, NoteAuthor, NoteView } from "@capinaut/contracts";
import { useWatch } from "./connection.tsx";
import { formatDay, formatTime, harnessName } from "./format.ts";
import { dossierPath, navigate, sessionPath } from "./router.ts";

/**
 * The reading view (docs/ui/notes-and-citations.md#reading-a-note): the
 * meta line, the note in a serif column, margin marks from the change record
 * and, on a wide screen, the sources in the margin. Citation health and the
 * document viewer come next (#32, #33); until then the marks are numbered
 * and a click finds the source in the margin.
 */
export function NoteScreen({ dossierId, path }: { dossierId: string; path: string }) {
  const { state, error } = useWatch((c) => c.watchNote(dossierId, path), `note/${dossierId}/${path}`);
  const note = state.value;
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
  return <Reading note={note} />;
}

function Reading({ note }: { note: NoteView }) {
  const [active, setActive] = useState<string | undefined>();
  const citations = useMemo(() => new Map(note.citations.map((c) => [c.id.toLowerCase(), c])), [note.citations]);
  const body = note.text.slice(note.bodyStart);

  const showSource = useCallback((id: string) => {
    setActive(id);
    document.getElementById(`source-${id}`)?.scrollIntoView({ block: "nearest", behavior: "smooth" });
  }, []);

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
              active={citation !== undefined && active === citation.id}
              onShow={() => citation && showSource(citation.id)}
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
    [citations, active, showSource],
  );

  const rehypePlugins = useMemo(() => [marginMarks(note.authorship, note.bodyStart)], [note.authorship, note.bodyStart]);
  const sources = [...note.citations].sort((a, b) => (a.number || Infinity) - (b.number || Infinity));

  return (
    <div className="flex h-full">
      <div className="min-w-0 flex-1 overflow-auto">
        <article className="mx-auto max-w-[40rem] px-10 pt-8 pb-24">
          <MetaLine note={note} />
          <div className="note-body">
            <Markdown remarkPlugins={[remarkGfm]} rehypePlugins={rehypePlugins} components={components}>
              {body}
            </Markdown>
          </div>
          {sources.length > 0 && (
            <section className="mt-12 border-t border-line pt-4 xl:hidden" aria-label="Sources">
              <h2 className="mb-2 text-[11px] uppercase tracking-wide text-muted">Sources</h2>
              <Sources sources={sources} active={active} idPrefix="below" />
            </section>
          )}
        </article>
      </div>
      {sources.length > 0 && (
        <aside className="hidden w-80 shrink-0 overflow-auto border-l border-line px-5 py-8 xl:block" aria-label="Sources">
          <Sources sources={sources} active={active} idPrefix="source" />
          <p className="mt-4 text-[11.5px] text-muted">Each source is shown as written. Checking it against the document comes with citation health.</p>
        </aside>
      )}
    </div>
  );
}

function MetaLine({ note }: { note: NoteView }) {
  const author = note.writtenBy;
  return (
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
      <span>
        {note.citations.length} citation{note.citations.length === 1 ? "" : "s"}, not checked yet
      </span>
    </p>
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
  return (
    <button
      type="button"
      onClick={onShow}
      title={source === undefined ? "No source block for this mark" : [source.title, source.detail].filter(Boolean).join("\n")}
      className={`citation-mark ${active ? "citation-mark-active" : ""} ${citation === undefined ? "text-broken" : ""}`}
    >
      {label}
    </button>
  );
}

function Sources({ sources, active, idPrefix }: { sources: ReadonlyArray<Citation>; active: string | undefined; idPrefix: string }) {
  return (
    <ol className="space-y-3">
      {sources.map((citation) => {
        const label = sourceLabel(citation);
        return (
          <li
            key={citation.id}
            id={`${idPrefix}-${citation.id}`}
            title={citation.text}
            className={`border-l-2 pl-2.5 text-[12.5px] leading-snug ${active === citation.id ? "border-accent" : "border-transparent"}`}
          >
            <span className="mr-1.5 font-mono font-semibold">{citation.number || "–"}</span>
            <span className={citation.kind === "note" ? "text-analyst" : "text-fg"}>{label.title}</span>
            {label.detail && <span className="block text-muted break-words">{label.detail}</span>}
          </li>
        );
      })}
    </ol>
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
