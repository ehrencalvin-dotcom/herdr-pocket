import { test, expect } from "bun:test";
import { Actions, ActionError, footerMode } from "../server/actions.ts";
import type { Snapshot } from "../server/model.ts";

const bash = await Bun.file(import.meta.dir + "/fixtures/screens/screen-bash.txt").text();
const idle = await Bun.file(import.meta.dir + "/fixtures/screens/screen-idle.txt").text();

function fake(screen: () => string, extra: Record<string, (p: any) => any> = {}) {
  const calls: { m: string; p: any }[] = [];
  const fn = async (m: string, p: any) => {
    calls.push({ m, p });
    if (extra[m]) return extra[m](p);
    if (m === "agent.read" || m === "pane.read") return { read: { text: screen() } };
    return {};
  };
  return { calls, fn };
}
const snap = (status: string): Snapshot => ({
  ok: true, spaces: [], shells: [],
  agents: [{ id: "w1:p1", ws: "w1", tab: "w1:t1", project: "x", cwd: "/home/alex/src/x", title: "t", status: status as any, sessionId: "sid-1", since: 0, kind: "claude" }],
});

test("answer mit passendem Hash sendet die Option", async () => {
  const { calls, fn } = fake(() => bash);
  const a = new Actions(fn as any, () => snap("blocked"));
  const { parseDialog } = await import("../server/prompt.ts");
  await a.answer("w1:p1", parseDialog(bash)!.hash, 2);
  expect(calls.at(-1)).toEqual({ m: "pane.send_keys", p: { pane_id: "w1:p1", keys: ["2"] } });
});

test("answer mit veraltetem Hash: 409 und nichts gesendet", async () => {
  const { calls, fn } = fake(() => bash);
  const a = new Actions(fn as any, () => snap("blocked"));
  const e: any = await a.answer("w1:p1", "0000000000000000", 1).catch(e => e);
  expect(e).toBeInstanceOf(ActionError);
  expect(e.status).toBe(409);
  expect(calls.some(c => c.m === "pane.send_keys")).toBe(false);
});

test("answer ohne Dialog: 409", async () => {
  const { fn } = fake(() => idle);
  const e: any = await new Actions(fn as any, () => snap("idle")).answer("w1:p1", "abc", 1).catch(e => e);
  expect(e.status).toBe(409);
});

test("sendKeys lehnt unbekannte Tasten ab", async () => {
  const { calls, fn } = fake(() => idle);
  const e: any = await new Actions(fn as any, () => snap("idle")).sendKeys("w1:p1", ["rm"]).catch(e => e);
  expect(e.status).toBe(400);
  expect(calls.length).toBe(0);
});

test("setConfig bei working: 409", async () => {
  const { fn } = fake(() => idle);
  const e: any = await new Actions(fn as any, () => snap("working")).setConfig("w1:p1", { mode: "auto" }).catch(e => e);
  expect(e.status).toBe(409);
});

test("footerMode erkennt die vier Modi", () => {
  expect(footerMode("  ⏸ manual mode on · ? for shortcuts")).toBe("default");
  expect(footerMode("  ⏵⏵ accept edits on (shift+tab to cycle)")).toBe("acceptEdits");
  expect(footerMode("  ⏸ plan mode on (shift+tab to cycle)")).toBe("plan");
  expect(footerMode("  ⏵⏵ auto mode on (shift+tab to cycle)")).toBe("auto");
});

test("setConfig mode drückt shift+tab bis der Fuß passt", async () => {
  const seq = ["⏸ manual mode on", "⏵⏵ accept edits on", "⏸ plan mode on", "⏵⏵ auto mode on"];
  let i = 0;
  const { calls, fn } = fake(() => seq[i % 4], { "pane.send_keys": () => { i++; return {}; } });
  await new Actions(fn as any, () => snap("idle"), 0).setConfig("w1:p1", { mode: "plan" });
  expect(calls.filter(c => c.m === "pane.send_keys").length).toBe(2);
});

test("startAgent legt Tab an und startet claude mit Name und Argumenten", async () => {
  const { calls, fn } = fake(() => idle, {
    "tab.create": () => ({ tab: { tab_id: "w1:t9" } }),
    "pane.list": () => ({ panes: [{ pane_id: "w1:p9", tab_id: "w1:t9" }] }),
  });
  const pane = await new Actions(fn as any, () => snap("idle")).startAgent({ ws: "w1", cwd: "/home/alex/src/x", mode: "auto", model: "sonnet", effort: "high" });
  expect(pane).toBe("w1:p9");
  const iTab = calls.findIndex(c => c.m === "tab.create");
  const start = calls.find(c => c.m === "agent.start")!;
  expect(iTab).toBeLessThan(calls.indexOf(start));
  expect(start.p.pane_id).toBe("w1:p9");
  expect(typeof start.p.name).toBe("string");
  expect(start.p.args).toEqual(["--permission-mode", "auto", "--model", "sonnet", "--effort", "high"]);
});

test("Start wird wiederholt, solange die Shell noch nicht bereit ist", async () => {
  const { HerdrError } = await import("../server/herdr.ts");
  let n = 0;
  const { calls, fn } = fake(() => idle, {
    "agent.start": () => { if (++n < 3) throw new HerdrError("invalid_request", "agent target pane w1:p1 is not an available shell"); return {}; },
  });
  await new Actions(fn as any, () => snap("idle"), 0).claudeHere("w1:p1", { mode: "auto" });
  expect(calls.filter(c => c.m === "agent.start").length).toBe(3);
});

