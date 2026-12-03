// Versionsnummern für CSS und Skripte: Jede Änderung ergibt eine neue URL, so lädt auch die iOS-App die neue Fassung.
// Welche Dateien das sind, steht in der HTML-Seite selbst: jedes eigene src/href auf .js oder .css bekommt eine
// Version. So kann keine neu eingebundene Datei vergessen werden.
import { statSync } from "fs";
import { join } from "path";

const REF = /\b(src|href)="(\/[A-Za-z0-9._/-]+\.(?:js|css))"/g;

// Eigene Skripte und Stylesheets, die die Seite einbindet
export function localAssets(html: string): string[] {
  return [...new Set([...html.matchAll(REF)].map(m => m[2]))];
}

export function versionAssets(html: string, versions: Record<string, string>): string {
  return html.replace(REF, (all, attr, p) => versions[p] ? `${attr}="${p}?v=${versions[p]}"` : all);
}

// Version aus Änderungszeit und Größe, ohne die Datei zu lesen
export function assetVersions(webDir: string, paths: string[]): Record<string, string> {
  const v: Record<string, string> = {};
  for (const p of paths) {
    if (p.includes("..")) continue;
    try { const s = statSync(join(webDir, p)); v[p] = Math.floor(s.mtimeMs).toString(36) + s.size.toString(36); } catch {}
  }
  return v;
}

export function versionPage(html: string, webDir: string): string {
  return versionAssets(html, assetVersions(webDir, localAssets(html)));
}
