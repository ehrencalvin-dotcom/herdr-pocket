import { test, expect, afterAll } from "bun:test";
import { mkdtempSync, mkdirSync, rmSync, symlinkSync, writeFileSync, readFileSync } from "fs";
import { tmpdir } from "os";
import { join, dirname, basename } from "path";
import { uploadName, saveUpload, uploadPath } from "../server/uploads.ts";

const dir = mkdtempSync(join(tmpdir(), "herdr-up-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

test("uploadName: Pfadteile, Leerzeichen und Sonderzeichen fallen weg, Umlaute bleiben", () => {
  expect(uploadName("Rechnung März 2026.pdf")).toBe("Rechnung_März_2026.pdf");
  expect(uploadName("../../etc/passwd")).toBe("passwd");
  expect(uploadName("C:\\\\Users\\\\x\\\\bericht (1).docx")).toBe("bericht_1_.docx");
  expect(uploadName(".bashrc")).toBe("bashrc");
  expect(uploadName("")).toBe("datei");
  expect(uploadName("$$$")).toBe("datei");
});

test("saveUpload: eigener Ordner je Upload, gleicher Zeitpunkt kollidiert nicht", async () => {
  const now = new Date("2026-11-26T10:00:00.000Z");
  const a = await saveUpload(dir, new File(["eins"], "a b.txt"), now);
  const b = await saveUpload(dir, new File(["zwei"], "a b.txt"), now);
  expect(basename(a)).toBe("a_b.txt");
  expect(dirname(a)).toBe(join(dir, "2026-11-26T10-00-00-000Z"));
  expect(dirname(b)).toBe(join(dir, "2026-11-26T10-00-00-000Z-2"));
  expect(readFileSync(b, "utf8")).toBe("zwei");
  expect(uploadPath(dir, a)).toBe(a);
  expect(uploadPath(dir, b)).toBe(b);
});

test("uploadPath: nur Dateien direkt in einem Zeitstempel-Ordner", () => {
  mkdirSync(join(dir, "anders"), { recursive: true });
  writeFileSync(join(dir, "anders", "x.txt"), "x");
  writeFileSync(join(dir, "lose.txt"), "x");
  expect(uploadPath(dir, join(dir, "anders", "x.txt"))).toBeNull();
  expect(uploadPath(dir, join(dir, "lose.txt"))).toBeNull();
  expect(uploadPath(dir, "/etc/passwd")).toBeNull();
  expect(uploadPath(dir, "relativ.txt")).toBeNull();
  expect(uploadPath(dir, join(dir, "2026-11-26T10-00-00-000Z", "..", "lose.txt"))).toBeNull();
  const s = join(dir, "2026-11-26T11-00-00-000Z");
  mkdirSync(s); symlinkSync("/etc/hostname", join(s, "link"));
  expect(uploadPath(dir, join(s, "link"))).toBeNull();
});
