// Git-Stand eines Agent-Ordners: Branch, Ahead/Behind, geänderte Dateien, letzte Commits, PR mit CI-Status.
// Befehle laufen ohne Shell (Argumentliste) mit Zeitlimit, Pfade aus Anfragen nur, wenn git sie selbst gemeldet hat.

export type Exec = (cmd: string[], opts?: { cwd?: string; timeoutMs?: number; env?: Record<string, string> }) => Promise<{ code: number; out: string; err: string }>;
export class GitError extends Error { constructor(public status: number, msg: string) { super(msg); } }

export type GitFile = { path: string; from?: string; x: string; y: string; kind: "neu" | "geändert" | "gelöscht" | "umbenannt" | "konflikt" | "unverfolgt"; staged: boolean };
export type GitStatus = { branch: string | null; upstream: string | null; ahead: number; behind: number; files: GitFile[] };
export type Commit = { hash: string; subject: string; at: number; author: string; pushed: boolean };
export type Check = { name: string; state: "ok" | "fail" | "run" | "skip" };
export type PullRequest = { number: number; title: string; url: string; state: string; draft: boolean; checks: Check[] };
export type GitInfo = { repo: true; root: string; status: GitStatus; commits: Commit[]; pr: PullRequest | null; gh: boolean } | { repo: false };

const MAX_FILES = 200;

function kindOf(x: string, y: string): GitFile["kind"] {
  const c = x + y;
  if (c === "??") return "unverfolgt";
  if (/U/.test(c) || c === "AA" || c === "DD") return "konflikt";
  if (/R|C/.test(c)) return "umbenannt";
  if (/D/.test(c)) return "gelöscht";
  if (x === "A") return "neu";
  return "geändert";
}

// git status --porcelain=v2 --branch -z: Kopfzeilen "# branch.*", Einträge 1/2/u/?, Felder mit NUL getrennt
export function parseStatus(out: string): GitStatus {
  const s: GitStatus = { branch: null, upstream: null, ahead: 0, behind: 0, files: [] };
  const parts = out.split("\0");
  for (let i = 0; i < parts.length; i++) {
    const p = parts[i];
    if (!p) continue;
    if (p.startsWith("# branch.head ")) { const b = p.slice(14); s.branch = b === "(detached)" ? null : b; continue; }
    if (p.startsWith("# branch.upstream ")) { s.upstream = p.slice(18); continue; }
    if (p.startsWith("# branch.ab ")) { const m = p.match(/\+(\d+) -(\d+)/); if (m) { s.ahead = +m[1]; s.behind = +m[2]; } continue; }
    if (p.startsWith("# ")) continue;
    if (s.files.length >= MAX_FILES) continue;
    if (p.startsWith("? ")) { s.files.push({ path: p.slice(2), x: "?", y: "?", kind: "unverfolgt", staged: false }); continue; }
    const f = p.split(" ");
    if (p.startsWith("1 ")) {
      const [x, y] = f[1].split("");
      s.files.push({ path: f.slice(8).join(" "), x, y, kind: kindOf(x, y), staged: x !== "." });
    } else if (p.startsWith("2 ")) {
      // Umbenannt: der alte Pfad folgt als eigenes Feld
      const [x, y] = f[1].split("");
      s.files.push({ path: f.slice(9).join(" "), from: parts[++i], x, y, kind: "umbenannt", staged: x !== "." });
    } else if (p.startsWith("u ")) {
      const [x, y] = f[1].split("");
      s.files.push({ path: f.slice(10).join(" "), x, y, kind: "konflikt", staged: false });
    }
  }
  return s;
}

// git log mit Feldtrenner \x1f, Datensätze mit \x1e
export function parseLog(out: string, ahead: number): Commit[] {
  return out.split("\x1e").map(r => r.replace(/^\n/, "")).filter(Boolean).map((r, i) => {
    const [hash, at, author, subject] = r.split("\x1f");
    return { hash: (hash || "").slice(0, 9), subject: (subject || "").trim(), at: Number(at) * 1000 || 0, author: author || "", pushed: i >= ahead };
  });
}

