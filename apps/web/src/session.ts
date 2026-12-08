import {
  connectToHost,
  signIn,
  tokenFromHash,
  type HostConnection,
  type SessionStore,
} from "@capinaut/client-runtime";

const KEY = "capinaut.session";

/** The device session secret, kept per origin, so per Host. */
export const sessionStore: SessionStore = {
  get: () => localStorage.getItem(KEY) ?? undefined,
  set: (secret) => localStorage.setItem(KEY, secret),
  clear: () => localStorage.removeItem(KEY),
};

export type Start =
  | { readonly kind: "connected"; readonly connection: HostConnection }
  | { readonly kind: "signed-out"; readonly reason: "no-session" | "link-refused" | "session-refused" }
  | { readonly kind: "unreachable" };

/**
 * Signs in with the link's one-time token when the URL carries one, then
 * connects. The token leaves the address bar straight away, so it isn't kept
 * in history or bookmarked.
 */
export const start = async (): Promise<Start> => {
  const origin = window.location.origin;
  const token = tokenFromHash(window.location.hash);
  if (token !== undefined) {
    history.replaceState(null, "", window.location.pathname + window.location.search);
    const grant = await signIn(origin, token).catch(() => "unreachable" as const);
    if (grant === "unreachable") return { kind: "unreachable" };
    if (grant === "refused") return { kind: "signed-out", reason: "link-refused" };
    sessionStore.set(grant.sessionSecret);
  }
  const sessionSecret = sessionStore.get();
  if (sessionSecret === undefined) return { kind: "signed-out", reason: "no-session" };
  return { kind: "connected", connection: connectToHost({ origin, sessionSecret }) };
};
