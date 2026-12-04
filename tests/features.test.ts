import { test, expect } from "bun:test";
import { mkdtempSync, writeFileSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import { loadFeatures } from "../server/features.ts";

const dirs = () => { const s = mkdtempSync(join(tmpdir(), "feat-s-")), h = mkdtempSync(join(tmpdir(), "feat-h-")); return { s, h }; };

test("ohne features.json: erkennt Programme und Gmail-MCP", () => {
  const { s, h } = dirs();
  writeFileSync(join(h, ".claude.json"), JSON.stringify({ mcpServers: { "google-workspace": {}, browser: {} } }));
  const f = loadFeatures(s, h, c => (["claude", "opencode", "rg"].includes(c) ? "/bin/" + c : null));
  expect(f).toEqual({ kinds: ["claude", "opencode"], localModel: "", telegram: true, mail: true, search: true, gh: false, browser: true, agentTips: true });
});

test("features.json hat Vorrang, unbekannte Agents fallen weg, ohne Agent bleibt Claude", () => {
  const { s, h } = dirs();
  writeFileSync(join(s, "features.json"), JSON.stringify({ kinds: ["codex", "foo"], localModel: " Qwen 3.5 9B ", telegram: false, mail: false, search: true }));
  expect(loadFeatures(s, h, () => null)).toEqual({ kinds: ["codex"], localModel: "Qwen 3.5 9B", telegram: false, mail: false, search: true, gh: false, browser: true, agentTips: true });
  writeFileSync(join(s, "features.json"), JSON.stringify({ kinds: [] }));
  expect(loadFeatures(s, h, () => null).kinds).toEqual(["claude"]);
  writeFileSync(join(s, "features.json"), "kaputt");
  expect(loadFeatures(s, h, () => null).mail).toBe(false);
});

import { saveFeatures, answersState, setAnswers, usageState, setUsage, tipsState, setTips } from "../server/features.ts";
import { readFileSync, mkdirSync, existsSync, statSync } from "fs";

test("saveFeatures: übernimmt nur gültige Werte, mindestens ein Agent, Datei 600", () => {
  const { s, h } = dirs();
  saveFeatures(s, { telegram: false, kinds: ["claude", "x"], localModel: " Mistral ", foo: 1, gh: "ja" });
  expect(JSON.parse(readFileSync(join(s, "features.json"), "utf8"))).toEqual({ telegram: false, kinds: ["claude"], localModel: "Mistral" });
  expect(statSync(join(s, "features.json")).mode & 0o777).toBe(0o600);
  expect(() => saveFeatures(s, { kinds: [] })).toThrow("Mindestens ein Agent");
  expect(loadFeatures(s, h, () => "/bin/x").telegram).toBe(false);
});

test("Antwortknöpfe: Block in jede Agent-Datei setzen und spurlos entfernen, von Hand eingetragene Regel bleibt", () => {
  const { h } = dirs();
  const rule = join(import.meta.dir, "..", "install", "claude-md", "antworten.md");
  mkdirSync(join(h, ".claude"));
  const md = join(h, ".claude", "CLAUDE.md"), cx = join(h, ".codex", "AGENTS.md"), oc = join(h, ".config", "opencode", "AGENTS.md");
  writeFileSync(md, "# Regeln\n\nEtwas.\n");
  const all = ["claude", "codex", "opencode"];
  expect(answersState(h, all).state).toBe("aus");
  setAnswers(h, all, true, rule);
  expect(answersState(h, all)).toEqual({ state: "an", agents: { claude: "an", codex: "an", opencode: "an" } });
  expect(readFileSync(md, "utf8")).toContain("<!-- herdr-pocket:antworten:start -->\n## Rückfragen");
  expect(readFileSync(cx, "utf8").startsWith("<!-- herdr-pocket:antworten:start -->")).toBe(true);
  expect(existsSync(md + ".bak-herdr-pocket")).toBe(true);
  setAnswers(h, all, true, rule);
  setAnswers(h, all, false, rule);
  expect(readFileSync(md, "utf8")).toBe("# Regeln\n\nEtwas.\n");
  expect(readFileSync(oc, "utf8")).toBe("");
  // nur Claude von Hand: Codex bekommt die Regel trotzdem, Claude bleibt unberührt
  writeFileSync(md, "## Rückfragen mit Antwortknöpfen abschließen\nvon Hand\n");
  expect(answersState(h, ["claude", "codex"])).toEqual({ state: "teil", agents: { claude: "eigen", codex: "aus" } });
  setAnswers(h, ["claude", "codex"], true, rule);
  expect(readFileSync(md, "utf8")).toBe("## Rückfragen mit Antwortknöpfen abschließen\nvon Hand\n");
  expect(answersState(h, ["claude", "codex"]).state).toBe("an");
  expect(() => setAnswers(h, ["claude"], false, rule)).toThrow("von Hand");
  // Agent abgeschaltet: seine Datei verliert die Regel
  setAnswers(h, ["claude", "opencode"], true, rule);
  expect(readFileSync(cx, "utf8")).not.toContain("herdr-pocket:antworten");
  expect(readFileSync(oc, "utf8")).toContain("herdr-pocket:antworten");
});

test("Tipps-Plugin: enabledPlugins setzen, andere Plugins bleiben", () => {
  const { h } = dirs();
  mkdirSync(join(h, ".claude"));
  const p = join(h, ".claude", "settings.json");
  writeFileSync(p, JSON.stringify({ enabledPlugins: { "x@y": true } }));
  expect(tipsState(h)).toBe(false);
  setTips(h, true);
  expect(JSON.parse(readFileSync(p, "utf8")).enabledPlugins).toEqual({ "x@y": true, "cc-plugin-you-should-know@builtin": true });
  expect(tipsState(h)).toBe(true);
  setTips(h, false);
  expect(tipsState(h)).toBe(false);
});

test("Abo-Anzeige: Statuszeile setzen und entfernen, fremde und kaputte Datei bleiben", () => {
  const { h } = dirs();
  mkdirSync(join(h, ".claude"));
  const p = join(h, ".claude", "settings.json");
  writeFileSync(p, JSON.stringify({ model: "opus" }));
  setUsage(h, true, "sh /app/bin/usage-statusline.sh");
  expect(JSON.parse(readFileSync(p, "utf8"))).toEqual({ model: "opus", statusLine: { type: "command", command: "sh /app/bin/usage-statusline.sh" } });
  expect(usageState(h)).toBe("an");
  setUsage(h, false, "");
  expect(JSON.parse(readFileSync(p, "utf8"))).toEqual({ model: "opus" });
  writeFileSync(p, JSON.stringify({ statusLine: { type: "command", command: "meins.sh" } }));
  expect(usageState(h)).toBe("fremd");
  expect(() => setUsage(h, true, "x")).toThrow("andere Statuszeile");
  writeFileSync(p, "{kaputt");
  expect(() => setUsage(h, true, "x")).toThrow("kein gültiges JSON");
  expect(readFileSync(p, "utf8")).toBe("{kaputt");
});

test("CLAUDE.md als Symlink (Dotfiles) bleibt Symlink, Inhalt wird ersetzt", () => {
  const { setBlock } = require("../server/features.ts");
  const fs = require("fs");
  const d = mkdtempSync(join(tmpdir(), "feat-l-"));
  writeFileSync(join(d, "real.md"), "# Meins\n");
  fs.symlinkSync(join(d, "real.md"), join(d, "CLAUDE.md"));
  setBlock(join(d, "CLAUDE.md"), "antworten", "Regel");
  expect(fs.lstatSync(join(d, "CLAUDE.md")).isSymbolicLink()).toBe(true);
  expect(fs.readFileSync(join(d, "real.md"), "utf8")).toContain("Regel");
});
