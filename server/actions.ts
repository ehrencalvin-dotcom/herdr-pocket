// Steuerbefehle an herdr. Alles, was in einen Agent oder eine Shell schreibt, läuft hier durch.
import { basename } from "path";
import { parseTip } from "./tip.ts";
import { call as herdrCall, HerdrError, DEFAULT_SOCKET } from "./herdr.ts";
import { parseDialog, denyOption, parseAuth, parsePanel, markCurrentTab, markOpencodeCursor, type Dialog } from "./prompt.ts";
import type { Snapshot, Agent } from "./model.ts";
import { readFileSync, readdirSync } from "fs";
import { catalogOf, engineArgs, pick, ENGINE_NAME, CLAUDE_MODELS, CLAUDE_EFFORTS, type Catalog, type Engine } from "./models.ts";

type CallFn = (method: string, params: object, opts?: object) => Promise<any>;
export type KillFn = (pane: string, signal: "SIGTERM" | "SIGKILL", kind?: string) => number;

// Prozesse des Agents einer Pane finden: herdr gibt jedem Kind HERDR_PANE_ID mit. Agent ist der oberste Prozess, dessen
// Programmname (comm oder ein Pfad in der Kommandozeile) zur Art passt (claude, codex als Node-Skript oder Binary,
// opencode), dazu alle seine Nachfahren (Subagents, MCP-Server, das native Codex-Binary). Shell und andere Jobs bleiben.
// socket: nur Prozesse dieses herdr (eine zweite Installation unter derselben UID hat dieselben kurzen Pane-IDs);
// Prozesse ohne HERDR_SOCKET_PATH (ältere herdr) zählen mit.
export function paneAgentPids(pane: string, kind = "claude", proc = "/proc", socket?: string): number[] {
  const read = (f: string) => { try { return readFileSync(f, "utf8"); } catch { return ""; } };
  const all = new Map<number, { ppid: number; hit: boolean }>();
  const isKind = (comm: string, argv: string[]) => comm === kind || comm === "." + kind || argv.slice(0, 2).some(a => a.split("/").pop() === kind);
  for (const d of readdirSync(proc)) {
    if (!/^\d+$/.test(d)) continue;
    const env = read(`${proc}/${d}/environ`).split("\0");
    if (!env.includes("HERDR_PANE_ID=" + pane)) continue;
    const sock = env.find(e => e.startsWith("HERDR_SOCKET_PATH="));
    if (socket && sock && sock !== "HERDR_SOCKET_PATH=" + socket) continue;
    const ppid = +(read(`${proc}/${d}/stat`).replace(/^.*\) /, "").split(" ")[1] || 0);
    all.set(+d, { ppid, hit: isKind(read(`${proc}/${d}/comm`).trim(), read(`${proc}/${d}/cmdline`).split("\0").filter(Boolean)) });
  }
  const roots = [...all].filter(([, p]) => p.hit && !all.get(p.ppid)?.hit).map(([pid]) => pid);
  const out = new Set(roots);
  for (let grew = true; grew;) {
    grew = false;
    for (const [pid, p] of all) if (!out.has(pid) && out.has(p.ppid)) { out.add(pid); grew = true; }
  }
  return [...out];
}
export function killPaneAgent(pane: string, signal: "SIGTERM" | "SIGKILL", kind = "claude"): number {
  let n = 0;
  for (const pid of paneAgentPids(pane, kind, "/proc", DEFAULT_SOCKET)) { try { process.kill(pid, signal); n++; } catch {} }
  return n;
}
export type Mode = "default" | "acceptEdits" | "plan" | "auto";
export type Cfg = { mode?: Mode; model?: string; effort?: string };

export class ActionError extends Error {
  constructor(public status: number, message: string) { super(message); }
}

// Ziffern fehlen bewusst: Freigaben laufen nur über answer() mit Hash-Prüfung
export const KEYS = new Set(["enter", "esc", "tab", "shift+tab", "up", "down", "left", "right", "ctrl+c", "ctrl+d"]);
export const AGENT_KINDS = new Set(["claude", "codex", "opencode"]);
// Claude: aus dem zentralen Katalog (models.ts)
export const MODELS = new Set(CLAUDE_MODELS.map(m => m.id));
export const EFFORTS = new Set(CLAUDE_EFFORTS);
export const MODES: Mode[] = ["default", "acceptEdits", "plan", "auto"];

