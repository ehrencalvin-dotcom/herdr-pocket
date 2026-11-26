// Sprachnachricht in Text: Aufnahme aus der App an einen OpenAI-kompatiblen Whisper-Dienst (Vorgabe Groq wie in Riffado).
import { readFileSync } from "fs";

// Anbieter aus den Einstellungen (server/voice.ts): Basisadresse, Modell, Sprache (leer: erkennt der Anbieter) und Schlüssel
export type Provider = { baseUrl: string; model: string; language: string; key: string };
export const MAX_AUDIO = 25 * 1024 * 1024;

export class TranscribeError extends Error {
  constructor(public status: number, message: string) { super(message); }
}

// Groq erkennt das Format an der Dateiendung. iPhone nimmt audio/mp4 auf, Chrome und Firefox audio/webm.
const EXT: Record<string, string> = { webm: "webm", mp4: "mp4", "x-m4a": "m4a", m4a: "m4a", ogg: "ogg", wav: "wav", "x-wav": "wav", mpeg: "mp3", mp3: "mp3", flac: "flac", aac: "m4a" };
export function audioName(type: string): string | null {
  const m = /^(audio|video)\/([\w.+-]+)/.exec(type || "");
  const ext = m && EXT[m[2].toLowerCase()];
  return ext ? "aufnahme." + ext : null;
}

// Format an den ersten Bytes erkennen: der gemeldete Typ fehlt oft (Bun verwirft ihn beim Formular ohne Dateiendung)
export function sniffAudio(b: Uint8Array): string | null {
  const str = (o: number, n: number) => String.fromCharCode(...b.subarray(o, o + n));
  if (b[0] === 0x1a && b[1] === 0x45 && b[2] === 0xdf && b[3] === 0xa3) return "webm";
  if (str(4, 4) === "ftyp") return /^M4A/.test(str(8, 4)) ? "m4a" : "mp4";
  if (str(0, 4) === "OggS") return "ogg";
  if (str(0, 4) === "RIFF" && str(8, 4) === "WAVE") return "wav";
  if (str(0, 4) === "fLaC") return "flac";
  if (str(0, 3) === "ID3" || (b[0] === 0xff && (b[1] & 0xe6) === 0xe2)) return "mp3";
  if (b[0] === 0xff && (b[1] & 0xf6) === 0xf0) return "m4a"; // AAC (ADTS)
  return null;
}

// Schlüssel bei jeder Anfrage frisch lesen: nachträglich hinterlegt geht es ohne Neustart
export function readKey(file: string | undefined): string | null {
  if (!file) return null;
  try { return readFileSync(file, "utf8").trim() || null; } catch { return null; }
}

// Whisper erfindet bei Stille gern solche Sätze (Untertitel aus den Trainingsdaten). Nur wenn das alles ist, gilt es als nichts gesagt.
const SILENCE = [/^vielen dank$/, /^danke (fürs|für's|für das) zuschauen$/, /^untertitel(ung)? .*(zdf|ard|funk|amara)/, /^bis zum nächsten mal$/, /^(und )?tschüss$/];
export function isSilence(text: string): boolean {
  const t = text.toLowerCase().replace(/[.!?…,"„“\s]+$/g, "").replace(/^[\s.…]+/, "").trim();
  return !t || SILENCE.some(r => r.test(t));
}

export async function transcribe(audio: Blob, p: Provider, fetchFn: typeof fetch = fetch): Promise<string> {
  const ext = sniffAudio(new Uint8Array(await audio.slice(0, 16).arrayBuffer()));
  const name = ext ? "aufnahme." + ext : audioName(audio.type);
  if (!name) throw new TranscribeError(400, "Unbekanntes Audioformat (" + (audio.type || "leer") + ")");
  const form = new FormData();
  form.append("file", new File([audio], name));
  form.append("model", p.model);
  if (p.language) form.append("language", p.language);
  form.append("temperature", "0");
  form.append("response_format", "json");
  const base = p.baseUrl.replace(/\/+$/, "");
  let who = base;
  try { who = new URL(base).hostname; } catch {}
  let res: Response;
  try {
    res = await fetchFn(base + "/audio/transcriptions", { method: "POST", headers: { authorization: "Bearer " + p.key }, body: form, signal: AbortSignal.timeout(60_000) });
  } catch (e: any) {
    throw new TranscribeError(502, who + " nicht erreichbar (" + (e?.message || e) + ")");
  }
  const data: any = await res.json().catch(() => ({}));
  if (!res.ok) {
    if (res.status === 401 || res.status === 403) throw new TranscribeError(502, who + " lehnt den Schlüssel ab");
    if (res.status === 429) throw new TranscribeError(429, who + ": zu viele Anfragen, gleich nochmal versuchen");
    throw new TranscribeError(502, who + ": " + (data?.error?.message || "Fehler " + res.status));
  }
  const text = String(data?.text ?? "").trim();
  return isSilence(text) ? "" : text;
}
