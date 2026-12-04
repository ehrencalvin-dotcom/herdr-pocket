// Liest Claude-Code-Verläufe (JSONL) und baut daraus Feed, Plan, Kontext und Änderungen.
import { homedir } from "os";
import { join } from "path";
import { browserTool, describeBrowser } from "./browser.ts";
import { lruSet } from "./bounded.ts";

export type FeedItem =
  | { t: "user"; v: string; at?: number }
  | { t: "compact"; trigger: string; v: string }
  | { t: "text"; v: string; opts?: Answer[]; at?: number }
  | { t: "tool"; k: string; a: string; s: "ok" | "run" | "err" }
  | { t: "diff"; f: string; add: number; del: number; lines: string[]; more?: number }
  | { t: "bash"; cmd: string; at: number; out?: string; err?: string; more?: number };
export type Answer = { label: string; text: string };
// Zeit einer Nachricht für den Chat (ms seit 1970); ohne lesbare Zeit kein Feld
export const stamp = (ts: unknown): { at?: number } => { const at = typeof ts === "number" ? ts : Date.parse(String(ts || "")); return at > 0 ? { at } : {}; };
export type PlanStep = [string, "done" | "run" | "todo"];
export type SessionInfo = { last: number; pending: string[]; feed: FeedItem[]; plan: PlanStep[]; subs: number; ctx: number; model: string | null; effort: string | null; cfgAt: number; mode: string | null; changes: FeedItem[]; browserAt: number; openTool: string | null; dropped: { id: string; at: number; reason: string } | null };

const MAX_DIFF_LINES = 300;

// Bearbeitung als Unified-Diff wie bei git: "@@ -a,b +c,d @@" je Abschnitt, Kontextzeilen mit Leerzeichen.
// Neu angelegte Datei (Write) hat keinen Patch, dann der ganze Inhalt als hinzugefügt.
export function patchLines(r: any): string[] | null {
  const patch = r?.structuredPatch;
  if (Array.isArray(patch) && patch.length) {
    return patch.flatMap((h: any) => !h || !Array.isArray(h.lines) ? [] :
      ["@@ -" + h.oldStart + "," + h.oldLines + " +" + h.newStart + "," + h.newLines + " @@", ...h.lines.filter((l: any) => typeof l === "string")]);
  }
  if (r?.type === "create" && typeof r.content === "string") {
    const c = r.content.replace(/\n$/, "").split("\n");
    return ["@@ -0,0 +1," + c.length + " @@", ...c.map((l: string) => "+" + l)];
  }
  return Array.isArray(patch) ? [] : null;
}
const EDIT_TOOLS = new Set(["Edit", "Write", "MultiEdit", "NotebookEdit"]);
const PLAN_TOOLS = new Set(["TodoWrite", "TaskCreate", "TaskUpdate", "TaskList", "TaskGet"]);

export function transcriptPath(cwd: string, sessionId: string): string {
  return join(homedir(), ".claude/projects", cwd.replace(/[^A-Za-z0-9]/g, "-"), `${sessionId}.jsonl`);
}

function describe(name: string, input: any): string {
  const bt = browserTool(name);
  if (bt) return describeBrowser(bt, input);
  if (!input || typeof input !== "object") return "";
  const v = input.command ?? input.file_path ?? input.path ?? input.pattern ?? input.url ?? input.description ?? input.query
    ?? Object.values(input).find(x => typeof x === "string") ?? "";
  return String(v).replace(/\s+/g, " ").slice(0, 120);
}

function userText(content: any): string | null {
  if (typeof content === "string") return content;
  if (Array.isArray(content)) {
    const parts = content.filter((c: any) => c?.type === "text").map((c: any) => c.text);
    return parts.length ? parts.join("\n") : null;
  }
  return null;
}

