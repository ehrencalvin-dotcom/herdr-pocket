// Kleine JSON-Dateien im Zustandsordner, nur für den Benutzer lesbar.
import { mkdirSync, readFileSync, writeFileSync, chmodSync, renameSync } from "fs";
import { homedir } from "os";
import { join } from "path";
import type { ModelDefaults } from "./models.ts";

export const STATE_DIR = process.env.HERDR_APP_STATE || join(homedir(), ".config/herdr-app");

export function ensureDir(dir = STATE_DIR) {
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  try { chmodSync(dir, 0o700); } catch {}
}

export function readJson<T>(name: string, fallback: T, dir = STATE_DIR): T {
  try { return JSON.parse(readFileSync(join(dir, name), "utf8")); } catch { return fallback; }
}

export function writeJson(name: string, value: unknown, dir = STATE_DIR) {
  ensureDir(dir);
  const f = join(dir, name);
  writeFileSync(f + ".tmp", JSON.stringify(value), { mode: 0o600 });
  renameSync(f + ".tmp", f);
  try { chmodSync(f, 0o600); } catch {}
}

// sleepHours: untätige Agents nach so vielen Stunden schlafen legen (0 = aus), siehe sleep.ts
// lang: Sprache der Push-Nachrichten und Mails (die Oberfläche merkt sich die Sprache je Gerät)
// name: Name der App (oben links, Titel des Tabs, Push), für alle Geräte gleich
export type Settings = { notify: { blocked: boolean; done: boolean; working: boolean; detail?: boolean }; quiet: boolean; sleepHours: number; lang: "en" | "de"; name: string; autoTrust?: boolean; modelDefaults?: ModelDefaults; updateChannel?: "release" | "dev" };

// autoTrust: Frage "Diesem Ordner vertrauen?" von Claude Code selbst beantworten. Aus: die Frage schützt vor Hooks und
// MCP-Servern aus fremden Repos, deshalb erscheint sie standardmäßig als Karte in der App.
export const DEFAULT_SETTINGS: Settings = { notify: { blocked: true, done: true, working: false }, quiet: true, sleepHours: 12, lang: "en", name: "herdr" };
// Name der App: ohne Steuerzeichen und spitze Klammern, höchstens 30 Zeichen, leer = herdr
export function cleanName(v: unknown, prev = "herdr"): string {
  if (typeof v !== "string") return prev;
  const n = v.replace(/[\u0000-\u001f\u007f<>]/g, "").replace(/\s+/g, " ").trim().slice(0, 30);
  return n || "herdr";
}
