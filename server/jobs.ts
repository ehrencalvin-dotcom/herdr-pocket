// Geplante Aufträge: zu festen Zeiten (Cron, Ortszeit) läuft "claude -p" unbeaufsichtigt im gewählten Ordner,
// mit Modell und Effort nach Wahl. Das Ergebnis geht auf Wunsch per Telegram raus; eine Mail verschickt der Auftrag
// selbst über das Gmail-Tool. Je Auftrag bleiben die letzten Läufe mit Ausgabe, Dauer und Kosten erhalten.
import { existsSync, mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from "fs";
import { join } from "path";

export class JobError extends Error { constructor(public status: number, msg: string) { super(msg); } }

// ---------- Cron ----------
const RANGES: [number, number][] = [[0, 59], [0, 23], [1, 31], [1, 12], [0, 7]];
export type Cron = { sets: Set<number>[]; domAny: boolean; dowAny: boolean };

export function parseCron(expr: string): Cron {
  const f = String(expr || "").trim().split(/\s+/);
  if (f.length !== 5) throw new JobError(400, "Zeitplan braucht fünf Felder (Minute Stunde Tag Monat Wochentag)");
  const sets = f.map((field, i) => {
    const [lo, hi] = RANGES[i], s = new Set<number>();
    for (const part of field.split(",")) {
      const m = /^(\*|\d+)(?:-(\d+))?(?:\/(\d+))?$/.exec(part);
      if (!m) throw new JobError(400, "Zeitplan: „" + part + "“ verstehe ich nicht");
      let a = m[1] === "*" ? lo : +m[1], b = m[1] === "*" ? hi : m[2] !== undefined ? +m[2] : m[3] ? hi : a;
      const step = m[3] ? +m[3] : 1;
      if (a < lo || b > hi || a > b || step < 1) throw new JobError(400, "Zeitplan: „" + part + "“ liegt außerhalb von " + lo + " bis " + hi);
      for (let v = a; v <= b; v += step) s.add(i === 4 && v === 7 ? 0 : v);
    }
    return s;
  });
  return { sets, domAny: f[2] === "*", dowAny: f[4] === "*" };
}

export function cronMatches(c: Cron, d: Date): boolean {
  const [mi, h, dom, mon, dow] = c.sets;
  if (!mi.has(d.getMinutes()) || !h.has(d.getHours()) || !mon.has(d.getMonth() + 1)) return false;
  const a = dom.has(d.getDate()), b = dow.has(d.getDay());
  // Wie bei cron: sind Tag und Wochentag beide eingeschränkt, reicht einer von beiden
  return c.domAny && c.dowAny ? true : c.domAny ? b : c.dowAny ? a : a || b;
}

export function nextRun(expr: string, from: number): number | null {
  const c = parseCron(expr);
  const d = new Date(from); d.setSeconds(0, 0); d.setMinutes(d.getMinutes() + 1);
  for (let i = 0; i < 366 * 24 * 60; i++) {
    if (cronMatches(c, d)) return d.getTime();
    d.setMinutes(d.getMinutes() + 1);
  }
  return null;
}

// Lesbar für die Liste: die Vorgaben der Oberfläche, sonst der Ausdruck selbst
const DAYS = ["So", "Mo", "Di", "Mi", "Do", "Fr", "Sa"];
export function describeCron(expr: string): string {
  const f = expr.trim().split(/\s+/);
  if (f.length !== 5) return expr;
  const [mi, h, dom, mon, dow] = f;
  const pad = (x: string) => x.padStart(2, "0");
  if (/^\d+$/.test(mi) && h === "*" && dom === "*" && mon === "*" && dow === "*") return "stündlich zur Minute " + mi;
  if (!/^\d+$/.test(mi) || !/^\d+$/.test(h) || mon !== "*") return expr;
  const t = pad(h) + ":" + pad(mi);
  if (dom === "*" && dow === "*") return "täglich " + t;
  if (dom === "*" && dow === "1-5") return "werktags " + t;
  if (dom === "*" && /^[0-7](,[0-7])*$/.test(dow)) return dow.split(",").map(x => DAYS[+x % 7]).join(", ") + " " + t;
  if (/^\d+$/.test(dom) && dow === "*") return "monatlich am " + dom + ". um " + t;
  return expr;
}

// ---------- Aufträge ----------
export const JOB_MODELS = ["haiku", "sonnet", "opus", "fable"];
export const JOB_EFFORTS = ["low", "medium", "high", "xhigh", "max"];

export type Job = {
  id: string; name: string; cwd: string; prompt: string; cron: string; model: string; effort: string;
  telegram: boolean; email: string; enabled: boolean; created: number;
};
export type Run = { at: number; ms: number; ok: boolean; text: string; cost: number; manual: boolean; delivered: string[]; error?: string };

export function validateJob(b: any, prev?: Job): Job {
  const name = String(b.name ?? prev?.name ?? "").trim().slice(0, 80);
  const prompt = String(b.prompt ?? prev?.prompt ?? "").trim();
  const cwd = String(b.cwd ?? prev?.cwd ?? "").trim();
  const cron = String(b.cron ?? prev?.cron ?? "").trim();
  const model = String(b.model ?? prev?.model ?? "sonnet");
  const effort = String(b.effort ?? prev?.effort ?? "medium");
  const email = String(b.email ?? prev?.email ?? "").trim();
  if (!name) throw new JobError(400, "Name fehlt");
  if (!prompt) throw new JobError(400, "Aufgabe fehlt");
  if (prompt.length > 20000) throw new JobError(400, "Aufgabe ist zu lang");
  let dir = false; try { dir = statSync(cwd).isDirectory(); } catch {}
  if (!cwd.startsWith("/") || !dir) throw new JobError(400, "Ordner gibt es nicht");
  parseCron(cron);
  if (!JOB_MODELS.includes(model)) throw new JobError(400, "Unbekanntes Modell");
  if (!JOB_EFFORTS.includes(effort)) throw new JobError(400, "Unbekannter Effort");
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new JobError(400, "E-Mail-Adresse ist ungültig");
  return {
    id: prev?.id || crypto.randomUUID().slice(0, 8), name, cwd, prompt, cron, model, effort, email,
    telegram: !!(b.telegram ?? prev?.telegram ?? false), enabled: !!(b.enabled ?? prev?.enabled ?? true), created: prev?.created || Date.now(),
  };
}

// Was der Auftrag zusätzlich zur Aufgabe gesagt bekommt
export function jobPrompt(j: Job, now = new Date()): string {
  let p = j.prompt + "\n\n---\nDu läufst als geplanter Auftrag „" + j.name + "“ ohne Rückfragen (" + now.toLocaleString("de-DE") + "). Niemand kann dir antworten: entscheide selbst und arbeite die Aufgabe vollständig ab.";
  if (j.email) p += " Schicke zum Schluss das Ergebnis als E-Mail an " + j.email + " (Gmail-Tool send_gmail_message), Betreff mit dem Namen des Auftrags.";
  p += " Deine letzte Antwort ist die Zusammenfassung für den Nutzer: kurz, auf Deutsch, das Wichtigste zuerst.";
  return p;
}

export function claudeArgs(j: Job): string[] {
  return ["claude", "-p", "--model", j.model, "--effort", j.effort, "--permission-mode", "bypassPermissions", "--output-format", "json", jobPrompt(j)];
}

// Ausgabe von "claude -p --output-format json"
export function parseResult(out: string): { text: string; cost: number; ok: boolean } {
  const line = out.trim().split("\n").reverse().find(l => l.startsWith("{"));
  try {
    const o = JSON.parse(line || "");
    return { text: String(o.result ?? ""), cost: Number(o.total_cost_usd) || 0, ok: !o.is_error };
  } catch { return { text: out.trim().slice(-4000), cost: 0, ok: false }; }
}

export type Spawn = (cmd: string[], cwd: string, timeoutMs: number) => Promise<{ code: number; out: string; err: string }>;
export type Deliver = (job: Job, run: Run) => Promise<string[]>;

export class JobStore {
  jobs: Job[] = [];
  running = new Map<string, number>();
  private lastMinute = new Map<string, string>();
  constructor(private dir: string, private spawn: Spawn, private deliver: Deliver, private onChange: () => void = () => {}, private timeoutMs = 30 * 60_000) {
    try { this.jobs = JSON.parse(readFileSync(join(dir, "jobs.json"), "utf8")); } catch { this.jobs = []; }
  }
  private save() {
    mkdirSync(this.dir, { recursive: true });
    const p = join(this.dir, "jobs.json");
    writeFileSync(p + ".tmp", JSON.stringify(this.jobs, null, 2)); renameSync(p + ".tmp", p);
  }
  private runsFile(id: string) { return join(this.dir, "job-runs", id + ".json"); }
  runs(id: string): Run[] { try { return JSON.parse(readFileSync(this.runsFile(id), "utf8")); } catch { return []; } }
  private addRun(id: string, r: Run) {
    mkdirSync(join(this.dir, "job-runs"), { recursive: true });
    writeFileSync(this.runsFile(id), JSON.stringify([r, ...this.runs(id)].slice(0, 20)));
  }
  get(id: string) { return this.jobs.find(j => j.id === id) || null; }
  upsert(b: any, id?: string): Job {
    const prev = id ? this.get(id) : undefined;
    if (id && !prev) throw new JobError(404, "Auftrag nicht gefunden");
    const j = validateJob(b, prev || undefined);
    this.jobs = prev ? this.jobs.map(x => x.id === id ? j : x) : [...this.jobs, j];
    this.save(); this.onChange();
    return j;
  }
  remove(id: string) {
    if (!this.get(id)) throw new JobError(404, "Auftrag nicht gefunden");
    this.jobs = this.jobs.filter(j => j.id !== id); this.save(); this.onChange();
  }
  view(now = Date.now()) {
    return this.jobs.map(j => {
      const last = this.runs(j.id)[0] || null;
      let next: number | null = null; try { next = j.enabled ? nextRun(j.cron, now) : null; } catch {}
      return { ...j, when: describeCron(j.cron), next, running: this.running.get(j.id) || null, last: last && { at: last.at, ok: last.ok, ms: last.ms, cost: last.cost, text: last.text.slice(0, 300) } };
    });
  }
  async run(id: string, manual = false): Promise<Run> {
    const j = this.get(id);
    if (!j) throw new JobError(404, "Auftrag nicht gefunden");
    if (this.running.has(id)) throw new JobError(409, "Läuft schon");
    if (!existsSync(j.cwd)) throw new JobError(400, "Ordner gibt es nicht mehr");
    const at = Date.now();
    this.running.set(id, at); this.onChange();
    let run: Run;
    try {
      const r = await this.spawn(claudeArgs(j), j.cwd, this.timeoutMs);
      const res = parseResult(r.out);
      run = { at, ms: Date.now() - at, ok: r.code === 0 && res.ok, text: res.text || r.err.trim().slice(-2000), cost: res.cost, manual, delivered: [] };
      if (r.code !== 0 && !res.text) run.error = r.err.trim().slice(-500) || "Beendet mit Code " + r.code;
    } catch (e: any) {
      run = { at, ms: Date.now() - at, ok: false, text: "", cost: 0, manual, delivered: [], error: String(e?.message || e) };
    }
    try { run.delivered = await this.deliver(j, run); } catch (e: any) { run.error = (run.error ? run.error + "; " : "") + "Zustellung: " + (e?.message || e); }
    this.running.delete(id);
    this.addRun(id, run); this.onChange();
    return run;
  }
  // Jede halbe Minute: was zur aktuellen Minute passt und in dieser Minute noch nicht lief, startet
  tick(now = new Date()) {
    const key = now.toISOString().slice(0, 16);
    for (const j of this.jobs) {
      if (!j.enabled || this.running.has(j.id) || this.lastMinute.get(j.id) === key) continue;
      let hit = false; try { hit = cronMatches(parseCron(j.cron), now); } catch {}
      if (!hit) continue;
      this.lastMinute.set(j.id, key);
      this.run(j.id).catch(e => console.error("Auftrag " + j.name + ":", e));
    }
  }
}

// ---------- Telegram ----------
export function telegramChunks(text: string, max = 4000): string[] {
  const out: string[] = [];
  let rest = text;
  while (rest.length > max) {
    let cut = rest.lastIndexOf("\n", max); if (cut < max / 2) cut = max;
    out.push(rest.slice(0, cut)); rest = rest.slice(cut).replace(/^\n/, "");
  }
  if (rest.trim()) out.push(rest);
  return out;
}

export async function sendTelegram(token: string, chat: string, text: string, fetchFn: typeof fetch = fetch) {
  for (const part of telegramChunks(text)) {
    const r = await fetchFn("https://api.telegram.org/bot" + token + "/sendMessage", {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ chat_id: chat, text: part, disable_web_page_preview: true }),
    });
    if (!r.ok) {
      const d: any = await r.json().catch(() => ({}));
      throw new JobError(502, "Telegram: " + (d.description || r.status));
    }
  }
}

export function runMessage(j: Job, r: Run): string {
  const head = (r.ok ? "✅ " : "⚠️ ") + j.name + " (" + Math.round(r.ms / 1000) + " s" + (r.cost ? ", " + r.cost.toFixed(2) + " $" : "") + ")";
  return head + "\n\n" + (r.text || r.error || "Keine Ausgabe");
}
