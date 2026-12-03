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
    const mine = sent.filter(k => k.startsWith(`${win}:${w.resetsAt}:`));
    keep.push(...mine);
    const hit = LIMIT_THRESHOLDS.filter(t => w.pct >= t);
    const top = hit[hit.length - 1];
    if (top === undefined || mine.includes(`${win}:${w.resetsAt}:${top}`)) continue;
    alerts.push({ win, pct: w.pct, threshold: top, resetsAt: w.resetsAt });
    for (const t of hit) { const k = `${win}:${w.resetsAt}:${t}`; if (!keep.includes(k)) keep.push(k); }
  }
  return { alerts, sent: keep };
}
