// PR testen: Zustand des App-Ordners (Production, PR-Test oder unbekannt) und die Sperre für Ordner, die schon
// als Entwicklungsordner dienen. Der Marker pr-test.json liegt im Zustandsordner und wird als eine Zeile
// geschrieben, weil ihn später ein Shell-Skript liest.
import { existsSync, lstatSync, readFileSync, writeFileSync, rmSync } from "fs";
import { join } from "path";
import type { Exec } from "./git.ts";

export type PrMarker = { number: number; title: string; sha: string; prodSha: string; switchedAt: number; healthy: boolean; attempts: number; backup: string; appDir: string; unit: string };
export type AppState = { kind: "production" | "prtest" | "unknown"; branch: string; head: string; marker: PrMarker | null; lock: string | null };

const markerFile = (stateDir: string) => join(stateDir, "pr-test.json");

export function readMarker(stateDir: string): PrMarker | null {
  try {
    const m = JSON.parse(readFileSync(markerFile(stateDir), "utf8"));
    return m && typeof m === "object" && typeof m.sha === "string" ? (m as PrMarker) : null;
  } catch { return null; }
}
export function writeMarker(stateDir: string, m: PrMarker): void { writeFileSync(markerFile(stateDir), JSON.stringify(m) + "\n"); }
export function clearMarker(stateDir: string): void { rmSync(markerFile(stateDir), { force: true }); }

export const WORKTREE_LOCK = "Die App läuft aus einem Entwicklungsordner. install-legacy.sh erneut ausführen, dann bekommt sie einen eigenen Ordner.";

// Gesperrt, wenn der Ordner weitere Worktrees hat oder selbst ein verknüpfter Worktree ist (.git ist dann eine Datei)
export async function worktreeLock(exec: Exec, root: string): Promise<string | null> {
  try { if (existsSync(join(root, ".git")) && lstatSync(join(root, ".git")).isFile()) return WORKTREE_LOCK; } catch {}
  const r = await exec(["git", "-C", root, "worktree", "list", "--porcelain"], { timeoutMs: 10_000 });
  if (r.code === 0 && r.out.split("\n").filter(l => l.startsWith("worktree ")).length > 1) return WORKTREE_LOCK;
  return null;
}

export async function appState(exec: Exec, root: string, stateDir: string): Promise<AppState> {
  const rev = async (...a: string[]) => { const r = await exec(["git", "-C", root, "rev-parse", ...a], { timeoutMs: 10_000 }); return r.code === 0 ? r.out.trim() : ""; };
  const branch = await rev("--abbrev-ref", "HEAD");
  const head = await rev("HEAD");
  const marker = readMarker(stateDir);
  const lock = await worktreeLock(exec, root);
  const kind = marker ? (head && head === marker.sha ? "prtest" : "unknown") : branch === "main" ? "production" : "unknown";
  return { kind, branch, head, marker, lock };
}
