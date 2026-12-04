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
