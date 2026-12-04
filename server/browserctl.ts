// Browser-Integration aus den Einstellungen: Zustand von Chrome-Container, DevTools-Port und MCP-Server "browser"
// je eingerichtetem Agent (Claude Code, Codex, opencode) ansehen, den MCP-Server in Claude Code neu eintragen
// und den Container neu starten.
import { readFileSync } from "fs";
import { join } from "path";
// Befehle laufen ohne Shell (Argumentliste), Eingaben werden vorher streng geprüft.

export type Run = (cmd: string[], timeoutMs?: number) => Promise<{ code: number; out: string }>;
export class BrowserCtlError extends Error {}

export const CONTAINER = "browser";
export const PACKAGE = "@playwright/mcp";

export type McpInfo = { connected: boolean; status: string; version: string | null; cdp: string | null; outputDir: string | null };

export function parseMcpGet(out: string): McpInfo | null {
  if (!/^browser:/m.test(out)) return null;
  const status = (/^\s*Status:\s*(?:\S+\s+)?(.+)$/m.exec(out)?.[1] || "").trim();
  const args = /^\s*Args:\s*(.+)$/m.exec(out)?.[1] || "";
  const opt = (name: string) => new RegExp("--" + name + "\\s+(\\S+)").exec(args)?.[1] ?? null;
  return {
    connected: /^connected$/i.test(status), status,
    version: new RegExp(PACKAGE.replace("/", "\\/") + "@([\\w.+-]+)").exec(args)?.[1] ?? null,
    cdp: opt("cdp-endpoint"), outputDir: opt("output-dir"),
  };
}

// Codex: "codex mcp get browser --json"; die Verbindung prüft Codex erst beim Start, also nur "eingetragen" oder "aus"
export function parseCodexMcp(out: string): McpInfo | null {
  let j: any; try { j = JSON.parse(out); } catch { return null; }
  if (!j || j.name !== "browser") return null;
  return fromArgs(j.enabled === false ? "aus" : "eingetragen", Array.isArray(j.transport?.args) ? j.transport.args.map(String) : []);
}
// opencode: Eintrag mcp.browser in ~/.config/opencode/opencode.json, command ist eine Liste
export function parseOpencodeMcp(json: string): McpInfo | null {
  let j: any; try { j = JSON.parse(json); } catch { return null; }
  const b = j?.mcp?.browser; if (!b || !Array.isArray(b.command)) return null;
  return fromArgs(b.enabled === false ? "aus" : "eingetragen", b.command.map(String));
}
function fromArgs(status: string, args: string[]): McpInfo {
  const opt = (name: string) => { const i = args.indexOf("--" + name); return i >= 0 ? args[i + 1] ?? null : null; };
  const pkg = args.find(a => a.startsWith(PACKAGE + "@"));
  return { connected: false, status, version: pkg ? pkg.slice(PACKAGE.length + 1) : null, cdp: opt("cdp-endpoint"), outputDir: opt("output-dir") };
}

// Neueste Version bei npm, eine Stunde zwischengespeichert
let latestCache: { at: number; v: string | null } | null = null;
async function latest(run: Run) {
  if (latestCache && Date.now() - latestCache.at < 3600_000) return latestCache.v;
  const r = await run(["npm", "view", PACKAGE, "version"], 20_000).catch(() => ({ code: 1, out: "" }));
  const v = r.code === 0 ? r.out.trim() || null : null;
  latestCache = { at: Date.now(), v };
  return v;
}