test("startAgent mit shell legt nur den Tab an, ohne claude", async () => {
  const { calls, fn } = fake(() => idle, {
    "tab.create": () => ({ tab: { tab_id: "w1:t9" } }),
    "pane.list": () => ({ panes: [{ pane_id: "w1:p9", tab_id: "w1:t9" }] }),
  });
  const pane = await new Actions(fn as any, () => snap("idle")).startAgent({ ws: "w1", cwd: "/home/alex/src/x", shell: true } as any);
  expect(pane).toBe("w1:p9");
  expect(calls.some(c => c.m === "agent.start")).toBe(false);
});

test("sendKeys lehnt Ziffern ab (Freigaben nur über answer)", async () => {
  const { fn } = fake(() => idle);
  const e: any = await new Actions(fn as any, () => snap("idle")).sendKeys("w1:p1", ["1"]).catch(e => e);
  expect(e.status).toBe(400);
});

test("answer mit esc bricht den Dialog nach Hash-Prüfung ab", async () => {
  const { calls, fn } = fake(() => bash);
  const { parseDialog } = await import("../server/prompt.ts");
  await new Actions(fn as any, () => snap("blocked")).answer("w1:p1", parseDialog(bash)!.hash, "esc");
  expect(calls.at(-1)).toEqual({ m: "pane.send_keys", p: { pane_id: "w1:p1", keys: ["esc"] } });
});

test("claudeHere prüft Modus, Modell und Effort", async () => {
  const { calls, fn } = fake(() => idle);
  const e: any = await new Actions(fn as any, () => snap("idle"), 0).claudeHere("w1:p1", { mode: "bypassPermissions" as any, model: "opus", effort: "high" }).catch(e => e);
  expect(e.status).toBe(400);
  expect(calls.some(c => c.m === "agent.start")).toBe(false);
});

const question = await Bun.file(import.meta.dir + "/fixtures/screens/screen-question.txt").text();

test("answerText: wählt die Freitext-Option, tippt den Text und schickt ihn ab", async () => {
  const { calls, fn } = fake(() => question);
  const { parseDialog } = await import("../server/prompt.ts");
  await new Actions(fn as any, () => snap("blocked"), 0).answerText("w1:p1", parseDialog(question)!.hash, "lieber lila");
  const sent = calls.filter(c => c.m === "pane.send_keys" || c.m === "pane.send_input");
  expect(sent).toEqual([
    { m: "pane.send_keys", p: { pane_id: "w1:p1", keys: ["4"] } },
    { m: "pane.send_input", p: { pane_id: "w1:p1", text: "lieber lila", keys: ["enter"] } },
  ]);
});

test("answerText bei einer Freigabe ohne Freitext: 400, nichts gesendet", async () => {
  const { calls, fn } = fake(() => bash);
  const { parseDialog } = await import("../server/prompt.ts");
  const e: any = await new Actions(fn as any, () => snap("blocked"), 0).answerText("w1:p1", parseDialog(bash)!.hash, "x").catch(e => e);
  expect(e.status).toBe(400);
  expect(calls.some(c => c.m === "pane.send_keys" || c.m === "pane.send_input")).toBe(false);
});

const tipScreen = await Bun.file(import.meta.dir + "/fixtures/screens/screen-tip.txt").text();

test("tipKey sendet die Ziffer nur, wenn der Tipp mit dieser Taste auf dem Bildschirm steht", async () => {
  const { calls, fn } = fake(() => tipScreen);
  await new Actions(fn as any, () => snap("idle"), 0).tipKey("w1:p1", "2");
  expect(calls.at(-1)).toEqual({ m: "pane.send_keys", p: { pane_id: "w1:p1", keys: ["2"] } });
  const e: any = await new Actions(fn as any, () => snap("idle"), 0).tipKey("w1:p1", "7").catch(e => e);
  expect(e.status).toBe(400);
});

test("tipKey 'Understood': kein Enter hinterher", async () => {
  const explained = await Bun.file(import.meta.dir + "/fixtures/screens/screen-tip-explained.txt").text();
  const { calls, fn } = fake(() => explained);
  await new Actions(fn as any, () => snap("idle"), 0).tipKey("w1:p1", "1");
  expect(calls.filter(c => c.m === "pane.send_keys").map(c => c.p.keys[0])).toEqual(["1"]);
});

test("tipKey ohne Tipp oder bei offener Freigabe: 409, nichts gesendet", async () => {
  for (const [scr, st] of [[idle, "idle"], [bash + "\n" + tipScreen, "blocked"]] as const) {
    const { calls, fn } = fake(() => scr);
    const e: any = await new Actions(fn as any, () => snap(st), 0).tipKey("w1:p1", "1").catch(e => e);
    expect(e.status).toBe(409);
    expect(calls.some(c => c.m === "pane.send_keys")).toBe(false);
  }
});

function startFake() {
  return fake(() => idle, {
    "tab.create": () => ({ tab: { tab_id: "w1:t9" } }),
    "pane.list": () => ({ panes: [{ pane_id: "w1:p9", tab_id: "w1:t9" }] }),
    "agent.start": () => ({}),
  });
}

test("startAgent mit Codex: herdr-Art codex, keine Claude-Optionen", async () => {
  const { calls, fn } = startFake();
  await new Actions(fn as any, () => snap("idle"), 0).startAgent({ ws: "w1", cwd: "/home/alex/src/x", agent: "codex" } as any);
  const s = calls.find(c => c.m === "agent.start")!;
  expect(s.p.kind).toBe("codex");
  expect(s.p.args).toEqual([]);
});