export function footerMode(screen: string): Mode | null {
  const lines = screen.split("\n").filter(l => /mode on|accept edits on/.test(l));
  const l = lines[lines.length - 1];
  if (!l) return null;
  if (/accept edits on/.test(l)) return "acceptEdits";
  if (/plan mode on/.test(l)) return "plan";
  if (/auto mode on/.test(l)) return "auto";
  if (/manual mode on/.test(l)) return "default";
  return null;
}

export class Actions {
  constructor(private callFn: CallFn = herdrCall, private snapshot: () => Snapshot, private waitMs = 400, private killFn: KillFn = killPaneAgent) {}
  // Modellkataloge der eingerichteten Agents (models.ts), setzt main.ts
  catalogs: () => Catalog[] = () => [];

  // Modell und Effort für Codex und opencode aus dem Katalog. strict: Unbekanntes ist ein Fehler (400), Lücken füllt die Vorgabe.
  // Sonst (Fortsetzen, Neustart) bleibt nur, was gültig ist; Fehlendes übernimmt der Agent aus seiner Sitzung.
  private engineCfg(kind: string, want: { model?: string | null; effort?: string | null }, strict: boolean): string[] {
    const cat = catalogOf(this.catalogs(), kind) ?? { engine: kind as Engine, name: ENGINE_NAME[kind as Engine] || kind, models: [], model: null, hint: "" };
    const w = { model: want.model || undefined, effort: want.effort || undefined };
    if (strict) {
      const r = pick(cat, w, true);
      if (typeof r === "string") throw new ActionError(400, r);
      return engineArgs(kind, r);
    }
    const m = w.model && cat.models.find(x => x.id === w.model);
    const model = cat.models.length ? (m ? m.id : undefined) : w.model;
    const effort = m ? (m.efforts.includes(w.effort || "") ? w.effort : undefined) : cat.models.length ? undefined : w.effort;
    const r = pick({ ...cat, models: [] }, { model, effort }, true);
    return typeof r === "string" ? [] : engineArgs(kind, r);
  }

  private agent(pane: string): Agent {
    const a = this.snapshot().agents.find(x => x.id === pane);
    if (!a) throw new ActionError(404, "Agent nicht gefunden");
    return a;
  }
  private sleep(ms: number) { return ms ? Bun.sleep(ms) : Promise.resolve(); }
  private async screen(pane: string): Promise<string> {
    const r = await this.callFn("pane.read", { pane_id: pane, source: "visible" });
    const text: string = r?.read?.text ?? "";
    // Teilfragen (Claude) und Freigabe-Knöpfe (opencode): welcher dran ist, steht nur in den Farben
    const tabs = /^\s*←.*→\s*$/m.test(text), oc = /Allow once.*Reject/.test(text);
    if (!tabs && !oc) return text;
    const a = await this.callFn("pane.read", { pane_id: pane, source: "visible", format: "ansi" }).catch(() => null);
    if (!a?.read?.text) return text;
    return oc ? markOpencodeCursor(text, a.read.text) : markCurrentTab(text, a.read.text);
  }
  private wrap<T>(p: Promise<T>): Promise<T> {
    return p.catch(e => {
      if (e instanceof ActionError) throw e;
      if (e instanceof HerdrError && e.code === "agent_blocked") throw new ActionError(409, "Agent wartet auf Freigabe");
      if (e instanceof HerdrError) throw new ActionError(502, `herdr: ${e.message}`);
      throw e;
    });
  }

  async dialog(pane: string): Promise<(Dialog & { deny: number }) | null> {
    const d = parseDialog(await this.screen(pane));
    return d ? { ...d, deny: denyOption(d) } : null;
  }

  // Startauftrag, der wegen eines blockierenden Terminals nicht raus konnte: main.ts reiht ihn in die Warteschlange
  onPending: ((pane: string, text: string, cwd?: string) => void) | null = null;

