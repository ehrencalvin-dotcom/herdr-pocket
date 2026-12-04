// Updates aus Releases: Die App bietet im Kanal "Releases" nur den neuesten veröffentlichten GitHub Release an, nie
// den gerade gepushten Code. Ein Release entsteht nur aus einem Stand mit grüner CI und fertigem Image
// (.github/workflows/release.yml), darum gibt es hier keine CI-Prüfung. Ein Stand, der schon neuer ist als der
// Release (z. B. vorher im Kanal "Entwicklung"), wird nie angeboten und nie zurückgesetzt.
import { githubRepo, UpdateError, type UpdateInfo, type Release } from "./update.ts";
import type { Exec } from "./git.ts";
import { imageExists, imageTag } from "./dockerops.ts";

const H = { headers: { accept: "application/vnd.github+json", "user-agent": "herdr-pocket" } };
async function ghJson(f: typeof fetch, path: string): Promise<any> {
  const r = await f("https://api.github.com" + path, H);
  if (!r.ok) throw new UpdateError(502, "GitHub antwortet mit " + r.status);
  return r.json();
}

// Neuester veröffentlichter Release (ohne Entwürfe und Vorabversionen); null, wenn es noch keinen gibt.
// withSha=false: Commit nicht über die API nachschlagen (der git-Weg liest ihn aus dem geholten Tag).
export async function latestRelease(f: typeof fetch, repo: string, withSha = true): Promise<Release | null> {
  const r = await f("https://api.github.com/repos/" + repo + "/releases/latest", H);
  if (r.status === 404) return null;
  if (!r.ok) throw new UpdateError(502, "GitHub antwortet mit " + r.status);
  const x = (await r.json()) as any;
  const tag = String(x.tag_name || "");
  if (!/^v\d+\.\d+\.\d+$/.test(tag)) return null;
  let sha = "";
  if (withSha) {
    let o = (await ghJson(f, "/repos/" + repo + "/git/ref/tags/" + tag)).object || {};
    // Annotierter Tag: zeigt auf ein Tag-Objekt, der Commit steht dort
    if (o.type === "tag") o = (await ghJson(f, "/repos/" + repo + "/git/tags/" + o.sha)).object || {};
    sha = String(o.sha || "");
    if (!sha) throw new UpdateError(502, "Commit zu " + tag + " nicht gefunden");
  }
  return { tag, sha, name: String(x.name || tag), notes: String(x.body || ""), url: String(x.html_url || ""), at: Date.parse(x.published_at || "") || 0 };
}

function base(current: string, repo: string | null, now: number, release: Release | null): UpdateInfo {
  return { branch: "main", current, latest: release?.sha || current, behind: 0, ahead: 0, dirty: false, commits: [], ci: "ok", ciUrl: "", github: repo, checkedAt: now,
    channel: "release", release, version: null, newer: false };
}

// Im Container: laufender Stand ist der Commit im Image (HERDR_POCKET_COMMIT)
export async function checkReleaseImage(commit: string, repo: string, f: typeof fetch = fetch, now = Date.now()): Promise<UpdateInfo> {
  const rel = await latestRelease(f, repo);
  const u = base(commit, repo, now, rel);
  if (!rel) return u;
  if (rel.sha === commit) return { ...u, version: rel.tag };
  // Version des laufenden Stands, wenn er selbst ein (älterer) Release ist; sonst Entwicklungsstand
  try {
    const tags = (await ghJson(f, "/repos/" + repo + "/tags?per_page=100")) as any[];
    u.version = tags.find(t => t?.commit?.sha === commit && /^v\d+\.\d+\.\d+$/.test(String(t.name)))?.name ?? null;
  } catch {}
  const cmp = await ghJson(f, "/repos/" + repo + "/compare/" + commit + "..." + rel.sha);
  if (cmp.status !== "ahead") return { ...u, newer: true };   // behind oder diverged: laufender Stand ist neuer oder abgezweigt
  // Ein von Hand auf GitHub angelegter Release kann auf einen Stand ohne Image zeigen: anzeigen, aber nicht übernehmen
  const ready = await imageExists(f, repo.toLowerCase(), imageTag(rel.sha));
  return { ...u, behind: Number(cmp.ahead_by) || 1, ciUrl: rel.url, ci: ready ? "ok" : "pending" };
}

async function git(exec: Exec, root: string, args: string[], timeoutMs = 30_000) {
  const r = await exec(["git", "-C", root, ...args], { timeoutMs });
  return { ok: r.code === 0, out: r.out.trim(), err: (r.err || r.out).trim() };
}
async function must(exec: Exec, root: string, args: string[], timeoutMs?: number) {
  const r = await git(exec, root, args, timeoutMs);
  if (!r.ok) throw new UpdateError(500, "git " + args[0] + ": " + r.err.slice(0, 300));
  return r.out;
}

// Ohne Docker: Release von GitHub (Tag, Notizen), Commit aus dem geholten Tag, Vergleich lokal
export async function checkReleaseGit(exec: Exec, root: string, f: typeof fetch = fetch, now = Date.now(), repo?: string | null): Promise<UpdateInfo> {
  const gh = repo ?? githubRepo(await must(exec, root, ["remote", "get-url", "origin"]));
  if (!gh) throw new UpdateError(500, "Der App-Ordner hat kein GitHub-Repo als origin");
  const current = await must(exec, root, ["rev-parse", "HEAD"]);
  const rel = await latestRelease(f, gh, false);
  const u = base(current, gh, now, rel);
  u.branch = await must(exec, root, ["rev-parse", "--abbrev-ref", "HEAD"]);
  u.dirty = !!(await must(exec, root, ["status", "--porcelain", "--untracked-files=no"]));
  const tagged = await git(exec, root, ["describe", "--tags", "--exact-match", "--match", "v*", "HEAD"]);
  u.version = tagged.ok ? tagged.out : null;
  if (!rel) return u;
  await must(exec, root, ["fetch", "--quiet", "--tags", "origin"], 60_000);
  rel.sha = await must(exec, root, ["rev-parse", rel.tag + "^{commit}"]);
  u.latest = rel.sha;
  if (rel.sha === current) return u;
  if (!(await git(exec, root, ["merge-base", "--is-ancestor", "HEAD", rel.sha])).ok) return { ...u, newer: true };
  u.behind = Number(await must(exec, root, ["rev-list", "--count", "HEAD.." + rel.sha])) || 1;
  u.ciUrl = rel.url;
  return u;
}

// Kanal: "release" (Standard) oder "dev" (jeder grüne Stand von main, wie früher). Ohne Docker folgt der App-Ordner
// einem Zweig; Releases gibt es nur auf main, auf anderen Zweigen bleibt es beim bisherigen Verhalten.
// Releases liegen auf GitHub: ein Ordner mit anderem origin (eigener Spiegel) bleibt ebenfalls beim bisherigen Verhalten.
export function channelFor(setting: string | undefined, docker: "image" | "dev" | null, branch: string | null, github = true): { channel: "release" | "dev"; note?: string } {
  const want = setting === "dev" ? "dev" : "release";
  if (!docker && branch && branch !== "main") return { channel: "dev", note: "Releases gibt es nur auf main, dieser Ordner folgt " + branch };
  if (!docker && !github) return { channel: "dev", note: "Releases gibt es nur mit GitHub als origin" };
  return { channel: want };
}
