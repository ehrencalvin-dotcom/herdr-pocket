// Einstellungen der Spracheingabe: in der App gespeichert (voice.json, Schlüssel getrennt in voice.key, 600),
// sonst Vorgabe Groq mit dem Schlüssel aus der Datei des Dienstes (HERDR_APP_GROQ_KEY_FILE).
import { existsSync, unlinkSync, writeFileSync, chmodSync, renameSync } from "fs";
import { join } from "path";
import { readJson, writeJson, ensureDir } from "./store.ts";
import { readKey, type Provider } from "./transcribe.ts";

export const VOICE_DEFAULT = { baseUrl: "https://api.groq.com/openai/v1", model: "whisper-large-v3-turbo", language: "de" };
type Cfg = typeof VOICE_DEFAULT;
export class VoiceError extends Error {}

const cfgOf = (dir: string): Cfg => ({ ...VOICE_DEFAULT, ...readJson<Partial<Cfg>>("voice.json", {}, dir) });
// Der Schlüssel des Dienstes (Groq) gilt nur für die Groq-Vorgabe, nie für eine andere Adresse
const keyOf = (dir: string, envKeyFile?: string) => {
  const app = readKey(join(dir, "voice.key"));
  if (app) return { key: app, source: "app" as const };
  if (cfgOf(dir).baseUrl.replace(/\/+$/, "") !== VOICE_DEFAULT.baseUrl) return null;
  return (k => k ? { key: k, source: "dienst" as const } : null)(readKey(envKeyFile));
};

export const keyHint = (k: string) => k.length >= 12 ? k.slice(0, 4) + "…" + k.slice(-4) : "…";

// Was die Umwandlung braucht; null, solange kein Schlüssel da ist
export function voiceProvider(dir: string, envKeyFile?: string): Provider | null {
  const k = keyOf(dir, envKeyFile);
  return k ? { ...cfgOf(dir), key: k.key } : null;
}

// Für die Einstellungsseite: nie der ganze Schlüssel
export function voiceView(dir: string, envKeyFile?: string) {
  const k = keyOf(dir, envKeyFile);
  return { ...cfgOf(dir), keyHint: k ? keyHint(k.key) : null, keySource: k ? k.source : null };
}

export function saveVoice(dir: string, b: { baseUrl?: unknown; model?: unknown; language?: unknown; key?: unknown; clearKey?: unknown }): Cfg {
  const baseUrl = String(b.baseUrl ?? "").trim().replace(/\/+$/, "");
  let u: URL | null = null;
  try { u = new URL(baseUrl); } catch {}
  if (!u || !/^https?:$/.test(u.protocol)) throw new VoiceError("Adresse muss mit http:// oder https:// beginnen");
  const model = String(b.model ?? "").trim();
  if (!model || model.length > 100 || /\s/.test(model)) throw new VoiceError("Modell fehlt oder ist ungültig");
  const language = String(b.language ?? "").trim().toLowerCase();
  if (language && !/^[a-z]{2,3}$/.test(language)) throw new VoiceError("Sprache als Kürzel, z. B. de oder en, oder leer lassen");
  const cfg = { baseUrl, model, language };
  const key = typeof b.key === "string" ? b.key.trim() : "";
  if (key && (key.length > 500 || /\s/.test(key))) throw new VoiceError("Schlüssel ist ungültig");
  const prev = cfgOf(dir).baseUrl;
  writeJson("voice.json", cfg, dir);
  const kf = join(dir, "voice.key");
  // Andere Adresse ohne neuen Schlüssel: alten Schlüssel verwerfen, sonst ginge er an einen fremden Host
  if (!key && baseUrl !== prev && existsSync(kf)) unlinkSync(kf);
  if (key) {
    ensureDir(dir);
    writeFileSync(kf + ".tmp", key, { mode: 0o600 });
    renameSync(kf + ".tmp", kf);
    try { chmodSync(kf, 0o600); } catch {}
  } else if (b.clearKey && existsSync(kf)) unlinkSync(kf);
  return cfg;
}
