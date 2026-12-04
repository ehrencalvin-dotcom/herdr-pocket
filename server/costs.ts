// Kostenübersicht über die Zeit: was die Arbeit aller Sitzungen (samt Subagents) zu API-Listenpreisen gekostet hätte,
// je Tag, Projekt, Sitzung und Modell. Liest alle Verläufe einmal und danach nur, was dazugekommen ist.
import { readdirSync, statSync } from "fs";
import { basename, join } from "path";
import { messageCost, priceOf } from "./cost.ts";

type Entry = { at: number; cost: number; model: string; project: string; cwd: string; session: string; sub: boolean };
type FileState = { offset: number; rest: string; session: string; sub: boolean; dir: string };

export const dayKey = (ts: number) => new Date(ts).toLocaleDateString("sv-SE");   // YYYY-MM-DD in lokaler Zeit
export const startOfDay = (ts: number) => { const d = new Date(ts); d.setHours(0, 0, 0, 0); return d.getTime(); };
// Mitternacht n Kalendertage vor/nach ts (Ortszeit): über eine Zeitumstellung hinweg hat ein Tag 23 oder 25 Stunden
export const addDays = (ts: number, n: number) => { const d = new Date(ts); d.setDate(d.getDate() + n); d.setHours(0, 0, 0, 0); return d.getTime(); };

export type CostReport = {
  days: number; from: number; total: number; prevTotal: number; msgs: number;
  byDay: { day: string; cost: number; top: { project: string; cost: number }[] }[];
  byProject: { project: string; cwd: string; cost: number; msgs: number }[];
  bySession: { sessionId: string; project: string; cwd: string; cost: number; last: number; sub: number }[];
  byModel: { model: string; cost: number; msgs: number }[];
};

export class CostIndex {
  private files = new Map<string, FileState>();
  private entries = new Map<string, Entry>();   // Antwort-ID -> Eintrag (mehrere Zeilen je Antwort, die letzte zählt)
  private busy: Promise<void> | null = null;
  private at = 0;
  constructor(private root: string, private maxAgeMs = 60_000) {}

  // Sitzungsdateien <ordner>/<sitzung>.jsonl und Subagents <ordner>/<sitzung>/subagents/*.jsonl
  private list(): [string, FileState][] {
    const out: [string, FileState][] = [];
    let dirs: string[] = [];
    try { dirs = readdirSync(this.root); } catch { return out; }
    for (const d of dirs) {
      const dp = join(this.root, d);
      let names: string[] = [];
      try { names = readdirSync(dp); } catch { continue; }
      for (const n of names) {
        if (n.endsWith(".jsonl")) out.push([join(dp, n), { offset: 0, rest: "", session: n.slice(0, -6), sub: false, dir: d }]);
        else {
          const sd = join(dp, n, "subagents");
          let subs: string[] = [];
          try { subs = readdirSync(sd); } catch { continue; }
          for (const s of subs) if (s.endsWith(".jsonl")) out.push([join(sd, s), { offset: 0, rest: "", session: n, sub: true, dir: d }]);
        }
      }
    }
    return out;
  }

  private async scan(path: string, st: FileState) {
    let size = 0;
    try { size = statSync(path).size; } catch { return; }
    if (size < st.offset) { st.offset = 0; st.rest = ""; }
    if (size === st.offset) return;
    const text = st.rest + (await Bun.file(path).slice(st.offset, size).text());
    st.offset = size;
    const nl = text.lastIndexOf("\n");
    st.rest = nl >= 0 ? text.slice(nl + 1) : text;
    for (const l of (nl >= 0 ? text.slice(0, nl) : "").split("\n")) {
      if (!l.includes('"usage"') || !l.includes('"assistant"')) continue;
      let o: any;
      try { o = JSON.parse(l); } catch { continue; }
      const m = o?.message;
      if (o?.type !== "assistant" || !m?.usage || !m.id || !priceOf(m.model)) continue;
      const at = Date.parse(o.timestamp) || 0;
      // Worktrees der Subagents (<projekt>/.claude/worktrees/agent-…) zählen zum Projekt
      const cwd = String(o.cwd || "").replace(/\/\.claude\/worktrees\/[^/]+.*$/, "");
      this.entries.set(m.id, { at, cost: messageCost(m.model, m.usage) || 0, model: String(m.model), cwd, project: basename(cwd) || st.dir, session: st.session, sub: st.sub });
    }
  }

  async refresh(now = Date.now()) {
    if (this.busy) return this.busy;
    if (now - this.at < this.maxAgeMs && this.at) return;
    this.busy = (async () => {
      for (const [p, fresh] of this.list()) {
        let st = this.files.get(p);
        if (!st) { st = fresh; this.files.set(p, st); }
        await this.scan(p, st);
      }
      this.at = Date.now();
    })().finally(() => { this.busy = null; });
    return this.busy;
  }

  report(days: number, now = Date.now()): CostReport {
    const from = addDays(now, -(days - 1));
    const prevFrom = addDays(from, -days);
    const dayMap = new Map<string, { cost: number; proj: Map<string, number> }>();
    for (let i = 0; i < days; i++) dayMap.set(dayKey(addDays(from, i)), { cost: 0, proj: new Map() });
    const proj = new Map<string, CostReport["byProject"][number]>();
    const sess = new Map<string, CostReport["bySession"][number]>();
    const model = new Map<string, CostReport["byModel"][number]>();
    let total = 0, prevTotal = 0, msgs = 0;
    for (const e of this.entries.values()) {
      if (e.at >= prevFrom && e.at < from) { prevTotal += e.cost; continue; }
      if (e.at < from || e.at > now) continue;
      total += e.cost; msgs++;
      const d = dayMap.get(dayKey(e.at));
      if (d) { d.cost += e.cost; d.proj.set(e.project, (d.proj.get(e.project) || 0) + e.cost); }
      const p = proj.get(e.project) || { project: e.project, cwd: e.cwd, cost: 0, msgs: 0 };
      p.cost += e.cost; p.msgs++; if (!p.cwd) p.cwd = e.cwd; proj.set(e.project, p);
      const s = sess.get(e.session) || { sessionId: e.session, project: e.project, cwd: e.cwd, cost: 0, last: 0, sub: 0 };
      s.cost += e.cost; s.last = Math.max(s.last, e.at); if (e.sub) s.sub += e.cost; if (!s.cwd && e.cwd) { s.cwd = e.cwd; s.project = e.project; }
      sess.set(e.session, s);
      const mk = e.model.replace(/-\d{8}$/, "");
      const mm = model.get(mk) || { model: mk, cost: 0, msgs: 0 };
      mm.cost += e.cost; mm.msgs++; model.set(mk, mm);
    }
    const byCost = <T extends { cost: number }>(a: T, b: T) => b.cost - a.cost;
    return {
      days, from, total, prevTotal, msgs,
      byDay: [...dayMap.entries()].map(([day, v]) => ({ day, cost: v.cost, top: [...v.proj.entries()].map(([project, cost]) => ({ project, cost })).sort(byCost).slice(0, 3) })),
      byProject: [...proj.values()].sort(byCost),
      bySession: [...sess.values()].filter(s => s.cwd).sort(byCost).slice(0, 15),
      byModel: [...model.values()].sort(byCost),
    };
  }
}
