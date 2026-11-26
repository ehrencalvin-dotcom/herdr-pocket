import { test, expect, afterAll } from "bun:test";
import { mkdtempSync, mkdirSync, writeFileSync, utimesSync, existsSync, rmSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import { cleanOld, usage } from "../server/cleanup.ts";

const root = mkdtempSync(join(tmpdir(), "herdr-clean-"));
afterAll(() => rmSync(root, { recursive: true, force: true }));

test("cleanOld: alte Upload-Ordner und eigene Bilder weg, Fremdes und Neues bleibt", () => {
  const up = join(root, "uploads"), img = join(root, "bilder");
  mkdirSync(join(up, "2026-10-01T10-00-00-000Z"), { recursive: true }); writeFileSync(join(up, "2026-10-01T10-00-00-000Z", "alt.pdf"), "x".repeat(100));
  mkdirSync(join(up, "2026-11-25T10-00-00-000Z"), { recursive: true }); writeFileSync(join(up, "2026-11-25T10-00-00-000Z", "neu.pdf"), "y".repeat(50));
  mkdirSync(join(up, "privat"));
  mkdirSync(img); writeFileSync(join(img, "herdr-app-alt.png"), "p"); writeFileSync(join(img, "urlaub.png"), "u"); writeFileSync(join(img, "herdr-app-neu.png"), "n");
  const now = new Date(2026, 10, 26).getTime(), old = new Date(2026, 9, 1).getTime() / 1000;
  for (const p of [join(up, "2026-10-01T10-00-00-000Z"), join(up, "privat"), join(img, "herdr-app-alt.png"), join(img, "urlaub.png")]) utimesSync(p, old, old);
  expect(usage(up, img)).toEqual({ uploads: { count: 2, bytes: 150 }, images: { count: 2, bytes: 2 } });
  expect(cleanOld(up, img, 0, now)).toBe(0);
  expect(cleanOld(up, img, 30, now)).toBe(2);
  expect(existsSync(join(up, "2026-10-01T10-00-00-000Z"))).toBe(false);
  expect(existsSync(join(up, "2026-11-25T10-00-00-000Z"))).toBe(true);
  expect(existsSync(join(up, "privat"))).toBe(true);
  expect(existsSync(join(img, "urlaub.png"))).toBe(true);
  expect(existsSync(join(img, "herdr-app-neu.png"))).toBe(true);
  expect(existsSync(join(img, "herdr-app-alt.png"))).toBe(false);
});
