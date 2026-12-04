// Verläufe von Codex und opencode im selben Format wie bei Claude Code (Feed, Plan, Kontext, Änderungen).
// Codex: JSONL unter $CODEX_HOME/sessions/JJJJ/MM/TT/rollout-<zeit>-<sitzung>.jsonl
// opencode: SQLite ~/.local/share/opencode/opencode.db (Tabellen session, message, part, todo)
// Die Sitzungskennung meldet die herdr-Integration des jeweiligen Agents (agent_session).
import { Database } from "bun:sqlite";
import { homedir } from "os";
import { join } from "path";
import { statSync, readdirSync, readFileSync, openSync, readSync, closeSync } from "fs";
import { splitAnswers, stamp, readTail, slimLine, MAX_READ, type FeedItem, type PlanStep, type SessionInfo } from "./transcript.ts";
import { snippet, type SessionHits } from "./search.ts";
import type { Usage, Window } from "./usage.ts";
import { runCmd } from "./proc.ts";

const MAX_DIFF_LINES = 300;
const MAX_FEED = 600;

function blank(): SessionInfo {
  return { last: 0, pending: [], feed: [], plan: [], subs: 0, ctx: 0, model: null, effort: null, cfgAt: 0, mode: null, changes: [], browserAt: 0, openTool: null, dropped: null };
}
const oneLine = (s: unknown, n = 120) => String(s ?? "").replace(/\s+/g, " ").trim().slice(0, n);

// Unified-Diff-Text in Feed-Zeilen: Kopfzeilen (Index, ===, ---, +++) weg, ab dem ersten @@
export function diffItem(file: string, unified: string): FeedItem | null {
  const all = String(unified || "").replace(/\n$/, "").split("\n");
  const start = all.findIndex(l => l.startsWith("@@"));
  if (start < 0) return null;
  const lines = all.slice(start).filter(l => !l.startsWith("\\ No newline"));
  return {
    t: "diff", f: file,
    add: lines.filter(l => l.startsWith("+")).length,
    del: lines.filter(l => l.startsWith("-")).length,
    lines: lines.slice(0, MAX_DIFF_LINES),
    ...(lines.length > MAX_DIFF_LINES ? { more: lines.length - MAX_DIFF_LINES } : {}),
  };
}

const PLAN_STATE: Record<string, PlanStep[1]> = { completed: "done", done: "done", in_progress: "run", inprogress: "run", active: "run", running: "run" };
const planOf = (steps: { text: string; status: string }[]): PlanStep[] =>
  steps.filter(s => s.text).map(s => [oneLine(s.text, 200), PLAN_STATE[String(s.status).toLowerCase().replace(/[\s-]/g, "_")] || "todo"]);

// ---------- Codex ----------
export const codexHome = () => process.env.CODEX_HOME || join(homedir(), ".codex");
const codexPaths = new Map<string, string>();
// Sitzungen ohne Datei (noch nicht angelegt, anderes CODEX_HOME): einige Sekunden nicht erneut rekursiv suchen
const codexMiss = new Map<string, number>();
const MISS_MS = 10_000;
export function codexPath(sessionId: string, home = codexHome(), now: () => number = Date.now): string | null {
  if (!/^[\w-]{8,}$/.test(sessionId)) return null;
  const hit = codexPaths.get(sessionId);
  if (hit) { try { statSync(hit); return hit; } catch { codexPaths.delete(sessionId); } }
  const key = home + "\0" + sessionId, miss = codexMiss.get(key);
  if (miss !== undefined && now() - miss < MISS_MS) return null;
  const root = join(home, "sessions");
  try {
    for (const f of new Bun.Glob("**/rollout-*" + sessionId + ".jsonl").scanSync({ cwd: root, onlyFiles: true })) {
      const p = join(root, f); codexPaths.set(sessionId, p); codexMiss.delete(key); return p;
    }
  } catch {}
  if (codexMiss.size > 200) codexMiss.clear();
  codexMiss.set(key, now());
  return null;
}

// Text einer Codex-Nachricht (Inhalte {type: input_text|output_text|text|Text, text})
const codexText = (content: any): string =>
  Array.isArray(content) ? content.filter((c: any) => c && typeof c.text === "string").map((c: any) => c.text).join("\n") : typeof content === "string" ? content : "";
