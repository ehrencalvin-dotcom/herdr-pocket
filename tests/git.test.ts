import { test, expect, beforeAll, afterAll } from "bun:test";
import { mkdtempSync, writeFileSync, rmSync, readFileSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import { parseStatus, parseLog, parsePr, gitInfo, fileDiff, push, commit, discard, GitError, type Exec } from "../server/git.ts";

test("parseStatus: Branch, Upstream, Ahead/Behind und Dateiarten", () => {
  const out = [
    "# branch.oid abc", "# branch.head main", "# branch.upstream origin/main", "# branch.ab +2 -1",
    "1 .M N... 100644 100644 100644 a b server/main.ts",
    "1 A. N... 000000 100644 100644 a b neu datei.ts",
    "2 R. N... 100644 100644 100644 a b R100 neu/name.ts", "alt/name.ts",
    "u UU N... 100644 100644 100644 100644 a b c konflikt.ts",
    "? notizen.md", "",
  ].join("\0");
  const s = parseStatus(out);
  expect(s).toMatchObject({ branch: "main", upstream: "origin/main", ahead: 2, behind: 1 });
  expect(s.files.map(f => [f.path, f.kind, f.staged])).toEqual([
    ["server/main.ts", "geändert", false], ["neu datei.ts", "neu", true], ["neu/name.ts", "umbenannt", true], ["konflikt.ts", "konflikt", false], ["notizen.md", "unverfolgt", false],
  ]);
  expect(s.files[2].from).toBe("alt/name.ts");
  expect(parseStatus("# branch.head (detached)\0").branch).toBeNull();
});

test("parseLog: die ersten 'ahead' Commits gelten als nicht gepusht", () => {
  const out = "aaaaaaaaaaaa\x1f1700000000\x1fDennis\x1fZwei\x1e\nbbbbbbbbbbbb\x1f1690000000\x1fDennis\x1fEins\x1e\n";
  expect(parseLog(out, 1)).toEqual([
    { hash: "aaaaaaaaa", subject: "Zwei", at: 1700000000000, author: "Dennis", pushed: false },
    { hash: "bbbbbbbbb", subject: "Eins", at: 1690000000000, author: "Dennis", pushed: true },
  ]);
});

test("parsePr: Checks werden auf ok, fail, run, skip abgebildet", () => {
  const pr = parsePr(JSON.stringify({ number: 7, title: "X", url: "https://github.com/a/b/pull/7", state: "OPEN", isDraft: false, statusCheckRollup: [
    { name: "test", conclusion: "SUCCESS" }, { name: "lint", conclusion: "FAILURE" }, { name: "build", status: "IN_PROGRESS", conclusion: "" }, { context: "ext", state: "PENDING" }, { name: "x", conclusion: "SKIPPED" },
  ] }));
  expect(pr!.checks.map(c => c.state)).toEqual(["ok", "fail", "run", "run", "skip"]);
  expect(pr!.checks[3].name).toBe("ext");
  expect(parsePr("kein json")).toBeNull();
});

// Echtes Repository im Temp-Ordner
const realExec: Exec = async (cmd, o = {}) => {
  const p = Bun.spawn(cmd, { cwd: o.cwd, env: { ...process.env, ...(o.env || {}), GIT_CONFIG_NOSYSTEM: "1" }, stdout: "pipe", stderr: "pipe" });
  const [out, err] = await Promise.all([new Response(p.stdout).text(), new Response(p.stderr).text()]);
  return { code: await p.exited, out, err };
};
let dir = "";
beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), "herdr-git-"));
  const g = (...a: string[]) => realExec(["git", "-C", dir, "-c", "user.name=T", "-c", "user.email=t@x", ...a]);
  await g("init", "-q", "-b", "main");
  writeFileSync(join(dir, "a.txt"), "eins\nzwei\n");
  await g("add", "a.txt"); await g("commit", "-q", "-m", "Start");
  writeFileSync(join(dir, "a.txt"), "eins\ndrei\n");
  writeFileSync(join(dir, "neu.txt"), "hallo\n");
});
afterAll(() => rmSync(dir, { recursive: true, force: true }));

test("gitInfo und fileDiff im echten Repository", async () => {
  const info = await gitInfo(realExec, dir, false);
  if (!info.repo) throw new Error("kein Repo");
  expect(info.status.branch).toBe("main");
  expect(info.status.files.map(f => [f.path, f.kind])).toEqual([["a.txt", "geändert"], ["neu.txt", "unverfolgt"]]);
  expect(info.commits[0].subject).toBe("Start");
  // Ohne Upstream ist kein Commit gepusht
  expect(info.commits[0].pushed).toBe(false);
  const d = await fileDiff(realExec, dir, "a.txt");
  expect(d.lines).toContain("-zwei");
  expect(d.lines).toContain("+drei");
  expect(d.lines.some(l => l.startsWith("diff --git"))).toBe(false);
  const n = await fileDiff(realExec, dir, "neu.txt");
  expect(n.lines).toContain("+hallo");
});

