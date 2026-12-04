// Geplante Aufträge: zu festen Zeiten (Cron, Ortszeit) läuft ein Agent unbeaufsichtigt im gewählten Ordner,
// je Auftrag wählbar (engine: claude, codex oder opencode) mit Modell und Effort aus dem Katalog (models.ts).
// claude läuft hier als "claude -p", die anderen über JobStore.runner (main.ts, ai.ts). Das Ergebnis geht auf Wunsch per Telegram und E-Mail raus (Mail per SMTP aus der App,
// siehe mail.ts; ohne SMTP schickt der Agent sie mit seinem eigenen Mail-Werkzeug). Je Auftrag bleiben die letzten Läufe mit Ausgabe, Dauer und Kosten erhalten.
import { langWord, langWordDat } from "./i18n.ts";
import { CLAUDE_MODELS, CLAUDE_EFFORTS } from "./models.ts";
import { existsSync, mkdirSync, readFileSync, statSync } from "fs";
import { writeAtomic } from "./atomic.ts";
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

// Ortszeit als Schlüssel (YYYY-MM-DD HH:MM)
const p2 = (n: number) => String(n).padStart(2, "0");
type WallDate = Pick<Date, "getMinutes" | "getHours" | "getDate" | "getMonth" | "getDay" | "getFullYear">;
export const localKey = (d: WallDate) => d.getFullYear() + "-" + p2(d.getMonth() + 1) + "-" + p2(d.getDate()) + " " + p2(d.getHours()) + ":" + p2(d.getMinutes());
// Datum, dessen UTC-Felder die Ortszeit tragen, als Ortszeit lesen (für übersprungene Minuten, die es lokal nicht gibt)
const asWall = (u: Date): WallDate => ({ getMinutes: () => u.getUTCMinutes(), getHours: () => u.getUTCHours(), getDate: () => u.getUTCDate(), getMonth: () => u.getUTCMonth(), getDay: () => u.getUTCDay(), getFullYear: () => u.getUTCFullYear() });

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
// Claude-Modelle und -Effort aus dem zentralen Katalog (models.ts)
export const JOB_MODELS = CLAUDE_MODELS.map(m => m.id);
export const JOB_EFFORTS = [...CLAUDE_EFFORTS];

export type Job = {
  id: string; name: string; cwd: string; prompt: string; cron: string; engine: string; model: string; effort: string;
  telegram: boolean; email: string; enabled: boolean; created: number;
  tgChat?: string; // eigene Telegram-Gruppe, leer heißt Standardgruppe aus den Einstellungen
};
export type Run = { at: number; ms: number; ok: boolean; text: string; cost: number; manual: boolean; delivered: string[]; error?: string; silent?: boolean };

// Beginnt die Antwort mit diesem Stichwort, gibt es nichts zu melden: kein Telegram, kein Push. Was dahinter steht
// (womit geprüft wurde), bleibt im Verlauf. Eine leere Antwort zählt NICHT als still, die ist eher ein Fehler.
export const SILENT = "KEINE_MELDUNG";
export function silentNote(text: string): string | null {
  const m = /^[`*_"„“\s]*KEINE_MELDUNG[`*_"„“]*[\s:.,;)(]*([\s\S]*)$/.exec(text.trim());
  return m ? m[1].replace(/[)\s]+$/, "").trim() : null;
}

// Prüft Modell und Effort gegen den Katalog der Engine; gibt die bereinigte Wahl (Lücken mit der Vorgabe gefüllt) oder einen Fehlertext zurück
export type JobCheck = (engine: string, model: string, effort: string) => { model: string; effort: string } | string;
// Ohne Katalog (Tests, ältere Aufrufer): nur Claude mit seinen festen Modellen
const claudeOnly: JobCheck = (engine, model, effort) =>
  engine !== "claude" ? "Unbekannter Agent" : !JOB_MODELS.includes(model) ? "Unbekanntes Modell" : !JOB_EFFORTS.includes(effort) ? "Unbekannter Effort" : { model, effort };