test("startAgent mit Codex, Modell und Effort: -m und model_reasoning_effort", async () => {
  const { calls, fn } = startFake();
  await new Actions(fn as any, () => snap("idle"), 0).startAgent({ ws: "w1", cwd: "/home/alex/src/x", agent: "codex", model: "gpt-6.2-sol", effort: "xhigh", mode: "auto" } as any);
  const s = calls.find(c => c.m === "agent.start")!;
  expect(s.p.kind).toBe("codex");
  expect(s.p.args).toEqual(["-m", "gpt-6.2-sol", "-c", 'model_reasoning_effort="xhigh"']);
});

test("startAgent mit Codex und unsauberem Modellnamen: 400, nichts gestartet", async () => {
  const { calls, fn } = startFake();
  const e: any = await new Actions(fn as any, () => snap("idle"), 0).startAgent({ ws: "w1", cwd: "/x", agent: "codex", model: "--dangerously-bypass" } as any).catch(e => e);
  expect(e.status).toBe(400);
  expect(calls.length).toBe(0);
});

test("startAgent mit lokaler KI: herdr-Art opencode", async () => {
  const { calls, fn } = startFake();
  await new Actions(fn as any, () => snap("idle"), 0).startAgent({ ws: "w1", cwd: "/home/alex/src/x", agent: "opencode" } as any);
  expect(calls.find(c => c.m === "agent.start")!.p.kind).toBe("opencode");
});

test("startAgent mit unbekannter Art: 400", async () => {
  const { fn } = startFake();
  const e: any = await new Actions(fn as any, () => snap("idle"), 0).startAgent({ cwd: "/x", agent: "bash" } as any).catch(e => e);
  expect(e.status).toBe(400);
});

test("sendPrompt an Codex oder opencode tippt den Text ins Eingabefeld und drückt Enter", async () => {
  const { calls, fn } = fake(() => idle);
  const s = snap("idle"); s.agents[0].kind = "opencode";
  await new Actions(fn as any, () => s, 0).sendPrompt("w1:p1", "Hallo");
  // Enter getrennt: sonst schluckt opencodes Befehlsmenü das Enter bei "/exit"
  expect(calls.slice(-2)).toEqual([{ m: "pane.send_input", p: { pane_id: "w1:p1", text: "Hallo" } }, { m: "pane.send_keys", p: { pane_id: "w1:p1", keys: ["enter"] } }]);
});

test("sendPrompt an Claude bleibt bei agent.prompt", async () => {
  const { calls, fn } = fake(() => idle);
  const s = snap("idle"); s.agents[0].kind = "claude";
  await new Actions(fn as any, () => s, 0).sendPrompt("w1:p1", "Hallo");
  expect(calls.at(-1)).toEqual({ m: "agent.prompt", p: { target: "w1:p1", text: "Hallo" } });
});

test("endAgent bei opencode schickt /exit über das Eingabefeld", async () => {
  const { calls, fn } = fake(() => idle, { "pane.get": () => ({ pane: { agent: null } }), "pane.close": () => ({}) });
  const s = snap("idle"); s.agents[0].kind = "opencode";
  await new Actions(fn as any, () => s, 0).endAgent("w1:p1", false);
  expect(calls.find(c => c.m === "pane.send_input")!.p).toEqual({ pane_id: "w1:p1", text: "/exit" });
  expect(calls.some(c => c.m === "agent.prompt")).toBe(false);
});

test("Ordner-Vertrauen beantworten: mit Pfeiltasten zur Option, dann Enter", async () => {
  const trust = await Bun.file(import.meta.dir + "/fixtures/screens/screen-trust.txt").text();
  const { parseDialog } = await import("../server/prompt.ts");
  const { calls, fn } = fake(() => trust);
  await new Actions(fn as any, () => snap("blocked")).answer("w1:p1", parseDialog(trust)!.hash, 2);
  expect(calls.filter(c => c.m === "pane.send_keys").map(c => c.p.keys)).toEqual([["down", "enter"]]);
});

test("Ordner-Vertrauen automatisch: wählt 'Yes, I trust this folder', andere Dialoge bleiben unberührt", async () => {
  const trust = await Bun.file(import.meta.dir + "/fixtures/screens/screen-trust.txt").text();
  const t = fake(() => trust);
  expect(await new Actions(t.fn as any, () => snap("blocked")).autoTrust("w1:p1")).toBe(true);
  expect(t.calls.filter(c => c.m === "pane.send_keys").map(c => c.p.keys)).toEqual([["down", "enter"]]);
  const perm = await Bun.file(import.meta.dir + "/fixtures/screens/screen-bash.txt").text();
  const p = fake(() => perm);
  expect(await new Actions(p.fn as any, () => snap("blocked")).autoTrust("w1:p1")).toBe(false);
  expect(p.calls.filter(c => c.m === "pane.send_keys").length).toBe(0);
});

test("MCP-Anmeldung: eingefügte Adresse wird getippt und abgeschickt, auch wenn der Agent 'arbeitet'", async () => {
  const auth = await Bun.file(import.meta.dir + "/fixtures/screens/screen-mcp-auth.txt").text();
  const { calls, fn } = fake(() => auth);
  await new Actions(fn as any, () => snap("working")).authPaste("w1:p1", " http://localhost:53561/callback?code=1&state=2 \n");
  expect(calls.filter(c => c.m === "pane.send_input").map(c => c.p)).toEqual([{ pane_id: "w1:p1", text: "http://localhost:53561/callback?code=1&state=2", keys: ["enter"] }]);
});

test("MCP-Anmeldung: ohne Anmeldebildschirm wird nichts getippt", async () => {
  const { calls, fn } = fake(() => idle);
  await expect(new Actions(fn as any, () => snap("working")).authPaste("w1:p1", "http://x")).rejects.toBeInstanceOf(ActionError);
  expect(calls.some(c => c.m === "pane.send_input")).toBe(false);
});