  // Was im Terminal gerade das Eingabefeld verdeckt, als Hinweis für dich. null = frei
  async blocker(pane: string): Promise<string | null> {
    const screen = await this.screen(pane);
    const a = this.snapshot().agents.find(x => x.id === pane);
    if (parseDialog(screen)) return (a && a.kind !== "claude" ? "Der Agent" : "Claude") + " wartet auf eine Antwort auf eine Frage oder Freigabe. Erst beantworten, dann senden.";
    if (parseAuth(screen)) return "Im Terminal läuft eine Anmeldung. Erst abschließen oder abbrechen, dann senden.";
    if (parsePanel(screen, !a || a.kind === "claude")) return "Im Terminal ist ein Menü offen. Erst bedienen oder mit Esc schließen, dann senden.";
    return null;
  }

  // Zuletzt gesendete Nachricht je Agent: verwirft ein Hook sie (cache-tax), kennt Claude Code den Text nicht mehr
  lastSent = new Map<string, { text: string; at: number }>();

  // Je Pane nur ein Senden zur Zeit: sonst tippt Codex/opencode "A", "B", Enter, Enter und bekommt "AB" als eine Nachricht
  private sending = new Map<string, Promise<unknown>>();
  // force: ohne Prüfung auf blockierende Anzeigen (Beenden mit /exit muss immer gehen)
  async sendPrompt(pane: string, text: string, force = false) {
    if (!text.trim()) throw new ActionError(400, "Leere Nachricht");
    const prev = this.sending.get(pane) ?? Promise.resolve();
    const job = prev.catch(() => {}).then(() => this.sendNow(pane, text, force));
    const tail = job.catch(() => {});
    this.sending.set(pane, tail);
    void tail.then(() => { if (this.sending.get(pane) === tail) this.sending.delete(pane); });
    return job;
  }
  private async sendNow(pane: string, text: string, force: boolean) {
    const b = force ? null : await this.blocker(pane).catch(() => null);
    if (b) throw new ActionError(409, b);
    this.lastSent.set(pane, { text, at: Date.now() });
    // herdr nimmt agent.prompt bei opencode nicht an ("not an active named agent"): bei Nicht-Claude direkt tippen
    const a = this.snapshot().agents.find(x => x.id === pane);
    if (a && a.kind && a.kind !== "claude") return this.wrap((async () => {
      await this.callFn("pane.send_input", { pane_id: pane, text });
      await this.sleep(this.waitMs ? 300 : 0);
      await this.callFn("pane.send_keys", { pane_id: pane, keys: ["enter"] });
    })());
    return this.wrap(this.callFn("agent.prompt", { target: pane, text }));
  }

  async sendKeys(pane: string, keys: string[]) {
    if (!keys.length || keys.some(k => !KEYS.has(k))) throw new ActionError(400, "Taste nicht erlaubt");
    return this.wrap(this.callFn("pane.send_keys", { pane_id: pane, keys }));
  }

  sendShellLine(pane: string, text: string) {
    return this.wrap(this.callFn("pane.send_input", { pane_id: pane, text, keys: ["enter"] }));
  }

  // Hochgescrollte Ansicht: erst Strg+Ende (herdr kennt die Taste nicht, deshalb als Escape-Folge), sonst verschluckt Claude die erste Taste
  private async unscroll(pane: string, d: Dialog) {
    if (!d.behind) return;
    await this.callFn("pane.send_input", { pane_id: pane, text: "\x1b[1;5F", keys: [] });
    await this.sleep(this.waitMs);
  }

  // Pfeiltasten von Option a nach Option b (0 = Zeile "Submit", die ohne Nummer hinter Option submitAt steht)
  private moveTo(d: Dialog, a: number, b: number): string[] {
    const at = d.submitAt || 0;
    const row = (x: number) => (x === 0 ? at + 1 : at && x > at ? x + 1 : x);
    const diff = row(b) - row(a);
    return Array(Math.abs(diff)).fill(diff > 0 ? "down" : "up");
  }

