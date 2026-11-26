// Angehängte Dateien und Bilder nach einer Frist löschen. Im Bilderordner nur die eigenen Dateien (herdr-app-*),
// im Upload-Ordner ganze Zeitstempel-Ordner. Dazu der belegte Platz für die Einstellungen.
import { readdirSync, rmSync, statSync } from "fs";
import { join } from "path";

const STAMP = /^\d{4}-\d\d-\d\dT[\d-]+Z(-\d+)?$/;
const OWN_IMG = /^herdr-app-.+\.(png|jpe?g|gif|webp|heic|heif)$/i;

const ls = (d: string) => { try { return readdirSync(d); } catch { return []; } };
const st = (p: string) => { try { return statSync(p); } catch { return null; } };

function dirSize(p: string): number {
  const s = st(p); if (!s) return 0;
  if (!s.isDirectory()) return s.size;
  return ls(p).reduce((n, x) => n + dirSize(join(p, x)), 0);
}

export type Usage = { bytes: number; count: number };

export function usage(uploadDir: string, imageDir: string): { uploads: Usage; images: Usage } {
  const ups = ls(uploadDir).filter(n => STAMP.test(n));
  const imgs = ls(imageDir).filter(n => OWN_IMG.test(n));
  return {
    uploads: { count: ups.length, bytes: ups.reduce((n, x) => n + dirSize(join(uploadDir, x)), 0) },
    images: { count: imgs.length, bytes: imgs.reduce((n, x) => n + (st(join(imageDir, x))?.size || 0), 0) },
  };
}

// Löscht, was älter als `days` Tage ist (Änderungszeit). days <= 0: nichts. Gibt die Zahl gelöschter Einträge zurück.
export function cleanOld(uploadDir: string, imageDir: string, days: number, now = Date.now()): number {
  if (!(days > 0)) return 0;
  const cut = now - days * 86400_000;
  let n = 0;
  for (const x of ls(uploadDir)) {
    const p = join(uploadDir, x), s = st(p);
    if (STAMP.test(x) && s?.isDirectory() && s.mtimeMs < cut) { rmSync(p, { recursive: true, force: true }); n++; }
  }
  for (const x of ls(imageDir)) {
    const p = join(imageDir, x), s = st(p);
    if (OWN_IMG.test(x) && s?.isFile() && s.mtimeMs < cut) { rmSync(p, { force: true }); n++; }
  }
  return n;
}
