const headings = {
  "no-session": "Sign in to this Host",
  "link-refused": "This link has already been used, or it has expired",
  "session-refused": "This Host no longer knows this browser",
  unreachable: "Can't reach the Host",
} as const;

export function SignedOut({ reason }: { reason: keyof typeof headings }) {
  return (
    <main className="flex h-full items-center justify-center p-6">
      <div className="w-full max-w-md rounded-lg border border-line bg-panel p-6">
        <h1 className="text-[15px] font-semibold">{headings[reason]}</h1>
        {reason === "unreachable" ? (
          <p className="mt-2 text-muted">Check that the Host is still running, then reload this page.</p>
        ) : (
          <>
            <p className="mt-2 text-muted">
              Open the link that <code className="font-mono text-fg">capinaut-host</code> printed when it started. Each
              link works once.
            </p>
            <p className="mt-3 text-muted">For a new link, run this on the Host:</p>
            <pre className="mt-2 rounded border border-line bg-bg px-3 py-2 font-mono text-[12px] text-fg">
              capinaut-host link
            </pre>
          </>
        )}
      </div>
    </main>
  );
}
