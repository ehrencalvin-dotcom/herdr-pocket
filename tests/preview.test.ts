import { test, expect, afterAll } from "bun:test";
import { parseSs, matchPreviews, parsePath, cookiePort, previewCookie, previewRequestHeaders, proxyPreview } from "../server/preview.ts";

const SS = `LISTEN 0      512        127.0.0.1:36605 0.0.0.0:* users:(("claude",pid=8562,fd=26))
LISTEN 0      4096         0.0.0.0:22    0.0.0.0:*
LISTEN 0      511          0.0.0.0:5173  0.0.0.0:* users:(("node",pid=100,fd=21))
LISTEN 0      511             [::]:5173     [::]:* users:(("node",pid=100,fd=22))
LISTEN 0      511            [::1]:3000     [::]:* users:(("next-server",pid=200,fd=21))
LISTEN 0      512    192.168.30.21:7683  0.0.0.0:* users:(("bun",pid=300,fd=5))
LISTEN 0      511        127.0.0.1:8000  0.0.0.0:* users:(("python3",pid=400,fd=3))
LISTEN 0      511        127.0.0.1:9222  0.0.0.0:* users:(("node",pid=500,fd=3))`;

test("parseSs: lokale Ports mit Prozess, LAN-Adressen und Ports ohne Prozess fallen weg", () => {
  expect(parseSs(SS)).toEqual([
    { port: 36605, host: "127.0.0.1", pid: 8562, name: "claude" },
    { port: 5173, host: "127.0.0.1", pid: 100, name: "node" },
    { port: 3000, host: "[::1]", pid: 200, name: "next-server" },
    { port: 8000, host: "127.0.0.1", pid: 400, name: "python3" },
    { port: 9222, host: "127.0.0.1", pid: 500, name: "node" },
  ]);
});

test("matchPreviews: nur Prozesse im Ordner eines Agents, ohne Claude, eigene und gesperrte Ports", () => {
  const cwd: Record<number, string> = { 8562: "/h/src/app", 100: "/h/src/app/web", 200: "/h/src/shop", 400: "/tmp", 500: "/h/src/app" };
  const p = matchPreviews(parseSs(SS), pid => cwd[pid] ?? null, ["/h/src/app", "/h/src/shop", "/h/src/ap"], new Set([9222]), 999);
  expect(p).toEqual([
    { port: 3000, host: "[::1]", name: "next-server", cwd: "/h/src/shop" },
    { port: 5173, host: "127.0.0.1", name: "node", cwd: "/h/src/app" },
  ]);
});

test("parsePath und Cookie", () => {
  expect(parsePath("/preview/5173/src/main.ts")).toEqual({ port: 5173, rest: "/src/main.ts" });
  expect(parsePath("/preview/5173")).toEqual({ port: 5173, rest: null });
  expect(parsePath("/preview/99999/")).toBeNull();
  expect(parsePath("/previewx/1")).toBeNull();
  expect(cookiePort(new Request("http://x/", { headers: { cookie: "a=1; herdr_preview=5173" } }))).toBe(5173);
  expect(cookiePort(new Request("http://x/"))).toBeNull();
  expect(previewCookie(5173, true)).toBe("herdr_preview=5173; Path=/; HttpOnly; SameSite=Lax; Secure");
  expect(previewCookie(null, false)).toContain("Max-Age=0");
});

test("previewRequestHeaders: Anmeldung bleibt draußen, Origin und Referer zeigen auf den Dev-Server", () => {
  const h = previewRequestHeaders(new Headers({ cookie: "CF_Authorization=geheim; sid=abc; herdr_preview=5173", "cf-access-jwt-assertion": "jwt", origin: "https://app", referer: "https://app/preview/5173/login?x=1", "x-herdr-app": "1", accept: "text/html" }), "http://127.0.0.1:5173");
  expect(h.get("cookie")).toBe("sid=abc");
  expect(h.get("cf-access-jwt-assertion")).toBeNull();
  expect(h.get("x-herdr-app")).toBeNull();
  expect(h.get("origin")).toBe("http://127.0.0.1:5173");
  expect(h.get("referer")).toBe("http://127.0.0.1:5173/login?x=1");
  expect(h.get("accept")).toBe("text/html");
});

