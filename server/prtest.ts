// PR testen: Zustand des App-Ordners (Production, PR-Test oder unbekannt) und die Sperre für Ordner, die schon
// als Entwicklungsordner dienen. Der Marker pr-test.json liegt im Zustandsordner und wird als eine Zeile
// geschrieben, weil ihn später ein Shell-Skript liest.
import { existsSync, lstatSync, readFileSync, writeFileSync, rmSync, renameSync, mkdirSync, chmodSync, cpSync, readdirSync } from "fs";
import { homedir } from "os";
import { dirname, join } from "path";
import { CHECK_STATE, type Exec } from "./git.ts";
import { smokeTest, UpdateError } from "./update.ts";

export type PrMarker = { number: number; title: string; sha: string; prodSha: string; switchedAt: number; healthy: boolean; attempts: number; backup: string; appDir: string; unit: string };
export type AppState = { kind: "production" | "prtest" | "unknown"; branch: string; head: string; marker: PrMarker | null; lock: string | null };

const markerFile = (stateDir: string) => join(stateDir, "pr-test.json");

export function readMarker(stateDir: string): PrMarker | null {
  try {
    const m = JSON.parse(readFileSync(markerFile(stateDir), "utf8"));
    return m && typeof m === "object" && typeof m.sha === "string" ? (m as PrMarker) : null;
  } catch { return null; }
}
// Atomar über Umbenennen: der Wächter liest die Datei jederzeit
export function writeMarker(stateDir: string, m: PrMarker): void {
  const f = markerFile(stateDir), t = f + ".tmp";
  writeFileSync(t, JSON.stringify(m) + "\n", { mode: 0o600 });
  renameSync(t, f);
}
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

// ---------- Berechtigung, PR-Liste, Wechsel und Rückkehr (Spec Abschnitte 1, 4, 5, 6, 8) ----------

export type PrItem = { number: number; title: string; author: string; sha: string; fork: boolean; ci: "ok" | "fail" | "pending" | "none"; foreign: boolean; tooOld: boolean; updatedAt: string };
export type Rollback = { number: number; title: string; reason: string; log: string; at: number; codeReset: boolean };

const GUARD_FILE = "bin/pr-guard.sh";
const SHA_RE = /^[0-9a-f]{7,64}$/;
const MAX_BACKUP = 200 * 1024 * 1024;
const SWITCH_WINDOW = 6 * 60_000;   // länger als bun install (5 Minuten) und Probestart zusammen
const LIVE_UPLOADS = ".pr-guard-live-uploads";   // dasselbe Merkzeichen wie in bin/pr-guard.sh
export const GUARD_MISSING = "Der Wächter ist nicht eingerichtet. install-legacy.sh erneut ausführen.";
export const PR_CHANGED = "PR hat sich geändert, bitte neu laden";
export const backupPath = (stateDir: string) => join(dirname(stateDir.replace(/\/+$/, "")), "herdr-app.pr-backup");
export const guardPath = (home: string) => join(home, ".local/share/herdr-pocket/pr-guard.sh");

// PR-Köpfe landen in einem eigenen Ref statt in FETCH_HEAD: ein gleichzeitiger fetch (Update-Prüfung, PR-Liste)
// kann so den eben geprüften Stand nicht unter einem anderen Aufruf austauschen
export const prRef = (n: number) => "refs/prtest/" + n;
const prFetch = (n: number) => ["fetch", "--quiet", "origin", "+pull/" + n + "/head:" + prRef(n)];
const safe = (exec: Exec): Exec => (cmd, o) => exec(cmd, o).catch((e: any) => ({ code: 127, out: "", err: String(e?.message || e) }));
async function git(exec: Exec, root: string, args: string[], timeoutMs = 30_000): Promise<string> {
  const r = await safe(exec)(["git", "-C", root, ...args], { timeoutMs });
  if (r.code !== 0) throw new UpdateError(500, "git " + args[0] + ": " + (r.err || r.out).trim().slice(0, 300));
  return r.out.trim();
}

