import { createHash, randomBytes, randomUUID } from "node:crypto";
import { chmodSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { SessionGrant } from "@capinaut/contracts";

/**
 * Who may connect to this Host.
 *
 * Slice 1 has one way in: a one-time link token, printed by the Host, traded
 * once for a device session secret. Both are stored only as SHA-256 hashes,
 * in the Host's data directory, readable by the user alone. The link token
 * file is read on every trade, so `capinaut-host link` can add a token from
 * another process while the Host runs.
 */
export interface Device {
  readonly id: string;
  readonly label: string;
  readonly createdAt: string;
  /** Signed in with a link printed on this machine, so it counts as on the Host. */
  readonly onHost: boolean;
}

export interface DeviceAuth {
  readonly issueLinkToken: () => string;
  readonly exchange: (token: string) => SessionGrant | undefined;
  readonly verify: (sessionSecret: string) => Device | undefined;
  /** What a device is called, to name it where its changes show. */
  readonly label: (deviceId: string) => string | undefined;
}

interface StoredLinkToken {
  readonly hash: string;
  readonly expiresAt: number;
}

interface StoredDevice extends Device {
  readonly secretHash: string;
}

const LINK_TOKENS_FILE = "link-tokens.json";
const DEVICES_FILE = "devices.json";

const sha256 = (value: string) => createHash("sha256").update(value).digest("hex");
const secret = () => randomBytes(32).toString("base64url");

const readJson = <A>(path: string, fallback: A): A => {
  try {
    return JSON.parse(readFileSync(path, "utf8")) as A;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return fallback;
    throw error;
  }
};

const writeJson = (path: string, value: unknown) => {
  const tmp = `${path}.${process.pid}.tmp`;
  writeFileSync(tmp, `${JSON.stringify(value, null, 2)}\n`, { mode: 0o600 });
  chmodSync(tmp, 0o600);
  renameSync(tmp, path);
};

export const openDeviceAuth = (
  dataDir: string,
  options: { readonly now?: () => number; readonly linkTokenTtlMs?: number } = {},
): DeviceAuth => {
  const now = options.now ?? Date.now;
  const ttl = options.linkTokenTtlMs ?? 60 * 60 * 1000;
  mkdirSync(dataDir, { recursive: true, mode: 0o700 });
  const tokensPath = join(dataDir, LINK_TOKENS_FILE);
  const devicesPath = join(dataDir, DEVICES_FILE);

  // A device's label doesn't change once it's linked.
  const labels = new Map<string, string>();

  const liveTokens = () =>
    readJson<Array<StoredLinkToken>>(tokensPath, []).filter((t) => t.expiresAt > now());

  return {
    issueLinkToken: () => {
      const token = secret();
      writeJson(tokensPath, [...liveTokens(), { hash: sha256(token), expiresAt: now() + ttl }]);
      return token;
    },
    exchange: (token) => {
      if (token.length === 0) return undefined;
      const tokens = liveTokens();
      const hash = sha256(token);
      if (!tokens.some((t) => t.hash === hash)) return undefined;
      writeJson(tokensPath, tokens.filter((t) => t.hash !== hash));
      const sessionSecret = secret();
      const device: StoredDevice = {
        id: randomUUID(),
        label: "Browser on this machine",
        createdAt: new Date(now()).toISOString(),
        onHost: true,
        secretHash: sha256(sessionSecret),
      };
      writeJson(devicesPath, [...readJson<Array<StoredDevice>>(devicesPath, []), device]);
      return { sessionSecret, deviceId: device.id };
    },
    verify: (sessionSecret) => {
      if (sessionSecret.length === 0) return undefined;
      const hash = sha256(sessionSecret);
      const found = readJson<Array<StoredDevice>>(devicesPath, []).find((d) => d.secretHash === hash);
      if (found === undefined) return undefined;
      const { secretHash: _, ...device } = found;
      return device;
    },
    label: (deviceId) => {
      const known = labels.get(deviceId);
      if (known !== undefined) return known;
      const found = readJson<Array<StoredDevice>>(devicesPath, []).find((d) => d.id === deviceId)?.label;
      if (found !== undefined) labels.set(deviceId, found);
      return found;
    },
  };
};
