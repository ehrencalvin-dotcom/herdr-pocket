import { test, expect } from "bun:test";
import { readdirSync, readFileSync } from "fs";
import { join } from "path";

// Jede Einstellung HERDR_APP_* (und CDP_PORT), die der Server liest, steht in der Konfigurationstabelle der README
test("README nennt jede Umgebungsvariable der App", () => {
  const root = join(import.meta.dir, "..");
  const readme = readFileSync(join(root, "README.md"), "utf8");
  const vars = new Set<string>();
  for (const f of readdirSync(join(root, "server")).filter(f => f.endsWith(".ts")))
    for (const m of readFileSync(join(root, "server", f), "utf8").matchAll(/process\.env\.((?:HERDR_APP_|CF_ACCESS_)[A-Z_]+|CDP_PORT)\b/g)) vars.add(m[1]);
  expect([...vars].filter(v => !readme.includes("`" + v + "`")).sort()).toEqual([]);
});
