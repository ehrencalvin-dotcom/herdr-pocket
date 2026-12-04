import { test, expect } from "bun:test";
import { createServer, type Socket } from "net";
import { mkdtempSync, statSync, existsSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import { sendMail, buildMessage, saveSmtp, loadSmtp, smtpPass } from "../server/mail.ts";

// Kleiner SMTP-Server ohne TLS: schreibt die Befehle mit und gibt die Nachricht zurück
function fakeSmtp(opts: { auth?: "PLAIN" | "LOGIN"; rejectRcpt?: string } = {}) {
  const log: string[] = [];
  let data = "";
  const srv = createServer((s: Socket) => {
    let inData = false, buf = "";
    s.write("220 test ESMTP\r\n");
    s.on("data", d => {
      buf += d.toString();
      let i;
      while ((i = buf.indexOf("\r\n")) >= 0) {
        const l = buf.slice(0, i); buf = buf.slice(i + 2);
        if (inData) { if (l === ".") { inData = false; s.write("250 queued\r\n"); } else data += l + "\n"; continue; }
        log.push(l);
        if (/^EHLO/.test(l)) s.write("250-test\r\n250-AUTH " + (opts.auth || "PLAIN LOGIN") + "\r\n250 OK\r\n");
        else if (/^AUTH PLAIN/.test(l)) s.write("235 ok\r\n");
        else if (l === "AUTH LOGIN") s.write("334 VXNlcm5hbWU6\r\n");
        else if (/^RCPT/.test(l) && opts.rejectRcpt && l.includes(opts.rejectRcpt)) s.write("550 no such user\r\n");
        else if (/^(MAIL|RCPT)/.test(l)) s.write("250 ok\r\n");
        else if (l === "DATA") { inData = true; s.write("354 go\r\n"); }
        else if (l === "QUIT") { s.write("221 bye\r\n"); s.end(); }
        else if (log.at(-2) === "AUTH LOGIN") s.write("334 UGFzc3dvcmQ6\r\n");
        else s.write("235 ok\r\n");
      }
    });
  });
  return new Promise<{ port: number; log: string[]; data: () => string; close: () => void }>(res => srv.listen(0, "127.0.0.1", () => res({ port: (srv.address() as any).port, log, data: () => data, close: () => srv.close() })));
}

test("SMTP: Anmeldung PLAIN, Absender, alle Empfänger, Nachricht mit UTF-8-Betreff", async () => {
  const f = await fakeSmtp();
  await sendMail({ host: "127.0.0.1", port: f.port, security: "none", user: "ich@x.de", from: "ich@x.de" }, "geheim", ["a@b.de", "c@d.de"], "Prüfung fertig", "Hallo Welt\nZeile 2");
  expect(f.log[0]).toStartWith("EHLO ");
  expect(f.log[1]).toBe("AUTH PLAIN " + Buffer.from("\0ich@x.de\0geheim").toString("base64"));
  expect(f.log.slice(2, 5)).toEqual(["MAIL FROM:<ich@x.de>", "RCPT TO:<a@b.de>", "RCPT TO:<c@d.de>"]);
  const msg = f.data();
  expect(msg).toContain("Subject: =?UTF-8?B?" + Buffer.from("Prüfung fertig").toString("base64") + "?=");
  const body = msg.split("\n\n")[1].replace(/\n/g, "");
  expect(Buffer.from(body, "base64").toString()).toBe("Hallo Welt\r\nZeile 2");
  f.close();
});

test("SMTP: nur LOGIN angeboten, ohne Anmeldung, abgelehnter Empfänger mit klarer Meldung", async () => {
  const f = await fakeSmtp({ auth: "LOGIN" });
  await sendMail({ host: "127.0.0.1", port: f.port, security: "none", user: "u", from: "ich@x.de" }, "p", ["a@b.de"], "x", "y");
  expect(f.log.slice(1, 4)).toEqual(["AUTH LOGIN", Buffer.from("u").toString("base64"), Buffer.from("p").toString("base64")]);
  f.close();
  const g = await fakeSmtp({ rejectRcpt: "weg@b.de" });
  await sendMail({ host: "127.0.0.1", port: g.port, security: "none", user: "", from: "ich@x.de" }, "", ["a@b.de"], "x", "y");
  expect(g.log.some(l => l.startsWith("AUTH"))).toBe(false);
  await expect(sendMail({ host: "127.0.0.1", port: g.port, security: "none", user: "", from: "ich@x.de" }, "", ["weg@b.de"], "x", "y")).rejects.toThrow("Empfänger weg@b.de: 550 no such user");
  g.close();
  await expect(sendMail({ host: "127.0.0.1", port: 1, security: "none", user: "", from: "ich@x.de" }, "", ["a@b.de"], "x", "y", 2000)).rejects.toThrow("Mailserver");
  await expect(sendMail({ host: "127.0.0.1", port: 25, security: "none", user: "", from: "ich@x.de" }, "", ["kein-adresse"], "x", "y")).rejects.toThrow("Empfänger ist ungültig");
});

test("Kopfzeilen: keine eingeschleusten Zeilen über den Betreff", () => {
  const m = buildMessage("ich@x.de", ["a@b.de"], "Hallo\r\nBcc: boese@x.de", "t", new Date(0), "id1" as any);
  expect(m.split("\r\n").filter(l => /^Bcc:/i.test(l))).toEqual([]);
});

test("Einstellungen: Prüfung, Passwort getrennt mit 0600, leerer Server schaltet ab", () => {
  const dir = mkdtempSync(join(tmpdir(), "smtp-"));
  expect(() => saveSmtp(dir, { host: "smtp.x.de", port: 465, from: "kein" })).toThrow("Absender");
  expect(() => saveSmtp(dir, { host: "smtp x", port: 465, from: "a@b.de" })).toThrow("Mailserver");
  saveSmtp(dir, { host: "smtp.gmail.com", port: 465, from: "a@b.de", user: "a@b.de", pass: "app pass wort" });
  expect(loadSmtp(dir)).toEqual({ host: "smtp.gmail.com", port: 465, security: "tls", user: "a@b.de", from: "a@b.de" });
  expect(smtpPass(dir)).toBe("app pass wort");
  expect(statSync(join(dir, "smtp-pass")).mode & 0o777).toBe(0o600);
  saveSmtp(dir, { host: "smtp.office365.com", port: 587, from: "a@b.de" });
  expect(loadSmtp(dir)!.security).toBe("starttls");
  expect(smtpPass(dir)).toBe("app pass wort");
  saveSmtp(dir, { host: "" });
  expect(loadSmtp(dir)).toBeNull();
  expect(existsSync(join(dir, "smtp-pass"))).toBe(false);
});

test("Absendername: Name der App, sicher im Kopf", () => {
  const { buildMessage, displayName } = require("../server/mail.ts");
  expect(buildMessage("erna@x.de", ["a@b.de"], "s", "t", new Date(0), "id", "erna")).toContain('From: "erna" <erna@x.de>');
  expect(buildMessage("h@x.de", ["a@b.de"], "s", "t", new Date(0), "id")).toContain('From: "herdr" <h@x.de>');
  expect(displayName('Böse"\r\nBcc: x@y.de')).toMatch(/^=\?UTF-8\?B\?/);
  expect(displayName('a"\r\nBcc: x')).toBe('"aBcc: x"');
  expect(displayName("")).toBe('"herdr"');
});
