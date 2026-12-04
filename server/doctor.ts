// Diagnose für die Seite „Systemzustand“: prüft, was für einen reibungslosen Betrieb nötig ist, und sagt, was zu tun ist.
// Reine Funktion über gesammelte Fakten, damit sie testbar bleibt; main.ts sammelt die Fakten.
export type DoctorInput = {
  herdr: boolean; kinds: string[]; tools: Record<string, boolean>;
  diskFreeBytes: number | null; diskTotalBytes: number | null;
  origin: string; auth: "cloudflare" | "local" | "none"; pushSubs: number;
  browser: { configured: boolean; on: boolean; running: boolean };
  usageStatusline: boolean; update: { behind: number } | null; commit: string;
};
// text und hint sind deutsche Sätze, zugleich Schlüssel in web/lang-en.js. Werte (Zahlen, Namen) stehen als {name} darin
// und in vars, damit der ganze Satz übersetzt wird und nicht nur Teilstücke; render() setzt sie nach dem Übersetzen ein.
export type Check = { id: string; level: "ok" | "warn" | "error"; text: string; hint?: string; vars?: Record<string, string | number> };

const GB = 1e9;
const TOOL_FOR: Record<string, string> = { claude: "claude", codex: "codex", opencode: "opencode" };

export function diagnose(f: DoctorInput): Check[] {
  const out: Check[] = [];
  out.push(f.herdr
    ? { id: "herdr", level: "ok", text: "herdr läuft und antwortet" }
    : { id: "herdr", level: "error", text: "herdr antwortet nicht", hint: "Im Tab Einstellungen herdr neu starten; nachts um 4 Uhr ist das kurz normal" });
  for (const k of f.kinds) {
    const tool = TOOL_FOR[k];
    if (tool && !f.tools[tool]) out.push({ id: "tool:" + tool, level: "error", text: "{tool} ist nicht installiert", vars: { tool }, hint: "Einrichtungsassistent öffnen oder die Installation wiederholen" });
  }
  if (!f.tools.git) out.push({ id: "tool:git", level: "warn", text: "git fehlt, der Tab Änderungen funktioniert nicht" });
  if (!f.tools.rg) out.push({ id: "tool:rg", level: "warn", text: "rg fehlt, die Suche funktioniert nicht" });
  if (f.diskFreeBytes !== null) {
    const free = f.diskFreeBytes / GB;
    out.push(free < 2 ? { id: "disk", level: "error", text: "Nur noch {n} GB frei", vars: { n: Math.floor(free * 10) / 10 }, hint: "Speicher aufräumen (Einstellungen, Speicher) oder alte Docker-Images löschen" }
      : free < 10 ? { id: "disk", level: "warn", text: "Noch {n} GB frei", vars: { n: Math.round(free) }, hint: "Bald aufräumen, Chrome und Updates brauchen mehrere GB" }
      : { id: "disk", level: "ok", text: "{n} GB frei", vars: { n: Math.round(free) } });
  }
  out.push(/^https:/.test(f.origin) ? { id: "https", level: "ok", text: "Verbindung verschlüsselt (https)" }
    : { id: "https", level: "warn", text: "Keine verschlüsselte Verbindung", hint: "Über Cloudflare Tunnel oder Tailscale (https) erreichbar machen; ohne https gehen auch Push und Passkeys nicht" });
  out.push(f.auth === "none" ? { id: "auth", level: "warn", text: "Keine Anmeldung", hint: "Nur im eigenen VPN sicher; sonst eigene Anmeldung oder Cloudflare Access einschalten" }
    : { id: "auth", level: "ok", text: f.auth === "local" ? "Eigene Anmeldung aktiv" : "Cloudflare Access aktiv" });
  out.push(f.pushSubs > 0 ? { id: "push", level: "ok", text: f.pushSubs === 1 ? "Push an 1 Gerät" : "Push an {n} Geräten", vars: { n: f.pushSubs } }
    : { id: "push", level: "warn", text: "Kein Gerät für Push angemeldet", hint: "In den Einstellungen Mitteilungen einschalten, damit du Freigaben unterwegs mitbekommst" });
  if (f.browser.configured && f.browser.on)
    out.push(f.browser.running ? { id: "browser", level: "ok", text: "Browser für die Agents läuft" }
      : { id: "browser", level: "error", text: "Browser ist eingeschaltet, antwortet aber nicht", hint: "Einstellungen, Browser neu starten" });
  if (f.kinds.includes("claude") && !f.usageStatusline) out.push({ id: "usage", level: "warn", text: "Abo-Anzeige aus", hint: "In den Einstellungen einschalten, dann warnt die App bei 80 und 95 Prozent" });
  if (f.update && f.update.behind > 0) out.push({ id: "update", level: "warn", text: f.update.behind === 1 ? "Update verfügbar (1 Änderung)" : "Update verfügbar ({n} Änderungen)", vars: { n: f.update.behind }, hint: "Einstellungen, Update installieren" });
  else out.push({ id: "update", level: "ok", ...(f.commit ? { text: "Aktueller Stand {commit}", vars: { commit: f.commit.slice(0, 7) } } : { text: "Aktueller Stand" }) });
  return out;
}

// Für die Antwort: Satz übersetzen (tr), dann die Werte einsetzen; Zahlen nach der Sprache formatiert
export function render(c: Check, tr: (s: string) => string, lang: "en" | "de"): Omit<Check, "vars"> {
  const nf = new Intl.NumberFormat(lang === "de" ? "de-DE" : "en-US", { maximumFractionDigits: 1 });
  const fill = (s: string) => s.replace(/\{(\w+)\}/g, (m, k) => { const v = c.vars?.[k]; return v === undefined ? m : typeof v === "number" ? nf.format(v) : v; });
  const { vars: _v, ...rest } = c;
  return { ...rest, text: fill(tr(c.text)), hint: c.hint ? fill(tr(c.hint)) : undefined };
}
