// Einrichtungsassistent beim ersten Besuch: welche Konten er anbietet und ob er schon durchlaufen ist ($STATE/setup.json).
import { existsSync, readFileSync, writeFileSync, renameSync, chmodSync } from "fs";
import { join } from "path";
import type { Account, AccountProvider } from "./accounts.ts";

// Claude und Codex, wenn als Agent gewählt; GitHub, wenn die Funktion Pull Requests und CI an ist
export function setupSteps(f: { kinds: string[]; gh?: boolean }): AccountProvider[] {
  const s: AccountProvider[] = [];
  if (f.kinds.includes("claude")) s.push("claude");
  if (f.kinds.includes("codex")) s.push("codex");
  if (f.gh) s.push("gh");
  return s;
}

export function setupDone(stateDir: string): boolean {
  try { return JSON.parse(readFileSync(join(stateDir, "setup.json"), "utf8"))?.done === true; } catch { return false; }
}

export function markSetupDone(stateDir: string, now = Date.now()): void {
  const f = join(stateDir, "setup.json"), tmp = f + ".tmp";
  writeFileSync(tmp, JSON.stringify({ done: true, at: now }) + "\n", { mode: 0o600 }); chmodSync(tmp, 0o600); renameSync(tmp, f);
}

export function shouldShow(done: boolean, accounts: Account[]): boolean {
  return !done && accounts.some(a => a.installed && !a.loggedIn);
}

