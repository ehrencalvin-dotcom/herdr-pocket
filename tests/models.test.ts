import { test, expect } from "bun:test";
import { mkdtempSync, writeFileSync, mkdirSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import { catalogs, catalogOf, pick, engineArgs, opencodeCatalog, codexCatalog, openaiCatalog, claudeCatalog, defaultForArea, withGlobalModel, BUILTIN_DEFAULTS } from "../server/models.ts";

function home() {
  const h = mkdtempSync(join(tmpdir(), "models-"));
  mkdirSync(join(h, ".config/opencode"), { recursive: true });
  writeFileSync(join(h, ".config/opencode/opencode.json"), JSON.stringify({ model: "litellm/local-qwen", provider: { litellm: { name: "LiteLLM", models: { "local-qwen": { name: "Qwen lokal" }, "big": {} } } } }));
  const cx = join(h, ".codex"); mkdirSync(cx);
  writeFileSync(join(cx, "models_cache.json"), JSON.stringify({ models: [
    { slug: "gpt-6-luna", display_name: "Luna", visibility: "list", priority: 2, supported_reasoning_levels: [{ effort: "low" }, { effort: "medium" }], default_reasoning_level: "medium" },
    { slug: "gpt-6.2-sol", display_name: "Sol", visibility: "list", priority: 1, supported_reasoning_levels: [{ effort: "high" }, { effort: "ultra" }], default_reasoning_level: "high" }] }));
  writeFileSync(join(cx, "config.toml"), 'model = "gpt-6-luna"\n');
  return { h, cx };
}

test("Katalog: nur eingerichtete Agents, je mit Modellen, Effort und Vorgabe; eigene API nur, wenn eingestellt", () => {
  const { h, cx } = home();
  const all = catalogs({ kinds: ["claude", "codex", "opencode"], home: h, codexDir: cx, apiModel: "gpt-x" });
  expect(all.map(c => c.engine)).toEqual(["claude", "codex", "opencode", "openai"]);
  expect(catalogOf(all, "claude")!.models.map(m => m.id)).toEqual(["opus", "sonnet", "haiku", "fable"]);
  const codex = catalogOf(all, "codex")!;
  expect(codex.models.map(m => m.id)).toEqual(["gpt-6.2-sol", "gpt-6-luna"]);
  expect(codex.model).toBe("gpt-6-luna");
  const oc = catalogOf(all, "opencode")!;
  expect(oc.models.map(m => [m.id, m.name])).toEqual([["litellm/local-qwen", "Qwen lokal"], ["litellm/big", "big"]]);
  expect(oc.model).toBe("litellm/local-qwen");
  expect(catalogOf(all, "openai")!.models.map(m => m.id)).toEqual(["gpt-x"]);
  expect(catalogs({ kinds: ["codex"], home: h, codexDir: cx }).map(c => c.engine)).toEqual(["codex"]);
});

test("Katalog ohne Daten: leere Liste mit Hinweis statt Fehler (Codex lief noch nie, opencode ohne Konfiguration)", () => {
  const h = mkdtempSync(join(tmpdir(), "models-empty-"));
  expect(codexCatalog(join(h, "nix")).models).toEqual([]);
  expect(codexCatalog(join(h, "nix")).hint).toContain("Codex");
  expect(opencodeCatalog(h).models).toEqual([]);
  expect(openaiCatalog("").models).toEqual([]);
});

test("pick: strikt meldet Unbekanntes, sonst Vorgabe; Effort passend zum Modell", () => {
  const { h, cx } = home();
  const codex = codexCatalog(cx), claude = claudeCatalog(), oc = opencodeCatalog(h);
  expect(pick(codex, {}, true)).toEqual({ model: "gpt-6-luna", effort: "medium" });
  expect(pick(codex, { model: "gpt-6.2-sol" }, true)).toEqual({ model: "gpt-6.2-sol", effort: "high" });
  expect(pick(codex, { model: "gpt-6.2-sol", effort: "ultra" }, true)).toEqual({ model: "gpt-6.2-sol", effort: "ultra" });
  expect(pick(codex, { model: "gpt-6-luna", effort: "ultra" }, true)).toBe("Unbekannter Effort für dieses Modell");
  expect(pick(codex, { model: "opus" }, true)).toBe("Unbekanntes Modell für Codex");
  expect(pick(codex, { model: "opus" }, false)).toEqual({ model: "gpt-6-luna", effort: "medium" });
  expect(pick(claude, { model: "haiku" }, true)).toEqual({ model: "haiku", effort: "medium" });
  expect(pick(oc, { model: "litellm/big", effort: "high" }, false)).toEqual({ model: "litellm/big", effort: undefined });
  expect(pick(oc, { model: "-x" }, false)).toBe("Unbekanntes Modell");
  // Ohne Liste nur die Form: der Agent nimmt seine eigene Vorgabe
  expect(pick(codexCatalog(join(h, "nix")), { model: "gpt-7" }, true)).toEqual({ model: "gpt-7", effort: undefined });
});

test("engineArgs: Startargumente je Engine, Unsauberes fällt weg", () => {
  expect(engineArgs("claude", { model: "opus", effort: "high" })).toEqual(["--model", "opus", "--effort", "high"]);
  expect(engineArgs("codex", { model: "gpt-6-luna", effort: "low" })).toEqual(["-m", "gpt-6-luna", "-c", 'model_reasoning_effort="low"']);
  expect(engineArgs("opencode", { model: "litellm/qwen", effort: "high" })).toEqual(["-m", "litellm/qwen"]);
  expect(engineArgs("codex", { model: "-c evil", effort: "x y" })).toEqual([]);
  expect(engineArgs("openai", { model: "x" })).toEqual([]);
});

test("Bereichsvorgabe vor allgemeiner Vorgabe, explizite Modellwahl vor beiden", () => {
  const { h, cx } = home();
  const cats = catalogs({ kinds: ["claude", "codex"], home: h, codexDir: cx });
  const defaults = { global: { engine: "claude" as const, model: "opus" }, agent: { engine: "codex" as const, model: "gpt-6.2-sol" }, optimize: { engine: "claude" as const, model: "sonnet" } };
  expect(defaultForArea(cats, defaults, "agent")).toEqual(defaults.agent);
  expect(defaultForArea(cats, defaults, "optimize")).toEqual(defaults.optimize);
  expect(defaultForArea(cats, defaults, "job")).toEqual(defaults.global);
  const cat = withGlobalModel(catalogOf(cats, "codex")!, defaults.agent);
  expect(pick(cat, {}, true)).toEqual({ model: "gpt-6.2-sol", effort: "high" });
  expect(pick(cat, { model: "gpt-6-luna" }, true)).toEqual({ model: "gpt-6-luna", effort: "medium" });
  expect(defaultForArea(cats, { ...defaults, agent: { engine: "codex", model: "retired" } }, "agent")).toEqual(defaults.global);
});

test("Vorgabe passend zur KI: fremde Bereichsvorgabe verdeckt nicht den allgemeinen Standard, eingebaut zuletzt", () => {
  const { h, cx } = home();
  const cats = catalogs({ kinds: ["claude", "codex"], home: h, codexDir: cx });
  const defaults = { global: { engine: "claude" as const, model: "haiku" }, job: { engine: "codex" as const, model: "gpt-6-luna" } };
  // Modell einer feststehenden KI: nur Vorgaben dieser KI
  expect(defaultForArea(cats, defaults, "job", { engine: "claude" })).toEqual(defaults.global);
  expect(defaultForArea(cats, defaults, "job", { engine: "codex" })).toEqual(defaults.job);
  // Ohne passende Vorgabe: eingebaut Sonnet für Aufträge und Gespräche, aber nur bei feststehender KI
  expect(defaultForArea(cats, {}, "job", { engine: "claude" })).toEqual(BUILTIN_DEFAULTS.job);
  expect(defaultForArea(cats, {}, "talk", { engine: "claude" })).toEqual(BUILTIN_DEFAULTS.talk);
  expect(defaultForArea(cats, {}, "job")).toBeUndefined();
  expect(defaultForArea(cats, {}, "agent", { engine: "claude" })).toBeUndefined();
  // Wahl der KI: nur KIs, die in Frage kommen
  expect(defaultForArea(cats, { global: { engine: "claude", model: "opus" }, job: { engine: "codex", model: "gpt-6-luna" } }, "job", { engines: ["claude"] })).toEqual({ engine: "claude", model: "opus" });
  // Eingebauter Effort wird Vorgabe des Modells
  expect(pick(withGlobalModel(catalogOf(cats, "claude")!, BUILTIN_DEFAULTS.job), {}, false)).toEqual({ model: "sonnet", effort: "medium" });
  expect(pick(withGlobalModel(catalogOf(cats, "claude")!, BUILTIN_DEFAULTS.job), { effort: "high" }, false)).toEqual({ model: "sonnet", effort: "high" });
});
