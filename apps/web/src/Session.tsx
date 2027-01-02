import { useEffect, useRef, useState } from "react";
import { answersFrom, chooseOption, emptyDraft, sendsOnClick, sideQuestionWords, thesisInView, writeReply, type AnswerDraft } from "@capinaut/client-runtime";
import { sessionName, type NeedsYou, type PlaybookProgress, type Question, type SessionKind, type SessionView, type TranscriptEntry } from "@capinaut/contracts";
import { useConnection, useWatch } from "./connection.tsx";
import { pickedThesis } from "./picked-thesis.ts";
import { DraftThesisButton } from "./DraftThesis.tsx";
import { describeError, formatTime, harnessName, statusLabel } from "./format.ts";
import { askedAtPath, dossierPath, followLink, navigate, notePath, sessionPath } from "./router.ts";

/**
 * A Harness session (sessions.md): it opens on Results, with Needs you
 * cards at the top, each Playbook's evidence note as it's written and what's
 * been collected so far. Transcript is one tab away. Steering is Answer,
 * Message and Stop; a limit stop offers Resume at the reset time.
 */
export function SessionScreen({ sessionId, tab }: { sessionId: string; tab: "results" | "transcript" }) {
  const { state, error } = useWatch((c) => c.watchSession(sessionId), `session/${sessionId}`);
  const session = state.value;

  if (error !== undefined) {
    return (
      <div className="mx-auto mt-24 max-w-md px-6">
        <h1 className="text-[15px] font-semibold">This session isn’t on this Host</h1>
        <p className="mt-2 text-muted">It may have been started on another Host.</p>
      </div>
    );
  }
  if (session === undefined) return <div className="px-6 py-5 text-muted">Opening the session…</div>;

  return (
    <div className="flex h-full flex-col">
      <Header session={session} />
      <StatusBanner session={session} />
      <nav className="flex shrink-0 gap-4 border-b border-line px-6" aria-label="Session">
        <Tab active={tab === "results"} onClick={() => navigate(sessionPath(session.id))}>
          Results
        </Tab>
        <Tab active={tab === "transcript"} onClick={() => navigate(sessionPath(session.id, "transcript"))}>
          Transcript
        </Tab>
      </nav>
      <div className="min-h-0 flex-1 overflow-auto px-6 py-5">
        {tab === "results" ? <Results session={session} /> : <Transcript session={session} />}
      </div>
      <MessageBox session={session} />
    </div>
  );
}

/** The line under a session's name: what it works from. */
const sessionAbout = (kind: Exclude<SessionKind, { _tag: "SideQuestion" }>): string => {
  switch (kind._tag) {
    case "Method":
      return `Method “${kind.name}” · ${kind.playbooks.length} Playbook${kind.playbooks.length === 1 ? "" : "s"}`;
    case "ThesisDraft":
      return `For the Mandate “${kind.mandate.name}”${kind.against === undefined ? "" : `, against the signed v${kind.against}`}`;
    case "DecisionProposal":
      return `On the signed Thesis v${kind.thesis.version}`;
  }
};

function Header({ session }: { session: SessionView }) {
  const connection = useConnection();
  const [problem, setProblem] = useState<string | undefined>();
  const stop = async () => {
    const result = await connection.stopSession(session.id);
    setProblem(result.ok ? undefined : describeError(result.error));
  };
  const live = session.status === "running" || session.status === "queued" || session.resumeAt !== undefined;
  // A Side question links back to the passage it was asked about.
  const { kind } = session;
  const asked = kind._tag === "SideQuestion" ? kind : undefined;
  const askedAt = asked === undefined ? undefined : askedAtPath(session.id, asked);
  return (
    <header className="flex shrink-0 items-start justify-between gap-4 px-6 pt-5 pb-3">
      <div className="min-w-0">
        <h1 className="truncate text-[20px] font-semibold tracking-tight">
          <a
            href={dossierPath(session.dossierId)}
            onClick={(event) => {
              event.preventDefault();
              navigate(dossierPath(session.dossierId));
            }}
            className="hover:underline"
          >
            {session.dossierName}
          </a>{" "}
          · {sessionName(kind)}
        </h1>
        <p className="mt-0.5 text-muted">
          {asked !== undefined ? (
            <>
              About{" "}
              <a
                href={askedAt}
                onClick={(event) => followLink(event, askedAt!)}
                className="underline decoration-line underline-offset-2 hover:decoration-fg"
              >
                {sideQuestionWords(asked).selection}
              </a>{" "}
              in {asked.context.note.title}
            </>
          ) : (
            kind._tag !== "SideQuestion" && sessionAbout(kind)
          )}{" "}
          · on {session.hostName} · {harnessName(session.harness)} · started {formatTime(session.createdAt)}
        </p>
        {problem !== undefined && <p className="mt-1 text-broken">{problem}</p>}
      </div>
      <div className="flex shrink-0 items-center gap-2">
        {session.needs.length > 0 && (
          <span className="flex h-7 items-center rounded-full bg-fg px-3 text-[12px] font-medium text-bg">
            Needs you{session.needs.length > 1 ? ` · ${session.needs.length}` : ""}
          </span>
        )}
        <StatusPill session={session} />
        {live && (
          <button type="button" onClick={() => void stop()} className="h-7 rounded border border-line bg-panel px-3 hover:bg-selected">
            Stop
          </button>
        )}
      </div>
    </header>
  );
}