// Darf diese Installation PRs testen? Schreibrecht des angemeldeten gh-Kontos auf das Repo der App
export async function canTestPrs(exec: Exec, repo: string): Promise<boolean> {
  const r = await safe(exec)(["gh", "api", "repos/" + repo, "--jq", ".permissions.push"], { timeoutMs: 15_000 });
  return r.code === 0 && r.out.trim() === "true";
}

// CI eines PR-Kopfes aus dem statusCheckRollup: ein Fehler macht rot, offene machen "läuft", nur übersprungene zählen nicht
export function rollupCi(checks: unknown): PrItem["ci"] {
  if (!Array.isArray(checks) || !checks.length) return "none";
  const s = checks.map(CHECK_STATE);
  if (s.includes("fail")) return "fail";
  if (s.includes("run")) return "pending";
  return s.includes("ok") ? "ok" : "none";
}

// Update-Prüfung im PR-Test (Spec Abschnitt 9): neue Commits auf dem PR, CI des neuen Kopfes, Zustand des PR.
// Geschlossen oder gemergt ist kein Fehler: behind 0, der Zustand steht in prState, automatisch geschieht nichts.
export async function checkPrUpdate(exec: Exec, root: string, repo: string, m: PrMarker): Promise<{ latest: string; behind: number; ci: PrItem["ci"]; prState: "open" | "closed" | "merged" }> {
  const r = await safe(exec)(["gh", "pr", "view", String(m.number), "--repo", repo, "--json", "state,headRefOid,statusCheckRollup"], { timeoutMs: 30_000 });
  if (r.code !== 0) throw new UpdateError(502, "gh pr view ging nicht: " + (r.err || r.out).trim().slice(0, 300));
  let o: any;
  try { o = JSON.parse(r.out); } catch { o = null; }
  if (!o || typeof o !== "object") throw new UpdateError(502, "gh pr view lieferte keine Antwort");
  const st = String(o.state || "").toUpperCase();
  const prState = st === "MERGED" ? "merged" : st === "CLOSED" ? "closed" : "open";
  const ci = rollupCi(o.statusCheckRollup);
  if (prState !== "open") return { latest: m.sha, behind: 0, ci, prState };
  await git(exec, root, prFetch(m.number), 120_000);
  const latest = await git(exec, root, ["rev-parse", prRef(m.number)]);
  if (latest === m.sha) return { latest, behind: 0, ci, prState };
  // Neue Commits zählen; nach einem Force-Push (alter Stand kein Vorfahr) zählt der neue Kopf als ein Update
  const c = await safe(exec)(["git", "-C", root, "rev-list", "--count", m.sha + ".." + latest], { timeoutMs: 10_000 });
  return { latest, behind: Math.max(1, c.code === 0 ? Number(c.out.trim()) || 0 : 0), ci, prState };
}

// Hat der PR-Stand den Wächter? Sonst kann er sich nicht gesund melden ("zu alt zum Testen", Spec Abschnitt 6)
async function hasGuard(exec: Exec, root: string, n: number, sha: string): Promise<boolean> {
  const has = async () => (await safe(exec)(["git", "-C", root, "cat-file", "-e", sha + ":" + GUARD_FILE], { timeoutMs: 10_000 })).code === 0;
  if (await has()) return true;
  await safe(exec)(["git", "-C", root, ...prFetch(n)], { timeoutMs: 120_000 });
  return has();
}

