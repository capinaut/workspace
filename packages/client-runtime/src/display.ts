import type { ConnectionSnapshot } from "./connection.ts";

/** How every Client words the connection, e.g. in the sidebar footer. */
export const connectionLabel = (snapshot: ConnectionSnapshot): string => {
  const name = snapshot.host?.hostName;
  switch (snapshot.status) {
    case "connecting":
      return "Connecting…";
    case "connected":
      return `Connected to ${name}`;
    case "disconnected":
      return name === undefined ? "Can't reach the Host" : `Disconnected from ${name}`;
    case "refused":
      return "Signed out";
  }
};

/** The short form, for tight places like the sidebar footer. */
export const connectionShortLabel = (snapshot: ConnectionSnapshot): string =>
  snapshot.status === "disconnected" && snapshot.host !== undefined
    ? `${snapshot.host.hostName} · offline`
    : connectionLabel(snapshot);
