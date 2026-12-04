import { test, expect } from "bun:test";
import { Database } from "bun:sqlite";
import { mkdtempSync, mkdirSync, writeFileSync, appendFileSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import { parseCodex, codexPath, readCodexFile, codexParseCount, readOpencode, opencodeMtime, diffItem, searchCodex, searchOpencode, agentSessionExists, guessCodexSession, codexSessionFits, parseCodexLimits } from "../server/agentlogs.ts";

const L = (o: any) => JSON.stringify(o);
const ev = (item: any, ts = "2026-12-03T10:00:00.000Z") => L({ timestamp: ts, type: "event_msg", payload: { type: "item_completed", item } });

test("Codex: aufbereitete Einträge werden zu Chat, Werkzeugen, Diff, Antwortknöpfen und Plan", () => {
  const text = [
    L({ timestamp: "2026-12-03T10:00:00.000Z", type: "session_meta", payload: { id: "abc", cwd: "/w/p" } }),
    L({ type: "turn_context", payload: { model: "gpt-x", effort: "xhigh" } }),
    L({ type: "response_item", payload: { type: "message", role: "user", content: [{ type: "input_text", text: "<environment_context>..." }] } }),
    ev({ type: "UserMessage", content: [{ type: "text", text: "Mach was" }] }),
    ev({ type: "AgentMessage", content: [{ type: "Text", text: "Ich schaue nach." }] }),
    ev({ type: "CommandExecution", command: ["bash", "-lc", "ls -la"], exit_code: 0 }),
    ev({ type: "CommandExecution", command: "false", exit_code: 1 }),
    ev({ type: "FileChange", status: "completed", changes: { "/w/p/a.txt": { type: "update", unified_diff: "@@ -1 +1 @@\n-hallo\n+servus\n" } } }),
    ev({ type: "FileChange", status: "failed", changes: { "/w/p/b.txt": { type: "update", unified_diff: "@@ -1 +1 @@\n-x\n+y\n" } } }),
    L({ type: "response_item", payload: { type: "function_call", name: "update_plan", arguments: L({ plan: [{ step: "Lesen", status: "completed" }, { step: "Ändern", status: "in_progress" }, { step: "Testen", status: "pending" }] }) } }),
    L({ type: "event_msg", payload: { type: "token_count", info: { last_token_usage: { input_tokens: 1234 } } } }),
    ev({ type: "AgentMessage", content: [{ type: "Text", text: "Fertig. Weiter?\n\n```antworten\n[{\"label\":\"Ja\",\"text\":\"Ja, weiter\"},{\"label\":\"Nein\",\"text\":\"Nein\"}]\n```" }] }, "2026-12-03T10:05:00.000Z"),
  ].join("\n");
  const i = parseCodex(text);
  expect(i.model).toBe("gpt-x");
  expect(i.effort).toBe("xhigh");
  expect(i.ctx).toBe(1234);
  expect(i.last).toBe(Date.parse("2026-12-03T10:05:00.000Z"));
  expect(i.feed.map(x => x.t)).toEqual(["user", "text", "tool", "tool", "tool", "diff", "tool", "text"]);
  expect(i.feed[2]).toEqual({ t: "tool", k: "Bash", a: "bash -lc ls -la", s: "ok" });
  expect((i.feed[3] as any).s).toBe("err");
  expect(i.feed[4]).toEqual({ t: "tool", k: "Edit", a: "a.txt", s: "ok" });
  expect(i.feed[5]).toMatchObject({ t: "diff", f: "/w/p/a.txt", add: 1, del: 1, lines: ["@@ -1 +1 @@", "-hallo", "+servus"] });
  expect(i.feed[6]).toMatchObject({ k: "Edit", a: "b.txt", s: "err" });
  expect(i.changes.length).toBe(1);
  expect(i.plan).toEqual([["Lesen", "done"], ["Ändern", "run"], ["Testen", "todo"]]);
  expect((i.feed[7] as any).opts).toEqual([{ label: "Ja", text: "Ja, weiter" }, { label: "Nein", text: "Nein" }]);
});

test("Codex ältere Version: Nachrichten und Werkzeuge aus response_item, exec-Skript wird zum Befehl", () => {
  const text = [
    L({ type: "response_item", payload: { type: "message", role: "user", content: [{ type: "input_text", text: "Hallo" }] } }),
    L({ type: "response_item", payload: { type: "custom_tool_call", name: "exec", call_id: "c1", input: 'text(await tools.exec_command({cmd:"git status"}));' } }),
    L({ type: "response_item", payload: { type: "custom_tool_call_output", call_id: "c1", output: [{ type: "input_text", text: "Script completed\n" }] } }),
    L({ type: "response_item", payload: { type: "function_call", name: "shell", call_id: "c2", arguments: L({ command: ["rm", "x"] }) } }),
    L({ type: "response_item", payload: { type: "function_call_output", call_id: "c2", output: "Script failed\nExit code: 1" } }),
    L({ type: "response_item", payload: { type: "message", role: "assistant", content: [{ type: "output_text", text: "Erledigt" }] } }),
  ].join("\n");
  expect(parseCodex(text).feed).toEqual([
    { t: "user", v: "Hallo" },
    { t: "tool", k: "Bash", a: "git status", s: "ok" },
    { t: "tool", k: "Bash", a: "rm x", s: "err" },
    { t: "text", v: "Erledigt" },
  ]);
});

test("Codex: Verlaufsdatei über die Sitzungskennung finden", () => {
  const home = mkdtempSync(join(tmpdir(), "codex-"));
  mkdirSync(join(home, "sessions", "2026", "12", "03"), { recursive: true });
  const f = join(home, "sessions", "2026", "12", "03", "rollout-2026-12-03T10-00-00-0123abcd-1111-2222-3333-444455556666.jsonl");
  writeFileSync(f, "");
  expect(codexPath("0123abcd-1111-2222-3333-444455556666", home)).toBe(f);
  expect(codexPath("ffffffff-0000", home)).toBeNull();
  expect(codexPath("../../etc", home)).toBeNull();
});

test("opencode: Nachrichten und Teile aus SQLite, Diff, Plan aus todo, Änderungszeit", () => {
  const p = join(mkdtempSync(join(tmpdir(), "oc-")), "opencode.db");
  const d = new Database(p);
  d.run("create table session (id text primary key, directory text)");
  d.run("create table message (id text primary key, session_id text, time_created integer, time_updated integer, data text)");
  d.run("create table part (id text primary key, message_id text, session_id text, time_created integer, time_updated integer, data text)");
  d.run("create table todo (session_id text, content text, status text, position integer, time_updated integer)");
  d.run("insert into session values ('ses_1', '/w/p')");
  const msg = (id: string, t: number, data: any) => d.run("insert into message values (?, 'ses_1', ?, ?, ?)", [id, t, t, L(data)]);
  const part = (id: string, m: string, t: number, data: any) => d.run("insert into part values (?, ?, 'ses_1', ?, ?, ?)", [id, m, t, t, L(data)]);
  msg("m1", 1000, { role: "user" });
  part("p1", "m1", 1000, { type: "text", text: "Bitte ändern" });
  part("p1b", "m1", 1000, { type: "text", text: "intern", synthetic: true });
  msg("m2", 2000, { role: "assistant", modelID: "qwen" });
  part("p2", "m2", 2000, { type: "tool", tool: "bash", state: { status: "completed", input: { command: "ls" } } });
  part("p3", "m2", 2001, { type: "tool", tool: "edit", state: { status: "completed", input: { filePath: "/w/p/a.txt" }, metadata: { diff: "Index: /w/p/a.txt\n===\n--- /w/p/a.txt\n+++ /w/p/a.txt\n@@ -1,1 +1,1 @@\n-hallo\n+servus\n" } } });
  part("p4", "m2", 2002, { type: "tool", tool: "bash", state: { status: "error", input: { command: "false" } } });
  part("p5", "m2", 2003, { type: "step-finish", tokens: { input: 500, cache: { read: 100 } } });
  part("p6", "m2", 2004, { type: "text", text: "Fertig." });
  d.run("insert into todo values ('ses_1', 'Lesen', 'completed', 0, 2005), ('ses_1', 'Ändern', 'in_progress', 1, 2005)");
  d.close();
  const i = readOpencode("ses_1", "", p)!;
  expect(i.model).toBe("qwen");
  expect(i.ctx).toBe(600);
  expect(i.feed).toEqual([
    { t: "user", v: "Bitte ändern", at: 1000 },
    { t: "tool", k: "Bash", a: "ls", s: "ok" },
    { t: "tool", k: "Edit", a: "a.txt", s: "ok" },
    { t: "diff", f: "/w/p/a.txt", add: 1, del: 1, lines: ["@@ -1,1 +1,1 @@", "-hallo", "+servus"] },
    { t: "tool", k: "Bash", a: "false", s: "err" },
    { t: "text", v: "Fertig.", at: 2000 },
  ]);
  expect(i.plan).toEqual([["Lesen", "done"], ["Ändern", "run"]]);
  expect(i.changes.length).toBe(1);
  expect(opencodeMtime("ses_1", p)).toBe(2005);
  // Suche: nur Textteile, ohne Groß/Klein, % wörtlich, synthetische Teile nicht
  const hit = searchOpencode("FERTIG", p);
  expect(hit.map(h => ({ ...h, hits: h.hits.map(x => x.role + ":" + x.snippet) }))).toEqual([{ sessionId: "ses_1", kind: "opencode", cwd: "/w/p", project: "p", last: 2004, hits: ["claude:Fertig."] }]);
  expect(searchOpencode("intern", p)).toEqual([]);
  expect(searchOpencode("100%", p)).toEqual([]);
  expect(agentSessionExists("opencode", "ses_1", p)).toBe(true);
  expect(agentSessionExists("opencode", "ses_x", p)).toBe(false);
  expect(readOpencode("ses_gibtsnicht", "", p)).toBeNull();
});

test("Diff-Text ohne Abschnitt ergibt nichts", () => {
  expect(diffItem("a", "Index: a\n")).toBeNull();
});

test("Codex-Suche: Treffer in Nachrichten mit Ordner und Sitzung, Kontextblöcke nicht", async () => {
  const home = mkdtempSync(join(tmpdir(), "codex-"));
  mkdirSync(join(home, "sessions", "2026", "12", "03"), { recursive: true });
  const sid = "0123abcd-1111-2222-3333-444455556666";
  writeFileSync(join(home, "sessions", "2026", "12", "03", "rollout-2026-12-03T10-00-00-" + sid + ".jsonl"), [
    L({ timestamp: "2026-12-03T10:00:00.000Z", type: "session_meta", payload: { id: sid, cwd: "/w/proj" } }),
    ev({ type: "UserMessage", content: [{ type: "text", text: "<environment_context>Zebra</environment_context>" }] }),
    ev({ type: "UserMessage", content: [{ type: "text", text: "Wo steht das Zebra?" }] }),
    ev({ type: "AgentMessage", content: [{ type: "Text", text: "Das zebra steht im Zoo." }] }, "2026-12-03T10:01:00.000Z"),
  ].join("\n") + "\n");
  const r = await searchCodex("Zebra", home);
  expect(r.length).toBe(1);
  expect(r[0]).toMatchObject({ sessionId: sid, kind: "codex", cwd: "/w/proj", project: "proj", last: Date.parse("2026-12-03T10:01:00.000Z") });
  expect(r[0].hits.map(h => h.role + ":" + h.snippet)).toEqual(["claude:Das zebra steht im Zoo.", "du:Wo steht das Zebra?"]);
  expect(await searchCodex("Giraffe", home)).toEqual([]);
});

test("Codex ohne Hook: neueste Sitzung im selben Ordner nach Prozessstart, fremde und ältere nicht", () => {
  const home = mkdtempSync(join(tmpdir(), "codex-"));
  const day = join(home, "sessions", "2026", "12", "03");
  mkdirSync(day, { recursive: true });
  const mk = (sid: string, ts: string, cwd: string) => writeFileSync(join(day, "rollout-2026-12-03T10-00-00-" + sid + ".jsonl"), L({ timestamp: ts, type: "session_meta", payload: { id: sid, cwd } }) + "\n");
  const A = "aaaaaaaa-1111-2222-3333-444444444444", B = "bbbbbbbb-1111-2222-3333-444444444444", C = "cccccccc-1111-2222-3333-444444444444", D = "dddddddd-1111-2222-3333-444444444444";
  mk(A, "2026-12-03T09:00:00.000Z", "/w/p");   // vor dem Prozessstart
  mk(B, "2026-12-03T10:00:05.000Z", "/w/p");
  mk(C, "2026-12-03T10:00:09.000Z", "/w/anders");
  mk(D, "2026-12-03T10:00:20.000Z", "/w/p");   // nach /new die neuere
  const start = Date.parse("2026-12-03T10:00:00.000Z"), now = Date.parse("2026-12-03T10:05:00.000Z");
  expect(guessCodexSession(start, "/w/p", new Set(), home, now)).toBe(D);
  expect(guessCodexSession(start, "/w/p", new Set([D]), home, now)).toBe(B);
  expect(guessCodexSession(start, "/w/leer", new Set(), home, now)).toBeNull();
  // Zwei Fenster im selben Ordner: der Fenstertitel ("Name | Ordner") entscheidet über den Namen aus session_index.jsonl
  writeFileSync(join(home, "session_index.jsonl"), [L({ id: B, thread_name: "Tests reparieren" }), L({ id: D, thread_name: "Readme schreiben" })].join("\n") + "\n");
  expect(guessCodexSession(start, "/w/p", new Set(), home, now, "Tests reparieren | p")).toBe(B);
  expect(guessCodexSession(start, "/w/p", new Set(), home, now, "Readme schreiben | p")).toBe(D);
  expect(guessCodexSession(start, "/w/p", new Set(), home, now, "Unbekannt | p")).toBe(D);
});

test("Codex-Abo: neueste rate_limits, nach Fensterlänge zugeordnet, abgelaufene Fenster weg", () => {
  const rl = (p5: number, pw: number, r5: number, rw: number) => L({ timestamp: "2026-12-03T10:00:00.000Z", type: "event_msg", payload: { type: "token_count", rate_limits: {
    primary: { used_percent: p5, window_minutes: 300, resets_at: r5 }, secondary: { used_percent: pw, window_minutes: 10080, resets_at: rw } } } });
  const now = 1_000_000;
  const text = [rl(50, 10, now + 100, now + 9000), L({ type: "event_msg", payload: { type: "agent_message" } }), rl(12.6, 3.2, now + 200, now + 9000)].join("\n");
  expect(parseCodexLimits(text, now)).toEqual({ at: Date.parse("2026-12-03T10:00:00.000Z"), five: { pct: 13, resetsAt: (now + 200) * 1000 }, week: { pct: 3, resetsAt: (now + 9000) * 1000 } });
  expect(parseCodexLimits(rl(40, 5, now - 1, now + 50), now)!.five).toBeNull();
  expect(parseCodexLimits("kein json", now)).toBeNull();
});

test("Codex: Fehlschlag der Dateisuche wird kurz gemerkt, danach neu gesucht", () => {
  const home = mkdtempSync(join(tmpdir(), "codex-"));
  const dir = join(home, "sessions", "2026", "12", "04");
  mkdirSync(dir, { recursive: true });
  const sid = "0123abcd-1111-2222-3333-777755556666";
  let now = 1_000_000;
  expect(codexPath(sid, home, () => now)).toBeNull();
  const f = join(dir, "rollout-2026-12-04T10-00-00-" + sid + ".jsonl");
  writeFileSync(f, "");
  now += 1000;
  expect(codexPath(sid, home, () => now)).toBeNull();   // noch gemerkt, kein neuer Scan
  now += 10_000;
  expect(codexPath(sid, home, () => now)).toBe(f);
});

test("Codex: Verlauf wird fortlaufend gelesen, alte Zeilen nicht neu geparst", async () => {
  const f = join(mkdtempSync(join(tmpdir(), "codex-")), "rollout.jsonl");
  const msg = (role: string, text: string) => L({ timestamp: "2026-12-04T10:00:00Z", type: "response_item", payload: { type: "message", role, content: [{ type: "input_text", text }] } }) + "\n";
  writeFileSync(f, msg("user", "Hallo") + msg("assistant", "Grüß dich"));
  const a = await readCodexFile(f, "");
  expect(a!.feed.map(x => (x as any).v)).toEqual(["Hallo", "Grüß dich"]);
  const n0 = codexParseCount();
  appendFileSync(f, msg("user", "Weiter"));
  const b = await readCodexFile(f, "");
  expect(b!.feed.map(x => (x as any).v)).toEqual(["Hallo", "Grüß dich", "Weiter"]);
  expect(codexParseCount() - n0).toBe(1);   // nur die neue Zeile
  // unvollständige letzte Zeile mit Umlaut: erst beim nächsten Mal
  const tail = Buffer.from(msg("assistant", "Schön"));
  appendFileSync(f, tail.subarray(0, 20));
  expect((await readCodexFile(f, ""))!.feed.length).toBe(3);
  appendFileSync(f, tail.subarray(20));
  expect((await readCodexFile(f, ""))!.feed.map(x => (x as any).v).at(-1)).toBe("Schön");
});

// erna 2026-12-04: Ein geplanter Auftrag (codex exec, Ordner A) wurde über den gemeinsamen Codex-Hintergrunddienst dem
// Fenster in Ordner B gemeldet. Beim Modellwechsel setzte die App dann die Auftragssitzung in B fort.
test("Codex: Auftragssitzungen (codex exec) und Sitzungen aus anderem Ordner gehören nie zu einem Fenster", () => {
  const home = mkdtempSync(join(tmpdir(), "codex-"));
  const day = join(home, "sessions", "2026", "12", "04");
  mkdirSync(day, { recursive: true });
  const mk = (sid: string, ts: string, cwd: string, exec = false) => writeFileSync(join(day, "rollout-2026-12-04T08-00-00-" + sid + ".jsonl"),
    L({ timestamp: ts, type: "session_meta", payload: { id: sid, cwd, originator: exec ? "codex_exec" : "codex-tui", source: exec ? "exec" : "cli" } }) + "\n");
  const TUI = "eeeeeeee-1111-2222-3333-444444444444", JOB = "ffffffff-1111-2222-3333-444444444444", FREMD = "abababab-1111-2222-3333-444444444444";
  mk(TUI, "2026-12-04T07:00:05.000Z", "/w/infra");
  mk(JOB, "2026-12-04T07:00:28.000Z", "/w/infra", true);
  mk(FREMD, "2026-12-04T07:00:30.000Z", "/w/auftrag");
  expect(codexSessionFits(TUI, "/w/infra", home)).toBe(true);
  expect(codexSessionFits(JOB, "/w/infra", home)).toBe(false);
  expect(codexSessionFits(FREMD, "/w/infra", home)).toBe(false);
  // Codex führt gerade einen Befehl in einem Unterordner aus (cwd folgt dem Vordergrundprozess): der feste Ordner zählt auch
  expect(codexSessionFits(TUI, ["/w/infra/build", "/w/infra"], home)).toBe(true);
  expect(codexSessionFits(FREMD, ["/w/infra/build", "/w/infra"], home)).toBe(false);
  // Unbekannte Sitzung (Datei noch nicht geschrieben): nicht verwerfen
  expect(codexSessionFits("12121212-1111-2222-3333-444444444444", "/w/infra", home)).toBe(true);
  // Ersatzsuche nimmt die neuere Auftragssitzung im selben Ordner nicht
  const start = Date.parse("2026-12-04T07:00:00.000Z"), now = Date.parse("2026-12-04T07:05:00.000Z");
  expect(guessCodexSession(start, "/w/infra", new Set(), home, now)).toBe(TUI);
});

test("Codex: Nachrichten und Antworten tragen ihre Zeit, ohne Zeit kein Feld", () => {
  const f = parseCodex([
    ev({ type: "UserMessage", content: [{ type: "text", text: "Mach was" }] }, "2026-12-04T09:00:00.000Z"),
    ev({ type: "AgentMessage", content: [{ type: "Text", text: "Erledigt" }] }, "2026-12-04T09:01:00.000Z"),
  ].join("\n")).feed as any[];
  expect(f).toEqual([
    { t: "user", v: "Mach was", at: Date.parse("2026-12-04T09:00:00.000Z") },
    { t: "text", v: "Erledigt", at: Date.parse("2026-12-04T09:01:00.000Z") },
  ]);
  const old = parseCodex([
    L({ timestamp: "2026-12-04T09:02:00.000Z", type: "response_item", payload: { type: "message", role: "user", content: [{ type: "input_text", text: "Hallo" }] } }),
    L({ type: "response_item", payload: { type: "message", role: "assistant", content: [{ type: "output_text", text: "Ok" }] } }),
  ].join("\n")).feed;
  expect(old).toEqual([{ t: "user", v: "Hallo", at: Date.parse("2026-12-04T09:02:00.000Z") }, { t: "text", v: "Ok" }]);
});
