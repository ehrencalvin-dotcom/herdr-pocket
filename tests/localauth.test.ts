import { test, expect } from "bun:test";
import { mkdtempSync, statSync, readFileSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import { createHash } from "crypto";
import { LocalAuth, base32, unbase32, totpCode, totpMatch, SESSION_COOKIE } from "../server/localauth.ts";

const ORIGIN = "https://herdr.example.com";
const b64u = (b: Uint8Array | ArrayBuffer) => Buffer.from(b as any).toString("base64url");
const sha = (b: Uint8Array | string) => new Uint8Array(createHash("sha256").update(b).digest());
const req = (token = "") => new Request(ORIGIN + "/", { headers: token ? { cookie: "a=b; " + SESSION_COOKIE + "=" + token } : {} });
function make() { let t = 1_700_000_000_000; const a = new LocalAuth(mkdtempSync(join(tmpdir(), "auth-")), ORIGIN, () => t); return { a, tick: (ms: number) => { t += ms; }, now: () => t }; }

test("TOTP: Testwert aus RFC 6238, Base32 hin und zurück, Code nur einmal gültig", () => {
  const secret = base32(new TextEncoder().encode("12345678901234567890"));
  expect(secret).toBe("GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ");
  expect(Buffer.from(unbase32(secret)).toString()).toBe("12345678901234567890");
  expect(totpCode(secret, 1)).toBe("287082");          // T = 59 s
  expect(totpCode(secret, 37037036)).toBe("081804");   // T = 1111111109 s
  expect(totpMatch(secret, "287082", 59_000)).toBe(1);
  expect(totpMatch(secret, "287082", 89_000)).toBe(1); // eine Periode später noch gültig
  expect(totpMatch(secret, "287082", 59_000, 1)).toBe(-1); // schon benutzt
  expect(totpMatch(secret, "287082", 200_000)).toBe(-1);
});

test("Passwort: mindestens 10 Zeichen, Hash statt Klartext, Datei nur für den Dienst lesbar", async () => {
  const { a } = make();
  await expect(a.setPassword("kurz")).rejects.toThrow("mindestens 10");
  await a.setPassword("ein langes passwort");
  const p = join((a as any).dir, "auth.json");
  expect(readFileSync(p, "utf8")).not.toContain("ein langes passwort");
  expect(statSync(p).mode & 0o777).toBe(0o600);
  await expect(a.setPassword("noch ein neues pw", "falsch!!!!")).rejects.toThrow("Bisheriges Passwort");
  await a.setPassword("noch ein neues pw", "ein langes passwort");
  await expect(a.login("ein langes passwort", undefined, undefined, "")).rejects.toThrow("Passwort stimmt nicht");
});

test("Anmeldung mit Passwort und TOTP: Ticket nach dem Passwort, Sitzung erst mit Code; Abmelden", async () => {
  const { a, now, tick } = make();
  await a.setPassword("ein langes passwort");
  const { secret } = a.totpStart();
  expect(() => a.totpConfirm("000000")).toThrow("Code stimmt nicht");
  a.totpConfirm(totpCode(secret, Math.floor(now() / 30_000)));
  tick(30_000);
  const r1 = await a.login("ein langes passwort", undefined, undefined, "Handy");
  expect(r1.token).toBeUndefined();
  await expect(a.login("", "123456", r1.ticket, "")).rejects.toThrow("Code stimmt nicht");
  const r2 = await a.login("", totpCode(secret, Math.floor(now() / 30_000)), r1.ticket, "Handy");
  expect(a.check(req(r2.token))).toBe(true);
  expect(a.check(req("falsch"))).toBe(false);
  expect(a.cookie(r2.token!)).toContain("HttpOnly; SameSite=Lax; Max-Age=2592000; Secure");
  a.logout(req(r2.token));
  expect(a.check(req(r2.token))).toBe(false);
  // Sitzungsdatei enthält nur Hashes
  expect(readFileSync(join((a as any).dir, "auth-sessions.json"), "utf8")).not.toContain(r2.token!);
});

test("Sitzung läuft 30 Tage nach der letzten Nutzung ab", async () => {
  const { a, tick } = make();
  await a.setPassword("ein langes passwort");
  const { token } = await a.login("ein langes passwort", undefined, undefined, "");
  tick(20 * 86400_000); expect(a.check(req(token))).toBe(true);
  tick(20 * 86400_000); expect(a.check(req(token))).toBe(true);
  tick(31 * 86400_000); expect(a.check(req(token))).toBe(false);
});

test("Gegen Durchprobieren: nach vielen Fehlversuchen gesperrt, auch das richtige Passwort", async () => {
  const { a, tick } = make();
  await a.setPassword("ein langes passwort");
  for (let i = 0; i < 20; i++) { await a.login("falsch", undefined, undefined, "").catch(() => {}); tick(30_000); }
  await expect(a.login("ein langes passwort", undefined, undefined, "")).rejects.toThrow("Zu viele Fehlversuche");
  tick(16 * 60_000);
  expect((await a.login("ein langes passwort", undefined, undefined, "")).token).toBeTruthy();
});

// Ein Passkey wie vom Browser: ECDSA P-256, Signatur als DER über authenticatorData + SHA-256(clientDataJSON)
async function device() {
  const kp = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
  const spki = new Uint8Array(await crypto.subtle.exportKey("spki", kp.publicKey));
  const ad = (flags: number, count: number) => { const b = new Uint8Array(37); b.set(sha("herdr.example.com")); b[32] = flags; new DataView(b.buffer).setUint32(33, count); return b; };
  const cd = (type: string, challenge: string, origin = ORIGIN) => new TextEncoder().encode(JSON.stringify({ type, challenge, origin }));
  const der = (raw: Uint8Array) => {
    const int = (v: Uint8Array) => { let i = 0; while (i < 31 && v[i] === 0) i++; v = v.slice(i); if (v[0] & 0x80) v = new Uint8Array([0, ...v]); return [2, v.length, ...v]; };
    const body = [...int(raw.slice(0, 32)), ...int(raw.slice(32))]; return new Uint8Array([0x30, body.length, ...body]);
  };
  return {
    id: b64u(crypto.getRandomValues(new Uint8Array(20))), spki,
    create: (challenge: string, flags = 5) => ({ clientDataJSON: b64u(cd("webauthn.create", challenge)), authenticatorData: b64u(ad(flags, 0)), publicKey: b64u(spki), alg: -7 }),
    async get(challenge: string, count = 0, origin = ORIGIN) {
      const c = cd("webauthn.get", challenge, origin), a = ad(5, count);
      const data = new Uint8Array(a.length + 32); data.set(a); data.set(sha(c), a.length);
      const sig = new Uint8Array(await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, kp.privateKey, data));
      return { clientDataJSON: b64u(c), authenticatorData: b64u(a), signature: b64u(der(sig)) };
    },
  };
}

