// Eigene Anmeldung ohne Cloudflare: Passwort plus Code aus einer Authenticator-App (TOTP), oder ein Passkey allein
// (Passkeys verlangen Fingerabdruck, Gesicht oder Geräte-PIN, sind also schon zwei Faktoren). Ein Konto, kein Benutzername.
// Gespeichert im Zustandsordner, nur für den Dienst lesbar: auth.json (Passwort-Hash, TOTP-Geheimnis, öffentliche
// Schlüssel der Passkeys) und auth-sessions.json (nur SHA-256 der Sitzungs-Tokens).
import { readFileSync, writeFileSync, renameSync, chmodSync } from "fs";
import { join } from "path";
import { createHmac, createHash, randomBytes, timingSafeEqual } from "crypto";
import { LoginThrottle } from "./security.ts";

// totp: bei Sperre (429), ob Passwort mit Code als Ausweg geht (die Anmeldeseite zeigt dann das Code-Feld)
export class AuthError extends Error { constructor(public status: number, msg: string, public totp?: boolean) { super(msg); } }

export type Passkey = { id: string; key: string; alg: number; name: string; created: number; used: number; count: number };
type Store = { pass: string; totp?: { secret: string; last: number }; passkeys: Passkey[] };
type Sess = { created: number; seen: number; ua: string };

export const SESSION_COOKIE = "herdr_session";
const SESSION_DAYS = 30;
const CHALLENGE_MS = 5 * 60_000;

// ---------- Hilfen ----------
const b64u = (b: Uint8Array | Buffer) => Buffer.from(b).toString("base64url");
const unb64u = (s: string) => new Uint8Array(Buffer.from(String(s || ""), "base64url"));
const sha256 = (b: Uint8Array | string) => new Uint8Array(createHash("sha256").update(b).digest());
const sameBytes = (a: Uint8Array, b: Uint8Array) => a.length === b.length && timingSafeEqual(a, b);

// ---------- TOTP (RFC 6238, SHA-1, 6 Stellen, 30 s) ----------
const B32 = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
export function base32(b: Uint8Array): string {
  let bits = 0, v = 0, out = "";
  for (const x of b) { v = (v << 8) | x; bits += 8; while (bits >= 5) { out += B32[(v >>> (bits - 5)) & 31]; bits -= 5; } }
  if (bits) out += B32[(v << (5 - bits)) & 31];
  return out;
}
export function unbase32(s: string): Uint8Array {
  const out: number[] = []; let bits = 0, v = 0;
  for (const c of s.toUpperCase().replace(/[\s=]/g, "")) {
    const i = B32.indexOf(c); if (i < 0) throw new Error("kein Base32");
    v = (v << 5) | i; bits += 5;
    if (bits >= 8) { out.push((v >>> (bits - 8)) & 255); bits -= 8; }
  }
  return new Uint8Array(out);
}
export function totpCode(secret: string, counter: number): string {
  const msg = Buffer.alloc(8); msg.writeBigUInt64BE(BigInt(counter));
  const h = createHmac("sha1", Buffer.from(unbase32(secret))).update(msg).digest();
  const o = h[h.length - 1] & 15;
  return String((h.readUInt32BE(o) & 0x7fffffff) % 1_000_000).padStart(6, "0");
}
// Zähler des passenden Codes (eine Periode Spielraum je Richtung), sonst -1. Ein Code gilt nur einmal (> last).
export function totpMatch(secret: string, code: string, now: number, last = -1): number {
  if (!/^\d{6}$/.test(code)) return -1;
  const c = Math.floor(now / 30_000);
  for (const k of [c, c - 1, c + 1]) if (k > last && sameBytes(Buffer.from(totpCode(secret, k)), Buffer.from(code))) return k;
  return -1;
}
export function totpUri(secret: string, label: string): string {
  return "otpauth://totp/" + encodeURIComponent("herdr:" + label) + "?secret=" + secret + "&issuer=herdr&algorithm=SHA1&digits=6&period=30";
}

