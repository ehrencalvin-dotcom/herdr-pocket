// Welche Bausteine auf diesem Rechner eingerichtet sind. Die App blendet aus, was fehlt.
// Grundlage: features.json im Zustandsordner (schreibt der Installationsassistent install.sh), sonst Erkennung beim Start.
// Ein Wert in der Datei hat immer Vorrang vor der Erkennung.
import { readFileSync, writeFileSync, renameSync, chmodSync, existsSync, copyFileSync, mkdirSync } from "fs";
import { join, dirname } from "path";

export type Features = {
  kinds: string[];        // startbare Agents: claude, codex, opencode
  localModel: string;     // Anzeigename des Modells hinter opencode ("Lokale KI · …"), leer = ohne Modellname
  telegram: boolean;      // Telegram für Aufträge (Einstellungen und Auftragsformular)
  mail: boolean;          // Mail-Versand der Aufträge: per SMTP aus der App (smtp.json) oder über ein Mail-Werkzeug des Agents
  search: boolean;        // Suche über alle Verläufe (ripgrep)
  gh: boolean;            // Pull Requests und CI im Tab Änderungen (GitHub CLI)
  browser: boolean;       // Browser-Tab (nur, wenn HERDR_APP_BROWSER_UPSTREAM gesetzt ist)
  agentTips: boolean;     // eigene Tipps für Codex und opencode (Claude hat dafür sein Plugin)
};
export type Avail = { claude: boolean; codex: boolean; opencode: boolean; rg: boolean; gh: boolean; browser: boolean; mailMcp: boolean; smtp: boolean };
const hasSmtp = (stateDir: string) => !!readObj(join(stateDir, "smtp.json")).host;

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
    mail: bool("mail", () => hasSmtp(stateDir) || hasMailMcp(home)),
    search: bool("search", () => !!which("rg")),
    gh: bool("gh", () => !!which("gh")),
    browser: bool("browser", () => true),
    agentTips: bool("agentTips", () => true),
  };
}

// Was sich überhaupt einschalten lässt (installiert bzw. eingerichtet)
export function availability(home: string, which: Which, browserConfigured: boolean, stateDir = ""): Avail {
  return { claude: !!which("claude"), codex: !!which("codex"), opencode: !!which("opencode"), rg: !!which("rg"), gh: !!which("gh"), browser: browserConfigured, mailMcp: hasMailMcp(home), smtp: !!stateDir && hasSmtp(stateDir) };
}

