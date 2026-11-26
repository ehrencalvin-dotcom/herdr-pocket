// Schlafende Agents: untätige Claude-Sitzungen werden beendet (spart RAM, je Prozess etwa 300 MB)
// und hier vermerkt, damit die App sie anzeigt und mit "claude --resume" wieder aufwecken kann.

export type Candidate = { id: string; kind: string; status: string; sessionId: string | null; pinned: boolean; queue: number; lastActive: number | null; since: number };
export type Sleeper = {
  sessionId: string; cwd: string; project: string; title: string; ws: string; wsLabel?: string;
  model: string | null; effort: string | null; mode: string | null;
  sleptAt: number; lastActive: number | null; auto: boolean;
};

// 0 = aus
export const SLEEP_HOURS = [0, 2, 6, 12, 24, 48];
export const DEFAULT_SLEEP_HOURS = 12;
const MAX = 100;

// Nur Claude (nur dort gibt es --resume), nichts was arbeitet, wartet, angeheftet ist oder noch Nachrichten in der Warteschlange hat
export function pickSleepers<T extends Candidate>(agents: T[], hours: number, now = Date.now()): T[] {
  if (!hours) return [];
  return agents.filter(a => a.kind === "claude" && !!a.sessionId && (a.status === "done" || a.status === "idle") &&
    !a.pinned && !a.queue && now - (a.lastActive || a.since) >= hours * 3_600_000);
}

export function addSleeper(list: Sleeper[], s: Sleeper): Sleeper[] {
  return [s, ...list.filter(x => x.sessionId !== s.sessionId)].slice(0, MAX);
}

// Läuft die Sitzung wieder (aufgeweckt, auch von Hand im Terminal), gehört sie nicht mehr in die Liste
export function dropAwake(list: Sleeper[], running: (string | null)[]): Sleeper[] {
  const r = new Set(running.filter(Boolean));
  return list.filter(s => !r.has(s.sessionId));
}