// ---------- WebAuthn (Passkeys) ----------
type ClientData = { type: string; challenge: string; origin: string };
function clientData(json: Uint8Array, type: string, challenge: string, origin: string): ClientData {
  let c: ClientData;
  try { c = JSON.parse(new TextDecoder().decode(json)); } catch { throw new AuthError(400, "Passkey-Antwort unlesbar"); }
  if (c.type !== type) throw new AuthError(400, "Passkey-Antwort hat den falschen Typ");
  if (c.challenge !== challenge) throw new AuthError(400, "Passkey-Anfrage abgelaufen, bitte noch einmal");
  if (c.origin !== origin) throw new AuthError(400, "Passkey gehört zu einer anderen Adresse");
  return c;
}
// authenticatorData: 32 Bytes RP-ID-Hash, 1 Byte Flags (UP 0x01, UV 0x04), 4 Bytes Zähler
function authData(ad: Uint8Array, rpId: string): { count: number } {
  if (ad.length < 37) throw new AuthError(400, "Passkey-Antwort zu kurz");
  if (!sameBytes(ad.slice(0, 32), sha256(rpId))) throw new AuthError(400, "Passkey gehört zu einer anderen Adresse");
  const flags = ad[32];
  if (!(flags & 0x01) || !(flags & 0x04)) throw new AuthError(400, "Passkey ohne Bestätigung (Fingerabdruck, Gesicht oder PIN)");
  return { count: new DataView(ad.buffer, ad.byteOffset + 33, 4).getUint32(0) };
}
// ECDSA-Signaturen kommen als DER, WebCrypto will r und s mit je 32 Bytes
function derToRaw(der: Uint8Array): Uint8Array {
  let i = 2; if (der[0] !== 0x30) throw new AuthError(400, "Signatur unlesbar");
  if (der[1] & 0x80) i += der[1] & 0x7f;
  const part = () => {
    if (der[i] !== 0x02) throw new AuthError(400, "Signatur unlesbar");
    const len = der[i + 1]; let v = der.slice(i + 2, i + 2 + len); i += 2 + len;
    while (v.length > 32 && v[0] === 0) v = v.slice(1);
    const out = new Uint8Array(32); out.set(v, 32 - v.length); return out;
  };
  const r = part(), s = part(), out = new Uint8Array(64); out.set(r); out.set(s, 32); return out;
}
async function verifySig(pk: Passkey, dataIn: Uint8Array, sigIn: Uint8Array): Promise<boolean> {
  const data = dataIn as unknown as ArrayBuffer, sig = sigIn as unknown as ArrayBuffer;
  const spki = unb64u(pk.key) as unknown as ArrayBuffer;
  if (pk.alg === -7) {
    const k = await crypto.subtle.importKey("spki", spki, { name: "ECDSA", namedCurve: "P-256" }, false, ["verify"]);
    return crypto.subtle.verify({ name: "ECDSA", hash: "SHA-256" }, k, derToRaw(sigIn) as unknown as ArrayBuffer, data);
  }
  if (pk.alg === -257) {
    const k = await crypto.subtle.importKey("spki", spki, { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["verify"]);
    return crypto.subtle.verify("RSASSA-PKCS1-v1_5", k, sig, data);
  }
  if (pk.alg === -8) {
    const k = await crypto.subtle.importKey("spki", spki, { name: "Ed25519" }, false, ["verify"]);
    return crypto.subtle.verify("Ed25519", k, sig, data);
  }
  return false;
}

// ---------- Konto ----------
export class LocalAuth {
  // Fehlversuche je Adresse (ein Angreifer sperrt den Besitzer nicht aus), dazu eine hohe globale Grenze
  private fails: LoginThrottle;
  private pendingTotp: { secret: string; at: number } | null = null;
  // Nach Passwort ohne Code: kurzlebiges Ticket für den zweiten Schritt
  private tickets = new Map<string, number>();

  constructor(private dir: string, private origin: string, private now = () => Date.now()) {
    this.fails = new LoginThrottle({ perIp: 10, global: 60, windowMs: 15 * 60_000, now: this.now });
  }
  get rpId() { try { return new URL(this.origin).hostname; } catch { return "localhost"; } }
  get secure() { return this.origin.startsWith("https:"); }

  private read(): Store | null {
    try { const j = JSON.parse(readFileSync(join(this.dir, "auth.json"), "utf8")); return j && j.pass ? { pass: j.pass, totp: j.totp, passkeys: Array.isArray(j.passkeys) ? j.passkeys : [] } : null; }
    catch { return null; }
  }
  private write(s: Store) { writeAtomic(join(this.dir, "auth.json"), JSON.stringify(s)); }
  private sessions(): Record<string, Sess> { try { return JSON.parse(readFileSync(join(this.dir, "auth-sessions.json"), "utf8")) || {}; } catch { return {}; } }
  private saveSessions(s: Record<string, Sess>) { writeAtomic(join(this.dir, "auth-sessions.json"), JSON.stringify(s)); }

  configured(): boolean { return !!this.read(); }
  status() {
    const s = this.read();
    return { configured: !!s, totp: !!s?.totp, passkeys: (s?.passkeys || []).map(p => ({ id: p.id, name: p.name, created: p.created, used: p.used })) };
  }

  // Mit req: alle anderen Sitzungen enden (wer das alte Passwort kannte, fliegt raus), die eigene bleibt
  async setPassword(pw: string, old?: string, req?: Request): Promise<void> {
    if (typeof pw !== "string" || pw.length < 10) throw new AuthError(400, "Passwort braucht mindestens 10 Zeichen");
    if (pw.length > 200) throw new AuthError(400, "Passwort ist zu lang");
    const s = this.read();
    if (s && old !== undefined && !(await Bun.password.verify(String(old), s.pass))) { this.failed(); throw new AuthError(403, "Bisheriges Passwort stimmt nicht"); }
    const pass = await Bun.password.hash(pw, { algorithm: "argon2id" });
    this.write({ pass, totp: s?.totp, passkeys: s?.passkeys || [] });
    if (req) this.keepOnly(req);
  }
  // Nur die Sitzung dieser Anfrage behalten
  keepOnly(req: Request) {
    const token = cookieOf(req, SESSION_COOKIE), all = this.sessions(), k = token ? b64u(sha256(token)) : "";
    this.saveSessions(k && all[k] ? { [k]: all[k] } : {});
  }

  // Gegen Durchprobieren: ab 10 Fehlversuchen einer Adresse (60 insgesamt) in 15 Minuten ist eine Viertelstunde Pause
  private failed(ip = "?") { this.fails.fail(ip); }

  // TOTP-Code prüfen und sofort verbrauchen, ohne await dazwischen: zwei parallele Anfragen mit demselben Code
  // bekommen so nicht beide eine Sitzung
  private useCode(code: string): boolean {
    const s = this.read();
    if (!s?.totp) return false;
    const k = totpMatch(s.totp.secret, String(code).replace(/\s/g, ""), this.now(), s.totp.last);
    if (k < 0) return false;
    s.totp.last = k; this.write(s);
    return true;
  }
  private ticketOk(ticket: string): boolean {
    const t = this.tickets.get(ticket);
    return !!t && this.now() - t < CHALLENGE_MS;
  }

  // Schritt 1: Passwort. Mit TOTP: ohne Code gibt es ein Ticket für Schritt 2, mit Code direkt die Sitzung.
  // Bei aktiver Bremse geht nur noch mit Code (zusammen mit Passwort oder dem Ticket aus Schritt 1), damit ein Angreifer
  // den Besitzer nicht aussperren kann. Dann: ein Versuch nach dem anderen mit fester Pause, erst der Code (wird sofort
  // verbraucht), dann das Passwort, und immer dieselbe Meldung. So verrät die Antwort nicht, ob das Passwort stimmte.
  blockedDelayMs = 2000;
  private blockedQueue: Promise<unknown> = Promise.resolve();
  private blockedWaiting = 0;
  async login(pw: string, code: string | undefined, ticket: string | undefined, ua: string, ip = "?"): Promise<{ token?: string; ticket?: string }> {
    const s = this.read(); if (!s) throw new AuthError(409, "Noch kein Passwort gesetzt");
    if (!this.fails.allowed(ip)) {
      if (!s.totp) throw new AuthError(429, "Zu viele Fehlversuche, bitte in 15 Minuten noch einmal", false);
      if (!code) throw new AuthError(429, "Zu viele Fehlversuche, bitte in 15 Minuten noch einmal (mit Passkey oder Passwort und Code aus der Authenticator-App geht es sofort)", true);
      // Höchstens 10 warten: sonst füllt ein Angreifer die Schlange und der Besitzer wartet ewig (Passkey geht immer)
      if (this.blockedWaiting >= 10) throw new AuthError(429, "Gerade viele Anmeldeversuche, bitte gleich noch einmal", true);
      this.blockedWaiting++;
      const run = this.blockedQueue.then(() => this.blockedLogin(pw, code, ticket, ua, ip)).finally(() => { this.blockedWaiting--; });
      this.blockedQueue = run.catch(() => {});
      return run;
    }
    let passed = false;
    if (ticket) {
      passed = this.ticketOk(ticket);
      if (!passed) throw new AuthError(401, "Anmeldung abgelaufen, bitte Passwort noch einmal");
    } else passed = await Bun.password.verify(String(pw || ""), s.pass);
    if (!passed) { this.failed(ip); throw new AuthError(401, "Passwort stimmt nicht"); }
    if (s.totp) {
      if (!code) { const tk = b64u(randomBytes(24)); this.tickets.set(tk, this.now()); return { ticket: tk }; }
      if (!this.useCode(code)) { this.failed(ip); throw new AuthError(401, "Code stimmt nicht"); }
    }
    return this.finish(ticket, ua);
  }
  private async blockedLogin(pw: string, code: string, ticket: string | undefined, ua: string, ip: string): Promise<{ token?: string }> {
    await new Promise(r => setTimeout(r, this.blockedDelayMs));
    const wrong = () => { this.failed(ip); return new AuthError(401, "Passwort oder Code stimmt nicht"); };
    if (!this.useCode(code)) throw wrong();
    if (ticket) { if (!this.ticketOk(ticket)) throw wrong(); }
    else if (!(await Bun.password.verify(String(pw || ""), this.read()!.pass))) throw wrong();
    return this.finish(ticket, ua);
  }
  private finish(ticket: string | undefined, ua: string): { token: string } {
    if (ticket) this.tickets.delete(ticket);
    for (const [k, v] of this.tickets) if (this.now() - v > CHALLENGE_MS) this.tickets.delete(k);
    return { token: this.newSession(ua) };
  }

  private newSession(ua: string): string {
    const token = b64u(randomBytes(32));
    const all = this.sessions(), t = this.now();
    for (const [k, v] of Object.entries(all)) if (t - v.seen > SESSION_DAYS * 86400_000) delete all[k];
    all[b64u(sha256(token))] = { created: t, seen: t, ua: String(ua || "").slice(0, 120) };
    this.saveSessions(all);
    return token;
  }
  // Prüft das Cookie; "seen" höchstens stündlich schreiben, damit die Sitzung 30 Tage nach der letzten Nutzung abläuft
  check(req: Request): boolean {
    const token = cookieOf(req, SESSION_COOKIE); if (!token) return false;
    const all = this.sessions(), k = b64u(sha256(token)), s = all[k], t = this.now();
    if (!s || t - s.seen > SESSION_DAYS * 86400_000) return false;
    if (t - s.seen > 3600_000) { s.seen = t; this.saveSessions(all); }
    return true;
  }
  logout(req: Request, everywhere = false) {
    if (everywhere) { this.saveSessions({}); return; }
    const token = cookieOf(req, SESSION_COOKIE); if (!token) return;
    const all = this.sessions(); delete all[b64u(sha256(token))]; this.saveSessions(all);
  }
  cookie(token: string): string {
    return SESSION_COOKIE + "=" + token + "; Path=/; HttpOnly; SameSite=Lax; Max-Age=" + SESSION_DAYS * 86400 + (this.secure ? "; Secure" : "");
  }
  clearCookie(): string { return SESSION_COOKIE + "=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0" + (this.secure ? "; Secure" : ""); }

  // ---------- TOTP einrichten ----------
  totpStart(): { secret: string; uri: string } {
    const secret = base32(randomBytes(20));
    this.pendingTotp = { secret, at: this.now() };
    return { secret, uri: totpUri(secret, this.rpId) };
  }
  totpConfirm(code: string) {
    const p = this.pendingTotp, s = this.read();
    if (!p || !s || this.now() - p.at > 15 * 60_000) throw new AuthError(409, "Einrichtung abgelaufen, bitte neu starten");
    const k = totpMatch(p.secret, String(code || "").replace(/\s/g, ""), this.now());
    if (k < 0) throw new AuthError(400, "Code stimmt nicht, Uhrzeit am Handy prüfen");
    s.totp = { secret: p.secret, last: k }; this.write(s); this.pendingTotp = null;
  }
  async totpRemove(pw: string) {
    const s = this.read(); if (!s) return;
    if (!(await Bun.password.verify(String(pw || ""), s.pass))) { this.failed(); throw new AuthError(403, "Passwort stimmt nicht"); }
    delete s.totp; this.write(s);
  }

  // ---------- Passkeys ----------
  // Zustandslos: Zeit und Zufall, signiert mit einem Schlüssel dieses Prozesses. Ohne Anmeldung abrufbar, also nichts
  // dafür speichern: eine Flut kann so keine fremde Challenge verdrängen. Gemerkt werden nur verbrauchte (bis sie ablaufen).
  private chKey = randomBytes(32);
  private usedChallenges = new Map<string, number>();
  private chMac(body: Uint8Array) { return createHmac("sha256", this.chKey).update(body).digest().subarray(0, 16); }
  challenge(): string {
    const body = new Uint8Array(24);
    new DataView(body.buffer).setFloat64(0, this.now());
    body.set(randomBytes(16), 8);
    const out = new Uint8Array(40); out.set(body); out.set(this.chMac(body), 24);
    return b64u(out);
  }
  // Offene Challenges liegen nicht mehr im Speicher (zustandslos); für Tests und Diagnose
  openChallenges() { return 0; }
  private takeChallenge(json: Uint8Array): string {
    let c = ""; try { c = String(JSON.parse(new TextDecoder().decode(json)).challenge || ""); } catch {}
    const bad = () => new AuthError(400, "Passkey-Anfrage abgelaufen, bitte noch einmal");
    let raw: Uint8Array; try { raw = unb64u(c); } catch { throw bad(); }
    if (raw.length !== 40 || !timingSafeEqual(Buffer.from(raw.subarray(24)), Buffer.from(this.chMac(raw.subarray(0, 24))))) throw bad();
    const t = new DataView(raw.buffer, raw.byteOffset, 8).getFloat64(0), now = this.now();
    if (!(now - t >= 0 && now - t <= CHALLENGE_MS) || this.usedChallenges.has(c)) throw bad();
    for (const [k, v] of this.usedChallenges) if (now - v > CHALLENGE_MS) this.usedChallenges.delete(k);
    while (this.usedChallenges.size >= 50_000) this.usedChallenges.delete(this.usedChallenges.keys().next().value!);
    this.usedChallenges.set(c, t);
    return c;
  }
  registerOptions() {
    const s = this.read();
    return {
      challenge: this.challenge(), rp: { id: this.rpId, name: "herdr" },
      user: { id: b64u(sha256("herdr-owner").slice(0, 16)), name: "herdr", displayName: "herdr" },
      pubKeyCredParams: [{ type: "public-key", alg: -7 }, { type: "public-key", alg: -8 }, { type: "public-key", alg: -257 }],
      authenticatorSelection: { residentKey: "required", userVerification: "required" },
      excludeCredentials: (s?.passkeys || []).map(p => ({ type: "public-key", id: p.id })),
      attestation: "none", timeout: CHALLENGE_MS,
    };
  }
  // Der Browser liefert den öffentlichen Schlüssel schon als SPKI (getPublicKey), deshalb ohne CBOR. Nur angemeldet erlaubt.
  register(b: { id: string; clientDataJSON: string; authenticatorData: string; publicKey: string; alg: number; name?: string }): Passkey {
    const s = this.read(); if (!s) throw new AuthError(409, "Noch kein Passwort gesetzt");
    const cd = unb64u(b.clientDataJSON);
    clientData(cd, "webauthn.create", this.takeChallenge(cd), this.origin);
    const { count } = authData(unb64u(b.authenticatorData), this.rpId);
    if (![-7, -8, -257].includes(Number(b.alg)) || !b.publicKey || !/^[\w-]{16,1400}$/.test(String(b.id))) throw new AuthError(400, "Dieser Passkey wird nicht unterstützt");
    if (s.passkeys.some(p => p.id === b.id)) throw new AuthError(409, "Diesen Passkey gibt es schon");
    const name = String(b.name || "").trim().slice(0, 40) || "Passkey " + (s.passkeys.length + 1);
    const pk: Passkey = { id: b.id, key: b.publicKey, alg: Number(b.alg), name, created: this.now(), used: 0, count };
    s.passkeys.push(pk); this.write(s);
    return pk;
  }
  // Ohne Bremse: eine Signatur lässt sich nicht erraten, und jede braucht eine frische Challenge (deren Zahl ist begrenzt)
  async passkeyLogin(b: { id: string; clientDataJSON: string; authenticatorData: string; signature: string }, ua: string, ip = "?"): Promise<string> {
    const s = this.read(); if (!s) throw new AuthError(409, "Noch kein Passwort gesetzt");
    const pk = s.passkeys.find(p => p.id === b.id);
    if (!pk) { this.failed(ip); throw new AuthError(401, "Dieser Passkey ist hier nicht eingetragen"); }
    const cd = unb64u(b.clientDataJSON), ad = unb64u(b.authenticatorData);
    clientData(cd, "webauthn.get", this.takeChallenge(cd), this.origin);
    const { count } = authData(ad, this.rpId);
    const data = new Uint8Array(ad.length + 32); data.set(ad); data.set(sha256(cd), ad.length);
    if (!(await verifySig(pk, data, unb64u(b.signature)))) { this.failed(ip); throw new AuthError(401, "Passkey-Signatur stimmt nicht"); }
    // Zähler: bei Passkeys meist 0; zählt das Gerät, muss er steigen (sonst wurde der Schlüssel kopiert)
    if ((count || pk.count) && count <= pk.count) throw new AuthError(401, "Passkey-Zähler stimmt nicht");
    pk.count = count; pk.used = this.now(); this.write(s);
    return this.newSession(ua);
  }
  removePasskey(id: string) {
    const s = this.read(); if (!s) return;
    s.passkeys = s.passkeys.filter(p => p.id !== id); this.write(s);
  }
}

export function cookieOf(req: Request, name: string): string {
  const c = req.headers.get("cookie") || "";
  for (const part of c.split(";")) { const i = part.indexOf("="); if (i > 0 && part.slice(0, i).trim() === name) return part.slice(i + 1).trim(); }
  return "";
}
function writeAtomic(p: string, s: string) { writeFileSync(p + ".tmp", s, { mode: 0o600 }); chmodSync(p + ".tmp", 0o600); renameSync(p + ".tmp", p); }
