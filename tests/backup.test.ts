import { test, expect } from "bun:test";
import { mkdtempSync, writeFileSync, readFileSync, statSync, existsSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import { makeExport, readExport, applyImport } from "../server/backup.ts";

function src() {
  const d = mkdtempSync(join(tmpdir(), "bk-"));
  writeFileSync(join(d, "jobs.json"), JSON.stringify([{ id: "a" }, { id: "b" }]));
  writeFileSync(join(d, "smtp.json"), JSON.stringify({ host: "smtp.x.de" }));
  writeFileSync(join(d, "activity.json"), "[]");
  writeFileSync(join(d, "telegram.key"), "123:geheim");
  writeFileSync(join(d, "auth.json"), JSON.stringify({ pass: "$argon2id$x" }));
  return d;
}

test("Export ohne Geheimnisse: nur Einstellungen, nichts Laufendes, kein Schlüssel", async () => {
  const e = await makeExport(src());
  expect(Object.keys(e.files).sort()).toEqual(["jobs.json", "smtp.json"]);
  expect(JSON.stringify(e)).not.toContain("geheim");
  expect(e.secrets).toBeUndefined();
});

test("Export mit Geheimnissen: verschlüsselt, nur mit dem richtigen Passwort lesbar", async () => {
  await expect(makeExport(src(), "kurz")).rejects.toThrow("mindestens 10");
  const e = await makeExport(src(), "ein gutes passwort");
  expect(JSON.stringify(e)).not.toContain("geheim");
  expect(JSON.stringify(e)).not.toContain("argon2id");
  await expect(readExport(e)).rejects.toThrow("Passwort eingeben");
  await expect(readExport(e, "falsches passwort")).rejects.toThrow("Passwort stimmt nicht");
  const r: any = await readExport(e, "ein gutes passwort");
  expect(r.secret).toBe(true);
  expect(r.files["telegram.key"]).toBe("123:geheim");
  // ohne Geheimnisse geht auch ohne Passwort
  const s: any = await readExport(e, undefined, true);
  expect(s.secret).toBe(false);
  expect(s.hasSecrets).toBe(true);
  expect(s.files["telegram.key"]).toBeUndefined();
});

test("Import: nur bekannte Dateien, gültiges JSON, Rechte 0600", async () => {
  await expect(readExport({ format: "etwas" })).rejects.toThrow("Keine Export-Datei");
  await expect(readExport({ format: "herdr-export", version: 1, files: { "jobs.json": "{kaputt" } })).rejects.toThrow("kein gültiges JSON");
  const r = await readExport({ format: "herdr-export", version: 1, files: { "jobs.json": "[]", "../../.bashrc": "boese", "activity.json": "[]" } });
  expect(Object.keys(r.files)).toEqual(["jobs.json"]);
  const e = await makeExport(src(), "ein gutes passwort");
  const dst = mkdtempSync(join(tmpdir(), "bk-"));
  const done = applyImport(dst, (await readExport(e, "ein gutes passwort")).files);
  expect(done.sort()).toEqual(["auth.json", "jobs.json", "smtp.json", "telegram.key"]);
  expect(readFileSync(join(dst, "telegram.key"), "utf8")).toBe("123:geheim");
  expect(statSync(join(dst, "telegram.key")).mode & 0o777).toBe(0o600);
  expect(existsSync(join(dst, "activity.json"))).toBe(false);
});

test("Import prüft die Form: jobs.json muss eine Liste sein, settings.json ein Objekt", async () => {
  const mk = (files: Record<string, string>) => ({ format: "herdr-export", version: 1, created: "", files });
  await expect(readExport(mk({ "jobs.json": "{}" }))).rejects.toThrow("jobs.json");
  await expect(readExport(mk({ "pins.json": "null" }))).rejects.toThrow("pins.json");
  await expect(readExport(mk({ "settings.json": "[]" }))).rejects.toThrow("settings.json");
  expect((await readExport(mk({ "jobs.json": "[]", "settings.json": "{}" }))).files).toEqual({ "jobs.json": "[]", "settings.json": "{}" });
});

test("Export enthält auch Vorlagen und stummgeschaltete Agents", async () => {
  const { PLAIN } = await import("../server/backup.ts");
  expect(PLAIN).toContain("snippets.json");
  expect(PLAIN).toContain("mutes.json");
});
