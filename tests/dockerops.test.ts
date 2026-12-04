import { test, expect } from "bun:test";
import { mkdtempSync, existsSync, mkdirSync, writeFileSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import { checkImageUpdate, imageTag, dockerMode, syncBusy, restartAgents, applyImageUpdate } from "../server/dockerops.ts";
import { blocker } from "../server/update.ts";

const A = "a".repeat(40), B = "b".repeat(40);
// Gefälschtes GitHub und GHCR: main = B, Vergleich A...B 2 Commits, Prüfläufe und Image nach Wunsch
function gh(o: { checks?: any[]; image?: boolean } = {}) {
  const calls: string[] = [];
  const f = (async (u: any) => {
    const url = String(u); calls.push(url);
    const j = (x: any, s = 200) => new Response(JSON.stringify(x), { status: s });
    if (url.endsWith("/repos/o/r/commits/main")) return j({ sha: B });
    if (url.includes("/repos/o/r/compare/" + A + "..." + B)) return j({ ahead_by: 2, commits: [
      { sha: "c".repeat(40), commit: { message: "eins\n\nText", committer: { date: "2026-12-03T10:00:00Z" } } },
      { sha: B, commit: { message: "zwei", committer: { date: "2026-12-03T11:00:00Z" } } }] });
    if (url.includes("/repos/o/r/actions/runs?head_sha=" + B)) return j({ workflow_runs: (o.checks ?? [{ status: "completed", conclusion: "success" }]).map((c: any) => ({ path: ".github/workflows/ci.yml", created_at: "2026-12-04T10:00:00Z", ...c })) });
    if (url.startsWith("https://ghcr.io/token")) return j({ token: "t" });
    if (url === "https://ghcr.io/v2/o/r/manifests/" + imageTag(B)) return new Response("", { status: o.image === false ? 404 : 200 });
    return new Response("nicht gefunden " + url, { status: 404 });
  }) as typeof fetch;
  return { f, calls };
}

test("imageTag: sha mit vollem Commit", () => {
  expect(imageTag(B)).toBe("sha-" + B);
});

test("checkImageUpdate: neuer Stand mit grüner CI und fertigem Image", async () => {
  const u = await checkImageUpdate(A, "o/r", gh().f, 5);
  expect(u).toMatchObject({ branch: "main", current: A, latest: B, behind: 2, ahead: 0, dirty: false, ci: "ok", github: "o/r", checkedAt: 5 });
  expect(u.commits.map(c => c.subject)).toEqual(["zwei", "eins"]);
  expect(blocker(u)).toBeNull();
});

test("checkImageUpdate: rote CI sperrt wie beim git-Weg", async () => {
  const u = await checkImageUpdate(A, "o/r", gh({ checks: [{ status: "completed", conclusion: "failure" }] }).f);
  expect(u.ci).toBe("fail");
  expect(blocker(u)).toContain("fehlgeschlagen");
});

test("checkImageUpdate: grüne CI, aber Image noch nicht gebaut, gilt als laufend", async () => {
  const u = await checkImageUpdate(A, "o/r", gh({ image: false }).f);
  expect(u.ci).toBe("pending");
});

test("checkImageUpdate: schon aktuell, keine weiteren Abfragen", async () => {
  const g = gh();
  const u = await checkImageUpdate(B, "o/r", g.f);
  expect(u.behind).toBe(0);
  expect(g.calls.length).toBe(1);
});

test("dockerMode: Image, Entwicklung oder ohne Docker", () => {
  expect(dockerMode({ HERDR_POCKET_COMMIT: A })).toBe("image");
  expect(dockerMode({ HERDR_POCKET_DOCKER_DEV: "1" })).toBe("dev");
  expect(dockerMode({})).toBe(null);
});

test("syncBusy: Datei nur, solange ein Agent arbeitet oder fragt", () => {
  const s = mkdtempSync(join(tmpdir(), "busy-"));
  syncBusy(s, [{ status: "idle" }, { status: "working" }]);
  expect(existsSync(join(s, "ctl/busy"))).toBe(true);
  syncBusy(s, [{ status: "done" }, { status: "idle" }]);
  expect(existsSync(join(s, "ctl/busy"))).toBe(false);
  syncBusy(s, [{ status: "blocked" }]);
  expect(existsSync(join(s, "ctl/busy"))).toBe(true);
});

test("restartAgents: 409, solange ein Agent arbeitet, sonst Auftrag an ctl", async () => {
  const s = mkdtempSync(join(tmpdir(), "ra-"));
  const sent: any[] = [];
  const ctl = async (_d: string, cmd: string, tag?: string) => { sent.push([cmd, tag]); return { ok: true, msg: "ok" }; };
  await expect(restartAgents(s, [{ status: "working" }], ctl as any)).rejects.toMatchObject({ status: 409, message: "Ein Agent arbeitet noch" });
  expect(sent).toEqual([]);
  expect(await restartAgents(s, [{ status: "idle" }], ctl as any)).toEqual({ ok: true, msg: "ok" });
  expect(sent).toEqual([["restart-herdr", undefined]]);
});

test("applyImageUpdate: ohne ctl 503, mit ctl Auftrag mit dem Tag des neuen Stands", async () => {
  const s = mkdtempSync(join(tmpdir(), "au-"));
  const sent: any[] = [];
  const ctl = async (_d: string, cmd: string, tag?: string) => { sent.push([cmd, tag]); return { ok: true, msg: "ok" }; };
  const u: any = { behind: 2, ahead: 0, dirty: false, github: "o/r", ci: "ok", latest: B, current: A };
  await expect(applyImageUpdate(s, u, ctl as any)).rejects.toMatchObject({ status: 503, message: "Steuerdienst läuft nicht" });
  mkdirSync(join(s, "ctl"), { recursive: true }); writeFileSync(join(s, "ctl/alive"), "");
  await expect(applyImageUpdate(s, { ...u, ci: "fail" }, ctl as any)).rejects.toMatchObject({ status: 409 });
  expect(await applyImageUpdate(s, u, ctl as any)).toEqual({ from: A, to: B });
  expect(sent).toEqual([["update-app", "sha-" + B]]);
  const bad = async () => ({ ok: false, msg: "Update auf x ging nicht" });
  await expect(applyImageUpdate(s, u, bad as any)).rejects.toMatchObject({ status: 502, message: "Update auf x ging nicht" });
});
