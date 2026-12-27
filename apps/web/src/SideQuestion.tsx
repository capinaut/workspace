import { useState } from "react";
import { quotedSelection } from "@capinaut/client-runtime";
import type { SessionView, SideQuestionContext } from "@capinaut/contracts";
import { Kbd } from "./components/Kbd.tsx";
import { useConnection } from "./connection.tsx";
import { describeError } from "./format.ts";
import { navigate, sessionPath } from "./router.ts";
import { MessageBox, NeedCard, StatusPill, Transcript } from "./Session.tsx";

/**
 * Ask a side question in the side panel (docs/ui/notes-and-citations.md#ask-a-side-question):
 * the selection quoted as context and an empty input. Nothing runs until the
 * analyst sends a question; then it's a read-only Side question, shown here
 * as its conversation.
 */
export interface SideQuestionPanelProps {
  /** Asking: the Dossier it's asked under, or why it can't be asked. */
  readonly under: { readonly dossierId: string } | string;
  /** Not yet asked: what it starts with. Undefined when the selection isn't in the note any more. */
  readonly draft: SideQuestionContext | undefined;
  /** Once asked: its session, as the Host has it (undefined while it opens), or that it isn't on this Host. */
  readonly asked: { readonly session: SessionView | undefined; readonly missing: boolean } | undefined;
  /** Once asked: whether the passage it was asked about is still in the note (it's highlighted there). */
  readonly passageFound: boolean;
  /** The question was sent: its session takes the draft's place. */
  readonly onAsked: (sessionId: string) => void;
  readonly mode: "beside" | "page";
  readonly onBeside: (() => void) | undefined;
  readonly onPage: () => void;
  /** ← Back to what the panel held before (browser Back). Undefined when it replaced nothing in the app. */
  readonly onBack: (() => void) | undefined;
  readonly onClose: () => void;
}

export function SideQuestionPanel(props: SideQuestionPanelProps) {
  const { mode, asked } = props;
  const session = asked?.session;
  const context = session?.sideQuestion?.context ?? props.draft;
  return (
    <section className="flex h-full min-w-0 flex-col bg-bg" aria-label="Side question">
      <header className="shrink-0 border-b border-line px-3 pt-2 pb-2 text-[12.5px]">
        <div className="flex flex-wrap items-center gap-2">
          {mode === "page" && props.onBeside !== undefined && (
            <button type="button" onClick={props.onBeside} className="viewer-button">
              ⇤ Show the note beside it
            </button>
          )}
          {props.onBack !== undefined && (
            <button type="button" className="viewer-button" onClick={props.onBack} title="Back (browser Back)">
              ← Back
            </button>
          )}
          <span className="flex-1" />
          {session !== undefined && <StatusPill session={session} />}
          <button type="button" onClick={props.onPage} className="viewer-icon" title={mode === "page" ? "Show the note beside it" : "Open as the document page"}>
            ⤢
          </button>
          {session !== undefined && (
            <a
              href={sessionPath(session.id)}
              onClick={(event) => {
                if (event.metaKey || event.ctrlKey || event.shiftKey) return;
                event.preventDefault();
                navigate(sessionPath(session.id));
              }}
              className="viewer-button"
              title="Open it as a session, with its transcript"
            >
              Session ↗
            </a>
          )}
          <button type="button" onClick={props.onClose} className="viewer-button">
            Close <Kbd>Esc</Kbd>
          </button>
        </div>
        <p className="mt-1.5 font-semibold">Side question</p>
        <p className="mt-0.5 text-[11.5px] text-muted">Read-only: it reads the company’s documents and the Dossier, and writes nothing.</p>
      </header>
      {context !== undefined && <Quoted context={context} changed={asked !== undefined && session !== undefined && !props.passageFound} />}
      {asked !== undefined ? (
        asked.missing ? (
          <p className="px-5 py-6 text-muted">This Side question isn’t on this Host. It may have been asked on another Host.</p>
        ) : session === undefined ? (
          <p className="px-5 py-6 text-muted">Opening the Side question…</p>
        ) : (
          <>
            <div className="min-h-0 flex-1 overflow-auto px-5 py-4">
              {session.needs.map((need) => (
                <div key={need.id} className="mb-3">
                  <NeedCard sessionId={session.id} need={need} />
                </div>
              ))}
              <Transcript session={session} />
              {(session.status === "queued" || session.status === "running") && session.transcript.length <= 1 && (
                <p className="mt-2 text-[12px] text-muted">{session.status === "queued" ? "Waiting for a free slot…" : "Looking into it…"}</p>
              )}
            </div>
            <MessageBox session={session} className="shrink-0 px-3 pb-3" />
          </>
        )
      ) : typeof props.under === "string" ? (
        <p className="px-5 py-6 text-muted">{props.under}.</p>
      ) : props.draft === undefined ? (
        <p className="px-5 py-6 text-muted">The selection isn’t in the note any more. Select the text again to ask about it.</p>
      ) : (
        <Ask dossierId={props.under.dossierId} context={props.draft} onAsked={props.onAsked} />
      )}
    </section>
  );
}

/** The selection a Side question is about, as it was when asked, and where it came from. */
function Quoted({ context, changed }: { context: SideQuestionContext; changed: boolean }) {
  return (
    <div className="shrink-0 border-b border-line px-4 py-3">
      <p className="text-[11px] uppercase tracking-wide text-muted">
        About this selection · {context.note.title}
        {context.heading !== undefined ? ` · ${context.heading}` : ""}
      </p>
      <blockquote className="mt-1.5 line-clamp-6 border-l-2 border-accent pl-2.5 font-read text-[14.5px] leading-snug">
        {quotedSelection(context.selection.text)}
      </blockquote>
      {changed && <p className="mt-1.5 text-[11.5px] text-muted">The note has changed here since: this is the passage as it was when asked.</p>}
    </div>
  );
}

/** The empty input: nothing runs until the question is sent. */
function Ask({ dossierId, context, onAsked }: { dossierId: string; context: SideQuestionContext; onAsked: (sessionId: string) => void }) {
  const connection = useConnection();
  const [question, setQuestion] = useState("");
  const [sending, setSending] = useState(false);
  const [problem, setProblem] = useState<string | undefined>();
  const send = async () => {
    const asked = question.trim();
    if (asked === "" || sending) return;
    setSending(true);
    const result = await connection.askSideQuestion({ dossierId, question: asked, context });
    setSending(false);
    if (result.ok) onAsked(result.value.sessionId);
    else setProblem(describeError(result.error));
  };
  return (
    <form
      className="px-4 py-3"
      onSubmit={(event) => {
        event.preventDefault();
        void send();
      }}
    >
      <textarea
        autoFocus
        value={question}
        onChange={(event) => setQuestion(event.target.value)}
        onKeyDown={(event) => {
          // Enter sends; Shift+Enter is a new line.
          if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
            event.preventDefault();
            void send();
          }
        }}
        rows={3}
        placeholder="Ask about this selection, e.g. what supports this?"
        aria-label="Your question"
        className="w-full resize-y rounded border border-line bg-bg px-2.5 py-2 outline-none placeholder:text-muted focus:border-fg"
      />
      <div className="mt-2 flex items-center gap-3">
        <button type="submit" disabled={sending || question.trim() === ""} className="h-7 rounded bg-fg px-3 font-medium text-bg disabled:opacity-40">
          {sending ? "Asking…" : "Ask"}
        </button>
        <span className="text-[11.5px] text-muted">
          <Kbd>↵</Kbd> to ask
        </span>
      </div>
      {problem !== undefined && <p className="mt-2 text-broken">{problem}</p>}
    </form>
  );
}