export const CHECK_STATE = (c: any): Check["state"] => {
  const v = String(c?.conclusion || c?.state || c?.status || "").toUpperCase();
  if (/SUCCESS|NEUTRAL/.test(v)) return "ok";
  if (/SKIPPED|CANCELLED|STALE/.test(v)) return "skip";
  if (/FAIL|ERROR|TIMED_OUT|ACTION_REQUIRED/.test(v)) return "fail";
  return "run";
};
export function parsePr(out: string): PullRequest | null {
  let o: any;
  try { o = JSON.parse(out); } catch { return null; }
  if (!o || typeof o.number !== "number") return null;
  const checks: Check[] = (Array.isArray(o.statusCheckRollup) ? o.statusCheckRollup : []).map((c: any) => ({ name: String(c?.name || c?.context || "Check"), state: CHECK_STATE(c) }));
  return { number: o.number, title: String(o.title || ""), url: String(o.url || ""), state: String(o.state || ""), draft: !!o.isDraft, checks };
}

// Abfragen der App (status, log, diff) laufen ständig in Ordnern der Agents, auch in fremden Repositories: deren
// .git/config darf dabei keine Programme starten (fsmonitor, Hooks; beim Diff zusätzlich --no-ext-diff und --no-textconv).
// Nur push behält die Hooks des Repositories (pre-push ist gewollt, push löst man selbst aus).
// --literal-pathspecs: Dateinamen wie ":(glob)**" sind Namen, keine Muster (sonst träfe Verwerfen oder Commit das ganze Repo)
export const SAFE = ["--literal-pathspecs", "-c", "core.fsmonitor=false", "-c", "core.hooksPath=/dev/null"];

// PR-Abfrage braucht Netz und dauert: je Ordner und Branch eine Minute zwischengespeichert
const prCache = new Map<string, { at: number; pr: PullRequest | null; gh: boolean }>();

export async function gitInfo(exec: Exec, cwd: string, withPr = true, now = Date.now()): Promise<GitInfo> {
  const top = await exec(["git", "-C", cwd, ...SAFE, "rev-parse", "--show-toplevel"], { timeoutMs: 5000 });
  if (top.code !== 0) return { repo: false };
  const root = top.out.trim();
  const st = await exec(["git", "-C", cwd, ...SAFE, "status", "--porcelain=v2", "--branch", "-z", "--untracked-files=all"], { timeoutMs: 15_000 });
  if (st.code !== 0) throw new GitError(500, "git status ging nicht: " + st.err.trim().slice(0, 200));
  const status = parseStatus(st.out);
  const log = await exec(["git", "-C", cwd, ...SAFE, "log", "-8", "--format=%H%x1f%ct%x1f%an%x1f%s%x1e"], { timeoutMs: 5000 });
  const commits = log.code === 0 ? parseLog(log.out, status.upstream ? status.ahead : 99) : [];
  let pr: PullRequest | null = null, gh = false;
  if (withPr && status.branch) {
    const key = root + "\0" + status.branch;
    const c = prCache.get(key);
    if (c && now - c.at < 60_000) ({ pr, gh } = c);
    else {
      const r = await exec(["gh", "pr", "view", status.branch, "--json", "number,title,url,state,isDraft,statusCheckRollup"], { cwd: root, timeoutMs: 15_000 }).catch(() => ({ code: 127, out: "", err: "" }));
      gh = r.code !== 127;
      pr = r.code === 0 ? parsePr(r.out) : null;
      prCache.set(key, { at: now, pr, gh });
    }
  }
  return { repo: true, root, status, commits, pr, gh };
}

