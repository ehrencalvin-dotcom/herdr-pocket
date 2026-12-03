import { test, expect } from "bun:test";
import { mkdtempSync, writeFileSync, rmSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import { codexModels, codexArgs, checkCodex } from "../server/codexmodels.ts";

const CACHE = {
  fetched_at: "2026-12-03T12:59:27Z",
  models: [
    { slug: "gpt-6-luna", display_name: "GPT-6-Luna", description: "Schnell", visibility: "list", priority: 8, default_reasoning_level: "medium", supported_reasoning_levels: [{ effort: "low" }, { effort: "medium" }, { effort: "high" }] },
    { slug: "gpt-6.2-sol", display_name: "GPT-6.2-Sol", description: "Am stärksten", visibility: "list", priority: 1, default_reasoning_level: "low", supported_reasoning_levels: [{ effort: "low" }, { effort: "medium" }, { effort: "high" }, { effort: "xhigh" }, { effort: "ultra" }] },
    { slug: "gpt-reserve", display_name: "GPT-Reserve", visibility: "hide", priority: 4, default_reasoning_level: "medium", supported_reasoning_levels: [{ effort: "low" }] },
    { slug: "böse modell; rm", display_name: "x", visibility: "list", priority: 2, supported_reasoning_levels: [] },
  ],
};

function home(files: Record<string, string>) {
  const d = mkdtempSync(join(tmpdir(), "codexm-"));
  for (const [f, c] of Object.entries(files)) writeFileSync(join(d, f), c);
  return d;
}

test("Modelle aus dem Cache von Codex: nur sichtbare, nach Priorität, mit Effort-Stufen", () => {
  const d = home({ "models_cache.json": JSON.stringify(CACHE) });
  try {
    const r = codexModels(d);
    expect(r.models.map(m => m.slug)).toEqual(["gpt-6.2-sol", "gpt-6-luna"]);
    expect(r.models[0]).toEqual({ slug: "gpt-6.2-sol", name: "GPT-6.2-Sol", desc: "Am stärksten", efforts: ["low", "medium", "high", "xhigh", "ultra"], effort: "low" });
    expect(r.model).toBeNull();
    expect(r.effort).toBeNull();
  } finally { rmSync(d, { recursive: true, force: true }); }
});

test("Vorgabe aus config.toml: nur Schlüssel oben, nicht aus Abschnitten", () => {
  const d = home({
    "models_cache.json": JSON.stringify(CACHE),
    "config.toml": '# Kommentar\nmodel = "gpt-6-luna"\nmodel_reasoning_effort = \'high\'\n\n[profiles.x]\nmodel = "gpt-6.2-sol"\n',
  });
  try {
    const r = codexModels(d);
    expect(r.model).toBe("gpt-6-luna");
    expect(r.effort).toBe("high");
  } finally { rmSync(d, { recursive: true, force: true }); }
});

test("Ohne Cache oder kaputter Cache: leere Liste, kein Fehler", () => {
  const leer = home({});
  const kaputt = home({ "models_cache.json": "{nicht json" });
  try {
    expect(codexModels(leer).models).toEqual([]);
    expect(codexModels(kaputt).models).toEqual([]);
  } finally { rmSync(leer, { recursive: true, force: true }); rmSync(kaputt, { recursive: true, force: true }); }
});

test("Startargumente für Codex", () => {
  expect(codexArgs({})).toEqual([]);
  expect(codexArgs({ model: "gpt-6.2-sol" })).toEqual(["-m", "gpt-6.2-sol"]);
  expect(codexArgs({ model: "gpt-6.2-sol", effort: "xhigh" })).toEqual(["-m", "gpt-6.2-sol", "-c", 'model_reasoning_effort="xhigh"']);
  expect(codexArgs({ effort: "high" })).toEqual(["-c", 'model_reasoning_effort="high"']);
});

test("Prüfung gegen die Liste: unbekanntes Modell, Effort passt nicht zum Modell", () => {
  const d = home({ "models_cache.json": JSON.stringify(CACHE) });
  try {
    const list = codexModels(d).models;
    expect(checkCodex(list, "gpt-6.2-sol", "ultra")).toBeNull();
    expect(checkCodex(list, undefined, undefined)).toBeNull();
    expect(checkCodex(list, "gpt-9", "high")).toBe("Unbekanntes Modell");
    expect(checkCodex(list, "gpt-6-luna", "ultra")).toBe("Unbekannter Effort");
    expect(checkCodex(list, "gpt-6.2-sol", "high\"; x")).toBe("Unbekannter Effort");
    // Ohne Liste (Cache fehlt) nur das Format prüfen
    expect(checkCodex([], "gpt-neu-1", "high")).toBeNull();
    expect(checkCodex([], "-c evil", "high")).toBe("Unbekanntes Modell");
  } finally { rmSync(d, { recursive: true, force: true }); }
});