  // Freigabe-Schutz: nur antworten, wenn noch derselbe Dialog offen ist
  async answer(pane: string, hash: string, option: number | "esc" | "submit") {
    return this.wrap((async () => {
      const d = parseDialog(await this.screen(pane));
      if (!d || d.hash !== hash) throw new ActionError(409, "Dialog hat sich geändert");
      await this.unscroll(pane, d);
      if (option === "esc") { await this.callFn("pane.send_keys", { pane_id: pane, keys: ["esc"] }); return; }
      if (option === "submit") {
        // Mehrfachauswahl: mit Pfeiltasten auf "Submit" (steht ohne Nummer hinter Option submitAt), dann Enter
        if (!d.multi || !d.submitAt) throw new ActionError(400, "Hier gibt es nichts abzusenden");
        await this.callFn("pane.send_keys", { pane_id: pane, keys: [...this.moveTo(d, d.cursor ?? 1, 0), "enter"] });
        return;
      }
      if (!Number.isInteger(option) || option < 1 || option > d.options.length) throw new ActionError(400, "Option gibt es nicht");
      if (d.nav === "row") {
        // opencode: Knöpfe nebeneinander, rechts läuft im Kreis; vom markierten Knopf aus zählen
        const n = d.options.length, steps = ((option - (d.cursor || 1)) % n + n) % n;
        await this.callFn("pane.send_keys", { pane_id: pane, keys: [...Array(steps).fill("right"), "enter"] });
        return;
      }
      if (d.kind === "trust") {
        // Keine Nummern: vom Cursor mit Pfeiltasten zur Option, dann bestätigen
        const diff = option - (d.cursor || 1);
        const moves = Array(Math.abs(diff)).fill(diff > 0 ? "down" : "up");
        await this.callFn("pane.send_keys", { pane_id: pane, keys: [...moves, "enter"] });
        return;
      }
      await this.callFn("pane.send_keys", { pane_id: pane, keys: [String(option)] });
    })());
  }

  // Ordner-Vertrauen beim ersten Start in einem Ordner: die Frage ist überflüssig, also gleich mit "Ja" beantworten
  async autoTrust(pane: string): Promise<boolean> {
    const d = parseDialog(await this.screen(pane));
    if (!d || d.kind !== "trust") return false;
    const yes = d.options.findIndex(o => /^Yes, I trust this folder$/.test(o)) + 1;
    if (!yes) return false;
    await this.answer(pane, d.hash, yes);
    return true;
  }

  // MCP-Anmeldung: Adresse aus der Adresszeile des Browsers ins Eingabefeld der Anmeldung tippen.
  // Läuft unabhängig vom Status, herdr meldet den Agent dabei als "arbeitet".
  async authPaste(pane: string, text: string) {
    return this.wrap((async () => {
      const a = parseAuth(await this.screen(pane));
      if (!a || !a.paste) throw new ActionError(409, "Anmeldung ist nicht mehr offen");
      const t = String(text || "").replace(/\s+/g, "");
      if (!t) throw new ActionError(400, "Adresse fehlt");
      await this.callFn("pane.send_input", { pane_id: pane, text: t, keys: ["enter"] });
    })());
  }

  // Eigene Antwort auf eine Auswahlfrage: Option "Type something." wählen, Text tippen, abschicken
  async answerText(pane: string, hash: string, text: string) {
    return this.wrap((async () => {
      const d = parseDialog(await this.screen(pane));
      if (!d || d.hash !== hash) throw new ActionError(409, "Dialog hat sich geändert");
      if (d.kind !== "question" || !d.freeText) throw new ActionError(400, "Diese Frage erlaubt keinen eigenen Text");
      const t = String(text || "").replace(/\s*\n\s*/g, " ").trim();
      if (!t) throw new ActionError(400, "Text fehlt");
      await this.unscroll(pane, d);
      if (d.multi) {
        // Mehrfachauswahl: Ziffer würde nur umschalten. Cursor in die Freitext-Zeile, tippen; abgeschickt wird mit "Submit"
        await this.callFn("pane.send_keys", { pane_id: pane, keys: this.moveTo(d, d.cursor ?? 1, d.freeText) });
        await this.sleep(this.waitMs);
        await this.callFn("pane.send_input", { pane_id: pane, text: t, keys: [] });
        return;
      }
      await this.callFn("pane.send_keys", { pane_id: pane, keys: [String(d.freeText)] });
      await this.sleep(this.waitMs);
      await this.callFn("pane.send_input", { pane_id: pane, text: t, keys: ["enter"] });
    })());
  }

