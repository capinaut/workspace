import { SESSION_PATH, type SessionGrant } from "@capinaut/contracts";

/** Where a Client keeps its device session secret (localStorage in a browser). */
export interface SessionStore {
  readonly get: () => string | undefined;
  readonly set: (sessionSecret: string) => void;
  readonly clear: () => void;
}

export const memorySessionStore = (initial?: string): SessionStore => {
  let value = initial;
  return {
    get: () => value,
    set: (next) => {
      value = next;
    },
    clear: () => {
      value = undefined;
    },
  };
};

/** Reads the one-time token from a sign-in link's fragment (`#token=…`). */
export const tokenFromHash = (hash: string): string | undefined => {
  const token = new URLSearchParams(hash.replace(/^#/, "")).get("token");
  return token === null || token === "" ? undefined : token;
};

/** Trades a one-time link token for a device session. A wrong or used token is refused. */
export const signIn = async (origin: string, token: string): Promise<SessionGrant | "refused"> => {
  const response = await fetch(`${origin}${SESSION_PATH}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ token }),
  });
  if (response.status === 401) return "refused";
  if (!response.ok) throw new Error(`Sign-in failed: HTTP ${response.status}`);
  return (await response.json()) as SessionGrant;
};

/** Asks the Host whether this device's session is still good. */
export const checkSession = async (
  origin: string,
  sessionSecret: string,
): Promise<"ok" | "refused" | "unreachable"> => {
  try {
    const response = await fetch(`${origin}${SESSION_PATH}`, {
      headers: { authorization: `Bearer ${sessionSecret}` },
    });
    if (response.status === 401) return "refused";
    return response.ok ? "ok" : "unreachable";
  } catch {
    return "unreachable";
  }
};
