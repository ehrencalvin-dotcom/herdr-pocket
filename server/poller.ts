// Fragt herdr regelmäßig ab und meldet Änderungen und Statuswechsel.
import { call as herdrCall } from "./herdr.ts";
import { buildSnapshot, EMPTY, type Snapshot, type Status, type Agent } from "./model.ts";

type CallFn = (method: string, params: object) => Promise<any>;

export class Poller extends EventTarget {
  snapshot: Snapshot = EMPTY;
  private timer: ReturnType<typeof setInterval> | null = null;
  private busy = false;
  private last = "";
  // Letzter erfolgreicher Stand: Vergleich und "since" laufen dagegen, damit ein einzelner Fehlschlag nichts verschluckt
  private lastOk: Snapshot | null = null;
  // Agents, die gerade neu starten: zwischen Beenden und Fortsetzen hat die Pane kurz keinen Agent. Damit die Apps
  // den Chat nicht für geschlossen halten (und zu einem anderen springen), bleibt der alte Eintrag so lange stehen.
  private held = new Map<string, { agent: Agent; until: number }>();
  hold(agent: Agent, ms = 90000) { this.held.set(agent.id, { agent: { ...agent }, until: Date.now() + ms }); }
  release(id: string) { this.held.delete(id); }
  private withHeld(next: Snapshot): Snapshot {
    if (!this.held.size) return next;
    const now = Date.now(), ids = new Set(next.agents.map(a => a.id)), add: Agent[] = [];
    for (const [id, h] of this.held) {
      if (ids.has(id) || h.until < now) { this.held.delete(id); continue; }   // wieder da oder zu lange weg
      add.push(h.agent);
    }
    if (!add.length) return next;
    const addIds = new Set(add.map(a => a.id));
    return { ...next, agents: [...next.agents, ...add], shells: next.shells.filter(x => !addIds.has(x.id)) };
  }

  // Sitzung, wenn die herdr-Integration keine meldet (Codex mit Hintergrunddienst, siehe agentlogs.ts)
  sessionFallback: ((a: Agent, all: Agent[]) => string | null) | null = null;
  // Gemeldete Sitzung prüfen (Codex: Auftragssitzungen und fremde Ordner verwerfen, dann greift die Ersatzsuche)
  sessionCheck: ((a: Agent) => boolean) | null = null;

  constructor(private callFn: CallFn = herdrCall) { super(); }

  start(intervalMs = 1000) {
    this.stop();
    this.tick();
    this.timer = setInterval(() => this.tick(), intervalMs);
  }

  stop() { if (this.timer) clearInterval(this.timer); this.timer = null; }

  async tick() {
    if (this.busy) return;
    this.busy = true;
    try {
      let next: Snapshot;
      try {
        const [p, w] = await Promise.all([this.callFn("pane.list", {}), this.callFn("workspace.list", {})]);
        next = this.withHeld(buildSnapshot(p.panes || [], w.workspaces || [], this.lastOk ?? undefined));
        if (this.sessionCheck) for (const a of next.agents) if (a.sessionId) { try { if (!this.sessionCheck(a)) a.sessionId = null; } catch {} }
        if (this.sessionFallback) for (const a of next.agents) if (!a.sessionId) { try { a.sessionId = this.sessionFallback(a, next.agents); } catch {} }
      } catch {
        next = { ...this.snapshot, ok: false, error: "herdr nicht erreichbar" };
      }
      // Erst den neuen Stand setzen, dann melden: Zuhörer (Zähler wartender Agents, agentOf) sehen ihn schon
      const prevOk = this.lastOk;
      if (next.ok) this.lastOk = next;
      this.snapshot = next;
      if (next.ok && prevOk) {
        const before = new Map(prevOk.agents.map(a => [a.id, a.status]));
        for (const a of next.agents) {
          const from = before.get(a.id);
          if (from && from !== a.status) this.emitStatus(a, from, a.status);
        }
      }
      const key = JSON.stringify(next, (k, v) => (k === "since" ? undefined : v));
      if (key !== this.last) {
        this.last = key;
        this.dispatchEvent(new CustomEvent("snapshot", { detail: next }));
      }
    } finally {
      this.busy = false;
    }
  }

  private emitStatus(agent: Agent, from: Status, to: Status) {
    this.dispatchEvent(new CustomEvent("status", { detail: { agent, from, to } }));
  }
}