const MAX_DIFF = 400;
// Diff einer Datei, die git status gemeldet hat (sonst 404). Unverfolgte Dateien als komplett neu.
export async function fileDiff(exec: Exec, cwd: string, path: string): Promise<{ path: string; lines: string[]; more: number; binary: boolean }> {
  const info = await gitInfo(exec, cwd, false);
  if (!info.repo) throw new GitError(404, "Kein Git-Repository");
  const f = info.status.files.find(x => x.path === path);
  if (!f) throw new GitError(404, "Datei ist nicht (mehr) geändert");
  const args = f.kind === "unverfolgt"
    ? ["git", "-C", info.root, ...SAFE, "diff", "--no-color", "--no-ext-diff", "--no-textconv", "--no-index", "--", "/dev/null", path]
    : ["git", "-C", info.root, ...SAFE, "diff", "--no-color", "--no-ext-diff", "--no-textconv", "HEAD", "--", ...(f.from ? [f.from] : []), path];
  const r = await exec(args, { timeoutMs: 15_000 });
  // --no-index meldet 1, wenn es Unterschiede gibt
  if (r.code > 1) throw new GitError(500, "git diff ging nicht: " + r.err.trim().slice(0, 200));
  const binary = /^Binary files /m.test(r.out);
  // Kopfblöcke (von "diff --git" bis zum ersten "@@") weglassen, Inhalt der Hunks nie filtern: eine gelöschte Zeile
  // "-- Kommentar" steht dort als "--- Kommentar" und gehört dazu
  const body: string[] = [];
  let head = false;
  for (const l of r.out.split("\n")) {
    if (l.startsWith("diff --git ") || (!body.length && l.startsWith("diff "))) { head = true; continue; }
    if (l.startsWith("@@")) head = false;
    if (head && !/^Binary files /.test(l)) continue;
    body.push(l);
  }
  while (body.length && body[body.length - 1] === "") body.pop();
  return { path, lines: body.slice(0, MAX_DIFF), more: Math.max(0, body.length - MAX_DIFF), binary };
}

// Push vom Handy: nie mit Passwortabfrage, ohne Upstream mit -u auf origin
export async function push(exec: Exec, cwd: string): Promise<string> {
  const info = await gitInfo(exec, cwd, false);
  if (!info.repo) throw new GitError(404, "Kein Git-Repository");
  if (!info.status.branch) throw new GitError(409, "Kein Branch ausgecheckt (detached HEAD)");
  if (info.status.upstream && !info.status.ahead) throw new GitError(409, "Nichts zu pushen");
  if (info.status.behind) throw new GitError(409, "Der Branch ist " + info.status.behind + " Commits hinter " + info.status.upstream + ". Erst den Agent zusammenführen lassen.");
  const args = info.status.upstream ? ["git", "-C", info.root, "push"] : ["git", "-C", info.root, "push", "-u", "origin", info.status.branch];
  const r = await exec(args, { timeoutMs: 60_000, env: { GIT_TERMINAL_PROMPT: "0", GIT_ASKPASS: "true", SSH_ASKPASS: "true" } });
  for (const k of prCache.keys()) if (k.startsWith(info.root + "\0")) prCache.delete(k);
  if (r.code !== 0) throw new GitError(502, "Push fehlgeschlagen: " + (r.err || r.out).trim().split("\n").slice(-3).join(" ").slice(0, 300));
  return (r.err || r.out).trim().split("\n").filter(l => /->/.test(l)).join("\n") || "Gepusht";
}

// Commit vom Handy mit eigener Nachricht: alle Änderungen oder nur die gewählten (müssen in git status stehen).
// Hooks des Repositories laufen wie beim Push (pre-commit ist gewollt), die Nachricht geht als eigenes Argument.
export async function commit(exec: Exec, cwd: string, message: string, paths?: string[]): Promise<string> {
  const msg = String(message || "").replace(/\r\n/g, "\n").trim();
  if (!msg) throw new GitError(400, "Bitte eine Nachricht für den Commit angeben");
  if (msg.length > 5000) throw new GitError(400, "Die Nachricht ist zu lang (höchstens 5000 Zeichen)");
  const info = await gitInfo(exec, cwd, false);
  if (!info.repo) throw new GitError(404, "Kein Git-Repository");
  if (!info.status.files.length) throw new GitError(409, "Nichts zu committen");
  if (info.status.files.some(f => f.kind === "konflikt")) throw new GitError(409, "Es gibt noch Konflikte. Erst den Agent zusammenführen lassen.");
  let add: string[], sel: string[] = [];
  if (paths && paths.length) {
    const known = new Set(info.status.files.flatMap(f => f.from ? [f.path, f.from] : [f.path]));
    const bad = paths.find(x => !known.has(x));
    if (bad !== undefined) throw new GitError(400, "Datei ist nicht geändert: " + String(bad).slice(0, 200));
    // Umbenennung: alter oder neuer Name wählt beide Seiten
    sel = info.status.files.filter(f => paths.includes(f.path) || (f.from !== undefined && paths.includes(f.from))).flatMap(f => f.from ? [f.path, f.from] : [f.path]);
    if (!sel.length) throw new GitError(400, "Keine der gewählten Dateien ist geändert");
    // Hinzufügen nur unter dem aktuellen Namen (der alte einer Umbenennung existiert nicht mehr)
    add = ["git", "-C", info.root, ...SAFE, "add", "-A", "--", ...info.status.files.filter(f => sel.includes(f.path)).map(f => f.path)];
  } else add = ["git", "-C", info.root, ...SAFE, "add", "-A"];
  const a = await exec(add, { timeoutMs: 30_000 });
  if (a.code !== 0) throw new GitError(500, "git add ging nicht: " + a.err.trim().slice(0, 200));
  // Mit Auswahl nur diese Pfade (--only), auch wenn der Agent schon anderes vorgemerkt hat; das bleibt vorgemerkt
  const r = await exec(["git", "-C", info.root, "--literal-pathspecs", "commit", "-q", "-m", msg, ...(sel.length ? ["--only", "--", ...sel] : [])], { timeoutMs: 120_000, env: { GIT_TERMINAL_PROMPT: "0", GIT_EDITOR: "true" } });
  for (const k of prCache.keys()) if (k.startsWith(info.root + "\0")) prCache.delete(k);
  if (r.code !== 0) throw new GitError(502, "Commit fehlgeschlagen: " + (r.err || r.out).trim().split("\n").slice(-3).join(" ").slice(0, 300));
  return msg.split("\n")[0];
}