test("Passkey: einrichten, damit allein anmelden, Fremde und Wiederholungen abgelehnt", async () => {
  const { a } = make();
  await a.setPassword("ein langes passwort");
  const d = await device();
  const opt = a.registerOptions();
  expect(opt.rp.id).toBe("herdr.example.com");
  expect(opt.authenticatorSelection.userVerification).toBe("required");
  expect(() => a.register({ id: d.id, ...d.create(opt.challenge, 1) })).toThrow("ohne Bestätigung");
  const opt2 = a.registerOptions();
  a.register({ id: d.id, ...d.create(opt2.challenge), name: "Pixel" });
  expect(a.status().passkeys.map(p => p.name)).toEqual(["Pixel"]);

  const c = a.challenge();
  const resp = await d.get(c);
  const token = await a.passkeyLogin({ id: d.id, ...resp }, "Handy");
  expect(a.check(req(token))).toBe(true);
  // dieselbe Antwort noch einmal: Anfrage verbraucht
  await expect(a.passkeyLogin({ id: d.id, ...resp }, "")).rejects.toThrow("abgelaufen");
  // falsche Adresse
  await expect(a.passkeyLogin({ id: d.id, ...(await d.get(a.challenge(), 0, "https://boese.example.com")) }, "")).rejects.toThrow("anderen Adresse");
  // anderer Schlüssel mit derselben Kennung
  const other = await device();
  await expect(a.passkeyLogin({ id: d.id, ...(await other.get(a.challenge())) }, "")).rejects.toThrow("Signatur");
  // Zähler muss steigen, sobald das Gerät zählt
  await a.passkeyLogin({ id: d.id, ...(await d.get(a.challenge(), 5)) }, "");
  await expect(a.passkeyLogin({ id: d.id, ...(await d.get(a.challenge(), 5)) }, "")).rejects.toThrow("Zähler");
  a.removePasskey(d.id);
  await expect(a.passkeyLogin({ id: d.id, ...(await d.get(a.challenge(), 9)) }, "")).rejects.toThrow("nicht eingetragen");
});

test("Gegen Aussperren: Fehlversuche einer Adresse sperren eine andere nicht", async () => {
  const { a, tick } = make();
  await a.setPassword("ein langes passwort");
  for (let i = 0; i < 20; i++) { await a.login("falsch", undefined, undefined, "", "6.6.6.6").catch(() => {}); tick(30_000); }
  await expect(a.login("ein langes passwort", undefined, undefined, "", "6.6.6.6")).rejects.toThrow("Zu viele Fehlversuche");
  expect((await a.login("ein langes passwort", undefined, undefined, "", "1.2.3.4")).token).toBeTruthy();
});

