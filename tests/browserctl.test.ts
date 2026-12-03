import { test, expect } from "bun:test";
import { parseMcpGet, browserStatus, setMcp, restartBrowser, toolPath, BrowserCtlError, type Run } from "../server/browserctl.ts";

const GET = `browser:
  Scope: User config (available in all your projects)
  Status: ✔ Connected
  Type: stdio
  Command: npx
  Args: -y @playwright/mcp@0.0.84 --cdp-endpoint http://127.0.0.1:9222 --output-dir /home/alex/.cache/playwright-mcp
  Environment:

To remove this server, run: claude mcp remove browser -s user
`;

test("parseMcpGet: Version, DevTools-Adresse, Ausgabeordner und Verbindung", () => {
  expect(parseMcpGet(GET)).toEqual({ connected: true, status: "Connected", version: "0.0.84", cdp: "http://127.0.0.1:9222", outputDir: "/home/alex/.cache/playwright-mcp" });
  expect(parseMcpGet(GET.replace("✔ Connected", "✘ Failed to connect"))).toMatchObject({ connected: false, status: "Failed to connect" });
  expect(parseMcpGet('No MCP server named "browser". Configured servers: x')).toBeNull();
});

// Gefälschte Befehle: Antworten je nach Befehlsanfang, alle Aufrufe werden mitgeschrieben
function fakeRun(answers: Record<string, { code?: number; out: string }>) {
  const calls: string[][] = [];
  const run: Run = async cmd => {
    calls.push(cmd);
    const k = Object.keys(answers).find(k => cmd.join(" ").startsWith(k));
    return k ? { code: answers[k].code ?? 0, out: answers[k].out } : { code: 1, out: "unbekannt" };
  };
  return { run, calls };
}

test("browserStatus: Container, DevTools, MCP-Server und neueste Version", async () => {
  const { run } = fakeRun({
    "docker inspect": { out: "running 2026-11-23T03:00:40.48Z\n" },
    "claude mcp get browser": { out: GET },
    "npm view @playwright/mcp version": { out: "0.0.86\n" },
  });
  const cdp = (async (u: string) => { expect(u).toBe("http://127.0.0.1:9222/json/version"); return Response.json({ Browser: "Chrome/158.0.1" }); }) as any;
  const s = await browserStatus(run, cdp);
  expect(s.container).toEqual({ state: "running", since: "2026-11-23T03:00:40.48Z" });
  expect(s.cdp).toEqual({ ok: true, browser: "Chrome/158.0.1" });
  expect(s.mcp).toMatchObject({ connected: true, version: "0.0.84" });
  expect(s.latest).toBe("0.0.86");
});

test("browserStatus: alles aus, ohne Absturz", async () => {
  const { run } = fakeRun({ "docker inspect": { code: 1, out: "Error: No such object: browser" }, "claude mcp get browser": { out: "No MCP server named \"browser\"." } });
  const cdp = (async () => { throw new Error("ECONNREFUSED"); }) as any;
  const s = await browserStatus(run, cdp);
  expect(s.container).toEqual({ state: "fehlt", since: null });
  expect(s.cdp).toEqual({ ok: false, browser: null });
  expect(s.mcp).toBeNull();
});

test("setMcp: prüft die Version bei npm, trägt den Server neu ein und liest ihn zurück", async () => {
  const { run, calls } = fakeRun({
    "npm view @playwright/mcp@0.0.86 version": { out: "0.0.86\n" },
    "claude mcp get browser": { out: GET.replace("0.0.84", "0.0.86") },
    "claude mcp remove": { out: "Removed" },
    "claude mcp add": { out: "Added" },
  });
  const r = await setMcp(run, { version: "0.0.86", cdp: "http://127.0.0.1:9222/" }, "/home/alex/.cache/playwright-mcp");
  expect(r!.version).toBe("0.0.86");
  expect(calls.map(c => c.slice(0, 3).join(" "))).toEqual(["npm view @playwright/mcp@0.0.86", "claude mcp remove", "claude mcp add", "claude mcp get"]);
  expect(calls[2]).toEqual(["claude", "mcp", "add", "--scope", "user", "browser", "--", "npx", "-y", "@playwright/mcp@0.0.86", "--cdp-endpoint", "http://127.0.0.1:9222", "--output-dir", "/home/alex/.cache/playwright-mcp"]);
});

