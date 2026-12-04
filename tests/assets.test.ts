import { test, expect } from "bun:test";
import { readFileSync } from "fs";
import { join } from "path";
import { faviconSvg, versionAssets, localAssets, versionPage } from "../server/assets.ts";

const WEB = join(import.meta.dir, "../web");

test("Favicon verwendet den ersten Buchstaben und fällt bei ungeeigneten Namen auf H zurück", () => {
  expect(faviconSvg("Erna")).toContain(">E</text>");
  expect(faviconSvg("  ärna")).toContain(">Ä</text>");
  expect(faviconSvg("")).toContain(">H</text>");
  expect(faviconSvg("<script>")).toContain(">H</text>");
});

test("hängt an CSS und Skripte eine Version an, damit das Handy keine alte Fassung aus dem Cache nimmt", () => {
  const html = '<link rel="stylesheet" href="/app.css"><script defer src="/api.js"></script><script defer src="/app.js"></script>';
  const out = versionAssets(html, { "/app.css": "a1", "/api.js": "b2", "/app.js": "c3" });
  expect(out).toBe('<link rel="stylesheet" href="/app.css?v=a1"><script defer src="/api.js?v=b2"></script><script defer src="/app.js?v=c3"></script>');
});

test("findet die eingebundenen Dateien in der Seite selbst, fremde und andere Dateien bleiben unberührt", () => {
  const html = '<link rel="manifest" href="/manifest.webmanifest"><link href="/a.css"><script src="/x/b.js"></script><script src="https://cdn.example/c.js"></script><script src="/a.css"></script>';
  expect(localAssets(html)).toEqual(["/a.css", "/x/b.js"]);
});

for (const page of ["index.html", "login.html"]) {
  test(`${page}: jedes eigene Skript und Stylesheet bekommt eine Version`, () => {
    const html = readFileSync(join(WEB, page), "utf8");
    const refs = localAssets(html);
    expect(refs.length).toBeGreaterThan(0);
    const out = versionPage(html, WEB);
    for (const p of refs) expect(out).toMatch(new RegExp(`(src|href)="${p.replace(/[.]/g, "\\.")}\\?v=[a-z0-9]+"`));
    expect(out).not.toMatch(/(src|href)="\/[^"?]+\.(js|css)"/);
  });
}