export function validateJob(b: any, prev?: Job, check: JobCheck = claudeOnly, defEngine = "claude"): Job {
  const name = String(b.name ?? prev?.name ?? "").trim().slice(0, 80);
  const prompt = String(b.prompt ?? prev?.prompt ?? "").trim();
  const cwd = String(b.cwd ?? prev?.cwd ?? "").trim();
  const cron = String(b.cron ?? prev?.cron ?? "").trim();
  const engine = String(b.engine ?? prev?.engine ?? defEngine);
  // Agent gewechselt: Modell und Effort des alten Agents gelten nicht mehr, ohne neue Angabe gilt die Vorgabe
  const same = !!prev && (prev.engine || "claude") === engine;
  let model = String(b.model ?? (same ? prev!.model : check === claudeOnly ? "sonnet" : "") ?? "");
  let effort = String(b.effort ?? (same ? prev!.effort : check === claudeOnly ? "medium" : "") ?? "");
  const mails = String(b.email ?? prev?.email ?? "").split(/[\s,;]+/).filter(Boolean);
  const email = mails.join(", ");
  if (!name) throw new JobError(400, "Name fehlt");
  if (!prompt) throw new JobError(400, "Aufgabe fehlt");
  if (prompt.length > 20000) throw new JobError(400, "Aufgabe ist zu lang");
  let dir = false; try { dir = statSync(cwd).isDirectory(); } catch {}
  if (!cwd.startsWith("/") || !dir) throw new JobError(400, "Ordner gibt es nicht");
  parseCron(cron);
  // Nur Pausieren, Umbenennen usw.: Modell und Effort bleiben, auch wenn das Modell inzwischen nicht mehr gelistet ist (der Lauf nimmt dann die Vorgabe)
  const untouched = same && b.model === undefined && b.effort === undefined;
  if (!untouched) {
    const ok = check(engine, model, effort);
    if (typeof ok === "string") throw new JobError(400, ok);
    model = ok.model; effort = ok.effort;
  }
  const tgChat = String(b.tgChat ?? prev?.tgChat ?? "").trim();
  if (tgChat && !/^(-?\d{3,20}|@[\w]{4,40})$/.test(tgChat)) throw new JobError(400, "Telegram-Gruppe ist ungültig");
  const badMail = mails.find(m => !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(m));
  if (badMail) throw new JobError(400, "E-Mail-Adresse „" + badMail + "“ ist ungültig");
  return {
    id: prev?.id || crypto.randomUUID().slice(0, 8), name, cwd, prompt, cron, engine, model, effort, email,
    telegram: !!(b.telegram ?? prev?.telegram ?? false), tgChat, enabled: !!(b.enabled ?? prev?.enabled ?? true), created: prev?.created || Date.now(),
  };
}

// Was der Auftrag zusätzlich zur Aufgabe gesagt bekommt
// lastOk: Beginn des letzten erfolgreichen Laufs, damit Aufgaben wie "seit dem letzten Lauf" einen festen Zeitpunkt haben
// appMail: die App verschickt die Mail selbst (SMTP); sonst muss der Agent sie mit seinem eigenen Mail-Werkzeug schicken
export function jobPrompt(j: Job, now = new Date(), lastOk: number | null = null, appMail = false): string {
  let p = j.prompt + "\n\n---\nDu läufst als geplanter Auftrag „" + j.name + "“ ohne Rückfragen (" + now.toLocaleString("de-DE") + "). Niemand kann dir antworten: entscheide selbst und arbeite die Aufgabe vollständig ab.";
  p += lastOk
    ? " Der letzte erfolgreiche Lauf dieses Auftrags begann am " + new Date(lastOk).toLocaleString("de-DE") + " (" + new Date(lastOk).toISOString() + ", Unix " + Math.floor(lastOk / 1000) + ")."
    : " Dieser Auftrag ist bisher noch nie erfolgreich gelaufen.";
  if (j.email && !appMail) p += " Schicke zum Schluss das Ergebnis als E-Mail an " + j.email + (j.email.includes(",") ? " (eine Mail mit allen als Empfänger, " : " (") + "mit deinem E-Mail-Werkzeug, z. B. Gmail send_gmail_message), Betreff mit dem Namen des Auftrags.";
  p += " Deine letzte Antwort ist die Zusammenfassung für den Nutzer: kurz, " + langWordDat() + ", das Wichtigste zuerst.";
  p += " Gibt es nichts zu melden und verlangt die Aufgabe für diesen Fall keine Nachricht, beginne deine Antwort mit " + SILENT + " und schreib dahinter in einem Satz, was du geprüft hast (z. B. „" + SILENT + ": 14 Mails seit 07:00 geprüft, keine braucht eine Antwort“). Dann wird nichts zugestellt." +
    " " + SILENT + " nur, wenn du die Aufgabe wirklich vollständig ausführen konntest. Ging ein Werkzeug, ein Zugang (z. B. Gmail, Browser, MCP) oder ein Befehl nicht, oder bist du unsicher, ob du alles gesehen hast, melde das knapp als Problem, niemals als " + SILENT + ".";
  if (j.telegram) p += " Sie wird als Telegram-Nachricht am Handy gelesen: keine Tabellen, sondern kurze Listenpunkte (ein Punkt pro Fund, z. B. „- [Titel](URL) · Ort · Hinweis“), Links immer als [Titel](URL) statt nackter Adressen, Überschriften knapp.";
  return p;
}