// Schalter aus den Einstellungen: nur gültige Werte übernehmen, in features.json schreiben (600)
export function saveFeatures(stateDir: string, patch: Record<string, unknown>): void {
  const path = join(stateDir, "features.json");
  const f = readObj(path);
  for (const k of ["telegram", "mail", "search", "gh", "browser", "agentTips"]) if (typeof patch[k] === "boolean") f[k] = patch[k];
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

// ---------- Einstellungen der Agents, die die App braucht ----------
// Regeln (Antwortknöpfe, Browser) stehen als markierter Block in der globalen Anweisungsdatei jedes Agents
// (gleiche Markierung wie install.sh). "eigen" = die Regel steht ohne Markierung drin (von Hand), dann nicht anfassen.
export const RULE_FILES: Record<string, (home: string) => string> = {
  claude: h => join(h, ".claude", "CLAUDE.md"),
  codex: h => join(process.env.CODEX_HOME || join(h, ".codex"), "AGENTS.md"),
  opencode: h => join(h, ".config", "opencode", "AGENTS.md"),
};
const MARK = (n: string) => ["<!-- herdr-pocket:" + n + ":start -->", "<!-- herdr-pocket:" + n + ":end -->"];
const ANSWERS_HEAD = "## Rückfragen mit Antwortknöpfen abschließen";
const readText = (p: string) => { try { return readFileSync(p, "utf8"); } catch { return ""; } };
function backup(p: string) { if (existsSync(p)) copyFileSync(p, p + ".bak-herdr-pocket"); }

type BlockState = "an" | "aus" | "eigen";
function answersIn(path: string): BlockState {
  const t = readText(path);
  if (t.includes(MARK("antworten")[0])) return "an";
  return t.includes(ANSWERS_HEAD) || t.includes("```antworten") ? "eigen" : "aus";
}
// Block setzen (rule = Inhalt) oder entfernen (rule = null); Leerzeilen am Ende normalisiert, damit nichts wächst
export function setBlock(path: string, name: string, rule: string | null): void {
  const [s, e] = MARK(name);
  let t = readText(path);
  const i = t.indexOf(s), j = t.indexOf(e);
  if (i >= 0 && j > i) t = t.slice(0, i) + t.slice(j + e.length + (t[j + e.length] === "\n" ? 1 : 0));
  t = t.replace(/\s+$/, "");
  if (rule !== null) t = (t ? t + "\n\n" : "") + s + "\n" + rule.replace(/\s+$/, "") + "\n" + e;
  if (t) t += "\n";
  if (t === readText(path)) return;
  if (!t && !existsSync(path)) return;
  mkdirSync(dirname(path), { recursive: true }); backup(path);
  writeFileSync(path, t);
}

export type AnswersInfo = { state: "an" | "aus" | "teil"; agents: Record<string, BlockState> };
// Über alle eingeschalteten Agents: an = überall (von Hand zählt mit), teil = nur bei manchen
export function answersState(home: string, agents: string[]): AnswersInfo {
  const per: Record<string, BlockState> = {};
  for (const a of agents) if (RULE_FILES[a]) per[a] = answersIn(RULE_FILES[a](home));
  const on = Object.values(per).filter(v => v !== "aus").length;
  return { state: !on ? "aus" : on === Object.keys(per).length ? "an" : "teil", agents: per };
}
// Regel bei den eingeschalteten Agents setzen (oder entfernen), bei allen anderen entfernen. Von Hand Eingetragenes bleibt.
export function setAnswers(home: string, agents: string[], on: boolean, ruleFile: string): void {
  const cur = answersState(home, agents).agents;
  if (!on && Object.keys(cur).length && Object.values(cur).every(v => v === "eigen")) throw new Error("Die Regel steht von Hand in den Anweisungsdateien, bitte dort ändern");
  const rule = on ? readFileSync(ruleFile, "utf8") : null;
  for (const a of Object.keys(RULE_FILES)) {
    const f = RULE_FILES[a](home);
    if (answersIn(f) === "eigen") continue;
    setBlock(f, "antworten", agents.includes(a) ? rule : null);
  }
}

// ~/.claude/settings.json sicher ändern: kaputtes JSON nie überschreiben, vorher sichern
function editClaudeSettings(home: string, fn: (j: Record<string, any>) => void): void {
  const p = join(home, ".claude", "settings.json");
  let j: Record<string, any> = {};
  if (existsSync(p)) {
    try { j = JSON.parse(readFileSync(p, "utf8")); } catch { throw new Error("~/.claude/settings.json ist kein gültiges JSON, bitte erst reparieren"); }
    if (!j || typeof j !== "object" || Array.isArray(j)) throw new Error("~/.claude/settings.json hat ein unerwartetes Format");
  }
  const before = JSON.stringify(j);
  fn(j);
  if (JSON.stringify(j) === before) return;
  mkdirSync(join(home, ".claude"), { recursive: true }); backup(p);
  writeFileSync(p, JSON.stringify(j, null, 2) + "\n");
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
  editClaudeSettings(home, j => { if (on) j.statusLine = { type: "command", command: cmd }; else delete j.statusLine; });
}

// Tipps in Claude Code: eingebautes Plugin "You should know", ein- und ausgeschaltet über enabledPlugins
export const TIPS_PLUGIN = "cc-plugin-you-should-know@builtin";
export function tipsState(home: string): boolean {
  return readObj(join(home, ".claude", "settings.json")).enabledPlugins?.[TIPS_PLUGIN] === true;
}
export function setTips(home: string, on: boolean): void {
  editClaudeSettings(home, j => {
    j.enabledPlugins = j.enabledPlugins && typeof j.enabledPlugins === "object" ? j.enabledPlugins : {};
    j.enabledPlugins[TIPS_PLUGIN] = on;
  });
}
