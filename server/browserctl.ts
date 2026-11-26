// Browser-Integration aus den Einstellungen: Zustand von Chrome-Container, DevTools-Port und MCP-Server "browser"
// in Claude Code ansehen, den MCP-Server neu eintragen und den Container neu starten.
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

// Neueste Version bei npm, eine Stunde zwischengespeichert
let latestCache: { at: number; v: string | null } | null = null;
async function latest(run: Run) {
  if (latestCache && Date.now() - latestCache.at < 3600_000) return latestCache.v;
  const r = await run(["npm", "view", PACKAGE, "version"], 20_000).catch(() => ({ code: 1, out: "" }));
  const v = r.code === 0 ? r.out.trim() || null : null;
  latestCache = { at: Date.now(), v };
  return v;
}

export async function browserStatus(run: Run, fetchFn: typeof fetch = fetch) {
  const [ins, get, newest] = await Promise.all([
    run(["docker", "inspect", "-f", "{{.State.Status}} {{.State.StartedAt}}", CONTAINER], 10_000).catch(() => ({ code: 1, out: "" })),
    run(["claude", "mcp", "get", "browser"], 30_000).catch(() => ({ code: 1, out: "" })),
    latest(run),
  ]);
  const [state, since] = ins.code === 0 ? ins.out.trim().split(/\s+/) : [];
  const mcp = parseMcpGet(get.out);
  const cdpUrl = (mcp?.cdp || "http://127.0.0.1:9222").replace(/\/+$/, "");
  let cdp = { ok: false, browser: null as string | null };
  try {
    const r = await fetchFn(cdpUrl + "/json/version", { signal: AbortSignal.timeout(3000) });
    if (r.ok) cdp = { ok: true, browser: String((await r.json()).Browser || "") || null };
  } catch {}
  return { container: { state: state || "fehlt", since: since || null }, cdp, mcp, latest: newest };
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

export async function restartBrowser(run: Run) {
  const r = await run(["docker", "restart", CONTAINER], 90_000);
  if (r.code !== 0) throw new BrowserCtlError("Neustart ging nicht: " + r.out.trim().slice(-200));
}

// Der Dienst läuft mit dem Pfad von systemd: claude liegt in ~/.local/bin, npm/npx in der neuesten nvm-Version
export function toolPath(home: string, base: string, nvmVersions: string[]): string {
  const num = (v: string) => v.replace(/^v/, "").split(".").map(Number);
  const newest = [...nvmVersions].sort((a, b) => { const x = num(a), y = num(b); for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return y[i] - x[i]; return 0; })[0];
  return [home + "/.local/bin", ...(newest ? [home + "/.nvm/versions/node/" + newest + "/bin"] : []), base].join(":");
}
