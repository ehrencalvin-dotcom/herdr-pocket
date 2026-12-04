// Dateien atomar schreiben: erst eine Nachbardatei, dann umbenennen. Ein Absturz oder voller Datenträger mitten im
// Schreiben lässt so die alte Datei stehen, und laufende Leser (Claude liest settings.json bei Änderung neu) sehen nie
// eine halbe Datei. Symlinks (z. B. CLAUDE.md aus einem Dotfiles-Ordner) bleiben erhalten, der Modus einer
// bestehenden Datei auch (außer force); neue Dateien bekommen mode.
import { writeFileSync, renameSync, chmodSync, statSync, lstatSync, realpathSync, unlinkSync } from "fs";

export function writeAtomic(path: string, data: string | Uint8Array, mode = 0o644, force = false) {
  let target = path, m = mode;
  try { target = realpathSync(path); if (!force) m = statSync(target).mode & 0o777; }
  catch {
    // Link, dessen Ziel fehlt (z. B. Dotfiles-Ordner gerade nicht da): nicht still durch eine Datei ersetzen
    let link = false;
    try { link = lstatSync(path).isSymbolicLink(); } catch {}
    if (link) throw new Error("Link zeigt ins Leere: " + path);
  }
  const tmp = target + ".tmp-" + process.pid + "-" + Math.random().toString(36).slice(2, 8);
  try {
    writeFileSync(tmp, data, { mode: m });
    chmodSync(tmp, m);
    renameSync(tmp, target);
  } catch (e) {
    try { unlinkSync(tmp); } catch {}
    throw e;
  }
}