export async function listPrs(exec: Exec, root: string, repo: string): Promise<PrItem[]> {
  const r = await safe(exec)(["gh", "pr", "list", "--repo", repo, "--state", "open", "--json", "number,title,author,headRefOid,isCrossRepository,statusCheckRollup,updatedAt"], { timeoutMs: 30_000 });
  if (r.code !== 0) throw new UpdateError(502, "gh pr list ging nicht: " + (r.err || r.out).trim().slice(0, 300));
  let raw: any;
  try { raw = JSON.parse(r.out); } catch { raw = null; }
  if (!Array.isArray(raw)) throw new UpdateError(502, "gh pr list lieferte keine Liste");
  // Schreibrecht je Autor nur einmal fragen; im Zweifel gilt der Autor als fremd
  const perm = new Map<string, Promise<boolean>>();
  const writer = (login: string) => {
    if (!perm.has(login)) perm.set(login, safe(exec)(["gh", "api", "repos/" + repo + "/collaborators/" + login + "/permission", "--jq", ".permission"], { timeoutMs: 15_000 })
      .then(x => x.code === 0 && ["admin", "maintain", "write"].includes(x.out.trim())));
    return perm.get(login)!;
  };
  const out: PrItem[] = [];
  for (const p of raw) {
    if (!p || typeof p.number !== "number" || typeof p.headRefOid !== "string" || !/^[0-9a-f]{40}$/.test(p.headRefOid)) continue;
    const author = String(p.author?.login || "");
    out.push({
      number: p.number, title: String(p.title || ""), author, sha: p.headRefOid, fork: p.isCrossRepository === true,
      ci: rollupCi(p.statusCheckRollup), foreign: !/^[\w.-]+$/.test(author) || !(await writer(author)),
      tooOld: !(await hasGuard(exec, root, p.number, p.headRefOid)), updatedAt: String(p.updatedAt || ""),
    });
  }
  return out;
}

// Wächter eingerichtet (bin/pr-guard-setup.sh): Drop-in mit ExecStartPre an der App-Unit und eingeschalteter Timer
export function guardReady(home: string, unit: string): boolean {
  if (!/^[A-Za-z0-9@._:-]+$/.test(unit)) return false;
  const dir = join(home, ".config/systemd/user");
  return existsSync(join(dir, unit + ".d", "pr-guard.conf")) && existsSync(join(dir, "timers.target.wants", "herdr-pocket-pr-guard.timer"));
}

const ownCgroup = () => { try { return readFileSync("/proc/self/cgroup", "utf8"); } catch { return ""; } };
// systemd-Unit dieses Prozesses: letzter Teil des cgroup-Pfads, wenn er auf .service endet (aus dem Terminal gestartet: null)
export function unitOf(cgroup = ownCgroup()): string | null {
  const lines = cgroup.split("\n").filter(Boolean);
  const line = lines.find(l => l.startsWith("0::")) || lines[lines.length - 1] || "";
  const last = line.split(":").slice(2).join(":").split("/").pop() || "";
  return last.endsWith(".service") ? last : null;
}

// Größe eines Ordners (ohne Links zu folgen), bricht ab, sobald die Grenze überschritten ist
function dirSize(dir: string, limit: number): number {
  let total = 0;
  const walk = (d: string) => {
    let names: string[] = [];
    try { names = readdirSync(d); } catch { return; }
    for (const n of names) {
      if (total > limit) return;
      try { const st = lstatSync(join(d, n)); if (st.isDirectory()) walk(join(d, n)); else total += st.size; } catch {}
    }
  };
  walk(dir);
  return total;
}

// STATE_DIR sichern (alte Sicherung ersetzen). Über der Grenze ohne uploads/: der Wächter erkennt das am fehlenden
// uploads/ in der Sicherung und behält dann die laufenden uploads/. Nur Dateien, Ordner und Links, keine Sockets.
function makeBackup(stateDir: string, backup: string, limit: number): void {
  rmSync(backup, { recursive: true, force: true });
  const withUploads = dirSize(stateDir, limit) <= limit;
  const skip = new Set(["pr-test.json", "pr-test.json.tmp", "pr-rollback.json"].map(n => join(stateDir, n)));
  if (!withUploads) skip.add(join(stateDir, "uploads"));
  cpSync(stateDir, backup, {
    recursive: true, verbatimSymlinks: true, preserveTimestamps: true,
    filter: (src: string) => {
      if (skip.has(src)) return false;
      try { const st = lstatSync(src); return st.isFile() || st.isDirectory() || st.isSymbolicLink(); } catch { return false; }
    },
  });
}

