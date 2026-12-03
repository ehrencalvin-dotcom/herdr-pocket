// Diagnose für die Seite „Systemzustand“: prüft, was für einen reibungslosen Betrieb nötig ist, und sagt, was zu tun ist.
// Reine Funktion über gesammelte Fakten, damit sie testbar bleibt; main.ts sammelt die Fakten.
export type DoctorInput = {
  herdr: boolean; kinds: string[]; tools: Record<string, boolean>;
  diskFreeBytes: number | null; diskTotalBytes: number | null;
  origin: string; auth: "cloudflare" | "local" | "none"; pushSubs: number;
  browser: { configured: boolean; on: boolean; running: boolean };
  usageStatusline: boolean; update: { behind: number } | null; commit: string;
};
export type Check = { id: string; level: "ok" | "warn" | "error"; text: string; hint?: string };

const GB = 1e9;
const TOOL_FOR: Record<string, string> = { claude: "claude", codex: "codex", opencode: "opencode" };

export function diagnose(f: DoctorInput): Check[] {
  const out: Check[] = [];
  out.push(f.herdr
    ? { id: "herdr", level: "ok", text: "herdr läuft und antwortet" }
    : { id: "herdr", level: "error", text: "herdr antwortet nicht", hint: "Im Tab Einstellungen herdr neu starten; nachts um 4 Uhr ist das kurz normal" });
  for (const k of f.kinds) {
    const tool = TOOL_FOR[k];
    if (tool && !f.tools[tool]) out.push({ id: "tool:" + tool, level: "error", text: tool + " ist nicht installiert", hint: "Einrichtungsassistent öffnen oder die Installation wiederholen" });
  }
  for (const t of ["git", "rg"]) if (!f.tools[t]) out.push({ id: "tool:" + t, level: "warn", text: t + " fehlt, " + (t === "git" ? "der Tab Änderungen" : "die Suche") + " funktioniert nicht" });
  if (f.diskFreeBytes !== null) {
    const free = f.diskFreeBytes / GB;
    out.push(free < 2 ? { id: "disk", level: "error", text: `Nur noch ${free.toFixed(1)} GB frei`, hint: "Speicher aufräumen (Einstellungen, Speicher) oder alte Docker-Images löschen" }
      : free < 10 ? { id: "disk", level: "warn", text: `Noch ${free.toFixed(0)} GB frei`, hint: "Bald aufräumen, Chrome und Updates brauchen mehrere GB" }
      : { id: "disk", level: "ok", text: `${free.toFixed(0)} GB frei` });
  }
  out.push(/^https:/.test(f.origin) ? { id: "https", level: "ok", text: "Verbindung verschlüsselt (https)" }
    : { id: "https", level: "warn", text: "Keine verschlüsselte Verbindung", hint: "Über Cloudflare Tunnel oder Tailscale (https) erreichbar machen; ohne https gehen auch Push und Passkeys nicht" });
  out.push(f.auth === "none" ? { id: "auth", level: "warn", text: "Keine Anmeldung", hint: "Nur im eigenen VPN sicher; sonst eigene Anmeldung oder Cloudflare Access einschalten" }
    : { id: "auth", level: "ok", text: f.auth === "local" ? "Eigene Anmeldung aktiv" : "Cloudflare Access aktiv" });
  out.push(f.pushSubs > 0 ? { id: "push", level: "ok", text: `Push an ${f.pushSubs} Gerät${f.pushSubs === 1 ? "" : "en"}` }
    : { id: "push", level: "warn", text: "Kein Gerät für Push angemeldet", hint: "In den Einstellungen Mitteilungen einschalten, damit du Freigaben unterwegs mitbekommst" });
  if (f.browser.configured && f.browser.on)
    out.push(f.browser.running ? { id: "browser", level: "ok", text: "Browser für die Agents läuft" }
      : { id: "browser", level: "error", text: "Browser ist eingeschaltet, antwortet aber nicht", hint: "Einstellungen, Browser neu starten" });
  if (f.kinds.includes("claude") && !f.usageStatusline) out.push({ id: "usage", level: "warn", text: "Abo-Anzeige aus", hint: "In den Einstellungen einschalten, dann warnt die App bei 80 und 95 Prozent" });
  if (f.update && f.update.behind > 0) out.push({ id: "update", level: "warn", text: `Update verfügbar (${f.update.behind} Änderung${f.update.behind === 1 ? "" : "en"})`, hint: "Einstellungen, Update installieren" });
  else out.push({ id: "update", level: "ok", text: "Aktueller Stand" + (f.commit ? " " + f.commit.slice(0, 7) : "") });
  return out;
}
