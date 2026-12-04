// App-Icons mit dem Buchstaben des App-Namens für iPhone (apple-touch-icon) und installierte App (Manifest).
// Beide brauchen PNG. Der Server zeichnet nicht selbst (keine Schrift, keine Bibliothek): die angemeldete Seite malt die
// Icons per Canvas und schickt sie her. Hier wird streng geprüft (PNG, genaue Größe, klein) und im Zustandsordner abgelegt.
import { createHash } from "crypto";
import { readFileSync, writeFileSync, renameSync, chmodSync } from "fs";
import { join } from "path";

export const ICON_SIZES = [192, 512] as const;
export type IconSize = typeof ICON_SIZES[number];
const MAX_BYTES = 300_000;

export class IconError extends Error { constructor(public status: number, message: string) { super(message); } }

// Erster Buchstabe des Namens, groß; ohne Buchstaben am Anfang "H" (wie herdr). Nur Unicode-Buchstaben.
export function iconLetter(name: string): string {
  const first = Array.from((name || "").trim())[0] || "";
  return /^\p{L}$/u.test(first) ? Array.from(first.toUpperCase())[0] : "H";
}

// Breite und Höhe aus dem IHDR-Block, null wenn es kein PNG ist
export function pngSize(b: Uint8Array): { w: number; h: number } | null {
  const sig = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  if (b.length < 33 || sig.some((x, i) => b[i] !== x)) return null;
  if (String.fromCharCode(b[12], b[13], b[14], b[15]) !== "IHDR") return null;
  const dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
  return { w: dv.getUint32(16), h: dv.getUint32(20) };
}

type Meta = { letter: string; v: string };

export class AppIcons {
  private meta: Meta | null = null;
  constructor(private dir: string) {
    try { const m = JSON.parse(readFileSync(join(dir, "app-icon.json"), "utf8")); if (m && typeof m.letter === "string" && typeof m.v === "string") this.meta = m; } catch {}
  }
  private path(size: IconSize) { return join(this.dir, "app-icon-" + size + ".png"); }
  private write(name: string, data: Uint8Array | string) {
    const f = join(this.dir, name);
    writeFileSync(f + ".tmp", data, { mode: 0o600 });
    renameSync(f + ".tmp", f);
    try { chmodSync(f, 0o600); } catch {}
  }
  // Version der gespeicherten Icons, wenn sie zum Buchstaben passen; sonst ""
  version(letter: string): string { return this.meta && this.meta.letter === letter ? this.meta.v : ""; }
  file(size: IconSize, letter: string): Uint8Array | null {
    if (!this.version(letter)) return null;
    try { return new Uint8Array(readFileSync(this.path(size))); } catch { return null; }
  }
  save(letter: string, png: Record<IconSize, Uint8Array>): string {
    if (Array.from(letter).length !== 1 || !/^\p{L}$/u.test(letter)) throw new IconError(400, "Buchstabe ungültig");
    for (const s of ICON_SIZES) {
      const b = png[s];
      if (!b || b.length > MAX_BYTES) throw new IconError(400, "Icon zu groß");
      const d = pngSize(b);
      if (!d || d.w !== s || d.h !== s) throw new IconError(400, "Icon ist kein PNG in der richtigen Größe");
    }
    const h = createHash("sha256");
    for (const s of ICON_SIZES) h.update(png[s]);
    const v = h.digest("hex").slice(0, 12);
    for (const s of ICON_SIZES) this.write("app-icon-" + s + ".png", png[s]);
    this.meta = { letter, v };
    this.write("app-icon.json", JSON.stringify(this.meta));
    return v;
  }
}

// Manifest der installierten App: Name der App und Icon-Adressen mit Version, damit Geräte neue Icons laden
export function manifestFor(base: any, name: string, v: string): any {
  const q = v ? "?v=" + v : "";
  return {
    ...base, name, short_name: name,
    icons: (base.icons || []).map((i: any) => ({ ...i, src: String(i.src).split("?")[0] + q })),
  };
}
