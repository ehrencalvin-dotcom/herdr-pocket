// Betrieb im Docker-Container: Update über ein neues Image statt git, Neustarts über den Steuerdienst ctl.
// Ein Stand gilt als übernehmbar, wenn GitHub Actions für den Commit grün ist und das Image dazu in GHCR liegt.
import { mkdirSync, writeFileSync, rmSync } from "fs";
import { join } from "path";
import { ciState, blocker, UpdateError, type UpdateInfo } from "./update.ts";
import { ctlRequest, ctlAvailable, type CtlCmd } from "./ctlclient.ts";

type Ctl = (stateDir: string, cmd: CtlCmd, tag?: string) => Promise<{ ok: boolean; msg: string }>;
type AgentLike = { status: string };
const BUSY = (s: AgentLike) => s.status === "working" || s.status === "blocked";

export const imageTag = (commit: string) => "sha-" + commit;

// image: App aus dem Image (Update per ctl); dev: Quellordner eingehängt (Update über git von Hand); null: kein Docker
export function dockerMode(env: Record<string, string | undefined>): "image" | "dev" | null {
  if (env.HERDR_POCKET_DOCKER_DEV === "1") return "dev";
  return env.HERDR_POCKET_COMMIT ? "image" : null;
}

async function ghJson(f: typeof fetch, path: string): Promise<any> {
  const r = await f("https://api.github.com" + path, { headers: { accept: "application/vnd.github+json", "user-agent": "herdr-pocket" } });
  if (!r.ok) throw new UpdateError(502, "GitHub antwortet mit " + r.status);
  return r.json();
}

async function imageExists(f: typeof fetch, repo: string, tag: string): Promise<boolean> {
  try {
    const t = await f("https://ghcr.io/token?scope=repository:" + repo + ":pull&service=ghcr.io");
    if (!t.ok) return false;
    const token = ((await t.json()) as any).token;
    const r = await f("https://ghcr.io/v2/" + repo + "/manifests/" + tag, { method: "HEAD", headers: {
      authorization: "Bearer " + token,
      accept: "application/vnd.oci.image.index.v1+json, application/vnd.docker.distribution.manifest.list.v2+json, application/vnd.oci.image.manifest.v1+json",
    } });
    return r.ok;
  } catch { return false; }
}

// commit: eingebauter Stand (HERDR_POCKET_COMMIT), repo: owner/name auf GitHub (und in GHCR)
export async function checkImageUpdate(commit: string, repo: string, f: typeof fetch = fetch, now = Date.now()): Promise<UpdateInfo> {
  const latest = String((await ghJson(f, "/repos/" + repo + "/commits/main")).sha || "");
  const base: UpdateInfo = { branch: "main", current: commit, latest, behind: 0, ahead: 0, dirty: false, commits: [], ci: "unknown", ciUrl: "", github: repo, checkedAt: now };
  if (!latest || latest === commit) return base;
  const cmp = await ghJson(f, "/repos/" + repo + "/compare/" + commit + "..." + latest);
  const commits = (Array.isArray(cmp.commits) ? cmp.commits : []).map((c: any) => ({
    sha: String(c.sha), at: Date.parse(c.commit?.committer?.date || "") || 0, subject: String(c.commit?.message || "").split("\n")[0],
  })).reverse().slice(0, 30);
  let ci = "unknown" as UpdateInfo["ci"];
  try { ci = ciState((await ghJson(f, "/repos/" + repo + "/commits/" + latest + "/check-runs?per_page=100")).check_runs || []); } catch {}
  if (ci === "ok" && !(await imageExists(f, repo.toLowerCase(), imageTag(latest)))) ci = "pending";
  return { ...base, behind: Number(cmp.ahead_by) || commits.length, commits, ci, ciUrl: "https://github.com/" + repo + "/commit/" + latest };
}

// $STATE/ctl/busy: solange ein Agent arbeitet oder fragt, verweigert ctl den Neustart von herdr
export function syncBusy(stateDir: string, agents: AgentLike[]): void {
  const f = join(stateDir, "ctl/busy");
  if (agents.some(BUSY)) { mkdirSync(join(stateDir, "ctl"), { recursive: true, mode: 0o700 }); writeFileSync(f, "", { mode: 0o600 }); }
  else rmSync(f, { force: true });
}

export async function restartAgents(stateDir: string, agents: AgentLike[], ctl: Ctl = ctlRequest) {
  if (agents.some(BUSY)) throw new UpdateError(409, "Ein Agent arbeitet noch");
  return ctl(stateDir, "restart-herdr");
}

export async function applyImageUpdate(stateDir: string, u: UpdateInfo, ctl: Ctl = ctlRequest): Promise<{ from: string; to: string }> {
  if (!ctlAvailable(stateDir)) throw new UpdateError(503, "Steuerdienst läuft nicht");
  const b = blocker(u);
  if (b) throw new UpdateError(409, b);
  const r = await ctl(stateDir, "update-app", imageTag(u.latest));
  if (!r.ok) throw new UpdateError(502, r.msg);
  return { from: u.current, to: u.latest };
}
