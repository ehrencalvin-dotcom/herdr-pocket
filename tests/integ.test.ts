import { test, expect, afterAll } from "bun:test";
import { mkdtempSync, rmSync, statSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import { saveTelegram, telegramOf, telegramView, telegramGroups, saveTelegramGroup, removeTelegramGroup, telegramChatTitle, saveTts, ttsOf, ttsView, talkModel, speech, IntegError } from "../server/integ.ts";

const dir = mkdtempSync(join(tmpdir(), "herdr-integ-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

test("Telegram: Token getrennt mit 600, nach außen nur ein Hinweis", () => {
  expect(telegramOf(dir)).toBeNull();
  expect(() => saveTelegram(dir, { chat: "abc" })).toThrow(IntegError);
  expect(() => saveTelegram(dir, { chat: "123456", token: "falsch" })).toThrow("Bot-Token");
  saveTelegram(dir, { chat: "123456", token: "123456789:AAH-abcdefghijklmnopqrstuvwxyz012" });
  expect(telegramOf(dir)).toEqual({ token: "123456789:AAH-abcdefghijklmnopqrstuvwxyz012", chat: "123456" });
  expect(statSync(join(dir, "telegram.key")).mode & 0o777).toBe(0o600);
  expect(JSON.stringify(telegramView(dir))).not.toContain("abcdefghij");
  // Ohne neues Token bleibt das alte
  saveTelegram(dir, { chat: "-100123456" });
  expect(telegramOf(dir)!.chat).toBe("-100123456");
});

test("Stimme: Vorgaben, Speichern, Modell fürs Gespräch, Aufruf von /audio/speech", async () => {
  expect(ttsOf(dir)).toBeNull();
  expect(ttsView(dir)).toMatchObject({ model: "gpt-4o-mini-tts", voice: "marin", talkModel: "sonnet", keyHint: null });
  expect(() => saveTts(dir, { talkModel: "gpt" })).toThrow("Modell");
  saveTts(dir, { voice: "cedar", talkModel: "haiku", key: "sk-test-1234567890" });
  expect(talkModel(dir)).toBe("haiku");
  const t = ttsOf(dir)!;
  expect(t).toMatchObject({ voice: "cedar", key: "sk-test-1234567890" });
  let got: any;
  const r = await speech(t, "Hallo", (async (u: string, o: any) => { got = [u, o.headers.authorization, JSON.parse(o.body)]; return new Response("mp3", { headers: { "content-type": "audio/mpeg" } }); }) as any);
  expect(await r.text()).toBe("mp3");
  expect(got[0]).toBe("https://api.openai.com/v1/audio/speech");
  expect(got[1]).toBe("Bearer sk-test-1234567890");
  expect(got[2]).toMatchObject({ model: "gpt-4o-mini-tts", voice: "cedar", input: "Hallo", response_format: "mp3" });
  await expect(speech(t, "x", (async () => Response.json({ error: { message: "Invalid key" } }, { status: 401 })) as any)).rejects.toThrow("Invalid key");
  saveTts(dir, { clearKey: true });
  expect(ttsOf(dir)).toBeNull();
});

test("Telegram-Gruppen: alte Chat-ID steht mit in der Liste, erste Gruppe wird Standard, Entfernen wählt neuen Standard", async () => {
  const d2 = mkdtempSync(join(tmpdir(), "herdr-tg-"));
  saveTelegramGroup(d2, { id: "-1100", title: "Erste" });
  expect(telegramView(d2)).toMatchObject({ chat: "-1100", groups: [{ id: "-1100", title: "Erste" }] });
  saveTelegramGroup(d2, { id: "-2200", title: "Zweite" });
  saveTelegramGroup(d2, { id: "-1100", title: "Erste neu" });
  expect(telegramGroups(d2)).toEqual([{ id: "-1100", title: "Erste neu" }, { id: "-2200", title: "Zweite" }]);
  saveTelegram(d2, { chat: "-2200" });
  expect(telegramView(d2).chat).toBe("-2200");
  // Token speichern ohne chat lässt den Standard stehen
  saveTelegram(d2, { token: "123456789:AAH-abcdefghijklmnopqrstuvwxyz012" });
  expect(telegramOf(d2)!.chat).toBe("-2200");
  removeTelegramGroup(d2, "-2200");
  expect(telegramView(d2)).toMatchObject({ chat: "-1100", groups: [{ id: "-1100", title: "Erste neu" }] });
  expect(() => saveTelegramGroup(d2, { id: "abc", title: "x" })).toThrow(IntegError);
  // Ältere Einrichtung: nur chat in telegram.json
  const d3 = mkdtempSync(join(tmpdir(), "herdr-tg-"));
  saveTelegram(d3, { chat: "-5119708328" });
  expect(telegramGroups(d3)).toEqual([{ id: "-5119708328", title: "" }]);
  rmSync(d2, { recursive: true, force: true }); rmSync(d3, { recursive: true, force: true });
});

test("Telegram: Gruppenname über getChat, Fehler wenn der Bot kein Mitglied ist", async () => {
  const urls: string[] = [];
  const ok = (async (u: string) => { urls.push(u); return new Response(JSON.stringify({ ok: true, result: { type: "group", title: "JackDennialsNotifications" } })); }) as any;
  expect(await telegramChatTitle("T", "-5119708328", ok)).toBe("JackDennialsNotifications");
  expect(urls[0]).toBe("https://api.telegram.org/botT/getChat?chat_id=-5119708328");
  const bad = (async () => new Response(JSON.stringify({ ok: false, description: "Bad Request: chat not found" }), { status: 400 })) as any;
  await expect(telegramChatTitle("T", "-1", bad)).rejects.toThrow("nicht Mitglied (Bad Request: chat not found)");
});

test("Stimme: neue Adresse ohne neuen Schlüssel verwirft den alten", () => {
  const d = mkdtempSync(join(tmpdir(), "tts-"));
  try {
    saveTts(d, { key: "sk-test-1234567890" });
    saveTts(d, { voice: "cedar" });
    expect(ttsOf(d)!.key).toBe("sk-test-1234567890");
    saveTts(d, { baseUrl: "https://fremd.example/v1" });
    expect(ttsOf(d)).toBeNull();
    saveTts(d, { baseUrl: "https://fremd.example/v1", key: "sk-neu-1234567890" });
    expect(ttsOf(d)!.key).toBe("sk-neu-1234567890");
  } finally { rmSync(d, { recursive: true, force: true }); }
});