// Änderung einer Datei verwerfen (nur Dateien aus git status): verfolgte zurück auf HEAD, neu hinzugefügte und
// unverfolgte löschen. Unverfolgte nur als normale Datei innerhalb des Repositories (keine Ordner, keine Links nach draußen).
export async function discard(exec: Exec, cwd: string, path: string): Promise<void> {
  const info = await gitInfo(exec, cwd, false);
  if (!info.repo) throw new GitError(404, "Kein Git-Repository");
  const f = info.status.files.find(x => x.path === path);
  if (!f) throw new GitError(404, "Datei ist nicht geändert: " + String(path).slice(0, 200));
  if (f.kind === "konflikt") throw new GitError(409, "Konflikte bitte den Agent lösen lassen");
  const env = { GIT_TERMINAL_PROMPT: "0" };
  let r;
  if (f.kind === "unverfolgt") {
    const { lstatSync, realpathSync, unlinkSync } = await import("fs");
    const { join, dirname, sep } = await import("path");
    const abs = join(info.root, f.path);
    const root = realpathSync(info.root);
    let st;
    try { st = lstatSync(abs); } catch { throw new GitError(404, "Datei ist nicht geändert: " + f.path); }
    if (!st.isFile() && !st.isSymbolicLink()) throw new GitError(409, "Nur einzelne Dateien lassen sich verwerfen");
    const dir = realpathSync(dirname(abs));
    if (dir !== root && !dir.startsWith(root + sep)) throw new GitError(400, "Datei liegt außerhalb des Repositories");
    unlinkSync(abs);
    return;
  }
  if (f.kind === "neu") r = await exec(["git", "-C", info.root, ...SAFE, "rm", "-f", "-q", "--", f.path], { timeoutMs: 15_000, env });
  else r = await exec(["git", "-C", info.root, ...SAFE, "restore", "--source=HEAD", "--staged", "--worktree", "--", ...(f.from ? [f.from] : []), f.path], { timeoutMs: 15_000, env });
  if (r.code !== 0) {
    // Umbenannt: die neue Datei gibt es in HEAD nicht, restore meldet das; dann neue Datei entfernen, alte zurückholen
    if (f.kind === "umbenannt" && f.from) {
      const a = await exec(["git", "-C", info.root, ...SAFE, "rm", "-f", "-q", "--", f.path], { timeoutMs: 15_000, env });
      const b = await exec(["git", "-C", info.root, ...SAFE, "restore", "--source=HEAD", "--staged", "--worktree", "--", f.from], { timeoutMs: 15_000, env });
      if (a.code === 0 && b.code === 0) return;
    }
    throw new GitError(500, "Verwerfen ging nicht: " + r.err.trim().slice(0, 200));
  }
}
