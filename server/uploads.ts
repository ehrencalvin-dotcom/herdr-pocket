// Angehängte Dateien (alles außer Bildern): je Upload ein eigener Ordner mit Zeitstempel, darin die Datei unter ihrem
// bereinigten Namen. So sieht der Agent den echten Dateinamen samt Endung, und zwei gleich benannte Dateien kollidieren nicht.
import { mkdirSync, realpathSync, statSync } from "fs";
import { basename, dirname, isAbsolute, join, resolve } from "path";

export const MAX_UPLOAD = 100 * 1024 * 1024;
const STAMP = /^\d{4}-\d\d-\d\dT[\d-]+Z(-\d+)?$/;

// Leerzeichen und Sonderzeichen würden den Pfad im Prompt zerreißen, deshalb nur ein sicherer Zeichensatz
export function uploadName(name: string): string {
  const b = basename(String(name || "").replace(/\\/g, "/")).normalize("NFC");
  const clean = b.replace(/[^\p{L}\p{N}._+-]+/gu, "_").replace(/_+/g, "_").replace(/^[._]+/, "").slice(-120);
  return clean && clean !== "_" ? clean : "datei";
}

export async function saveUpload(dir: string, f: Blob & { name?: string }, now = new Date()): Promise<string> {
  const stamp = now.toISOString().replace(/[:.]/g, "-");
  let sub = join(dir, stamp);
  for (let i = 2; ; i++) {
    try { statSync(sub); sub = join(dir, stamp + "-" + i); } catch { break; }
  }
  mkdirSync(sub, { recursive: true });
  const path = join(sub, uploadName(f.name || ""));
  await Bun.write(path, f);
  return path;
}

// Zum Herunterladen: nur Dateien genau eine Ebene unter einem Zeitstempel-Ordner im Upload-Ordner
export function uploadPath(dir: string, p: string): string | null {
  if (!p || !isAbsolute(p)) return null;
  try {
    const real = realpathSync(resolve(p));
    const sub = dirname(real);
    if (dirname(sub) !== realpathSync(dir) || !STAMP.test(basename(sub)) || !statSync(real).isFile()) return null;
    return real;
  } catch { return null; }
}
