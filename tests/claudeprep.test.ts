import { test, expect } from "bun:test";
import { mkdtempSync, readFileSync, writeFileSync, statSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import { prepareClaude } from "../server/claudeprep.ts";

const read = (h: string) => JSON.parse(readFileSync(join(h, ".claude.json"), "utf8"));

// Nach "claude auth login" fehlen Einrichtung und Theme: Claude zeigt beim ersten Start sonst die Theme-Auswahl
// und für jeden neuen Projektordner die Vertrauensfrage. Vertrauen erbt Claude vom übergeordneten Ordner.
test("Claude-Erststart: Einrichtung und Vertrauen in den Projektordner werden vorbelegt", () => {
  const h = mkdtempSync(join(tmpdir(), "cprep-"));
  writeFileSync(join(h, ".claude.json"), JSON.stringify({ oauthAccount: { emailAddress: "a@b.c" }, projects: { "/x/alt": { allowedTools: ["Bash"] } } }), { mode: 0o600 });
  expect(prepareClaude(h, "/home/alex/src")).toBe(true);
  const d = read(h);
  expect(d.hasCompletedOnboarding).toBe(true);
  // Theme nicht: Claude schreibt es beim Start nicht zurück, die Datei würde sonst vor jedem Start neu geschrieben
  expect(d.theme).toBeUndefined();
  expect(d.projects["/home/alex/src"].hasTrustDialogAccepted).toBe(true);
  // Vorhandenes bleibt
  expect(d.oauthAccount.emailAddress).toBe("a@b.c");
  expect(d.projects["/x/alt"].allowedTools).toEqual(["Bash"]);
  expect(statSync(join(h, ".claude.json")).mode & 0o077).toBe(0);
  // Zweiter Aufruf ändert nichts, auch wenn Claude inzwischen Felder entfernt hat, die uns nicht kümmern
  expect(prepareClaude(h, "/home/alex/src")).toBe(false);
});

test("Claude-Erststart: eigenes Theme bleibt unberührt, kaputte Datei wird nicht überschrieben, fehlende angelegt", () => {
  const h = mkdtempSync(join(tmpdir(), "cprep-"));
  writeFileSync(join(h, ".claude.json"), JSON.stringify({ theme: "light", hasCompletedOnboarding: true, projects: { "/r": { hasTrustDialogAccepted: false } } }));
  expect(prepareClaude(h, "/r")).toBe(true);
  expect(read(h).theme).toBe("light");
  // false legt Claude für jeden Ordner an, in dem noch nicht gefragt wurde
  expect(read(h).projects["/r"].hasTrustDialogAccepted).toBe(true);
  const k = mkdtempSync(join(tmpdir(), "cprep-"));
  writeFileSync(join(k, ".claude.json"), "{kaputt");
  expect(prepareClaude(k, "/r")).toBe(false);
  expect(readFileSync(join(k, ".claude.json"), "utf8")).toBe("{kaputt");
  const n = mkdtempSync(join(tmpdir(), "cprep-"));
  expect(prepareClaude(n, "/r")).toBe(true);
  expect(read(n)).toMatchObject({ hasCompletedOnboarding: true, projects: { "/r": { hasTrustDialogAccepted: true } } });
});
