import { test, expect } from "bun:test";
import { mkdtempSync, writeFileSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import { audioName, readKey, transcribe, TranscribeError, isSilence, sniffAudio } from "../server/transcribe.ts";

const G = { baseUrl: "https://api.groq.com/openai/v1", model: "whisper-large-v3-turbo", language: "de" };
const P = (key: string) => ({ ...G, key });

test("audioName: Endung passend zum Format der Aufnahme", () => {
  expect(audioName("audio/webm;codecs=opus")).toBe("aufnahme.webm");
  expect(audioName("audio/mp4")).toBe("aufnahme.mp4");
  expect(audioName("audio/x-m4a")).toBe("aufnahme.m4a");
  expect(audioName("audio/ogg")).toBe("aufnahme.ogg");
  expect(audioName("audio/wav")).toBe("aufnahme.wav");
  expect(audioName("audio/mpeg")).toBe("aufnahme.mp3");
  expect(audioName("video/mp4")).toBe("aufnahme.mp4");
  expect(audioName("image/png")).toBeNull();
  expect(audioName("")).toBeNull();
});

test("readKey: Datei fehlt oder leer ergibt null, sonst den Schlüssel ohne Leerzeichen", () => {
  const d = mkdtempSync(join(tmpdir(), "tr-"));
  expect(readKey(undefined)).toBeNull();
  expect(readKey(join(d, "fehlt"))).toBeNull();
  writeFileSync(join(d, "leer"), "  \n");
  expect(readKey(join(d, "leer"))).toBeNull();
  writeFileSync(join(d, "k"), "gsk_abc\n");
  expect(readKey(join(d, "k"))).toBe("gsk_abc");
});

test("transcribe: schickt die Aufnahme an Groq Whisper und liefert den Text", async () => {
  let seen: { url: string; auth: string | null; form: FormData } | null = null;
  const fake = (async (url: string, init: any) => {
    seen = { url, auth: new Headers(init.headers).get("authorization"), form: init.body };
    return new Response(JSON.stringify({ text: "  Hallo Claude, mach einen Commit.  " }), { headers: { "content-type": "application/json" } });
  }) as any;
  const blob = new Blob([new Uint8Array([1, 2, 3])], { type: "audio/mp4" });
  expect(await transcribe(blob, P("gsk_abc"), fake)).toBe("Hallo Claude, mach einen Commit.");
  expect(seen!.url).toBe("https://api.groq.com/openai/v1/audio/transcriptions");
  expect(seen!.auth).toBe("Bearer gsk_abc");
  expect(seen!.form.get("model")).toBe("whisper-large-v3-turbo");
  expect(seen!.form.get("language")).toBe("de");
  const f = seen!.form.get("file") as File;
  expect(f.name).toBe("aufnahme.mp4");
  expect(f.size).toBe(3);
});

test("transcribe: Fehler von Groq wird zu einer verständlichen Meldung", async () => {
  const blob = new Blob([new Uint8Array([1])], { type: "audio/webm" });
  const err = (status: number, body: any) => (async () => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } })) as any;
  await expect(transcribe(blob, P("k"), err(401, { error: { message: "Invalid API Key" } }))).rejects.toThrow("api.groq.com lehnt den Schlüssel ab");
  await expect(transcribe(blob, P("k"), err(429, { error: { message: "Rate limit" } }))).rejects.toThrow("api.groq.com: zu viele Anfragen");
  await expect(transcribe(blob, P("k"), err(400, { error: { message: "file is empty" } }))).rejects.toThrow("file is empty");
  const down = (async () => { throw new Error("ECONNREFUSED"); }) as any;
  await expect(transcribe(blob, P("k"), down)).rejects.toBeInstanceOf(TranscribeError);
});

test("transcribe: unbekanntes Format wird gar nicht erst geschickt", async () => {
  let called = false;
  const fake = (async () => { called = true; return new Response("{}"); }) as any;
  await expect(transcribe(new Blob([new Uint8Array([1])], { type: "image/png" }), P("k"), fake)).rejects.toThrow("Unbekanntes Audioformat");
  expect(called).toBe(false);
});