const usage = await Bun.file(import.meta.dir + "/fixtures/screens/screen-usage.txt").text();
const mcpAuth = await Bun.file(import.meta.dir + "/fixtures/screens/screen-mcp-auth.txt").text();

test("sendPrompt: offenes Menü, Anmeldung oder Frage im Terminal blockt, nichts wird getippt", async () => {
  for (const [screen, text] of [[usage, "Menü"], [mcpAuth, "Anmeldung"], [bash, "Frage"]] as const) {
    const { calls, fn } = fake(() => screen);
    const s = snap("idle"); s.agents[0].kind = "claude";
    const e: any = await new Actions(fn as any, () => s, 0).sendPrompt("w1:p1", "Hallo").catch(e => e);
    expect(e).toBeInstanceOf(ActionError);
    expect(e.status).toBe(409);
    expect(e.message).toContain(text);
    expect(calls.some(c => c.m === "agent.prompt" || c.m === "pane.send_input")).toBe(false);
  }
});

test("startAgent: Startauftrag landet in der Warteschlange, wenn das Terminal blockt (z. B. Ordner-Vertrauen)", async () => {
  const trust = await Bun.file(import.meta.dir + "/fixtures/screens/screen-trust.txt").text();
  const { fn } = fake(() => trust, { "tab.create": () => ({ tab: { tab_id: "w1:t9" } }), "pane.list": () => ({ panes: [{ pane_id: "w1:p9", tab_id: "w1:t9" }] }) });
  const sn = snap("blocked"); sn.agents[0].id = "w1:p9"; sn.agents[0].kind = "claude";
  const a = new Actions(fn as any, () => sn, 0);
  const pending: [string, string][] = [];
  a.onPending = (p, t) => pending.push([p, t]);
  const pane = await a.startAgent({ ws: "w1", cwd: "/home/alex/src/x", mode: "auto", model: "opus", effort: "high", prompt: "Los geht's" } as any);
  expect(pane).toBe("w1:p9");
  expect(pending).toEqual([["w1:p9", "Los geht's"]]);
});

const multi = await Bun.file(import.meta.dir + "/fixtures/screens/screen-question-multiselect.txt").text();

test("Mehrfachauswahl absenden: Cursor nach unten bis Submit, dann Enter", async () => {
  const { calls, fn } = fake(() => multi);
  const { parseDialog } = await import("../server/prompt.ts");
  await new Actions(fn as any, () => snap("blocked"), 0).answer("w1:p1", parseDialog(multi)!.hash, "submit");
  expect(calls.filter(c => c.m === "pane.send_keys").at(-1)).toEqual({ m: "pane.send_keys", p: { pane_id: "w1:p1", keys: ["down", "down", "down", "down", "down", "enter"] } });
});

test("Absenden bei Einfachauswahl: 400, nichts gesendet", async () => {
  const { calls, fn } = fake(() => question);
  const { parseDialog } = await import("../server/prompt.ts");
  const e: any = await new Actions(fn as any, () => snap("blocked"), 0).answer("w1:p1", parseDialog(question)!.hash, "submit").catch(e => e);
  expect(e.status).toBe(400);
  expect(calls.some(c => c.m === "pane.send_keys")).toBe(false);
});

test("answerText bei Mehrfachauswahl: Cursor zur Freitext-Zeile, Text tippen, kein Enter", async () => {
  const { calls, fn } = fake(() => multi);
  const { parseDialog } = await import("../server/prompt.ts");
  await new Actions(fn as any, () => snap("blocked"), 0).answerText("w1:p1", parseDialog(multi)!.hash, "Lila");
  const sent = calls.filter(c => c.m === "pane.send_keys" || c.m === "pane.send_input");
  expect(sent).toEqual([
    { m: "pane.send_keys", p: { pane_id: "w1:p1", keys: ["down", "down", "down", "down"] } },
    { m: "pane.send_input", p: { pane_id: "w1:p1", text: "Lila", keys: [] } },
  ]);
});

test("Hochgescrollte Frage: erst Strg+Ende schicken, sonst verschluckt Claude die erste Taste", async () => {
  const behind = await Bun.file(import.meta.dir + "/fixtures/screens/screen-question-multiselect-behind.txt").text();
  const { calls, fn } = fake(() => behind);
  const { parseDialog } = await import("../server/prompt.ts");
  await new Actions(fn as any, () => snap("blocked"), 0).answer("w1:p1", parseDialog(behind)!.hash, 2);
  const sent = calls.filter(c => c.m === "pane.send_keys" || c.m === "pane.send_input");
  expect(sent).toEqual([
    { m: "pane.send_input", p: { pane_id: "w1:p1", text: "\x1b[1;5F", keys: [] } },
    { m: "pane.send_keys", p: { pane_id: "w1:p1", keys: ["2"] } },
  ]);
});

test("sendPrompt merkt sich den Text (für eine von einem Hook verworfene Nachricht)", async () => {
  const { fn } = fake(() => idle);
  const a = new Actions(fn as any, () => snap("idle"));
  await a.sendPrompt("w1:p1", "Hallo Welt");
  expect(a.lastSent.get("w1:p1")?.text).toBe("Hallo Welt");
  expect(Math.abs(Date.now() - a.lastSent.get("w1:p1")!.at)).toBeLessThan(2000);
});

