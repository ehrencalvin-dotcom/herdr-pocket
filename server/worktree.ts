// Neuer Agent in einem eigenen git worktree: Ordner neben dem Projekt im Projektordner (<projekt>-<branch>),
// damit er wie jedes Projekt in der Liste erscheint und parallel laufende Agents sich nicht in die Quere kommen.
import { existsSync, realpathSync } from "fs";
import { basename, join } from "path";
import { SAFE, type Exec } from "./git.ts";

export class WorktreeError extends Error { constructor(public status: number, msg: string) { super(msg); } }

const ENV = { GIT_TERMINAL_PROMPT: "0" };

export async function addWorktree(exec: Exec, repoDir: string, projectsRoot: string, branch: string): Promise<{ name: string; dir: string; branch: string; created: boolean }> {
  const b = String(branch || "").trim();
  if (!b || b.length > 100 || b.startsWith("-") || !/^[A-Za-z0-9._/-]+$/.test(b)) throw new WorktreeError(400, "Branch-Name ungültig");
  const ok = await exec(["git", "check-ref-format", "--branch", b], { timeoutMs: 5000, env: ENV });
  if (ok.code !== 0) throw new WorktreeError(400, "Branch-Name ungültig");
  const top = await exec(["git", "-C", repoDir, ...SAFE, "rev-parse", "--show-toplevel"], { timeoutMs: 5000, env: ENV });
  if (top.code !== 0) throw new WorktreeError(400, "Der Projektordner ist kein Git-Repository");
  let root: string;
  try { root = realpathSync(top.out.trim()); } catch { throw new WorktreeError(400, "Der Projektordner ist kein Git-Repository"); }
  const slug = b.replace(/[^A-Za-z0-9._-]+/g, "-").replace(/^[.-]+|[.-]+$/g, "");
  const name = basename(repoDir) + "-" + slug;
  const dir = join(projectsRoot, name);
  if (existsSync(dir)) throw new WorktreeError(409, "Den Ordner " + name + " gibt es schon");
  const has = await exec(["git", "-C", root, ...SAFE, "show-ref", "--verify", "--quiet", "refs/heads/" + b], { timeoutMs: 5000, env: ENV });
  // Nur auf origin (z. B. ein PR-Branch): lokal mit Tracking anlegen statt still einen neuen Branch von HEAD
  const remote = has.code !== 0 && (await exec(["git", "-C", root, ...SAFE, "show-ref", "--verify", "--quiet", "refs/remotes/origin/" + b], { timeoutMs: 5000, env: ENV })).code === 0;
  const created = has.code !== 0 && !remote;
  const args = remote ? ["worktree", "add", "-q", "--track", "-b", b, dir, "origin/" + b] : created ? ["worktree", "add", "-q", "-b", b, dir] : ["worktree", "add", "-q", dir, b];
  const r = await exec(["git", "-C", root, ...SAFE, ...args], { timeoutMs: 120_000, env: ENV });
  if (r.code !== 0) throw new WorktreeError(r.err.includes("already") ? 409 : 500, "Worktree ließ sich nicht anlegen: " + r.err.trim().split("\n").slice(-2).join(" ").slice(0, 300));
  return { name, dir, branch: b, created };
}

// Start des Agents gescheitert: den eben angelegten Worktree wieder entfernen, einen dafür neu angelegten Branch auch
export async function dropWorktree(exec: Exec, repoDir: string, w: { dir: string; branch: string; created: boolean }): Promise<void> {
  await exec(["git", "-C", repoDir, ...SAFE, "worktree", "remove", "--force", w.dir], { timeoutMs: 30_000, env: ENV });
  if (w.created) await exec(["git", "-C", repoDir, ...SAFE, "branch", "-D", "--", w.branch], { timeoutMs: 5000, env: ENV });
}
