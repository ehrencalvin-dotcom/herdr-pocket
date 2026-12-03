// Welche Bausteine auf diesem Rechner eingerichtet sind. Die App blendet aus, was fehlt.
// Grundlage: features.json im Zustandsordner (schreibt der Installationsassistent install.sh), sonst Erkennung beim Start.
// Ein Wert in der Datei hat immer Vorrang vor der Erkennung.
import { readFileSync, writeFileSync, renameSync, chmodSync, existsSync, copyFileSync, mkdirSync } from "fs";
import { join } from "path";

export type Features = {
  kinds: string[];        // startbare Agents: claude, codex, opencode
  localModel: string;     // Anzeigename des Modells hinter opencode ("Lokale KI · …"), leer = ohne Modellname
  telegram: boolean;      // Telegram für Aufträge (Einstellungen und Auftragsformular)
  mail: boolean;          // Mail-Versand der Aufträge (braucht einen Gmail-MCP-Server in Claude Code)
  search: boolean;        // Suche über alle Verläufe (ripgrep)
  gh: boolean;            // Pull Requests und CI im Tab Änderungen (GitHub CLI)
  browser: boolean;       // Browser-Tab (nur, wenn HERDR_APP_BROWSER_UPSTREAM gesetzt ist)
};
export type Avail = { claude: boolean; codex: boolean; opencode: boolean; rg: boolean; gh: boolean; browser: boolean; mailMcp: boolean };

const KINDS = ["claude", "codex", "opencode"];
type Which = (cmd: string) => string | null;

function readObj(path: string): Record<string, any> {
  try { const j = JSON.parse(readFileSync(path, "utf8")); return j && typeof j === "object" && !Array.isArray(j) ? j : {}; } catch { return {}; }
}

// Gmail-MCP in Claude Code eingetragen? (Benutzer-Ebene in ~/.claude.json)
function hasMailMcp(home: string): boolean {
  const servers = readObj(join(home, ".claude.json")).mcpServers;
  return !!servers && typeof servers === "object" && Object.keys(servers).some(k => /gmail|google/i.test(k));
}

export function loadFeatures(stateDir: string, home: string, which: Which): Features {
  const f = readObj(join(stateDir, "features.json"));
  const bool = (k: string, auto: () => boolean) => typeof f[k] === "boolean" ? f[k] : auto();
  let kinds = Array.isArray(f.kinds) ? f.kinds.filter((k: any) => KINDS.includes(k)) : KINDS.filter(k => !!which(k));
  if (!kinds.length) kinds = ["claude"];
  return {
    kinds,
    localModel: typeof f.localModel === "string" ? f.localModel.trim().slice(0, 40) : "",
    telegram: bool("telegram", () => true),
    mail: bool("mail", () => hasMailMcp(home)),
    search: bool("search", () => !!which("rg")),
    gh: bool("gh", () => !!which("gh")),
    browser: bool("browser", () => true),
  };
}

// Was sich überhaupt einschalten lässt (installiert bzw. eingerichtet)
export function availability(home: string, which: Which, browserConfigured: boolean): Avail {
  return { claude: !!which("claude"), codex: !!which("codex"), opencode: !!which("opencode"), rg: !!which("rg"), gh: !!which("gh"), browser: browserConfigured, mailMcp: hasMailMcp(home) };
}

// Schalter aus den Einstellungen: nur gültige Werte übernehmen, in features.json schreiben (600)
export function saveFeatures(stateDir: string, patch: Record<string, unknown>): void {
  const path = join(stateDir, "features.json");
  const f = readObj(path);
  for (const k of ["telegram", "mail", "search", "gh", "browser"]) if (typeof patch[k] === "boolean") f[k] = patch[k];
  if (Array.isArray(patch.kinds)) {
    const kinds = KINDS.filter(k => (patch.kinds as unknown[]).includes(k));
    if (!kinds.length) throw new Error("Mindestens ein Agent muss an bleiben");
    f.kinds = kinds;
  }
  if (typeof patch.localModel === "string") f.localModel = patch.localModel.trim().slice(0, 40);
  writeAtomic(path, JSON.stringify(f, null, 1) + "\n");
}