test("resume: neuer Tab im alten Space, Modell, Effort und Modus wie vorher", async () => {
  const { calls, fn } = fake(() => idle, {
    "tab.create": () => ({ tab: { tab_id: "w1:t9" } }),
    "pane.list": () => ({ panes: [{ pane_id: "w1:p9", tab_id: "w1:t9" }] }),
  });
  const s = { ...snap("idle"), spaces: [{ id: "w1", label: "Main", number: 1 }] };
  const pane = await new Actions(fn as any, () => s, 0).resume({ cwd: "/x", sessionId: "sid-9", pane: null, ws: "w1" }, { model: "claude-opus-5-5", effort: "high", mode: "auto" });
  expect(pane).toBe("w1:p9");
  expect(calls.find(c => c.m === "tab.create")!.p).toEqual({ cwd: "/x", workspace_id: "w1", focus: false });
  expect(calls.find(c => c.m === "agent.start")!.p.args).toEqual(["--resume", "sid-9", "--permission-mode", "auto", "--model", "opus", "--effort", "high"]);
});

test("resume: alter Space ist weg, dann neuer Space mit dem Projektnamen; Unbekanntes bleibt weg", async () => {
  const { calls, fn } = fake(() => idle, {
    "workspace.create": () => ({ workspace: { workspace_id: "w7" }, tab: { tab_id: "w7:t1" } }),
    "pane.list": () => ({ panes: [{ pane_id: "w7:p1", tab_id: "w7:t1" }] }),
  });
  const pane = await new Actions(fn as any, () => snap("idle"), 0).resume({ cwd: "/home/alex/src/x", sessionId: "sid-9", pane: null, ws: "wGone" }, { model: "irgendwas", effort: "sehr", mode: null });
  expect(pane).toBe("w7:p1");
  expect(calls.find(c => c.m === "workspace.create")!.p).toEqual({ cwd: "/home/alex/src/x", label: "x", focus: false });
  expect(calls.some(c => c.m === "tab.create")).toBe(false);
  expect(calls.find(c => c.m === "agent.start")!.p.args).toEqual(["--resume", "sid-9"]);
});

test("resume: Space weg, aber gleichnamiger da, dann dorthin; sonst neuer Space mit altem Namen", async () => {
  const mk = () => fake(() => idle, {
    "tab.create": () => ({ tab: { tab_id: "w2:t9" } }),
    "workspace.create": () => ({ workspace: { workspace_id: "w7" }, tab: { tab_id: "w2:t9" } }),
    "pane.list": () => ({ panes: [{ pane_id: "w2:p9", tab_id: "w2:t9" }] }),
  });
  const a = mk();
  const s = { ...snap("idle"), spaces: [{ id: "w2", label: "Kunden", number: 1 }] };
  await new Actions(a.fn as any, () => s, 0).resume({ cwd: "/x", sessionId: "sid", pane: null, ws: "wGone", wsLabel: "Kunden" });
  expect(a.calls.find(c => c.m === "tab.create")!.p.workspace_id).toBe("w2");
  const b = mk();
  await new Actions(b.fn as any, () => snap("idle"), 0).resume({ cwd: "/x", sessionId: "sid", pane: null, ws: "wGone", wsLabel: "Kunden" });
  expect(b.calls.find(c => c.m === "workspace.create")!.p.label).toBe("Kunden");
});

test("resume: alte Space-ID gibt es, aber mit anderem Namen, dann nicht dorthin", async () => {
  const { calls, fn } = fake(() => idle, {
    "workspace.create": () => ({ workspace: { workspace_id: "w7" }, tab: { tab_id: "w7:t1" } }),
    "pane.list": () => ({ panes: [{ pane_id: "w7:p1", tab_id: "w7:t1" }] }),
  });
  const s = { ...snap("idle"), spaces: [{ id: "w2", label: "Fremd", number: 1 }] };
  await new Actions(fn as any, () => s, 0).resume({ cwd: "/x", sessionId: "sid", pane: null, ws: "w2", wsLabel: "Kunden" });
  expect(calls.some(c => c.m === "tab.create")).toBe(false);
  expect(calls.find(c => c.m === "workspace.create")!.p.label).toBe("Kunden");
});

test("restartAgent: ruhiger Agent geht per /exit und startet mit --resume und den alten Einstellungen", async () => {
  let alive = true;
  const { calls, fn } = fake(() => idle, {
    "pane.get": () => ({ pane: { agent: alive ? "claude" : null } }),
    "agent.prompt": (p: any) => { if (p.text === "/exit") alive = false; return {}; },
    "pane.send_keys": () => ({}),
  });
  const kills: string[] = [];
  const a = new Actions(fn as any, () => snap("idle"), 0, (_p, sig) => { kills.push(sig); return 1; });
  await a.restartAgent("w1:p1", { model: "claude-opus-5-5", effort: "high", mode: "plan" });
  const start = calls.find(c => c.m === "agent.start")!;
  expect(start.p.pane_id).toBe("w1:p1");
  expect(start.p.args.slice(0, 2)).toEqual(["--resume", "sid-1"]);
  expect(start.p.args).toContain("opus");
  expect(start.p.args).toContain("high");
  expect(kills).toEqual([]);
});

test("restartAgent: arbeitender Agent bekommt Strg+C, hängt er weiter, SIGTERM und SIGKILL", async () => {
  let alive = true;
  const { calls, fn } = fake(() => idle, { "pane.get": () => ({ pane: { agent: alive ? "claude" : null } }) });
  const kills: string[] = [];
  const a = new Actions(fn as any, () => snap("working"), 0, (_p, sig) => { kills.push(sig); if (sig === "SIGKILL") alive = false; return 1; });
  await a.restartAgent("w1:p1", {}, true);
  expect(calls.filter(c => c.m === "pane.send_keys").map(c => c.p.keys[0])).toEqual(["ctrl+c", "ctrl+c"]);
  expect(calls.some(c => c.m === "agent.prompt")).toBe(false);
  expect(kills).toEqual(["SIGTERM", "SIGKILL"]);
  expect(calls.find(c => c.m === "agent.start")!.p.args).not.toContain("--resume");
});

