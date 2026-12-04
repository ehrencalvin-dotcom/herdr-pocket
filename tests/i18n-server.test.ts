import { test, expect } from "bun:test";
import { readdirSync, readFileSync } from "fs";
import { join } from "path";

// Jede feste deutsche Fehlermeldung des Servers (fail(…), Fehlerklassen) braucht eine englische Fassung in web/lang-en.js.
// Ausgenommen: Antworten der Agent-Schnittstelle, die lesen Agents, nicht Menschen in der Oberfläche.
const AGENT_API = new Set(["message fehlt", "on fehlt", "Zu viele Mitteilungen, bitte später"]);

test("Server-Fehlermeldungen haben eine englische Fassung", () => {
  const root = join(import.meta.dir, "..");
  const src = readFileSync(join(root, "web/lang-en.js"), "utf8");
  const EN = JSON.parse(src.slice(src.indexOf("{"), src.lastIndexOf("}") + 1));
  const missing: string[] = [];
  for (const f of readdirSync(join(root, "server")).filter(f => f.endsWith(".ts"))) {
    const t = readFileSync(join(root, "server", f), "utf8");
    for (const m of t.matchAll(/(?:fail\(\s*\d+\s*,|Error\(\s*\d+\s*,|Error\()\s*"([^"{}$]+)"/g)) {
      const x = m[1];
      if (/[äöüßÄÖÜ]|\b(der|die|das|nicht|ist|kein|keine|bitte|fehlt|ungültig)\b/.test(x) && !(x in EN) && !AGENT_API.has(x)) missing.push(f + ": " + x);
    }
  }
  expect(missing).toEqual([]);
});
