// Ein Katalog für alle KIs: welche Modelle und Effort-Stufen es je Engine gibt, was voreingestellt ist,
// wie Auswahlen geprüft werden und welche Startargumente daraus werden. Jede Stelle der App, an der ein Modell
// gewählt wird (neuer Agent, laufender Agent, Shell, Auftrag, Verbessern, Live-Gespräch), nutzt diesen Katalog.
//   claude:   feste Liste (Aliase von Claude Code), Effort low bis max
//   codex:    Liste aus ~/.codex/models_cache.json (pflegt Codex selbst), Effort je Modell
//   opencode: Modelle der Anbieter aus ~/.config/opencode/opencode.json ("anbieter/modell"), kein Effort
//   openai:   eigene API (Hintergrund-KI), das eine eingestellte Modell
import { readFileSync } from "fs";
import { join } from "path";
import { codexModels, codexDir } from "./codexmodels.ts";

export type Engine = "claude" | "codex" | "opencode" | "openai";
export type ModelOpt = { id: string; name: string; desc: string; efforts: string[]; effort: string | null };
export type Catalog = { engine: Engine; name: string; models: ModelOpt[]; model: string | null; hint: string };
export type Pick = { model?: string; effort?: string };
export type GlobalModel = { engine: Engine; model: string; effort?: string };
export type ModelArea = "agent" | "optimize" | "job" | "talk";
export type ModelDefaults = Partial<Record<"global" | ModelArea, GlobalModel>>;

// Eingebaute letzte Stufe, wenn weder Bereich noch "Allgemein" etwas für Claude vorgeben:
// Aufträge und Gespräche liefen schon immer auf dem schnelleren Sonnet (Aufträge mit mittlerem Effort).
export const BUILTIN_DEFAULTS: Partial<Record<ModelArea, GlobalModel>> = {
  job: { engine: "claude", model: "sonnet", effort: "medium" },
  talk: { engine: "claude", model: "sonnet" },
};

// Explizite Ausnahmen bleiben erhalten; ein gemeinsamer Standard spart wiederholte Einstellungen.
// Der Standard wird zur Vorgabe des Katalogs (Modell und, falls angegeben und gültig, Effort).
export function withGlobalModel(cat: Catalog, global?: GlobalModel | null): Catalog {
  if (global?.engine !== cat.engine || !cat.models.some(m => m.id === global.model)) return cat;
  const eff = global.effort;
  return { ...cat, model: global.model, models: eff ? cat.models.map(m => m.id === global.model && m.efforts.includes(eff) ? { ...m, effort: eff } : m) : cat.models };
}

// Vorgabe eines Bereichs: erst der Bereich, dann "Allgemein". Nur Modelle, die der Katalog noch kennt.
// engine: nur Vorgaben dieser KI (für das Modell einer schon feststehenden KI; dann gilt zuletzt BUILTIN_DEFAULTS).
// engines: nur Vorgaben, deren KI hier überhaupt in Frage kommt (für die Wahl der KI).
export function defaultForArea(list: Catalog[], defaults: ModelDefaults | undefined, area: ModelArea, opts: { engine?: string; engines?: string[] } = {}): GlobalModel | undefined {
  const cands = [defaults?.[area], defaults?.global, opts.engine ? BUILTIN_DEFAULTS[area] : undefined];
  for (const c of cands) {
    if (!c || (opts.engine && c.engine !== opts.engine) || (opts.engines && !opts.engines.includes(c.engine))) continue;
    if (catalogOf(list, c.engine)?.models.some(m => m.id === c.model)) return c;
  }
  return undefined;
}

export const ENGINE_NAME: Record<Engine, string> = { claude: "Claude Code", codex: "Codex", opencode: "opencode", openai: "Eigene API" };
export const CLAUDE_EFFORTS = ["low", "medium", "high", "xhigh", "max"];
export const CLAUDE_MODELS: ModelOpt[] = [
  { id: "opus", name: "Opus 5.5", desc: "Standard für anspruchsvolle Aufgaben", efforts: CLAUDE_EFFORTS, effort: "high" },
  { id: "sonnet", name: "Sonnet 5.5", desc: "Schneller, für Routinearbeit", efforts: CLAUDE_EFFORTS, effort: "high" },
  { id: "haiku", name: "Haiku 5.5", desc: "Am schnellsten, für Kleinkram", efforts: CLAUDE_EFFORTS, effort: "medium" },
  { id: "fable", name: "Fable 5.2", desc: "", efforts: CLAUDE_EFFORTS, effort: "high" },
];

// Werte landen als Startargumente: nur harmlose Zeichen, kein führender Bindestrich
export const SAFE_MODEL = /^[A-Za-z0-9][A-Za-z0-9._:/@-]{0,99}$/;
export const SAFE_EFFORT = /^[a-z]{2,12}$/;

export function claudeCatalog(): Catalog {
  return { engine: "claude", name: ENGINE_NAME.claude, models: CLAUDE_MODELS, model: "opus", hint: "" };
}

