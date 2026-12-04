import { test, expect } from "bun:test";
import { mkdtempSync, readFileSync, statSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import { iconLetter, pngSize, AppIcons, IconError, manifestFor } from "../server/appicon.ts";

// Kleinstes PNG, das die Prüfung braucht: Signatur, IHDR mit Breite und Höhe, IEND
function png(w: number, h: number, extra = 0): Uint8Array {
  const b = new Uint8Array(8 + 25 + extra + 12);
  b.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], 0);
  const dv = new DataView(b.buffer);
  dv.setUint32(8, 13); b.set([0x49, 0x48, 0x44, 0x52], 12); dv.setUint32(16, w); dv.setUint32(20, h);
  b.set([0x49, 0x45, 0x4e, 0x44], b.length - 8);
  return b;
}

test("Buchstabe des Icons: erster Buchstabe groß, sonst H", () => {
  expect(iconLetter("Alfred")).toBe("A");
  expect(iconLetter("  ärna")).toBe("Ä");
  expect(iconLetter("")).toBe("H");
  expect(iconLetter("<script>")).toBe("H");
  expect(iconLetter("42 Bots")).toBe("H");
});

test("PNG-Prüfung liest Breite und Höhe, alles andere ist kein PNG", () => {
  expect(pngSize(png(192, 192))).toEqual({ w: 192, h: 192 });
  expect(pngSize(new TextEncoder().encode("<svg onload=alert(1)>"))).toBeNull();
  expect(pngSize(new Uint8Array(10))).toBeNull();
});

test("Icons werden nur für den passenden Buchstaben und mit richtiger Größe gespeichert", () => {
  const dir = mkdtempSync(join(tmpdir(), "icons-"));
  const icons = new AppIcons(dir);
  expect(icons.version("A")).toBe("");
  expect(icons.file(192, "A")).toBeNull();
  // falsche Größe, kein PNG, zu groß: abgelehnt, nichts gespeichert
  expect(() => icons.save("A", { 192: png(100, 100), 512: png(512, 512) })).toThrow(IconError);
  expect(() => icons.save("A", { 192: new Uint8Array(50), 512: png(512, 512) })).toThrow(IconError);
  expect(() => icons.save("A", { 192: png(192, 192, 400_000), 512: png(512, 512) })).toThrow(IconError);
  expect(() => icons.save("AB", { 192: png(192, 192), 512: png(512, 512) })).toThrow(IconError);
  expect(icons.version("A")).toBe("");
  const v = icons.save("A", { 192: png(192, 192), 512: png(512, 512) });
  expect(v).toMatch(/^[0-9a-f]{8,}$/);
  expect(icons.version("A")).toBe(v);
  expect(pngSize(icons.file(512, "A")!)).toEqual({ w: 512, h: 512 });
  // Datei nur für den Besitzer lesbar wie der übrige Zustand
  expect(statSync(join(dir, "app-icon-192.png")).mode & 0o077).toBe(0);
  // Name geändert (anderer Buchstabe): gespeicherte Icons gelten nicht mehr
  expect(icons.version("E")).toBe("");
  expect(icons.file(192, "E")).toBeNull();
  // Neuer Start liest den gespeicherten Stand
  expect(new AppIcons(dir).version("A")).toBe(v);
});

test("Manifest trägt den Namen der App und versionierte Icon-Adressen", () => {
  const base = JSON.parse(readFileSync(join(import.meta.dir, "../web/manifest.webmanifest"), "utf8"));
  const m = manifestFor(base, "Alfred", "abc123");
  expect(m.name).toBe("Alfred");
  expect(m.short_name).toBe("Alfred");
  expect(m.icons.map((i: any) => i.src)).toEqual(["/icon-192.png?v=abc123", "/icon-512.png?v=abc123"]);
  expect(m.share_target).toEqual(base.share_target);
  // ohne eigene Icons bleiben die Adressen ohne Version
  expect(manifestFor(base, "herdr", "").icons.map((i: any) => i.src)).toEqual(["/icon-192.png", "/icon-512.png"]);
  // Vorlage bleibt unverändert
  expect(base.name).toBe("herdr");
});
