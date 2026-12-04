// Update der App aus GitHub: neuen Stand erkennen, nur getestete Stände anbieten, mit einem Klick übernehmen.
// Ablauf beim Übernehmen: fast-forward auf origin/<branch>, bun install, den neuen Stand probeweise auf einem freien
// Port starten (eigener leerer Zustandsordner, ohne herdr), erst wenn der antwortet neu starten. Sonst zurück auf den
// alten Stand. Den Neustart macht systemd (Restart=on-failure): die App beendet sich mit Code 75.
import { mkdtempSync, rmSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import type { Exec } from "./git.ts";

export type Ci = "ok" | "fail" | "pending" | "none" | "unknown";
export type UpdateCommit = { sha: string; at: number; subject: string };
export type Release = { tag: string; sha: string; name: string; notes: string; url: string; at: number };
export type UpdateInfo = {
  branch: string; current: string; latest: string; behind: number; ahead: number; dirty: boolean;
  commits: UpdateCommit[]; ci: Ci; ciUrl: string; github: string | null; checkedAt: number; error?: string;
  // Kanal "release" (server/release.ts): neuester Release, Tag des laufenden Stands, laufender Stand neuer als der
  // Release; note: Hinweis zum Kanal (z. B. Ordner folgt nicht main)
  lock?: string | null;
  pr?: { number: number; title: string; state: "open" | "closed" | "merged" };   // nur im PR-Test
  channel?: "release" | "dev"; release?: Release | null; version?: string | null; newer?: boolean; note?: string;
};
export class UpdateError extends Error { constructor(public status: number, msg: string) { super(msg); } }

// "https://github.com/owner/repo(.git)" oder "git@github.com:owner/repo.git" -> "owner/repo"
export function githubRepo(url: string): string | null {
  const m = /github\.com[/:]([\w.-]+)\/([\w.-]+?)(?:\.git)?\/?$/.exec(url.trim());
  return m ? m[1] + "/" + m[2] : null;
}

// Prüfläufe (GitHub Actions) eines Commits zusammenfassen
export function ciState(runs: { status: string; conclusion: string | null }[]): Ci {
  if (!runs.length) return "none";
  if (runs.some(r => r.status === "completed" && !["success", "skipped", "neutral"].includes(r.conclusion || ""))) return "fail";
  if (runs.some(r => r.status !== "completed")) return "pending";
  return "ok";
}

// Zustand des Workflows CI (ci.yml, Ereignis push) für einen Commit. Andere Läufe am Commit (Release, Image) zählen
// nicht, sonst wäre ein Commit während eines Releases "laufend" oder nach einem abgebrochenen Release "rot".
export async function ciOf(f: typeof fetch, repo: string, sha: string): Promise<Ci> {
  try {
    const r = await f("https://api.github.com/repos/" + repo + "/actions/runs?head_sha=" + sha + "&event=push&per_page=50", { headers: { accept: "application/vnd.github+json", "user-agent": "herdr-pocket" } });
    if (!r.ok) return "unknown";
    const runs = (((await r.json()) as any).workflow_runs || []).filter((x: any) => x.path === ".github/workflows/ci.yml")
      .sort((a: any, b: any) => String(b.created_at).localeCompare(String(a.created_at)));
    if (!runs.length) return "none";
    if (runs[0].status !== "completed") return "pending";
    return runs[0].conclusion === "success" ? "ok" : "fail";
  } catch { return "unknown"; }
}

async function git(exec: Exec, root: string, args: string[], timeoutMs = 30_000) {
  const r = await exec(["git", "-C", root, ...args], { timeoutMs });
  if (r.code !== 0) throw new UpdateError(500, "git " + args[0] + ": " + (r.err || r.out).trim().slice(0, 300));
  return r.out.trim();
}

export async function checkUpdate(exec: Exec, root: string, fetchFn: typeof fetch = fetch, now = Date.now()): Promise<UpdateInfo> {
  const branch = await git(exec, root, ["rev-parse", "--abbrev-ref", "HEAD"]);
  const url = await git(exec, root, ["remote", "get-url", "origin"]);
  await git(exec, root, ["fetch", "--quiet", "origin", branch], 60_000);
  const current = await git(exec, root, ["rev-parse", "HEAD"]);
  const latest = await git(exec, root, ["rev-parse", "origin/" + branch]);
  const [ahead, behind] = (await git(exec, root, ["rev-list", "--left-right", "--count", "HEAD...origin/" + branch])).split(/\s+/).map(Number);
  // Nur geänderte verfolgte Dateien zählen; neue, unverfolgte Dateien stören ein fast-forward nicht
  const dirty = !!(await git(exec, root, ["status", "--porcelain", "--untracked-files=no"]));
  const log = behind ? await git(exec, root, ["log", "--format=%H%x1f%ct%x1f%s", "-30", "HEAD..origin/" + branch]) : "";
  const commits = log ? log.split("\n").map(l => { const [sha, ct, subject] = l.split("\x1f"); return { sha, at: Number(ct) * 1000, subject }; }) : [];
  const github = githubRepo(url);
  let ci: Ci = "unknown", ciUrl = "";
  if (github && behind) {
    ciUrl = "https://github.com/" + github + "/commit/" + latest;
    ci = await ciOf(fetchFn, github, latest);
  }
  return { branch, current, latest, behind, ahead, dirty, commits, ci, ciUrl, github, checkedAt: now };
}

// Warum ein Update gerade nicht geht (null = geht)
export function blocker(u: UpdateInfo): string | null {
  if (u.lock) return u.lock;
  if (u.pr) {
    if (u.pr.state === "merged") return "Dieser PR ist gemergt, bitte zurück zu Production";
    if (u.pr.state === "closed") return "Dieser PR ist geschlossen, bitte zurück zu Production";
    if (!u.behind) return "Schon auf dem neuesten Stand des PRs";
    if (u.ci !== "ok") return "Die Tests auf GitHub sind für diesen PR nicht grün";
    if (u.dirty) return "Im App-Ordner gibt es lokale Änderungen, erst committen oder verwerfen";
    return null;
  }
  if (u.channel === "release") {
    if (!u.release) return "Noch kein Release veröffentlicht";
    if (u.newer) return "Dieser Stand ist neuer als der letzte Release (" + u.release.tag + ")";
    if (!u.behind) return "Schon auf dem neuesten Stand";
    if (u.ci === "pending") return "Das Image für diesen Release fehlt noch, das Update geht erst, wenn es gebaut ist";
    if (u.dirty) return "Im App-Ordner gibt es lokale Änderungen, erst committen oder verwerfen";
    return null;
  }
  if (!u.behind) return "Schon auf dem neuesten Stand";
  if (u.dirty) return "Im App-Ordner gibt es lokale Änderungen, erst committen oder verwerfen";
  if (u.ahead) return "Der App-Ordner hat eigene Commits, die nicht auf GitHub sind";
  if (u.github && u.ci === "fail") return "Die Tests auf GitHub sind für diesen Stand fehlgeschlagen";
  if (u.github && u.ci === "pending") return "Die Tests auf GitHub laufen noch, bitte gleich nochmal";
  if (u.github && u.ci !== "ok") return "Für diesen Stand gibt es kein Testergebnis von GitHub";
  return null;
}

// Neuen Stand probeweise starten: freier Port, leerer Zustand, kein herdr, Entwicklungsmodus nur auf 127.0.0.1
export async function smokeTest(root: string, bun: string, timeoutMs = 20_000): Promise<string | null> {
  const port = 20000 + Math.floor(Math.random() * 20000);
  const state = mkdtempSync(join(tmpdir(), "herdr-pocket-probe-"));
  const p = Bun.spawn([bun, "server/main.ts"], {
    cwd: root, stdin: "ignore", stdout: "pipe", stderr: "pipe",
    env: { ...process.env, HOST: "127.0.0.1", PORT: String(port), HERDR_APP_DEV: "1", HERDR_APP_STATE: state, HERDR_SOCKET: join(state, "kein-herdr.sock"), HERDR_APP_BROWSER_UPSTREAM: "", HERDR_APP_GROQ_KEY_FILE: "" },
  });
  try {
    const until = Date.now() + timeoutMs;
    while (Date.now() < until) {
      if (p.exitCode !== null) return "Neuer Stand startet nicht: " + (await new Response(p.stderr).text()).trim().slice(-400);
      try {
        const r = await fetch("http://127.0.0.1:" + port + "/api/health", { signal: AbortSignal.timeout(1000) });
        if (r.ok) {
          const page = await fetch("http://127.0.0.1:" + port + "/", { signal: AbortSignal.timeout(2000) });
          return page.ok ? null : "Neuer Stand liefert die Seite nicht (" + page.status + ")";
        }
      } catch {}
      await Bun.sleep(300);
    }
    return "Neuer Stand antwortet nicht";
  } finally {
    p.kill(); await p.exited.catch(() => {});
    rmSync(state, { recursive: true, force: true });
  }
}

export async function applyUpdate(exec: Exec, root: string, bun: string, u: UpdateInfo, smoke = smokeTest): Promise<{ from: string; to: string }> {
  const why = blocker(u); if (why) throw new UpdateError(409, why);
  const prev = await git(exec, root, ["rev-parse", "HEAD"]);
  const back = async () => {
    await exec(["git", "-C", root, "reset", "--hard", "--quiet", prev], { timeoutMs: 30_000 });
    await exec([bun, "install", "--frozen-lockfile"], { cwd: root, timeoutMs: 300_000 });
  };
  await git(exec, root, ["merge", "--ff-only", "--quiet", u.latest]);
  const inst = await exec([bun, "install", "--frozen-lockfile"], { cwd: root, timeoutMs: 300_000 });
  if (inst.code !== 0) { await back(); throw new UpdateError(500, "bun install ging nicht, alter Stand bleibt: " + (inst.err || inst.out).trim().slice(-300)); }
  const bad = await smoke(root, bun);
  if (bad) { await back(); throw new UpdateError(500, bad + ". Alter Stand bleibt."); }
  return { from: prev, to: u.latest };
}