export function codexCatalog(dir = codexDir()): Catalog {
  const c = codexModels(dir);
  const models = c.models.map(m => ({ id: m.slug, name: m.name, desc: m.desc, efforts: m.efforts, effort: m.efforts.includes(c.effort || "") ? c.effort : m.effort || null }));
  const model = c.model && models.some(m => m.id === c.model) ? c.model : models[0]?.id ?? null;
  return { engine: "codex", name: ENGINE_NAME.codex, models, model, hint: models.length ? "" : "Codex hat noch keine Modellliste. Einmal Codex starten, dann stehen die Modelle hier. Bis dahin gilt die Vorgabe von Codex." };
}

export function opencodeCatalog(home: string, label = ""): Catalog {
  let j: any = null;
  try { j = JSON.parse(readFileSync(join(home, ".config/opencode/opencode.json"), "utf8")); } catch {}
  const models: ModelOpt[] = [];
  for (const [pid, p] of Object.entries<any>(j?.provider || {})) {
    for (const [mid, m] of Object.entries<any>(p?.models || {})) {
      const id = pid + "/" + mid;
      if (SAFE_MODEL.test(id)) models.push({ id, name: String(m?.name || mid), desc: String(p?.name || pid), efforts: [], effort: null });
    }
  }
  const def = typeof j?.model === "string" && SAFE_MODEL.test(j.model) ? j.model : null;
  if (def && !models.some(m => m.id === def)) models.unshift({ id: def, name: label || def.split("/").pop()!, desc: def.split("/")[0], efforts: [], effort: null });
  return { engine: "opencode", name: ENGINE_NAME.opencode, models, model: def ?? models[0]?.id ?? null, hint: models.length ? "" : "In ~/.config/opencode/opencode.json ist kein Modell eingetragen. Bis dahin gilt die Vorgabe von opencode." };
}

export function openaiCatalog(model: string): Catalog {
  const m = String(model || "").trim();
  const models = m ? [{ id: m, name: m, desc: "Eingestellt unter Hintergrund-KI", efforts: [], effort: null }] : [];
  return { engine: "openai", name: ENGINE_NAME.openai, models, model: m || null, hint: m ? "" : "Unter Hintergrund-KI ist noch kein Modell eingestellt." };
}

export type CatalogCtx = { kinds: string[]; home: string; localModel?: string; apiModel?: string; codexDir?: string };
// Kataloge der eingerichteten Agents, dazu die eigene API, wenn sie eingestellt ist
export function catalogs(c: CatalogCtx): Catalog[] {
  const out: Catalog[] = [];
  if (c.kinds.includes("claude")) out.push(claudeCatalog());
  if (c.kinds.includes("codex")) out.push(codexCatalog(c.codexDir));
  if (c.kinds.includes("opencode")) out.push(opencodeCatalog(c.home, c.localModel));
  if (c.apiModel) out.push(openaiCatalog(c.apiModel));
  return out;
}
export function catalogOf(list: Catalog[], engine: string): Catalog | null {
  return list.find(c => c.engine === engine) ?? null;
}

// Auswahl prüfen. strict: Unbekanntes ist ein Fehler (Rückgabe string), sonst wird es durch die Vorgabe ersetzt.
// Ohne Liste (z. B. Codex lief noch nie) gilt nur die Form, Codex nimmt dann seine eigene Vorgabe.
export function pick(cat: Catalog, want: Pick, strict: boolean): Pick | string {
  const model = want.model || undefined, effort = want.effort || undefined;
  if (model && !SAFE_MODEL.test(model)) return "Unbekanntes Modell";
  if (effort && !SAFE_EFFORT.test(effort)) return "Unbekannter Effort";
  if (!cat.models.length) return { model, effort };
  let m = model ? cat.models.find(x => x.id === model) : undefined;
  if (model && !m) { if (strict) return "Unbekanntes Modell für " + cat.name; m = undefined; }
  m = m ?? cat.models.find(x => x.id === cat.model) ?? cat.models[0];
  let e = effort;
  if (e && !m.efforts.includes(e)) { if (strict) return "Unbekannter Effort für dieses Modell"; e = undefined; }
  e = e ?? (m.efforts.length ? m.effort ?? m.efforts[0] : undefined);
  return { model: m.id, effort: m.efforts.length ? e : undefined };
}

// Startargumente einer interaktiven Sitzung (ohne Modus, den gibt es nur bei Claude, siehe Actions.args)
export function engineArgs(engine: string, p: Pick): string[] {
  const model = p.model && SAFE_MODEL.test(p.model) ? p.model : undefined;
  const effort = p.effort && SAFE_EFFORT.test(p.effort) ? p.effort : undefined;
  if (engine === "claude") return [...(model ? ["--model", model] : []), ...(effort ? ["--effort", effort] : [])];
  if (engine === "codex") return [...(model ? ["-m", model] : []), ...(effort ? ["-c", `model_reasoning_effort="${effort}"`] : [])];
  if (engine === "opencode") return model ? ["-m", model] : [];
  return [];
}
