import { test, expect } from "bun:test";
import { usageView } from "../server/usage.ts";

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