test("isSilence: Whisper-Floskeln bei Stille gelten als nichts gesagt, echte Sätze nicht", () => {
  for (const t of ["Vielen Dank.", " vielen dank! ", "Untertitel im Auftrag des ZDF, 2017", "Untertitelung des ZDF für funk, 2017", "Danke fürs Zuschauen!", "Bis zum nächsten Mal.", "Tschüss.", "", "..."]) expect(isSilence(t)).toBe(true);
  for (const t of ["Vielen Dank, mach jetzt den Commit.", "Bitte die README anpassen", "Danke"]) expect(isSilence(t)).toBe(false);
});

test("transcribe: Stille ergibt leeren Text", async () => {
  const fake = (async () => new Response(JSON.stringify({ text: " Vielen Dank." }), { headers: { "content-type": "application/json" } })) as any;
  expect(await transcribe(new Blob([new Uint8Array([1])], { type: "audio/mp4" }), P("k"), fake)).toBe("");
});

const bytes = (...p: (number | string)[]) => new Uint8Array(p.flatMap(x => typeof x === "string" ? [...x].map(c => c.charCodeAt(0)) : [x]));
test("sniffAudio: Format an den ersten Bytes, unabhängig vom gemeldeten Typ", () => {
  expect(sniffAudio(bytes(0x1a, 0x45, 0xdf, 0xa3, 0, 0))).toBe("webm");
  expect(sniffAudio(bytes(0, 0, 0, 0x1c, "ftypM4A ", 0))).toBe("m4a");
  expect(sniffAudio(bytes(0, 0, 0, 0x1c, "ftypisom"))).toBe("mp4");
  expect(sniffAudio(bytes("OggS", 0, 2))).toBe("ogg");
  expect(sniffAudio(bytes("RIFF", 0, 0, 0, 0, "WAVE"))).toBe("wav");
  expect(sniffAudio(bytes("ID3", 4, 0))).toBe("mp3");
  expect(sniffAudio(bytes("fLaC", 0))).toBe("flac");
  expect(sniffAudio(bytes(0xff, 0xf1, 0x50))).toBe("m4a");
  expect(sniffAudio(bytes(0x89, "PNG"))).toBeNull();
});

test("transcribe: Typ fehlt (Bun verliert ihn beim Formular ohne Dateiendung), Format kommt aus den Bytes", async () => {
  let name = "";
  const fake = (async (_u: string, init: any) => { name = (init.body.get("file") as File).name; return new Response(JSON.stringify({ text: "Hallo" }), { headers: { "content-type": "application/json" } }); }) as any;
  expect(await transcribe(new Blob([bytes(0, 0, 0, 0x1c, "ftypisom", 0, 0)]), P("k"), fake)).toBe("Hallo");
  expect(name).toBe("aufnahme.mp4");
  await expect(transcribe(new Blob([bytes(0x89, "PNG", 0, 0, 0, 0, 0, 0, 0, 0)]), P("k"), fake)).rejects.toThrow("Unbekanntes Audioformat");
});

test("transcribe: anderer Anbieter, Modell und Sprache aus den Einstellungen", async () => {
  let url = "", form: FormData | null = null;
  const fake = (async (u: string, init: any) => { url = u; form = init.body; return new Response(JSON.stringify({ text: "Hello" }), { headers: { "content-type": "application/json" } }); }) as any;
  const blob = new Blob([new Uint8Array([1])], { type: "audio/webm" });
  expect(await transcribe(blob, { baseUrl: "https://api.openai.com/v1/", model: "whisper-1", language: "en", key: "sk-x" }, fake)).toBe("Hello");
  expect(url).toBe("https://api.openai.com/v1/audio/transcriptions");
  expect(form!.get("model")).toBe("whisper-1");
  expect(form!.get("language")).toBe("en");
  // Sprache leer: Anbieter erkennt sie selbst, Feld fällt weg
  await transcribe(blob, { ...G, language: "", key: "k" }, fake);
  expect(form!.get("language")).toBeNull();
});
