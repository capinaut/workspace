import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const created: string[] = [];

// On exit rather than in an `after` hook: stores and gateways may still write until the test
// process ends, and a folder removed earlier would be written again.
process.on("exit", () => {
  for (const dir of created) {
    try {
      rmSync(dir, { recursive: true, force: true, maxRetries: 3 });
    } catch (error) {
      console.error(`Could not remove the test folder ${dir}:`, error);
    }
  }
});

/** A new temporary folder that is removed when the test process exits. Tests use this instead of `mkdtempSync`. */
export function tempDir(prefix = "capinaut-gw-"): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  created.push(dir);
  return dir;
}