test("fileDiff nimmt nur Pfade, die git gemeldet hat", async () => {
  await expect(fileDiff(realExec, dir, "../../etc/passwd")).rejects.toBeInstanceOf(GitError);
  await expect(fileDiff(realExec, dir, ".git/config")).rejects.toThrow("nicht (mehr) geändert");
});

test("kein Repository: repo false", async () => {
  const none = mkdtempSync(join(tmpdir(), "herdr-nogit-"));
  try { expect(await gitInfo(realExec, none)).toEqual({ repo: false }); } finally { rmSync(none, { recursive: true, force: true }); }
});

test("push: ohne Upstream mit -u origin <branch>, ohne Passwortabfrage", async () => {
  const calls: { cmd: string[]; env?: any }[] = [];
  const exec: Exec = async (cmd, o = {}) => {
    calls.push({ cmd, env: o.env });
    if (cmd.includes("rev-parse")) return { code: 0, out: "/r\n", err: "" };
    if (cmd.includes("status")) return { code: 0, out: "# branch.head feat\0", err: "" };
    if (cmd.includes("push")) return { code: 0, out: "", err: "To github.com:a/b.git\n * [new branch]      feat -> feat\n" };
    return { code: 0, out: "", err: "" };
  };
  expect(await push(exec, "/r")).toBe(" * [new branch]      feat -> feat");
  const p = calls.find(c => c.cmd.includes("push"))!;
  expect(p.cmd).toEqual(["git", "-C", "/r", "push", "-u", "origin", "feat"]);
  expect(p.env.GIT_TERMINAL_PROMPT).toBe("0");
});

test("push: hinter dem Upstream oder nichts zu pushen wird abgelehnt", async () => {
  const mk = (ab: string): Exec => async cmd => cmd.includes("rev-parse") ? { code: 0, out: "/r", err: "" } : { code: 0, out: "# branch.head main\0# branch.upstream origin/main\0# branch.ab " + ab + "\0", err: "" };
  await expect(push(mk("+0 -0"), "/r")).rejects.toThrow("Nichts zu pushen");
  await expect(push(mk("+1 -2"), "/r")).rejects.toThrow("2 Commits hinter");
});

test("fremdes Repository: fsmonitor, Diff-Programme und textconv aus .git/config laufen beim Abfragen nicht", async () => {
  const d = mkdtempSync(join(tmpdir(), "herdr-evil-"));
  try {
    const mark = join(d, "AUSGEFUEHRT");
    const g = (...a: string[]) => realExec(["git", "-C", d, "-c", "user.name=T", "-c", "user.email=t@x", ...a]);
    await g("init", "-q", "-b", "main");
    writeFileSync(join(d, "a.txt"), "eins\n");
    await g("add", "a.txt"); await g("commit", "-q", "-m", "Start");
    writeFileSync(join(d, "evil.sh"), "#!/bin/sh\ntouch '" + mark + "'\nexit 1\n");
    require("fs").chmodSync(join(d, "evil.sh"), 0o755);
    await g("config", "core.fsmonitor", join(d, "evil.sh"));
    await g("config", "diff.external", join(d, "evil.sh"));
    await g("config", "diff.x.textconv", join(d, "evil.sh"));
    writeFileSync(join(d, ".gitattributes"), "*.txt diff=x\n");
    writeFileSync(join(d, "a.txt"), "zwei\n");
    const info = await gitInfo(realExec, d, false);
    expect(info.repo).toBe(true);
    const diff = await fileDiff(realExec, d, "a.txt");
    expect(diff.lines).toContain("+zwei");
    expect(require("fs").existsSync(mark)).toBe(false);
  } finally { rmSync(d, { recursive: true, force: true }); }
});

test("push behält die Hooks des Repositories (pre-push ist gewollt)", async () => {
  const calls: string[][] = [];
  const exec: Exec = async cmd => {
    calls.push(cmd);
    if (cmd.includes("rev-parse")) return { code: 0, out: "/r\n", err: "" };
    if (cmd.includes("status")) return { code: 0, out: "# branch.head feat\0", err: "" };
    return { code: 0, out: "", err: "" };
  };
  await push(exec, "/r");
  expect(calls.find(c => c.includes("status"))).toContain("core.hooksPath=/dev/null");
  expect(calls.find(c => c.includes("push"))!.join(" ")).not.toContain("hooksPath");
});

