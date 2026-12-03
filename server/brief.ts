// Zusammenfassung über alle Agents: was seit einem Zeitpunkt passiert ist (Nachrichten, Schritte, Dateien, Commits, Kosten).
// Auf Wunsch fasst Haiku jeden Agent in zwei Sätzen zusammen, über "claude -p" mit dem Abo, ohne gespeicherte Sitzung.
import { langWord, langWordDat } from "./i18n.ts";
import { messageCost } from "./cost.ts";
import { splitAnswers } from "./transcript.ts";
import { SAFE as SAFE_GIT, type Exec } from "./git.ts";
import { lruSet } from "./bounded.ts";

export type Activity = { prompts: number; steps: number; files: string[]; lastText: string; firstAt: number; lastAt: number; cost: number; excerpt: string };
export type BriefSource = { pane: string | null; sessionId: string; cwd: string; project: string; title: string; status: string; sleeping: boolean; path: string };
export type BriefItem = Omit<BriefSource, "path"> & Activity & { commits: string[]; summary: string | null };

const EDIT = new Set(["Edit", "Write", "MultiEdit", "NotebookEdit"]);
const internal = (s: string) => /^\s*<(system-reminder|command-|local-command|task-notification|bash-)/.test(s);
const textOf = (c: any): string => typeof c === "string" ? c : Array.isArray(c) ? c.filter((x: any) => x?.type === "text").map((x: any) => x.text).join("\n") : "";
const MAX_EXCERPT = 6000;

// Nur Zeilen ab "since" zählen; Auszug für Haiku: deine Nachrichten und Claudes Antworttexte, gekürzt von vorne
export function activitySince(text: string, since: number): Activity {
  const a: Activity = { prompts: 0, steps: 0, files: [], lastText: "", firstAt: 0, lastAt: 0, cost: 0, excerpt: "" };
  const files = new Set<string>();
  const parts: string[] = [];
  for (const line of text.split("\n")) {
    if (!line.trim()) continue;
    let o: any;
    try { o = JSON.parse(line); } catch { continue; }
    if (!o || o.isSidechain || !o.timestamp) continue;
    const ts = Date.parse(o.timestamp);
    if (!(ts >= since)) continue;
    if (o.type === "user" && !o.isMeta && !o.isCompactSummary) {
      const c = o.message?.content;
      if (Array.isArray(c) && c.some((x: any) => x?.type === "tool_result")) continue;
      const t = textOf(c);
      if (!t.trim() || internal(t)) continue;
      a.prompts++; parts.push("Du: " + t.trim().slice(0, 800));
    } else if (o.type === "assistant" && o.message) {
      const m = o.message;
      const cost = messageCost(String(m.model || ""), m.usage);
      if (cost) a.cost += cost;
      for (const c of Array.isArray(m.content) ? m.content : []) {
        if (c?.type === "text" && typeof c.text === "string" && c.text.trim()) { a.lastText = splitAnswers(c.text).v.trim(); parts.push("Claude: " + a.lastText.slice(0, 1200)); }
        if (c?.type === "tool_use") { a.steps++; if (EDIT.has(c.name) && typeof c.input?.file_path === "string") files.add(c.input.file_path); }
      }
    } else continue;
    if (!a.firstAt) a.firstAt = ts;
    a.lastAt = Math.max(a.lastAt, ts);
  }
  a.files = [...files];
  let ex = parts.join("\n\n");
  if (ex.length > MAX_EXCERPT) ex = "…" + ex.slice(-MAX_EXCERPT);
  a.excerpt = ex;
  return a;
}

export async function commitsSince(exec: Exec, cwd: string, since: number): Promise<string[]> {
  const r = await exec(["git", "-C", cwd, ...SAFE_GIT, "log", "--since=@" + Math.floor(since / 1000), "--format=%s", "-20"], { timeoutMs: 5000 }).catch(() => null);
  return r && r.code === 0 ? r.out.split("\n").map(s => s.trim()).filter(Boolean) : [];
}

// Ab wann: letztes "Gelesen", aber höchstens drei Tage zurück; ohne "Gelesen" die letzten 12 Stunden
export const MAX_BACK = 72 * 3600_000;
export function briefSince(seenAt: number | null, now = Date.now()) {
  return Math.max(seenAt ?? now - 12 * 3600_000, now - MAX_BACK);
}

export function briefPrompt(it: { project: string; title: string; status: string; excerpt: string; commits: string[]; files: string[] }) {
  return "Hier ist ein Auszug aus der Arbeit eines KI-Coding-Agents im Projekt \"" + it.project + "\" (Thema: " + (it.title || "unbekannt") + ", Status jetzt: " + it.status + ").\n" +
    (it.commits.length ? "Commits: " + it.commits.slice(0, 8).join("; ") + "\n" : "") +
    (it.files.length ? "Geänderte Dateien: " + it.files.slice(0, 12).map(f => f.split("/").pop()).join(", ") + "\n" : "") +
    "\n<auszug>\n" + it.excerpt + "\n</auszug>\n\n" +
    "Fasse " + langWordDat() + " in höchstens zwei kurzen Sätzen zusammen, was erledigt wurde und ob etwas offen ist oder auf eine Antwort wartet. " +
    "Nur die Zusammenfassung, ohne Einleitung, ohne Aufzählung, ohne Markdown und ohne Gedankenstriche.";
}

// Je Sitzung und letztem Stand zwischengespeichert: dieselbe Arbeit wird nicht zweimal zusammengefasst
const cache = new Map<string, string>();
export const summaryKey = (sessionId: string, since: number, lastAt: number) => sessionId + ":" + since + ":" + lastAt;
export const cachedSummary = (k: string) => cache.get(k) ?? null;

export async function summarize(exec: Exec, it: BriefItem, since: number, ask?: (a: { system: string; user: string; claudeModel?: string; timeoutMs?: number }) => Promise<string>): Promise<string> {
  const k = summaryKey(it.sessionId, since, it.lastAt);
  const c = cache.get(k);
  if (c) return c;
  if (ask) {
    const s = (await ask({ system: "Du fasst Arbeitsstände knapp " + langWordDat() + " zusammen.", user: briefPrompt(it), claudeModel: "haiku", timeoutMs: 90_000 })).trim().replace(/\s*[\u2013\u2014]\s*/g, ", ");
    if (!s) throw new Error("Zusammenfassung ging nicht");
    lruSet(cache, k, s, 200);
    return s;
  }
  // "--": der Text ist immer Prompt, nie eine Option, auch wenn er mit einem Strich beginnt
  const r = await exec(["claude", "-p", "--model", "haiku", "--no-session-persistence", "--tools", "", "--setting-sources", "", "--strict-mcp-config", "--", briefPrompt(it)],
    { cwd: "/tmp", timeoutMs: 60_000 });
  const s = r.out.trim().replace(/\s*[\u2013\u2014]\s*/g, ", ");
  if (r.code !== 0 || !s) throw new Error((r.err || r.out).trim().slice(0, 200) || "Zusammenfassung ging nicht");
  lruSet(cache, k, s, 200);
  return s;
}

// Mehrere gleichzeitig, aber nicht alle auf einmal
export async function mapLimit<T, R>(xs: T[], n: number, f: (x: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(xs.length);
  let i = 0;
  await Promise.all(Array.from({ length: Math.min(n, xs.length) }, async () => { while (i < xs.length) { const j = i++; out[j] = await f(xs[j]); } }));
  return out;
}
