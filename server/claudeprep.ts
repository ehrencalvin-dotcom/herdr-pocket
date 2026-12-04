// Claude Code beim ersten Start ohne Rückfragen: Nach der Anmeldung über die App ("claude auth login") fehlt die
// abgeschlossene Einrichtung, dann zeigt Claude im Fenster erst die Theme-Auswahl. hasCompletedOnboarding reicht;
// ein Theme schreibt Claude beim Start nicht zurück, es hier zu setzen hieße, die Datei vor jedem Start neu zu schreiben
// (während laufende Sitzungen sie ebenfalls schreiben). Dazu kommt für jeden
// neuen Projektordner die Vertrauensfrage. Vertrauen erbt Claude vom übergeordneten Ordner, also reicht der Ordner
// mit den Projekten. Nur fehlende Angaben werden ergänzt; eine Datei, die sich nicht lesen lässt, bleibt unberührt.
import { readFileSync, writeFileSync, renameSync, chmodSync } from "fs";
import { join } from "path";

export function prepareClaude(home: string, projectsRoot: string): boolean {
  const f = join(home, ".claude.json");
  let d: any = {};
  try { d = JSON.parse(readFileSync(f, "utf8")); } catch (e: any) { if (e?.code !== "ENOENT") return false; }
  if (!d || typeof d !== "object" || Array.isArray(d)) return false;
  let changed = false;
  if (d.hasCompletedOnboarding !== true) { d.hasCompletedOnboarding = true; changed = true; }
  if (projectsRoot) {
    if (!d.projects || typeof d.projects !== "object") d.projects = {};
    const p = d.projects[projectsRoot] && typeof d.projects[projectsRoot] === "object" ? d.projects[projectsRoot] : (d.projects[projectsRoot] = {});
    if (p.hasTrustDialogAccepted !== true) { p.hasTrustDialogAccepted = true; changed = true; }
  }
  if (!changed) return false;
  try {
    writeFileSync(f + ".herdr-tmp", JSON.stringify(d, null, 2), { mode: 0o600 });
    renameSync(f + ".herdr-tmp", f);
    try { chmodSync(f, 0o600); } catch {}
    return true;
  } catch { return false; }
}
