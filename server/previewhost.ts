// Vorschau auf eigenem Host (HERDR_APP_PREVIEW_ORIGIN): Skripte eines Dev-Servers laufen dann nicht im Origin der App
// und können sie weder bedienen noch ihre Cookies sehen. Die Anmeldung am Vorschau-Host läuft über ein Ticket aus der App
// (60 s, einmalig), daraus wird ein eigenes Cookie nur für den Vorschau-Host (12 h). Beides ist mit einem Schlüssel
// signiert, der nur im Speicher liegt: nach einem Neustart der App öffnet man die Vorschau einfach neu aus der App.
import { createHmac, randomBytes, timingSafeEqual } from "crypto";
import { isUpgrade } from "./browser.ts";
import { cookieOf } from "./localauth.ts";
import { parsePath, cookiePort, type Preview } from "./preview.ts";

export const PV_COOKIE = "herdr_pv";
const TICKET_MS = 60_000;
const SESSION_MS = 12 * 3600_000;

const b64u = (b: Buffer) => b.toString("base64url");

export class PreviewGate {
  private key = randomBytes(32);
  private used = new Map<string, number>();
  constructor(private o: { now?: () => number } = {}) {}
  private t() { return (this.o.now || Date.now)(); }
  private sign(kind: string, body: string) { return b64u(createHmac("sha256", this.key).update(kind + "." + body).digest()); }
  private make(kind: string, ms: number) {
    const body = (this.t() + ms).toString(36) + "." + b64u(randomBytes(12));
    return body + "." + this.sign(kind, body);
  }
  private check(kind: string, v: string): string | null {
    const p = (v || "").split(".");
    if (p.length !== 3) return null;
    const body = p[0] + "." + p[1], want = Buffer.from(this.sign(kind, body)), got = Buffer.from(p[2]);
    if (want.length !== got.length || !timingSafeEqual(want, got)) return null;
    const exp = parseInt(p[0], 36);
    return Number.isFinite(exp) && this.t() < exp ? body : null;
  }
  ticket(): string { return this.make("t", TICKET_MS); }
  // Ticket einlösen: einmalig, ergibt den Wert für das Sitzungs-Cookie
  redeem(ticket: string): string | null {
    const body = this.check("t", ticket);
    if (!body || this.used.has(body)) return null;
    const now = this.t();
    for (const [k, exp] of this.used) if (exp <= now) this.used.delete(k);
    if (this.used.size >= 10_000) this.used.delete(this.used.keys().next().value!);
    this.used.set(body, parseInt(body.split(".")[0], 36));
    return this.make("s", SESSION_MS);
  }
  sessionOk(v: string): boolean { return !!this.check("s", v); }
  // Im iframe der App ist der Vorschau-Host je nach Domain eine fremde Seite: mit https deshalb SameSite=None
  cookie(token: string, secure: boolean): string {
    return PV_COOKIE + "=" + token + "; Path=/; HttpOnly; Max-Age=" + SESSION_MS / 1000 + (secure ? "; SameSite=None; Secure" : "; SameSite=Lax");
  }
}

// HERDR_APP_PREVIEW_ORIGIN prüfen: http(s), ohne Pfad, nicht der Host der App
export function previewOrigin(raw: string | undefined, appOrigin: string): string {
  const o = (raw || "").trim().replace(/\/+$/, "");
  if (!o) return "";
  if (!/^https?:\/\/[^/]+$/.test(o)) throw new Error("HERDR_APP_PREVIEW_ORIGIN ist ungültig, z. B. https://preview.example.com (ohne Pfad)");
  let same = false;
  try { same = !!appOrigin && new URL(o).hostname.toLowerCase() === new URL(appOrigin).hostname.toLowerCase(); } catch {}
  if (same) throw new Error("HERDR_APP_PREVIEW_ORIGIN braucht einen eigenen Hostnamen, nicht den der App");
  return o;
}

// Ziel nach dem Einlösen: nur ein Pfad unter /preview/<port>/, sonst die Startseite des Vorschau-Hosts
export function targetPath(to: string | null): string {
  return to && /^\/preview\/\d{2,5}\/[^\\]*$/.test(to) && !to.startsWith("//") ? to : "/";
}

const text = (status: number, body: string, extra: Record<string, string> = {}) =>
  new Response(body, { status, headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store", ...extra } });

export type HostDeps = {
  gate: PreviewGate; origin: string; appOrigin: string; secure: boolean;
  find: (port: number) => Promise<Preview | null>;
  proxy: (req: Request, p: Preview, path: string, viaPrefix: boolean) => Promise<Response>;
  upgrade: (req: Request, p: Preview, path: string) => Response | undefined;
};

// Alles, was unter dem Vorschau-Host ankommt: Ticket einlösen, sonst nur mit Sitzung an den Dev-Server. Nie Seiten oder API der App.
export async function previewHostRoute(req: Request, url: URL, d: HostDeps): Promise<Response | undefined> {
  if (url.pathname === "/__herdr/auth") {
    const s = req.method === "GET" ? d.gate.redeem(url.searchParams.get("t") || "") : null;
    if (!s) return text(401, "Link abgelaufen. Vorschau bitte aus der App neu öffnen.");
    return new Response(null, { status: 303, headers: { location: targetPath(url.searchParams.get("to")), "set-cookie": d.gate.cookie(s, d.secure), "cache-control": "no-store", "referrer-policy": "no-referrer" } });
  }
  // Für die App: kommt sie hier an (also auch an Cloudflare Access vorbei), kann der Rahmen laden. Verrät sonst nichts.
  if (url.pathname === "/__herdr/ping") return new Response(null, { status: 204, headers: { "access-control-allow-origin": d.appOrigin, "access-control-allow-credentials": "true", "cache-control": "no-store", vary: "origin" } });
  if (!d.gate.sessionOk(cookieOf(req, PV_COOKIE))) return text(401, "Vorschau bitte aus der App öffnen.");
  const write = req.method !== "GET" && req.method !== "HEAD";
  if ((write || isUpgrade(req)) && req.headers.get("origin") !== d.origin) return text(403, "Anfrage abgelehnt");
  const pv = parsePath(url.pathname);
  const port = pv ? pv.port : cookiePort(req);
  if (!port) return text(404, "Nicht gefunden");
  if (pv && pv.rest === null) return new Response(null, { status: 308, headers: { location: url.pathname + "/" + url.search } });
  const target = await d.find(port);
  if (!target) return text(404, "Kein Dev-Server auf diesem Port");
  const path = (pv ? pv.rest! : url.pathname) + url.search;
  if (isUpgrade(req)) return d.upgrade(req, target, path);
  const res = await d.proxy(req, target, path, !!pv);
  // Einbetten nur durch die App (zusätzliche Richtlinie, die des Dev-Servers gilt daneben weiter)
  const h = new Headers(res.headers);
  h.delete("x-frame-options");
  h.append("content-security-policy", "frame-ancestors " + d.appOrigin);
  return new Response(res.body, { status: res.status, statusText: res.statusText, headers: h });
}
