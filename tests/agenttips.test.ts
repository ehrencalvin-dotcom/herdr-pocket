import { test, expect } from "bun:test";
import { mkdtempSync, readFileSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import { catalog, nextTip, answerTip } from "../server/agenttips.ts";

const ROOT = join(import.meta.dir, "..");

test("Kataloge: Codex und opencode vorhanden, eindeutige Kennungen, ohne Gedankenstriche", () => {
  for (const k of ["codex", "opencode"]) {
    const c = catalog(ROOT, k);
    expect(c.length).toBeGreaterThan(8);
    expect(new Set(c.map(t => t.id)).size).toBe(c.length);
    for (const t of c) expect(t.line + t.explanation).not.toMatch(/[–—]/);
  }
  expect(catalog(ROOT, "../etc")).toEqual([]);
});

test("Wusste ich schon merkt für immer, Später blendet einen Tag aus", () => {
  const st = mkdtempSync(join(tmpdir(), "tips-"));
  const first = nextTip(ROOT, st, "codex", 1000)!;
  expect(first.own).toBe(true);
  expect(first.tag).toBe("Codex-Tipp");
  expect(first.options.map(o => o.key)).toEqual(["known", "later"]);
  answerTip(st, first.id, "known", 1000);
  const second = nextTip(ROOT, st, "codex", 1000)!;
  expect(second.id).not.toBe(first.id);
  answerTip(st, second.id, "later", 1000);
  expect(nextTip(ROOT, st, "codex", 2000)!.id).not.toBe(second.id);
  expect(nextTip(ROOT, st, "codex", 1000 + 25 * 3600_000)!.id).toBe(second.id);
  expect(JSON.parse(readFileSync(join(st, "tips.json"), "utf8")).known).toEqual([first.id]);
  expect(() => answerTip(st, "x", "kaputt")).toThrow();
  for (const t of catalog(ROOT, "opencode")) answerTip(st, t.id, "known");
  expect(nextTip(ROOT, st, "opencode")).toBeNull();
});
