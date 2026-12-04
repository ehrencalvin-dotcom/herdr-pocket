import { test, expect } from "bun:test";
import { usageView, usageFor, sendAt } from "../server/usage.ts";

const raw = { at: 1000, rate_limits: { five_hour: { used_percentage: 23.5, resets_at: 5000 }, seven_day: { used_percentage: 41.2, resets_at: 90000 } } };

test("rechnet beide Fenster in gerundete Prozent und Reset-Zeit in Millisekunden um", () => {
  expect(usageView(raw, 2000)).toEqual({ at: 1000000, five: { pct: 24, resetsAt: 5000000 }, week: { pct: 41, resetsAt: 90000000 } });
});

test("abgelaufenes Fenster fällt weg, fehlende Daten ergeben null", () => {
  expect(usageView(raw, 6000)).toEqual({ at: 1000000, five: null, week: { pct: 41, resetsAt: 90000000 } });
  expect(usageView(null, 2000)).toBeNull();
  expect(usageView({ at: 1, rate_limits: {} }, 2000)).toBeNull();
  expect(usageView({ at: 1, rate_limits: { five_hour: { used_percentage: "x" } } } as any, 2000)).toBeNull();
});

test("limitAlerts: je Fenster und Schwelle (80, 95 Prozent) genau eine Meldung bis zum Zurücksetzen", async () => {
  const { limitAlerts } = await import("../server/usage.ts");
  const u = (p5: number, pw: number) => ({ at: 0, five: { pct: p5, resetsAt: 1000 }, week: { pct: pw, resetsAt: 9000 } });
  let r = limitAlerts(u(50, 10), []);
  expect(r.alerts).toEqual([]);
  r = limitAlerts(u(82, 10), r.sent);
  expect(r.alerts.map(a => [a.win, a.threshold])).toEqual([["five", 80]]);
  r = limitAlerts(u(85, 10), r.sent);
  expect(r.alerts).toEqual([]);
  r = limitAlerts(u(97, 96), r.sent);
  expect(r.alerts.map(a => [a.win, a.threshold])).toEqual([["five", 95], ["week", 95]]);
  // neues Fenster (anderes resetsAt): wieder melden, alte Einträge fallen weg
  r = limitAlerts({ at: 0, five: { pct: 81, resetsAt: 2000 }, week: null }, r.sent);
  expect(r.alerts.map(a => a.threshold)).toEqual([80]);
  expect(r.sent.every(k => k.includes("2000"))).toBe(true);
});

test("sendAt: fester Zeitpunkt, nach dem Zurücksetzen eines Fensters, sonst sofort", () => {
  const { sendAt } = require("../server/usage.ts");
  const now = 1_000_000;
  const u = { at: now, five: { pct: 100, resetsAt: now + 3_600_000 }, week: { pct: 40, resetsAt: now + 86_400_000 } };
  expect(sendAt({}, u, now)).toBeUndefined();
  expect(sendAt({ afterReset: "five" }, u, now)).toBe(now + 3_600_000 + 60_000);
  expect(sendAt({ afterReset: "week" }, u, now)).toBe(now + 86_400_000 + 60_000);
  expect(sendAt({ at: now + 5000 }, u, now)).toBe(now + 5000);
  expect(() => sendAt({ at: now - 1 }, u, now)).toThrow("Zeitpunkt");
  expect(() => sendAt({ at: now + 40 * 86_400_000 }, u, now)).toThrow("Zeitpunkt");
  expect(() => sendAt({ afterReset: "five" }, null, now)).toThrow("Limit");
  expect(() => sendAt({ afterReset: "five" }, { ...u, five: { pct: 10, resetsAt: now - 5 } }, now)).toThrow("Limit");
});

test("usageFor: jede Agent-Art ihr eigenes Abo, Senden nach dem Zurücksetzen auch für Codex", () => {
  const now = 1_700_000_000_000;
  const claude = { at: now, five: { pct: 50, resetsAt: now + 3600_000 }, week: null };
  const codex = { at: now, five: { pct: 90, resetsAt: now + 7200_000 }, week: { pct: 10, resetsAt: now + 86_400_000 } };
  const src = { claude: () => claude, codex: () => codex };
  expect(usageFor("claude", src)).toBe(claude);
  expect(usageFor(undefined, src)).toBe(claude);
  expect(usageFor("codex", src)).toBe(codex);
  expect(usageFor("opencode", src)).toBeNull();
  expect(sendAt({ afterReset: "five" }, usageFor("codex", src), now)).toBe(now + 7200_000 + 60_000);
  expect(sendAt({ afterReset: "week" }, usageFor("codex", src), now)).toBe(now + 86_400_000 + 60_000);
  expect(() => sendAt({ afterReset: "five" }, usageFor("opencode", src), now)).toThrow();
});