export function StatusPill({ session }: { session: SessionView }) {
  const tone =
    session.status === "failed" || session.status === "limit"
      ? "text-to-check"
      : session.status === "running"
        ? "text-accent"
        : "text-muted";
  return (
    <span className={`flex h-7 items-center rounded-full border border-line px-3 text-[12px] ${tone}`}>
      {statusLabel[session.status]}
    </span>
  );
}

function StatusBanner({ session }: { session: SessionView }) {
  const connection = useConnection();
  const [problem, setProblem] = useState<string | undefined>();
  const resume = async (when: "now" | "reset") => {
    const result = await connection.resumeSession(session.id, when);
    setProblem(result.ok ? undefined : describeError(result.error));
  };

  let body: React.ReactNode;
  if (session.resumeAt !== undefined) {
    body = <span>Resumes at {formatTime(session.resumeAt)}, as you asked. Stop cancels it.</span>;
  } else if (session.status === "limit") {
    body = (
      <>
        <span className="flex-1">
          <span className="font-semibold">Claude Code’s usage limit was reached</span>
          {session.resetsAt ? `, resets ${formatTime(session.resetsAt)}` : ""}. Nothing resumes by itself, and nothing queued is lost.
        </span>
        {session.resetsAt !== undefined && (
          <BannerButton onClick={() => void resume("reset")}>Resume at {formatTime(session.resetsAt)}</BannerButton>
        )}
        <BannerButton onClick={() => void resume("now")}>Resume now</BannerButton>
      </>
    );
  } else if (session.status === "failed" || session.status === "stopped") {
    body = (
      <>
        <span className="flex-1">
          {session.status === "failed" ? <span className="font-semibold">The harness stopped with an error. </span> : null}
          {session.statusDetail ?? "You stopped this session."}
        </span>
        <BannerButton onClick={() => void resume("now")}>Resume</BannerButton>
      </>
    );
  } else if (session.status === "queued") {
    body = <span>Waiting for a free slot on {session.hostName}. It starts by itself when one frees up.</span>;
  } else if (session.status === "finished" && session.kind._tag === "ThesisDraft" && session.proposal !== undefined) {
    const { kind, proposal } = session;
    const to = notePath(session.dossierId, kind.proposalPath);
    body =
      proposal.state === "ready" ? (
        <>
          <span className="flex-1">The proposal is ready.</span>
          <a href={to} onClick={(event) => followLink(event, to)} className="flex h-7 shrink-0 items-center rounded border border-line bg-panel px-3 hover:bg-selected">
            Read the proposal
          </a>
        </>
      ) : (
        <div className="flex-1">
          <p>
            <span className="font-semibold">The proposal can’t be used.</span> Send the session a message to have it put right.
          </p>
          <ul className="mt-1 text-muted">
            {proposal.problems.map((problem, i) => (
              <li key={i}>{problem}</li>
            ))}
          </ul>
        </div>
      );
  } else {
    return null;
  }
  return (
    <div role="status" className="mx-6 mb-3 flex shrink-0 flex-wrap items-center gap-3 rounded border border-line bg-panel-2 px-4 py-2.5">
      {body}
      {problem !== undefined && <span className="w-full text-broken">{problem}</span>}
    </div>
  );
}

function BannerButton({ onClick, children }: { onClick: () => void; children: React.ReactNode }) {
  return (
    <button type="button" onClick={onClick} className="h-7 shrink-0 rounded border border-line bg-panel px-3 hover:bg-selected">
      {children}
    </button>
  );
}

