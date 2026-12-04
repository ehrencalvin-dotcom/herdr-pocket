// Querschnitt Sicherheit: erlaubte Host-Header (gegen DNS Rebinding), Origin-Prüfung auch ohne ORIGIN,
// Sicherheits-Header der Seiten, eigene Cookies nie an Dev-Server, Bremse gegen Durchprobieren.

// Host-Header, unter denen die App antworten darf: Host aus ORIGIN, localhost und die Bind-Adresse mit Port,
// dazu HERDR_APP_ALLOWED_HOSTS (Komma oder Leerzeichen). 0.0.0.0 und :: sind keine Namen, unter denen jemand anfragt.
export function allowedHosts(o: { origin: string; host: string; port: number; extra?: string }): Set<string> {
  const s = new Set<string>();
  try { if (o.origin) s.add(new URL(o.origin).host.toLowerCase()); } catch {}
  for (const h of ["127.0.0.1", "localhost", "[::1]"]) s.add(`${h}:${o.port}`);
  const bind = (o.host || "").toLowerCase();
  if (bind && bind !== "0.0.0.0" && bind !== "::" && bind !== "[::]") s.add(`${bind.includes(":") && !bind.startsWith("[") ? `[${bind}]` : bind}:${o.port}`);
  // Einträge ohne Port gelten mit und ohne den Port der App (direkt bzw. hinter einem Proxy auf 80/443)
  for (const x of (o.extra || "").toLowerCase().split(/[\s,]+/)) if (x) { s.add(x); if (!/:\d+$/.test(x)) s.add(`${x}:${o.port}`); }
  return s;
}

export function hostOk(req: Request, allowed: Set<string>): boolean {
  const h = (req.headers.get("host") || "").toLowerCase();
  return !!h && allowed.has(h);
}

// Mit ORIGIN dieser oder ein anderer erlaubter Host (nicht der Name aus ORIGIN mit anderem Schema); ohne ORIGIN
// (lokaler Betrieb) http(s) mit einem erlaubten Host. Fehlender Origin und "null" nie.
export function originOk(req: Request, origin: string, allowed: Set<string>): boolean {
  const o = req.headers.get("origin");
  if (!o || o === "null") return false;
  if (origin && o === origin) return true;
  try {
    const u = new URL(o), h = u.host.toLowerCase();
    if (origin) { try { if (new URL(origin).hostname.toLowerCase() === u.hostname.toLowerCase()) return false; } catch {} }
    return /^https?:$/.test(u.protocol) && allowed.has(h);
  } catch { return false; }
}

// Teilen-Ziel der installierten App (POST /share ohne X-Herdr-App): Android schickt es ohne oder mit Origin "null",
// aber mit Sec-Fetch-Site "none" (vom Browser selbst ausgelöst). Eine fremde Seite ist cross-site oder same-site.
export function shareOk(req: Request, origin: string): boolean {
  const site = req.headers.get("sec-fetch-site");
  const o = req.headers.get("origin");
  if (site) return site === "none" || (site === "same-origin" && (!o || !origin || o === origin));
  return !origin || !o || o === "null" || o === origin;
}

// Schreibende Anfragen: eigener Origin und der Header der App (ein fremdes Formular kann ihn nicht setzen)
export function checkCsrf(req: Request, origin: string, allowed: Set<string>): boolean {
  if (req.method === "GET" || req.method === "HEAD") return true;
  return originOk(req, origin, allowed) && req.headers.get("x-herdr-app") === "1";
}

// Seiten der App: nur eigene Skripte, Stile mit style-Attributen (die Oberfläche setzt sie), Bilder auch als data:/blob:,
// Frames nur aus der App selbst (Vorschau und Browser laufen unter /preview und /browser), dazu der eigene Vorschau-Host.
export function pageHeaders(previewOrigin = ""): Record<string, string> {
  const csp = [
    "default-src 'self'",
    "script-src 'self'",
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob:",
    "media-src 'self' blob:",
    "font-src 'self' data:",
    "connect-src 'self' ws: wss:" + (previewOrigin ? " " + previewOrigin : ""),
    "worker-src 'self'",
    "frame-src 'self'" + (previewOrigin ? " " + previewOrigin : ""),
    "manifest-src 'self'",
    "object-src 'none'",
    "base-uri 'none'",
    "form-action 'self'",
    "frame-ancestors 'self'",
  ].join("; ");
  return {
    "content-security-policy": csp,
    "x-frame-options": "SAMEORIGIN",
    "x-content-type-options": "nosniff",
    "referrer-policy": "same-origin",
    "permissions-policy": "camera=(), geolocation=(), payment=(), usb=(), microphone=(self)",
    "cross-origin-opener-policy": "same-origin",
  };
}

// Cookies für den Dev-Server ohne die eigenen der App und ohne Cloudflare Access
const OWN = /^(?:__Host-)?(?:herdr_|CF_)/;
export function stripOwnCookies(cookie: string | null): string {
  return (cookie || "").split(";").map(s => s.trim()).filter(s => s && !OWN.test(s.split("=")[0].trim())).join("; ");
}

// Fehlversuche je Adresse plus eine globale Obergrenze; Speicher begrenzt (älteste Adresse fliegt zuerst)
export class LoginThrottle {
  private ips = new Map<string, number[]>();
  private all: number[] = [];
  constructor(private o: { perIp: number; global: number; windowMs: number; now?: () => number; maxIps?: number }) {}
  private t() { return (this.o.now || Date.now)(); }
  private prune(a: number[]) { const t = this.t(); return a.filter(x => t - x < this.o.windowMs); }
  allowed(ip: string): boolean {
    this.all = this.prune(this.all);
    if (this.all.length >= this.o.global) return false;
    const a = this.prune(this.ips.get(ip) || []);
    if (a.length) this.ips.set(ip, a); else this.ips.delete(ip);
    return a.length < this.o.perIp;
  }
  fail(ip: string) {
    const t = this.t();
    this.all.push(t);
    const a = this.ips.get(ip) || [];
    this.ips.delete(ip); a.push(t); this.ips.set(ip, a);
    const max = this.o.maxIps ?? 10_000;
    while (this.ips.size > max) this.ips.delete(this.ips.keys().next().value!);
  }
  size() { return this.ips.size; }
}

// Adresse des Aufrufers: hinter Cloudflare aus cf-connecting-ip (nur sinnvoll, wenn Cloudflare davor steht), sonst Socket
export function clientIp(req: Request, socketIp: string | undefined, behindCloudflare: boolean): string {
  if (behindCloudflare) { const c = req.headers.get("cf-connecting-ip"); if (c) return c.trim().slice(0, 64); }
  return socketIp || "?";
}

// cf-connecting-ip nur glauben, wenn der Installer den Tunnel selbst als Container betreibt (HERDR_APP_TRUST_CF_IP=1)
// und die Verbindung vom eigenen Rechner kommt; sonst könnte jeder Proxy auf localhost den Kopf vom Client durchreichen.
export function behindTunnel(socketIp: string | undefined, trust: string | undefined): boolean {
  return trust === "1" && !!socketIp && /^(127\.|::1$|::ffff:127\.)/.test(socketIp);
}