test("Passkey-Anfragen ohne Anmeldung: eine Flut verdrängt die Challenge des Besitzers nicht, der Server merkt sich nichts dafür", async () => {
  const { a, tick } = make();
  await a.setPassword("ein langes passwort");
  const d = await device();
  a.register({ id: d.id, ...d.create(a.registerOptions().challenge), name: "Pixel" });
  const mine = a.challenge();
  for (let i = 0; i < 5000; i++) a.challenge();
  expect(a.openChallenges()).toBe(0);
  expect(await a.passkeyLogin({ id: d.id, ...(await d.get(mine, 2)) }, "Handy")).toBeTruthy();
  // verbraucht: kein zweites Mal
  await expect(a.passkeyLogin({ id: d.id, ...(await d.get(mine, 3)) }, "")).rejects.toThrow("abgelaufen");
  // gefälscht oder zu alt: abgelehnt
  const forged = mine.slice(0, -2) + (mine.endsWith("AA") ? "BB" : "AA");
  await expect(a.passkeyLogin({ id: d.id, ...(await d.get(forged, 4)) }, "")).rejects.toThrow("abgelaufen");
  const old = a.challenge(); tick(6 * 60_000);
  await expect(a.passkeyLogin({ id: d.id, ...(await d.get(old, 5)) }, "")).rejects.toThrow("abgelaufen");
}, 30_000);

test("Passwort ändern beendet alle anderen Sitzungen, die eigene bleibt", async () => {
  const { a } = make();
  await a.setPassword("ein langes passwort");
  const t1 = (await a.login("ein langes passwort", undefined, undefined, "")).token!;
  const t2 = (await a.login("ein langes passwort", undefined, undefined, "")).token!;
  await a.setPassword("ein neues langes passwort", "ein langes passwort", req(t1));
  expect(a.check(req(t1))).toBe(true);
  expect(a.check(req(t2))).toBe(false);
});

test("Gegen Durchprobieren mit wechselnden Adressen: höchstens 60 Fehlversuche in 15 Minuten insgesamt", async () => {
  const { a, tick } = make();
  await a.setPassword("ein langes passwort");
  for (let i = 0; i < 60; i++) { await a.login("falsch", undefined, undefined, "", "10.0.0." + i).catch(() => {}); tick(1000); }
  await expect(a.login("ein langes passwort", undefined, undefined, "", "10.9.9.9")).rejects.toThrow("Zu viele Fehlversuche");
}, 60_000);

test("Je Adresse genügen 10 Fehlversuche für die Sperre", async () => {
  const { a, tick } = make();
  await a.setPassword("ein langes passwort");
  for (let i = 0; i < 10; i++) { await a.login("falsch", undefined, undefined, "", "6.6.6.7").catch(() => {}); tick(1000); }
  await expect(a.login("ein langes passwort", undefined, undefined, "", "6.6.6.7")).rejects.toThrow("Zu viele Fehlversuche");
});

test("Gegen Aussperren des Besitzers: bei aktiver Bremse geht Passwort mit Code und Passkey trotzdem, nur Passwort nicht", async () => {
  const { a, tick, now } = make();
  (a as any).blockedDelayMs = 0;
  await a.setPassword("ein langes passwort");
  const { secret } = a.totpStart();
  a.totpConfirm(totpCode(secret, Math.floor(now() / 30_000)));
  const d = await device();
  a.register({ id: d.id, ...d.create(a.registerOptions().challenge), name: "Pixel" });
  for (let i = 0; i < 60; i++) { await a.login("falsch", undefined, undefined, "", "10.1.0." + i).catch(() => {}); tick(1000); }
  tick(31_000);
  // nur Passwort (Schritt 1): weiter gesperrt
  await expect(a.login("ein langes passwort", undefined, undefined, "", "10.9.9.9")).rejects.toThrow("Zu viele Fehlversuche");
  // Passwort und Code zusammen: geht
  const r = await a.login("ein langes passwort", totpCode(secret, Math.floor(now() / 30_000)), undefined, "Handy", "10.9.9.9");
  expect(r.token).toBeTruthy();
  // falscher Code bei Bremse: abgelehnt
  tick(31_000);
  await expect(a.login("ein langes passwort", "000000", undefined, "", "10.9.9.9")).rejects.toThrow();
  // Passkey: nie gebremst
  const token = await a.passkeyLogin({ id: d.id, ...(await d.get(a.challenge(), 3)) }, "Handy", "10.9.9.9");
  expect(token).toBeTruthy();
}, 60_000);

