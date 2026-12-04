// Nachrichten, die warten, bis der Agent seinen Zug beendet hat. Einträge haben stabile IDs.
import { readFileSync } from "fs";
import { writeAtomic } from "./atomic.ts";
import type { Status } from "./model.ts";

// at: frühester Zeitpunkt (ms), z. B. wenn das Limit zurückgesetzt wird
export type QueueEntry = { id: string; text: string; at?: number };

export class PromptQueue {
  private q: Record<string, QueueEntry[]> = {};
  constructor(private file: string) {
    try {
      const raw = JSON.parse(readFileSync(file, "utf8"));
      for (const [k, v] of Object.entries(raw || {})) {
        if (Array.isArray(v)) this.q[k] = v.filter((e: any) => e && typeof e.text === "string").map((e: any) => ({ id: String(e.id || crypto.randomUUID()), text: e.text, ...(typeof e.at === "number" && e.at > 0 ? { at: e.at } : {}) }));
      }
    } catch { this.q = {}; }
  }
  private save() {
    for (const k of Object.keys(this.q)) if (!this.q[k].length) delete this.q[k];
    writeAtomic(this.file, JSON.stringify(this.q), 0o600, true);
  }
  list(pane: string): QueueEntry[] { return [...(this.q[pane] || [])]; }
  push(pane: string, text: string, at?: number): QueueEntry {
    const e: QueueEntry = { id: crypto.randomUUID(), text, ...(at && at > 0 ? { at } : {}) };
    (this.q[pane] ||= []).push(e);
    this.save();
    return e;
  }
  take(pane: string, id: string): QueueEntry | null {
    const l = this.q[pane] || [];
    const i = l.findIndex(e => e.id === id);
    if (i < 0) return null;
    const [e] = l.splice(i, 1);
    this.save();
    return e;
  }
  drop(pane: string, id: string): boolean { return this.take(pane, id) !== null; }
  // Nicht zugestellte Nachricht wieder vorne einreihen
  restore(pane: string, e: QueueEntry) { (this.q[pane] ||= []).unshift(e); this.save(); }
  // Agents, deren Nachricht beim Statuswechsel nicht zugestellt werden konnte (z. B. Menü offen) und die seitdem
  // mindestens quietMs untätig sind: für einen neuen Versuch (main.ts)
  due(agents: { id: string; status: Status; since: number }[], now = Date.now(), quietMs = 20_000): string[] {
    // Zeitversetzte Einträge: ab ihrem Zeitpunkt gilt der Agent sofort als fällig, er ist ja schon untätig
    return agents.filter(a => {
      if (a.status !== "idle" && a.status !== "done") return false;
      const l = (this.q[a.id] || []).filter(e => !e.at || e.at <= now);
      return l.length > 0 && (now - a.since >= quietMs || l.some(e => e.at));
    }).map(a => a.id);
  }
  onStatus(pane: string, to: Status, now = Date.now()): QueueEntry | null {
    if (to !== "idle" && to !== "done") return null;
    const l = this.q[pane];
    if (!l?.length) return null;
    const i = l.findIndex(e => !e.at || e.at <= now);
    if (i < 0) return null;
    const [e] = l.splice(i, 1);
    this.save();
    return e;
  }
}