  // Tipp des Plugins "You should know" beantworten: Ziffer nur, wenn genau dieser Tipp mit dieser Taste dasteht
  async tipKey(pane: string, key: string) {
    return this.wrap((async () => {
      const screen = await this.screen(pane);
      if (parseDialog(screen)) throw new ActionError(409, "Erst die offene Frage beantworten");
      const t = parseTip(screen);
      if (!t) throw new ActionError(409, "Tipp ist nicht mehr da");
      if (!t.options.some(o => o.key === key)) throw new ActionError(400, "Option gibt es nicht");
      await this.callFn("pane.send_keys", { pane_id: pane, keys: [key] });
    })());
  }

  async setConfig(pane: string, cfg: Cfg) {
    const a = this.agent(pane);
    if (a.kind === "codex" || a.kind === "opencode") return this.setEngineConfig(a, a.kind, cfg);
    if (a.kind && a.kind !== "claude") throw new ActionError(400, "Bei diesem Agent lässt sich kein Modell wählen");
    if (a.status === "working" || a.status === "blocked") throw new ActionError(409, "Geht nur, wenn der Agent nicht arbeitet");
    if (cfg.model && !MODELS.has(cfg.model)) throw new ActionError(400, "Unbekanntes Modell");
    if (cfg.effort && !EFFORTS.has(cfg.effort)) throw new ActionError(400, "Unbekannter Effort");
    if (cfg.mode && !MODES.includes(cfg.mode)) throw new ActionError(400, "Unbekannter Modus");
    return this.wrap((async () => {
      if (cfg.model || cfg.effort) {
        // Sitzungsbezogen neu starten. /model und /effort würden den globalen Standard überschreiben.
        if (!a.sessionId) throw new ActionError(409, "Sitzung unbekannt");
        const mode = cfg.mode || footerMode(await this.screen(pane)) || "default";
        await this.exitAgent(pane);
        await this.startIn(pane, a.cwd, ["--resume", a.sessionId, ...this.args({ mode, model: cfg.model, effort: cfg.effort })]);
        return;
      }
      if (cfg.mode) {
        for (let i = 0; i < 5; i++) {
          if (footerMode(await this.screen(pane)) === cfg.mode) return;
          await this.callFn("pane.send_keys", { pane_id: pane, keys: ["shift+tab"] });
          await this.sleep(this.waitMs);
        }
        if (footerMode(await this.screen(pane)) !== cfg.mode) throw new ActionError(500, "Modus ließ sich nicht setzen");
      }
    })());
  }

  // Codex und opencode: Modell und Effort wechseln heißt beenden und dieselbe Sitzung mit den neuen Werten fortsetzen
  // ("codex resume <sitzung> -m … -c model_reasoning_effort=…", "opencode --session <sitzung> -m anbieter/modell").
  // /model im Agent würde die Vorgabe für alle künftigen Sitzungen ändern.
  private setEngineConfig(a: { id: string; cwd: string; sessionId?: string | null; status: string }, kind: string, cfg: { mode?: string; model?: string; effort?: string }) {
    if (cfg.mode) throw new ActionError(400, "Einen Modus gibt es bei " + (ENGINE_NAME[kind as Engine] || kind) + " nicht");
    if (!cfg.model && !cfg.effort) throw new ActionError(400, "Modell oder Effort fehlt");
    const args = this.engineCfg(kind, cfg, true);
    if (a.status === "working" || a.status === "blocked") throw new ActionError(409, "Geht nur, wenn der Agent nicht arbeitet");
    if (!a.sessionId) throw new ActionError(409, "Sitzung unbekannt");
    return this.wrap((async () => {
      await this.exitAgent(a.id);
      await this.startIn(a.id, a.cwd, [...Actions.resumeArgs(kind, a.sessionId!), ...args], kind);
    })());
  }

  private args(c: Cfg): string[] {
    const out: string[] = [];
    if (c.mode) out.push("--permission-mode", c.mode);
    if (c.model) out.push("--model", c.model);
    if (c.effort) out.push("--effort", c.effort);
    return out;
  }

  // Sitzung fortsetzen: jeder Agent hat seine eigene Schreibweise
  static resumeArgs(kind: string | undefined, sid: string): string[] {
    return kind === "codex" ? ["resume", sid] : kind === "opencode" ? ["--session", sid] : ["--resume", sid];
  }

  // Wird vor jedem Start von Claude aufgerufen (main.ts: Ersteinrichtung vorbelegen); Fehler darin halten den Start nicht auf
  beforeClaude: (() => void) | null = null;

