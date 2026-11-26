// Angeheftete Agents: Schlüssel ist die Claude-Sitzung (bleibt über Neustarts gleich), sonst die Pane.
type Pinnable = { id: string; sessionId: string | null };
const MAX = 200;

export const pinKey = (a: Pinnable): string => a.sessionId || a.id;

export function setPin(list: string[], key: string, on: boolean): string[] {
  const rest = list.filter(k => k !== key);
  return on ? rest.concat(key).slice(-MAX) : rest;
}

export const isPinned = (list: string[], a: Pinnable): boolean => list.includes(a.sessionId || "") || list.includes(a.id);

// Neue Claude-Sitzung in derselben Pane (z. B. nach /clear): ein Pin auf die alte Sitzung wandert mit.
// "seen" merkt je Pane die letzte Sitzung und den Ordner; nur gleicher Ordner und alte Sitzung läuft nirgends mehr.
export type PaneSessions = Record<string, { sid: string; cwd: string }>;
type Running = { id: string; sessionId: string | null; cwd: string };

export function followSessions(list: string[], seen: PaneSessions, agents: Running[]): { list: string[]; seen: PaneSessions } {
  const live = new Set(agents.map(a => a.sessionId).filter(Boolean));
  const next: PaneSessions = {};
  let out = list;
  for (const a of agents) {
    const prev = seen[a.id];
    if (!a.sessionId) { if (prev && prev.cwd === a.cwd) next[a.id] = prev; continue; }
    next[a.id] = { sid: a.sessionId, cwd: a.cwd };
    if (prev && prev.sid !== a.sessionId && prev.cwd === a.cwd && !live.has(prev.sid) && out.includes(prev.sid) && !out.includes(a.sessionId))
      out = out.map(k => k === prev.sid ? a.sessionId! : k);
  }
  return { list: out, seen: next };
}