// Sicherung zurück wie im Wächter: daneben kopieren, dann tauschen; der bisherige Stand bleibt als <stateDir>.pr-broken
function restoreBackup(stateDir: string, backup: string): void {
  const dir = stateDir.replace(/\/+$/, ""), tmp = dir + ".pr-restore", broken = dir + ".pr-broken";
  rmSync(tmp, { recursive: true, force: true });
  cpSync(backup, tmp, { recursive: true, verbatimSymlinks: true, preserveTimestamps: true });
  rmSync(join(tmp, "pr-test.json"), { force: true });
  if (!existsSync(join(tmp, "uploads")) && existsSync(join(dir, "uploads"))) {
    writeFileSync(join(tmp, LIVE_UPLOADS), "");
    renameSync(join(dir, "uploads"), join(tmp, "uploads"));
  }
  rmSync(broken, { recursive: true, force: true });
  renameSync(dir, broken);
  renameSync(tmp, dir);
  rmSync(join(dir, LIVE_UPLOADS), { force: true });
}

function installGuard(home: string, content: string): void {
  const f = guardPath(home), t = f + ".tmp";
  mkdirSync(dirname(f), { recursive: true });
  writeFileSync(t, content, { mode: 0o755 });
  chmodSync(t, 0o755);
  renameSync(t, f);
}

export type SwitchOpts = {
  root: string; stateDir: string; repo: string; bun: string; unit: string; number: number; expectSha: string;
  smoke?: typeof smokeTest; title?: string; home?: string; maxBackup?: number;
};

// Auf den Kopf eines PRs wechseln (Spec Abschnitt 5). Alle Prüfungen vor der ersten Änderung; scheitert danach etwas,
// geht es zurück auf den vorigen Stand samt Marker, die App bleibt dabei unverändert in Betrieb.
export async function switchPr(exec: Exec, o: SwitchOpts): Promise<PrMarker> {
  const g = (args: string[], t?: number) => git(exec, o.root, args, t);
  const n = o.number;
  if (!Number.isInteger(n) || n <= 0) throw new UpdateError(400, "PR-Nummer oder Stand fehlt");
  const lock = await worktreeLock(exec, o.root);
  if (lock) throw new UpdateError(409, lock);
  if (await g(["status", "--porcelain", "--untracked-files=no"])) throw new UpdateError(409, "Im App-Ordner gibt es lokale Änderungen, erst committen oder verwerfen");
  const prev = readMarker(o.stateDir);
  const branch = await g(["rev-parse", "--abbrev-ref", "HEAD"]);
  const head = await g(["rev-parse", "HEAD"]);
  if (!prev && branch !== "main") throw new UpdateError(409, "Der App-Ordner steht nicht auf main, erst zurück zu Production");
  await g(prFetch(n), 120_000);
  const sha = await g(["rev-parse", prRef(n)]);
  if (sha !== o.expectSha) throw new UpdateError(409, PR_CHANGED);
  if (!(await hasGuard(exec, o.root, n, sha))) throw new UpdateError(409, "Dieser PR ist zu alt zum Testen, erst auf main rebasen");
  const prodSha = prev?.prodSha || head;
  if (!SHA_RE.test(prodSha)) throw new UpdateError(500, "Production-Stand im Marker ist ungültig");
  // Wächter aus dem Production-Stand, nie aus einem PR (auch nicht beim Wechsel von einem PR auf den nächsten)
  const guard = await safe(exec)(["git", "-C", o.root, "show", prodSha + ":" + GUARD_FILE], { timeoutMs: 10_000 });
  if (guard.code !== 0 || !guard.out) throw new UpdateError(500, "Der Wächter ließ sich nicht bereitstellen");

  const backup = backupPath(o.stateDir);
  const back = async () => {
    await safe(exec)(["git", "-C", o.root, "checkout", "-q", "-f", ...(branch === "main" ? ["main"] : ["--detach", head])], { timeoutMs: 30_000 });
    await safe(exec)([o.bun, "install", "--frozen-lockfile"], { cwd: o.root, timeoutMs: 300_000 });
    if (prev) writeMarker(o.stateDir, prev);
    else { clearMarker(o.stateDir); rmSync(backup, { recursive: true, force: true }); }
  };
  // Während bun install und Probestart (bis zu 5 Minuten) unscharf, aber nicht gesund: switchedAt liegt in der Zukunft,
  // so wartet tick, statt mitten im Wechsel zurückzusetzen. Stirbt der Server in dieser Zeit, startet systemd den
  // ungeprüften PR-Stand; pre zählt dann jeden dieser Starts und setzt nach dem dritten zurück.
  // Scharf (frische Frist ab jetzt) erst nach dem Probestart.
  const m: PrMarker = { number: n, title: o.title ?? "", sha, prodSha, switchedAt: Date.now() + SWITCH_WINDOW, healthy: false, attempts: 0, backup, appDir: o.root, unit: o.unit };
  try {
    if (!prev) makeBackup(o.stateDir, backup, o.maxBackup ?? MAX_BACKUP);
    writeMarker(o.stateDir, m);
    installGuard(o.home ?? homedir(), guard.out);
    await g(["checkout", "-q", "--detach", sha]);
  } catch (e: any) {
    await back();
    if (e instanceof UpdateError) throw e;
    throw new UpdateError(500, "Wechsel ging nicht, alter Stand bleibt: " + String(e?.message || e).slice(0, 300));
  }
  const inst = await safe(exec)([o.bun, "install", "--frozen-lockfile"], { cwd: o.root, timeoutMs: 300_000 });
  if (inst.code !== 0) { await back(); throw new UpdateError(500, "bun install ging nicht, alter Stand bleibt: " + (inst.err || inst.out).trim().slice(-300)); }
  const bad = await (o.smoke ?? smokeTest)(o.root, o.bun);
  if (bad) { await back(); throw new UpdateError(500, bad + ". Alter Stand bleibt."); }
  // Frist des Wächters (3 Minuten ohne Gesundmeldung) erst ab jetzt, nicht ab Beginn von bun install und Probestart
  const armed: PrMarker = { ...m, healthy: false, switchedAt: Date.now() };
  writeMarker(o.stateDir, armed);
  return armed;
}