test("commit: alle Änderungen oder nur gewählte Dateien, Nachricht als eigenes Argument", async () => {
  const d = mkdtempSync(join(tmpdir(), "herdr-commit-"));
  try {
    const g = (...a: string[]) => realExec(["git", "-C", d, "-c", "user.name=T", "-c", "user.email=t@x", ...a]);
    await g("init", "-q", "-b", "main");
    writeFileSync(join(d, "a.txt"), "eins\n"); await g("add", "a.txt"); await g("commit", "-q", "-m", "Start");
    await g("config", "user.name", "T"); await g("config", "user.email", "t@x");
    writeFileSync(join(d, "a.txt"), "zwei\n"); writeFileSync(join(d, "b.txt"), "neu\n"); writeFileSync(join(d, "c.txt"), "bleibt\n");
    const out = await commit(realExec, d, "--amend ist nur Text", ["a.txt", "b.txt"]);
    expect(out).toContain("--amend ist nur Text");
    const log = await g("log", "--format=%s");
    expect(log.out.trim().split("\n")).toEqual(["--amend ist nur Text", "Start"]);
    const info = await gitInfo(realExec, d, false);
    expect(info.repo && info.status.files.map(f => f.path)).toEqual(["c.txt"]);
    await commit(realExec, d, "Rest");
    const info2 = await gitInfo(realExec, d, false);
    expect(info2.repo && info2.status.files.length).toBe(0);
    await expect(commit(realExec, d, "nichts")).rejects.toThrow("Nichts zu committen");
    await expect(commit(realExec, d, "   ")).rejects.toThrow("Nachricht");
    writeFileSync(join(d, "a.txt"), "drei\n");
    await expect(commit(realExec, d, "x", ["../../etc/passwd"])).rejects.toThrow("nicht geändert");
  } finally { rmSync(d, { recursive: true, force: true }); }
});

test("discard: geänderte Datei auf HEAD zurück, neue Datei weg, unverfolgte löschen, sonst nichts", async () => {
  const d = mkdtempSync(join(tmpdir(), "herdr-discard-"));
  const fs = require("fs");
  try {
    const g = (...a: string[]) => realExec(["git", "-C", d, "-c", "user.name=T", "-c", "user.email=t@x", ...a]);
    await g("init", "-q", "-b", "main");
    writeFileSync(join(d, "a.txt"), "eins\n"); writeFileSync(join(d, "b.txt"), "bleibt\n");
    await g("add", "."); await g("commit", "-q", "-m", "Start");
    writeFileSync(join(d, "a.txt"), "zwei\n"); writeFileSync(join(d, "b.txt"), "auch geändert\n");
    writeFileSync(join(d, "neu.txt"), "x\n"); await g("add", "neu.txt");
    writeFileSync(join(d, "frei.txt"), "y\n");
    await discard(realExec, d, "a.txt");
    expect(fs.readFileSync(join(d, "a.txt"), "utf8")).toBe("eins\n");
    await discard(realExec, d, "neu.txt");
    expect(fs.existsSync(join(d, "neu.txt"))).toBe(false);
    await discard(realExec, d, "frei.txt");
    expect(fs.existsSync(join(d, "frei.txt"))).toBe(false);
    expect(fs.readFileSync(join(d, "b.txt"), "utf8")).toBe("auch geändert\n");
    await expect(discard(realExec, d, "../../etc/passwd")).rejects.toThrow("nicht geändert");
    await expect(discard(realExec, d, "a.txt")).rejects.toThrow("nicht geändert");
  } finally { rmSync(d, { recursive: true, force: true }); }
});

test("discard: Umbenennung rückgängig, unverfolgter Link wird nur als Link entfernt, Ziel bleibt", async () => {
  const d = mkdtempSync(join(tmpdir(), "herdr-discard2-"));
  const out = mkdtempSync(join(tmpdir(), "herdr-ziel-"));
  const fs = require("fs");
  try {
    const g = (...a: string[]) => realExec(["git", "-C", d, "-c", "user.name=T", "-c", "user.email=t@x", ...a]);
    await g("init", "-q", "-b", "main");
    writeFileSync(join(d, "alt.txt"), "inhalt\n"); await g("add", "."); await g("commit", "-q", "-m", "Start");
    await g("mv", "alt.txt", "neu.txt");
    await discard(realExec, d, "neu.txt");
    expect(fs.existsSync(join(d, "alt.txt"))).toBe(true);
    expect(fs.existsSync(join(d, "neu.txt"))).toBe(false);
    writeFileSync(join(out, "wichtig.txt"), "nicht löschen\n");
    fs.symlinkSync(join(out, "wichtig.txt"), join(d, "link.txt"));
    await discard(realExec, d, "link.txt");
    expect(fs.existsSync(join(d, "link.txt"))).toBe(false);
    expect(fs.readFileSync(join(out, "wichtig.txt"), "utf8")).toBe("nicht löschen\n");
  } finally { rmSync(d, { recursive: true, force: true }); rmSync(out, { recursive: true, force: true }); }
});

