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
// Ein Bot, mehrere Gruppen: "chat" ist die Standardgruppe (allgemeine Benachrichtigungen, Aufträge ohne eigene Gruppe),
// "groups" die bekannten Gruppen mit Namen, damit man sie bei Aufträgen auswählen kann.
export type Telegram = { token: string; chat: string };
export type TgGroup = { id: string; title: string };
type TgFile = { chat?: string; groups?: TgGroup[] };
export const TG_CHAT_RE = /^(-?\d{3,20}|@[\w]{4,40})$/;
const tgFile = (dir: string) => readJson<TgFile>("telegram.json", {}, dir);
export function telegramToken(dir: string): string | null { return readKey(join(dir, "telegram.key")); }
export function telegramOf(dir: string): Telegram | null {
  const token = telegramToken(dir), chat = tgFile(dir).chat;
  return token && chat ? { token, chat } : null;
}
// Ältere Einrichtung kennt nur "chat": die steht dann ohne Namen mit in der Liste
export function telegramGroups(dir: string): TgGroup[] {
  const f = tgFile(dir), g = [...(f.groups || [])];
  if (f.chat && !g.some(x => x.id === f.chat)) g.unshift({ id: f.chat, title: "" });
  return g;
}
export function telegramView(dir: string) {
  const token = telegramToken(dir);
  return { chat: tgFile(dir).chat || "", groups: telegramGroups(dir), keyHint: token ? keyHint(token) : null };
}
export function saveTelegram(dir: string, b: { chat?: unknown; token?: unknown; clearKey?: unknown }) {
  const f = tgFile(dir);
  const chat = b.chat === undefined ? f.chat || "" : String(b.chat ?? "").trim();
  if (chat && !TG_CHAT_RE.test(chat)) throw new IntegError("Chat-ID ist eine Zahl (bei Gruppen mit Minus) oder @kanalname");
  const token = String(b.token ?? "").trim();
  if (token && !/^\d{5,15}:[\w-]{20,60}$/.test(token)) throw new IntegError("Bot-Token sieht anders aus (123456:ABC…)");
  const groups = telegramGroups(dir);
  if (chat && !groups.some(x => x.id === chat)) groups.push({ id: chat, title: "" });
  writeJson("telegram.json", { ...f, chat, groups }, dir);
  if (b.clearKey) clearKey(dir, "telegram"); else if (token) saveKey(dir, "telegram", token);
}
// Gruppe aufnehmen oder Namen auffrischen; die erste wird automatisch Standard
export function saveTelegramGroup(dir: string, g: TgGroup) {
  if (!TG_CHAT_RE.test(g.id)) throw new IntegError("Chat-ID ist eine Zahl (bei Gruppen mit Minus) oder @kanalname");
  const f = tgFile(dir), list = telegramGroups(dir);
  const i = list.findIndex(x => x.id === g.id);
  if (i >= 0) list[i] = g; else list.push(g);
  writeJson("telegram.json", { ...f, chat: f.chat || g.id, groups: list }, dir);
}
export function removeTelegramGroup(dir: string, id: string) {
  const f = tgFile(dir), list = telegramGroups(dir).filter(x => x.id !== id);
  writeJson("telegram.json", { ...f, chat: f.chat === id ? list[0]?.id || "" : f.chat || "", groups: list }, dir);
}
// Name der Gruppe über den Bot: klappt nur, wenn der Bot Mitglied ist, prüft also gleich die Einrichtung
export async function telegramChatTitle(token: string, id: string, fetchFn: typeof fetch = fetch): Promise<string> {
  const r = await fetchFn("https://api.telegram.org/bot" + token + "/getChat?chat_id=" + encodeURIComponent(id)).catch(() => null);
  const d: any = r ? await r.json().catch(() => ({})) : {};
  if (!r || !d.ok) throw new IntegError("Gruppe nicht gefunden oder der Bot ist dort nicht Mitglied" + (d.description ? " (" + d.description + ")" : ""));
  const c = d.result || {};
  return String(c.title || [c.first_name, c.last_name].filter(Boolean).join(" ") || c.username || id);
}