async function blockedWithTotp(delay = 0) {
  const m = make();
  (m.a as any).blockedDelayMs = delay;
  await m.a.setPassword("ein langes passwort");
  const { secret } = m.a.totpStart();
  m.a.totpConfirm(totpCode(secret, Math.floor(m.now() / 30_000)));
  m.tick(31_000);
  for (let i = 0; i < 60; i++) { await m.a.login("falsch", undefined, undefined, "", "10.2.0." + i).catch(() => {}); }
  const code = () => totpCode(secret, Math.floor(m.now() / 30_000));
  return { ...m, code };
}

test("Bremse ohne Orakel: falsches Passwort und falscher Code ergeben dieselbe Meldung", async () => {
  const { a } = await blockedWithTotp();
  const e1: any = await a.login("falsch", "123456", undefined, "", "9.9.9.9").catch(e => e);
  const e2: any = await a.login("ein langes passwort", "123456", undefined, "", "9.9.9.9").catch(e => e);
  expect(e1.message).toBe("Passwort oder Code stimmt nicht");
  expect(e2.message).toBe("Passwort oder Code stimmt nicht");
}, 60_000);

test("Bremse: richtiger Code mit falschem Passwort verbraucht den Code", async () => {
  const { a, code } = await blockedWithTotp();
  const c = code();
  await expect(a.login("falsch", c, undefined, "", "9.9.9.9")).rejects.toThrow("Passwort oder Code stimmt nicht");
  await expect(a.login("ein langes passwort", c, undefined, "", "9.9.9.9")).rejects.toThrow("Passwort oder Code stimmt nicht");
}, 60_000);

test("Bremse: gesperrte Versuche laufen nacheinander, die Pause begrenzt wirklich die Rate", async () => {
  const { a } = await blockedWithTotp(150);
  const t0 = Date.now();
  await Promise.all(Array.from({ length: 10 }, () => a.login("falsch", "123456", undefined, "", "9.9.9.9").catch(() => {})));
  expect(Date.now() - t0).toBeGreaterThanOrEqual(10 * 150 - 20);
}, 60_000);

test("Bremse nach dem Passwort-Schritt: Ticket mit Code geht trotzdem", async () => {
  const m = make();
  (m.a as any).blockedDelayMs = 0;
  await m.a.setPassword("ein langes passwort");
  const { secret } = m.a.totpStart();
  m.a.totpConfirm(totpCode(secret, Math.floor(m.now() / 30_000)));
  m.tick(31_000);
  const r1 = await m.a.login("ein langes passwort", undefined, undefined, "", "9.9.9.9");
  for (let i = 0; i < 60; i++) { await m.a.login("falsch", undefined, undefined, "", "10.3.0." + i).catch(() => {}); }
  const r2 = await m.a.login("", totpCode(secret, Math.floor(m.now() / 30_000)), r1.ticket, "Handy", "9.9.9.9");
  expect(r2.token).toBeTruthy();
}, 60_000);

test("Derselbe Code in zwei parallelen Anmeldungen ergibt nur eine Sitzung", async () => {
  const m = make();
  await m.a.setPassword("ein langes passwort");
  const { secret } = m.a.totpStart();
  m.a.totpConfirm(totpCode(secret, Math.floor(m.now() / 30_000)));
  m.tick(31_000);
  const c = totpCode(secret, Math.floor(m.now() / 30_000));
  const rs = await Promise.allSettled([m.a.login("ein langes passwort", c, undefined, "", "1.1.1.1"), m.a.login("ein langes passwort", c, undefined, "", "1.1.1.2")]);
  expect(rs.filter(r => r.status === "fulfilled").length).toBe(1);
}, 60_000);

test("Sperre ohne TOTP: Meldung ohne Hinweis auf den Code, Fehler trägt totp=false", async () => {
  const m = make();
  await m.a.setPassword("ein langes passwort");
  for (let i = 0; i < 10; i++) await m.a.login("falsch", undefined, undefined, "", "5.5.5.5").catch(() => {});
  const e: any = await m.a.login("ein langes passwort", "123456", undefined, "", "5.5.5.5").catch(e => e);
  expect(e.status).toBe(429);
  expect(e.message).not.toContain("Code");
  expect(e.totp).toBe(false);
});

test("Bremse: höchstens 10 gesperrte Versuche warten, weitere sofort abgelehnt (keine endlose Warteschlange)", async () => {
  const { a } = await blockedWithTotp(100);
  const rs = await Promise.all(Array.from({ length: 15 }, () => a.login("falsch", "123456", undefined, "", "9.9.9.9").then(() => 0, (e: any) => e.status)));
  expect(rs.filter(s => s === 429).length).toBe(5);
  expect(rs.filter(s => s === 401).length).toBe(10);
}, 60_000);