// Eingebettete Kontextblöcke (Umgebung, Anweisungen) sind keine Nutzernachrichten
const systemish = (t: string) => /^\s*<(environment_context|user_instructions|permissions|turn_aborted|subagent_notification)/.test(t) || /^\s*# AGENTS\.md instructions/.test(t);

// Befehl aus dem JavaScript des exec-Werkzeugs ziehen: tools.exec_command({cmd:"ls -la"})
function execCmd(input: string): string {
  const m = /exec_command\(\s*\{\s*cmd\s*:\s*("(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'|`[^`]*`)/.exec(input);
  if (m) { try { return m[1][0] === '"' ? JSON.parse(m[1]) : m[1].slice(1, -1); } catch { return m[1].slice(1, -1); } }
  if (/apply_patch\(/.test(input)) return "apply_patch";
  return oneLine(input, 100);
}

let parsed = 0;
export const codexParseCount = () => parsed;
const parseLine = (l: string) => { parsed++; try { return JSON.parse(l); } catch { return null; } };

export function parseCodex(text: string, cwd = ""): SessionInfo {
  return parseCodexLines(text.split("\n").filter(Boolean).map(parseLine).filter(Boolean), cwd);
}
function parseCodexLines(lines: any[], cwd = ""): SessionInfo {
  const info = blank();
  const feed: FeedItem[] = [];
  // Neuere Codex-Versionen schreiben aufbereitete Einträge (item_completed); ältere nur response_item und event_msg
  const items = lines.some(o => o.type === "event_msg" && o.payload?.type === "item_completed");
  const cmdItems = lines.some(o => o.type === "event_msg" && o.payload?.type === "item_completed" && /command/i.test(o.payload?.item?.type || ""));
  const calls = new Map<string, number>();
  for (const o of lines) {
    const p = o.payload || {};
    const at = Date.parse(o.timestamp || "") || 0;
    if (at) info.last = Math.max(info.last, at);
    if (o.type === "session_meta" && p.cwd && !cwd) cwd = p.cwd;
    if (o.type === "turn_context" && p.model) info.model = p.model;
    if (o.type === "turn_context" && typeof p.effort === "string") info.effort = p.effort;
    if (o.type === "event_msg" && p.type === "thread_settings_applied" && p.thread_settings?.model) info.model = p.thread_settings.model;
    if (o.type === "event_msg" && p.type === "token_count" && p.info?.last_token_usage) info.ctx = Number(p.info.last_token_usage.input_tokens) || info.ctx;
    if (items && o.type === "event_msg" && p.type === "item_completed") {
      const it = p.item || {}, ty = String(it.type || "");
      if (ty === "UserMessage") { const t = codexText(it.content).trim(); if (t && !systemish(t)) feed.push({ t: "user", v: t, ...stamp(at) }); }
      else if (ty === "AgentMessage") { const sa = splitAnswers(codexText(it.content)); if (sa.v.trim() || sa.opts) feed.push({ t: "text", ...sa, ...stamp(at) }); }
      else if (ty === "FileChange") {
        for (const [f, ch] of Object.entries<any>(it.changes || {})) {
          const rel = cwd && f.startsWith(cwd + "/") ? f.slice(cwd.length + 1) : f;
          feed.push({ t: "tool", k: ch?.type === "add" ? "Write" : ch?.type === "delete" ? "Delete" : "Edit", a: rel, s: it.status === "failed" ? "err" : "ok" });
          const d = ch?.unified_diff ? diffItem(f, ch.unified_diff) : ch?.content ? diffItem(f, "@@ -0,0 +1 @@\n" + String(ch.content).replace(/\n$/, "").split("\n").map((l: string) => "+" + l).join("\n")) : null;
          if (d && it.status !== "failed") { feed.push(d); info.changes.push(d); }
        }
      } else if (/command/i.test(ty)) {
        const cmd = Array.isArray(it.command) ? it.command.join(" ") : it.command;
        const bad = (it.exit_code ?? it.exitCode ?? 0) !== 0 || /fail|declin/i.test(String(it.status || ""));
        feed.push({ t: "tool", k: "Bash", a: oneLine(cmd), s: bad ? "err" : "ok" });
      } else if (/mcp/i.test(ty)) {
        feed.push({ t: "tool", k: (it.server ? it.server + ": " : "") + (it.tool || "MCP"), a: oneLine(JSON.stringify(it.arguments ?? "")), s: it.error || /fail/i.test(String(it.status || "")) ? "err" : "ok" });
      } else if (/websearch/i.test(ty)) {
        feed.push({ t: "tool", k: "WebSearch", a: oneLine(it.query), s: "ok" });
      } else if (/plan|todo/i.test(ty) && Array.isArray(it.items || it.plan)) {
        info.plan = planOf((it.items || it.plan).map((s: any) => ({ text: s.text ?? s.step ?? s.content, status: s.status ?? (s.completed ? "completed" : "") })));
      }
      continue;
    }
    if (o.type === "event_msg" && p.type === "plan_update" || (o.type === "response_item" && p.type === "function_call" && p.name === "update_plan")) {
      let a = p.plan ? p : null; if (!a) { try { a = JSON.parse(p.arguments); } catch {} }
      if (a && Array.isArray(a.plan)) info.plan = planOf(a.plan.map((s: any) => ({ text: s.step, status: s.status })));
      if (o.type === "response_item") continue;
    }
    if (o.type !== "response_item") continue;
    // Ältere Codex-Versionen ohne aufbereitete Einträge: Nachrichten aus response_item
    if (!items && p.type === "message" && (p.role === "user" || p.role === "assistant")) {
      const t = codexText(p.content).trim();
      if (!t || (p.role === "user" && systemish(t))) continue;
      if (p.role === "user") feed.push({ t: "user", v: t, ...stamp(at) });
      else { const sa = splitAnswers(t); if (sa.v.trim() || sa.opts) feed.push({ t: "text", ...sa, ...stamp(at) }); }
      continue;
    }
    // Werkzeugaufrufe, wenn es keine eigenen Befehls-Einträge gibt
    if (!cmdItems && (p.type === "function_call" || p.type === "custom_tool_call" || p.type === "local_shell_call")) {
      let a = "";
      if (p.type === "custom_tool_call") a = p.name === "exec" ? execCmd(String(p.input || "")) : oneLine(p.input);
      else if (p.type === "local_shell_call") a = oneLine((p.action?.command || []).join(" "));
      else { try { const x = JSON.parse(p.arguments || "{}"); a = oneLine(Array.isArray(x.command) ? x.command.join(" ") : x.command ?? x.cmd ?? x.path ?? p.arguments); } catch { a = oneLine(p.arguments); } }
      if (a === "apply_patch") continue;   // Dateiänderungen kommen als FileChange
      calls.set(p.call_id, feed.length);
      feed.push({ t: "tool", k: p.name === "exec" || p.name === "shell" || p.type === "local_shell_call" ? "Bash" : p.name, a, s: "run" });
      continue;
    }
    if (p.type === "function_call_output" || p.type === "custom_tool_call_output" || p.type === "local_shell_call_output") {
      const i = calls.get(p.call_id); if (i === undefined) continue;
      const out = typeof p.output === "string" ? p.output : codexText(p.output);
      (feed[i] as any).s = /^Script failed|"exit_code":\s*[1-9]|Exit code: [1-9]|error/i.test(out.slice(0, 400)) ? "err" : "ok";
    }
  }
  info.feed = feed.slice(-MAX_FEED);
  return info;
}

// Rollouts werden nur angehängt: je Datei die geparsten Zeilen und die Leseposition merken, nur Neues lesen und parsen.
// Höchstens MAX_READ Bytes an Zeilen bleiben, und nur für die zuletzt gelesenen Dateien.
type CodexCache = { off: number; objs: { o: any; n: number }[]; bytes: number; key: string; info: SessionInfo | null };
const codexCache = new Map<string, CodexCache>();
const CODEX_FILES = 8;
export async function readCodexFile(path: string, cwd = "", maxBytes = MAX_READ): Promise<SessionInfo | null> {
  let st; try { st = statSync(path); } catch { return null; }
  let c = codexCache.get(path);
  const key = st.size + ":" + st.mtimeMs + ":" + cwd;
  if (c && c.key === key && c.info) { codexCache.delete(path); codexCache.set(path, c); return c.info; }
  const fresh = !c || st.size < c.off;
  if (fresh) c = { off: Math.max(0, st.size - maxBytes), objs: [], bytes: 0, key: "", info: null };
  c = c!;
  const start = c.off;
  const buf = new Uint8Array(await Bun.file(path).slice(c.off, st.size).arrayBuffer());
  // Nur vollständige Zeilen (bis zum letzten Zeilenumbruch), als Bytes gezählt: ein halbes Zeichen am Ende bleibt für später
  const end = buf.lastIndexOf(10);
  if (end >= 0) {
    let lines = new TextDecoder().decode(buf.subarray(0, end)).split("\n");
    if (fresh && start > 0) lines = lines.slice(1);   // Anfang mitten in einer Zeile
    for (const l of lines) {
      const sl = slimLine(l); if (sl === null) continue;
      const o = parseLine(sl); if (o) { c.objs.push({ o, n: sl.length }); c.bytes += sl.length; }
    }
    c.off += end + 1;
    while (c.bytes > maxBytes && c.objs.length) c.bytes -= c.objs.shift()!.n;
  }
  try { c.info = parseCodexLines(c.objs.map(x => x.o), cwd); } catch { c.info = null; }
  c.key = key;
  codexCache.delete(path); codexCache.set(path, c);
  while (codexCache.size > CODEX_FILES) codexCache.delete(codexCache.keys().next().value!);
  return c.info;
}
export async function readCodex(sessionId: string, cwd = ""): Promise<SessionInfo | null> {
  const p = codexPath(sessionId); if (!p) return null;
  try { return await readCodexFile(p, cwd); } catch { return null; }
}
export function codexMtime(sessionId: string): number {
  const p = codexPath(sessionId); if (!p) return 0;
  try { return statSync(p).mtimeMs; } catch { return 0; }
}

// ---------- opencode ----------
export const opencodeDb = () => join(process.env.XDG_DATA_HOME || join(homedir(), ".local", "share"), "opencode", "opencode.db");
let ocDb: Database | null = null, ocPath = "";
function db(path = opencodeDb()): Database | null {
  if (ocDb && ocPath === path) return ocDb;
  try { statSync(path); } catch { return null; }
  try { ocDb = new Database(path, { readonly: true }); ocPath = path; return ocDb; } catch { return null; }
}
const J = (s: string) => { try { return JSON.parse(s); } catch { return {}; } };
const TOOL_NAME: Record<string, string> = { bash: "Bash", read: "Read", edit: "Edit", write: "Write", patch: "Edit", multiedit: "Edit", glob: "Glob", grep: "Grep", list: "List", webfetch: "WebFetch", websearch: "WebSearch", todowrite: "TodoWrite", task: "Task" };

export function opencodeMtime(sessionId: string, path?: string): number {
  const d = db(path); if (!d) return 0;
  try {
    const r = d.query("select max(t) t from (select max(time_updated) t from part where session_id = ?1 union all select max(time_updated) from message where session_id = ?1 union all select max(time_updated) from todo where session_id = ?1)").get(sessionId) as any;
    return Number(r?.t) || 0;
  } catch { return 0; }
}

export function readOpencode(sessionId: string, cwd = "", path?: string): SessionInfo | null {
  const d = db(path); if (!d) return null;
  try {
    const s = d.query("select id, directory from session where id = ?").get(sessionId) as any;
    if (!s) return null;
    const dir = cwd || s.directory || "";
    const info = blank();
    const feed: FeedItem[] = [];
    const msgs = d.query("select id, data, time_created from message where session_id = ? order by time_created, id").all(sessionId) as any[];
    const parts = d.query("select message_id, data from part where session_id = ? order by message_id, id").all(sessionId) as any[];
    const byMsg = new Map<string, any[]>();
    for (const p of parts) { const a = byMsg.get(p.message_id) || []; a.push(J(p.data)); byMsg.set(p.message_id, a); }
    for (const m of msgs) {
      const md = J(m.data);
      const mAt = Number(md.time?.created || m.time_created) || 0;
      info.last = Math.max(info.last, Number(md.time?.completed || md.time?.created || m.time_created) || 0);
      // Wie im Modellkatalog (models.ts) und bei "opencode -m": anbieter/modell
      if (md.role === "assistant" && md.modelID) info.model = md.providerID ? md.providerID + "/" + md.modelID : md.modelID;
      for (const p of byMsg.get(m.id) || []) {
        if (p.type === "text" && !p.synthetic && !p.ignored) {
          if (md.role === "user") { const t = String(p.text || "").trim(); if (t) feed.push({ t: "user", v: t, ...stamp(mAt) }); }
          else { const sa = splitAnswers(String(p.text || "")); if (sa.v.trim() || sa.opts) feed.push({ t: "text", ...sa, ...stamp(mAt) }); }
        } else if (p.type === "step-finish" && p.tokens) {
          info.ctx = (Number(p.tokens.input) || 0) + (Number(p.tokens.cache?.read) || 0);
        } else if (p.type === "tool") {
          const st = p.state || {}, inp = st.input || {};
          const fp = inp.filePath || inp.path || "";
          const rel = fp && dir && fp.startsWith(dir + "/") ? fp.slice(dir.length + 1) : fp;
          const k = TOOL_NAME[p.tool] || p.tool;
          if (p.tool === "todowrite" && Array.isArray(inp.todos)) info.plan = planOf(inp.todos.map((t: any) => ({ text: t.content, status: t.status })));
          const a = p.tool === "bash" ? oneLine(inp.command) : rel ? oneLine(rel) : oneLine(st.title || inp.pattern || inp.url || inp.query || inp.description || "");
          feed.push({ t: "tool", k, a, s: st.status === "error" ? "err" : st.status === "completed" ? "ok" : "run" });
          if (st.status === "completed" && typeof st.metadata?.diff === "string") {
            const di = diffItem(fp || rel, st.metadata.diff);
            if (di) { feed.push(di); info.changes.push(di); }
          }
          if (st.status === "running" || st.status === "pending") info.openTool = k;
        }
      }
    }
    try {
      const todos = d.query("select content, status from todo where session_id = ? order by position").all(sessionId) as any[];
      if (todos.length) info.plan = planOf(todos.map(t => ({ text: t.content, status: t.status })));
    } catch {}
    info.feed = feed.slice(-MAX_FEED);
    return info;
  } catch { return null; }
}

// ---------- gemeinsam ----------
export async function readAgentLog(kind: string, sessionId: string, cwd: string): Promise<SessionInfo | null> {
  if (kind === "codex") return readCodex(sessionId, cwd);
  if (kind === "opencode") return readOpencode(sessionId, cwd);
  return null;
}
export function agentLogMtime(kind: string, sessionId: string): number {
  if (kind === "codex") return codexMtime(sessionId);
  if (kind === "opencode") return opencodeMtime(sessionId);
  return 0;
}

// ---------- Suche ----------
// Gleiches Ergebnisformat wie search.ts (Claude), mit kind. Treffer nur in deinen Nachrichten und den Antworten.
const SEARCH_FILES = 60, SEARCH_HITS = 3;

function hitsOf(info: SessionInfo, q: string, at: number): SessionHits["hits"] {
  const out: SessionHits["hits"] = [];
  for (let k = info.feed.length - 1; k >= 0 && out.length < SEARCH_HITS; k--) {
    const f: any = info.feed[k];
    if (f.t !== "user" && f.t !== "text") continue;
    const sn = snippet(String(f.v || ""), q);
    if (sn) out.push({ role: f.t === "user" ? "du" : "claude", at, snippet: sn });
  }
  return out;
}

// Codex: rg -l findet die Dateien, die neuesten werden ganz gelesen
export async function searchCodex(q: string, home = codexHome(), rg = "rg"): Promise<SessionHits[]> {
  const root = join(home, "sessions");
  try { statSync(root); } catch { return []; }
  const r = await runCmd([rg, "-i", "-F", "-l", "-g", "rollout-*.jsonl", "--", q, root], { timeoutMs: 20_000 });
  const files = r.out.split("\n").filter(Boolean);
  const newest = files.map(f => { try { return { f, t: statSync(f).mtimeMs }; } catch { return null; } }).filter((x): x is { f: string; t: number } => !!x)
    .sort((a, b) => b.t - a.t).slice(0, SEARCH_FILES);
  const out: SessionHits[] = [];
  for (const { f, t } of newest) {
    const sid = f.match(/rollout-.*?-([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\.jsonl$/)?.[1];
    if (!sid) continue;
    let text = ""; try { text = await Bun.file(f).text(); } catch { continue; }
    const cwd = text.slice(0, 20000).match(/"type":"session_meta".*?"cwd":"((?:[^"\\]|\\.)*)"/)?.[1] || "";
    const info = parseCodex(text, cwd);
    const hits = hitsOf(info, q, info.last || t);
    if (hits.length && cwd) out.push({ sessionId: sid, kind: "codex", cwd, project: cwd.split("/").filter(Boolean).pop() || "?", last: info.last || t, hits });
  }
  return out;
}

// opencode: Textteile per LIKE (ohne Groß/Klein bei ASCII), je Sitzung die neuesten Treffer
export function searchOpencode(q: string, path?: string): SessionHits[] {
  const d = db(path); if (!d) return [];
  try {
    const like = "%" + q.replace(/[\\%_]/g, c => "\\" + c) + "%";
    const rows = d.query(`select p.session_id sid, p.data pdata, m.data mdata, s.directory dir, p.time_created at from part p
      join message m on m.id = p.message_id join session s on s.id = p.session_id
      where p.data like ?1 escape '\\' order by p.time_created desc limit 400`).all(like) as any[];
    const by = new Map<string, SessionHits>();
    for (const r of rows) {
      const pd = J(r.pdata), md = J(r.mdata);
      if (pd.type !== "text" || pd.synthetic || pd.ignored) continue;
      const sn = snippet(String(pd.text || ""), q); if (!sn) continue;
      let s = by.get(r.sid);
      if (!s) { s = { sessionId: r.sid, kind: "opencode", cwd: r.dir || "", project: String(r.dir || "").split("/").filter(Boolean).pop() || "?", last: Number(r.at) || 0, hits: [] }; by.set(r.sid, s); }
      if (s.hits.length < SEARCH_HITS) s.hits.push({ role: md.role === "user" ? "du" : "claude", at: Number(r.at) || 0, snippet: sn });
    }
    return [...by.values()].filter(s => s.cwd);
  } catch { return []; }
}

// Gibt es die Sitzung (zum Fortsetzen aus der Suche)?
export function agentSessionExists(kind: string, sessionId: string, path?: string): boolean {
  if (kind === "codex") return !!codexPath(sessionId);
  if (kind === "opencode") { const d = db(path); try { return !!d?.query("select 1 from session where id = ?").get(sessionId); } catch { return false; } }
  return false;
}

// ---------- Codex-Sitzung ohne Hook ----------
// Neuere Codex-Versionen führen Sitzungen in einem gemeinsamen Hintergrunddienst (codex app-server daemon). Die Hooks laufen
// dort mit der Umgebung des Fensters, das den Dienst gestartet hat, und melden die Sitzung an das falsche Fenster.
// Ersatz: Codex-Prozess des Fensters über HERDR_PANE_ID in /proc finden, dann die neueste Verlaufsdatei im selben Ordner,
// die nach dem Start dieses Prozesses begonnen hat. Sitzungen anderer Fenster werden übersprungen.

export type ProcInfo = { pid: number; pane: string; start: number };
let bootMs = 0;
function procStart(pid: number): number {
  try {
    if (!bootMs) bootMs = Number(readFileSync("/proc/stat", "utf8").match(/^btime (\d+)/m)?.[1] || 0) * 1000;
    const st = readFileSync("/proc/" + pid + "/stat", "utf8");
    const f = st.slice(st.lastIndexOf(")") + 2).split(" ");
    return bootMs + Number(f[19]) * 10;   // starttime in Ticks (100 je Sekunde)
  } catch { return 0; }
}
// Codex-Oberflächen (nicht der Hintergrunddienst) mit ihrem Fenster
export function codexProcs(): ProcInfo[] {
  const out: ProcInfo[] = [];
  let pids: string[] = [];
  try { pids = readdirSync("/proc").filter(x => /^\d+$/.test(x)); } catch { return out; }
  for (const p of pids) {
    try {
      const cmd = readFileSync("/proc/" + p + "/cmdline", "utf8").split("\0");
      if (!cmd[0] || !/(^|\/)codex$/.test(cmd[0]) || cmd.includes("app-server")) continue;
      const pane = readFileSync("/proc/" + p + "/environ", "utf8").split("\0").find(e => e.startsWith("HERDR_PANE_ID="))?.slice(14);
      if (pane) out.push({ pid: Number(p), pane, start: procStart(Number(p)) });
    } catch {}
  }
  return out;
}
// Kopf einer Verlaufsdatei: Ordner und Beginn
// exec: Sitzung von "codex exec" (geplante Aufträge, Verbessern), läuft nie in einem Fenster
const heads = new Map<string, { cwd: string; at: number; exec: boolean }>();
function rolloutHead(f: string): { cwd: string; at: number; exec: boolean } | null {
  const h = heads.get(f); if (h) return h;
  try {
    const fd = openSync(f, "r"); const buf = Buffer.alloc(16384); const n = readSync(fd, buf, 0, buf.length, 0); closeSync(fd);
    const t = buf.toString("utf8", 0, n);
    const cwd = t.match(/"cwd":"((?:[^"\\]|\\.)*)"/)?.[1];
    const at = Date.parse(t.match(/"timestamp":"([^"]+)"/)?.[1] || "");
    if (!cwd || !at) return null;
    const exec = /"originator":"codex_exec"|"source":"exec"/.test(t.split("\n")[0]);
    const r = { cwd: JSON.parse('"' + cwd + '"'), at, exec }; heads.set(f, r); return r;
  } catch { return null; }
}
// Codex benennt jede Unterhaltung (session_index.jsonl) und setzt den Namen als Fenstertitel ("Name | Ordner").
// Passt der Titel des Fensters zu genau einem Namen, ist die Zuordnung eindeutig; sonst die neueste Sitzung.
let names: { mtime: number; map: Map<string, string> } | null = null;
export function codexThreadNames(home = codexHome()): Map<string, string> {
  const f = join(home, "session_index.jsonl");
  let mtime = 0; try { mtime = statSync(f).mtimeMs; } catch { return new Map(); }
  if (names && names.mtime === mtime) return names.map;
  const map = new Map<string, string>();
  try { for (const l of readFileSync(f, "utf8").split("\n")) { try { const o = JSON.parse(l); if (o.id && o.thread_name) map.set(o.id, String(o.thread_name)); } catch {} } } catch {}
  names = { mtime, map };
  return map;
}
export function guessCodexSession(procStart: number, cwd: string, taken: Set<string>, home = codexHome(), now = Date.now(), title = ""): string | null {
  if (!procStart || !cwd) return null;
  const root = join(home, "sessions");
  let best: { sid: string; at: number } | null = null;
  const cands: string[] = [];
  // Tagesordner vom Prozessstart bis heute (UTC und Ortszeit können sich um einen Tag unterscheiden)
  for (let d = procStart - 86400_000; d <= now + 86400_000; d += 86400_000) {
    const x = new Date(d), dir = join(root, String(x.getFullYear()), String(x.getMonth() + 1).padStart(2, "0"), String(x.getDate()).padStart(2, "0"));
    let files: string[] = []; try { files = readdirSync(dir); } catch { continue; }
    for (const f of files) {
      const sid = f.match(/^rollout-.*-([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\.jsonl$/)?.[1];
      if (!sid || taken.has(sid)) continue;
      const h = rolloutHead(join(dir, f));
      if (!h || h.exec || h.cwd !== cwd || h.at < procStart - 5000) continue;
      cands.push(sid);
      if (!best || h.at > best.at) best = { sid, at: h.at };
    }
  }
  const name = title.split(" | ")[0].trim();
  if (name && cands.length > 1) {
    const nm = codexThreadNames(home);
    const hit = cands.filter(c => nm.get(c) === name);
    if (hit.length === 1) return hit[0];
  }
  return best?.sid ?? null;
}
// Von herdr gemeldete Sitzung prüfen: Der gemeinsame Codex-Hintergrunddienst meldet neue Sitzungen an das Fenster, das ihn
// gestartet hat, auch Sitzungen geplanter Aufträge (codex exec) und solche aus anderen Ordnern. Die gehören nicht zum Fenster.
// Noch unbekannte Sitzungen (Datei fehlt) bleiben stehen.
// cwd: Ordner des Fensters; mehrere, wenn das Fenster einen festen Ordner und einen des Vordergrundprozesses kennt.
export function codexSessionFits(sid: string, cwd: string | (string | undefined)[], home = codexHome()): boolean {
  const p = codexPath(sid, home); if (!p) return true;
  const h = rolloutHead(p); if (!h) return true;
  const dirs = (Array.isArray(cwd) ? cwd : [cwd]).filter(Boolean);
  return !h.exec && (!dirs.length || dirs.includes(h.cwd));
}
// Für den Poller: höchstens alle 5 s je Fenster nachsehen
const guessAt = new Map<string, { at: number; sid: string | null }>();
export function codexSessionFallback(a: { id: string; kind: string; cwd: string; title?: string }, all: { id: string; sessionId: string | null }[], now = Date.now()): string | null {
  if (a.kind !== "codex") return null;
  const c = guessAt.get(a.id);
  if (c && now - c.at < 5000) return c.sid;
  const p = codexProcs().find(x => x.pane === a.id);
  const taken = new Set(all.filter(x => x.id !== a.id && x.sessionId).map(x => x.sessionId!));
  const sid = p ? guessCodexSession(p.start, a.cwd, taken, codexHome(), now, a.title || "") : null;
  guessAt.set(a.id, { at: now, sid });
  return sid;
}

// ---------- Codex-Abo (5 Stunden, Woche) ----------
// Codex schreibt die Grenzen des ChatGPT-Abos in jede Verlaufsdatei (token_count.rate_limits). Die neueste Angabe zählt.
let cxUsage: { file: string; mtime: number; u: Usage | null } | null = null;
function newestRollout(home: string, now: number): string | null {
  let best: { f: string; t: number } | null = null;
  for (const d of [now, now - 86400_000, now - 2 * 86400_000]) {
    const x = new Date(d), dir = join(home, "sessions", String(x.getFullYear()), String(x.getMonth() + 1).padStart(2, "0"), String(x.getDate()).padStart(2, "0"));
    let files: string[] = []; try { files = readdirSync(dir); } catch { continue; }
    for (const f of files) {
      if (!f.endsWith(".jsonl")) continue;
      try { const t = statSync(join(dir, f)).mtimeMs; if (!best || t > best.t) best = { f: join(dir, f), t }; } catch {}
    }
    if (best) break;
  }
  return best?.f ?? null;
}
export function parseCodexLimits(text: string, nowSec = Date.now() / 1000): Usage | null {
  const lines = text.split("\n");
  for (let i = lines.length - 1; i >= 0; i--) {
    if (!lines[i].includes('"rate_limits"')) continue;
    let o: any; try { o = JSON.parse(lines[i]); } catch { continue; }
    const rl = o?.payload?.rate_limits || o?.payload?.info?.rate_limits;
    if (!rl) continue;
    const win = (w: any): Window => {
      if (!w || typeof w.used_percent !== "number") return null;
      const r = Number(w.resets_at) || 0;
      if (r && r <= nowSec) return { pct: 0, resetsAt: 0 };   // Fenster abgelaufen: wieder frei
      return { pct: Math.round(Math.max(0, Math.min(100, w.used_percent))), resetsAt: r * 1000 };
    };
    // Nach Fensterlänge zuordnen, nicht nach primary/secondary
    let five: Window = null, week: Window = null;
    for (const w of [rl.primary, rl.secondary]) {
      if (!w) continue;
      const m = Number(w.window_minutes) || 0;
      if (m > 0 && m <= 24 * 60) five = win(w); else if (m > 24 * 60) week = win(w);
    }
    if (!five && !week) return null;
    const at = Date.parse(o.timestamp || "") || 0;
    return { at, five: five && five.resetsAt ? five : null, week: week && week.resetsAt ? week : null };
  }
  return null;
}
export function codexUsage(home = codexHome(), now = Date.now()): Usage | null {
  const f = newestRollout(home, now);
  if (!f) return null;
  let mtime = 0; try { mtime = statSync(f).mtimeMs; } catch { return null; }
  if (cxUsage && cxUsage.file === f && cxUsage.mtime === mtime) return cxUsage.u;
  let u: Usage | null = null;
  try {
    const st = statSync(f), size = Math.min(st.size, 512 * 1024);
    const fd = openSync(f, "r"); const buf = Buffer.alloc(size); readSync(fd, buf, 0, size, st.size - size); closeSync(fd);
    u = parseCodexLimits(buf.toString("utf8"), now / 1000);
  } catch {}
  cxUsage = { file: f, mtime, u };
  return u;
}