test("restartAgent: lässt sich Claude gar nicht beenden, gibt es einen Fehler und keinen Start", async () => {
  const { calls, fn } = fake(() => idle, { "pane.get": () => ({ pane: { agent: "claude" } }) });
  const e: any = await new Actions(fn as any, () => snap("working"), 0, () => 1).restartAgent("w1:p1").catch(e => e);
  expect(e).toBeInstanceOf(ActionError);
  expect(e.status).toBe(504);
  expect(calls.some(c => c.m === "agent.start")).toBe(false);
});

// Codex: Modell und Effort im laufenden Agent wechseln heißt beenden und "codex resume <sitzung> -m … -c …"
const codexSnap = (status: string): Snapshot => ({ ...snap(status), agents: snap(status).agents.map(a => ({ ...a, kind: "codex" })) });
function codexExitFake() {
  let alive = true;
  return fake(() => idle, {
    "pane.get": () => ({ pane: { agent: alive ? "codex" : null } }),
    "agent.prompt": (p: any) => { if (p.text === "/exit") alive = false; return {}; },
    "pane.send_input": (p: any) => { if (String(p.text).includes("/exit")) alive = false; return {}; },
    "pane.send_keys": () => ({}),
  });
}

test("setConfig bei Codex: beendet und setzt die Sitzung mit neuem Modell und Effort fort", async () => {
  const { calls, fn } = codexExitFake();
  await new Actions(fn as any, () => codexSnap("idle"), 0).setConfig("w1:p1", { model: "gpt-6.2-sol", effort: "high" });
  const start = calls.find(c => c.m === "agent.start")!;
  expect(start.p.kind).toBe("codex");
  expect(start.p.args).toEqual(["resume", "sid-1", "-m", "gpt-6.2-sol", "-c", 'model_reasoning_effort="high"']);
});

test("setConfig bei Codex: Modus gibt es nicht, unsauberes Modell auch nicht", async () => {
  const { calls, fn } = codexExitFake();
  const a = new Actions(fn as any, () => codexSnap("idle"), 0);
  expect((await a.setConfig("w1:p1", { mode: "plan" }).catch(e => e)).status).toBe(400);
  expect((await a.setConfig("w1:p1", { model: "-c x" }).catch(e => e)).status).toBe(400);
  expect(calls.some(c => c.m === "agent.start")).toBe(false);
});

test("restartAgent und resume bei Codex behalten Modell und Effort", async () => {
  const r = codexExitFake();
  await new Actions(r.fn as any, () => codexSnap("idle"), 0, () => 1).restartAgent("w1:p1", { model: "gpt-6-luna", effort: "low" });
  expect(r.calls.find(c => c.m === "agent.start")!.p.args).toEqual(["resume", "sid-1", "-m", "gpt-6-luna", "-c", 'model_reasoning_effort="low"']);
  const w = startFake();
  await new Actions(w.fn as any, () => snap("idle"), 0).resume({ cwd: "/x", sessionId: "sid-9", kind: "codex", pane: "w1:p3", ws: "w1" }, { model: "gpt-6-luna", effort: "medium" });
  expect(w.calls.find(c => c.m === "agent.start")!.p.args).toEqual(["resume", "sid-9", "-m", "gpt-6-luna", "-c", 'model_reasoning_effort="medium"']);
});

test("agentHere: Codex und opencode in der Shell, mit herdr-Art und passenden Argumenten", async () => {
  const { calls, fn } = startFake();
  const a = new Actions(fn as any, () => snap("idle"), 0);
  a.catalogs = () => [{ engine: "opencode", name: "opencode", model: "litellm/qwen", hint: "", models: [{ id: "litellm/qwen", name: "qwen", desc: "", efforts: [], effort: null }] }];
  await a.agentHere("w1:p5", "codex", { model: "gpt-6-luna", effort: "medium" });
  await a.agentHere("w1:p5", "opencode", {});
  const st = calls.filter(c => c.m === "agent.start");
  expect(st.map(c => c.p.kind)).toEqual(["codex", "opencode"]);
  expect(st[0].p.args).toEqual(["-m", "gpt-6-luna", "-c", 'model_reasoning_effort="medium"']);
  expect(st[1].p.args).toEqual(["-m", "litellm/qwen"]);
  // Claudes Modell bei opencode: klarer Fehler statt stillem Start mit falschem Modell
  expect((await a.agentHere("w1:p5", "opencode", { model: "opus" }).catch(e => e)).status).toBe(400);
  expect((await a.agentHere("w1:p5", "bash", {}).catch(e => e)).status).toBe(400);
  expect((await a.agentHere("w1:p5", "codex", { model: "-x" }).catch(e => e)).status).toBe(400);
});

// opencode wie Codex: Modell aus dem Katalog, Wechsel setzt die Sitzung fort, Fortsetzen behält das Modell
const ocSnap = (status: string): Snapshot => ({ ...snap(status), agents: snap(status).agents.map(a => ({ ...a, kind: "opencode" })) });
const ocCat = () => [{ engine: "opencode" as const, name: "opencode", model: "litellm/qwen", hint: "", models: [
  { id: "litellm/qwen", name: "qwen", desc: "", efforts: [], effort: null }, { id: "ollama/llama", name: "llama", desc: "", efforts: [], effort: null }] }];
