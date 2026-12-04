import { test, expect } from "bun:test";
import { mkdtempSync, writeFileSync, statSync, existsSync, readFileSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import { voiceProvider, voiceView, saveVoice, keyHint, VoiceError, VOICE_DEFAULT } from "../server/voice.ts";

const dirs = () => {
  const d = mkdtempSync(join(tmpdir(), "voice-"));
  const env = join(d, "env.key");
  return { d, env };
};

test("Ohne Einstellungen: Groq-Vorgabe, Schlüssel aus der Datei des Dienstes", () => {
  const { d, env } = dirs();
  expect(voiceProvider(d, env)).toBeNull();
  writeFileSync(env, "gsk_dienst1234\n");
  expect(voiceProvider(d, env)).toEqual({ ...VOICE_DEFAULT, key: "gsk_dienst1234" });
  expect(voiceView(d, env)).toEqual({ ...VOICE_DEFAULT, keyHint: "gsk_…1234", keySource: "dienst" });
});

test("In der App gespeichert: gilt vor dem Dienst, Schlüssel in eigener Datei mit 600", () => {
  const { d, env } = dirs();
  writeFileSync(env, "gsk_dienst1234");
  saveVoice(d, { baseUrl: "https://api.openai.com/v1/", model: "whisper-1", language: "en", key: " sk-app-abcd9876 " });
  expect(voiceProvider(d, env)).toEqual({ baseUrl: "https://api.openai.com/v1", model: "whisper-1", language: "en", key: "sk-app-abcd9876" });
  expect(voiceView(d, env)).toMatchObject({ keyHint: "sk-a…9876", keySource: "app" });
  expect(statSync(join(d, "voice.key")).mode & 0o777).toBe(0o600);
  // Ohne key bleibt der gespeicherte Schlüssel
  saveVoice(d, { baseUrl: "https://api.openai.com/v1", model: "gpt-4o-transcribe", language: "de" });
  expect(voiceProvider(d, env)!.key).toBe("sk-app-abcd9876");
  // Der Schlüssel steht nie in voice.json
  expect(readFileSync(join(d, "voice.json"), "utf8")).not.toContain("sk-app");
});

test("Schlüssel der App löschen: wieder der aus dem Dienst", () => {
  const { d, env } = dirs();
  writeFileSync(env, "gsk_dienst1234");
  saveVoice(d, { ...VOICE_DEFAULT, key: "gsk_app_00005678" });
  saveVoice(d, { ...VOICE_DEFAULT, clearKey: true });
  expect(existsSync(join(d, "voice.key"))).toBe(false);
  expect(voiceView(d, env)).toMatchObject({ keyHint: "gsk_…1234", keySource: "dienst" });
});

test("Ungültige Eingaben werden abgelehnt", () => {
  const { d } = dirs();
  expect(() => saveVoice(d, { ...VOICE_DEFAULT, baseUrl: "ftp://x" })).toThrow(VoiceError);
  expect(() => saveVoice(d, { ...VOICE_DEFAULT, baseUrl: "keine adresse" })).toThrow(VoiceError);
  expect(() => saveVoice(d, { ...VOICE_DEFAULT, model: "" })).toThrow(VoiceError);
  expect(() => saveVoice(d, { ...VOICE_DEFAULT, language: "deutsch" })).toThrow(VoiceError);
  expect(() => saveVoice(d, { ...VOICE_DEFAULT, key: "mit\nzeile" })).toThrow(VoiceError);
  // Sprache leer heißt: Anbieter erkennt sie selbst
  expect(saveVoice(d, { ...VOICE_DEFAULT, language: "" }).language).toBe("");
});

test("keyHint verrät nur Anfang und Ende", () => {
  expect(keyHint("gsk_abcdefghijklmnop1234")).toBe("gsk_…1234");
  expect(keyHint("kurz")).toBe("…");
});

test("Neue Adresse ohne neuen Schlüssel: gespeicherter Schlüssel weg, der des Dienstes gilt nur für die Vorgabe", () => {
  const { d, env } = dirs();
  writeFileSync(env, "gsk_dienst1234");
  saveVoice(d, { ...VOICE_DEFAULT, key: "gsk_app_00005678" });
  saveVoice(d, { ...VOICE_DEFAULT, baseUrl: "https://fremd.example/v1" });
  expect(existsSync(join(d, "voice.key"))).toBe(false);
  expect(voiceProvider(d, env)).toBeNull();
  saveVoice(d, { ...VOICE_DEFAULT, baseUrl: "https://fremd.example/v1", key: "sk-eigen-1234" });
  expect(voiceProvider(d, env)!.key).toBe("sk-eigen-1234");
});
