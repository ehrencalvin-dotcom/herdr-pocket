import { test, expect } from "bun:test";
import { keepOnly, lruSet } from "../server/bounded.ts";
import { mkdtempSync, writeFileSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import { readSlim, slimCacheSize } from "../server/transcript.ts";

test("keepOnly: Einträge geschlossener Panes fliegen aus allen Maps", () => {
  const a = new Map([["w1:p1", 1], ["w1:p2", 2]]), b = new Map([["w1:p2", "x"], ["w9:p9", "y"]]);
  keepOnly(new Set(["w1:p2"]), a, b);
  expect([...a.keys()]).toEqual(["w1:p2"]);
  expect([...b.keys()]).toEqual(["w1:p2"]);
});

test("lruSet: höchstens max Einträge, der zuletzt benutzte bleibt", () => {
  const m = new Map<string, number>();
  lruSet(m, "a", 1, 2); lruSet(m, "b", 2, 2); lruSet(m, "a", 3, 2); lruSet(m, "c", 4, 2);
  expect([...m.entries()]).toEqual([["a", 3], ["c", 4]]);
});

test("readSlim merkt sich nur eine begrenzte Zahl von Verläufen", async () => {
  const dir = mkdtempSync(join(tmpdir(), "slim-"));
  for (let i = 0; i < 40; i++) { const f = join(dir, i + ".jsonl"); writeFileSync(f, '{"a":1}\n'); await readSlim(f); }
  expect(slimCacheSize()).toBeLessThanOrEqual(16);
});
