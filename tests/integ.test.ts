import { test, expect, afterAll } from "bun:test";
import { mkdtempSync, rmSync, statSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import { saveTelegram, telegramOf, telegramView, saveTts, ttsOf, ttsView, talkModel, speech, IntegError } from "../server/integ.ts";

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
