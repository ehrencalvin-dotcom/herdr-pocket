import { test, expect } from "bun:test";
import { mkdtempSync, writeFileSync, readFileSync, symlinkSync, statSync, lstatSync, readdirSync, chmodSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import { writeAtomic } from "../server/atomic.ts";

test("writeAtomic: neue Datei mit Modus, keine Reste", () => {
  const d = mkdtempSync(join(tmpdir(), "atom-"));
  writeAtomic(join(d, "a.json"), "{}", 0o600);
  expect(readFileSync(join(d, "a.json"), "utf8")).toBe("{}");
  expect(statSync(join(d, "a.json")).mode & 0o777).toBe(0o600);
  expect(readdirSync(d)).toEqual(["a.json"]);
});

test("writeAtomic: Modus einer bestehenden Datei bleibt, Symlink bleibt Symlink", () => {
  const d = mkdtempSync(join(tmpdir(), "atom-"));
  const real = join(d, "dotfiles-CLAUDE.md"), link = join(d, "CLAUDE.md");
  writeFileSync(real, "alt"); chmodSync(real, 0o644);
  symlinkSync(real, link);
  writeAtomic(link, "neu");
  expect(lstatSync(link).isSymbolicLink()).toBe(true);
  expect(readFileSync(real, "utf8")).toBe("neu");
  expect(statSync(real).mode & 0o777).toBe(0o644);
});

test("writeAtomic: Link ins Leere wird nicht durch eine Datei ersetzt", () => {
  const d = require("fs").mkdtempSync(require("path").join(require("os").tmpdir(), "atomic-dangling-"));
  const fs = require("fs"), p = require("path").join(d, "CLAUDE.md");
  try {
    fs.symlinkSync(require("path").join(d, "fehlt/CLAUDE.md"), p);
    expect(() => writeAtomic(p, "neu")).toThrow("ins Leere");
    expect(fs.lstatSync(p).isSymbolicLink()).toBe(true);
  } finally { fs.rmSync(d, { recursive: true, force: true }); }
});
