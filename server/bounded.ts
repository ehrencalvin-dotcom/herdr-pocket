// Zwischenspeicher begrenzen: Einträge geschlossener Panes entfernen, sonst höchstens max Einträge (zuletzt benutzte bleiben)
export function keepOnly(keep: Set<string>, ...maps: Map<string, unknown>[]) {
  for (const m of maps) for (const k of [...m.keys()]) if (!keep.has(k)) m.delete(k);
}
export function lruSet<K, V>(m: Map<K, V>, k: K, v: V, max: number) {
  m.delete(k); m.set(k, v);
  while (m.size > max) m.delete(m.keys().next().value as K);
}
