import { test, expect } from "bun:test";
import { mkdtempSync, readFileSync, statSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import { setupSteps, setupDone, markSetupDone } from "../server/setup.ts";

const acc = (provider: string, installed: boolean, loggedIn: boolean) => ({ provider, installed, loggedIn, account: loggedIn ? "x" : null } as any);

test("Schritte folgen den gewählten Agents; GitHub nur mit eingeschalteter GitHub-Funktion", () => {
  expect(setupSteps({ kinds: ["claude", "codex"], gh: true } as any)).toEqual(["claude", "codex", "gh"]);
  expect(setupSteps({ kinds: ["codex", "opencode"], gh: false } as any)).toEqual(["codex"]);
  expect(setupSteps({ kinds: ["opencode"], gh: true } as any)).toEqual(["gh"]);
});

test("erledigt merkt sich der Server, Datei nur für den Benutzer lesbar", () => {
  const d = mkdtempSync(join(tmpdir(), "setup-"));
  expect(setupDone(d)).toBe(false);
  markSetupDone(d, 1234);
  expect(setupDone(d)).toBe(true);
  expect(JSON.parse(readFileSync(join(d, "setup.json"), "utf8"))).toEqual({ done: true, at: 1234 });
  expect(statSync(join(d, "setup.json")).mode & 0o777).toBe(0o600);
});

test("Assistent erscheint nur beim ersten Besuch und nur, wenn ein gewähltes Konto fehlt", async () => {
  const { shouldShow } = await import("../server/setup.ts");
  expect(shouldShow(false, [acc("claude", true, false)])).toBe(true);
  expect(shouldShow(false, [acc("claude", true, true), acc("gh", true, true)])).toBe(false);
  expect(shouldShow(true, [acc("claude", true, false)])).toBe(false);
  // Nicht installiert lässt sich im Assistenten nicht anmelden: zählt nicht als fehlend
  expect(shouldShow(false, [acc("codex", false, false)])).toBe(false);
});