  private async startIn(pane: string, _cwd: string, args: string[], kind = "claude") {
    if (kind === "claude" && this.beforeClaude) { try { this.beforeClaude(); } catch {} }
    // Nach /exit meldet herdr den Agent schon als weg, bevor die Shell bereit ist: kurz warten und erneut versuchen
    for (let i = 0; ; i++) {
      try {
        await this.callFn("agent.start", { name: `app-${Date.now().toString(36)}`, kind, pane_id: pane, args, timeout_ms: 60000 }, { timeoutMs: 70000 });
        return;
      } catch (e) {
        if (e instanceof HerdrError && e.code === "agent_not_ready") return;
        const notReady = e instanceof HerdrError && /not an available shell/.test(e.message);
        if (!notReady || i >= 9) throw e;
        await this.sleep(this.waitMs || 0);
        await this.sleep(this.waitMs ? 300 : 0);
      }
    }
  }

  private async exitAgent(pane: string) {
    // Offenes Menü vorher schließen, sonst landet /exit darin
    if (await this.blocker(pane).catch(() => null)) { await this.callFn("pane.send_keys", { pane_id: pane, keys: ["esc"] }); await this.sleep(this.waitMs ? 400 : 0); }
    await this.sendPrompt(pane, "/exit", true);
    for (let i = 0; i < 40; i++) {
      await this.sleep(250);
      const p = await this.callFn("pane.get", { pane_id: pane }).catch(() => null);
      if (!p || !(p.pane?.agent)) return;
    }
    throw new ActionError(504, "Agent hat sich nicht beendet");
  }

  // agent: claude (Standard), codex (ChatGPT-Abo) oder opencode (lokale KI über LiteLLM). Modus nur bei claude,
  // Modell und Effort bei claude und codex (bei codex frei aus der Liste von Codex, hier nur das Format geprüft).
  async startAgent(o: { ws?: string; newSpace?: string; cwd: string; mode?: Mode; model?: string; effort?: string; prompt?: string; shell?: boolean; agent?: string }): Promise<string> {
    if (!o.cwd) throw new ActionError(400, "Projektordner fehlt");
    const kind = o.agent || "claude";
    if (!o.shell && !AGENT_KINDS.has(kind)) throw new ActionError(400, "Unbekannter Agent");
    if (!o.shell && kind === "claude" && (!MODELS.has(o.model!) || !EFFORTS.has(o.effort!) || !MODES.includes(o.mode!))) throw new ActionError(400, "Ungültige Einstellungen");
    const extra = !o.shell && (kind === "codex" || kind === "opencode") ? this.engineCfg(kind, o, true) : [];
    return this.wrap((async () => {
      let ws = o.ws;
      let tabId: string | undefined;
      // Ohne Vorgabe (die App kennt nur Projekte): der Space mit dem Projektnamen, sonst ein neuer mit diesem Namen.
      // Gilt auch, wenn in herdr gerade gar kein Space offen ist.
      let newSpace = o.newSpace;
      if (!ws && !newSpace) {
        const label = basename(o.cwd.replace(/\/+$/, "")) || "herdr";
        ws = (this.snapshot().spaces || []).find(s => s.label === label)?.id;
        if (!ws) newSpace = label;
      }
      if (newSpace) {
        const w = await this.callFn("workspace.create", { cwd: o.cwd, label: newSpace, focus: false });
        ws = w.workspace.workspace_id;
        tabId = w.tab?.tab_id;
      } else {
        const t = await this.callFn("tab.create", { cwd: o.cwd, workspace_id: ws ?? null, focus: false });
        tabId = t.tab?.tab_id;
      }
      const panes = await this.callFn("pane.list", {});
      const pane = panes.panes.find((p: any) => p.tab_id === tabId)?.pane_id;
      if (!pane) throw new ActionError(500, "Neues Fenster nicht gefunden");
      if (o.shell) return pane;
      await this.startIn(pane, o.cwd, kind === "claude" ? this.args(o) : extra, kind);
      if (o.prompt?.trim()) {
        for (let i = 0; i < 40; i++) {
          await this.sleep(500);
          const a = this.snapshot().agents.find(x => x.id === pane);
          // blocked: z. B. Ordner-Vertrauen, weiter warten bringt nichts, der Auftrag kommt dann in die Warteschlange
          if (a && (a.status === "idle" || a.status === "done" || a.status === "blocked")) break;
        }
        try { await this.sendPrompt(pane, o.prompt); }
        catch (e) {
          // Terminal blockt (z. B. Ordner-Vertrauen): Auftrag geht raus, sobald der Agent frei ist
          if (e instanceof ActionError && e.status === 409 && this.onPending) this.onPending(pane, o.prompt, o.cwd);
          else throw e;
        }
      }
      return pane;
    })());
  }

