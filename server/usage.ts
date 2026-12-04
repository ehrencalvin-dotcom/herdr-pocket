// Abo-Verbrauch (5 Stunden, Woche). Kommt aus usage.json, die bin/usage-statusline.sh als Statuszeile von Claude Code schreibt.
export type Window = { pct: number; resetsAt: number } | null;
export type Usage = { at: number; five: Window; week: Window };

function win(w: any, nowSec: number): Window {
  if (!w || typeof w.used_percentage !== "number" || !isFinite(w.used_percentage)) return null;
  const r = typeof w.resets_at === "number" ? w.resets_at : 0;
  if (r && r <= nowSec) return null;
  return { pct: Math.round(Math.max(0, Math.min(100, w.used_percentage))), resetsAt: r * 1000 };
}

export function usageView(raw: any, nowSec = Date.now() / 1000): Usage | null {
  const rl = raw?.rate_limits;
  if (!rl) return null;
  const five = win(rl.five_hour, nowSec), week = win(rl.seven_day, nowSec);
  if (!five && !week) return null;
  return { at: (Number(raw.at) || 0) * 1000, five, week };
}

// Warnung, wenn ein Fenster 80 bzw. 95 Prozent erreicht: je Fenster und Zurücksetzen nur die höchste neu erreichte Schwelle.
// sent: bereits gemeldete Schlüssel "fenster:resetsAt:schwelle"; Einträge vergangener Fenster fallen weg.
export const LIMIT_THRESHOLDS = [80, 95];
export type LimitAlert = { win: "five" | "week"; pct: number; threshold: number; resetsAt: number };
export function limitAlerts(u: Usage | null, sent: string[]): { alerts: LimitAlert[]; sent: string[] } {
  const alerts: LimitAlert[] = [], keep: string[] = [];
  for (const win of ["five", "week"] as const) {
    const w = u?.[win];
    if (!w) continue;
    // Codex meldet den Zeitpunkt je Ereignis mit ein paar Sekunden Abweichung: bis 10 Minuten gilt als dasselbe Fenster
    const mine = sent.filter(k => { const [kw, ts] = k.split(":"); return kw === win && Math.abs(Number(ts) - w.resetsAt) < 10 * 60_000; });
    keep.push(...mine);
    const done = new Set(mine.map(k => Number(k.split(":")[2])));
    const hit = LIMIT_THRESHOLDS.filter(t => w.pct >= t);
    const top = hit[hit.length - 1];
    if (top === undefined || done.has(top)) continue;
    alerts.push({ win, pct: w.pct, threshold: top, resetsAt: w.resetsAt });
    for (const t of hit) if (!done.has(t)) keep.push(`${win}:${w.resetsAt}:${t}`);
  }
  return { alerts, sent: keep };
}

// Wann eine Nachricht zugestellt werden soll: fester Zeitpunkt (höchstens 30 Tage voraus) oder eine Minute nach dem
// Zurücksetzen des 5-Stunden-Fensters bzw. des Wochenlimits. undefined: sofort bzw. sobald der Agent frei ist.
export function sendAt(b: { at?: unknown; afterReset?: unknown }, u: Usage | null, now = Date.now()): number | undefined {
  if (b.afterReset === "five" || b.afterReset === "week") {
    const w = u?.[b.afterReset];
    if (!w || !w.resetsAt || w.resetsAt <= now) throw new Error("Kein bekannter Zeitpunkt für das Zurücksetzen des Limits");
    return w.resetsAt + 60_000;
  }
  if (b.at === undefined || b.at === null || b.at === "") return undefined;
  const t = Number(b.at);
  if (!Number.isFinite(t) || t <= now || t > now + 30 * 86_400_000) throw new Error("Zeitpunkt ungültig (in der Zukunft, höchstens 30 Tage)");
  return t;
}

// Abo der Agent-Art: Claude aus usage.json (Statuszeile), Codex aus seinen Sitzungsdateien; opencode hat keins
export function usageFor(kind: string | undefined, src: { claude: () => Usage | null; codex: () => Usage | null }): Usage | null {
  if (kind === "codex") return src.codex();
  if (!kind || kind === "claude") return src.claude();
  return null;
}