function Results({ session }: { session: SessionView }) {
  const { collected } = session;
  // Only a Method writes notes. A Side question's answer is the conversation.
  if (session.kind._tag !== "Method") {
    return (
      <div className="space-y-5">
        {session.needs.map((need) => (
          <NeedCard key={need.id} sessionId={session.id} need={need} />
        ))}
        <Transcript session={session} />
      </div>
    );
  }
  return (
    <div className="space-y-5">
      {session.needs.map((need) => (
        <NeedCard key={need.id} sessionId={session.id} need={need} />
      ))}
      <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_260px]">
        <section>
          <h2 className="mb-2 text-[11px] uppercase tracking-wide text-muted">Playbooks → evidence notes</h2>
          <ul className="divide-y divide-line rounded border border-line">
            {session.playbooks.map((playbook) => (
              <PlaybookRow key={playbook.path} playbook={playbook} />
            ))}
          </ul>
        </section>
        <section>
          <h2 className="mb-2 text-[11px] uppercase tracking-wide text-muted">Collected so far</h2>
          <div className="space-y-0.5 rounded border border-line px-4 py-3">
            <p>
              {collected.notes} evidence note{collected.notes === 1 ? "" : "s"} · {collected.citations} citation
              {collected.citations === 1 ? "" : "s"}
            </p>
            <p>
              {collected.calcs} calc file{collected.calcs === 1 ? "" : "s"}
            </p>
            <p>
              {collected.openQuestions} open question{collected.openQuestions === 1 ? "" : "s"}
            </p>
            <p>
              {collected.contradictions} contradiction{collected.contradictions === 1 ? "" : "s"} found
            </p>
            <p className="pt-1 text-[11.5px] text-muted">Each note shows its citation health when you open it.</p>
          </div>
          {session.status === "finished" && <DraftFromResults session={session} />}
        </section>
      </div>
    </div>
  );
}

/** A finished deep dive leads on to a Thesis drafted from its notes. */
function DraftFromResults({ session: { dossierId, dossierName } }: { session: SessionView }) {
  const dossier = useWatch((c) => c.watchDossier(dossierId), dossierId).state.value;
  if (dossier === undefined) return null;
  return (
    <div className="mt-4">
      <DraftThesisButton dossier={{ id: dossierId, name: dossierName }} mandatePath={thesisInView(dossier.theses, undefined, pickedThesis(dossierId))?.mandate?.path} hasEvidence={dossier.evidence.length > 0} />
    </div>
  );
}

function PlaybookRow({ playbook }: { playbook: PlaybookProgress }) {
  const icon = { written: "●", kept: "●", writing: "◐", waiting: "◌" }[playbook.state];
  const citations = `${playbook.citations} citation${playbook.citations === 1 ? "" : "s"}`;
  const detail =
    playbook.state === "written"
      ? citations
      : playbook.state === "kept"
        ? `${citations} · earlier note, kept`
        : playbook.state === "writing"
          ? "writing…"
          : "waiting";
  // `dossiers/<id>/notes/<file>` opens in the reading view.
  const where = /^dossiers\/([^/]+)\/(notes\/[^/]+)$/.exec(playbook.notePath ?? "");
  const to = where ? notePath(where[1]!, where[2]!) : undefined;
  const content = (
    <>
      <span className={`w-4 text-center ${playbook.state === "waiting" ? "text-muted" : "text-fg"}`} aria-hidden>
        {icon}
      </span>
      <span className="w-64 shrink-0 truncate font-semibold">{playbook.name}</span>
      <span className={`${playbook.state === "kept" ? "w-56" : "w-24"} shrink-0 text-muted`}>{detail}</span>
      <span className="hidden min-w-0 flex-1 truncate text-right font-mono text-[11.5px] text-muted md:block" title={playbook.notePath}>
        {playbook.notePath?.split("/").at(-1)}
      </span>
      {to && (
        <span className="shrink-0 text-muted" aria-hidden>
          ›
        </span>
      )}
    </>
  );
  return (
    <li>
      {to ? (
        <a
          href={to}
          onClick={(event) => followLink(event, to)}
          className="flex items-center gap-3 px-3 py-2.5 hover:bg-selected"
          title="Read the note"
        >
          {content}
        </a>
      ) : (
        <div className="flex items-center gap-3 px-3 py-2.5">{content}</div>
      )}
    </li>
  );
}

