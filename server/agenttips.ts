// Eigene Tipps für Agents ohne Tipp-Plugin (Codex, opencode): Katalog im Repo (install/tips/<agent>.json),
// gemerkt wird auf dem Server (tips.json im Zustandsordner), also auf allen Geräten gleich.
// "Wusste ich schon" merkt den Tipp für immer, "Später" blendet ihn einen Tag aus.
import { readFileSync, writeFileSync, renameSync } from "fs";
import { join } from "path";

export type CatalogTip = { id: string; line: string; explanation: string };
export type OwnTip = { tag: string; line: string; explanation: string; options: { key: string; label: string }[]; own: true; id: string };
type State = { known: string[]; later: Record<string, number> };

const LATER_MS = 24 * 3600_000;
const catalogs = new Map<string, CatalogTip[]>();

export function catalog(root: string, kind: string): CatalogTip[] {
  if (!/^[a-z]+$/.test(kind)) return [];
  const c = catalogs.get(kind); if (c) return c;
  let list: CatalogTip[] = [];
  try { list = JSON.parse(readFileSync(join(root, "install", "tips", kind + ".json"), "utf8")).filter((t: any) => t && t.id && t.line); } catch {}
  catalogs.set(kind, list);
  return list;
}

function load(stateDir: string): State {
  try { const j = JSON.parse(readFileSync(join(stateDir, "tips.json"), "utf8")); return { known: Array.isArray(j.known) ? j.known : [], later: j.later && typeof j.later === "object" ? j.later : {} }; }
  catch { return { known: [], later: {} }; }
}
function save(stateDir: string, s: State) {
  const p = join(stateDir, "tips.json");
  writeFileSync(p + ".tmp", JSON.stringify(s)); renameSync(p + ".tmp", p);
}

// Nächster Tipp für diesen Agent: erster bekannter Katalogeintrag, der weder gewusst noch zurückgestellt ist
export function nextTip(root: string, stateDir: string, kind: string, now = Date.now()): OwnTip | null {
  const s = load(stateDir);
  const t = catalog(root, kind).find(x => !s.known.includes(x.id) && !((s.later[x.id] || 0) > now));
  if (!t) return null;
  return { tag: kind === "codex" ? "Codex-Tipp" : kind === "opencode" ? "opencode-Tipp" : "Tipp", line: t.line, explanation: t.explanation || "", id: t.id, own: true,
    options: [{ key: "known", label: "Knew this already" }, { key: "later", label: "Dismiss" }] };
}

export function answerTip(stateDir: string, id: string, key: string, now = Date.now()): void {
  if (!/^[\w-]{1,60}$/.test(id) || (key !== "known" && key !== "later")) throw new Error("Ungültiger Tipp");
  const s = load(stateDir);
  if (key === "known") { if (!s.known.includes(id)) s.known.push(id); delete s.later[id]; }
  else s.later[id] = now + LATER_MS;
  for (const [k, v] of Object.entries(s.later)) if (v < now) delete s.later[k];
  save(stateDir, s);
}
