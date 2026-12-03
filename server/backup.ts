// Zustand exportieren und importieren, z. B. für einen Umzug auf einen anderen Rechner.
// Standard: nur Einstellungen, Aufträge, angeheftete Agents und Tipps, ohne Geheimnisse. Auf Wunsch kommen Schlüssel,
// Passwörter und die Anmeldung dazu, dann aber mit einem Passwort verschlüsselt (PBKDF2-SHA256, AES-256-GCM).
// Laufende Dinge (Aktivität, Gelesen-Markierungen, Warteschlange, Sitzungen) bleiben draußen.
import { readFileSync, existsSync } from "fs";
import { writeAtomic } from "./atomic.ts";
import { join } from "path";

export class BackupError extends Error { constructor(public status: number, msg: string) { super(msg); } }

// Einstellungen ohne Geheimnisse
export const PLAIN = ["settings.json", "features.json", "ai.json", "smtp.json", "telegram.json", "voice.json", "tts.json", "storage.json", "jobs.json", "pins.json", "tips.json", "snippets.json", "mutes.json"];
// Geheimnisse: Schlüssel, Passwörter, Push-Schlüssel samt Abos, Anmeldung (Passwort-Hash, TOTP, Passkeys)
export const SECRET = ["telegram.key", "ai-key", "smtp-pass", "voice.key", "tts.key", "vapid.json", "push-subs.json", "auth.json"];
// Diese Dateien sind Listen, alle anderen .json Objekte
const LISTS = ["jobs.json", "pins.json", "push-subs.json", "snippets.json", "mutes.json"];
const MAX_FILE = 2 * 1024 * 1024;
const ITER = 600_000;

type Enc = { kdf: "pbkdf2-sha256"; iter: number; salt: string; iv: string; data: string };
export type Export = { format: "herdr-export"; version: 1; created: string; files: Record<string, string>; secrets?: Enc };

const b64 = (b: ArrayBuffer | Uint8Array) => Buffer.from(b as any).toString("base64");
const unb64 = (s: string) => new Uint8Array(Buffer.from(String(s || ""), "base64"));
async function keyOf(password: string, salt: Uint8Array, iter: number) {
  const base = await crypto.subtle.importKey("raw", new TextEncoder().encode(password), "PBKDF2", false, ["deriveKey"]);
  return crypto.subtle.deriveKey({ name: "PBKDF2", hash: "SHA-256", salt: salt as any, iterations: iter }, base, { name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
}
function readAll(dir: string, names: string[]): Record<string, string> {
  const out: Record<string, string> = {};
  for (const n of names) { const p = join(dir, n); if (existsSync(p)) out[n] = readFileSync(p, "utf8"); }
  return out;
}

export async function makeExport(dir: string, password?: string, now = new Date()): Promise<Export> {
  const e: Export = { format: "herdr-export", version: 1, created: now.toISOString(), files: readAll(dir, PLAIN) };
  if (password !== undefined) {
    if (password.length < 10) throw new BackupError(400, "Passwort für die Geheimnisse braucht mindestens 10 Zeichen");
    const salt = crypto.getRandomValues(new Uint8Array(16)), iv = crypto.getRandomValues(new Uint8Array(12));
    const data = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, await keyOf(password, salt, ITER), new TextEncoder().encode(JSON.stringify(readAll(dir, SECRET))));
    e.secrets = { kdf: "pbkdf2-sha256", iter: ITER, salt: b64(salt), iv: b64(iv), data: b64(data) };
  }
  return e;
}

// Prüft die Datei und liefert, was ein Import schreiben würde (ohne zu schreiben)
export async function readExport(raw: unknown, password?: string, skipSecrets = false): Promise<{ files: Record<string, string>; secret: boolean; created: string }> {
  const e = raw as Export;
  if (!e || e.format !== "herdr-export" || e.version !== 1 || typeof e.files !== "object" || !e.files) throw new BackupError(400, "Keine Export-Datei von herdr");
  const files: Record<string, string> = {};
  const take = (n: string, v: unknown, allowed: string[]) => {
    if (!allowed.includes(n)) return;
    if (typeof v !== "string" || v.length > MAX_FILE) throw new BackupError(400, "Eintrag " + n + " ist ungültig");
    if (n.endsWith(".json")) {
      let j: unknown;
      try { j = JSON.parse(v); } catch { throw new BackupError(400, "Eintrag " + n + " ist kein gültiges JSON"); }
      // Form wie beim Lesen erwartet: sonst startet die App mit der importierten Datei nicht mehr (z. B. jobs.json als {})
      const ok = LISTS.includes(n) ? Array.isArray(j) : !!j && typeof j === "object" && !Array.isArray(j);
      if (!ok) throw new BackupError(400, "Eintrag " + n + " hat eine unerwartete Form");
    }
    files[n] = v;
  };
  for (const [n, v] of Object.entries(e.files)) take(n, v, PLAIN);
  let secret = false;
  if (e.secrets && !skipSecrets) {
    if (!password) throw new BackupError(409, "Die Datei enthält verschlüsselte Geheimnisse: Passwort eingeben (oder ohne Geheimnisse importieren)");
    const s = e.secrets;
    if (s.kdf !== "pbkdf2-sha256" || !(s.iter >= 100_000 && s.iter <= 5_000_000)) throw new BackupError(400, "Verschlüsselung unbekannt");
    let plain: ArrayBuffer;
    try { plain = await crypto.subtle.decrypt({ name: "AES-GCM", iv: unb64(s.iv) as any }, await keyOf(password, unb64(s.salt), s.iter), unb64(s.data) as any); }
    catch { throw new BackupError(403, "Passwort stimmt nicht oder die Datei ist beschädigt"); }
    for (const [n, v] of Object.entries(JSON.parse(new TextDecoder().decode(plain)) as Record<string, unknown>)) take(n, v, SECRET);
    secret = true;
  }
  return { files, secret, created: String(e.created || ""), hasSecrets: !!e.secrets } as any;
}

// Schreibt die Dateien; vorhandene werden ersetzt, Geheimnisse nur für den Dienst lesbar
export function applyImport(dir: string, files: Record<string, string>): string[] {
  const done: string[] = [];
  for (const [n, v] of Object.entries(files)) {
    if (!PLAIN.includes(n) && !SECRET.includes(n)) continue;
    const p = join(dir, n);
    writeAtomic(p, v, 0o600, true);
    done.push(n);
  }
  return done;
}
