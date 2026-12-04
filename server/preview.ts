// Vorschau der Dev-Server: Ports, die Prozesse im Projektordner eines Agents öffnen, erscheinen unter /preview/<port>/
// hinter derselben Anmeldung. Dev-Server laden vieles mit absoluten Pfaden (/@vite/client, /_next/...): solche Anfragen
// gehen über das Cookie herdr_preview an den zuletzt geöffneten Port, solange die App den Pfad nicht selbst kennt.
import { readlinkSync } from "fs";
import { responseHeaders } from "./browser.ts";
import { stripOwnCookies } from "./security.ts";

export const PREFIX = "/preview";
export const COOKIE = "herdr_preview";
export type Listener = { port: number; host: string; pid: number; name: string };
export type Preview = { port: number; host: string; name: string; cwd: string };

// ss -ltnpH: "LISTEN 0 511 127.0.0.1:5173 0.0.0.0:* users:(("node",pid=123,fd=21))"
export function parseSs(out: string): Listener[] {
  const res: Listener[] = [];
  const seen = new Set<number>();
  for (const line of out.split("\n")) {
    const f = line.trim().split(/\s+/);
    if (f.length < 5 || f[0] !== "LISTEN") continue;
    const m = f[3].match(/^(.*):(\d+)$/);
    const u = line.match(/users:\(\("([^"]+)",pid=(\d+)/);
    if (!m || !u) continue;
    const port = Number(m[2]);
    if (seen.has(port)) continue;
    seen.add(port);
    let host = m[1].replace(/%.*$/, "");
    // Auf allen Adressen: lokal über 127.0.0.1 bzw. ::1 erreichbar
    if (host === "0.0.0.0" || host === "*") host = "127.0.0.1";
    if (host === "[::]") host = "[::1]";
    // Nur lokale Adressen: was nur auf einer LAN-Adresse lauscht, ist kein Dev-Server
    if (!/^(127\.\d+\.\d+\.\d+|\[::1\]|localhost)$/.test(host)) continue;
    res.push({ port, host, pid: Number(u[2]), name: u[1] });
  }
  return res;
}

// Claude Code selbst öffnet Ports (IDE-Anbindung), die App und Chrome auch: nie anbieten
const SKIP_NAMES = new Set(["claude", "herdr", "ttyd", "sshd", "docker-proxy", "chrome"]);
export function matchPreviews(ls: Listener[], cwdOf: (pid: number) => string | null, roots: string[], skipPorts: Set<number>, selfPid = process.pid): Preview[] {
  const out: Preview[] = [];
  for (const l of ls) {
    if (skipPorts.has(l.port) || l.pid === selfPid || SKIP_NAMES.has(l.name)) continue;
    const cwd = cwdOf(l.pid);
    if (!cwd) continue;
    const root = roots.filter(r => cwd === r || cwd.startsWith(r + "/")).sort((a, b) => b.length - a.length)[0];
    if (root) out.push({ port: l.port, host: l.host, name: l.name, cwd: root });
  }
  return out.sort((a, b) => a.port - b.port);
}

export const procCwd = (pid: number): string | null => { try { return readlinkSync(`/proc/${pid}/cwd`); } catch { return null; } };

// /preview/5173/x?y -> { port: 5173, rest: "/x?y" }; /preview/5173 ohne Schrägstrich -> rest null (Weiterleitung)
export function parsePath(pathname: string): { port: number; rest: string | null } | null {
  const m = pathname.match(/^\/preview\/(\d{2,5})(\/.*)?$/);
  if (!m) return null;
  const port = Number(m[1]);
  if (port < 1 || port > 65535) return null;
  return { port, rest: m[2] ?? null };
}

export function cookiePort(req: Request): number | null {
  const m = (req.headers.get("cookie") || "").match(new RegExp("(?:^|;\\s*)" + COOKIE + "=(\\d{2,5})"));
  return m ? Number(m[1]) : null;
}
export const previewCookie = (port: number | null, secure: boolean) =>
  COOKIE + "=" + (port ?? "") + "; Path=/; HttpOnly; SameSite=Lax" + (secure ? "; Secure" : "") + (port ? "" : "; Max-Age=0");

// Anfrage an den Dev-Server: Anmelde-Cookies und Access-Header bleiben in der App, eigene Cookies des Dev-Servers gehen mit
const DROP_REQ = new Set(["host", "authorization", "connection", "upgrade", "keep-alive", "proxy-connection", "te", "trailer", "transfer-encoding",
  "sec-websocket-key", "sec-websocket-version", "sec-websocket-extensions", "sec-websocket-protocol", "content-length", "accept-encoding"]);
export function previewRequestHeaders(h: Headers, upstream: string): Headers {
  const out = new Headers();
  h.forEach((v, k) => {
    const l = k.toLowerCase();
    if (DROP_REQ.has(l) || l.startsWith("cf-") || l.startsWith("x-forwarded-") || l === "x-real-ip" || l.startsWith("x-herdr")) return;
    if (l === "cookie") {
      const keep = stripOwnCookies(v);
      if (keep) out.set("cookie", keep);
      return;
    }
    // Dev-Server prüfen Origin und Referer gegen ihre eigene Adresse
    if (l === "origin") { out.set(k, upstream); return; }
    if (l === "referer") { try { const u = new URL(v); const p = parsePath(u.pathname); out.set(k, upstream + (p ? p.rest || "/" : u.pathname) + u.search); } catch {} return; }
    out.set(k, v);
  });
  return out;
}

export const upstreamOf = (p: Preview) => "http://" + p.host + ":" + p.port;

export async function proxyPreview(req: Request, p: Preview, path: string, viaPrefix: boolean, secure: boolean): Promise<Response> {
  // Service Worker aus der Vorschau liefen im Origin der App und blieben nach dem Schließen aktiv: nie ausliefern
  if (req.headers.get("service-worker") === "script") return new Response("Service Worker in der Vorschau sind abgeschaltet", { status: 403, headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store" } });
  const up = upstreamOf(p);
  const hasBody = req.method !== "GET" && req.method !== "HEAD";
  let res: Response;
  try {
    res = await fetch(up + path, { method: req.method, headers: previewRequestHeaders(req.headers, up), body: hasBody ? await req.arrayBuffer() : undefined, redirect: "manual" });
  } catch {
    return new Response("Dev-Server auf Port " + p.port + " antwortet nicht", { status: 502, headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store" } });
  }
  // Weiterleitungen auf absolute Pfade bleiben in der Vorschau; Cookies des Dev-Servers gelten für die ganze Seite
  const h = responseHeaders(res.headers, viaPrefix ? PREFIX + "/" + p.port : "");
  const loc = h.get("location");
  if (loc) { try { const u = new URL(loc); if (/^(localhost|127\.0\.0\.1|\[::1\])$/.test(u.hostname) && Number(u.port) === p.port) h.set("location", PREFIX + "/" + p.port + u.pathname + u.search); } catch {} }
  h.delete("set-cookie");
  // Cookies mit den Namen der App oder von Cloudflare Access darf der Dev-Server nicht setzen (Anmeldung überschreiben)
  for (const c of res.headers.getSetCookie?.() ?? []) if (!/^\s*(__Host-|__Secure-)?(herdr_|CF_)/i.test(c)) h.append("set-cookie", c.replace(/;\s*domain=[^;]*/gi, ""));
  h.delete("service-worker-allowed");
  // Einbetten in der App erlauben (gleicher Origin)
  h.delete("x-frame-options");
  const csp = h.get("content-security-policy");
  if (csp) h.set("content-security-policy", csp.replace(/frame-ancestors[^;]*;?/i, ""));
  if (viaPrefix) h.append("set-cookie", previewCookie(p.port, secure));
  return new Response(res.body, { status: res.status, statusText: res.statusText, headers: h });
}
