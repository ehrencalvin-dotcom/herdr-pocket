// Nächste Versionsnummer für .github/workflows/release.yml: höchster Tag vX.Y.Z plus Stufe; ohne Tag v1.0.0.
// Aufruf: bun scripts/release-version.ts <major|minor|patch>   (liest die Tags per git)
export type Stufe = "major" | "minor" | "patch";

export function nextVersion(tags: string[], stufe: Stufe): string {
  const vs = tags.map(t => /^v(\d+)\.(\d+)\.(\d+)$/.exec(t.trim())).filter(Boolean).map(m => [Number(m![1]), Number(m![2]), Number(m![3])]);
  if (!vs.length) return "v1.0.0";
  vs.sort((a, b) => a[0] - b[0] || a[1] - b[1] || a[2] - b[2]);
  const [x, y, z] = vs[vs.length - 1];
  return stufe === "major" ? `v${x + 1}.0.0` : stufe === "patch" ? `v${x}.${y}.${z + 1}` : `v${x}.${y + 1}.0`;
}

if (import.meta.main) {
  const stufe = process.argv[2] as Stufe;
  if (!["major", "minor", "patch"].includes(stufe)) { console.error("Stufe: major, minor oder patch"); process.exit(2); }
  const p = Bun.spawnSync(["git", "tag", "-l", "v*"]);
  if (p.exitCode !== 0) { console.error(p.stderr.toString()); process.exit(1); }
  console.log(nextVersion(p.stdout.toString().split("\n").filter(Boolean), stufe));
}
