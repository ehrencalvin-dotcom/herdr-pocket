import { test, expect, afterAll } from "bun:test";
import { mkdtempSync, rmSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import { parseCron, cronMatches, nextRun, describeCron, validateJob, jobPrompt, claudeArgs, parseResult, silentNote, SILENT, telegramChunks, sendTelegram, mdToTelegram, runMessage, optimizePrompt, JobStore, JobError } from "../server/jobs.ts";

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
  // mehrere Adressen: Komma, Semikolon oder Leerzeichen, wird einheitlich mit ", " gespeichert
  expect(validateJob({ ...ok, email: " a@b.de; c@d.de,e@f.de  g@h.de ;" }).email).toBe("a@b.de, c@d.de, e@f.de, g@h.de");
  expect(() => validateJob({ ...ok, email: "a@b.de; kaputt" })).toThrow("„kaputt“");
  // Teilupdate behält den Rest
  expect(validateJob({ enabled: false }, j)).toMatchObject({ id: j.id, name: "Morgen", enabled: false });
});

test("Prompt und Aufruf: Mail-Anweisung nur mit Adresse, volle Rechte, Modell und Effort", () => {
  const j = validateJob({ name: "M", prompt: "Tu was", cwd: dir, cron: "0 7 * * *", model: "haiku", effort: "low", email: "a@b.de" });
  expect(jobPrompt(j)).toContain("E-Mail an a@b.de");
  expect(jobPrompt({ ...j, email: "" })).not.toContain("E-Mail");
  expect(jobPrompt({ ...j, email: "a@b.de, c@d.de" })).toContain("E-Mail an a@b.de, c@d.de (eine Mail mit allen als Empfänger");
  // Verschickt die App die Mail selbst (SMTP), bekommt der Agent keinen Mailauftrag
  expect(jobPrompt(j, new Date(), null, true)).not.toContain("E-Mail an");
  expect(jobPrompt(j)).toContain("mit deinem E-Mail-Werkzeug");
  expect(jobPrompt(j)).not.toContain("Telegram");
  expect(jobPrompt({ ...j, telegram: true })).toContain("keine Tabellen");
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

test("Telegram: Markdown wird zu HTML, Tabellen zu Listenpunkten, Links zu kurzen Titeln", () => {
  const md = [
    "**Audio, TV-Empfang und Kleinkram:**",
    "",
    "| Artikel | Ort | Hinweis |",
    "|---|---|---|",
    "| [Radiowecker](https://www.kleinanzeigen.de/s-anzeige/radiowecker/3583647392-192-1202) | Erkelenz (7 km) | funktioniert |",
    "| [Mini-Klimagerät](https://www.kleinanzeigen.de/s-anzeige/mini/3568100097-176-1210) | Waldfeucht | |",
    "",
    "## Weggelassen",
    "- alles Defekte, z. B. <Fernseher> & Drucker",
    "Siehe https://www.kleinanzeigen.de/s-anzeige/x/123 und `a<b`",
  ].join("\n");
  expect(mdToTelegram(md)).toBe([
    "<b>Audio, TV-Empfang und Kleinkram:</b>",
    "",
    '• <a href="https://www.kleinanzeigen.de/s-anzeige/radiowecker/3583647392-192-1202">Radiowecker</a> · Erkelenz (7 km) · funktioniert',
    '• <a href="https://www.kleinanzeigen.de/s-anzeige/mini/3568100097-176-1210">Mini-Klimagerät</a> · Waldfeucht',
    "",
    "<b>Weggelassen</b>",
    "• alles Defekte, z. B. &lt;Fernseher&gt; &amp; Drucker",
    'Siehe <a href="https://www.kleinanzeigen.de/s-anzeige/x/123">kleinanzeigen.de</a> und <code>a&lt;b</code>',
  ].join("\n"));
  expect(mdToTelegram("| A | B |\n|---|---|\n| eins | zwei |")).toBe("• <b>eins</b> · zwei");
  expect(mdToTelegram("*kursiv* und **fett**")).toBe("<i>kursiv</i> und <b>fett</b>");
});

test("Telegram: HTML-Modus, bei Parse-Fehler derselbe Teil als reiner Text", async () => {
  const sent: any[] = [];
  await sendTelegram("1:x", "42", "**fett** [L](https://a.de/x)", (async (_u: string, o: any) => {
    const b = JSON.parse(o.body); sent.push(b);
    return b.parse_mode ? Response.json({ description: "Bad Request: can't parse entities" }, { status: 400 }) : Response.json({ ok: true });
  }) as any);
  expect(sent[0]).toMatchObject({ parse_mode: "HTML", text: '<b>fett</b> <a href="https://a.de/x">L</a>' });
  expect(sent[1]).toMatchObject({ text: "fett L (https://a.de/x)" });
  expect(sent[1].parse_mode).toBeUndefined();
});

test("Aufgabe optimieren: Modell wählbar, ohne Werkzeuge, kennt Zustellung, Fehler verständlich", async () => {
  const seen: any[] = [];
  const spawn = (async (cmd: string[], cwd: string) => { seen.push({ cmd, cwd }); return { code: 0, out: '{"type":"result","result":"  Neue Aufgabe\\n","is_error":false}', err: "" }; }) as any;
  const j = { name: "Kleinanzeigen", prompt: "such radios", cwd: dir, email: "a@b.de", telegram: true };
  expect(await optimizePrompt(spawn, j)).toBe("Neue Aufgabe");
  const cmd: string[] = seen[0].cmd;
  expect(cmd.slice(0, 4)).toEqual(["claude", "-p", "--model", "opus"]);
  expect(cmd).toContain("--strict-mcp-config");
  expect(cmd[cmd.indexOf("--tools") + 1]).toBe("");
  const sys = cmd[cmd.indexOf("--system-prompt") + 1];
  expect(sys).toContain("Gib nur die überarbeitete Aufgabe zurück");
  const user = cmd[cmd.length - 1];
  expect(user).toContain("such radios");
  expect(user).toContain("Telegram");
  expect(user).toContain("a@b.de");
  expect(seen[0].cwd).toBe(dir);
  await optimizePrompt(spawn, j, "haiku");
  expect(seen[1].cmd[3]).toBe("haiku");
  await expect(optimizePrompt(spawn, j, "gpt")).rejects.toThrow("Modell");
  await expect(optimizePrompt(spawn, { ...j, prompt: " " })).rejects.toThrow("Aufgabe fehlt");
  const bad = (async () => ({ code: 1, out: "", err: "Not logged in" })) as any;
  await expect(optimizePrompt(bad, j)).rejects.toThrow("Not logged in");
});

test("Nachricht an einen Agenten optimieren: eigene Anweisung, Anhang-Marken bleiben", async () => {
  const seen: any[] = [];
  const spawn = (async (cmd: string[], cwd: string) => { seen.push({ cmd, cwd }); return { code: 0, out: '{"type":"result","result":"Bau den Login","is_error":false}', err: "" }; }) as any;
  expect(await optimizePrompt(spawn, { prompt: "mach login [Bild 1]", cwd: dir }, "sonnet", "agent")).toBe("Bau den Login");
  const cmd: string[] = seen[0].cmd;
  expect(cmd[3]).toBe("sonnet");
  const sys = cmd[cmd.indexOf("--system-prompt") + 1];
  expect(sys).toContain("interaktiven Claude-Code-Agenten");
  expect(sys).toContain("[Bild 1]");
  expect(sys).not.toContain("geplante Aufträge");
  const user = cmd[cmd.length - 1];
  expect(user).toContain("mach login [Bild 1]");
  expect(user).not.toContain("Ergebnis geht automatisch");
  expect(seen[0].cwd).toBe(dir);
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

test("Prompt nennt den letzten erfolgreichen Lauf und das Stichwort für nichts zu melden", () => {
  const j = validateJob({ name: "M", prompt: "Tu was", cwd: dir, cron: "0 7 * * *" });
  const at = Date.UTC(2026, 11, 1, 6, 0);
  expect(jobPrompt(j, new Date(), at)).toContain("letzte erfolgreiche Lauf dieses Auftrags begann am");
  expect(jobPrompt(j, new Date(), at)).toContain(new Date(at).toISOString());
  expect(jobPrompt(j)).toContain("noch nie erfolgreich gelaufen");
  expect(jobPrompt(j)).toContain(SILENT);
  expect(claudeArgs(j, at).at(-1)).toContain(new Date(at).toISOString());
  expect(jobPrompt(j)).toContain("niemals als KEINE_MELDUNG");
  expect(silentNote("KEINE_MELDUNG")).toBe("");
  expect(silentNote(" `KEINE_MELDUNG`: 14 Mails geprüft, keine braucht eine Antwort. ")).toBe("14 Mails geprüft, keine braucht eine Antwort.");
  expect(silentNote("**KEINE_MELDUNG** (3 Anzeigen geprüft)")).toBe("3 Anzeigen geprüft");
  // Leer ist verdächtig, nicht still; das Stichwort mitten im Text auch nicht
  expect(silentNote("")).toBeNull();
  expect(silentNote("Gmail ging nicht, daher KEINE_MELDUNG")).toBeNull();
  expect(silentNote("2 Mails brauchen eine Antwort")).toBeNull();
});

test("Auftrag ohne eigenes Modell löst den Standard bei jedem Lauf erneut auf", async () => {
  const calls: string[][] = [];
  const s = new JobStore(join(dir, "defaults"), async cmd => { calls.push(cmd); return { code: 0, out: '{"result":"ok"}', err: "" }; }, async () => []);
  s.check = (_engine, model, effort) => ({ model, effort });
  let standard = "sonnet";
  s.resolveModel = j => ({ ...j, model: j.model || standard, effort: j.effort || "high" });
  const j = s.upsert({ name: "Standard", prompt: "x", cwd: dir, cron: "0 7 * * *", engine: "claude", model: "", effort: "" });
  await s.run(j.id); standard = "opus"; await s.run(j.id);
  expect(calls.map(c => c[c.indexOf("--model") + 1])).toEqual(["sonnet", "opus"]);
  expect(s.get(j.id)?.model).toBe("");
});

test("JobStore: nichts zu melden heißt keine Zustellung; nächster Lauf bekommt den letzten erfolgreichen Zeitpunkt", async () => {
  const prompts: string[] = [];
  let out = '{"result":"KEINE_MELDUNG: 5 Mails geprüft","total_cost_usd":0.1}';
  const delivered: string[] = [];
  const s = new JobStore(join(dir, "silent"), async cmd => { prompts.push(cmd.at(-1)!); return { code: 0, out, err: "" }; }, async (_j, r) => { delivered.push(r.text); return ["telegram"]; });
  const j = s.upsert({ name: "Still", prompt: "x", cwd: dir, cron: "0 7 * * *" });
  const r1 = await s.run(j.id);
  expect(r1).toMatchObject({ ok: true, silent: true, text: "5 Mails geprüft", delivered: [] });
  expect(delivered).toEqual([]);
  expect(prompts[0]).toContain("noch nie erfolgreich");
  out = '{"result":"Eine Mail wartet","total_cost_usd":0.1}';
  const r2 = await s.run(j.id);
  expect(r2.silent).toBeUndefined();
  expect(delivered).toEqual(["Eine Mail wartet"]);
  expect(prompts[1]).toContain(new Date(r1.at).toISOString());
  // Leere Antwort wird zugestellt (sieht nach Problem aus, nicht nach "nichts zu melden")
  out = '{"result":"","total_cost_usd":0.1}';
  expect((await s.run(j.id)).silent).toBeUndefined();
  expect(delivered).toEqual(["Eine Mail wartet", ""]);
  // Fehlgeschlagene Läufe zählen nicht als letzter Lauf
  const s2 = new JobStore(join(dir, "silent2"), async () => ({ code: 1, out: "", err: "boom" }), async () => { delivered.push("fehler"); return []; });
  const j2 = s2.upsert({ name: "Kaputt", prompt: "x", cwd: dir, cron: "0 7 * * *" });
  expect((await s2.run(j2.id)).silent).toBeUndefined();
  expect(delivered.at(-1)).toBe("fehler");
});

test("Auftrag mit eigener Telegram-Gruppe: wird geprüft, gespeichert und als HERDR_TELEGRAM_CHAT an den Lauf gegeben", async () => {
  expect(() => validateJob({ name: "G", prompt: "x", cwd: dir, cron: "0 7 * * *", tgChat: "kaputt" })).toThrow("Telegram-Gruppe");
  const envs: any[] = [];
  const s = new JobStore(join(dir, "tg"), async (_c, _w, _t, env) => { envs.push(env); return { code: 0, out: '{"result":"ok"}', err: "" }; }, async () => [], () => {}, 1000, j => ({ HERDR_TELEGRAM_CHAT: j.tgChat || "-standard" }));
  const j = s.upsert({ name: "G", prompt: "x", cwd: dir, cron: "0 7 * * *", tgChat: "-4200" });
  expect(j.tgChat).toBe("-4200");
  await s.run(j.id);
  expect(envs[0]).toEqual({ HERDR_TELEGRAM_CHAT: "-4200" });
  // Zurück auf Standard
  expect(s.upsert({ tgChat: "" }, j.id).tgChat).toBe("");
  await s.run(j.id);
  expect(envs[1]).toEqual({ HERDR_TELEGRAM_CHAT: "-standard" });
});

test("JobStore mit anderem Anbieter: Lauf über runner statt claude -p, ohne runner-Ergebnis wieder Claude", async () => {
  const d = mkdtempSync(join(tmpdir(), "jobs-alt-"));
  const spawned: string[][] = [];
  const s = new JobStore(d, async cmd => { spawned.push(cmd); return { code: 0, out: '{"result":"von Claude"}', err: "" }; }, async () => []);
  const prompts: string[] = [];
  const seen: string[] = [];
  s.runner = async (j, prompt) => { prompts.push(prompt); seen.push(j.engine + ":" + j.model + ":" + j.effort); return { code: 0, text: "von Codex", cost: 0, ok: true, err: "" }; };
  s.check = (engine, model, effort) => engine === "codex" ? { model: model || "gpt-6-luna", effort: effort || "medium" } : engine === "claude" ? { model, effort } : "Unbekannter Agent";
  const j = s.upsert({ name: "Prüfen", prompt: "Schau nach", cwd: d, cron: "0 7 * * *", engine: "codex" });
  expect(j).toMatchObject({ engine: "codex", model: "gpt-6-luna", effort: "medium" });
  expect(await s.run(j.id, true)).toMatchObject({ ok: true, text: "von Codex", cost: 0 });
  expect(spawned).toEqual([]);
  expect(prompts[0]).toStartWith("Schau nach");
  expect(seen).toEqual(["codex:gpt-6-luna:medium"]);
  // Codex-Auftrag fällt nie still auf Claude zurück
  s.runner = async () => null;
  expect((await s.run(j.id, true)).ok).toBe(false);
  expect(spawned).toEqual([]);
  // Claude-Auftrag läuft über claude -p, nicht über den runner
  const c = s.upsert({ name: "Claude", prompt: "x", cwd: d, cron: "0 7 * * *", engine: "claude", model: "sonnet", effort: "medium" });
  expect((await s.run(c.id, true)).text).toBe("von Claude");
  // Modell verschwindet aus der Liste: Pausieren geht trotzdem, neues Setzen wird geprüft
  s.check = (engine, model, effort) => engine === "codex" ? (model && model !== "gpt-7" ? "Unbekanntes Modell für Codex" : { model: "gpt-7", effort: effort || "medium" }) : engine === "claude" ? { model, effort } : "Unbekannter Agent";
  expect(s.upsert({ enabled: false }, j.id)).toMatchObject({ enabled: false, model: "gpt-6-luna" });
  expect(() => s.upsert({ model: "gpt-6-luna" }, j.id)).toThrow("Unbekanntes Modell für Codex");
  // Agent gewechselt: altes Modell gilt nicht mehr
  expect(s.upsert({ engine: "codex" }, c.id)).toMatchObject({ engine: "codex", model: "gpt-7" });
  expect(() => s.upsert({ name: "y", prompt: "x", cwd: d, cron: "0 7 * * *", engine: "opencode" })).toThrow("Unbekannter Agent");
  rmSync(d, { recursive: true, force: true });
});

test("Optimieren über anderen Anbieter: ask bekommt System und Nutzertext, Codeblock wird entfernt", async () => {
  let got: any = null;
  const r = await optimizePrompt(async () => { throw new Error("kein claude"); }, { prompt: "mach mal" }, "opus", "agent", async a => { got = a; return "```\nBitte mach X.\n```"; });
  expect(r).toBe("Bitte mach X.");
  expect(got.user).toContain("mach mal");
  expect(got.system.length).toBeGreaterThan(50);
});

test("claude -p: Aufgabe und Optimieren-Text stehen hinter --", async () => {
  const j: any = { name: "x", cwd: "/tmp", prompt: "--model opus", cron: "0 7 * * *", engine: "claude", model: "haiku", effort: "low", telegram: false, email: "", enabled: true, created: 0 };
  expect(claudeArgs(j).at(-2)).toBe("--");
  let cmd: string[] = [];
  await optimizePrompt((async (c: string[]) => { cmd = c; return { code: 0, out: '{"type":"result","result":"ok","is_error":false}', err: "" }; }) as any, { prompt: "-x" });
  expect(cmd.at(-2)).toBe("--");
});

test("jobs.json ohne Liste (z. B. aus einer Sicherung) bringt den Start nicht zum Absturz", () => {
  const d = join(dir, "kaputt"); require("fs").mkdirSync(d, { recursive: true });
  require("fs").writeFileSync(join(d, "jobs.json"), "{}");
  const s = new JobStore(d, async () => ({ code: 0, out: "", err: "" }), async () => []);
  expect(s.jobs).toEqual([]);
  s.migrate(() => "claude");
  expect(s.view()).toEqual([]);
});

test("Zeitumstellung: Herbst läuft 02:30 nur einmal, Frühling wird 02:30 nachgeholt", async () => {
  const tz = process.env.TZ;
  process.env.TZ = "Europe/Berlin";
  try {
    const d = join(dir, "dst");
    const calls: number[] = [];
    const s = new JobStore(d, async () => { calls.push(Date.now()); return { code: 0, out: '{"result":"ok"}', err: "" }; }, async () => []);
    s.upsert({ name: "Nachts", prompt: "x", cwd: dir, cron: "30 2 * * *", model: "sonnet", effort: "medium" });
    // 25.10.2026: 02:30 Sommerzeit (00:30 UTC) und eine Stunde später 02:30 Winterzeit (01:30 UTC)
    s.tick(new Date(Date.UTC(2026, 9, 25, 0, 30))); await Bun.sleep(5);
    s.tick(new Date(Date.UTC(2026, 9, 25, 1, 30))); await Bun.sleep(5);
    expect(calls).toHaveLength(1);
    // 29.03.2026: um 02:00 Ortszeit springt die Uhr auf 03:00, 02:30 gibt es nicht
    calls.length = 0;
    s.tick(new Date(Date.UTC(2026, 2, 29, 0, 59, 40))); await Bun.sleep(5);   // 01:59:40 Winterzeit
    s.tick(new Date(Date.UTC(2026, 2, 29, 1, 0, 10))); await Bun.sleep(5);    // 03:00:10 Sommerzeit
    expect(calls).toHaveLength(1);
    s.tick(new Date(Date.UTC(2026, 2, 29, 1, 0, 40))); await Bun.sleep(5);
    expect(calls).toHaveLength(1);
  } finally { process.env.TZ = tz ?? ""; if (tz === undefined) delete process.env.TZ; }
});

test("hängende Zustellung blockiert den Auftrag nicht für immer", async () => {
  const d = join(dir, "hang");
  const s = new JobStore(d, async () => ({ code: 0, out: '{"result":"ok"}', err: "" }), () => new Promise<string[]>(() => {}));
  s.deliverTimeoutMs = 50;
  const j = s.upsert({ name: "H", prompt: "x", cwd: dir, cron: "0 7 * * *", model: "sonnet", effort: "medium" });
  const r = await s.run(j.id);
  expect(r.error).toContain("Zustellung");
  expect(s.running.has(j.id)).toBe(false);
});