function ocExitFake() {
  let alive = true;
  return fake(() => idle, {
    "pane.get": () => ({ pane: { agent: alive ? "opencode" : null } }),
    "agent.prompt": (p: any) => { if (p.text === "/exit") alive = false; return {}; },
    "pane.send_input": (p: any) => { if (String(p.text).includes("/exit")) alive = false; return {}; },
    "pane.send_keys": () => ({}),
  });
}

test("setConfig bei opencode: Modell aus dem Katalog, Sitzung mit --session und -m fortgesetzt; Unbekanntes 400", async () => {
  const { calls, fn } = ocExitFake();
  const a = new Actions(fn as any, () => ocSnap("idle"), 0);
  a.catalogs = ocCat;
  expect((await a.setConfig("w1:p1", { model: "opus" }).catch(e => e)).status).toBe(400);
  expect((await a.setConfig("w1:p1", { mode: "plan" }).catch(e => e)).status).toBe(400);
  await a.setConfig("w1:p1", { model: "ollama/llama" });
  expect(calls.find(c => c.m === "agent.start")!.p).toMatchObject({ kind: "opencode", args: ["--session", "sid-1", "-m", "ollama/llama"] });
});

test("startAgent: jede Engine bekommt ihre Argumente aus dem Katalog, Claudes Modell bei Codex ist ein Fehler", async () => {
  const w = startFake();
  const a = new Actions(w.fn as any, () => snap("idle"), 0);
  a.catalogs = () => [...ocCat(), { engine: "codex", name: "Codex", model: "gpt-6-luna", hint: "", models: [{ id: "gpt-6-luna", name: "Luna", desc: "", efforts: ["low", "medium"], effort: "medium" }] }];
  await a.startAgent({ ws: "w1", cwd: "/x", agent: "opencode" } as any);
  await a.startAgent({ ws: "w1", cwd: "/x", agent: "codex", effort: "low" } as any);
  const st = w.calls.filter(c => c.m === "agent.start").map(c => c.p.args);
  expect(st).toEqual([["-m", "litellm/qwen"], ["-m", "gpt-6-luna", "-c", 'model_reasoning_effort="low"']]);
  expect((await a.startAgent({ ws: "w1", cwd: "/x", agent: "codex", model: "opus" } as any).catch(e => e)).status).toBe(400);
  expect((await a.startAgent({ ws: "w1", cwd: "/x", agent: "codex", effort: "max" } as any).catch(e => e)).status).toBe(400);
});

test("resume und restart bei opencode: gültiges Modell bleibt, veraltetes fällt weg statt zu scheitern", async () => {
  const w = startFake();
  const a = new Actions(w.fn as any, () => snap("idle"), 0);
  a.catalogs = ocCat;
  await a.resume({ cwd: "/x", sessionId: "sid-9", kind: "opencode", pane: "w1:p3", ws: "w1" }, { model: "ollama/llama" });
  await a.resume({ cwd: "/x", sessionId: "sid-9", kind: "opencode", pane: "w1:p3", ws: "w1" }, { model: "gibts/nicht" });
  expect(w.calls.filter(c => c.m === "agent.start").map(c => c.p.args)).toEqual([["--session", "sid-9", "-m", "ollama/llama"], ["--session", "sid-9"]]);
  const r = ocExitFake();
  const b = new Actions(r.fn as any, () => ocSnap("idle"), 0, () => 1);
  b.catalogs = ocCat;
  await b.restartAgent("w1:p1", { model: "litellm/qwen" });
  expect(r.calls.find(c => c.m === "agent.start")!.p.args).toEqual(["--session", "sid-1", "-m", "litellm/qwen"]);
});

test("restartAgent: hängender Codex wird hart beendet (Prozesse nach Art gesucht)", async () => {
  let alive = true;
  const { fn } = fake(() => idle, { "pane.get": () => ({ pane: { agent: alive ? "codex" : null } }) });
  const kills: string[] = [];
  const a = new Actions(fn as any, () => codexSnap("working"), 0, (_p, sig, kind) => { kills.push(sig + ":" + kind); alive = false; return 1; });
  await a.restartAgent("w1:p1", {}, true);
  expect(kills).toEqual(["SIGTERM:codex"]);
});

test("sendPrompt an Codex: zwei gleichzeitige Nachrichten vermischen sich nicht", async () => {
  const { calls, fn } = fake(() => idle, { "pane.send_input": async () => { await Bun.sleep(20); return {}; } });
  const a = new Actions(fn as any, () => codexSnap("idle"), 0);
  await Promise.all([a.sendPrompt("w1:p1", "A"), a.sendPrompt("w1:p1", "B")]);
  expect(calls.filter(c => c.m === "pane.send_input" || c.m === "pane.send_keys").map(c => c.p.text ?? c.p.keys[0])).toEqual(["A", "enter", "B", "enter"]);
});

test("startAgent ohne Space, wenn es in herdr keinen gibt: legt einen mit dem Projektnamen an statt zu scheitern", async () => {
  const { calls, fn } = fake(() => idle, {
    "workspace.create": () => ({ workspace: { workspace_id: "w7" }, tab: { tab_id: "w7:t1" } }),
    "tab.create": () => { throw new Error("herdr: no active workspace"); },
    "pane.list": () => ({ panes: [{ pane_id: "w7:p1", tab_id: "w7:t1" }] }),
  });
  const pane = await new Actions(fn as any, () => snap("idle")).startAgent({ cwd: "/home/alex/src/x", shell: true } as any);
  expect(pane).toBe("w7:p1");
  expect(calls.find(c => c.m === "workspace.create")!.p).toMatchObject({ cwd: "/home/alex/src/x", label: "x" });
  expect(calls.some(c => c.m === "tab.create")).toBe(false);
});

