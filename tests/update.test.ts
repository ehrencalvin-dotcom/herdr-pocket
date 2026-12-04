import { test, expect } from "bun:test";
import { mkdtempSync, writeFileSync, readFileSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import { githubRepo, ciState, blocker, checkUpdate, applyUpdate } from "../server/update.ts";

const exec = async (cmd: string[], o: any = {}) => {
  const p = Bun.spawn(cmd, { cwd: o.cwd, stdout: "pipe", stderr: "pipe", env: { ...process.env, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@t", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@t" } });
  const [out, err] = await Promise.all([new Response(p.stdout).text(), new Response(p.stderr).text()]);
  return { code: await p.exited, out, err };
};
const sh = async (cwd: string, ...cmd: string[]) => { const r = await exec(cmd, { cwd }); if (r.code) throw new Error(r.err); return r.out.trim(); };

// origin (bare) mit einem Commit, Klon "app", dazu ein zweiter Klon, der neue Commits schiebt
async function setup() {
  const d = mkdtempSync(join(tmpdir(), "upd-"));
  await sh(d, "git", "init", "-q", "--bare", "-b", "main", "origin.git");
  await sh(d, "git", "clone", "-q", join(d, "origin.git"), "dev");
  const dev = join(d, "dev");
  writeFileSync(join(dev, "a.txt"), "1\n");
  await sh(dev, "git", "add", "."); await sh(dev, "git", "commit", "-qm", "eins"); await sh(dev, "git", "push", "-q", "origin", "HEAD:main");
  await sh(d, "git", "clone", "-q", join(d, "origin.git"), "app");
  const push = async (msg: string) => { writeFileSync(join(dev, "a.txt"), msg + "\n"); await sh(dev, "git", "commit", "-qam", msg); await sh(dev, "git", "push", "-q", "origin", "HEAD:main"); };
  return { app: join(d, "app"), push };
}

test("githubRepo und ciState", () => {
  expect(githubRepo("https://github.com/essendyx/herdr-pocket.git")).toBe("essendyx/herdr-pocket");
  expect(githubRepo("git@github.com:a/b.git")).toBe("a/b");
  expect(githubRepo("/tmp/origin.git")).toBeNull();
  expect(ciState([])).toBe("none");
  expect(ciState([{ status: "completed", conclusion: "success" }, { status: "completed", conclusion: "skipped" }])).toBe("ok");
  expect(ciState([{ status: "in_progress", conclusion: null }, { status: "completed", conclusion: "success" }])).toBe("pending");
  expect(ciState([{ status: "in_progress", conclusion: null }, { status: "completed", conclusion: "failure" }])).toBe("fail");
});

test("blocker: lokale Änderungen, eigene Commits und Tests auf GitHub", () => {
  const base: any = { behind: 2, ahead: 0, dirty: false, github: "a/b", ci: "ok" };
  expect(blocker(base)).toBeNull();
  expect(blocker({ ...base, behind: 0 })).toContain("neuesten Stand");
  expect(blocker({ ...base, dirty: true })).toContain("lokale Änderungen");
  expect(blocker({ ...base, ahead: 1 })).toContain("eigene Commits");
  expect(blocker({ ...base, ci: "fail" })).toContain("fehlgeschlagen");
  expect(blocker({ ...base, ci: "pending" })).toContain("laufen noch");
  expect(blocker({ ...base, ci: "none" })).toContain("kein Testergebnis");
  expect(blocker({ ...base, github: null, ci: "unknown" })).toBeNull();
});

test("checkUpdate und applyUpdate: vorspulen, bei Fehler im Probestart zurück", async () => {
  const { app, push } = await setup();
  let u = await checkUpdate(exec, app);
  expect(u.behind).toBe(0);
  await push("zwei"); await push("drei");
  u = await checkUpdate(exec, app);
  expect(u).toMatchObject({ branch: "main", behind: 2, ahead: 0, dirty: false, github: null, ci: "unknown" });
  expect(u.commits.map(c => c.subject)).toEqual(["drei", "zwei"]);
  const before = await sh(app, "git", "rev-parse", "HEAD");
  // bun install im Testordner: "true" statt bun, damit nichts installiert wird
  await expect(applyUpdate(exec, app, "true", u, async () => "Neuer Stand antwortet nicht")).rejects.toThrow("Alter Stand bleibt");
  expect(await sh(app, "git", "rev-parse", "HEAD")).toBe(before);
  const r = await applyUpdate(exec, app, "true", u, async () => null);
  expect(r).toEqual({ from: before, to: u.latest });
  expect(readFileSync(join(app, "a.txt"), "utf8")).toBe("drei\n");
  // lokale Änderung blockiert
  await push("vier");
  writeFileSync(join(app, "a.txt"), "lokal\n");
  u = await checkUpdate(exec, app);
  await expect(applyUpdate(exec, app, "true", u, async () => null)).rejects.toThrow("lokale Änderungen");
});

test("smokeTest: die App startet wirklich und liefert Seite und Health", async () => {
  const { smokeTest } = await import("../server/update.ts");
  expect(await smokeTest(join(import.meta.dir, ".."), process.execPath)).toBeNull();
  const bad = mkdtempSync(join(tmpdir(), "upd-bad-"));
  writeFileSync(join(bad, "package.json"), "{}");
  expect(await smokeTest(bad, process.execPath, 5000)).toContain("startet nicht");
}, 40000);

// Nur der Workflow CI zählt; Läufe von Release und Image am selben Commit machen ihn weder rot noch "laufend"
test("ciOf: nur der Workflow CI zählt, Release und Image nicht", async () => {
  const { ciOf } = await import("../server/update.ts");
  const runs = (ci: any) => (async (u: any) => {
    expect(String(u)).toContain("/repos/o/r/actions/runs?head_sha=abc&event=push");
    return new Response(JSON.stringify({ workflow_runs: [
      ...(ci ? [{ path: ".github/workflows/ci.yml", status: ci[0], conclusion: ci[1], created_at: "2026-12-04T10:00:00Z" }] : []),
      { path: ".github/workflows/release.yml", status: "in_progress", conclusion: null, created_at: "2026-12-04T11:00:00Z" },
      { path: ".github/workflows/image.yml", status: "completed", conclusion: "failure", created_at: "2026-12-04T11:00:00Z" },
    ] }));
  }) as typeof fetch;
  expect(await ciOf(runs(["completed", "success"]), "o/r", "abc")).toBe("ok");
  expect(await ciOf(runs(["in_progress", null]), "o/r", "abc")).toBe("pending");
  expect(await ciOf(runs(["completed", "failure"]), "o/r", "abc")).toBe("fail");
  expect(await ciOf(runs(null), "o/r", "abc")).toBe("none");
  expect(await ciOf((async () => { throw new Error("offline"); }) as any, "o/r", "abc")).toBe("unknown");
  // neuester CI-Lauf gilt (erneut gestartet und grün)
  const two = (async () => new Response(JSON.stringify({ workflow_runs: [
    { path: ".github/workflows/ci.yml", status: "completed", conclusion: "failure", created_at: "2026-12-04T09:00:00Z" },
    { path: ".github/workflows/ci.yml", status: "completed", conclusion: "success", created_at: "2026-12-04T10:00:00Z" },
  ] }))) as any;
  expect(await ciOf(two, "o/r", "abc")).toBe("ok");
});
