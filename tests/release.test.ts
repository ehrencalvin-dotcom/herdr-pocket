import { test, expect } from "bun:test";
import { mkdtempSync, writeFileSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import { latestRelease, checkReleaseImage, checkReleaseGit } from "../server/release.ts";
import { blocker, applyUpdate } from "../server/update.ts";

const A = "a".repeat(40), B = "b".repeat(40), T = "f".repeat(40);
const j = (x: any, s = 200) => new Response(JSON.stringify(x), { status: s });

// Gefälschtes GitHub: neuester Release v1.1.0 auf Commit B (leichter oder annotierter Tag), Vergleich nach Wunsch
function gh(o: { none?: boolean; annotated?: boolean; status?: string; ahead?: number; image?: boolean; tags?: any[] } = {}) {
  const calls: string[] = [];
  const f = (async (u: any) => {
    const url = String(u); calls.push(url);
    if (url.endsWith("/repos/o/r/releases/latest")) return o.none ? j({ message: "Not Found" }, 404)
      : j({ tag_name: "v1.1.0", name: "v1.1.0", body: "## Neu\n- Projekte", html_url: "https://github.com/o/r/releases/tag/v1.1.0", published_at: "2026-12-04T12:00:00Z" });
    if (url.endsWith("/repos/o/r/git/ref/tags/v1.1.0")) return j({ object: o.annotated ? { type: "tag", sha: T } : { type: "commit", sha: B } });
    if (url.endsWith("/repos/o/r/git/tags/" + T)) return j({ object: { type: "commit", sha: B } });
    if (url.includes("/repos/o/r/tags?")) return j(o.tags ?? [{ name: "v1.1.0", commit: { sha: B } }, { name: "v1.0.0", commit: { sha: A } }]);
    if (url.startsWith("https://ghcr.io/token")) return j({ token: "t" });
    if (url === "https://ghcr.io/v2/o/r/manifests/sha-" + B) return new Response("", { status: o.image === false ? 404 : 200 });
    if (url.includes("/repos/o/r/compare/")) return j({ status: o.status ?? "ahead", ahead_by: o.ahead ?? 2, behind_by: 0 });
    return new Response("nicht gefunden " + url, { status: 404 });
  }) as typeof fetch;
  return { f, calls };
}

test("latestRelease: leichter und annotierter Tag führen zum Commit, ohne Release null", async () => {
  expect(await latestRelease(gh().f, "o/r")).toMatchObject({ tag: "v1.1.0", sha: B, notes: "## Neu\n- Projekte", url: "https://github.com/o/r/releases/tag/v1.1.0" });
  expect((await latestRelease(gh({ annotated: true }).f, "o/r"))!.sha).toBe(B);
  expect(await latestRelease(gh({ none: true }).f, "o/r")).toBeNull();
});

test("checkReleaseImage: Release neuer wird angeboten, ohne CI-Prüfung", async () => {
  const u = await checkReleaseImage(A, "o/r", gh().f, 5);
  expect(u).toMatchObject({ channel: "release", current: A, latest: B, behind: 2, ci: "ok", newer: false, checkedAt: 5 });
  expect(u.release!.tag).toBe("v1.1.0");
  expect(blocker(u)).toBeNull();
});

test("checkReleaseImage: gleicher Stand zeigt die Version, neuerer Stand wird nie zurückgesetzt", async () => {
  const same = await checkReleaseImage(B, "o/r", gh().f);
  expect(same).toMatchObject({ behind: 0, version: "v1.1.0", newer: false });
  for (const status of ["behind", "diverged"]) {
    const u = await checkReleaseImage(A, "o/r", gh({ status, ahead: 3 }).f);
    expect(u).toMatchObject({ behind: 0, newer: true });
    expect(blocker(u)).toContain("neuer als der letzte Release (v1.1.0)");
  }
});

test("checkReleaseImage: noch kein Release", async () => {
  const u = await checkReleaseImage(A, "o/r", gh({ none: true }).f);
  expect(u).toMatchObject({ channel: "release", release: null, behind: 0 });
  expect(blocker(u)).toBe("Noch kein Release veröffentlicht");
});

// ---------- ohne Docker: git mit Tags ----------
const exec = async (cmd: string[], o: any = {}) => {
  const p = Bun.spawn(cmd, { cwd: o.cwd, stdout: "pipe", stderr: "pipe", env: { ...process.env, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@t", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@t" } });
  const [out, err] = await Promise.all([new Response(p.stdout).text(), new Response(p.stderr).text()]);
  return { code: await p.exited, out, err };
};
const sh = async (cwd: string, ...cmd: string[]) => { const r = await exec(cmd, { cwd }); if (r.code) throw new Error(r.err); return r.out.trim(); };

// origin mit drei Commits, Release-Tag v1.0.0 (annotiert) auf dem zweiten; App steht auf dem ersten
async function setup() {
  const d = mkdtempSync(join(tmpdir(), "rel-"));
  await sh(d, "git", "init", "-q", "--bare", "-b", "main", "origin.git");
  await sh(d, "git", "clone", "-q", join(d, "origin.git"), "dev");
  const dev = join(d, "dev");
  const commit = async (msg: string) => { writeFileSync(join(dev, "a.txt"), msg + "\n"); await sh(dev, "git", "add", "."); await sh(dev, "git", "commit", "-qm", msg); return sh(dev, "git", "rev-parse", "HEAD"); };
  const c1 = await commit("eins"); await sh(dev, "git", "push", "-q", "origin", "HEAD:main");
  await sh(d, "git", "clone", "-q", join(d, "origin.git"), "app");
  const c2 = await commit("zwei");
  await sh(dev, "git", "tag", "-a", "v1.0.0", "-m", "v1.0.0");
  const c3 = await commit("drei");
  await sh(dev, "git", "push", "-q", "origin", "HEAD:main", "--tags");
  const rel = (async (u: any) => String(u).endsWith("/releases/latest")
    ? j({ tag_name: "v1.0.0", name: "v1.0.0", body: "Notizen", html_url: "https://github.com/o/r/releases/tag/v1.0.0", published_at: "2026-12-04T12:00:00Z" })
    : new Response("", { status: 404 })) as typeof fetch;
  return { app: join(d, "app"), c1, c2, c3, rel };
}

test("checkReleaseGit: bietet den Release an, nicht den neuesten Commit, und das Update landet genau dort", async () => {
  const { app, c1, c2, rel } = await setup();
  const u = await checkReleaseGit(exec, app, rel, 7, "o/r");
  expect(u).toMatchObject({ channel: "release", current: c1, latest: c2, behind: 1, newer: false, version: null, ci: "ok" });
  expect(u.release!.sha).toBe(c2);
  expect(blocker(u)).toBeNull();
  // bun install im Testordner: "true" statt bun, wie in tests/update.test.ts
  await applyUpdate(exec, app, "true", u, async () => null);
  expect(await sh(app, "git", "rev-parse", "HEAD")).toBe(c2);
  const again = await checkReleaseGit(exec, app, rel, 8, "o/r");
  expect(again).toMatchObject({ behind: 0, version: "v1.0.0" });
});

test("checkReleaseGit: Stand neuer als der Release wird nicht angeboten", async () => {
  const { app, c3, rel } = await setup();
  await sh(app, "git", "fetch", "-q", "origin"); await sh(app, "git", "merge", "-q", "--ff-only", c3);
  const u = await checkReleaseGit(exec, app, rel, 9, "o/r");
  expect(u).toMatchObject({ behind: 0, newer: true });
  expect(blocker(u)).toContain("neuer als der letzte Release (v1.0.0)");
});

test("channelFor: Releases als Standard, Entwicklung auf Wunsch, Ordner außerhalb von main immer Entwicklung", async () => {
  const { channelFor } = await import("../server/release.ts");
  expect(channelFor(undefined, "image", null)).toEqual({ channel: "release" });
  expect(channelFor("dev", null, "main")).toEqual({ channel: "dev" });
  expect(channelFor("release", null, "main")).toEqual({ channel: "release" });
  expect(channelFor("quatsch", "image", null)).toEqual({ channel: "release" });
  const other = channelFor("release", null, "docker");
  expect(other.channel).toBe("dev");
  expect(other.note).toContain("docker");
});

// Befund der Abschlussprüfung: eine ältere installierte Version heißt so, nicht "Entwicklungsstand"
test("checkReleaseImage: installierte ältere Version wird mit ihrem Tag gezeigt", async () => {
  expect((await checkReleaseImage(A, "o/r", gh().f)).version).toBe("v1.0.0");
  expect((await checkReleaseImage(A, "o/r", gh({ tags: [{ name: "v1.1.0", commit: { sha: B } }] }).f)).version).toBeNull();
});

// Befund der Abschlussprüfung: von Hand angelegter Release ohne Image wird nicht angeboten
test("checkReleaseImage: Release ohne fertiges Image wird nicht angeboten", async () => {
  const u = await checkReleaseImage(A, "o/r", gh({ image: false }).f);
  // Version und Notizen bleiben sichtbar, Übernehmen ist gesperrt
  expect(u).toMatchObject({ behind: 2, ci: "pending" });
  expect(blocker(u)).toContain("Image");
});

// CI-Befund: Ordner ohne GitHub als origin (eigener Spiegel, Installationstest) kennt keine Releases
test("channelFor: ohne GitHub als origin gilt Entwicklung mit Hinweis", async () => {
  const { channelFor } = await import("../server/release.ts");
  const r = channelFor("release", null, "main", false);
  expect(r.channel).toBe("dev");
  expect(r.note).toContain("GitHub");
  expect(channelFor("release", null, "main", true)).toEqual({ channel: "release" });
  expect(channelFor("release", "image", null, false)).toEqual({ channel: "release" });
});
