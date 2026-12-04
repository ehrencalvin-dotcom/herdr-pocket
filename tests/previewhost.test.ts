import { test, expect } from "bun:test";
import { PreviewGate, previewOrigin, targetPath, PV_COOKIE } from "../server/previewhost.ts";

const gate = (t = { v: 1_000_000 }) => ({ t, g: new PreviewGate({ now: () => t.v }) });

test("Ticket gilt genau einmal und ergibt eine Sitzung", () => {
  const { g } = gate();
  const tk = g.ticket();
  const s = g.redeem(tk);
  expect(s).toBeString();
  expect(g.sessionOk(s!)).toBe(true);
  expect(g.redeem(tk)).toBeNull();
});

test("Ticket verfällt nach 60 Sekunden", () => {
  const { t, g } = gate();
  const tk = g.ticket();
  t.v += 61_000;
  expect(g.redeem(tk)).toBeNull();
});

test("Sitzung verfällt nach 12 Stunden", () => {
  const { t, g } = gate();
  const s = g.redeem(g.ticket())!;
  t.v += 12 * 3600_000 - 1;
  expect(g.sessionOk(s)).toBe(true);
  t.v += 2;
  expect(g.sessionOk(s)).toBe(false);
});

test("Gefälschte oder fremde Werte werden abgelehnt", () => {
  const { g } = gate();
  const other = new PreviewGate();
  expect(g.redeem(other.ticket())).toBeNull();
  expect(g.sessionOk(other.redeem(other.ticket())!)).toBe(false);
  expect(g.sessionOk("")).toBe(false);
  expect(g.sessionOk("abc.def")).toBe(false);
  expect(g.redeem("x")).toBeNull();
  // Ein Ticket ist keine Sitzung und umgekehrt
  expect(g.sessionOk(g.ticket())).toBe(false);
  expect(g.redeem(g.redeem(g.ticket())!)).toBeNull();
});

test("Cookie: HttpOnly, eigener Name, bei https SameSite=None und Secure", () => {
  const { g } = gate();
  expect(PV_COOKIE.startsWith("herdr_")).toBe(true);
  const c = g.cookie("tok", true);
  expect(c).toContain(PV_COOKIE + "=tok");
  expect(c).toContain("HttpOnly");
  expect(c).toContain("SameSite=None");
  expect(c).toContain("Secure");
  expect(g.cookie("tok", false)).toContain("SameSite=Lax");
});

test("Vorschau-Origin: gültig, ohne Pfad, anderer Host als die App", () => {
  expect(previewOrigin("", "https://a.example")).toBe("");
  expect(previewOrigin("https://pv.example/", "https://a.example")).toBe("https://pv.example");
  expect(() => previewOrigin("https://a.example", "https://a.example")).toThrow();
  expect(() => previewOrigin("https://pv.example/x", "https://a.example")).toThrow();
  expect(() => previewOrigin("ftp://pv.example", "https://a.example")).toThrow();
});

test("Ziel nach der Anmeldung nur innerhalb der Vorschau", () => {
  expect(targetPath("/preview/5173/")).toBe("/preview/5173/");
  expect(targetPath("/preview/5173/a?b=1")).toBe("/preview/5173/a?b=1");
  expect(targetPath("https://evil.example/")).toBe("/");
  expect(targetPath("//evil.example/")).toBe("/");
  expect(targetPath("/preview/5173/\\evil")).toBe("/");
  expect(targetPath(null)).toBe("/");
});

import { previewHostRoute } from "../server/previewhost.ts";

const PO = "https://pv.example", AO = "https://app.example";
function deps(g = new PreviewGate()) {
  const calls: any[] = [];
  return {
    calls, g,
    d: {
      gate: g, origin: PO, appOrigin: AO, secure: true,
      find: async (port: number) => (port === 5173 ? { port, host: "127.0.0.1", name: "node", cwd: "/p" } : null),
      proxy: async (_r: Request, p: any, path: string, via: boolean) => { calls.push({ p: p.port, path, via }); return new Response("dev", { headers: { "x-frame-options": "DENY" } }); },
      upgrade: (_r: Request, p: any, path: string) => { calls.push({ ws: p.port, path }); return new Response(null, { status: 101 }); },
    },
  };
}
const req = (path: string, h: Record<string, string> = {}, method = "GET") => { const r = new Request(PO + path, { method, headers: h }); return [r, new URL(r.url)] as const; };
const login = (g: PreviewGate) => "herdr_pv=" + g.redeem(g.ticket());