  async endAgent(pane: string, keepShell: boolean) {
    const a = this.agent(pane);
    await this.wrap(this.exitAgent(pane));
    if (!keepShell) { await this.wrap(this.callFn("pane.close", { pane_id: pane })); await this.closeIfEmpty(a.ws); }
    return { cwd: a.cwd, sessionId: a.sessionId, kind: a.kind || "claude", pane: keepShell ? pane : null, ws: a.ws };
  }

  // cfg: Modell (auch als volle ID, z. B. claude-opus-5-5), Effort und Modus wie vor dem Beenden; Unbekanntes wird weggelassen
  async resume(info: { cwd: string; sessionId: string | null; kind?: string; pane: string | null; ws: string; wsLabel?: string }, cfg: { model?: string | null; effort?: string | null; mode?: string | null } = {}) {
    if (!info.sessionId) throw new ActionError(409, "Sitzung unbekannt");
    const model = [...MODELS].find(m => cfg.model && (cfg.model === m || cfg.model.includes("-" + m)));
    const kind = info.kind || "claude";
    const args = [...Actions.resumeArgs(kind, info.sessionId), ...(kind !== "claude" ? this.engineCfg(kind, cfg, false) : this.args({
      mode: MODES.includes(cfg.mode as Mode) ? cfg.mode as Mode : undefined, model, effort: cfg.effort && EFFORTS.has(cfg.effort) ? cfg.effort : undefined,
    }))];
    if (info.pane) return this.wrap(this.startIn(info.pane, info.cwd, args, kind).then(() => info.pane!));
    return this.wrap((async () => {
      // Space gibt es nicht mehr (herdr schließt ihn mit dem letzten Fenster): gleichnamigen nehmen oder neu anlegen
      const spaces = this.snapshot().spaces;
      // Gleiche ID, aber anderer Name: herdr hat die ID neu vergeben, das ist nicht mehr der alte Space
      const same = spaces.find(s => s.id === info.ws && (!info.wsLabel || s.label === info.wsLabel));
      const ws = same?.id ?? (info.wsLabel ? spaces.find(s => s.label === info.wsLabel)?.id : undefined);
      const t = ws
        ? await this.callFn("tab.create", { cwd: info.cwd, workspace_id: ws, focus: false })
        : await this.callFn("workspace.create", { cwd: info.cwd, label: info.wsLabel || info.cwd.split("/").filter(Boolean).pop() || "Agent", focus: false });
      const panes = await this.callFn("pane.list", {});
      const pane = panes.panes.find((p: any) => p.tab_id === t.tab?.tab_id)?.pane_id;
      if (!pane) throw new ActionError(500, "Neues Fenster nicht gefunden");
      await this.startIn(pane, info.cwd, args, kind);
      return pane;
    })());
  }