// Die App kennt nur Projekte und Agents. Spaces legt sie im Hintergrund an: einer je Projekt, mit dem Projektnamen.
test("startAgent ohne Space: in den Space mit dem Projektnamen, sonst neuer mit diesem Namen", async () => {
  const mk = () => fake(() => idle, {
    "tab.create": () => ({ tab: { tab_id: "w2:t9" } }),
    "workspace.create": () => ({ workspace: { workspace_id: "w7" }, tab: { tab_id: "w2:t9" } }),
    "pane.list": () => ({ panes: [{ pane_id: "w2:p9", tab_id: "w2:t9" }] }),
  });
  const cfg = { cwd: "/home/alex/src/shop", mode: "default" as any, model: "opus", effort: "high" };
  const a = mk();
  const s = { ...snap("idle"), spaces: [{ id: "w1", label: "Main", number: 1 }, { id: "w2", label: "shop", number: 2 }] };
  await new Actions(a.fn as any, () => s, 0).startAgent(cfg);
  expect(a.calls.find(c => c.m === "tab.create")!.p).toEqual({ cwd: "/home/alex/src/shop", workspace_id: "w2", focus: false });
  expect(a.calls.some(c => c.m === "workspace.create")).toBe(false);
  const b = mk();
  await new Actions(b.fn as any, () => ({ ...s, spaces: [{ id: "w1", label: "Main", number: 1 }] }), 0).startAgent(cfg);
  expect(b.calls.find(c => c.m === "workspace.create")!.p).toEqual({ cwd: "/home/alex/src/shop", label: "shop", focus: false });
  expect(b.calls.some(c => c.m === "tab.create")).toBe(false);
});

test("closeProject: schließt alle Fenster im Ordner (Agents und Shells) und danach leere Spaces", async () => {
  let open = ["w2:p1", "w2:p2", "w3:p1", "w1:p5"];
  const { calls, fn } = fake(() => idle, {
    "pane.close": (p: any) => { open = open.filter(x => x !== p.pane_id); return {}; },
    "pane.list": () => ({ panes: open.map(id => ({ pane_id: id, workspace_id: id.split(":")[0] })) }),
    "workspace.close": () => ({}),
  });
  const s: any = {
    ok: true, spaces: [{ id: "w1", label: "Main" }, { id: "w2", label: "shop" }, { id: "w3", label: "Kunden" }],
    agents: [
      { id: "w2:p1", ws: "w2", project: "shop", cwd: "/src/shop", home: "/src/shop", status: "idle", sessionId: null },
      { id: "w3:p1", ws: "w3", project: "shop", cwd: "/src/shop/build", home: "/src/shop", status: "working", sessionId: null },
      { id: "w1:p5", ws: "w1", project: "blog", cwd: "/src/blog", status: "idle", sessionId: null },
    ],
    shells: [{ id: "w2:p2", ws: "w2", cwd: "/src/shop" }],
  };
  const n = await new Actions(fn as any, () => s, 0).closeProject("/src/shop");
  expect(n).toBe(3);
  expect(calls.filter(c => c.m === "pane.close").map(c => c.p.pane_id).sort()).toEqual(["w2:p1", "w2:p2", "w3:p1"]);
  // w2 und w3 sind jetzt leer, w1 (anderes Projekt) bleibt
  expect(calls.filter(c => c.m === "workspace.close").map(c => c.p.workspace_id).sort()).toEqual(["w2", "w3"]);
});

test("Fenster schließen: ist der Space danach leer, wird er mit geschlossen", async () => {
  let open = ["w2:p1", "w1:p5"];
  const { calls, fn } = fake(() => idle, {
    "pane.close": (p: any) => { open = open.filter(x => x !== p.pane_id); return {}; },
    "pane.list": () => ({ panes: open.map(id => ({ pane_id: id, workspace_id: id.split(":")[0] })) }),
  });
  const s: any = { ok: true, spaces: [], agents: [{ id: "w2:p1", ws: "w2", cwd: "/src/shop", status: "idle" }, { id: "w1:p5", ws: "w1", cwd: "/src/blog", status: "idle" }], shells: [] };
  const a = new Actions(fn as any, () => s, 0);
  await a.closePane("w2:p1");
  expect(calls.find(c => c.m === "workspace.close")?.p).toEqual({ workspace_id: "w2" });
  calls.length = 0; open = ["w1:p5", "w1:p6"];
  await a.closePane("w1:p5");
  expect(calls.some(c => c.m === "workspace.close")).toBe(false);
});

// Vor jedem Start von Claude (neu, hier im Fenster, fortsetzen) die Ersteinrichtung vorbelegen, bei Codex nicht
test("Vor dem Start von Claude läuft die Vorbelegung, bei Codex nicht", async () => {
  const { fn } = startFake();
  const a = new Actions(fn as any, () => snap("idle"), 0);
  let n = 0;
  a.beforeClaude = () => { n++; };
  await a.startAgent({ ws: "w1", cwd: "/home/alex/src/x", mode: "auto", model: "sonnet", effort: "high" } as any);
  expect(n).toBe(1);
  await a.startAgent({ ws: "w1", cwd: "/home/alex/src/x", agent: "codex" } as any);
  expect(n).toBe(1);
  await a.claudeHere("w1:p1", { mode: "auto" });
  expect(n).toBe(2);
  // Fehler in der Vorbelegung verhindern den Start nicht
  a.beforeClaude = () => { throw new Error("kaputt"); };
  await a.startAgent({ ws: "w1", cwd: "/home/alex/src/x", mode: "auto", model: "sonnet", effort: "high" } as any);
});
