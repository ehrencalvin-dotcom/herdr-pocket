import { test, expect } from "bun:test";
import { allowedHosts, hostOk, originOk, pageHeaders, stripOwnCookies, shareOk, LoginThrottle } from "../server/security.ts";

const req = (h: Record<string, string>) => new Request("http://x/", { headers: h });

test("allowedHosts: Host aus ORIGIN, localhost und Bind-Adresse mit Port, zusätzliche aus der Umgebung", () => {
  const a = allowedHosts({ origin: "https://herdr.example.com", host: "192.168.1.5", port: 7683, extra: "herdr.lan:7683, Other.Example " });
  expect([...a].sort()).toEqual(["127.0.0.1:7683", "192.168.1.5:7683", "[::1]:7683", "herdr.example.com", "herdr.lan:7683", "localhost:7683", "other.example", "other.example:7683"].sort());
});

test("allowedHosts: 0.0.0.0 als Bind-Adresse wird nicht erlaubt", () => {
  expect(allowedHosts({ origin: "", host: "0.0.0.0", port: 80, extra: "" }).has("0.0.0.0:80")).toBe(false);
});

test("hostOk: DNS Rebinding mit fremdem Host wird abgelehnt, erlaubte Hosts ohne Rücksicht auf Groß- und Kleinschreibung", () => {
  const a = allowedHosts({ origin: "", host: "127.0.0.1", port: 7683, extra: "" });
  expect(hostOk(req({ host: "evil.example:7683" }), a)).toBe(false);
  expect(hostOk(req({ host: "LOCALHOST:7683" }), a)).toBe(true);
  expect(hostOk(req({ host: "127.0.0.1:7683" }), a)).toBe(true);
  expect(hostOk(req({}), a)).toBe(false);
});

test("originOk: mit ORIGIN genau dieser, ohne ORIGIN nur http mit erlaubtem Host", () => {
  const a = allowedHosts({ origin: "", host: "127.0.0.1", port: 7683, extra: "" });
  expect(originOk(req({ origin: "https://h.example" }), "https://h.example", a)).toBe(true);
  expect(originOk(req({ origin: "https://evil.example" }), "https://h.example", a)).toBe(false);
  expect(originOk(req({ origin: "http://localhost:7683" }), "", a)).toBe(true);
  expect(originOk(req({ origin: "http://evil.example" }), "", a)).toBe(false);
  expect(originOk(req({ origin: "null" }), "", a)).toBe(false);
  expect(originOk(req({}), "", a)).toBe(false);
});

test("pageHeaders: CSP ohne fremde Skripte, kein Framing von außen, nosniff, Referrer", () => {
  const h = pageHeaders();
  expect(h["content-security-policy"]).toContain("script-src 'self'");
  expect(h["content-security-policy"]).toContain("frame-ancestors 'self'");
  expect(h["content-security-policy"]).toContain("object-src 'none'");
  expect(h["content-security-policy"]).not.toContain("unsafe-eval");
  expect(h["x-frame-options"]).toBe("SAMEORIGIN");
  expect(h["x-content-type-options"]).toBe("nosniff");
  expect(h["referrer-policy"]).toBe("same-origin");
});

test("stripOwnCookies: Sitzung der App und Cloudflare gehen nicht an den Dev-Server", () => {
  expect(stripOwnCookies("a=1; herdr_session=geheim; CF_Authorization=x; __Host-herdr_session=y; b=2; herdr_preview=5173"))
    .toBe("a=1; b=2");
  expect(stripOwnCookies("herdr_session=geheim")).toBe("");
  expect(stripOwnCookies(null)).toBe("");
});

test("LoginThrottle: Fehlversuche je Adresse, ein Angreifer sperrt den Besitzer nicht aus", () => {
  let now = 0;
  const t = new LoginThrottle({ perIp: 5, global: 100, windowMs: 1000, now: () => now });
  for (let i = 0; i < 5; i++) { expect(t.allowed("1.1.1.1")).toBe(true); t.fail("1.1.1.1"); }
  expect(t.allowed("1.1.1.1")).toBe(false);
  expect(t.allowed("2.2.2.2")).toBe(true);
  now = 1001;
  expect(t.allowed("1.1.1.1")).toBe(true);
});