export function claudeArgs(j: Job, lastOk: number | null = null, appMail = false): string[] {
  return ["claude", "-p", "--model", j.model, "--effort", j.effort, "--permission-mode", "bypassPermissions", "--output-format", "json", "--", jobPrompt(j, new Date(), lastOk, appMail)];
}

// Ausgabe von "claude -p --output-format json"
export function parseResult(out: string): { text: string; cost: number; ok: boolean } {
  const line = out.trim().split("\n").reverse().find(l => l.startsWith("{"));
  try {
    const o = JSON.parse(line || "");
    return { text: String(o.result ?? ""), cost: Number(o.total_cost_usd) || 0, ok: !o.is_error };
  } catch { return { text: out.trim().slice(-4000), cost: 0, ok: false }; }
}

export type Spawn = (cmd: string[], cwd: string, timeoutMs: number, env?: Record<string, string>) => Promise<{ code: number; out: string; err: string }>;

// Aufgabe von Claude überarbeiten lassen: reiner Text, ohne Werkzeuge und ohne MCP, damit nichts nebenher passiert
const OPTIMIZE_SYSTEM = "Du überarbeitest Aufgabenbeschreibungen für geplante Aufträge, die ein KI-Agent (Claude Code oder Codex) später unbeaufsichtigt " +
  "(claude -p, volle Rechte, ohne Rückfragen) zu festen Zeiten im angegebenen Ordner ausführt. Mach die Aufgabe klar, vollständig und eindeutig: " +
  "Ziel, konkrete Schritte, Kriterien (was zählt, was weglassen), Umgang mit Sonderfällen, gewünschtes Ergebnis und dessen Form. " +
  "Behalte jede Absicht, jede Angabe (Orte, Filter, Links, Namen) und die Sprache der Vorlage bei, erfinde keine neuen Anforderungen. " +
  "Zustellung (Telegram, E-Mail) und der Hinweis auf Ausführung ohne Rückfragen werden automatisch ergänzt: nicht hineinschreiben. " +
  "Keine Gedankenstriche, stattdessen Komma, Punkt oder Doppelpunkt. Gib nur die überarbeitete Aufgabe zurück, ohne Einleitung, ohne Kommentar, ohne Codeblock.";

// Nachricht aus dem Eingabefeld, die gleich an einen laufenden Agenten geht
const OPTIMIZE_AGENT_SYSTEM = "Du überarbeitest eine Nachricht, die gleich an einen interaktiven Claude-Code-Agenten geschickt wird, der im angegebenen Ordner an einem Projekt arbeitet " +
  "und den bisherigen Gesprächsverlauf kennt. Mach die Nachricht klar, konkret und eindeutig: was genau getan werden soll, Rahmenbedingungen, woran man erkennt, dass es fertig ist. " +
  "Bleib bei Umfang und Ton der Vorlage: aus einer kurzen Bitte wird keine Spezifikation, Rückbezüge auf das Gespräch (\"das\", \"wie vorhin\") bleiben stehen. " +
  "Behalte jede Absicht, jede Angabe (Dateien, Namen, Links, Befehle) und die Sprache bei, erfinde keine neuen Anforderungen. " +
  "Marken für Anhänge wie [Bild 1] oder [Datei 2] und Befehle mit Schrägstrich am Anfang (z. B. /compact) bleiben unverändert stehen. " +
  "Keine Gedankenstriche, stattdessen Komma, Punkt oder Doppelpunkt. Gib nur die überarbeitete Nachricht zurück, ohne Einleitung, ohne Kommentar, ohne Codeblock.";

