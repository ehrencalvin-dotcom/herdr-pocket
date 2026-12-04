import { test, expect } from "bun:test";
import { mkdtempSync, writeFileSync, rmSync, existsSync, mkdirSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import { addWorktree, dropWorktree, WorktreeError } from "../server/worktree.ts";
import type { Exec } from "../server/git.ts";

const realExec: Exec = async (cmd, o = {}) => {
  const p = Bun.spawn(cmd, { cwd: o.cwd, env: { ...process.env, ...(o.env || {}), GIT_CONFIG_NOSYSTEM: "1" }, stdout: "pipe", stderr: "pipe" });
  const [out, err] = await Promise.all([new Response(p.stdout).text(), new Response(p.stderr).text()]);
  return { code: await p.exited, out, err };
};

async function setup() {
  const root = mkdtempSync(join(tmpdir(), "herdr-wt-"));
  const repo = join(root, "app");
  mkdirSync(repo);
  const g = (...a: string[]) => realExec(["git", "-C", repo, "-c", "user.name=T", "-c", "user.email=t@x", ...a]);
  await g("init", "-q", "-b", "main");
  writeFileSync(join(repo, "a.txt"), "eins\n"); await g("add", "."); await g("commit", "-q", "-m", "Start");
  return { root, repo, g };
}

test("addWorktree: neuer Branch als Geschwisterordner im Projektordner", async () => {
  const { root, repo, g } = await setup();
  try {
    const r = await addWorktree(realExec, repo, root, "feat/login");
    expect(r).toEqual({ name: "app-feat-login", dir: join(root, "app-feat-login"), branch: "feat/login", created: true });
    expect(existsSync(join(root, "app-feat-login", "a.txt"))).toBe(true);
    const b = await realExec(["git", "-C", r.dir, "branch", "--show-current"]);
    expect(b.out.trim()).toBe("feat/login");
    // vorhandener Branch wird ausgecheckt statt neu angelegt
    await g("branch", "alt");
    const r2 = await addWorktree(realExec, repo, root, "alt");
    expect(r2.created).toBe(false);
    // Ordner gibt es schon
    await expect(addWorktree(realExec, repo, root, "feat/login")).rejects.toBeInstanceOf(WorktreeError);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("addWorktree: ungültige Branch-Namen und Nicht-Repositories werden abgelehnt", async () => {
  const { root, repo } = await setup();
  try {
    for (const bad of ["", "-x", "--upload-pack=touch", "a..b", "a b", "../raus", "x.lock", "a~1"])
      await expect(addWorktree(realExec, repo, root, bad)).rejects.toThrow("Branch");
    const plain = join(root, "kein-repo"); mkdirSync(plain);
    await expect(addWorktree(realExec, plain, root, "feat")).rejects.toThrow("Git-Repository");
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("addWorktree: Hooks des Repositories laufen nicht", async () => {
  const { root, repo } = await setup();
  try {
    const mark = join(root, "HOOK");
    writeFileSync(join(repo, ".git", "hooks", "post-checkout"), "#!/bin/sh\ntouch '" + mark + "'\n", { mode: 0o755 });
    await addWorktree(realExec, repo, root, "sicher");
    expect(existsSync(mark)).toBe(false);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("addWorktree: Branch nur auf origin wird mit Tracking ausgecheckt, nicht neu von HEAD", async () => {
  const { root, repo, g } = await setup();
  try {
    await g("checkout", "-q", "-b", "pr-7"); writeFileSync(join(repo, "pr.txt"), "pr\n"); await g("add", "."); await g("commit", "-q", "-m", "PR"); await g("checkout", "-q", "main");
    const clone = join(root, "klon");
    await realExec(["git", "clone", "-q", repo, clone]);
    const r = await addWorktree(realExec, clone, root, "pr-7");
    expect(r.created).toBe(false);
    expect(existsSync(join(r.dir, "pr.txt"))).toBe(true);
    const up = await realExec(["git", "-C", r.dir, "rev-parse", "--abbrev-ref", "@{u}"]);
    expect(up.out.trim()).toBe("origin/pr-7");
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("dropWorktree: frisch angelegten Worktree samt neuem Branch wieder entfernen, danach geht derselbe Name erneut", async () => {
  const { root, repo, g } = await setup();
  try {
    const r = await addWorktree(realExec, repo, root, "feat/x");
    await dropWorktree(realExec, repo, r);
    expect(existsSync(r.dir)).toBe(false);
    expect((await g("show-ref", "--verify", "--quiet", "refs/heads/feat/x")).code).not.toBe(0);
    await g("branch", "bleibt");
    const r2 = await addWorktree(realExec, repo, root, "bleibt");
    await dropWorktree(realExec, repo, r2);
    expect((await g("show-ref", "--verify", "--quiet", "refs/heads/bleibt")).code).toBe(0);
    expect((await addWorktree(realExec, repo, root, "feat/x")).created).toBe(true);
  } finally { rmSync(root, { recursive: true, force: true }); }
});