// kinds: eingerichtete Agents; je Agent der Eintrag des MCP-Servers (null: nicht eingetragen)
// opts.docker: App läuft selbst im Container ohne Docker-Zugriff, der Zustand des Browsers kommt dann nur vom DevTools-Port
export async function browserStatus(run: Run, fetchFn: typeof fetch = fetch, kinds: string[] = ["claude"], home = process.env.HOME || "", opts: { docker?: boolean } = {}) {
  const no = { code: 1, out: "" };
  const [ins, get, cx, newest] = await Promise.all([
    opts.docker ? Promise.resolve(no) : run(["docker", "inspect", "-f", "{{.State.Status}} {{.State.StartedAt}}", CONTAINER], 10_000).catch(() => no),
    kinds.includes("claude") ? run(["claude", "mcp", "get", "browser"], 30_000).catch(() => no) : Promise.resolve(no),
    kinds.includes("codex") ? run(["codex", "mcp", "get", "browser", "--json"], 30_000).catch(() => no) : Promise.resolve(no),
    latest(run),
  ]);
  const [state, since] = ins.code === 0 ? ins.out.trim().split(/\s+/) : [];
  let oc: string | null = null;
  if (kinds.includes("opencode")) { try { oc = readFileSync(join(home, ".config/opencode/opencode.json"), "utf8"); } catch {} }
  const mcps = kinds.filter(k => k === "claude" || k === "codex" || k === "opencode").map(kind => ({
    kind, mcp: kind === "claude" ? parseMcpGet(get.out) : kind === "codex" ? parseCodexMcp(cx.out) : oc ? parseOpencodeMcp(oc) : null,
  }));
  // mcp: Eintrag in Claude Code (für ältere Oberflächen und das Ändern der Version), sonst der erste vorhandene
  const mcp = mcps.find(x => x.kind === "claude")?.mcp ?? mcps.find(x => x.mcp)?.mcp ?? null;
  const cdpUrl = (mcp?.cdp || "http://127.0.0.1:9222").replace(/\/+$/, "");
  let cdp = { ok: false, browser: null as string | null };
  try {
    const r = await fetchFn(cdpUrl + "/json/version", { signal: AbortSignal.timeout(3000) });
    if (r.ok) cdp = { ok: true, browser: String((await r.json()).Browser || "") || null };
  } catch {}
  const cstate = opts.docker ? (cdp.ok ? "running" : "fehlt") : state || "fehlt";
  return { container: { state: cstate, since: since || null }, cdp, mcp, mcps, latest: newest };
}

const VERSION = /^\d+\.\d+\.\d+(-[\w.]+)?$/;

export async function setMcp(run: Run, b: { version?: unknown; cdp?: unknown }, outputDir: string): Promise<McpInfo | null> {
  const version = String(b.version ?? "").trim();
  if (!VERSION.test(version)) throw new BrowserCtlError("Version wie 0.0.86 angeben");
  const cdp = String(b.cdp ?? "").trim().replace(/\/+$/, "");
  let u: URL | null = null;
  try { u = new URL(cdp); } catch {}
  if (!u || !/^https?:$/.test(u.protocol) || u.pathname !== "/" || u.search || u.hash) throw new BrowserCtlError("DevTools-Adresse wie http://127.0.0.1:9222 angeben");
  const v = await run(["npm", "view", PACKAGE + "@" + version, "version"], 30_000);
  if (v.code !== 0 || v.out.trim() !== version) throw new BrowserCtlError("Version " + version + " gibt es bei npm nicht");
  await run(["claude", "mcp", "remove", "--scope", "user", "browser"], 30_000);
  const add = await run(["claude", "mcp", "add", "--scope", "user", "browser", "--", "npx", "-y", PACKAGE + "@" + version, "--cdp-endpoint", cdp, "--output-dir", outputDir], 30_000);
  if (add.code !== 0) throw new BrowserCtlError("Eintragen ging nicht: " + add.out.trim().slice(-200));
  return parseMcpGet((await run(["claude", "mcp", "get", "browser"], 30_000)).out);
}

// ctl: im Docker-Betrieb der Auftrag an den Steuerdienst (die App hat dort keinen Docker-Zugriff)
export async function restartBrowser(run: Run, ctl?: (cmd: "restart-browser") => Promise<{ ok: boolean; msg: string }>) {
  if (ctl) { const c = await ctl("restart-browser"); if (!c.ok) throw new BrowserCtlError(c.msg); return; }
  const r = await run(["docker", "restart", CONTAINER], 90_000);
  if (r.code !== 0) throw new BrowserCtlError("Neustart ging nicht: " + r.out.trim().slice(-200));
}

// Der Dienst läuft mit dem Pfad von systemd: claude liegt in ~/.local/bin, npm/npx in der neuesten nvm-Version
export function toolPath(home: string, base: string, nvmVersions: string[]): string {
  const num = (v: string) => v.replace(/^v/, "").split(".").map(Number);
  const newest = [...nvmVersions].sort((a, b) => { const x = num(a), y = num(b); for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return y[i] - x[i]; return 0; })[0];
  return [home + "/.local/bin", ...(newest ? [home + "/.nvm/versions/node/" + newest + "/bin"] : []), base].join(":");
}