// ask: anderer Anbieter (Codex, eigene API) statt claude -p; bekommt System- und Nutzertext
// model: aus dem Katalog der Hintergrund-KI (main.ts prüft es vorher)
export type AskFn = (a: { system: string; user: string; model?: string; claudeModel?: string; cwd?: string; timeoutMs?: number }) => Promise<string>;
export async function optimizePrompt(spawn: Spawn, j: { name?: string; prompt?: string; cwd?: string; email?: string; telegram?: boolean }, model = "opus", kind: "job" | "agent" = "job", ask?: AskFn): Promise<string> {
  if (!ask && !JOB_MODELS.includes(model)) throw new JobError(400, "Unbekanntes Modell");
  const prompt = String(j.prompt || "").trim();
  if (!prompt) throw new JobError(400, "Aufgabe fehlt");
  if (prompt.length > 20000) throw new JobError(400, "Aufgabe ist zu lang");
  const to = [j.telegram ? "Telegram" : "", j.email ? "E-Mail an " + j.email : ""].filter(Boolean).join(" und ") || "nur Push-Nachricht in der App";
  const user = kind === "agent" ? "Ordner des Agenten: " + (j.cwd || "(unbekannt)") + "\n\nNachricht, die du überarbeiten sollst:\n<<<\n" + prompt + "\n>>>" : "Name des Auftrags: " + (j.name || "(ohne Namen)") + "\nOrdner: " + (j.cwd || "(unbekannt)") + "\nErgebnis geht automatisch per: " + to +
    "\n\nAufgabe, die du überarbeiten sollst:\n<<<\n" + prompt + "\n>>>";
  let cwd = "/tmp"; try { if (j.cwd && statSync(j.cwd).isDirectory()) cwd = j.cwd; } catch {}
  if (ask) {
    const t = (await ask({ system: kind === "agent" ? OPTIMIZE_AGENT_SYSTEM : OPTIMIZE_SYSTEM, user, model: model || undefined, cwd, timeoutMs: 180_000 }).catch(e => { throw new JobError(502, String(e?.message || e)); }))
      .trim().replace(/^```\w*\n([\s\S]*?)\n```$/, "$1").trim();
    if (!t) throw new JobError(502, "Optimieren ging nicht");
    return t;
  }
  const r = await spawn(["claude", "-p", "--model", model, "--no-session-persistence", "--tools", "", "--setting-sources", "", "--strict-mcp-config",
    "--system-prompt", kind === "agent" ? OPTIMIZE_AGENT_SYSTEM : OPTIMIZE_SYSTEM, "--output-format", "json", "--", user], cwd, 180_000);
  const res = parseResult(r.out);
  const text = res.text.trim().replace(/^```\w*\n([\s\S]*?)\n```$/, "$1").trim();
  if (r.code !== 0 || !res.ok || !text) throw new JobError(502, (r.err || res.text || "").trim().slice(0, 300) || "Optimieren ging nicht");
  return text;
}
export type Deliver = (job: Job, run: Run) => Promise<string[]>;

