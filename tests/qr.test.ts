import { test, expect } from "bun:test";
import { readFileSync } from "fs";
import { join } from "path";
import { qrMatrix, qrSvg } from "../server/qr.ts";

// Referenzen erzeugt mit der Python-Bibliothek qrcode (Byte-Modus, Fehlerkorrektur M, feste Maske)
const REF = JSON.parse(readFileSync(join(import.meta.dir, "fixtures", "qr-ref.json"), "utf8"));
const CASES: [string, number][] = [["hello", 3], ["otpauth://totp/herdr?secret=JBSWY3DPEHPK3PXP&issuer=herdr", 5], ["z".repeat(150), 6]];

test("QR: Bit für Bit wie die Referenz, auch mit Versionsinformation (ab Version 7)", () => {
  CASES.forEach(([t, m], i) => expect(qrMatrix(t, m).map(r => r.map(c => (c ? "1" : "0")).join(""))).toEqual(REF[i]));
});

test("QR: SVG mit Rand, zu langer Text wird abgelehnt", () => {
  const s = qrSvg("otpauth://totp/herdr?secret=ABC");
  expect(s).toStartWith("<svg");
  expect(s).toContain('fill="#000"');
  expect(() => qrMatrix("x".repeat(400))).toThrow();
});
