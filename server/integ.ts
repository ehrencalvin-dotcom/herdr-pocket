// Einstellungen mit Schlüssel: Telegram (für Aufträge) und Stimme (Sprachausgabe im Gespräch).
// Werte in <name>.json, Schlüssel getrennt in <name>.key mit Rechten 600; nach außen nur ein Hinweis auf den Schlüssel.
import { chmodSync, existsSync, renameSync, unlinkSync, writeFileSync } from "fs";
import { join } from "path";
import { readJson, writeJson, ensureDir } from "./store.ts";
import { readKey } from "./transcribe.ts";
import { keyHint } from "./voice.ts";

export class IntegError extends Error {}

function saveKey(dir: string, name: string, key: string) {
  ensureDir(dir);
  const p = join(dir, name + ".key");
  writeFileSync(p + ".tmp", key + "\n", { mode: 0o600 }); chmodSync(p + ".tmp", 0o600); renameSync(p + ".tmp", p);
}
function clearKey(dir: string, name: string) { const p = join(dir, name + ".key"); if (existsSync(p)) unlinkSync(p); }

// ---------- Telegram ----------
export type Telegram = { token: string; chat: string };
export function telegramOf(dir: string): Telegram | null {
  const token = readKey(join(dir, "telegram.key")), chat = readJson<{ chat?: string }>("telegram.json", {}, dir).chat;
  return token && chat ? { token, chat } : null;
}
export function telegramView(dir: string) {
  const token = readKey(join(dir, "telegram.key"));
  return { chat: readJson<{ chat?: string }>("telegram.json", {}, dir).chat || "", keyHint: token ? keyHint(token) : null };
}
export function saveTelegram(dir: string, b: { chat?: unknown; token?: unknown; clearKey?: unknown }) {
  const chat = String(b.chat ?? "").trim();
  if (chat && !/^(-?\d{3,20}|@[\w]{4,40})$/.test(chat)) throw new IntegError("Chat-ID ist eine Zahl (bei Gruppen mit Minus) oder @kanalname");
  const token = String(b.token ?? "").trim();
  if (token && !/^\d{5,15}:[\w-]{20,60}$/.test(token)) throw new IntegError("Bot-Token sieht anders aus (123456:ABC…)");
  writeJson("telegram.json", { chat }, dir);
  if (b.clearKey) clearKey(dir, "telegram"); else if (token) saveKey(dir, "telegram", token);
}

// ---------- Stimme (OpenAI-kompatibles /audio/speech) ----------
export const TTS_DEFAULT = {
  baseUrl: "https://api.openai.com/v1", model: "gpt-4o-mini-tts", voice: "marin",
  instructions: "Sprich natürlich, warm und zügig, wie in einem lockeren Gespräch auf Deutsch.",
  talkModel: "sonnet",
};
export type Tts = typeof TTS_DEFAULT;
export const TALK_MODELS = ["haiku", "sonnet", "opus"];
const ttsCfg = (dir: string): Tts => ({ ...TTS_DEFAULT, ...readJson<Partial<Tts>>("tts.json", {}, dir) });

export function ttsOf(dir: string): (Tts & { key: string }) | null {
  const key = readKey(join(dir, "tts.key"));
  return key ? { ...ttsCfg(dir), key } : null;
}
export function ttsView(dir: string) {
  const key = readKey(join(dir, "tts.key"));
  return { ...ttsCfg(dir), keyHint: key ? keyHint(key) : null };
}
export function talkModel(dir: string) { return ttsCfg(dir).talkModel; }
export function saveTts(dir: string, b: Record<string, unknown>) {
  const cur = ttsCfg(dir);
  const baseUrl = String(b.baseUrl ?? cur.baseUrl).trim().replace(/\/+$/, "");
  try { if (!/^https?:$/.test(new URL(baseUrl).protocol)) throw 0; } catch { throw new IntegError("Adresse muss mit http:// oder https:// beginnen"); }
  const model = String(b.model ?? cur.model).trim(), voice = String(b.voice ?? cur.voice).trim();
  if (!model || /\s/.test(model) || model.length > 100) throw new IntegError("Modell fehlt oder ist ungültig");
  if (!voice || /\s/.test(voice) || voice.length > 60) throw new IntegError("Stimme fehlt oder ist ungültig");
  const instructions = String(b.instructions ?? cur.instructions).trim().slice(0, 1000);
  const tm = String(b.talkModel ?? cur.talkModel);
  if (!TALK_MODELS.includes(tm)) throw new IntegError("Unbekanntes Modell für das Gespräch");
  writeJson("tts.json", { baseUrl, model, voice, instructions, talkModel: tm }, dir);
  const key = String(b.key ?? "").trim();
  if (b.clearKey) clearKey(dir, "tts"); else if (key) saveKey(dir, "tts", key);
}

export async function speech(t: Tts & { key: string }, text: string, fetchFn: typeof fetch = fetch): Promise<Response> {
  const r = await fetchFn(t.baseUrl + "/audio/speech", {
    method: "POST",
    headers: { authorization: "Bearer " + t.key, "content-type": "application/json" },
    body: JSON.stringify({ model: t.model, voice: t.voice, input: text, response_format: "mp3", ...(t.instructions ? { instructions: t.instructions } : {}) }),
  });
  if (!r.ok) {
    const d: any = await r.json().catch(() => ({}));
    throw new IntegError("Stimme: " + (d?.error?.message || "Fehler " + r.status));
  }
  return r;
}