export class JobStore {
  jobs: Job[] = [];
  running = new Map<string, number>();
  // Verschickt die App Mails selbst (SMTP eingerichtet)? Dann bekommt der Agent keinen Mailauftrag
  appMail: () => boolean = () => false;
  // Läufe mit Codex oder opencode (je nach engine des Auftrags); null = claude -p
  runner: ((j: Job, prompt: string, timeoutMs: number) => Promise<{ code: number; text: string; cost: number; ok: boolean; err: string } | null>) | null = null;
  // Prüfung gegen den Modellkatalog und Agent für neue Aufträge ohne Angabe (setzt main.ts)
  check: JobCheck | undefined = undefined;
  defaultEngine: () => string = () => "claude";
  resolveModel: (j: Job) => Job = j => j;
  private lastMinute = new Map<string, string>();
  private prevTick: Date | null = null;
  // Zustellung (Telegram, Mail, Push) darf den Auftrag nicht ewig als "läuft" festhalten
  deliverTimeoutMs = 120_000;
  // envOf: zusätzliche Umgebung je Lauf, z. B. HERDR_TELEGRAM_CHAT, damit Skripte des Auftrags in seine Gruppe schreiben
  constructor(private dir: string, private spawn: Spawn, private deliver: Deliver, private onChange: () => void = () => {}, private timeoutMs = 30 * 60_000, private envOf: (j: Job) => Record<string, string> = () => ({})) {
    // Nur eine Liste von Aufträgen zählt: eine kaputte oder fremde Datei (z. B. {} aus einer Sicherung) darf den Start nicht verhindern
    try { const j = JSON.parse(readFileSync(join(dir, "jobs.json"), "utf8")); this.jobs = Array.isArray(j) ? j.filter(x => x && typeof x === "object" && typeof x.id === "string") : []; } catch { this.jobs = []; }
  }
  // Ältere Aufträge ohne engine liefen über die Hintergrund-KI: einmal festschreiben, danach gilt der Agent des Auftrags
  migrate(engineOf: (j: Job) => string) {
    let changed = false;
    this.jobs = this.jobs.map(j => {
      if (j.engine) return j;
      changed = true;
      const engine = engineOf(j);
      if (engine === "claude" || !this.check) return { ...j, engine };
      const r = this.check(engine, "", "");
      return typeof r === "string" ? { ...j, engine } : { ...j, engine, model: r.model, effort: r.effort };
    });
    if (changed) this.save();
  }
  private save() {
    mkdirSync(this.dir, { recursive: true });
    const p = join(this.dir, "jobs.json");
    writeAtomic(p, JSON.stringify(this.jobs, null, 2), 0o600, true);
  }
  private runsFile(id: string) { return join(this.dir, "job-runs", id + ".json"); }
  runs(id: string): Run[] { try { const r = JSON.parse(readFileSync(this.runsFile(id), "utf8")); return Array.isArray(r) ? r : []; } catch { return []; } }
  private addRun(id: string, r: Run) {
    mkdirSync(join(this.dir, "job-runs"), { recursive: true });
    writeAtomic(this.runsFile(id), JSON.stringify([r, ...this.runs(id)].slice(0, 20)), 0o600, true);
  }
  get(id: string) { return this.jobs.find(j => j.id === id) || null; }
  upsert(b: any, id?: string): Job {
    const prev = id ? this.get(id) : undefined;
    if (id && !prev) throw new JobError(404, "Auftrag nicht gefunden");
    const j = validateJob(b, prev || undefined, this.check, this.defaultEngine());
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
      return { ...j, when: describeCron(j.cron), next, running: this.running.get(j.id) || null, last: last && { at: last.at, ok: last.ok, ms: last.ms, cost: last.cost, text: last.text.slice(0, 300), silent: !!last.silent } };
    });
  }
  async run(id: string, manual = false): Promise<Run> {
    const j = this.get(id);
    if (!j) throw new JobError(404, "Auftrag nicht gefunden");
    if (this.running.has(id)) throw new JobError(409, "Läuft schon");
    if (!existsSync(j.cwd)) throw new JobError(400, "Ordner gibt es nicht mehr");
    const at = Date.now();
    const lastOk = this.runs(id).find(x => x.ok)?.at ?? null;
    this.running.set(id, at); this.onChange();
    let run: Run;
    try {
      const appMail = this.appMail();
      const alt = (j.engine || "claude") !== "claude" ? (this.runner ? await this.runner(j, jobPrompt(j, new Date(), lastOk, appMail), this.timeoutMs) : null) : null;
      if ((j.engine || "claude") !== "claude" && !alt) throw new Error("Für diesen Agent ist kein Ablauf eingerichtet");
      const r = alt ? { code: alt.code, out: "", err: alt.err } : await this.spawn(claudeArgs(this.resolveModel(j), lastOk, appMail), j.cwd, this.timeoutMs, this.envOf(j));
      const res = alt ? { text: alt.text, cost: alt.cost, ok: alt.ok } : parseResult(r.out);
      run = { at, ms: Date.now() - at, ok: r.code === 0 && res.ok, text: res.text || r.err.trim().slice(-2000), cost: res.cost, manual, delivered: [] };
      if (r.code !== 0 && !res.text) run.error = r.err.trim().slice(-500) || "Beendet mit Code " + r.code;
    } catch (e: any) {
      run = { at, ms: Date.now() - at, ok: false, text: "", cost: 0, manual, delivered: [], error: String(e?.message || e) };
    }
    try {
      const note = run.ok ? silentNote(run.text) : null;
      if (note !== null) { run.silent = true; run.text = note; }
      else try {
        let t: ReturnType<typeof setTimeout> | undefined;
        const limit = new Promise<never>((_, rej) => { t = setTimeout(() => rej(new Error("keine Antwort nach " + Math.round(this.deliverTimeoutMs / 1000) + " s")), this.deliverTimeoutMs); });
        try { run.delivered = await Promise.race([this.deliver(j, run), limit]); } finally { clearTimeout(t); }
      } catch (e: any) { run.error = (run.error ? run.error + "; " : "") + "Zustellung: " + (e?.message || e); }
    } finally {
      this.running.delete(id);
    }
    this.addRun(id, run); this.onChange();
    return run;
  }
  // Jede halbe Minute: was zur aktuellen Minute passt und in dieser Minute noch nicht lief, startet
  // Schlüssel ist die Ortszeit-Minute: in der doppelten Stunde im Herbst läuft "30 2 * * *" nur einmal. Springt die Uhr
  // im Frühling vor, werden die übersprungenen Minuten wie bei cron gleich nach dem Sprung nachgeholt.
  tick(now = new Date()) {
    const prev = this.prevTick; this.prevTick = now;
    const wall = (ms: number) => new Date(ms - new Date(ms).getTimezoneOffset() * 60_000);   // UTC-Felder = Ortszeit
    const cands: { key: string; at: WallDate }[] = [{ key: localKey(now), at: now }];
    const gap = prev && now.getTime() - prev.getTime() < 2 * 3600_000 ? prev.getTimezoneOffset() - now.getTimezoneOffset() : 0;
    if (gap > 0) {
      const w = wall(now.getTime());
      const skipped = [];
      for (let i = gap; i >= 1; i--) { const x = asWall(new Date(w.getTime() - i * 60_000)); skipped.push({ key: localKey(x), at: x }); }
      cands.unshift(...skipped);
    }
    for (const j of this.jobs) {
      if (!j.enabled || this.running.has(j.id)) continue;
      let cron: Cron; try { cron = parseCron(j.cron); } catch { continue; }
      const c = cands.find(c => this.lastMinute.get(j.id) !== c.key && cronMatches(cron, c.at as Date));
      if (!c) continue;
      this.lastMinute.set(j.id, c.key);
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

// Markdown, wie Claude es schreibt, in Telegram-HTML. Jede Ausgabezeile ist in sich geschlossen
// (kein Tag über Zeilenenden), damit telegramChunks an Zeilen schneiden darf. Tabellen kann
// Telegram nicht: jede Zeile wird ein Listenpunkt "• erste Spalte · Rest", leere Zellen fallen weg.
const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const escAttr = (s: string) => esc(s).replace(/"/g, "&quot;");

function urlLabel(u: string): string {
  try { return new URL(u).hostname.replace(/^www\./, ""); } catch { return u; }
}

export function mdInline(src: string): string {
  const keep: string[] = [];
  const put = (html: string) => "\u0000" + (keep.push(html) - 1) + "\u0000";
  let s = src
    .replace(/`([^`]+)`/g, (_, c) => put("<code>" + esc(c) + "</code>"))
    .replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, (_, t, u) => put('<a href="' + escAttr(u) + '">' + mdInline(t) + "</a>"))
    .replace(/<?(https?:\/\/[^\s<>)]+[^\s<>).,;:!?])>?/g, (_, u) => put('<a href="' + escAttr(u) + '">' + esc(urlLabel(u)) + "</a>"));
  s = esc(s)
    .replace(/\*\*(.+?)\*\*/g, "<b>$1</b>")
    .replace(/__(.+?)__/g, "<b>$1</b>")
    .replace(/~~(.+?)~~/g, "<s>$1</s>")
    .replace(/(^|[^*\w])\*(?!\s)([^*]+?)\*(?!\w)/g, "$1<i>$2</i>");
  return s.replace(/\u0000(\d+)\u0000/g, (_, i) => keep[+i]);
}

const cells = (line: string) => line.trim().replace(/^\|/, "").replace(/\|$/, "").split("|").map(c => c.trim());
const isTableSep = (line: string) => /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$/.test(line);

export function mdToTelegram(md: string): string {
  const out: string[] = [];
  const lines = md.replace(/\r\n/g, "\n").split("\n");
  let code = false;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (/^\s*```/.test(line)) { code = !code; continue; }
    if (code) { out.push(line.trim() ? "<code>" + esc(line) + "</code>" : ""); continue; }
    // Tabelle: Kopfzeile, Trennzeile, Datenzeilen
    if (line.includes("|") && i + 1 < lines.length && isTableSep(lines[i + 1])) {
      i += 2;
      for (; i < lines.length && lines[i].includes("|") && lines[i].trim(); i++) {
        const c = cells(lines[i]).filter(x => x && x !== "-" && x !== "–");
        if (c.length) out.push("• " + c.map((x, k) => k === 0 && !/\]\(|https?:/.test(x) ? "<b>" + mdInline(x) + "</b>" : mdInline(x)).join(" · "));
      }
      i--; continue;
    }
    if (isTableSep(line)) continue;
    let m: RegExpMatchArray | null;
    if ((m = line.match(/^\s*#{1,6}\s+(.*?)\s*#*\s*$/))) { out.push("<b>" + mdInline(m[1].replace(/\*\*/g, "")) + "</b>"); continue; }
    if (/^\s*([-*_])(\s*\1){2,}\s*$/.test(line)) { out.push(""); continue; }
    if ((m = line.match(/^(\s*)[-*+]\s+(?:\[( |x)\]\s+)?(.*)$/i))) {
      const box = m[2] === undefined ? "• " : m[2] === " " ? "☐ " : "☑ ";
      out.push("  ".repeat(Math.min(3, Math.floor(m[1].length / 2))) + box + mdInline(m[3])); continue;
    }
    if ((m = line.match(/^\s*>\s?(.*)$/))) { out.push(m[1].trim() ? "<i>" + mdInline(m[1]) + "</i>" : ""); continue; }
    out.push(mdInline(line));
  }
  return out.join("\n").replace(/\n{3,}/g, "\n\n").trim();
}

const htmlToPlain = (h: string) =>
  h.replace(/<a href="([^"]*)">([^<]*)<\/a>/g, (_, u, t) => t + " (" + u.replace(/&quot;/g, '"') + ")")
    .replace(/<[^>]+>/g, "").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&amp;/g, "&");

// Text wird als Markdown gelesen und als HTML geschickt; mag Telegram das HTML eines Teils nicht,
// geht genau dieser Teil als reiner Text raus, statt dass die ganze Zustellung scheitert.
export async function sendTelegram(token: string, chat: string, text: string, fetchFn: typeof fetch = fetch) {
  const post = (body: object) => fetchFn("https://api.telegram.org/bot" + token + "/sendMessage", {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ chat_id: chat, disable_web_page_preview: true, ...body }),
  });
  for (const part of telegramChunks(mdToTelegram(text), 3800)) {
    let r = await post({ text: part, parse_mode: "HTML" });
    if (!r.ok) {
      const d: any = await r.json().catch(() => ({}));
      if (!/parse entities|can't parse|unsupported start tag/i.test(d.description || "")) throw new JobError(502, "Telegram: " + (d.description || r.status));
      r = await post({ text: htmlToPlain(part) });
      if (!r.ok) {
        const d2: any = await r.json().catch(() => ({}));
        throw new JobError(502, "Telegram: " + (d2.description || r.status));
      }
    }
  }
}

export function runMessage(j: Job, r: Run): string {
  const head = (r.ok ? "✅ " : "⚠️ ") + j.name + " (" + Math.round(r.ms / 1000) + " s" + (r.cost ? ", " + r.cost.toFixed(2) + " $" : "") + ")";
  return head + "\n\n" + (r.text || r.error || "Keine Ausgabe");
}
