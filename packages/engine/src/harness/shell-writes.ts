import { basename, join, resolve } from "node:path";
import { programIn, type ShellCommand, someCommand } from "./shell-commands.ts";

// Whether a shell command plainly writes in a folder a session only reads (the
// analyst's `notes/`, a Dossier's `field-notes/`), so it can be refused with the
// reason before it runs.
//
// It refuses only what it can tell writes there: output redirected to a path
// in the folder, and a few programs that change files (rm, mv, cp, touch, tee,
// sed -i, …) given one, after `cd`s, simple variables and `$(pwd)`. Anything
// else runs. It doesn't follow paths a command works out or is piped
// (`find notes | xargs rm`, `for f in notes/*`), read code (`python3 -c`, a
// script), or know every program (`git checkout notes/`, `tar -x`), and it
// shouldn't grow to: no reading of a command's text is complete. What
// protects the analyst's notes is the guard on what reaches the disk
// (research-files.ts), which holds whatever wrote it.

export interface ProtectedFolder {
  /** Whether a path is in the folder, or is it. */
  readonly holds: (path: string) => boolean;
  /** Whether the folder is in a path: removing that removes it too. */
  readonly under: (path: string) => boolean;
  /** Whether a path with wildcards can match it or something in it. */
  readonly matches: (path: string) => boolean;
}

/** These change every file they're given. */
const CHANGERS = new Set(["rm", "mv", "rmdir", "unlink", "shred", "touch", "truncate", "tee", "chmod", "chown"]);
/** These take a folder with what's in it. */
const TAKERS = new Set(["rm", "mv"]);
/** These write where they copy to. */
const COPIERS = new Set(["cp", "mv", "rsync", "install", "ln"]);
/** The option that makes these change the files they're given. */
const IN_PLACE = new Map<string, RegExp>([
  ["sed", /^(-[nErsuz]*i|--in-place)/],
  ["perl", /^-[acnpswlW0-9]*i/],
  ["yq", /^(-i|--inplace)$/],
  ["awk", /^inplace$/],
  ["gawk", /^inplace$/],
]);

export const writesIn = (folder: ProtectedFolder, command: string, cwd: string): boolean => {
  let here = cwd;
  const inFolder = (path: string) => {
    const full = resolve(here, path);
    return folder.holds(full) || (/[*?[{]/.test(path) && folder.matches(full));
  };

  /** Whether one command writes in the folder. */
  const writes = ({ name, args }: Pick<ShellCommand, "name" | "args">): boolean => {
    // Only read: the file `touch -r` takes the time of, `truncate -r` the size, `chmod --reference` the mode.
    const paths = args.filter((a, i) => !a.startsWith("-") && !(args[i - 1] === "--reference" || (args[i - 1] === "-r" && /^(touch|truncate)$/.test(name))));
    if (name === "find") {
      const run = args.findIndex((a) => /^-(exec|execdir|ok|okdir)$/.test(a));
      const from = paths.filter(inFolder);
      return from.length > 0 && (args.includes("-delete") || (run >= 0 && writes(programIn(args.slice(run + 1).flatMap((a) => (a === "{}" ? from : a))))));
    }
    if (CHANGERS.has(name) && paths.some((p) => inFolder(p) || (TAKERS.has(name) && folder.under(resolve(here, p))))) return true;
    if (COPIERS.has(name)) {
      const option = args.findIndex((a) => a === "-t" || a.startsWith("--target-directory"));
      // `ln` with one path puts the link where it runs.
      const target = option < 0 ? (name === "ln" && paths.length === 1 ? "." : paths.at(-1)) : args[option]!.includes("=") ? args[option]!.split("=")[1] : args[option + 1];
      // The folder itself, or a copy of one by its name put where it is.
      return target !== undefined && (inFolder(target) || paths.some((p) => p !== target && inFolder(join(target, basename(p)))));
    }
    const inPlace = IN_PLACE.get(name);
    return inPlace !== undefined && args.some((a) => inPlace.test(a)) && paths.some(inFolder);
  };

  return someCommand(command, cwd, (given) => {
    here = given.here;
    return given.outputs.some(inFolder) || writes(given);
  });
};
