// Hintergrund-KI: Optimierer, Zusammenfassung, Live-Gespräch und Aufträge über einen wählbaren Anbieter.
// claude: "claude -p". codex: "codex exec" (ChatGPT-Abo). opencode: "opencode run" (lokale KI). openai: jede
// OpenAI-kompatible API (OpenAI, LiteLLM, Ollama, vLLM ...) mit Adresse, Modell und optionalem Schlüssel.
// Das Modell kommt bei jedem Aufruf mit (Katalog in models.ts); ohne Angabe gilt die Vorgabe des Anbieters.
import { mkdtempSync, readFileSync, rmSync, writeFileSync, chmodSync, renameSync, unlinkSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import type { Proc, StartProc } from "./talk.ts";
import { engineArgs } from "./models.ts";

export type Provider = "claude" | "codex" | "opencode" | "openai";
export const PROVIDERS: Provider[] = ["claude", "codex", "opencode", "openai"];
export type AiSettings = { provider: "auto" | Provider; baseUrl: string; model: string };
export const DEFAULT_AI: AiSettings = { provider: "auto", baseUrl: "", model: "" };
export type Spawn = (cmd: string[], cwd: string, timeoutMs: number, env?: Record<string, string>) => Promise<{ code: number; out: string; err: string }>;
export class AiError extends Error { constructor(public status: number, msg: string) { super(msg); } }

// ---------- Einstellungen (Schlüssel getrennt, nur für den Dienst lesbar, nie an die App) ----------
export function loadAi(dir: string): AiSettings {
  try {
    const j = JSON.parse(readFileSync(join(dir, "ai.json"), "utf8"));
    return { provider: ["auto", ...PROVIDERS].includes(j.provider) ? j.provider : "auto", baseUrl: String(j.baseUrl || ""), model: String(j.model || "") };
  } catch { return { ...DEFAULT_AI }; }
}
export function aiKey(dir: string): string {
  if (process.env.HERDR_APP_AI_KEY) return process.env.HERDR_APP_AI_KEY;
  try { return readFileSync(join(dir, "ai-key"), "utf8").trim(); } catch { return ""; }
}
export function validUrl(u: string): boolean {
  try { const x = new URL(u); return (x.protocol === "http:" || x.protocol === "https:") && !x.username && !x.password; } catch { return false; }
}
// key: undefined = unverändert, "" = löschen
export function saveAi(dir: string, b: any): AiSettings {
  const provider = ["auto", ...PROVIDERS].includes(b?.provider) ? b.provider : "auto";
  const baseUrl = String(b?.baseUrl || "").trim().replace(/\/+$/, "");
  const model = String(b?.model || "").trim();
  if (baseUrl && !validUrl(baseUrl)) throw new AiError(400, "Adresse ist ungültig (http:// oder https://, ohne Zugangsdaten)");
  if (model.length > 200 || /\s/.test(model)) throw new AiError(400, "Modellname ist ungültig");
  if (provider === "openai" && (!baseUrl || !model)) throw new AiError(400, "Für eine eigene API braucht es Adresse und Modell");
  const s: AiSettings = { provider, baseUrl, model };
  // Andere Adresse ohne neuen Schlüssel: alten Schlüssel verwerfen, sonst ginge er an einen fremden Host
  if (baseUrl !== loadAi(dir).baseUrl && !(typeof b?.key === "string" && b.key.trim())) { try { unlinkSync(join(dir, "ai-key")); } catch {} }
  const p = join(dir, "ai.json");
  writeFileSync(p + ".tmp", JSON.stringify(s)); renameSync(p + ".tmp", p);
  if (typeof b?.key === "string") {
    const k = join(dir, "ai-key");
    if (!b.key.trim()) { try { unlinkSync(k); } catch {} }
    else { if (/\s/.test(b.key.trim()) || b.key.length > 500) throw new AiError(400, "Schlüssel ist ungültig"); writeFileSync(k, b.key.trim(), { mode: 0o600 }); chmodSync(k, 0o600); }
  }
  return s;
}

// Welcher Anbieter gilt: ausdrücklich gewählt (wenn nutzbar), sonst automatisch Claude, Codex, eigene API, opencode
// (eine eingetragene API ist bewusst eingerichtet und geht der lokalen KI vor)
export function pickProvider(s: AiSettings, kinds: string[]): Provider | null {
  const api = !!(s.baseUrl && s.model);
  const ok = (p: Provider) => (p === "openai" ? api : kinds.includes(p));
  if (s.provider !== "auto") return ok(s.provider) ? s.provider : null;
  return (["claude", "codex", "openai", "opencode"] as Provider[]).find(ok) ?? null;
}
// Aufträge brauchen einen Agent mit Werkzeugen; jeder Auftrag wählt seinen eigenen (Claude, Codex oder opencode)
export const JOB_ENGINES = ["claude", "codex", "opencode"];
export const canRunJobs = (kinds: string[]) => kinds.some(k => JOB_ENGINES.includes(k));

// ---------- Einmalige Antwort ----------
// model: Modell aus dem Katalog des Anbieters (claudeModel: ältere Schreibweise, nur für Claude)
export type Ask = { system: string; user: string; model?: string; effort?: string; claudeModel?: string; cwd?: string; timeoutMs?: number };
export type Ctx = { provider: Provider; settings: AiSettings; key: string; spawn: Spawn; fetch?: typeof fetch };

// Ausgabe von "claude -p --output-format json"
function claudeResult(out: string): { text: string; ok: boolean } {
  const line = out.trim().split("\n").reverse().find(l => l.startsWith("{"));
  try { const o = JSON.parse(line || ""); return { text: String(o.result ?? ""), ok: !o.is_error }; } catch { return { text: "", ok: false }; }
}

export function codexExecArgs(prompt: string, outFile: string, opts: { write?: boolean; cwd?: string; model?: string; effort?: string } = {}): string[] {
  return ["codex", "exec", "--skip-git-repo-check", "--color", "never", ...engineArgs("codex", { model: opts.model, effort: opts.effort }),
    ...(opts.write ? ["--sandbox", "workspace-write", "-c", "sandbox_workspace_write.network_access=true"] : ["--sandbox", "read-only", "--ephemeral"]),
    ...(opts.cwd ? ["-C", opts.cwd] : []), "-o", outFile, "--", prompt];
}

async function viaCodex(spawn: Spawn, prompt: string, cwd: string, timeoutMs: number, write = false, m: { model?: string; effort?: string } = {}): Promise<{ code: number; text: string; err: string }> {
  const dir = mkdtempSync(join(tmpdir(), "herdr-codex-"));
  try {
    const f = join(dir, "last.txt");
    const r = await spawn(codexExecArgs(prompt, f, { write, cwd: write ? cwd : undefined, ...m }), write ? cwd : dir, timeoutMs);
    let text = ""; try { text = readFileSync(f, "utf8").trim(); } catch {}
    return { code: r.code, text, err: r.err };
  } finally { rmSync(dir, { recursive: true, force: true }); }
}

// opencode: "opencode run --format json", Text der letzten Runde und Kosten aus den Ereignissen
export function opencodeRunArgs(prompt: string, model?: string): string[] {
  return ["opencode", "run", "--format", "json", ...engineArgs("opencode", { model }), "--", prompt];
}
export function parseOpencodeRun(out: string): { text: string; cost: number } {
  let parts: string[] = [], cost = 0;
  for (const l of out.split("\n")) {
    let e: any; try { e = JSON.parse(l); } catch { continue; }
    if (e?.type === "step_start") parts = [];
    else if (e?.type === "text" && typeof e.part?.text === "string") parts.push(e.part.text);
    else if (e?.type === "step_finish") cost += Number(e.part?.cost) || 0;
  }
  return { text: parts.join("\n").trim(), cost };
}
async function viaOpencode(spawn: Spawn, prompt: string, cwd: string, timeoutMs: number, model?: string): Promise<{ code: number; text: string; cost: number; err: string }> {
  const r = await spawn(opencodeRunArgs(prompt, model), cwd, timeoutMs);
  const res = parseOpencodeRun(r.out);
  return { code: r.code, text: res.text, cost: res.cost, err: r.err };
}

function apiHeaders(key: string): Record<string, string> {
  return { "content-type": "application/json", ...(key ? { authorization: "Bearer " + key } : {}) };
}

export async function complete(c: Ctx, a: Ask): Promise<string> {
  const timeoutMs = a.timeoutMs ?? 180_000;
  if (c.provider === "claude") {
    const r = await c.spawn(["claude", "-p", "--model", a.model || a.claudeModel || "sonnet", "--no-session-persistence", "--tools", "", "--setting-sources", "", "--strict-mcp-config",
      "--system-prompt", a.system, "--output-format", "json", "--", a.user], a.cwd || "/tmp", timeoutMs);
    const res = claudeResult(r.out);
    if (r.code !== 0 || !res.ok || !res.text.trim()) throw new AiError(502, (r.err || res.text || "").trim().slice(0, 300) || "Claude hat nicht geantwortet");
    return res.text.trim();
  }
  if (c.provider === "codex") {
    const r = await viaCodex(c.spawn, a.system + "\n\n" + a.user, a.cwd || "/tmp", timeoutMs, false, { model: a.model, effort: a.effort });
    if (!r.text) throw new AiError(502, r.err.trim().split("\n").slice(-3).join(" ").slice(0, 300) || "Codex hat nicht geantwortet");
    return r.text;
  }
  if (c.provider === "opencode") {
    const r = await viaOpencode(c.spawn, a.system + "\n\n" + a.user, a.cwd || "/tmp", timeoutMs, a.model);
    if (!r.text) throw new AiError(502, r.err.trim().split("\n").slice(-3).join(" ").slice(0, 300) || "opencode hat nicht geantwortet");
    return r.text;
  }
  const f = c.fetch || fetch;
  const res = await f(c.settings.baseUrl + "/chat/completions", {
    method: "POST", headers: apiHeaders(c.key), signal: AbortSignal.timeout(timeoutMs),
    body: JSON.stringify({ model: c.settings.model, messages: [{ role: "system", content: a.system }, { role: "user", content: a.user }] }),
  }).catch(e => { throw new AiError(502, "API nicht erreichbar: " + (e?.message || e)); });
  const j: any = await res.json().catch(() => null);
  const text = String(j?.choices?.[0]?.message?.content ?? "").replace(/<think>[\s\S]*?<\/think>/g, "").trim();
  if (!res.ok || !text) throw new AiError(502, String(j?.error?.message || ("API antwortet mit " + res.status)).slice(0, 300));
  return text;
}

// ---------- Live-Gespräch ----------
// Für codex und openai wird ein Prozess nachgebildet, der dieselben Zeilen liefert wie "claude -p --output-format stream-json":
// stream_event mit text_delta, zum Schluss result. So bleibt talk.ts unverändert.
type Msg = { role: "system" | "user" | "assistant"; content: string };
function fakeProc(turn: (history: Msg[], emit: (delta: string) => void) => Promise<string>, system: string): Proc {
  const history: Msg[] = [{ role: "system", content: system }];
  const queue: string[] = [];
  let wake: (() => void) | null = null, closed = false, chain = Promise.resolve();
  const push = (o: any) => { queue.push(JSON.stringify(o)); wake?.(); };
  async function* lines() {
    while (true) {
      while (queue.length) yield queue.shift()!;
      if (closed) return;
      await new Promise<void>(r => (wake = r));
      wake = null;
    }
  }
  return {
    write(line: string) {
      let text = ""; try { text = String(JSON.parse(line)?.message?.content ?? ""); } catch { return; }
      history.push({ role: "user", content: text });
      chain = chain.then(async () => {
        try {
          const full = await turn(history, d => push({ type: "stream_event", event: { type: "content_block_delta", delta: { type: "text_delta", text: d } } }));
          history.push({ role: "assistant", content: full });
          push({ type: "result", result: full });
        } catch (e: any) {
          const msg = "Das ging gerade nicht: " + String(e?.message || e).slice(0, 200);
          history.push({ role: "assistant", content: msg });
          push({ type: "result", result: msg });
        }
      });
    },
    lines: lines(),
    kill() { closed = true; wake?.(); },
  };
}

// OpenAI-kompatibel mit Streaming (Server-Sent Events); ohne Streaming-Unterstützung kommt die Antwort am Stück
async function apiTurn(c: Ctx, history: Msg[], emit: (d: string) => void): Promise<string> {
  const f = c.fetch || fetch;
  const res = await f(c.settings.baseUrl + "/chat/completions", {
    method: "POST", headers: apiHeaders(c.key), signal: AbortSignal.timeout(120_000),
    body: JSON.stringify({ model: c.settings.model, messages: history, stream: true }),
  });
  if (!res.ok) throw new Error("API antwortet mit " + res.status);
  const type = res.headers.get("content-type") || "";
  if (!type.includes("event-stream")) {
    const j: any = await res.json();
    const t = String(j?.choices?.[0]?.message?.content ?? "");
    emit(t); return t;
  }
  const dec = new TextDecoder(); let buf = "", full = "", think = false;
  for await (const chunk of res.body as any as AsyncIterable<Uint8Array>) {
    buf += dec.decode(chunk, { stream: true });
    let i;
    while ((i = buf.indexOf("\n")) >= 0) {
      const l = buf.slice(0, i).trim(); buf = buf.slice(i + 1);
      if (!l.startsWith("data:")) continue;
      const data = l.slice(5).trim();
      if (data === "[DONE]") continue;
      let d = ""; try { d = String(JSON.parse(data)?.choices?.[0]?.delta?.content ?? ""); } catch { continue; }
      // Denkblöcke lokaler Modelle (<think>…</think>) nicht vorlesen
      if (d.includes("<think>")) think = true;
      if (think) { if (d.includes("</think>")) { think = false; d = d.split("</think>").pop() || ""; } else continue; }
      if (d) { full += d; emit(d); }
    }
  }
  return full;
}

// Codex und opencode im Gespräch: ganzer Verlauf als ein Aufruf, Antwort am Stück
async function cliTurn(c: Ctx, model: string | undefined, history: Msg[], emit: (d: string) => void): Promise<string> {
  const prompt = history.map(m => (m.role === "system" ? m.content : (m.role === "user" ? "NUTZER: " : "DU: ") + m.content)).join("\n\n") + "\n\nDU:";
  const r = c.provider === "opencode" ? await viaOpencode(c.spawn, prompt, "/tmp", 120_000, model) : await viaCodex(c.spawn, prompt, "/tmp", 120_000, false, { model });
  if (!r.text) throw new Error(r.err.trim().split("\n").pop() || (c.provider === "opencode" ? "opencode" : "Codex") + " hat nicht geantwortet");
  emit(r.text); return r.text;
}

// model: Modell fürs Gespräch aus dem Katalog des Anbieters (bei der eigenen API das eingestellte)
export function talkStarter(c: Ctx, claudeStart: StartProc): StartProc {
  if (c.provider === "claude") return claudeStart;
  return (model, system) => fakeProc((h, emit) => (c.provider === "openai" ? apiTurn(c, h, emit) : cliTurn(c, model || undefined, h, emit)), system);
}

// ---------- Aufträge ----------
export type JobOut = { code: number; text: string; cost: number; ok: boolean; err: string };
// Codex-Auftrag: darf im Ordner schreiben und ins Netz, sonst nichts. Mails schickt die App selbst (mail.ts)
export async function runCodexJob(spawn: Spawn, prompt: string, cwd: string, timeoutMs: number, m: { model?: string; effort?: string } = {}): Promise<JobOut> {
  const r = await viaCodex(spawn, prompt, cwd, timeoutMs, true, m);
  return { code: r.code, text: r.text, cost: 0, ok: r.code === 0 && !!r.text, err: r.err };
}
// opencode-Auftrag: läuft im Ordner des Auftrags mit dem gewählten Modell
export async function runOpencodeJob(spawn: Spawn, prompt: string, cwd: string, timeoutMs: number, model?: string): Promise<JobOut> {
  const r = await viaOpencode(spawn, prompt, cwd, timeoutMs, model);
  return { code: r.code, text: r.text, cost: r.cost, ok: r.code === 0 && !!r.text, err: r.err };
}