function writeAtomic(path: string, text: string) {
  const tmp = path + ".tmp";
  writeFileSync(tmp, text, { mode: 0o600 }); chmodSync(tmp, 0o600); renameSync(tmp, path);
}

// ---------- Einstellungen von Claude Code, die die App braucht ----------
// Antwortknöpfe: Regel als markierter Block in ~/.claude/CLAUDE.md (gleiche Markierung wie install.sh).
// "eigen" = die Regel steht ohne Markierung drin (von Hand), dann nicht anfassen.
const MARK = (n: string) => ["<!-- herdr-pocket:" + n + ":start -->", "<!-- herdr-pocket:" + n + ":end -->"];
const ANSWERS_HEAD = "## Rückfragen mit Antwortknöpfen abschließen";
const readText = (p: string) => { try { return readFileSync(p, "utf8"); } catch { return ""; } };
function backup(p: string) { if (existsSync(p)) copyFileSync(p, p + ".bak-herdr-pocket"); }

export function answersState(home: string): "an" | "aus" | "eigen" {
  const t = readText(join(home, ".claude", "CLAUDE.md"));
  if (t.includes(MARK("antworten")[0])) return "an";
  return t.includes(ANSWERS_HEAD) || t.includes("```antworten") ? "eigen" : "aus";
}
export function setAnswers(home: string, on: boolean, ruleFile: string): void {
  const st = answersState(home);
  if (st === "eigen") throw new Error("Die Regel steht ohne Markierung in ~/.claude/CLAUDE.md, bitte dort von Hand ändern");
  const p = join(home, ".claude", "CLAUDE.md"), [s, e] = MARK("antworten");
  let t = readText(p);
  const i = t.indexOf(s), j = t.indexOf(e);
  if (i >= 0 && j > i) t = t.slice(0, i) + t.slice(j + e.length + (t[j + e.length] === "\n" ? 1 : 0));
  t = t.replace(/\s+$/, "");
  if (on) t = (t ? t + "\n\n" : "") + s + "\n" + readFileSync(ruleFile, "utf8").replace(/\s+$/, "") + "\n" + e;
  t += "\n";
  if (t === readText(p)) return;
  mkdirSync(join(home, ".claude"), { recursive: true }); backup(p);
  writeFileSync(p, t);
}

// Abo-Anzeige: statusLine in ~/.claude/settings.json ruft bin/usage-statusline.sh auf. "fremd" = andere Statuszeile.
export function usageState(home: string): "an" | "aus" | "fremd" {
  const s = readObj(join(home, ".claude", "settings.json")).statusLine;
  if (!s || typeof s !== "object" || !s.command) return "aus";
  return String(s.command).includes("usage-statusline.sh") ? "an" : "fremd";
}
export function setUsage(home: string, on: boolean, cmd: string): void {
  const st = usageState(home);
  if (st === "fremd") throw new Error("Es gibt schon eine andere Statuszeile in ~/.claude/settings.json, die bleibt unangetastet");
  if ((st === "an") === on) return;
  const p = join(home, ".claude", "settings.json");
  let j: Record<string, any> = {};
  if (existsSync(p)) {
    try { j = JSON.parse(readFileSync(p, "utf8")); } catch { throw new Error("~/.claude/settings.json ist kein gültiges JSON, bitte erst reparieren"); }
    if (!j || typeof j !== "object" || Array.isArray(j)) throw new Error("~/.claude/settings.json hat ein unerwartetes Format");
  }
  if (on) j.statusLine = { type: "command", command: cmd }; else delete j.statusLine;
  mkdirSync(join(home, ".claude"), { recursive: true }); backup(p);
  writeFileSync(p, JSON.stringify(j, null, 2) + "\n");
}
