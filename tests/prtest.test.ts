import { test, expect } from "bun:test";
import { mkdtempSync, writeFileSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import { appState, worktreeLock, writeMarker, readMarker, clearMarker, type PrMarker } from "../server/prtest.ts";

const exec = async (cmd: string[], o: any = {}) => {
  const p = Bun.spawn(cmd, { cwd: o.cwd, stdout: "pipe", stderr: "pipe", env: { ...process.env, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@t", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@t" } });
  const [out, err] = await Promise.all([new Response(p.stdout).text(), new Response(p.stderr).text()]);
  return { code: await p.exited, out, err };
};
const sh = async (cwd: string, ...cmd: string[]) => { const r = await exec(cmd, { cwd }); if (r.code) throw new Error(r.err); return r.out.trim(); };

async function setup() {
  const d = mkdtempSync(join(tmpdir(), "prt-"));
  const app = join(d, "app");
  await sh(d, "git", "init", "-q", "-b", "main", "app");
  writeFileSync(join(app, "a.txt"), "1\n");
  await sh(app, "git", "add", "."); await sh(app, "git", "commit", "-qm", "eins");
  const state = join(d, "state");
  await sh(d, "mkdir", "state");
  return { d, app, state };
}
const marker = (sha: string): PrMarker => ({ number: 7, title: "Test", sha, prodSha: "p".repeat(40), switchedAt: 1, healthy: false, attempts: 0, backup: "/b", appDir: "/a", unit: "u" });

test("appState: main ist Production, fremder Zweig ist unbekannt", async () => {
  const { app, state } = await setup();
  expect(await appState(exec, app, state)).toMatchObject({ kind: "production", branch: "main", marker: null, lock: null });
  await sh(app, "git", "checkout", "-q", "-b", "x");
  expect(await appState(exec, app, state)).toMatchObject({ kind: "unknown", branch: "x" });
});

test("appState: Marker und passender Stand ist PR-Test", async () => {
  const { app, state } = await setup();
  const head = await sh(app, "git", "rev-parse", "HEAD");
  await sh(app, "git", "checkout", "-q", "--detach");
  writeMarker(state, marker(head));
  expect(await appState(exec, app, state)).toMatchObject({ kind: "prtest", head, marker: { number: 7 } });
  writeMarker(state, marker("f".repeat(40)));
  expect((await appState(exec, app, state)).kind).toBe("unknown");
  clearMarker(state);
  expect(readMarker(state)).toBeNull();
});

test("Marker wird als eine Zeile geschrieben", async () => {
  const { state } = await setup();
  writeMarker(state, marker("a".repeat(40)));
  const raw = await Bun.file(join(state, "pr-test.json")).text();
  expect(raw.trim().split("\n").length).toBe(1);
  expect(readMarker(state)?.sha).toBe("a".repeat(40));
});

test("worktreeLock: weitere Worktrees oder selbst verknüpft sperren", async () => {
  const { d, app } = await setup();
  expect(await worktreeLock(exec, app)).toBeNull();
  await sh(app, "git", "worktree", "add", "-q", "../wt");
  expect(await worktreeLock(exec, app)).toContain("install-legacy.sh");
  expect(await worktreeLock(exec, join(d, "wt"))).toContain("install-legacy.sh");
});

// ---------- Task 4: Berechtigung, PR-Liste, Wechsel und Rückkehr ----------
import { existsSync, mkdirSync, readFileSync as rf, statSync, readdirSync } from "fs";
import { canTestPrs, listPrs, switchPr, leavePr, guardReady, unitOf, markHealthy, takeRollback, isHealthy, aliveFromThisBoot, viewState, switchGate, GUARD_MISSING } from "../server/prtest.ts";
import { UpdateError } from "../server/update.ts";
import { CHECK_STATE } from "../server/git.ts";

// origin (bare) mit main (enthält bin/pr-guard.sh), PR 7 und 8 als refs/pull/<n>/head, PR 9 zweigt vor dem Wächter ab
async function setupPr() {
  const d = mkdtempSync(join(tmpdir(), "prt4-"));
  await sh(d, "git", "init", "-q", "--bare", "-b", "main", "origin.git");
  await sh(d, "git", "clone", "-q", join(d, "origin.git"), "dev");
  const dev = join(d, "dev");
  writeFileSync(join(dev, "a.txt"), "alt\n");
  await sh(dev, "git", "add", "."); await sh(dev, "git", "commit", "-qm", "vor dem Wächter");
  const old = await sh(dev, "git", "rev-parse", "HEAD");
  mkdirSync(join(dev, "bin"));
  writeFileSync(join(dev, "bin", "pr-guard.sh"), "#!/bin/sh\n# prod\n");
  await sh(dev, "git", "add", "."); await sh(dev, "git", "commit", "-qm", "Wächter");
  await sh(dev, "git", "push", "-q", "origin", "HEAD:main");
  const commitTo = async (ref: string, file: string, body: string, from = "main") => {
    await sh(dev, "git", "checkout", "-q", "--detach", from === "main" ? "origin/main" : from);
    writeFileSync(join(dev, file), body);
    await sh(dev, "git", "add", "."); await sh(dev, "git", "commit", "-qm", ref);
    await sh(dev, "git", "push", "-q", "origin", "+HEAD:" + ref);
    return sh(dev, "git", "rev-parse", "HEAD");
  };
  const pr7 = await commitTo("refs/pull/7/head", "a.txt", "pr7\n");
  const pr8 = await commitTo("refs/pull/8/head", "b.txt", "pr8\n");
  const pr9 = await commitTo("refs/pull/9/head", "a.txt", "pr9\n", old);
  await sh(d, "git", "clone", "-q", join(d, "origin.git"), "app");
  const app = join(d, "app");
  const prod = await sh(app, "git", "rev-parse", "HEAD");
  const state = join(d, "herdr-app");
  mkdirSync(join(state, "uploads"), { recursive: true });
  writeFileSync(join(state, "settings.json"), '{"name":"vorher"}\n');
  writeFileSync(join(state, "uploads", "bild.png"), "png");
  const home = join(d, "home");
  mkdirSync(home);
  return { d, app, state, home, prod, pr7, pr8, pr9, dev, commitTo };
}

// gh gefälscht: feste Antworten je Aufruf, alles andere an das echte exec
function ghExec(answers: Record<string, { code?: number; out: string }>, seen: string[][] = []) {
  return async (cmd: string[], o: any = {}) => {
    if (cmd[0] !== "gh") return exec(cmd, o);
    seen.push(cmd);
    const key = cmd.slice(1).join(" ");
    const hit = Object.keys(answers).find(k => key.startsWith(k));
    if (!hit) return { code: 1, out: "", err: "unerwartet: " + key };
    return { code: answers[hit].code ?? 0, out: answers[hit].out, err: "" };
  };
}
const ok = async () => null;

test("canTestPrs: nur mit Schreibrecht", async () => {
  const seen: string[][] = [];
  expect(await canTestPrs(ghExec({ "api repos/o/r": { out: "true\n" } }, seen), "o/r")).toBe(true);
  expect(seen[0]).toEqual(["gh", "api", "repos/o/r", "--jq", ".permissions.push"]);
  expect(await canTestPrs(ghExec({ "api repos/o/r": { out: "false\n" } }), "o/r")).toBe(false);
  expect(await canTestPrs(ghExec({ "api repos/o/r": { code: 1, out: "" } }), "o/r")).toBe(false);
  expect(await canTestPrs((async () => { throw new Error("weg"); }) as any, "o/r")).toBe(false);
});

test("listPrs: CI aus dem Rollup, fremde Autoren, zu alte PRs", async () => {
  const { app, pr7, pr8, pr9 } = await setupPr();
  expect(CHECK_STATE({ conclusion: "SUCCESS" })).toBe("ok");
  const list = [
    { number: 7, title: "Sieben", author: { login: "chef" }, headRefOid: pr7, isCrossRepository: false, updatedAt: "2026-12-04T10:00:00Z",
      statusCheckRollup: [{ name: "ci", status: "COMPLETED", conclusion: "SUCCESS" }, { name: "x", conclusion: "SKIPPED" }] },
    { number: 8, title: "Acht", author: { login: "gast" }, headRefOid: pr8, isCrossRepository: true, updatedAt: "2026-12-04T11:00:00Z",
      statusCheckRollup: [{ name: "ci", status: "IN_PROGRESS", conclusion: "" }, { name: "lint", conclusion: "FAILURE" }] },
    { number: 9, title: "Neun", author: { login: "chef" }, headRefOid: pr9, isCrossRepository: false, updatedAt: "2026-12-04T09:00:00Z",
      statusCheckRollup: [{ context: "ext", state: "PENDING" }] },
    { number: 10, title: "Zehn", author: { login: "chef" }, headRefOid: pr9, isCrossRepository: false, updatedAt: "2026-12-04T09:00:00Z", statusCheckRollup: [] },
  ];
  const seen: string[][] = [];
  const fx = ghExec({
    "pr list --repo o/r --state open --json number,title,author,headRefOid,isCrossRepository,statusCheckRollup,updatedAt": { out: JSON.stringify(list) },
    "api repos/o/r/collaborators/chef/permission": { out: "admin\n" },
    "api repos/o/r/collaborators/gast/permission": { out: "read\n" },
  }, seen);
  const prs = await listPrs(fx, app, "o/r");
  expect(prs.map(p => [p.number, p.ci, p.foreign, p.tooOld, p.fork])).toEqual([
    [7, "ok", false, false, false], [8, "fail", true, false, true], [9, "pending", false, true, false], [10, "none", false, true, false],
  ]);
  expect(prs[0]).toMatchObject({ title: "Sieben", author: "chef", sha: pr7, updatedAt: "2026-12-04T10:00:00Z" });
  // Schreibrecht je Autor nur einmal gefragt
  expect(seen.filter(c => c.join(" ").includes("collaborators/chef")).length).toBe(1);
  // gh scheitert: Fehler mit Grund
  await expect(listPrs(ghExec({}), app, "o/r")).rejects.toThrow("gh");
});

const opts = (x: Awaited<ReturnType<typeof setupPr>>, extra: any = {}) => ({ root: x.app, stateDir: x.state, repo: "o/r", bun: "true", unit: "herdr-app.service", home: x.home, title: "Sieben", number: 7, expectSha: x.pr7, smoke: ok, ...extra });

test("switchPr: wechselt, sichert Daten, schreibt Marker", async () => {
  const x = await setupPr();
  const before = Date.now();
  const m = await switchPr(exec, opts(x));
  expect(await sh(x.app, "git", "rev-parse", "HEAD")).toBe(x.pr7);
  expect(await sh(x.app, "git", "branch", "--show-current")).toBe("");
  expect(m).toMatchObject({ number: 7, title: "Sieben", sha: x.pr7, prodSha: x.prod, healthy: false, attempts: 0, appDir: x.app, unit: "herdr-app.service" });
  expect(m.switchedAt).toBeGreaterThanOrEqual(before);
  expect(readMarker(x.state)).toEqual(m);
  expect(m.backup).toBe(join(x.d, "herdr-app.pr-backup"));
  expect(rf(join(m.backup, "settings.json"), "utf8")).toContain("vorher");
  expect(rf(join(m.backup, "uploads", "bild.png"), "utf8")).toBe("png");
  expect(existsSync(join(m.backup, "pr-test.json"))).toBe(false);
  const guard = join(x.home, ".local/share/herdr-pocket/pr-guard.sh");
  expect(rf(guard, "utf8")).toContain("# prod");
  expect(statSync(guard).mode & 0o777).toBe(0o755);
});

test("switchPr: Sicherung ohne uploads/, wenn der Zustand zu groß ist", async () => {
  const x = await setupPr();
  const m = await switchPr(exec, opts(x, { maxBackup: 5 }));
  expect(existsSync(join(m.backup, "settings.json"))).toBe(true);
  expect(existsSync(join(m.backup, "uploads"))).toBe(false);
});

test("switchPr: Abbruch ohne Änderung", async () => {
  const x = await setupPr();
  const same = async () => {
    expect(await sh(x.app, "git", "rev-parse", "HEAD")).toBe(x.prod);
    expect(await sh(x.app, "git", "branch", "--show-current")).toBe("main");
    expect(readMarker(x.state)).toBeNull();
    expect(rf(join(x.state, "settings.json"), "utf8")).toContain("vorher");
    expect(existsSync(join(x.state, "uploads", "bild.png"))).toBe(true);
    expect(existsSync(join(x.d, "herdr-app.pr-backup"))).toBe(false);
  };
  // lokale Änderung
  writeFileSync(join(x.app, "a.txt"), "lokal\n");
  await expect(switchPr(exec, opts(x))).rejects.toThrow("lokale Änderungen");
  await sh(x.app, "git", "checkout", "-q", "--", "a.txt");
  await same();
  // PR hat inzwischen einen neuen Kopf
  await expect(switchPr(exec, opts(x, { expectSha: "f".repeat(40) }))).rejects.toThrow("PR hat sich geändert, bitte neu laden");
  await same();
  // Probestart scheitert
  await expect(switchPr(exec, opts(x, { smoke: async () => "Neuer Stand antwortet nicht" }))).rejects.toThrow("Alter Stand bleibt");
  await same();
  // bun install scheitert
  await expect(switchPr(exec, opts(x, { bun: "false" }))).rejects.toThrow("alter Stand bleibt");
  await same();
  // zu alter PR
  await expect(switchPr(exec, opts(x, { number: 9, expectSha: x.pr9 }))).rejects.toThrow("zu alt");
  await same();
  // Worktree-Sperre
  await sh(x.app, "git", "worktree", "add", "-q", "../wt");
  await expect(switchPr(exec, opts(x))).rejects.toThrow("install-legacy.sh");
  await same();
});

test("switchPr: Marker während bun install und Probestart nicht gesund, Frist in der Zukunft", async () => {
  const x = await setupPr();
  let during: PrMarker | null = null, duringAt = 0;
  const before = Date.now();
  const m = await switchPr(exec, opts(x, { smoke: async () => { during = readMarker(x.state); duringAt = Date.now(); await Bun.sleep(20); return null; } }));
  // nicht gesund: stirbt der Server jetzt, zählt pre die Neustarts; tick wartet, weil switchedAt in der Zukunft liegt
  expect(during).toMatchObject({ sha: x.pr7, healthy: false, attempts: 0 });
  expect(during!.switchedAt).toBeGreaterThan(duringAt + 5 * 60_000);
  expect(readMarker(x.state)).toMatchObject({ healthy: false, attempts: 0 });
  expect(m.switchedAt).toBeGreaterThanOrEqual(before + 20);
  expect(m.switchedAt).toBeLessThanOrEqual(Date.now());
  // vom PR zum PR: auch ein gesunder Marker wird für den Wechsel wieder ungesund
  markHealthy(x.state);
  let during2: PrMarker | null = null;
  await switchPr(exec, opts(x, { number: 8, expectSha: x.pr8, smoke: async () => { during2 = readMarker(x.state); return null; } }));
  expect(during2).toMatchObject({ sha: x.pr8, healthy: false });
  expect(during2!.switchedAt).toBeGreaterThan(Date.now() + 5 * 60_000);
  expect(readMarker(x.state)).toMatchObject({ sha: x.pr8, healthy: false });
});

test("PR-Köpfe landen in refs/prtest/<n>, nicht in FETCH_HEAD", async () => {
  const x = await setupPr();
  const seen: string[][] = [];
  const spy = async (cmd: string[], o: any = {}) => { seen.push(cmd); return exec(cmd, o); };
  await switchPr(spy, opts(x));
  expect(await sh(x.app, "git", "rev-parse", "refs/prtest/7")).toBe(x.pr7);
  expect(seen.some(c => c.includes("FETCH_HEAD"))).toBe(false);
  expect(seen.some(c => c.includes("+pull/7/head:refs/prtest/7"))).toBe(true);
  // Force-Push auf den PR: der private Ref folgt (Refspec mit +)
  const neu = await x.commitTo("refs/pull/7/head", "a.txt", "anders\n");
  const r = await checkPrUpdate(ghExec(view("OPEN", neu)), x.app, "o/r", readMarker(x.state)!);
  expect(r.latest).toBe(neu);
  expect(await sh(x.app, "git", "rev-parse", "refs/prtest/7")).toBe(neu);
});

test("switchPr: ungültiger prodSha im Marker bricht ab", async () => {
  const x = await setupPr();
  await switchPr(exec, opts(x));
  const m = readMarker(x.state)!;
  writeMarker(x.state, { ...m, prodSha: "--output=/tmp/x" });
  await expect(switchPr(exec, opts(x, { number: 8, expectSha: x.pr8 }))).rejects.toThrow("ungültig");
  expect(await sh(x.app, "git", "rev-parse", "HEAD")).toBe(x.pr7);
});

test("leavePr: Zurückspielen erst im Abschluss, spätere Schreibvorgänge zählen nicht", async () => {
  const x = await setupPr();
  await switchPr(exec, opts(x));
  writeFileSync(join(x.state, "settings.json"), '{"name":"im Test"}\n');
  const finish = await leavePr(exec, { root: x.app, stateDir: x.state, bun: "true", restore: true });
  // Code schon zurück, Daten noch unverändert, Marker noch da und gesund: der Wächter hält den Server bis zum
  // Abschluss nicht an
  expect(await sh(x.app, "git", "rev-parse", "HEAD")).toBe(x.prod);
  expect(rf(join(x.state, "settings.json"), "utf8")).toContain("im Test");
  expect(readMarker(x.state)).toMatchObject({ number: 7, healthy: true });
  expect(readMarker(x.state)!.switchedAt).toBeGreaterThan(Date.now() + 5 * 60_000);
  // der Server schreibt noch etwas, bevor er sich beendet
  writeFileSync(join(x.state, "activity.json"), "[1]\n");
  const backup = join(x.d, "herdr-app.pr-backup");
  const tree = (d: string): string[] => readdirSync(d, { recursive: true } as any).map(String).sort();
  const want = tree(backup).map(f => [f, statSync(join(backup, f)).isFile() ? rf(join(backup, f), "utf8") : ""]);
  finish();
  expect(tree(x.state).map(f => [f, statSync(join(x.state, f)).isFile() ? rf(join(x.state, f), "utf8") : ""])).toEqual(want);
  expect(existsSync(join(x.state, "activity.json"))).toBe(false);
  expect(existsSync(backup)).toBe(false);
});

test("switchPr: zweiter PR behält prodSha und Sicherung", async () => {
  const x = await setupPr();
  const m1 = await switchPr(exec, opts(x));
  writeFileSync(join(x.state, "settings.json"), '{"name":"im Test"}\n');
  const m2 = await switchPr(exec, opts(x, { number: 8, expectSha: x.pr8, title: "Acht" }));
  expect(await sh(x.app, "git", "rev-parse", "HEAD")).toBe(x.pr8);
  expect(m2).toMatchObject({ number: 8, sha: x.pr8, prodSha: x.prod, backup: m1.backup, healthy: false, attempts: 0 });
  expect(rf(join(m2.backup, "settings.json"), "utf8")).toContain("vorher");
  // Wächter kommt aus dem Production-Stand, nicht aus dem PR
  expect(rf(join(x.home, ".local/share/herdr-pocket/pr-guard.sh"), "utf8")).toContain("# prod");
  // scheitert der dritte Wechsel, bleibt PR 8 samt Marker
  await expect(switchPr(exec, opts(x, { smoke: async () => "kaputt" }))).rejects.toThrow("Alter Stand bleibt");
  expect(await sh(x.app, "git", "rev-parse", "HEAD")).toBe(x.pr8);
  expect(readMarker(x.state)).toEqual(m2);
  expect(existsSync(m2.backup)).toBe(true);
});

test("switchPr: nur von main oder aus einem PR-Test", async () => {
  const x = await setupPr();
  await sh(x.app, "git", "checkout", "-q", "-b", "fremd");
  await expect(switchPr(exec, opts(x))).rejects.toThrow("nicht auf main");
});

test("leavePr: zurück auf main, mit und ohne Zurückspielen", async () => {
  const x = await setupPr();
  const m = await switchPr(exec, opts(x));
  writeFileSync(join(x.state, "settings.json"), '{"name":"im Test"}\n');
  writeFileSync(join(x.state, "uploads", "neu.png"), "neu");
  (await leavePr(exec, { root: x.app, stateDir: x.state, bun: "true", restore: false }))();
  expect(await sh(x.app, "git", "rev-parse", "HEAD")).toBe(x.prod);
  expect(await sh(x.app, "git", "branch", "--show-current")).toBe("main");
  expect(readMarker(x.state)).toBeNull();
  expect(existsSync(m.backup)).toBe(false);
  expect(rf(join(x.state, "settings.json"), "utf8")).toContain("im Test");

  // mit Zurückspielen: Stand von vor dem Test, neue Dateien weg
  await switchPr(exec, opts(x));
  writeFileSync(join(x.state, "jobs.json"), "[]\n");
  writeFileSync(join(x.state, "settings.json"), '{"name":"zweiter Test"}\n');
  (await leavePr(exec, { root: x.app, stateDir: x.state, bun: "true", restore: true }))();
  expect(await sh(x.app, "git", "rev-parse", "HEAD")).toBe(x.prod);
  expect(rf(join(x.state, "settings.json"), "utf8")).toContain("im Test");
  expect(existsSync(join(x.state, "jobs.json"))).toBe(false);
  expect(existsSync(join(x.state, "pr-test.json"))).toBe(false);
  expect(existsSync(join(x.d, "herdr-app.pr-backup"))).toBe(false);

  // Sicherung ohne uploads/: laufende uploads/ bleiben
  await switchPr(exec, opts(x, { maxBackup: 5 }));
  writeFileSync(join(x.state, "uploads", "spaet.png"), "s");
  (await leavePr(exec, { root: x.app, stateDir: x.state, bun: "true", restore: true }))();
  expect(existsSync(join(x.state, "uploads", "spaet.png"))).toBe(true);

  // ohne Marker (unbekannter Zweig): nur zurück auf main
  await sh(x.app, "git", "checkout", "-q", "-b", "fremd");
  (await leavePr(exec, { root: x.app, stateDir: x.state, bun: "true", restore: true }))();
  expect(await sh(x.app, "git", "branch", "--show-current")).toBe("main");
  expect(rf(join(x.state, "settings.json"), "utf8")).toContain("im Test");
});

test("guardReady: Drop-in und Timer", () => {
  const home = mkdtempSync(join(tmpdir(), "prt4-home-"));
  expect(guardReady(home, "herdr-app.service")).toBe(false);
  mkdirSync(join(home, ".config/systemd/user/herdr-app.service.d"), { recursive: true });
  writeFileSync(join(home, ".config/systemd/user/herdr-app.service.d/pr-guard.conf"), "");
  expect(guardReady(home, "herdr-app.service")).toBe(false);
  mkdirSync(join(home, ".config/systemd/user/timers.target.wants"), { recursive: true });
  writeFileSync(join(home, ".config/systemd/user/timers.target.wants/herdr-pocket-pr-guard.timer"), "");
  expect(guardReady(home, "herdr-app.service")).toBe(true);
  expect(guardReady(home, "anders.service")).toBe(false);
});

test("unitOf liest die Unit aus der cgroup", () => {
  expect(unitOf("0::/user.slice/user-1000.slice/user@1000.service/app.slice/herdr-app.service\n")).toBe("herdr-app.service");
  expect(unitOf("0::/user.slice/user-1000.slice/user@1000.service/app.slice/run-123.scope\n")).toBeNull();
  expect(unitOf("")).toBeNull();
});

test("leavePr: scheitert bun install, gilt der alte Marker wieder", async () => {
  const x = await setupPr();
  const m = await switchPr(exec, opts(x));
  await expect(leavePr(exec, { root: x.app, stateDir: x.state, bun: "false", restore: false })).rejects.toThrow("bun install");
  expect(readMarker(x.state)).toEqual(m);
});

test("isHealthy: eine Minute Laufzeit UND geladene Oberfläche, egal was zuletzt kommt", () => {
  const t0 = 1_000_000;
  expect(isHealthy(t0, t0 + 59_999, true)).toBe(false);
  expect(isHealthy(t0, t0 + 60_000, false)).toBe(false);
  expect(isHealthy(t0, t0 + 10 * 60_000, false)).toBe(false);
  expect(isHealthy(t0, t0 + 60_000, true)).toBe(true);
  expect(isHealthy(t0, t0 + 5 * 60_000, true)).toBe(true);
});

test("viewState: Docker ist Production, ohne Docker erst nach der Prüfung", () => {
  const st = (kind: any) => ({ kind, branch: "", head: "", marker: null, lock: null });
  expect(viewState("image", null)).toBe("production");
  expect(viewState(null, null)).toBeUndefined();
  expect(viewState("", null)).toBeUndefined();
  expect(viewState(undefined, st("prtest"))).toBe("prtest");
  expect(viewState(undefined, st("production"))).toBe("production");
});

test("switchGate: ohne Berechtigung 403, dann Wächter und Sperre", async () => {
  const sha = "a".repeat(40);
  const d = { allowed: async () => true, unit: () => "u.service" as string | null, guardOk: () => true, lock: async () => null as string | null };
  const err = async (p: Promise<any>) => { const r = await p; return r instanceof UpdateError ? [r.status, r.message] : r; };
  expect(await err(switchGate(7, sha, { ...d, allowed: async () => false }))).toEqual([403, "Keine Berechtigung, PRs zu testen"]);
  expect(await err(switchGate(0, sha, d))).toEqual([400, "PR-Nummer oder Stand fehlt"]);
  expect(await err(switchGate(7, "xyz", d))).toEqual([400, "PR-Nummer oder Stand fehlt"]);
  expect(await err(switchGate(7, sha, { ...d, unit: () => null }))).toEqual([409, GUARD_MISSING]);
  expect(await err(switchGate(7, sha, { ...d, guardOk: () => false }))).toEqual([409, GUARD_MISSING]);
  expect(await err(switchGate(7, sha, { ...d, lock: async () => "gesperrt" }))).toEqual([409, "gesperrt"]);
  expect(await switchGate(7, sha, d)).toEqual({ unit: "u.service" });
  // Berechtigung wird vor allem anderen (außer den Eingaben) gefragt
  let asked = false;
  expect(await err(switchGate(7, sha, { ...d, allowed: async () => false, unit: () => { asked = true; return null; } }))).toEqual([403, "Keine Berechtigung, PRs zu testen"]);
  expect(asked).toBe(false);
});

test("markHealthy setzt healthy im Marker", async () => {
  const { state } = await setup();
  markHealthy(state);
  expect(readMarker(state)).toBeNull();
  writeMarker(state, marker("a".repeat(40)));
  markHealthy(state);
  expect(readMarker(state)).toMatchObject({ healthy: true, sha: "a".repeat(40) });
});

test("takeRollback: einmal lesen, dann weg", async () => {
  const { state } = await setup();
  expect(takeRollback(state)).toBeNull();
  writeFileSync(join(state, "pr-rollback.json"), JSON.stringify({ number: 7, title: "T", reason: "3 Startversuche", log: "x", at: 5, codeReset: false }) + "\n");
  expect(takeRollback(state)).toEqual({ number: 7, title: "T", reason: "3 Startversuche", log: "x", at: 5, codeReset: false });
  expect(takeRollback(state)).toBeNull();
  writeFileSync(join(state, "pr-rollback.json"), "kaputt");
  expect(takeRollback(state)).toBeNull();
  expect(existsSync(join(state, "pr-rollback.json"))).toBe(false);
});

// ---------- Task 5: Update auf neuen PR-Stand, geschlossene PRs ----------
import { checkPrUpdate } from "../server/prtest.ts";
import { blocker } from "../server/update.ts";

const view = (state: string, sha: string, rollup: any[] = [{ name: "ci", conclusion: "SUCCESS" }]) => ({ "pr view 7": { out: JSON.stringify({ state, headRefOid: sha, statusCheckRollup: rollup }) } });

test("checkPrUpdate: neue Commits auf dem PR werden angeboten", async () => {
  const x = await setupPr();
  await switchPr(exec, opts(x));
  const m = readMarker(x.state)!;
  const same = await checkPrUpdate(ghExec(view("OPEN", x.pr7)), x.app, "o/r", m);
  expect(same).toEqual({ latest: x.pr7, behind: 0, ci: "ok", prState: "open" });
  const neu = await x.commitTo("refs/pull/7/head", "a.txt", "pr7 neu\n", x.pr7);
  const r = await checkPrUpdate(ghExec(view("OPEN", neu, [{ name: "ci", status: "IN_PROGRESS" }])), x.app, "o/r", m);
  expect(r).toEqual({ latest: neu, behind: 1, ci: "pending", prState: "open" });
  expect(blocker({ ...({} as any), pr: { number: 7, title: "", state: "open" }, behind: 1, ci: "pending", dirty: false })).toContain("nicht grün");
  expect(blocker({ ...({} as any), pr: { number: 7, title: "", state: "open" }, behind: 1, ci: "ok", dirty: false })).toBeNull();
  // Update wechselt auf den neuen Kopf und behält prodSha und Sicherung
  const m2 = await switchPr(exec, opts(x, { expectSha: neu }));
  expect(m2).toMatchObject({ sha: neu, prodSha: x.prod, backup: m.backup });
});

test("checkPrUpdate: Force-Push zählt als ein Update", async () => {
  const x = await setupPr();
  await switchPr(exec, opts(x));
  const m = readMarker(x.state)!;
  const neu = await x.commitTo("refs/pull/7/head", "a.txt", "anders\n");   // zweigt von main ab, alter Kopf kein Vorfahr
  expect((await checkPrUpdate(ghExec(view("OPEN", neu)), x.app, "o/r", m)).behind).toBe(1);
});

test("checkPrUpdate: geschlossener und gemergter PR", async () => {
  const x = await setupPr();
  await switchPr(exec, opts(x));
  const m = readMarker(x.state)!;
  const neu = await x.commitTo("refs/pull/7/head", "a.txt", "nach dem Schließen\n", x.pr7);
  for (const [st, want] of [["CLOSED", "closed"], ["MERGED", "merged"]] as const) {
    const r = await checkPrUpdate(ghExec(view(st, neu)), x.app, "o/r", m);
    expect(r).toMatchObject({ behind: 0, latest: m.sha, prState: want });
    expect(blocker({ ...({} as any), pr: { number: 7, title: "", state: want }, behind: 0 })).toContain(want === "merged" ? "gemergt" : "geschlossen");
  }
  await expect(checkPrUpdate(ghExec({ "pr view 7": { code: 1, out: "" } }), x.app, "o/r", m)).rejects.toThrow("gh pr view");
});

test("aliveFromThisBoot: nur die Startkennung des laufenden Prozesses zählt", () => {
  expect(aliveFromThisBoot("b2", "b2")).toBe(true);
  expect(aliveFromThisBoot("b1", "b2")).toBe(false);
  expect(aliveFromThisBoot(undefined, "b2")).toBe(false);
  expect(aliveFromThisBoot("", "")).toBe(false);
  expect(aliveFromThisBoot(42, "42")).toBe(false);
});
