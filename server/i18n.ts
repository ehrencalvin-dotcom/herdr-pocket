// Feste Texte des Servers (Push-Nachrichten, Mails) in der Sprache der App: dasselbe Wörterbuch wie die Oberfläche
// (web/lang-en.js, Schlüssel ist der deutsche Text). Ganze Texte zuerst, sonst bekannte Teilstücke.
import { readFileSync } from "fs";
import { join } from "path";

export type Lang = "en" | "de";
// Sprache der App für KI-Antworten (Gespräch, Zusammenfassung, Aufträge); main.ts setzt sie aus den Einstellungen
let appLang: Lang = "en";
export const setAppLang = (l: Lang) => { appLang = l; };
export const langWord = () => (appLang === "en" ? "Englisch" : "Deutsch");
export const langWordDat = () => (appLang === "en" ? "auf Englisch" : "auf Deutsch");
let EN: Record<string, string> | null = null;
let frag: RegExp | null = null;

function dict(): Record<string, string> {
  if (EN) return EN;
  try {
    const s = readFileSync(join(import.meta.dir, "../web/lang-en.js"), "utf8");
    EN = JSON.parse(s.slice(s.indexOf("{"), s.lastIndexOf("}") + 1));
  } catch { EN = {}; }
  const keys = Object.keys(EN!).filter(k => EN![k] !== k && !k.includes("{") && (/\s/.test(k.trim()) ? k.trim().length >= 3 : k.trim().length >= 4)).sort((a, b) => b.length - a.length);
  const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  frag = keys.length ? new RegExp(keys.map(k => (/^\p{L}/u.test(k) ? "(?<!\\p{L})" : "") + esc(k) + (/\p{L}$/u.test(k) ? "(?!\\p{L})" : "")).join("|"), "gu") : null;
  return EN!;
}

export function tr(s: string, lang: Lang): string {
  if (lang !== "en" || !s) return s;
  const d = dict(), t = s.trim();
  if (Object.prototype.hasOwnProperty.call(d, t)) return s.replace(t, () => d[t]);
  return frag ? s.replace(frag, m => d[m] ?? m) : s;
}