test("LoginThrottle: globale Obergrenze gegen verteilte Versuche, Speicher bleibt begrenzt", () => {
  const t = new LoginThrottle({ perIp: 5, global: 10, windowMs: 1000, now: () => 0, maxIps: 50 });
  for (let i = 0; i < 10; i++) t.fail("10.0.0." + i);
  expect(t.allowed("9.9.9.9")).toBe(false);
  const u = new LoginThrottle({ perIp: 5, global: 1e9, windowMs: 1000, now: () => 0, maxIps: 50 });
  for (let i = 0; i < 1000; i++) u.fail("10.0." + (i >> 8) + "." + (i & 255));
  expect(u.size()).toBeLessThanOrEqual(50);
});

test("behindTunnel: cf-connecting-ip zählt nur mit eigenem Tunnel-Container und vom Loopback", () => {
  const { behindTunnel } = require("../server/security.ts");
  expect(behindTunnel("127.0.0.1", "1")).toBe(true);
  expect(behindTunnel("::ffff:127.0.0.1", "1")).toBe(true);
  expect(behindTunnel("127.0.0.1", undefined)).toBe(false);
  expect(behindTunnel("192.168.30.12", "1")).toBe(false);
  expect(behindTunnel(undefined, "1")).toBe(false);
});

test("zusätzliche Hosts: ohne Port gilt der Port der App, und schreibende Anfragen von dort gehen auch mit ORIGIN", () => {
  const { allowedHosts, originOk } = require("../server/security.ts");
  const al = allowedHosts({ origin: "https://pocket.example.com", host: "0.0.0.0", port: 7683, extra: "pocket.lan, 10.0.0.5:7683" });
  expect(al.has("pocket.lan:7683")).toBe(true);
  expect(al.has("pocket.lan")).toBe(true);
  const r = (o: string) => new Request("http://x/", { headers: { origin: o } });
  expect(originOk(r("http://pocket.lan:7683"), "https://pocket.example.com", al)).toBe(true);
  expect(originOk(r("https://pocket.example.com"), "https://pocket.example.com", al)).toBe(true);
  // Herabstufung auf http beim Namen aus ORIGIN nicht
  expect(originOk(r("http://pocket.example.com"), "https://pocket.example.com", al)).toBe(false);
  expect(originOk(r("https://evil.example"), "https://pocket.example.com", al)).toBe(false);
});

test("shareOk: Teilen vom Handy ja, Formular einer fremden Seite nein", () => {
  const r = (h: Record<string, string>) => new Request("https://app.example/share", { method: "POST", headers: h });
  const O = "https://app.example";
  expect(shareOk(r({ "sec-fetch-site": "none" }), O)).toBe(true);
  expect(shareOk(r({ "sec-fetch-site": "none", origin: "null" }), O)).toBe(true);
  expect(shareOk(r({ "sec-fetch-site": "same-origin", origin: O }), O)).toBe(true);
  expect(shareOk(r({ "sec-fetch-site": "cross-site", origin: "null" }), O)).toBe(false);
  expect(shareOk(r({ "sec-fetch-site": "cross-site" }), O)).toBe(false);
  expect(shareOk(r({ "sec-fetch-site": "same-site", origin: "https://evil.app.example" }), O)).toBe(false);
  expect(shareOk(r({ origin: "https://evil.example" }), O)).toBe(false);
  // Ältere Browser ohne Sec-Fetch-Site: wie bisher nach Origin
  expect(shareOk(r({}), O)).toBe(true);
  expect(shareOk(r({ origin: O }), O)).toBe(true);
});

test("CSP der App: Vorschau-Host als Frame erlaubt, nur wenn gesetzt", () => {
  expect(pageHeaders()["content-security-policy"]).toContain("frame-src 'self';");
  expect(pageHeaders("https://pv.example")["content-security-policy"]).toContain("frame-src 'self' https://pv.example;");
  // Die App fragt vorher /__herdr/ping am Vorschau-Host ab
  expect(pageHeaders("https://pv.example")["content-security-policy"]).toContain("connect-src 'self' ws: wss: https://pv.example;");
  expect(pageHeaders()["content-security-policy"]).toContain("connect-src 'self' ws: wss:;");
});