// Zusammenfassung nach einer Komprimierung: Einleitung, interne Blöcke und Schlusshinweise weglassen
function compactText(s: string): string {
  return s.replace(/<system-reminder>[\s\S]*?<\/system-reminder>/g, "")
    .replace(/^This session is being continued[^\n]*\n?/, "")
    .replace(/\n*If you need specific details from before compaction[\s\S]*$/, "")
    .trim();
}
// Antwortknöpfe: Claude hängt an Rückfragen einen Block ```antworten [{"label","text"}, …]``` an (Vorgabe in der globalen
// CLAUDE.md). Gültige Blöcke verschwinden aus dem Text und werden zu opts; ungültige bleiben sichtbar stehen.
const ANSWERS_RE = /\n*```antworten[ \t]*\n([\s\S]*?)\n?```[ \t]*(?=\n|$)/g;
export function splitAnswers(text: string): { v: string; opts?: Answer[] } {
  let opts: Answer[] | undefined;
  const v = text.replace(ANSWERS_RE, (m, body) => {
    try {
      const j = JSON.parse(body);
      if (!Array.isArray(j) || !j.length) return m;
      const ok = j.filter((x: any) => x && typeof x.label === "string" && x.label.trim() && typeof x.text === "string" && x.text.trim())
        .slice(0, 6).map((x: any) => ({ label: x.label.trim().slice(0, 40), text: x.text.trim() }));
      if (!ok.length) return m;
      opts = ok;
      return "";
    } catch { return m; }
  }).trimEnd();
  return opts ? { v, opts } : { v };
}

// "!"-Befehle aus dem Terminal: <bash-input> und danach <bash-stdout>/<bash-stderr> (HTML-maskiert)
const MAX_BASH_LINES = 200;
const unesc = (s: string) => s.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, "&");
const tagText = (s: string, tag: string) => { const m = new RegExp("<" + tag + ">([\\s\\S]*?)</" + tag + ">").exec(s); return m ? unesc(m[1]).replace(/\s+$/, "") : ""; };
const isInternal = (s: string) => /^\s*<(system-reminder|command-|local-command|task-notification|bash-)/.test(s);

// "Fable 5.2" -> "claude-fable-5-2"; volle IDs bleiben
export const modelIdOf = (n: string): string => /^claude-/.test(n) ? n : "claude-" + n.trim().toLowerCase().replace(/[\s.]+/g, "-");

