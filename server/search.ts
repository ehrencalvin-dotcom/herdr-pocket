// Volltextsuche über alle Claude-Verläufe (~/.claude/projects/<ordner>/<sitzung>.jsonl), auch beendete und schlafende.
// ripgrep findet die Zeilen, gezählt wird nur, was du geschrieben hast und was Claude geantwortet hat.
import { basename } from "path";
import { spawnGroup, armTimeout, killGroup } from "./proc.ts";

export type Hit = { role: "du" | "claude"; at: number; snippet: string };
export type SessionHits = { sessionId: string; kind?: string; cwd: string; project: string; last: number; hits: Hit[] };

const MAX_BYTES = 40 * 1024 * 1024;   // so viel rg-Ausgabe höchstens lesen
const MAX_HITS = 3, MAX_SESSIONS = 40, CTX = 90;
const internal = (s: string) => /^\s*<(system-reminder|command-|local-command|task-notification|bash-)/.test(s);

export function snippet(text: string, q: string): string | null {
  const flat = text.replace(/\s+/g, " ").trim();
  const i = flat.toLowerCase().indexOf(q.toLowerCase());
  if (i < 0) return null;
  const a = Math.max(0, i - CTX), b = Math.min(flat.length, i + q.length + CTX);
  return (a > 0 ? "…" : "") + flat.slice(a, b) + (b < flat.length ? "…" : "");
}

// Eine Verlaufszeile: Text deiner Nachricht oder Claudes Antwort, sonst null (Werkzeuge, Meta, Subagents ...)
export function lineText(o: any): { role: Hit["role"]; text: string } | null {
  if (!o || typeof o !== "object" || o.isSidechain || o.isMeta || o.isCompactSummary) return null;
  const c = o.message?.content;
  if (o.type === "user") {
    if (Array.isArray(c) && c.some((x: any) => x?.type === "tool_result")) return null;
    const t = typeof c === "string" ? c : Array.isArray(c) ? c.filter((x: any) => x?.type === "text").map((x: any) => x.text).join("\n") : "";
    return t.trim() && !internal(t) ? { role: "du", text: t } : null;
  }
  if (o.type === "assistant" && Array.isArray(c)) {
    const t = c.filter((x: any) => x?.type === "text" && typeof x.text === "string").map((x: any) => x.text).join("\n");
    return t.trim() ? { role: "claude", text: t } : null;
  }
  return null;
}

// rg-Ausgabe "pfad:zeile" je Treffer auswerten, nach Sitzung gruppieren, neueste zuerst
export function collect(lines: Iterable<string>, q: string): SessionHits[] {
  const by = new Map<string, SessionHits>();
  for (const l of lines) {
    if (l.endsWith("[Omitted long line with ") || / \[Omitted long line/.test(l.slice(-80))) continue;
    const k = l.indexOf(".jsonl:");
    if (k < 0) continue;
    const path = l.slice(0, k + 6);
    let o: any;
    try { o = JSON.parse(l.slice(k + 7)); } catch { continue; }
    const lt = lineText(o);
    const sn = lt && snippet(lt.text, q);
    if (!lt || !sn) continue;
    const sid = basename(path, ".jsonl");
    let s = by.get(sid);
    if (!s) { s = { sessionId: sid, cwd: String(o.cwd || ""), project: basename(String(o.cwd || "")) || "?", last: 0, hits: [] }; by.set(sid, s); }
    if (!s.cwd && o.cwd) { s.cwd = o.cwd; s.project = basename(o.cwd); }
    const at = Date.parse(o.timestamp) || 0;
    s.last = Math.max(s.last, at);
    s.hits.push({ role: lt.role, at, snippet: sn });
  }
  const out = [...by.values()];
  for (const s of out) s.hits = s.hits.sort((a, b) => b.at - a.at).slice(0, MAX_HITS);
  return out.filter(s => s.cwd).sort((a, b) => b.last - a.last).slice(0, MAX_SESSIONS);
}

export class SearchError extends Error { constructor(public status: number, msg: string) { super(msg); } }

export async function searchTranscripts(root: string, q: string, rg = "rg"): Promise<{ sessions: SessionHits[]; truncated: boolean }> {
  q = q.trim();
  if (q.length < 3) throw new SearchError(400, "Mindestens 3 Zeichen");
  if (q.length > 200) throw new SearchError(400, "Suchtext zu lang");
  // Nur Sitzungsdateien direkt im Projektordner, keine Subagents; -F: Text wörtlich, keine Regex
  let p: ReturnType<typeof spawnGroup>;
  try { p = spawnGroup([rg, "-i", "-F", "--no-heading", "--with-filename", "--no-line-number", "--max-depth", "2", "-g", "*.jsonl", "-m", "200", "--max-columns", "30000", "--", q, root], { stderr: "ignore" }); }
  catch { throw new SearchError(503, "Suche braucht ripgrep (rg), das ist nicht installiert"); }
  const disarm = armTimeout(p, 20_000);
  const lines: string[] = [];
  let truncated = false, bytes = 0, rest = "";
  const dec = new TextDecoder();
  try {
    for await (const chunk of p.stdout as any as AsyncIterable<Uint8Array>) {
      bytes += chunk.length;
      const t = rest + dec.decode(chunk, { stream: true });
      const parts = t.split("\n");
      rest = parts.pop() || "";
      lines.push(...parts);
      if (bytes > MAX_BYTES) { truncated = true; killGroup(p); break; }
    }
    if (rest && !truncated) lines.push(rest);
  } finally { disarm(); }
  const code = await p.exited;
  // 1 heißt bei rg: nichts gefunden
  if (!truncated && code > 1 && !lines.length) throw new SearchError(500, "Suche ging nicht (rg " + code + ")");
  return { sessions: collect(lines, q), truncated };
}
