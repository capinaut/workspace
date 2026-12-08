/**
 * Sign-in over HTTP, before the WebSocket opens.
 *
 * The Host prints a link with a one-time token in its fragment
 * (`/#token=…`), so the token never reaches a server log. The Client trades
 * it once at `POST /api/session` for a device session secret, then opens the
 * WebSocket offering two subprotocols: the contract's and one carrying the
 * secret. Browsers can't set headers on a WebSocket, so the secret travels
 * in `Sec-WebSocket-Protocol`; the Host answers with the contract's only.
 */
export const WS_PATH = "/ws";
export const SESSION_PATH = "/api/session";
export const WS_PROTOCOL = "capinaut.v1";
export const SESSION_PROTOCOL_PREFIX = "capinaut.session.";

export interface SessionGrant {
  readonly sessionSecret: string;
  readonly deviceId: string;
}

/** Reads the secret back out of a `Sec-WebSocket-Protocol` header value. */
export const sessionSecretFromProtocols = (header: string | undefined): string | undefined => {
  if (header === undefined) return undefined;
  for (const raw of header.split(",")) {
    const value = raw.trim();
    if (value.startsWith(SESSION_PROTOCOL_PREFIX)) {
      const secret = value.slice(SESSION_PROTOCOL_PREFIX.length);
      return secret.length > 0 ? secret : undefined;
    }
  }
  return undefined;
};

export const sessionProtocols = (sessionSecret: string): Array<string> => [
  WS_PROTOCOL,
  `${SESSION_PROTOCOL_PREFIX}${sessionSecret}`,
];
