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

// Alle Zweige einmal: jeder text und hint muss als ganzer Satz in web/lang-en.js stehen,
// sonst greifen auf Englisch nur Teilstücke („herdr running und antwortet“)
import { render, type Check } from "../server/doctor.ts";
import { tr } from "../server/i18n.ts";
import { readFileSync } from "fs";
import { join } from "path";
const EN: Record<string, string> = (() => { const s = readFileSync(join(import.meta.dir, "../web/lang-en.js"), "utf8"); return JSON.parse(s.slice(s.indexOf("{"), s.lastIndexOf("}") + 1)); })();
function allChecks(): Check[] {
  const none = { ...base, herdr: false, kinds: ["claude", "codex", "opencode"], tools: {}, origin: "http://x", auth: "none" as const, pushSubs: 0,
    browser: { configured: true, on: true, running: false }, usageStatusline: false, update: { behind: 1 }, commit: "" };
  return [
    ...diagnose(base), ...diagnose({ ...base, auth: "local", pushSubs: 3, update: { behind: 0 }, commit: "" }), ...diagnose(none),
    ...diagnose({ ...none, update: { behind: 4 }, diskFreeBytes: 1.25e9 }), ...diagnose({ ...base, diskFreeBytes: 8e9 }),
  ];
}
// Typische deutsche Wörter und Umlaute; in einem englischen Satz darf keins davon stehen
const GERMAN = /[äöüßÄÖÜ]|\b(ist|und|nicht|der|die|das|frei|noch|nur|läuft|fehlt|Gerät|Geräten|Anmeldung|verfügbar|Stand|aktiv|Verbindung|Keine?|Kein|oder|im|auf|bald|eigene|antwortet|einschalten|öffnen|Einstellungen)\b/;

test("doctor: jeder Text und Hinweis hat einen ganzen englischen Eintrag", () => {
  const keys = new Set<string>();
  for (const c of allChecks()) { keys.add(c.text); if (c.hint) keys.add(c.hint); }
  const missing = [...keys].filter(k => !Object.prototype.hasOwnProperty.call(EN, k));
  expect(missing).toEqual([]);
});

test("doctor: auf Englisch kein deutsches Wort, Werte eingesetzt und nach Sprache formatiert", () => {
  for (const c of allChecks()) {
    const r = render(c, s => tr(s, "en"), "en");
    expect(r.text).not.toMatch(GERMAN);
    if (r.hint) expect(r.hint).not.toMatch(GERMAN);
    expect(r.text).not.toContain("{");
    expect((r as any).vars).toBeUndefined();
  }
  const low = diagnose({ ...base, diskFreeBytes: 1.25e9 }).find(c => c.id === "disk")!;
  expect(render(low, s => tr(s, "en"), "en").text).toBe("Only 1.2 GB free");
  expect(render(low, s => tr(s, "de"), "de").text).toBe("Nur noch 1,2 GB frei");
  const up = diagnose({ ...base, commit: "abcdef123" }).find(c => c.id === "update")!;
  expect(render(up, s => tr(s, "en"), "en").text).toBe("Up to date abcdef1");
  const codex = diagnose({ ...base, kinds: ["codex"], tools: { ...base.tools, codex: false } }).find(c => c.id === "tool:codex")!;
  expect(render(codex, s => tr(s, "de"), "de").text).toBe("codex ist nicht installiert");
});
