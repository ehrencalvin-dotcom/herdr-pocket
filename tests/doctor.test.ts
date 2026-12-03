import { test, expect } from "bun:test";
import { diagnose, type DoctorInput } from "../server/doctor.ts";

const base: DoctorInput = {
  herdr: true, kinds: ["claude"], tools: { claude: true, codex: true, git: true, gh: true, rg: true },
  diskFreeBytes: 50e9, diskTotalBytes: 100e9, origin: "https://h.example", auth: "cloudflare", pushSubs: 1,
  browser: { configured: true, on: true, running: true }, usageStatusline: true, update: { behind: 0 }, commit: "abc",
};

test("diagnose: alles in Ordnung ergibt nur ok", () => {
  const r = diagnose(base);
  expect(r.every(c => c.level === "ok")).toBe(true);
  expect(r.map(c => c.id)).toContain("herdr");
});

test("diagnose: herdr nicht erreichbar ist ein Fehler mit Hinweis", () => {
  const c = diagnose({ ...base, herdr: false }).find(c => c.id === "herdr")!;
  expect(c.level).toBe("error");
  expect(c.hint).toBeTruthy();
});

test("diagnose: fehlendes Werkzeug nur, wenn der Agent-Typ gewählt ist", () => {
  expect(diagnose({ ...base, tools: { ...base.tools, codex: false } }).find(c => c.id === "tool:codex")).toBeUndefined();
  expect(diagnose({ ...base, kinds: ["claude", "codex"], tools: { ...base.tools, codex: false } }).find(c => c.id === "tool:codex")!.level).toBe("error");
});

test("diagnose: wenig Platz warnt, sehr wenig ist ein Fehler", () => {
  expect(diagnose({ ...base, diskFreeBytes: 8e9 }).find(c => c.id === "disk")!.level).toBe("warn");
  expect(diagnose({ ...base, diskFreeBytes: 1e9 }).find(c => c.id === "disk")!.level).toBe("error");
});

test("diagnose: ohne https, ohne Anmeldung und ohne Push gibt es Warnungen", () => {
  const r = diagnose({ ...base, origin: "http://192.168.1.5:7683", auth: "none", pushSubs: 0 });
  expect(r.find(c => c.id === "https")!.level).toBe("warn");
  expect(r.find(c => c.id === "auth")!.level).toBe("warn");
  expect(r.find(c => c.id === "push")!.level).toBe("warn");
});

test("diagnose: Browser eingeschaltet, läuft aber nicht, ist ein Fehler", () => {
  expect(diagnose({ ...base, browser: { configured: true, on: true, running: false } }).find(c => c.id === "browser")!.level).toBe("error");
  expect(diagnose({ ...base, browser: { configured: false, on: false, running: false } }).find(c => c.id === "browser")).toBeUndefined();
});
