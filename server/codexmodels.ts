// Modelle und Effort für Codex: die Liste kommt aus dem Cache, den Codex selbst pflegt (~/.codex/models_cache.json),
// damit neue Modelle ohne Update der App erscheinen. Vorgabe aus ~/.codex/config.toml (model, model_reasoning_effort).
import { readFileSync } from "fs";
import { homedir } from "os";
import { join } from "path";

export type CodexModel = { slug: string; name: string; desc: string; efforts: string[]; effort: string };
export type CodexModels = { models: CodexModel[]; model: string | null; effort: string | null };

// Werte landen als Startargumente bei Codex: nur harmlose Zeichen, kein führender Bindestrich
const SAFE_MODEL = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,63}$/;
const SAFE_EFFORT = /^[a-z]{2,12}$/;

export function codexDir(home = homedir()): string {
  return process.env.CODEX_HOME || join(home, ".codex");
}

function topLevel(toml: string, key: string): string | null {
  for (const line of toml.split("\n")) {
    const l = line.trim();
    if (l.startsWith("[")) break;
    const m = new RegExp("^" + key + "\\s*=\\s*([\"'])([^\"']*)\\1").exec(l);
    if (m) return m[2];
  }
  return null;
}

// dir: Ordner von Codex (Standard ~/.codex)
export function codexModels(dir = codexDir()): CodexModels {
  let raw: any = null;
  try { raw = JSON.parse(readFileSync(join(dir, "models_cache.json"), "utf8")); } catch {}
  const list: any[] = Array.isArray(raw?.models) ? raw.models : [];
  const models = list
    .filter(m => m && m.visibility === "list" && typeof m.slug === "string" && SAFE_MODEL.test(m.slug))
    .sort((a, b) => (a.priority ?? 999) - (b.priority ?? 999))
    .map(m => {
      const efforts = (Array.isArray(m.supported_reasoning_levels) ? m.supported_reasoning_levels : [])
        .map((x: any) => String(x?.effort ?? "")).filter((e: string) => SAFE_EFFORT.test(e));
      const effort = efforts.includes(m.default_reasoning_level) ? m.default_reasoning_level : (efforts[0] ?? "");
      return { slug: m.slug, name: String(m.display_name || m.slug), desc: String(m.description || ""), efforts, effort };
    });
  let toml = "";
  try { toml = readFileSync(join(dir, "config.toml"), "utf8"); } catch {}
  const model = topLevel(toml, "model"), effort = topLevel(toml, "model_reasoning_effort");
  return { models, model: model && SAFE_MODEL.test(model) ? model : null, effort: effort && SAFE_EFFORT.test(effort) ? effort : null };
}

// null = in Ordnung, sonst die Fehlermeldung. Ohne Liste (Codex lief noch nie) nur das Format prüfen.
export function checkCodex(list: CodexModel[], model?: string, effort?: string): string | null {
  if (model && !SAFE_MODEL.test(model)) return "Unbekanntes Modell";
  if (effort && !SAFE_EFFORT.test(effort)) return "Unbekannter Effort";
  if (!list.length) return null;
  const m = model ? list.find(x => x.slug === model) : undefined;
  if (model && !m) return "Unbekanntes Modell";
  if (effort && m && m.efforts.length && !m.efforts.includes(effort)) return "Unbekannter Effort";
  return null;
}

export function codexArgs(c: { model?: string; effort?: string }): string[] {
  const out: string[] = [];
  if (c.model && SAFE_MODEL.test(c.model)) out.push("-m", c.model);
  if (c.effort && SAFE_EFFORT.test(c.effort)) out.push("-c", `model_reasoning_effort="${c.effort}"`);
  return out;
}