export function parseTranscript(text: string): SessionInfo {
  const feed: FeedItem[] = [];
  const toolIndex = new Map<string, number>();
  const editTool = new Map<string, string>();
  let plan: PlanStep[] = [];
  const tasks = new Map<string, { title: string; status: string }>();
  let ctx = 0, model: string | null = null, effort: string | null = null, mode: string | null = null;
  // Zeitpunkt der letzten Angabe zu Modell/Effort im Verlauf (Antwort oder /model, /effort)
  let cfgAt = 0;
  const openAgents = new Set<string>();
  let compactTrigger = "";
  let last = 0;
  // Letzter Schritt im Browser (Claude in Chrome), für "nutzt Browser"
  let browserAt = 0;
  // Warteschlange von Claude Code: eingereiht, aber noch nicht aufgenommen (null = ohne Text, z. B. interne Meldungen)
  const queue: (string | null)[] = [];
  // Zuletzt von einem Hook verworfene Nachricht (z. B. cache-tax), gilt bis zur nächsten echten Nachricht
  let dropped: SessionInfo["dropped"] = null;

  for (const line of text.split("\n")) {
    if (!line.trim()) continue;
    let o: any;
    try { o = JSON.parse(line); } catch { continue; }
    // Letzte echte Nachricht. Beim Fortsetzen nach einem Neustart schreibt Claude nur System- und Metazeilen, die zählen nicht.
    if (o && o.timestamp && (o.type === "assistant" || (o.type === "user" && !o.isMeta && !o.isCompactSummary && !isInternal(userText(o.message?.content) || "")))) {
      const ts = Date.parse(o.timestamp);
      if (ts > last) last = ts;
    }
    if (!o || typeof o !== "object") continue;

    if (o.type === "queue-operation") {
      const c = typeof o.content === "string" ? o.content : null;
      if (o.operation === "enqueue") queue.push(c);
      else if (o.operation === "dequeue") queue.shift();
      else if (o.operation === "remove") {
        // Entfernt wird mit Text, eingereiht wurde manchmal ohne: dann den ersten Eintrag ohne Text streichen
        let i = c === null ? 0 : queue.indexOf(c);
        if (i < 0) i = queue.indexOf(null);
        if (i >= 0) queue.splice(i, 1);
      }
      continue;
    }
    // Während Claude arbeitet, reiht Claude Code neue Nachrichten ein und reicht sie mitten in der Runde nach.
    // Sie stehen dann nicht als user-Zeile im Verlauf, sondern als Anhang. Nur die vom Menschen zeigen.
    const att = o.type === "attachment" && !o.isSidechain ? o.attachment : null;
    if (att && att.type === "queued_command" && att.commandMode === "prompt" && att.origin?.kind === "human") {
      const t = userText(att.prompt);
      if (t && t.trim() && !isInternal(t)) {
        dropped = null;
        feed.push({ t: "user", v: t, ...stamp(o.timestamp) });
        const ts = Date.parse(o.timestamp);
        if (ts > last) last = ts;
      }
      continue;
    }

    if (o.type === "system" && !o.isSidechain && o.promptSubmitEnding?.ending?.kind === "dropped_by_hook") {
      dropped = { id: String(o.uuid || o.timestamp), at: Date.parse(o.timestamp) || 0, reason: String(o.promptSubmitEnding.ending.reason || "") };
      continue;
    }
    if (o.type === "permission-mode") { mode = o.permissionMode ?? mode; continue; }
    if (o.type === "system" && o.subtype === "compact_boundary") { compactTrigger = String(o.compactMetadata?.trigger || ""); continue; }
    if (o.type === "user" && o.isCompactSummary) {
      const c = o.message?.content;
      const raw = typeof c === "string" ? c : Array.isArray(c) ? c.map((x: any) => (x && x.type === "text" ? x.text : "")).join("\n") : "";
      feed.push({ t: "compact", trigger: compactTrigger, v: compactText(raw) });
      compactTrigger = "";
      continue;
    }

    // /model und /effort im Terminal: gilt sofort, nicht erst ab der nächsten Antwort
    if (o.type === "user" && !o.isSidechain && typeof o.message?.content === "string" && o.message.content.startsWith("<local-command-stdout>")) {
      const mm = /Set model to `([^`]+)`/.exec(o.message.content), em = /Set effort level to (\w+)/.exec(o.message.content);
      if (mm) { model = modelIdOf(mm[1]); cfgAt = Date.parse(o.timestamp) || cfgAt; }
      if (em) { effort = em[1]; cfgAt = Date.parse(o.timestamp) || cfgAt; }
    }
    if (o.type === "assistant" && o.message && typeof o.message === "object") {
      if (o.isSidechain) continue;
      model = o.message.model ?? model;
      effort = o.effort ?? effort;
      if (o.message.model) cfgAt = Date.parse(o.timestamp) || cfgAt;
      const u = o.message.usage;
      if (u && typeof u === "object") {
        const used = (u.input_tokens || 0) + (u.cache_read_input_tokens || 0) + (u.cache_creation_input_tokens || 0);
        const win = used > 200000 ? 1000000 : 200000;
        ctx = Math.min(100, Math.round((used / win) * 100));
      }
      const content = Array.isArray(o.message.content) ? o.message.content : [];
      for (const c of content) {
        if (!c || typeof c !== "object") continue;
        if (c.type === "text" && typeof c.text === "string" && c.text.trim()) { const sa = splitAnswers(c.text); if (sa.v.trim() || sa.opts) feed.push({ t: "text", ...sa, ...stamp(o.timestamp) }); }
        if (c?.type !== "tool_use") continue;
        if (c.name === "TodoWrite" && Array.isArray(c.input?.todos)) {
          plan = c.input.todos.filter((x: any) => x && typeof x === "object").map((x: any) => [String(x.content ?? x.activeForm ?? ""), x.status === "completed" ? "done" : x.status === "in_progress" ? "run" : "todo"]);
        }
        if (c.name === "TaskCreate") tasks.set(c.id, { title: c.input?.subject ?? c.input?.title ?? c.input?.description ?? "", status: "pending" });
        if (c.name === "TaskUpdate" && c.input?.taskId) {
          for (const [k, t] of tasks) if (k === c.input.taskId || t.title === c.input.taskId) t.status = c.input.status ?? t.status;
        }
        if (c.name === "Agent" || c.name === "Task") openAgents.add(c.id);
        if (typeof c.name === "string" && browserTool(c.name)) { const ts = Date.parse(o.timestamp); if (ts > browserAt) browserAt = ts; }
        if (PLAN_TOOLS.has(c.name)) continue;
        toolIndex.set(c.id, feed.length);
        if (EDIT_TOOLS.has(c.name)) editTool.set(c.id, c.name);
        feed.push({ t: "tool", k: c.name, a: describe(c.name, c.input), s: "run" });
      }
      continue;
    }

    if (o.type === "user" && o.message && typeof o.message === "object") {
      if (o.isSidechain) continue;
      const content = o.message.content;
      if (Array.isArray(content) && content.some((c: any) => c?.type === "tool_result")) {
        for (const c of content) {
          if (!c || c.type !== "tool_result") continue;
          openAgents.delete(c.tool_use_id);
          const i = toolIndex.get(c.tool_use_id);
          if (i === undefined) continue;
          const item = feed[i] as any;
          item.s = c.is_error ? "err" : "ok";
          const r = o.toolUseResult;
          if (editTool.has(c.tool_use_id) && r && typeof r === "object" && !c.is_error) {
            const lines = patchLines(r);
            if (!lines) continue;
            const diff: FeedItem = {
              t: "diff", f: r.filePath || item.a,
              add: lines.filter(l => l.startsWith("+")).length,
              del: lines.filter(l => l.startsWith("-")).length,
              lines: lines.slice(0, MAX_DIFF_LINES),
              ...(lines.length > MAX_DIFF_LINES ? { more: lines.length - MAX_DIFF_LINES } : {}),
            };
            feed.splice(i + 1, 0, diff);
            for (const [k, v] of toolIndex) if (v > i) toolIndex.set(k, v + 1);
          }
        }
        continue;
      }
      if (o.isMeta) {
        // Claude Code bettet ein eingefügtes Bild als "[Image #N]" ein und nennt den Pfad in einer Meta-Zeile danach
        const srcs = [...(userText(content) || "").matchAll(/\[Image: source: ([^\]\n]+)\]/g)].map(m => m[1].trim());
        const last = feed[feed.length - 1];
        if (srcs.length && last && last.t === "user") last.v = last.v.replace(/\[Image #\d+\]/g, m => srcs.shift() ?? m);
        continue;
      }
      const t = userText(content);
      if (t && /^\s*<bash-input>/.test(t)) {
        feed.push({ t: "bash", cmd: tagText(t, "bash-input").trim(), at: Date.parse(o.timestamp) || 0 });
        dropped = null;
        continue;
      }
      if (t && /^\s*<bash-(stdout|stderr)>/.test(t)) {
        const b = [...feed].reverse().find(x => x.t === "bash") as Extract<FeedItem, { t: "bash" }> | undefined;
        if (b && b.out === undefined) {
          const lines = tagText(t, "bash-stdout").split("\n");
          b.out = lines.slice(-MAX_BASH_LINES).join("\n");
          if (lines.length > MAX_BASH_LINES) b.more = lines.length - MAX_BASH_LINES;
          const err = tagText(t, "bash-stderr");
          if (err) b.err = err.split("\n").slice(-MAX_BASH_LINES).join("\n");
        }
        continue;
      }
      if (t && t.trim() && !isInternal(t)) { feed.push({ t: "user", v: t, ...stamp(o.timestamp) }); dropped = null; }
    }
  }

  if (!plan.length && tasks.size) {
    plan = [...tasks.values()].map(t => [t.title, t.status === "completed" ? "done" : t.status === "in_progress" ? "run" : "todo"]);
  }
  const pending = queue.filter((c): c is string => !!c && !!c.trim() && !isInternal(c));
  // Letztes Werkzeug noch ohne Ergebnis (z. B. eine offene Frage): herdr erkennt hochgescrollte Fragen nicht als "wartet"
  const lastTool = [...feed].reverse().find(x => x.t === "tool") as Extract<FeedItem, { t: "tool" }> | undefined;
  const openTool = lastTool && lastTool.s === "run" ? lastTool.k : null;
  return { last, pending, feed, plan, subs: openAgents.size, ctx, model, effort, cfgAt, mode, changes: feed.filter(x => x.t === "diff"), browserAt, openTool, dropped };
}

// Große Verläufe nur ab dem Ende lesen (ab einer Zeilengrenze), damit der Server nicht blockiert
export const MAX_READ = 8 * 1024 * 1024;
export async function readTail(path: string, maxBytes = MAX_READ): Promise<string> {
  const f = Bun.file(path);
  const size = f.size;
  if (size <= maxBytes) return await f.text();
  const t = await f.slice(size - maxBytes, size).text();
  const nl = t.indexOf("\n");
  return nl >= 0 ? t.slice(nl + 1) : "";
}

// Bilder (Screenshots, Videobilder) stehen als base64 im Verlauf, dazu Kopien ganzer API-Anfragen ("api-request-blob").
// Das sind schnell Dutzende MB, die den eigentlichen Chat aus dem gelesenen Ende verdrängen. Für den Feed braucht es beides nicht.
const BLOB_LINE = /^\{"type":"api-request-blob"/;
const BASE64 = /"(data|base64)":"[A-Za-z0-9+/=]{1000,}"/g;
export function slimLine(l: string): string | null {
  if (!l.trim() || BLOB_LINE.test(l)) return null;
  return l.length > 2000 ? l.replace(BASE64, '"$1":""') : l;
}

// Verlauf verschlankt lesen. JSONL wird nur angehängt: deshalb je Datei merken, bis wohin gelesen ist, und nur Neues nachlesen.
// Je Verlauf bis zu 8 MB Text: nur die zuletzt gelesenen Dateien behalten
const slimCache = new Map<string, { off: number; text: string }>();
const SLIM_FILES = 16;
export const slimCacheSize = () => slimCache.size;
const CHUNK = 8 * 1024 * 1024;
export async function readSlim(path: string, maxBytes = MAX_READ): Promise<string> {
  const f = Bun.file(path);
  const size = f.size;
  let c = slimCache.get(path);
  if (!c || size < c.off) c = { off: 0, text: "" };
  let off = c.off;
  const parts: string[] = [c.text];
  // Als Bytes bis zum letzten Zeilenumbruch: vollständige Zeilen sind immer ganzes UTF-8, der Rest (auch ein halbes
  // Zeichen am Dateiende) bleibt als Bytes liegen und wird beim nächsten Mal von seinem Anfang an gelesen
  let carry: Uint8Array = new Uint8Array(0);
  const dec = new TextDecoder();
  while (off < size) {
    const end = Math.min(size, off + CHUNK);
    const got = new Uint8Array(await f.slice(off, end).arrayBuffer());
    off = end;
    const b = carry.length ? Buffer.concat([carry, got]) : got;
    const nl = b.lastIndexOf(10);
    if (nl < 0) { carry = b; continue; }
    carry = b.slice(nl + 1);
    for (const l of dec.decode(b.subarray(0, nl)).split("\n")) { const s = slimLine(l); if (s !== null) parts.push(s + "\n"); }
  }
  let text = parts.join("");
  if (text.length > maxBytes) {
    const cut = text.slice(text.length - maxBytes);
    const nl = cut.indexOf("\n");
    text = nl >= 0 ? cut.slice(nl + 1) : "";
  }
  // Unvollständige letzte Zeile beim nächsten Mal neu lesen
  lruSet(slimCache, path, { off: size - carry.length, text }, SLIM_FILES);
  return text;
}

export async function readSession(cwd: string, sessionId: string): Promise<SessionInfo | null> {
  const p = transcriptPath(cwd, sessionId);
  if (!(await Bun.file(p).exists())) return null;
  try { return parseTranscript(await readSlim(p)); } catch { return null; }
}
