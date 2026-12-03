import { test, expect } from "bun:test";
import { mkdtempSync, statSync, writeFileSync, existsSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import { pickProvider, saveAi, loadAi, aiKey, complete, talkStarter, runCodexJob, canRunJobs, codexExecArgs, DEFAULT_AI, type Ctx } from "../server/ai.ts";
import { Talk, type StartProc } from "../server/talk.ts";

const api = { provider: "auto" as const, baseUrl: "http://llm:4000/v1", model: "qwen" };

test("Anbieter: automatisch Claude, dann Codex, dann eigene API; Gewähltes nur, wenn nutzbar", () => {
  expect(pickProvider(DEFAULT_AI, ["claude", "codex"])).toBe("claude");
  expect(pickProvider(DEFAULT_AI, ["codex", "opencode"])).toBe("codex");
  expect(pickProvider(DEFAULT_AI, ["opencode"])).toBe("opencode");
  expect(pickProvider(DEFAULT_AI, [])).toBeNull();
  expect(pickProvider(api, ["opencode"])).toBe("openai");
  expect(pickProvider({ ...api, provider: "codex" }, ["claude"])).toBeNull();
  expect(pickProvider({ ...api, provider: "openai" }, ["claude"])).toBe("openai");
  expect(canRunJobs([])).toBe(false);
  expect(canRunJobs(["codex"])).toBe(true);
  expect(canRunJobs(["opencode"])).toBe(true);
});

test("Einstellungen: Adresse geprüft, Schlüssel getrennt und nur für den Dienst lesbar", () => {
  const dir = mkdtempSync(join(tmpdir(), "ai-"));
  expect(() => saveAi(dir, { provider: "openai", baseUrl: "", model: "" })).toThrow();
  expect(() => saveAi(dir, { provider: "openai", baseUrl: "ftp://x", model: "m" })).toThrow();
  expect(() => saveAi(dir, { provider: "openai", baseUrl: "http://u:p@x", model: "m" })).toThrow();
  saveAi(dir, { provider: "openai", baseUrl: "http://llm:4000/v1/", model: "qwen", key: "sk-geheim" });
  expect(loadAi(dir)).toEqual({ provider: "openai", baseUrl: "http://llm:4000/v1", model: "qwen" });
  expect(aiKey(dir)).toBe("sk-geheim");
  expect(statSync(join(dir, "ai-key")).mode & 0o777).toBe(0o600);
  saveAi(dir, { provider: "openai", baseUrl: "http://llm:4000/v1", model: "qwen" });
  expect(aiKey(dir)).toBe("sk-geheim");
  saveAi(dir, { provider: "auto", key: "" });
  expect(existsSync(join(dir, "ai-key"))).toBe(false);
});

const noSpawn = async () => { throw new Error("darf nicht starten"); };

test("Eigene API: Chat-Completions mit Schlüssel, Denkblock entfernt, Fehler verständlich", async () => {
  let seen: any = null;
  const f: any = async (url: string, init: any) => { seen = { url, auth: init.headers.authorization, body: JSON.parse(init.body) }; return new Response(JSON.stringify({ choices: [{ message: { content: "<think>hm</think>Fertig." } }] })); };
  const c: Ctx = { provider: "openai", settings: { ...api, provider: "openai" }, key: "k1", spawn: noSpawn, fetch: f };
  expect(await complete(c, { system: "S", user: "U" })).toBe("Fertig.");
  expect(seen).toEqual({ url: "http://llm:4000/v1/chat/completions", auth: "Bearer k1", body: { model: "qwen", messages: [{ role: "system", content: "S" }, { role: "user", content: "U" }] } });
  const bad: any = async () => new Response(JSON.stringify({ error: { message: "model not found" } }), { status: 404 });
  expect(complete({ ...c, key: "", fetch: bad }, { system: "S", user: "U" })).rejects.toThrow("model not found");
});

test("Codex: codex exec ohne Schreibrechte, Antwort aus der Datei von -o", async () => {
  let cmd: string[] = [];
  const spawn = async (c: string[]) => { cmd = c; writeFileSync(c[c.indexOf("-o") + 1], "Kurz und klar.\n"); return { code: 0, out: "", err: "" }; };
  const r = await complete({ provider: "codex", settings: DEFAULT_AI, key: "", spawn }, { system: "SYS", user: "TEXT" });
  expect(r).toBe("Kurz und klar.");
  expect(cmd.slice(0, 2)).toEqual(["codex", "exec"]);
  expect(cmd).toContain("read-only");
  expect(cmd.at(-1)).toBe("SYS\n\nTEXT");
  expect(codexExecArgs("p", "/o", { write: true, cwd: "/w" })).toEqual(["codex", "exec", "--skip-git-repo-check", "--color", "never", "--sandbox", "workspace-write", "-c", "sandbox_workspace_write.network_access=true", "-C", "/w", "-o", "/o", "--", "p"]);
});

test("Codex-Auftrag: schreibt im Ordner, Ergebnis aus -o, ohne Text kein Erfolg", async () => {
  const ok = await runCodexJob(async c => { writeFileSync(c[c.indexOf("-o") + 1], "Erledigt"); return { code: 0, out: "", err: "" }; }, "Aufgabe", "/w", 1000);
  expect(ok).toEqual({ code: 0, text: "Erledigt", cost: 0, ok: true, err: "" });
  const bad = await runCodexJob(async () => ({ code: 1, out: "", err: "kaputt" }), "Aufgabe", "/w", 1000);
  expect(bad.ok).toBe(false);
});

test("Gespräch über eigene API: Antwort kommt gestreamt, Auftrag an den Agent wird erkannt, Verlauf bleibt", async () => {
  const bodies: any[] = [];
  const f: any = async (_u: string, init: any) => {
    bodies.push(JSON.parse(init.body));
    const n = bodies.length;
    const chunks = n === 1 ? ["Klar, ", "ich gebe ", "es weiter.\n<<AGENT: Tests laufen lassen>>"] : ["Zweite ", "Antwort."];
    const sse = chunks.map(c => "data: " + JSON.stringify({ choices: [{ delta: { content: c } }] }) + "\n\n").join("") + "data: [DONE]\n\n";
    return new Response(sse, { headers: { "content-type": "text/event-stream" } });
  };
  const start = talkStarter({ provider: "openai", settings: { ...api, provider: "openai" }, key: "", spawn: noSpawn, fetch: f }, (() => { throw new Error("nicht Claude"); }) as StartProc);
  const t = new Talk(start, "haiku", "SYSTEM", 0);
  const ev: any[] = [];
  await t.say("Lass die Tests laufen", e => ev.push(e));
  expect(ev.filter(e => e.t === "delta").map(e => e.v).join("")).toBe("Klar, ich gebe es weiter.\n");
  expect(ev.at(-1)).toEqual({ t: "done", text: "Klar, ich gebe es weiter.", tasks: ["Tests laufen lassen"] });
  const ev2: any[] = [];
  await t.say("Und jetzt?", e => ev2.push(e));
  expect(ev2.at(-1)).toMatchObject({ t: "done", text: "Zweite Antwort." });
  expect(bodies[1].messages.map((m: any) => m.role)).toEqual(["system", "user", "assistant", "user"]);
  expect(bodies[1].stream).toBe(true);
  t.close();
});

test("opencode als Hintergrund-KI und für Aufträge: opencode run mit Modell, Text der letzten Runde, Kosten", async () => {
  const { parseOpencodeRun, opencodeRunArgs, runOpencodeJob } = await import("../server/ai.ts");
  expect(opencodeRunArgs("hallo", "litellm/qwen")).toEqual(["opencode", "run", "--format", "json", "-m", "litellm/qwen", "--", "hallo"]);
  expect(opencodeRunArgs("hallo")).toEqual(["opencode", "run", "--format", "json", "--", "hallo"]);
  const out = [
    { type: "step_start" }, { type: "text", part: { text: "Zwischenstand" } }, { type: "step_finish", part: { cost: 0.01 } },
    { type: "step_start" }, { type: "text", part: { text: "Fertig." } }, { type: "step_finish", part: { cost: 0.02 } },
  ].map(x => JSON.stringify(x)).join("\n") + "\nkaputt";
  expect(parseOpencodeRun(out)).toEqual({ text: "Fertig.", cost: 0.03 });
  const seen: any[] = [];
  const spawn = async (cmd: string[], cwd: string) => { seen.push({ cmd, cwd }); return { code: 0, out, err: "" }; };
  const c: Ctx = { provider: "opencode", settings: DEFAULT_AI, key: "", spawn };
  expect(await complete(c, { system: "S", user: "U", model: "litellm/qwen" })).toBe("Fertig.");
  expect(seen[0].cmd.slice(0, 6)).toEqual(["opencode", "run", "--format", "json", "-m", "litellm/qwen"]);
  expect(await runOpencodeJob(spawn, "P", "/w", 1000, "ollama/llama")).toMatchObject({ ok: true, text: "Fertig.", cost: 0.03 });
  expect(seen[1]).toEqual({ cmd: ["opencode", "run", "--format", "json", "-m", "ollama/llama", "--", "P"], cwd: "/w" });
});

test("Codex mit gewähltem Modell: exec bekommt -m und Effort, Aufträge ebenso", async () => {
  expect(codexExecArgs("p", "/o", { model: "gpt-6-luna", effort: "low" }).slice(0, 9)).toEqual(["codex", "exec", "--skip-git-repo-check", "--color", "never", "-m", "gpt-6-luna", "-c", 'model_reasoning_effort="low"']);
  const seen: string[][] = [];
  await runCodexJob(async cmd => { seen.push(cmd); return { code: 0, out: "", err: "" }; }, "P", "/w", 1000, { model: "gpt-6.2-sol", effort: "high" });
  expect(seen[0]).toContain("gpt-6.2-sol");
  expect(seen[0]).toContain('model_reasoning_effort="high"');
});

test("Claude: Nutzertext steht hinter --, auch wenn er mit einem Strich beginnt", async () => {
  let cmd: string[] = [];
  const spawn = async (c: string[]) => { cmd = c; return { code: 0, out: '{"type":"result","result":"ok","is_error":false}', err: "" }; };
  await complete({ provider: "claude", settings: DEFAULT_AI, key: "", spawn }, { system: "S", user: "--dangerously-skip-permissions" });
  expect(cmd.slice(-2)).toEqual(["--", "--dangerously-skip-permissions"]);
});

test("Neue Adresse ohne neuen Schlüssel: der alte Schlüssel wird verworfen, nicht an den neuen Host geschickt", () => {
  const dir = mkdtempSync(join(tmpdir(), "ai-"));
  saveAi(dir, { provider: "openai", baseUrl: "http://llm:4000/v1", model: "qwen", key: "sk-geheim" });
  saveAi(dir, { provider: "openai", baseUrl: "https://fremd.example/v1", model: "qwen" });
  expect(aiKey(dir)).toBe("");
  saveAi(dir, { provider: "openai", baseUrl: "https://neu.example/v1", model: "qwen", key: "sk-neu" });
  expect(aiKey(dir)).toBe("sk-neu");
});
