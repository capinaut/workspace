import { useMemo } from "react";
import Markdown from "react-markdown";
import remarkGfm from "remark-gfm";
import type { NoteHistory, ThesisDocument } from "@capinaut/contracts";
import { useWatchIf } from "./connection.tsx";
import { HistoryPanel, historyQuery, parseHistoryQuery, SourcesChanged, VersionBar } from "./History.tsx";
import { overlayOpen, useKey } from "./keys.ts";
import { changeTints, pastComponents } from "./Note.tsx";
import { navigate, notePath, useSearch } from "./router.ts";
import { SMALL, ThesisBody } from "./ThesisParts.tsx";

/**
 * A Thesis's History (docs/ui/slice-3.md#6-revise-it), beside its draft, its signed version or an earlier one: the same
 * list on each, with the signed versions as milestones. A milestone opens that version's page, and a sitting between
 * them opens as it was. `H`, `[` and `]`, as in a note.
 */
export const useThesisHistory = ({
  dossierId,
  path,
  home,
  address,
  at,
  enabled = true,
  onToggle,
}: {
  dossierId: string;
  /** Whose History it is: the draft's or the signed Thesis's. An earlier version has the signed one's. */
  path: string;
  /** Where that is read, now. */
  home: string;
  /** This page's own address. */
  address: string;
  /** The milestone this page is, when it isn't now. */
  at?: string | undefined;
  enabled?: boolean;
  onToggle?: () => void;
}) => {
  const route = parseHistoryQuery(useSearch());
  const open = enabled && route.open;
  const past = open ? route.version : undefined;
  const history = useWatchIf(open, (c) => c.watchNoteHistory(dossierId, path), `history/${dossierId}/${path}`).state.value;
  const shown = past ?? at;
  /** Opens a version, or what's there now. */
  const openVersion = (id: string | undefined) => {
    const signed = history?.versions.find((v) => v.id === id && v.kind === "signed")?.signed;
    navigate(signed === undefined ? home + historyQuery(id === history?.now ? undefined : id) : notePath(dossierId, signed.path) + historyQuery());
  };
  const step = (delta: 1 | -1) => {
    const versions = history?.versions ?? [];
    const from = versions.findIndex((v) => v.id === (shown ?? history?.now));
    const to = versions[from + delta];
    if (from >= 0 && to !== undefined) openVersion(to.id);
  };
  const toggle = () => {
    if (overlayOpen()) return;
    onToggle?.();
    navigate(address + (open ? "" : historyQuery()));
  };
  useKey("h", toggle, enabled);
  useKey("[", () => step(1), open);
  useKey("]", () => step(-1), open);
  const aside = open && (
    <aside className={`w-80 shrink-0 overflow-auto border-l border-line bg-bg px-5 py-6 ${past === undefined ? "absolute inset-y-0 right-0 z-20 shadow-lg xl:static xl:shadow-none" : "hidden xl:block"}`} aria-label="History">
      <HistoryPanel history={history} path={path} playbook={undefined} shown={shown} onOpen={openVersion} />
    </aside>
  );
  return { open, past, history, openVersion, toggle, aside };
};

/** A draft, or the signed file changed outside Sign, as it was at a version, as one page. */
export function PastThesis({
  document,
  version: id,
  history,
  onBack,
  onRestored,
  onHistory,
}: {
  document: ThesisDocument;
  version: string;
  history: NoteHistory | undefined;
  onBack: () => void;
  onRestored: () => void;
  onHistory: () => void;
}) {
  const { dossierId, path } = document;
  const { state, error } = useWatchIf(true, (c) => c.watchNoteVersion(dossierId, path, id), `version/${dossierId}/${path}/${id}`);
  const version = state.value?.version.id === id ? state.value : undefined;
  // History says more of it than the version itself: whose file it's from, and which signed version it starts.
  const line = history?.versions.find((v) => v.id === id) ?? version?.version;
  const rehypePlugins = useMemo(() => (version === undefined ? [] : [changeTints(version.text, version.bodyStart, version.changes)]), [version]);
  if (error !== undefined) return <p className="px-8 py-6 text-muted">This version isn’t in this Thesis’s history.</p>;
  if (version === undefined || line === undefined) return <p className="px-8 py-6 text-muted">Opening the version…</p>;
  return (
    <article className="mx-auto max-w-[44rem] px-10 pt-7 pb-24 font-read text-[18px] leading-[1.55]">
      <div className={SMALL}>
        <VersionBar
          key={id}
          dossierId={dossierId}
          path={path}
          version={line}
          playbook={undefined}
          devices={version.devices}
          latest={version.latest}
          restorable={history?.restorable === true && line.path === undefined}
          onRestored={onRestored}
          onBack={onBack}
          onHistory={onHistory}
        />
        <SourcesChanged changes={version.sourcesChanged} />
        <p className="mb-6 rounded border border-line bg-panel px-3 py-2 text-[12.5px] text-muted">Citations are checked on today’s version only</p>
      </div>
      {version.thesis === undefined ? (
        <p className="text-muted">The fields at the top of this version can’t be read.</p>
      ) : (
        <ThesisBody
          thesis={version.thesis}
          text={version.text}
          reading={undefined}
          asked="What the agent asked"
          prose={
            <div className="note-body">
              <Markdown remarkPlugins={[remarkGfm]} rehypePlugins={rehypePlugins} components={pastComponents}>
                {version.text.slice(version.bodyStart)}
              </Markdown>
            </div>
          }
        />
      )}
    </article>
  );
}