const dev: ReturnType<typeof Bun.serve> = Bun.serve({
  port: 0, hostname: "127.0.0.1",
  fetch(req): Response {
    const u = new URL(req.url);
    if (u.pathname === "/evil") { const h = new Headers({ "content-type": "text/html", "service-worker-allowed": "/" }); for (const c of ["herdr_session=x; Path=/", "__Host-herdr_s=y; Path=/; Secure", "CF_Authorization=z; Path=/", "eigen=1; Path=/", "zwei=1; Domain=a; Domain=example.com; Path=/"]) h.append("set-cookie", c); return new Response("ok", { headers: h }); }
    if (u.pathname === "/sw.js") return new Response("self.onfetch=()=>{}", { headers: { "content-type": "text/javascript" } });
    if (u.pathname === "/go") return new Response(null, { status: 302, headers: { location: "/ziel" } });
    if (u.pathname === "/abs") return new Response(null, { status: 302, headers: { location: `http://localhost:${dev.port}/da` } });
    return new Response("<p>" + u.pathname + "|" + (req.headers.get("cookie") || "") + "</p>", { headers: { "content-type": "text/html", "x-frame-options": "DENY", "set-cookie": "sid=1; Path=/; Domain=localhost" } });
  },
});
afterAll(() => dev.stop(true));
const P = { port: dev.port, host: "127.0.0.1", name: "node", cwd: "/x" };

test("proxyPreview: Inhalt, Einbetten erlaubt, Cookie für den Port, Weiterleitungen bleiben in der Vorschau", async () => {
  const r = await proxyPreview(new Request("https://app/preview/x/seite", { headers: { cookie: "sid=1" } }), P, "/seite", true, true);
  expect(await r.text()).toBe("<p>/seite|sid=1</p>");
  expect(r.headers.get("x-frame-options")).toBeNull();
  const cookies = r.headers.getSetCookie();
  expect(cookies).toContain("sid=1; Path=/");
  expect(cookies.some(c => c.startsWith("herdr_preview=" + dev.port))).toBe(true);
  const g = await proxyPreview(new Request("https://app/x"), P, "/go", true, false);
  expect(g.headers.get("location")).toBe("/preview/" + dev.port + "/ziel");
  const a = await proxyPreview(new Request("https://app/x"), P, "/abs", false, false);
  expect(a.headers.get("location")).toBe("/preview/" + dev.port + "/da");
  // Über den Rückfallweg (absoluter Pfad) setzt die App kein neues Cookie
  const f = await proxyPreview(new Request("https://app/@vite/client"), P, "/@vite/client", false, false);
  expect(f.headers.getSetCookie().some(c => c.startsWith("herdr_preview"))).toBe(false);
});

test("proxyPreview: Dev-Server aus meldet 502", async () => {
  const r = await proxyPreview(new Request("https://app/x"), { ...P, port: 1 }, "/", true, false);
  expect(r.status).toBe(502);
});

test("previewRequestHeaders: das Sitzungs-Cookie der eigenen Anmeldung geht nie an den Dev-Server", () => {
  const h = previewRequestHeaders(new Headers({ cookie: "herdr_session=geheim; sid=abc; __Host-herdr_session=x; CF_AppSession=y" }), "http://127.0.0.1:5173");
  expect(h.get("cookie")).toBe("sid=abc");
});

test("proxyPreview: keine Cookies mit Namen der App oder von Access, kein Service Worker aus der Vorschau", async () => {
  const r = await proxyPreview(new Request("https://app/preview/x/evil"), P, "/evil", true, true);
  const c = r.headers.getSetCookie();
  expect(c.some(x => /^(__Host-)?herdr_(?!preview=)/i.test(x) || /^CF_/i.test(x))).toBe(false);
  expect(c).toContain("eigen=1; Path=/");
  // Mehrere Domain-Attribute: alle weg (der Browser nähme das letzte, also die Elterndomain)
  expect(c.find(x => x.startsWith("zwei="))).toBe("zwei=1; Path=/");
  expect(r.headers.get("service-worker-allowed")).toBeNull();
  const sw = await proxyPreview(new Request("https://app/sw.js", { headers: { "service-worker": "script" } }), P, "/sw.js", false, true);
  expect(sw.status).toBe(403);
});