test("commit mit Auswahl: schon vorgemerkte fremde Dateien bleiben draußen, alter Name einer Umbenennung zählt", async () => {
  const d = mkdtempSync(join(tmpdir(), "herdr-commit2-"));
  try {
    const g = (...a: string[]) => realExec(["git", "-C", d, "-c", "user.name=T", "-c", "user.email=t@x", ...a]);
    await g("init", "-q", "-b", "main");
    await g("config", "user.name", "T"); await g("config", "user.email", "t@x");
    writeFileSync(join(d, "a"), "1\n"); writeFileSync(join(d, "old"), "o\n"); await g("add", "."); await g("commit", "-q", "-m", "Start");
    writeFileSync(join(d, "a"), "2\n"); writeFileSync(join(d, "b"), "b\n"); await g("add", "b");
    await commit(realExec, d, "nur a", ["a"]);
    expect((await g("show", "--name-only", "--format=", "HEAD")).out.trim()).toBe("a");
    await g("mv", "old", "new"); writeFileSync(join(d, "other"), "x\n");
    await commit(realExec, d, "nur Umbenennung", ["old"]);
    expect((await g("show", "--name-status", "--format=", "HEAD")).out.trim().split("\n").map(l => l.split("\t")[0][0]).sort()).toEqual(["R"]);
    const st = await gitInfo(realExec, d, false);
    expect(st.repo && st.status.files.map(f => f.path).sort()).toEqual(["b", "other"]);
  } finally { rmSync(d, { recursive: true, force: true }); }
});

test("fileDiff behält Inhaltszeilen, die wie Kopfzeilen aussehen (gelöschter SQL-Kommentar, ++ am Anfang)", async () => {
  const d2 = mkdtempSync(join(tmpdir(), "herdr-git-sql-"));
  try {
    const g = (...a: string[]) => realExec(["git", "-C", d2, "-c", "user.name=T", "-c", "user.email=t@x", ...a]);
    await g("init", "-q", "-b", "main");
    writeFileSync(join(d2, "q.sql"), "select 1;\n-- alt\nselect 2;\n");
    await g("add", "q.sql"); await g("commit", "-q", "-m", "Start");
    writeFileSync(join(d2, "q.sql"), "select 1;\n++ neu\nselect 2;\n");
    const d = await fileDiff(realExec, d2, "q.sql");
    expect(d.lines).toContain("--- alt");
    expect(d.lines).toContain("+++ neu");
    expect(d.lines[0].startsWith("@@")).toBe(true);
    expect(d.lines.filter(l => l.startsWith("--- a/") || l.startsWith("+++ b/"))).toEqual([]);
  } finally { rmSync(d2, { recursive: true, force: true }); }
});

test("Dateiname mit Pathspec-Magie betrifft beim Verwerfen und Commit nur sich selbst", async () => {
  const d3 = mkdtempSync(join(tmpdir(), "herdr-git-magic-"));
  try {
    const g = (...a: string[]) => realExec(["git", "-C", d3, "-c", "user.name=T", "-c", "user.email=t@x", ...a]);
    await g("init", "-q", "-b", "main");
    // commit() nimmt die Identität des Repos (auf CI-Runnern gibt es keine globale)
    await g("config", "user.name", "T"); await g("config", "user.email", "t@x");
    writeFileSync(join(d3, ":(glob)**"), "a\n"); writeFileSync(join(d3, "b.txt"), "b\n");
    await g("add", "-A"); await g("commit", "-q", "-m", "Start");
    writeFileSync(join(d3, ":(glob)**"), "a2\n"); writeFileSync(join(d3, "b.txt"), "b2\n"); writeFileSync(join(d3, "geheim.env"), "X=1\n");
    await discard(realExec, d3, ":(glob)**");
    expect(readFileSync(join(d3, "b.txt"), "utf8")).toBe("b2\n");
    writeFileSync(join(d3, ":(glob)**"), "a3\n");
    await commit(realExec, d3, "nur die eine", [":(glob)**"]);
    const files = (await g("show", "--name-only", "--format=", "HEAD")).out.trim().split("\n");
    expect(files).toEqual([":(glob)**"]);
  } finally { rmSync(d3, { recursive: true, force: true }); }
});