// Zurück zu Production von Hand (Spec Abschnitt 8). Ohne Marker (Zustand unbekannt) nur git checkout main.
// Setzt nur den Code zurück. Daten zurückspielen, Marker und Sicherung löschen macht der zurückgegebene Abschluss
// (synchron), den der Server unmittelbar vor process.exit aufruft: sonst schriebe der noch laufende Server
// Daten aus der Testphase in den wiederhergestellten Ordner.
export async function leavePr(exec: Exec, o: { root: string; stateDir: string; bun: string; restore: boolean }): Promise<() => void> {
  const g = (args: string[], t?: number) => git(exec, o.root, args, t);
  const lock = await worktreeLock(exec, o.root);
  if (lock) throw new UpdateError(409, lock);
  const m = readMarker(o.stateDir);
  if (!m) { await g(["checkout", "-q", "main"]); return () => {}; }
  if (!SHA_RE.test(m.prodSha)) throw new UpdateError(500, "Production-Stand im Marker ist ungültig");
  // Während der bewusst gewählten Rückkehr greift der Wächter nicht ein (tick hielte sonst den Server mitten darin an).
  // Den Marker entfernt der Abschluss oder, falls der Server vorher stirbt, ein erneutes Zurück.
  writeMarker(o.stateDir, { ...m, healthy: true, switchedAt: Date.now() + SWITCH_WINDOW });
  try {
    const co = await safe(exec)(["git", "-C", o.root, "checkout", "-q", "main"], { timeoutMs: 30_000 });
    if (co.code !== 0) await g(["checkout", "-q", "-f", "main"]);
    await g(["reset", "-q", "--hard", m.prodSha]);
    const inst = await safe(exec)([o.bun, "install", "--frozen-lockfile"], { cwd: o.root, timeoutMs: 300_000 });
    if (inst.code !== 0) throw new UpdateError(500, "bun install ging nicht: " + (inst.err || inst.out).trim().slice(-300));
  } catch (e) {
    // Gescheitert: der alte Marker gilt wieder, der Wächter wacht wie vorher
    writeMarker(o.stateDir, m);
    throw e;
  }
  // Nur die eigene Sicherung (fester Ort), nie einen anderen Pfad aus dem Marker
  const backup = backupPath(o.stateDir);
  return () => {
    if (o.restore && existsSync(backup)) restoreBackup(o.stateDir, backup);
    clearMarker(o.stateDir);
    rmSync(backup, { recursive: true, force: true });
  };
}

