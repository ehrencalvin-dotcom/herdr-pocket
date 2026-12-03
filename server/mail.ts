// E-Mail-Versand der App per SMTP, unabhängig vom KI-Anbieter: Ergebnisse von Aufträgen gehen wie bei Telegram
// von der App aus raus, nicht über ein Werkzeug des Agents. Geht mit jedem Mailserver, z. B. Gmail mit App-Passwort
// (smtp.gmail.com, 465), Microsoft 365 (smtp.office365.com, 587) oder einem Relay im eigenen Netz (Port 25, ohne Anmeldung).
import { connect as tlsConnect, type TLSSocket } from "tls";
import { connect as netConnect, type Socket } from "net";
import { readFileSync, writeFileSync, renameSync, unlinkSync, chmodSync } from "fs";
import { join } from "path";
import { hostname } from "os";

export type Security = "tls" | "starttls" | "none";
export type SmtpSettings = { host: string; port: number; security: Security; user: string; from: string };
export class MailError extends Error { constructor(public status: number, msg: string) { super(msg); } }

const ADDR = /^[^\s@<>,;"]+@[^\s@<>,;"]+\.[^\s@<>,;"]+$/;

// ---------- Einstellungen (Passwort getrennt, nur für den Dienst lesbar, nie an die App) ----------
export function loadSmtp(dir: string): SmtpSettings | null {
  try {
    const j = JSON.parse(readFileSync(join(dir, "smtp.json"), "utf8"));
    if (!j.host || !j.from) return null;
    return { host: String(j.host), port: Number(j.port) || 465, security: (["tls", "starttls", "none"].includes(j.security) ? j.security : "tls") as Security, user: String(j.user || ""), from: String(j.from) };
  } catch { return null; }
}
export function smtpPass(dir: string): string {
  if (process.env.HERDR_APP_SMTP_PASS) return process.env.HERDR_APP_SMTP_PASS;
  try { return readFileSync(join(dir, "smtp-pass"), "utf8").replace(/\n$/, ""); } catch { return ""; }
}
// pass: undefined = unverändert, "" = löschen. host leer = Mailversand ausschalten
export function saveSmtp(dir: string, b: any): SmtpSettings | null {
  const host = String(b?.host || "").trim();
  const p = join(dir, "smtp.json");
  if (!host) { try { unlinkSync(p); } catch {} try { unlinkSync(join(dir, "smtp-pass")); } catch {} return null; }
  if (!/^[a-zA-Z0-9.-]{1,253}$/.test(host)) throw new MailError(400, "Mailserver ist ungültig");
  const port = Number(b?.port) || 0;
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new MailError(400, "Port ist ungültig");
  const security: Security = ["tls", "starttls", "none"].includes(b?.security) ? b.security : port === 465 ? "tls" : port === 25 ? "none" : "starttls";
  const from = String(b?.from || "").trim();
  if (!ADDR.test(from)) throw new MailError(400, "Absender ist keine gültige E-Mail-Adresse");
  const user = String(b?.user || "").trim();
  if (user.length > 320 || /[\r\n]/.test(user)) throw new MailError(400, "Benutzername ist ungültig");
  const s: SmtpSettings = { host, port, security, user, from };
  writeFileSync(p + ".tmp", JSON.stringify(s)); renameSync(p + ".tmp", p);
  if (typeof b?.pass === "string") {
    const k = join(dir, "smtp-pass");
    if (!b.pass) { try { unlinkSync(k); } catch {} }
    else { if (b.pass.length > 500 || /[\r\n]/.test(b.pass)) throw new MailError(400, "Passwort ist ungültig"); writeFileSync(k, b.pass, { mode: 0o600 }); chmodSync(k, 0o600); }
  }
  return s;
}

// ---------- Nachricht ----------
const b64 = (s: string) => Buffer.from(s, "utf8").toString("base64");
const wrap = (s: string) => s.replace(/.{1,76}/g, "$&\r\n");
// Betreff: nur ASCII bleibt lesbar, sonst als encoded-word (UTF-8, Base64)
const header = (s: string) => (/^[\x20-\x7e]*$/.test(s) ? s : "=?UTF-8?B?" + b64(s) + "?=");

// Anzeigename im From: ASCII in Anführungszeichen, sonst als encoded-word; ohne Zeilenumbrüche und Steuerzeichen
export function displayName(name: string): string {
  const n = String(name || "").replace(/[\u0000-\u001f\u007f"\\<>]/g, "").replace(/\s+/g, " ").trim().slice(0, 60) || "herdr";
  return /^[\x20-\x7e]*$/.test(n) ? '"' + n + '"' : header(n);
}

export function buildMessage(from: string, to: string[], subject: string, text: string, now = new Date(), id = crypto.randomUUID(), name = "herdr"): string {
  const domain = from.split("@")[1] || "localhost";
  return [
    "From: " + displayName(name) + " <" + from + ">",
    "To: " + to.join(", "),
    "Subject: " + header(subject.replace(/[\r\n]+/g, " ").slice(0, 200)),
    "Date: " + now.toUTCString().replace("GMT", "+0000"),
    "Message-ID: <" + id + "@" + domain + ">",
    "MIME-Version: 1.0",
    "Content-Type: text/plain; charset=utf-8",
    "Content-Transfer-Encoding: base64",
    "",
    wrap(b64(text.replace(/\r?\n/g, "\r\n"))),
  ].join("\r\n");
}

// ---------- SMTP ----------
type Conn = { sock: Socket | TLSSocket; read(): Promise<{ code: number; lines: string[] }>; write(l: string): void };
function wrapSock(sock: Socket | TLSSocket): Conn {
  let buf = "";
  const waiting: ((v: { code: number; lines: string[] }) => void)[] = [];
  const ready: { code: number; lines: string[] }[] = [];
  let failed: Error | null = null;
  const fails: ((e: Error) => void)[] = [];
  let cur: string[] = [];
  sock.setEncoding("utf8");
  sock.on("data", (d: string) => {
    buf += d;
    let i;
    while ((i = buf.indexOf("\n")) >= 0) {
      const l = buf.slice(0, i).replace(/\r$/, ""); buf = buf.slice(i + 1);
      cur.push(l);
      // Letzte Zeile einer Antwort: "250 ok" (Leerzeichen nach dem Code), Fortsetzung: "250-..."
      if (/^\d{3}(?: |$)/.test(l)) {
        const r = { code: Number(l.slice(0, 3)), lines: cur }; cur = [];
        const w = waiting.shift(); if (w) { fails.shift(); w(r); } else ready.push(r);
      }
    }
  });
  const fail = (e: Error) => { failed = e; while (fails.length) { waiting.shift(); fails.shift()!(e); } };
  sock.on("error", fail);
  sock.on("close", () => fail(new Error("Verbindung vom Mailserver geschlossen")));
  return {
    sock,
    read: () => (ready.length ? Promise.resolve(ready.shift()!) : failed ? Promise.reject(failed) : new Promise((res, rej) => { waiting.push(res); fails.push(rej); })),
    write: l => { sock.write(l + "\r\n"); },
  };
}
async function expect(c: Conn, ok: number[], what: string) {
  const r = await c.read();
  if (!ok.includes(r.code)) throw new MailError(424, what + ": " + r.lines.join(" ").slice(0, 200));
  return r;
}
function open(host: string, port: number, tls: boolean, timeoutMs: number): Promise<Socket | TLSSocket> {
  return new Promise((res, rej) => {
    const s = tls ? tlsConnect({ host, port, servername: host }) : netConnect({ host, port });
    const t = setTimeout(() => { s.destroy(); rej(new MailError(424, "Mailserver " + host + ":" + port + " antwortet nicht")); }, timeoutMs);
    s.once(tls ? "secureConnect" : "connect", () => { clearTimeout(t); res(s); });
    s.once("error", (e: Error) => { clearTimeout(t); rej(new MailError(424, "Mailserver nicht erreichbar: " + e.message)); });
  });
}

// name: Absendername (der Name der App aus den Einstellungen)
export async function sendMail(s: SmtpSettings, pass: string, to: string[], subject: string, text: string, timeoutMs = 20_000, name = "herdr"): Promise<void> {
  const rcpt = to.map(x => x.trim()).filter(Boolean);
  if (!rcpt.length || rcpt.some(x => !ADDR.test(x))) throw new MailError(400, "Empfänger ist ungültig");
  let c = wrapSock(await open(s.host, s.port, s.security === "tls", timeoutMs));
  const kill = setTimeout(() => c.sock.destroy(new Error("Zeitüberschreitung beim Mailserver")), timeoutMs * 2);
  try {
    await expect(c, [220], "Begrüßung");
    const me = hostname() || "localhost";
    c.write("EHLO " + me);
    let ehlo = await expect(c, [250], "EHLO");
    if (s.security === "starttls") {
      if (!ehlo.lines.some(l => /STARTTLS/i.test(l))) throw new MailError(424, "Mailserver bietet kein STARTTLS an");
      c.write("STARTTLS"); await expect(c, [220], "STARTTLS");
      const plain = c.sock;
      plain.removeAllListeners("data"); plain.removeAllListeners("close"); plain.removeAllListeners("error");
      const secured = await new Promise<TLSSocket>((res, rej) => {
        const t = tlsConnect({ socket: plain as Socket, servername: s.host });
        t.once("secureConnect", () => res(t)); t.once("error", (e: Error) => rej(new MailError(424, "TLS: " + e.message)));
      });
      c = wrapSock(secured);
      c.write("EHLO " + me);
      ehlo = await expect(c, [250], "EHLO");
    }
    if (s.user) {
      const auth = ehlo.lines.find(l => /AUTH/i.test(l)) || "";
      if (/PLAIN/i.test(auth) || !/LOGIN/i.test(auth)) {
        c.write("AUTH PLAIN " + b64("\0" + s.user + "\0" + pass));
        await expect(c, [235], "Anmeldung");
      } else {
        c.write("AUTH LOGIN"); await expect(c, [334], "Anmeldung");
        c.write(b64(s.user)); await expect(c, [334], "Anmeldung");
        c.write(b64(pass)); await expect(c, [235], "Anmeldung");
      }
    }
    c.write("MAIL FROM:<" + s.from + ">"); await expect(c, [250], "Absender");
    for (const r of rcpt) { c.write("RCPT TO:<" + r + ">"); await expect(c, [250, 251], "Empfänger " + r); }
    c.write("DATA"); await expect(c, [354], "DATA");
    c.sock.write(buildMessage(s.from, rcpt, subject, text, undefined, undefined, name) + "\r\n.\r\n");
    await expect(c, [250], "Versand");
    c.write("QUIT");
  } finally {
    clearTimeout(kill);
    setTimeout(() => c.sock.destroy(), 200);
  }
}