export function NeedCard({ sessionId, need }: { sessionId: string; need: NeedsYou }) {
  const connection = useConnection();
  const [sending, setSending] = useState(false);
  const [problem, setProblem] = useState<string | undefined>();
  const [reason, setReason] = useState<string | undefined>();

  const send = async (answer: Parameters<typeof connection.answer>[2]) => {
    setSending(true);
    const result = await connection.answer(sessionId, need.id, answer);
    setSending(false);
    if (!result.ok) setProblem(describeError(result.error));
  };

  const who = need.playbook ? `Playbook “${need.playbook}”` : "The session";
  return (
    <section className="rounded-[8px] border-2 border-fg px-4 py-3" aria-label="Needs you">
      {need._tag === "Question" ? (
        <QuestionForm who={who} questions={need.questions} sending={sending} onSend={(answers) => void send({ _tag: "Answers", answers })} />
      ) : (
        <div>
          <p className="text-[12px] font-semibold">
            {who} wants to: {need.summary}
          </p>
          {need.detail !== "" && (
            <pre className="mt-2 overflow-auto rounded bg-panel-2 px-3 py-2 font-mono text-[12px] whitespace-pre-wrap">{need.detail}</pre>
          )}
          <div className="mt-2 flex flex-wrap items-center gap-2">
            <Chip disabled={sending} onClick={() => void send({ _tag: "Allow" })}>
              Allow
            </Chip>
            {reason === undefined ? (
              <Chip disabled={sending} onClick={() => setReason("")}>
                Deny…
              </Chip>
            ) : (
              <form
                className="flex flex-1 gap-2"
                onSubmit={(event) => {
                  event.preventDefault();
                  void send({ _tag: "Deny", ...(reason.trim() !== "" ? { reason: reason.trim() } : {}) });
                }}
              >
                <input
                  autoFocus
                  value={reason}
                  onChange={(event) => setReason(event.target.value)}
                  placeholder="Why not, or what to do instead (optional)"
                  className="h-8 flex-1 rounded border border-line bg-bg px-2 outline-none"
                />
                <Chip disabled={sending} submit>
                  Deny
                </Chip>
              </form>
            )}
          </div>
        </div>
      )}
      {problem !== undefined && <p className="mt-2 text-broken">{problem}</p>}
    </section>
  );
}

function QuestionForm(props: {
  who: string;
  questions: ReadonlyArray<Question>;
  sending: boolean;
  onSend: (answers: Record<string, string>) => void;
}) {
  const { questions, sending } = props;
  const [draft, setDraft] = useState<AnswerDraft>(emptyDraft);
  const [replying, setReplying] = useState<ReadonlySet<string>>(new Set());
  const oneClick = sendsOnClick(questions);
  const answers = answersFrom(questions, draft);
  const several = questions.length > 1;

  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        if (answers !== undefined) props.onSend(answers);
      }}
    >
      <p className="text-[12px] font-semibold">
        {props.who} asks you{several ? ` ${questions.length} questions` : ""}:
      </p>
      {questions.map((q, index) => {
        const chosen = draft[q.question]?.chosen ?? [];
        const open = replying.has(q.question);
        return (
          <fieldset key={q.question} className={index > 0 ? "mt-4" : "mt-1"}>
            <legend className="contents">
              {q.header && several && <span className="mr-1.5 text-[11px] uppercase tracking-wide text-muted">{q.header}</span>}
              <span>{q.question}</span>
              {q.multiSelect && <span className="ml-1.5 text-[12px] text-muted">(pick any)</span>}
            </legend>
            <div className="mt-2 flex flex-wrap gap-2">
              {q.options.map((option) => (
                <Chip
                  key={option.label}
                  disabled={sending}
                  title={option.description}
                  pressed={!oneClick && chosen.includes(option.label)}
                  onClick={() =>
                    oneClick
                      ? props.onSend({ [q.question]: option.label })
                      : setDraft((d) => chooseOption(d, q, option.label))
                  }
                >
                  {option.label}
                </Chip>
              ))}
              {!open && (
                <Chip disabled={sending} onClick={() => setReplying((r) => new Set(r).add(q.question))}>
                  Reply…
                </Chip>
              )}
            </div>
            {open && (
              <input
                autoFocus
                value={draft[q.question]?.reply ?? ""}
                onChange={(event) => setDraft((d) => writeReply(d, q, event.target.value))}
                placeholder="Your answer, in your own words"
                aria-label={`Your answer: ${q.question}`}
                className="mt-2 h-8 w-full rounded border border-line bg-bg px-2 outline-none"
              />
            )}
          </fieldset>
        );
      })}
      {(!oneClick || replying.size > 0) && (
        <div className="mt-3 flex items-center gap-3">
          <button
            type="submit"
            disabled={sending || answers === undefined}
            className="h-7 rounded bg-fg px-3 font-medium text-bg disabled:opacity-40"
          >
            {several ? "Send answers" : "Send answer"}
          </button>
          {several && answers === undefined && <span className="text-[12px] text-muted">Answer each question to send.</span>}
        </div>
      )}
    </form>
  );
}

