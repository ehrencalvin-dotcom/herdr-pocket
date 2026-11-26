import { test, expect, afterAll } from "bun:test";
import { mkdtempSync, rmSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import { parseCron, cronMatches, nextRun, describeCron, validateJob, jobPrompt, claudeArgs, parseResult, telegramChunks, sendTelegram, runMessage, JobStore, JobError } from "../server/jobs.ts";

const dir = mkdtempSync(join(tmpdir(), "herdr-jobs-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

test("parseCron und cronMatches: Listen, Bereiche, Schritte, Sonntag als 0 und 7", () => {
  const c = parseCron("30 7 * * 1-5");
  expect(cronMatches(c, new Date(2026, 10, 26, 7, 30))).toBe(true);    // Donnerstag
  expect(cronMatches(c, new Date(2026, 10, 29, 7, 30))).toBe(false);   // Sonntag
  expect(cronMatches(parseCron("0 9 * * 7"), new Date(2026, 10, 29, 9, 0))).toBe(true);
  expect(cronMatches(parseCron("*/15 * * * *"), new Date(2026, 10, 26, 3, 45))).toBe(true);
  expect(cronMatches(parseCron("*/15 * * * *"), new Date(2026, 10, 26, 3, 46))).toBe(false);
  // Tag und Wochentag beide gesetzt: einer reicht
  expect(cronMatches(parseCron("0 8 1 * 1"), new Date(2026, 10, 30, 8, 0))).toBe(true);
  expect(() => parseCron("0 7 * *")).toThrow(JobError);
  expect(() => parseCron("61 7 * * *")).toThrow("außerhalb");
  expect(() => parseCron("a 7 * * *")).toThrow("verstehe");
});

test("nextRun und describeCron", () => {
  const from = new Date(2026, 10, 26, 7, 30).getTime();
  expect(new Date(nextRun("30 7 * * *", from)!).getDate()).toBe(27);
  expect(nextRun("45 7 * * *", from)).toBe(new Date(2026, 10, 26, 7, 45).getTime());
  expect(describeCron("0 7 * * *")).toBe("täglich 07:00");
  expect(describeCron("5 18 * * 1-5")).toBe("werktags 18:05");
  expect(describeCron("0 9 * * 1,3")).toBe("Mo, Mi 09:00");
  expect(describeCron("15 * * * *")).toBe("stündlich zur Minute 15");
  expect(describeCron("0 6 1 * *")).toBe("monatlich am 1. um 06:00");
  expect(describeCron("*/5 1-3 * * *")).toBe("*/5 1-3 * * *");
});

test("validateJob: Pflichtfelder, Ordner, Modell, Mail", () => {
  const ok = { name: "Morgen", prompt: "Mails sichten", cwd: dir, cron: "0 7 * * *", model: "sonnet", effort: "high", telegram: true };
  const j = validateJob(ok);
  expect(j).toMatchObject({ name: "Morgen", enabled: true, telegram: true, email: "" });
  expect(j.id).toHaveLength(8);
  expect(() => validateJob({ ...ok, name: "" })).toThrow("Name");
  expect(() => validateJob({ ...ok, cwd: "/gibt/es/nicht" })).toThrow("Ordner");
  expect(() => validateJob({ ...ok, model: "gpt" })).toThrow("Modell");
  expect(() => validateJob({ ...ok, email: "kaputt" })).toThrow("E-Mail");
  // Teilupdate behält den Rest
  expect(validateJob({ enabled: false }, j)).toMatchObject({ id: j.id, name: "Morgen", enabled: false });
});

test("Prompt und Aufruf: Mail-Anweisung nur mit Adresse, volle Rechte, Modell und Effort", () => {
  const j = validateJob({ name: "M", prompt: "Tu was", cwd: dir, cron: "0 7 * * *", model: "haiku", effort: "low", email: "a@b.de" });
  expect(jobPrompt(j)).toContain("E-Mail an a@b.de");
  expect(jobPrompt({ ...j, email: "" })).not.toContain("E-Mail");
  expect(claudeArgs(j).slice(0, 9)).toEqual(["claude", "-p", "--model", "haiku", "--effort", "low", "--permission-mode", "bypassPermissions", "--output-format"]);
  expect(parseResult('{"type":"result","result":"Fertig","total_cost_usd":0.12,"is_error":false}')).toEqual({ text: "Fertig", cost: 0.12, ok: true });
  expect(parseResult("kaputt").ok).toBe(false);
});

test("Telegram: lange Texte in Teilen, Fehler mit Beschreibung", async () => {
  const parts = telegramChunks("a".repeat(3000) + "\n" + "b".repeat(3000));
  expect(parts.map(p => p.length)).toEqual([3000, 3000]);
  const sent: any[] = [];
  await sendTelegram("1:x", "42", "hallo", (async (u: string, o: any) => { sent.push([u, JSON.parse(o.body)]); return Response.json({ ok: true }); }) as any);
  expect(sent[0][0]).toBe("https://api.telegram.org/bot1:x/sendMessage");
  expect(sent[0][1]).toMatchObject({ chat_id: "42", text: "hallo" });
  await expect(sendTelegram("1:x", "42", "x", (async () => Response.json({ description: "chat not found" }, { status: 400 })) as any)).rejects.toThrow("chat not found");
});

test("JobStore: anlegen, Lauf mit Zustellung, Verlauf, kein Doppelstart, tick zur passenden Minute", async () => {
  const calls: any[] = [];
  let release: () => void = () => {};
  const spawn = async (cmd: string[], cwd: string) => { calls.push({ cmd, cwd }); await new Promise<void>(r => (release = r)); return { code: 0, out: '{"result":"Alles erledigt","total_cost_usd":0.5}', err: "" }; };
  const delivered: any[] = [];
  const s = new JobStore(dir, spawn, async (j, r) => { delivered.push([j.name, r.text]); return ["telegram"]; });
  const j = s.upsert({ name: "Aufräumen", prompt: "Räum auf", cwd: dir, cron: "0 7 * * *", model: "sonnet", effort: "medium" });
  const p = s.run(j.id, true);
  await expect(s.run(j.id)).rejects.toThrow("Läuft schon");
  expect(s.view()[0].running).toBeGreaterThan(0);
  release(); const r = await p;
  expect(r).toMatchObject({ ok: true, text: "Alles erledigt", cost: 0.5, manual: true, delivered: ["telegram"] });
  expect(calls[0].cwd).toBe(dir);
  expect(delivered).toEqual([["Aufräumen", "Alles erledigt"]]);
  expect(s.runs(j.id)).toHaveLength(1);
  expect(s.view()[0].last).toMatchObject({ ok: true, cost: 0.5 });
  // Neu geladen: Aufträge kommen aus jobs.json
  expect(new JobStore(dir, spawn, async () => []).jobs.map(x => x.name)).toEqual(["Aufräumen"]);
  // tick: nur zur passenden Minute und nur einmal je Minute
  calls.length = 0;
  s.tick(new Date(2026, 10, 26, 6, 59)); expect(calls).toHaveLength(0);
  s.tick(new Date(2026, 10, 26, 7, 0)); s.tick(new Date(2026, 10, 26, 7, 0, 30));
  await Bun.sleep(5); expect(calls).toHaveLength(1);
  release(); await Bun.sleep(5);
  s.upsert({ enabled: false }, j.id);
  s.tick(new Date(2026, 10, 27, 7, 0)); await Bun.sleep(5); expect(calls).toHaveLength(1);
  s.remove(j.id); expect(s.jobs).toHaveLength(0);
});

test("JobStore: Fehler beim Lauf landen im Verlauf, Nachricht sagt es", async () => {
  const s = new JobStore(join(dir, "b"), async () => ({ code: 1, out: "", err: "boom" }), async () => []);
  const j = s.upsert({ name: "Kaputt", prompt: "x", cwd: dir, cron: "0 7 * * *" });
  const r = await s.run(j.id);
  expect(r.ok).toBe(false);
  expect(r.error).toBe("boom");
  expect(runMessage(j, r)).toStartWith("⚠️ Kaputt");
});
