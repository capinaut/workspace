import { execFileSync } from "node:child_process";
import { userInfo } from "node:os";

// Who My own statement names (`analyst=`, FORMAT.md §4.3, which allows a
// handle): the Host's `--analyst` setting, else the analyst's git name, else
// their OS account's name. A system account's name (`root`) names nobody, so
// it's used only when there's no other.

export interface NameSources {
  /** `git config user.name`, if set. */
  readonly gitName: () => string | undefined;
  /** The OS account's name. */
  readonly account: () => string | undefined;
}

const SYSTEM_ACCOUNTS = new Set(["root", "admin", "administrator", "user", "nobody", "daemon", "ubuntu", "ec2-user", "node"]);

const quietly = (read: () => string | undefined) => () => {
  try {
    return read();
  } catch {
    return undefined;
  }
};

export const machineNames: NameSources = {
  gitName: quietly(() => execFileSync("git", ["config", "--get", "user.name"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], timeout: 2000 })),
  account: quietly(() => userInfo().username),
};

const namesOf = (sources: NameSources) => [sources.gitName(), sources.account()].map((name) => name?.trim() ?? "").filter((name) => name !== "");
const aPerson = (name: string) => !SYSTEM_ACCOUNTS.has(name.toLowerCase());

export const analystNameOf = (setting: string | undefined, sources: NameSources = machineNames): string => {
  const given = setting?.trim();
  if (given) return given;
  const names = namesOf(sources);
  return names.find(aPerson) ?? names[0] ?? "analyst";
};

/** The name to suggest when the analyst is asked who signs: empty when the machine only knows a system account's. */
export const suggestedNameOf = (setting: string | undefined, sources: NameSources = machineNames): string => setting?.trim() || (namesOf(sources).find(aPerson) ?? "");