test("setMcp: falsche Eingaben und unbekannte Version ändern nichts", async () => {
  const { run, calls } = fakeRun({ "npm view": { code: 1, out: "E404" } });
  await expect(setMcp(run, { version: "latest; rm -rf /", cdp: "http://127.0.0.1:9222" }, "/o")).rejects.toThrow(BrowserCtlError);
  await expect(setMcp(run, { version: "0.0.86", cdp: "javascript:alert(1)" }, "/o")).rejects.toThrow("DevTools-Adresse");
  expect(calls.length).toBe(0);
  await expect(setMcp(run, { version: "9.9.9", cdp: "http://127.0.0.1:9222" }, "/o")).rejects.toThrow("gibt es bei npm nicht");
  expect(calls.some(c => c[0] === "claude")).toBe(false);
});

test("restartBrowser: docker restart des Containers browser", async () => {
  const { run, calls } = fakeRun({ "docker restart browser": { out: "browser\n" } });
  await restartBrowser(run);
  expect(calls).toEqual([["docker", "restart", "browser"]]);
  const bad = fakeRun({ "docker restart": { code: 1, out: "Error response from daemon" } });
  await expect(restartBrowser(bad.run)).rejects.toThrow("Error response from daemon");
});

test("toolPath: ~/.local/bin und die neueste nvm-Node-Version vor dem Pfad des Dienstes", () => {
  const p = toolPath("/home/alex", "/usr/bin:/bin", ["v20.1.0", "v22.23.3", "v22.9.0"]);
  expect(p).toBe("/home/alex/.local/bin:/home/alex/.nvm/versions/node/v22.23.3/bin:/usr/bin:/bin");
  expect(toolPath("/home/alex", "/usr/bin", [])).toBe("/home/alex/.local/bin:/usr/bin");
});

test("browserStatus je Agent: Codex per codex mcp get --json, opencode aus opencode.json, Claude nicht gefragt", async () => {
  const { mkdtempSync, mkdirSync, writeFileSync } = await import("fs");
  const { join } = await import("path");
  const home = mkdtempSync(join((await import("os")).tmpdir(), "bctl-"));
  mkdirSync(join(home, ".config/opencode"), { recursive: true });
  writeFileSync(join(home, ".config/opencode/opencode.json"), JSON.stringify({ mcp: { browser: { type: "local", command: ["npx", "-y", "@playwright/mcp@0.0.80", "--cdp-endpoint", "http://127.0.0.1:9222"] } } }));
  const CX = JSON.stringify({ name: "browser", enabled: true, transport: { type: "stdio", command: "npx", args: ["-y", "@playwright/mcp@0.0.84", "--cdp-endpoint", "http://127.0.0.1:9222", "--output-dir", "/x"] } });
  const { run, calls } = fakeRun({ "docker inspect": { out: "running 2026-11-23T03:00:40.48Z\n" }, "codex mcp get browser --json": { out: CX } });
  const s = await browserStatus(run, (async () => { throw new Error("aus"); }) as any, ["codex", "opencode"], home);
  expect(s.mcps).toEqual([
    { kind: "codex", mcp: { connected: false, status: "eingetragen", version: "0.0.84", cdp: "http://127.0.0.1:9222", outputDir: "/x" } },
    { kind: "opencode", mcp: { connected: false, status: "eingetragen", version: "0.0.80", cdp: "http://127.0.0.1:9222", outputDir: null } },
  ]);
  expect(s.mcp!.version).toBe("0.0.84");
  expect(calls.some(c => c[0] === "claude")).toBe(false);
});

test("restartBrowser im Docker-Betrieb: Auftrag an ctl statt docker", async () => {
  const { run, calls } = fakeRun({});
  const sent: string[] = [];
  await restartBrowser(run, async (cmd: string) => { sent.push(cmd); return { ok: true, msg: "ok" }; });
  expect(calls).toEqual([]);
  expect(sent).toEqual(["restart-browser"]);
  await expect(restartBrowser(run, async () => ({ ok: false, msg: "Neustart des Browsers ging nicht" }))).rejects.toThrow("Neustart des Browsers ging nicht");
});

test("browserStatus im Docker-Betrieb: kein docker inspect, Zustand aus dem DevTools-Port", async () => {
  const { run, calls } = fakeRun({});
  const up = (async () => new Response(JSON.stringify({ Browser: "Chrome/158" }))) as any;
  const s = await browserStatus(run, up, [], "/home/alex", { docker: true });
  expect(calls.some(c => c[0] === "docker")).toBe(false);
  expect(s.container.state).toBe("running");
  const down = (async () => { throw new Error("weg"); }) as any;
  expect((await browserStatus(run, down, [], "/home/alex", { docker: true })).container.state).toBe("fehlt");
});