function Chip(props: {
  onClick?: () => void;
  disabled?: boolean;
  submit?: boolean;
  pressed?: boolean;
  title?: string | undefined;
  children: React.ReactNode;
}) {
  return (
    <button
      type={props.submit ? "submit" : "button"}
      onClick={props.onClick}
      disabled={props.disabled}
      title={props.title}
      aria-pressed={props.pressed}
      className={`h-7 rounded-full border px-3 disabled:opacity-40 ${
        props.pressed ? "border-fg bg-fg text-bg" : "border-line bg-panel hover:bg-selected"
      }`}
    >
      {props.children}
    </button>
  );
}

export function Transcript({ session }: { session: SessionView }) {
  const end = useRef<HTMLDivElement>(null);
  const count = session.transcript.length;
  useEffect(() => {
    end.current?.scrollIntoView({ block: "end" });
  }, [count]);
  return (
    <div className="max-w-3xl space-y-2">
      {session.transcriptOmitted > 0 && (
        <p className="text-[12px] text-muted">{session.transcriptOmitted} earlier entries aren’t shown.</p>
      )}
      {session.transcript.map((entry, index) => (
        <TranscriptRow key={index} entry={entry} />
      ))}
      <div ref={end} />
    </div>
  );
}

function TranscriptRow({ entry }: { entry: TranscriptEntry }) {
  switch (entry._tag) {
    case "Text":
      return <p className="whitespace-pre-wrap leading-relaxed">{entry.text}</p>;
    case "Tool": {
      const glyph = { running: "…", ok: "✓", error: "✗", denied: "⊘" }[entry.status];
      const tone = entry.status === "error" ? "text-broken" : entry.status === "denied" ? "text-to-check" : "text-muted";
      return (
        <details className="group font-mono text-[12px]">
          <summary className="flex cursor-pointer list-none gap-2 text-muted">
            <span className={`w-3 shrink-0 ${tone}`} aria-label={entry.status}>
              {glyph}
            </span>
            <span className="truncate">{entry.summary}</span>
          </summary>
          {entry.output !== undefined && (
            <pre className="mt-1 ml-5 overflow-auto rounded bg-panel-2 px-3 py-2 whitespace-pre-wrap">{entry.output}</pre>
          )}
        </details>
      );
    }
    case "Analyst":
      return (
        <p className="border-l-2 border-analyst pl-3">
          <span className="text-[11.5px] text-analyst">You · {formatTime(entry.at)}</span>
          <span className="block whitespace-pre-wrap">{entry.text}</span>
        </p>
      );
    case "Notice":
      return <p className="text-[12px] text-muted">{entry.text}</p>;
  }
}

export function MessageBox({ session, className = "shrink-0 px-6 pb-4" }: { session: SessionView; className?: string }) {
  const connection = useConnection();
  const [text, setText] = useState("");
  const [problem, setProblem] = useState<string | undefined>();
  const disabled = session.status === "queued";
  const placeholder =
    session.status === "running"
      ? "Message this session… (handled after the current step)"
      : disabled
        ? "The session hasn’t started yet"
        : "Message to continue this session…";
  return (
    <form
      className={className}
      onSubmit={async (event) => {
        event.preventDefault();
        const message = text.trim();
        if (message === "") return;
        const result = await connection.message(session.id, message);
        if (result.ok) {
          setText("");
          setProblem(undefined);
        } else setProblem(describeError(result.error));
      }}
    >
      <div className="flex items-center gap-2 rounded border border-line bg-bg px-3">
        <input
          value={text}
          disabled={disabled}
          onChange={(event) => setText(event.target.value)}
          placeholder={placeholder}
          aria-label="Message"
          className="h-10 flex-1 bg-transparent outline-none placeholder:text-muted disabled:opacity-50"
        />
        <span className="text-muted" aria-hidden>
          ↵
        </span>
      </div>
      {problem !== undefined && <p className="mt-1 text-broken">{problem}</p>}
    </form>
  );
}

function Tab({ active, onClick, children }: { active: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-current={active ? "page" : undefined}
      className={`-mb-px border-b-2 py-2 ${active ? "border-accent text-fg" : "border-transparent text-muted hover:text-fg"}`}
    >
      {children}
    </button>
  );
}
