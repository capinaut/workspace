import { createContext, useContext, useMemo, useSyncExternalStore } from "react";
import { emptySubscription, type HostConnection, type Watch, type WatchSnapshot } from "@capinaut/client-runtime";

export const ConnectionContext = createContext<HostConnection | null>(null);

export const useConnection = (): HostConnection => {
  const connection = useContext(ConnectionContext);
  if (connection === null) throw new Error("useConnection outside a connection");
  return connection;
};

/** Watches a subscription on the Host while the component is shown. */
export const useWatch = <A, E>(make: (connection: HostConnection) => Watch<A, E>, key: string): WatchSnapshot<A, E> => {
  const connection = useConnection();
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const watch = useMemo(() => make(connection), [connection, key]);
  return useSyncExternalStore(watch.subscribe, watch.getSnapshot);
};

const idle: WatchSnapshot<never, never> = { state: emptySubscription(), error: undefined };
const idleWatch: Watch<never, never> = { getSnapshot: () => idle, subscribe: () => () => {} };

/** Watches a subscription only while `enabled`; otherwise nothing, with no value. */
export const useWatchIf = <A, E>(enabled: boolean, make: (connection: HostConnection) => Watch<A, E>, key: string): WatchSnapshot<A, E> =>
  useWatch<A, E>((c) => (enabled ? make(c) : idleWatch), enabled ? key : "idle");