// ---------- Stimme (OpenAI-kompatibles /audio/speech) ----------
export const TTS_DEFAULT = {
  baseUrl: "https://api.openai.com/v1", model: "gpt-4o-mini-tts", voice: "marin",
  instructions: "Sprich natürlich, warm und zügig, wie in einem lockeren Gespräch auf Deutsch.",
  talkModel: "",
  // Modell fürs Gespräch je Hintergrund-KI (claude, codex, opencode); talkModel bleibt für Claude (ältere Einstellungen)
  talkModels: {} as Record<string, string>,
  // KI fürs Gespräch: "" = die Hintergrund-KI, sonst claude, codex, opencode oder openai (eigene API)
  talkEngine: "",
};
export type Tts = typeof TTS_DEFAULT;
export const TALK_MODELS = ["haiku", "sonnet", "opus", "fable"];
const TALK_ENGINES = ["claude", "codex", "opencode", "openai"];
const ttsCfg = (dir: string): Tts => ({ ...TTS_DEFAULT, ...readJson<Partial<Tts>>("tts.json", {}, dir) });

export function ttsOf(dir: string): (Tts & { key: string }) | null {
  const key = readKey(join(dir, "tts.key"));
  return key ? { ...ttsCfg(dir), key } : null;
}
export function ttsView(dir: string) {
  const key = readKey(join(dir, "tts.key"));
  return { ...ttsCfg(dir), keyHint: key ? keyHint(key) : null };
}
// Gewähltes Gesprächsmodell der Engine; leer = Vorgabe aus dem Katalog
export function talkEngine(dir: string): string { return ttsCfg(dir).talkEngine || ""; }
export function talkModel(dir: string, engine = "claude"): string {
  const c = ttsCfg(dir);
  return (c.talkModels || {})[engine] || (engine === "claude" ? c.talkModel : "");
}
export function saveTts(dir: string, b: Record<string, unknown>) {
  const cur = ttsCfg(dir);
  const baseUrl = String(b.baseUrl ?? cur.baseUrl).trim().replace(/\/+$/, "");
  try { if (!/^https?:$/.test(new URL(baseUrl).protocol)) throw 0; } catch { throw new IntegError("Adresse muss mit http:// oder https:// beginnen"); }
  const model = String(b.model ?? cur.model).trim(), voice = String(b.voice ?? cur.voice).trim();
  if (!model || /\s/.test(model) || model.length > 100) throw new IntegError("Modell fehlt oder ist ungültig");
  if (!voice || /\s/.test(voice) || voice.length > 60) throw new IntegError("Stimme fehlt oder ist ungültig");
  const instructions = String(b.instructions ?? cur.instructions).trim().slice(0, 1000);
  // talkModels: Teilangaben je Engine (main.ts prüft sie vorher gegen den Katalog), hier nur die Form.
  // talkModel: ältere Schreibweise für Claude; talkModels.claude geht vor.
  const tms: Record<string, string> = { ...(cur.talkModels || {}) };
  if (b.talkModel !== undefined) {
    const tm = String(b.talkModel);
    if (tm && !TALK_MODELS.includes(tm)) throw new IntegError("Unbekanntes Modell für das Gespräch");
    if (tm) tms.claude = tm; else delete tms.claude;
  }
  const inTm = b.talkModels && typeof b.talkModels === "object" ? b.talkModels as Record<string, unknown> : {};
  for (const [e, v] of Object.entries(inTm)) {
    if (!TALK_ENGINES.includes(e)) throw new IntegError("Unbekannte KI für das Gespräch");
    const m = String(v ?? "").trim();
    if (m && !/^[A-Za-z0-9][A-Za-z0-9._:/@-]{0,99}$/.test(m)) throw new IntegError("Unbekanntes Modell für das Gespräch");
    if (m) tms[e] = m; else delete tms[e];
  }
  const talkModel = b.talkModel === "" ? "" : tms.claude && TALK_MODELS.includes(tms.claude) ? tms.claude : cur.talkModel;
  const talkEngine = String(b.talkEngine ?? cur.talkEngine ?? "");
  if (talkEngine && !TALK_ENGINES.includes(talkEngine)) throw new IntegError("Unbekannte KI für das Gespräch");
  writeJson("tts.json", { baseUrl, model, voice, instructions, talkModel, talkModels: tms, talkEngine }, dir);
  const key = String(b.key ?? "").trim();
  // Andere Adresse ohne neuen Schlüssel: alten Schlüssel verwerfen, sonst ginge er an einen fremden Host
  if (b.clearKey || (!key && baseUrl !== cur.baseUrl.replace(/\/+$/, ""))) clearKey(dir, "tts"); else if (key) saveKey(dir, "tts", key);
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