// Gesund heißt (Spec Abschnitt 6): der Server läuft seit einer Minute UND die Oberfläche hat einmal fertig geladen
// (POST /api/prtest/alive). Ein PR, der die Weboberfläche zerlegt, meldet sich so nie gesund, der Wächter setzt zurück.
export const HEALTHY_AFTER = 60_000;
export function isHealthy(startedAt: number, now: number, uiAlive: boolean): boolean {
  return uiAlive && now - startedAt >= HEALTHY_AFTER;
}
// Die Meldung zählt nur von einer Seite, die von DIESEM Serverprozess geladen wurde: sie schickt die Startkennung mit,
// die sie in ihrer ersten /api/update-Antwort gesehen hat. Ein schon offener Tab der alten Version kennt nur die alte.
export function aliveFromThisBoot(sent: unknown, boot: string): boolean {
  return typeof sent === "string" && sent !== "" && sent === boot;
}

// Zustand für /api/update: im Docker-Betrieb immer Production; ohne Docker erst, wenn der App-Ordner geprüft ist
// (bis dahin undefined: kein Banner, aber auch keine Behauptung, es sei Production)
export function viewState(docker: string | null | undefined, st: AppState | null): AppState["kind"] | undefined {
  if (docker) return "production";
  return st?.kind;
}

// Prüfungen vor einem Wechsel, in dieser Reihenfolge: Eingaben, Berechtigung (frisch), Wächter, Worktree-Sperre.
// Gibt die Unit zurück oder einen Fehler mit HTTP-Status.
export async function switchGate(number: number, sha: string, d: { allowed: () => Promise<boolean>; unit: () => string | null; guardOk: (unit: string) => boolean; lock: () => Promise<string | null> }): Promise<{ unit: string } | UpdateError> {
  if (!Number.isInteger(number) || number <= 0 || !/^[0-9a-f]{40}$/.test(sha)) return new UpdateError(400, "PR-Nummer oder Stand fehlt");
  if (!(await d.allowed())) return new UpdateError(403, "Keine Berechtigung, PRs zu testen");
  const unit = d.unit();
  if (!unit || !d.guardOk(unit)) return new UpdateError(409, GUARD_MISSING);
  const lock = await d.lock();
  if (lock) return new UpdateError(409, lock);
  return { unit };
}

export function markHealthy(stateDir: string): void {
  const m = readMarker(stateDir);
  if (m && m.healthy !== true) writeMarker(stateDir, { ...m, healthy: true });
}

// Notiz des Wächters nach einem Rückfall: einmal lesen, dann löschen (auch wenn sie unlesbar ist)
export function takeRollback(stateDir: string): Rollback | null {
  const f = join(stateDir, "pr-rollback.json");
  if (!existsSync(f)) return null;
  let o: any = null;
  try { o = JSON.parse(readFileSync(f, "utf8")); } catch {}
  rmSync(f, { force: true });
  if (!o || typeof o !== "object" || typeof o.number !== "number") return null;
  return { number: o.number, title: String(o.title ?? ""), reason: String(o.reason ?? ""), log: String(o.log ?? ""), at: Number(o.at) || 0, codeReset: o.codeReset !== false };
}
