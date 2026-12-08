import { useSyncExternalStore } from "react";
import type { HostConnection } from "@capinaut/client-runtime";
import { ConnectionContext } from "./connection.tsx";
import { SignedOut } from "./SignedOut.tsx";
import { Shell } from "./Shell.tsx";
import { sessionStore, type Start } from "./session.ts";

export function App({ start }: { start: Start }) {
  switch (start.kind) {
    case "connected":
      return <Connected connection={start.connection} />;
    case "signed-out":
      return <SignedOut reason={start.reason} />;
    case "unreachable":
      return <SignedOut reason="unreachable" />;
  }
}

function Connected({ connection }: { connection: HostConnection }) {
  const snapshot = useSyncExternalStore(connection.subscribe, connection.getSnapshot);
  if (snapshot.status === "refused") {
    sessionStore.clear();
    return <SignedOut reason="session-refused" />;
  }
  return (
    <ConnectionContext value={connection}>
      <Shell snapshot={snapshot} />
    </ConnectionContext>
  );
}