  // Neu starten in derselben Pane: auch wenn Claude arbeitet, wartet oder hängt. Erst /exit (wenn er ruhig ist),
  // dann zweimal Strg+C, zuletzt SIGTERM und SIGKILL. Danach --resume mit Modell, Effort und Modus von vorher,
  // bei fresh eine neue Sitzung im selben Ordner mit denselben Einstellungen.
  async restartAgent(pane: string, cfg: { model?: string | null; effort?: string | null; mode?: string | null } = {}, fresh = false) {
    const a = this.agent(pane);
    const kind = a.kind || "claude";
    if (!AGENT_KINDS.has(kind)) throw new ActionError(400, "Neu starten geht bei diesem Agent nicht");
    if (!fresh && !a.sessionId) throw new ActionError(409, "Sitzung unbekannt");
    return this.wrap((async () => {
      const mode = footerMode(await this.screen(pane).catch(() => "")) || (MODES.includes(cfg.mode as Mode) ? cfg.mode as Mode : undefined);
      const model = [...MODELS].find(m => cfg.model && (cfg.model === m || cfg.model.includes("-" + m)));
      const effort = cfg.effort && EFFORTS.has(cfg.effort) ? cfg.effort : undefined;
      await this.stopHard(pane, a.status === "idle" || a.status === "done", kind);
      const args = kind === "claude" ? this.args({ mode, model, effort }) : this.engineCfg(kind, cfg, false);
      await this.startIn(pane, a.cwd, fresh ? args : [...Actions.resumeArgs(kind, a.sessionId!), ...args], kind);
      return pane;
    })());
  }
  private async gone(pane: string, tries: number) {
    for (let i = 0; i < tries; i++) {
      await this.sleep(this.waitMs ? 250 : 0);
      const p = await this.callFn("pane.get", { pane_id: pane }).catch(() => null);
      if (!p || !(p.pane?.agent)) return true;
    }
    return false;
  }
  private async stopHard(pane: string, calm: boolean, kind = "claude") {
    if (calm) { try { await this.exitAgent(pane); return; } catch {} }
    await this.callFn("pane.send_keys", { pane_id: pane, keys: ["ctrl+c"] }).catch(() => {});
    await this.sleep(this.waitMs ? 300 : 0);
    await this.callFn("pane.send_keys", { pane_id: pane, keys: ["ctrl+c"] }).catch(() => {});
    if (await this.gone(pane, 12)) return;
    if (this.killFn(pane, "SIGTERM", kind) && await this.gone(pane, 12)) return;
    this.killFn(pane, "SIGKILL", kind);
    if (!await this.gone(pane, 12)) throw new ActionError(504, "Agent ließ sich nicht beenden");
  }

  // Agent in einer offenen Shell starten (Claude, Codex oder opencode)
  agentHere(pane: string, kind: string, cfg: Cfg) {
    if (!AGENT_KINDS.has(kind)) return Promise.reject(new ActionError(400, "Unbekannter Agent"));
    if (kind === "claude" && ((cfg.mode && !MODES.includes(cfg.mode)) || (cfg.model && !MODELS.has(cfg.model)) || (cfg.effort && !EFFORTS.has(cfg.effort)))) {
      return Promise.reject(new ActionError(400, "Ungültige Einstellungen"));
    }
    let args: string[];
    try { args = kind === "claude" ? this.args(cfg) : this.engineCfg(kind, cfg, true); } catch (e) { return Promise.reject(e); }
    return this.wrap(this.startIn(pane, "", args, kind));
  }
  claudeHere(pane: string, cfg: Cfg) { return this.agentHere(pane, "claude", cfg); }
  // Spaces sieht man in der App nicht: wird einer durch das Schließen leer, geht er mit
  async closePane(pane: string) {
    const snap = this.snapshot();
    const ws = (snap.agents.find(x => x.id === pane) || snap.shells.find(x => x.id === pane))?.ws;
    await this.wrap(this.callFn("pane.close", { pane_id: pane }));
    if (ws) await this.closeIfEmpty(ws);
  }
  private async closeIfEmpty(ws: string) {
    try {
      const r = await this.callFn("pane.list", {});
      if (!(r.panes || []).some((p: any) => p.workspace_id === ws)) await this.callFn("workspace.close", { workspace_id: ws });
    } catch {}
  }
  // Projekt beenden: alle Fenster in diesem Ordner (Agents, auch wenn sie gerade einen Befehl in einem Unterordner
  // ausführen, und Shells), danach dadurch leer gewordene Spaces. Gibt die Zahl der geschlossenen Fenster zurück.
  async closeProject(dir: string): Promise<number> {
    const inDir = (x: { cwd: string; home?: string }) => x.home === dir || x.cwd === dir || x.cwd.startsWith(dir + "/");
    const snap = this.snapshot();
    const panes = [...snap.agents.filter(inDir), ...snap.shells.filter(inDir)];
    for (const p of panes) await this.wrap(this.callFn("pane.close", { pane_id: p.id }));
    for (const ws of new Set(panes.map(p => p.ws))) await this.closeIfEmpty(ws);
    return panes.length;
  }
  closeSpace(ws: string) { return this.wrap(this.callFn("workspace.close", { workspace_id: ws })); }
}
