import { test, expect } from "bun:test";
import { mkdtempSync, statSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import { ensureAgentToken, agentAuthOk, NotifyLimit } from "../server/agentapi.ts";

test("ensureAgentToken: einmal erzeugt, nur für den Dienst lesbar, bleibt gleich", () => {
  const d = mkdtempSync(join(tmpdir(), "agt-"));
  const t = ensureAgentToken(d);
  expect(t).toMatch(/^[\w-]{40,}$/);
  expect(statSync(join(d, "agent-token")).mode & 0o777).toBe(0o600);
  expect(ensureAgentToken(d)).toBe(t);
});

test("agentAuthOk: nur von diesem Rechner und nur mit dem richtigen Token", () => {
  const r = (h: Record<string, string>) => new Request("http://127.0.0.1/api/agent/notify", { method: "POST", headers: h });
  expect(agentAuthOk(r({ "x-herdr-agent-token": "abc" }), "abc", "127.0.0.1")).toBe(true);
  expect(agentAuthOk(r({ "x-herdr-agent-token": "abc" }), "abc", "::ffff:127.0.0.1")).toBe(true);
  expect(agentAuthOk(r({ "x-herdr-agent-token": "abc" }), "abc", "192.168.1.9")).toBe(false);
  expect(agentAuthOk(r({ "x-herdr-agent-token": "abd" }), "abc", "127.0.0.1")).toBe(false);
  expect(agentAuthOk(r({}), "abc", "127.0.0.1")).toBe(false);
  // App lauscht nur auf der LAN-Adresse: Verbindungen von dieser eigenen Adresse zählen als lokal, andere nicht
  expect(agentAuthOk(r({ "x-herdr-agent-token": "abc" }), "abc", "192.168.1.9", ["192.168.1.9"])).toBe(true);
  expect(agentAuthOk(r({ "x-herdr-agent-token": "abc" }), "abc", "192.168.1.8", ["192.168.1.9"])).toBe(false);
  // über den Tunnel kommt alles von 127.0.0.1, deshalb nie mit Cloudflare-Kopfzeilen
  expect(agentAuthOk(r({ "x-herdr-agent-token": "abc", "cf-connecting-ip": "1.2.3.4" }), "abc", "127.0.0.1")).toBe(false);
});

test("NotifyLimit: höchstens 10 Mitteilungen je Minute", () => {
  let now = 0;
  const l = new NotifyLimit(10, 60_000, () => now);
  for (let i = 0; i < 10; i++) expect(l.take()).toBe(true);
  expect(l.take()).toBe(false);
  now = 60_001;
  expect(l.take()).toBe(true);
});