test("Vorschau-Host: Ticket einlösen setzt Cookie und leitet ins Ziel", async () => {
  const { g, d } = deps();
  const [r, u] = req("/__herdr/auth?t=" + encodeURIComponent(g.ticket()) + "&to=" + encodeURIComponent("/preview/5173/"));
  const res = (await previewHostRoute(r, u, d))!;
  expect(res.status).toBe(303);
  expect(res.headers.get("location")).toBe("/preview/5173/");
  expect(res.headers.get("set-cookie")).toContain("herdr_pv=");
});

test("Vorschau-Host: ungültiges Ticket 401", async () => {
  const { d } = deps();
  const [r, u] = req("/__herdr/auth?t=falsch&to=/preview/5173/");
  expect((await previewHostRoute(r, u, d))!.status).toBe(401);
});

test("Vorschau-Host: ohne Sitzung nichts vom Dev-Server", async () => {
  const { d, calls } = deps();
  const [r, u] = req("/preview/5173/");
  expect((await previewHostRoute(r, u, d))!.status).toBe(401);
  expect(calls.length).toBe(0);
});

test("Vorschau-Host: mit Sitzung zum Dev-Server, Einbetten nur durch die App", async () => {
  const { g, d, calls } = deps();
  const [r, u] = req("/preview/5173/x?y=1", { cookie: login(g) });
  const res = (await previewHostRoute(r, u, d))!;
  expect(await res.text()).toBe("dev");
  expect(calls[0]).toEqual({ p: 5173, path: "/x?y=1", via: true });
  expect(res.headers.get("content-security-policy")).toContain("frame-ancestors " + AO);
});

test("Vorschau-Host: absolute Pfade über das Port-Cookie, sonst 404", async () => {
  const { g, d, calls } = deps();
  const [r, u] = req("/@vite/client", { cookie: login(g) + "; herdr_preview=5173" });
  expect((await previewHostRoute(r, u, d))!.status).toBe(200);
  expect(calls[0]).toEqual({ p: 5173, path: "/@vite/client", via: false });
  const [r2, u2] = req("/api/state", { cookie: login(g) });
  expect((await previewHostRoute(r2, u2, d))!.status).toBe(404);
});

test("Vorschau-Host: unbekannter Port 404, ohne Schrägstrich 308", async () => {
  const { g, d } = deps();
  const c = { cookie: login(g) };
  const [r, u] = req("/preview/9999/", c);
  expect((await previewHostRoute(r, u, d))!.status).toBe(404);
  const [r2, u2] = req("/preview/5173", c);
  const res = (await previewHostRoute(r2, u2, d))!;
  expect(res.status).toBe(308);
  expect(res.headers.get("location")).toBe("/preview/5173/");
});

test("Vorschau-Host: Schreiben und WebSocket nur vom eigenen Origin", async () => {
  const { g, d, calls } = deps();
  const c = login(g);
  const [r, u] = req("/preview/5173/api", { cookie: c, origin: AO }, "POST");
  expect((await previewHostRoute(r, u, d))!.status).toBe(403);
  const [r2, u2] = req("/preview/5173/", { cookie: c, origin: "https://evil.example", upgrade: "websocket", connection: "Upgrade" });
  expect((await previewHostRoute(r2, u2, d))!.status).toBe(403);
  const [r3, u3] = req("/preview/5173/", { cookie: c, origin: PO, upgrade: "websocket", connection: "Upgrade" });
  expect((await previewHostRoute(r3, u3, d))!.status).toBe(101);
  expect(calls).toContainEqual({ ws: 5173, path: "/" });
});

test("Vorschau-Host: Ping ohne Sitzung, nur für die App lesbar", async () => {
  const { d } = deps();
  const [r, u] = req("/__herdr/ping", { origin: AO });
  const res = (await previewHostRoute(r, u, d))!;
  expect(res.status).toBe(204);
  expect(res.headers.get("access-control-allow-origin")).toBe(AO);
  expect(res.headers.get("access-control-allow-credentials")).toBe("true");
  const [r2, u2] = req("/__herdr/ping", { origin: "https://evil.example" });
  expect((await previewHostRoute(r2, u2, d))!.headers.get("access-control-allow-origin")).toBe(AO);
});
